// Concrete aggregate connection/frame accounting reference, using #16 ledger.
// One mutex protects independent connection and frame limits and shared bytes.
// Requested owned-buffer bytes only; no socket, allocator overhead, or RSS claim.
mod aggregate {
    include!("actor-mailbox-credit-ledger.rs");
    use std::sync::{Mutex,MutexGuard};
    const HEADER: usize=152;
    const MAX: usize=65536;
    struct State { ledger: Ledger, connections: u64 }
    struct Pool { state: Mutex<State>, total: u64, conn_cap: u64 }
    impl Pool {
        fn new(total:u64,conn_cap:u64,frames:u64)->Self {
            let lim=Limit{bytes:total,messages:frames};
            Self{state:Mutex::new(State{ledger:Ledger::new(lim,[lim;2]),connections:0}),total,conn_cap}
        }
        fn lock(&self)->MutexGuard<'_,State>{self.state.lock().expect("poisoned aggregate ledger")}
        fn open(&self,fail:bool)->Result<Connection<'_>,Error>{
            {
                let mut s=self.lock();
                if s.connections>=self.conn_cap || HEADER as u64>s.ledger.global_limit.bytes-s.ledger.global.bytes{return Err(Error::Limit)}
                s.connections+=1;s.ledger.global_limit.bytes-=HEADER as u64;
            }
            let mut c=Connection{pool:self,header:None};
            if fail{return Err(Error::Allocation)}
            let mut b=Vec::new();b.try_reserve_exact(HEADER).map_err(|_|Error::Allocation)?;b.resize(HEADER,0);c.header=Some(b);
            Ok(c)
        }
        fn check(&self){
            let s=self.lock();s.ledger.check();
            assert!(s.connections<=self.conn_cap);
            assert_eq!(s.ledger.global_limit.bytes+s.connections*HEADER as u64,self.total);
            assert!(s.ledger.global.bytes+s.connections*HEADER as u64<=self.total);
        }
        fn snapshot(&self)->(u64,u64,u64){
            let s=self.lock();(s.connections,s.ledger.global.bytes,s.ledger.global.messages)
        }
    }
    struct Connection<'a>{pool:&'a Pool,header:Option<Vec<u8>>}
    impl<'a> Connection<'a>{
        fn reserve_frame(&mut self,actor:usize,generation:u64,payload:usize,fail:bool)->Result<Frame<'a>,Error>{
            if payload>MAX{return Err(Error::Limit)}
            let bytes=HEADER.checked_add(payload).ok_or(Error::Limit)?;
            let ticket=self.pool.lock().ledger.reserve(actor,generation,bytes as u64,false)?;
            let mut f=Frame{pool:self.pool,ticket,phase:Phase::Reserved,buffer:None};
            if fail{return Err(Error::Allocation)}
            let mut b=Vec::new();b.try_reserve_exact(bytes).map_err(|_|Error::Allocation)?;b.resize(bytes,0);
            b[..HEADER].copy_from_slice(self.header.as_ref().expect("live header"));
            f.buffer=Some(b);Ok(f)
        }
    }
    impl Drop for Connection<'_>{
        fn drop(&mut self){
            drop(self.header.take());
            let mut s=self.pool.lock();s.connections-=1;s.ledger.global_limit.bytes+=HEADER as u64;
        }
    }
    struct Frame<'a>{pool:&'a Pool,ticket:Ticket,phase:Phase,buffer:Option<Vec<u8>>}
    impl Frame<'_>{
        fn publish(&mut self)->Result<(),Error>{self.pool.lock().ledger.publish(self.ticket)?;self.phase=Phase::Queued;Ok(())}
        fn claim(&mut self)->Result<(),Error>{self.pool.lock().ledger.claim(self.ticket)?;self.phase=Phase::Running;Ok(())}
    }
    impl Drop for Frame<'_>{
        fn drop(&mut self){
            drop(self.buffer.take());self.pool.lock().ledger.release(self.ticket,self.phase==Phase::Running).expect("owner invariant");
        }
    }
    pub fn run(){
        main();
        let mut cases=0;
        for total in [0,151,152,303,304,305,456,608,131680]{
          for conn_cap in 0..=2{for frame_cap in 0..=2{for payload in [0,1,65536]{
            let pool=Pool::new(total,conn_cap,frame_cap);
            let c=pool.open(false);assert_eq!(c.is_ok(),conn_cap>0&&total>=152);pool.check();
            if let Ok(mut c)=c{
                let second=pool.open(false);assert_eq!(second.is_ok(),conn_cap>=2&&total>=304);pool.check();
                let headers=pool.snapshot().0*152;
                let frame=c.reserve_frame(0,1,payload,false);
                assert_eq!(frame.is_ok(),frame_cap>0&&headers+152+payload as u64<=total);pool.check();
                if let Ok(mut f)=frame{
                    f.publish().unwrap();f.claim().unwrap();
                    drop(c);pool.check();assert_eq!(pool.snapshot().1,152+payload as u64);
                    drop(f);pool.check();
                }else{drop(c)}
                drop(second);
            }
            assert_eq!(pool.snapshot(),(0,0,0));pool.check();cases+=1;
          }}}
        }
        let pool=Pool::new(304,1,1);
        assert!(matches!(pool.open(true),Err(Error::Allocation)));
        assert_eq!(pool.snapshot(),(0,0,0));
        let mut c=pool.open(false).unwrap();
        assert!(matches!(c.reserve_frame(0,1,0,true),Err(Error::Allocation)));
        assert_eq!(pool.snapshot(),(1,0,0));
        assert!(matches!(c.reserve_frame(0,1,65537,false),Err(Error::Limit)));
        let f=c.reserve_frame(0,1,0,false).unwrap();
        assert!(matches!(c.reserve_frame(1,1,0,false),Err(Error::Limit)));
        drop(f);drop(c);pool.check();assert_eq!(pool.snapshot(),(0,0,0));
        assert_eq!(cases,243);
        println!("AGGREGATE_CONNECTION_LEDGER_PASS cases={cases}");
    }
}
fn main(){aggregate::run();}
