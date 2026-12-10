// Concurrent aggregate header/frame accounting reference. Requested bytes only.
mod concurrent {
    include!("actor-mailbox-credit-ledger.rs");
    use std::sync::{Mutex, MutexGuard};

    const H: usize=152;
    const MAX: usize=65536;
    struct State { ledger: Ledger, connections: u64 }
    struct Pool { state: Mutex<State>, max_connections: u64, total_bytes: u64 }
    impl Pool {
        fn new(global: Limit, local: Limit, max_connections:u64) -> Self {
            Self { state:Mutex::new(State{ledger:Ledger::new(global,[local;2]),connections:0}),max_connections,total_bytes:global.bytes }
        }
        fn locked(&self) -> MutexGuard<'_,State> { self.state.lock().expect("credit ledger poisoned") }
        fn open(&self, actor:usize, generation:u64, fail:bool)->Result<Receiver<'_>,Error> {
            {
                let mut s=self.locked();
                if s.ledger.generations.get(actor).copied()!=Some(generation){return Err(Error::Generation)}
                if s.connections>=self.max_connections || s.ledger.global_limit.bytes-s.ledger.global.bytes < H as u64 {return Err(Error::Limit)}
                s.connections+=1; s.ledger.global_limit.bytes-=H as u64;
            }
            let header=Header{pool:self,bytes:None};
            if fail{return Err(Error::Allocation)}
            let mut header=header;
            let mut b=Vec::new();
            b.try_reserve_exact(H).map_err(|_|Error::Allocation)?;
            b.resize(H,0);header.bytes=Some(b);
            Ok(Receiver{header,actor,generation,used:0,frame:None})
        }
        fn check(&self){
            let s=self.locked();s.ledger.check();
            assert!(s.connections<=self.max_connections);
            assert_eq!(s.ledger.global_limit.bytes+s.connections*H as u64,self.total_bytes);
        }
        fn reserve(&self, actor: usize, generation: u64, bytes: usize) -> Result<Owned<'_>,Error> {
            let charge=u64::try_from(bytes).map_err(|_|Error::Limit)?;
            let ticket=self.locked().ledger.reserve(actor,generation,charge,false)?;
            Ok(Owned { pool:self,ticket,bytes,phase:Phase::Reserved,buffer:None,written:0 })
        }
    }
    struct Owned<'a> {
        pool: &'a Pool, ticket: Ticket, bytes: usize, phase: Phase,
        buffer: Option<Vec<u8>>, written:usize,
    }
    impl Owned<'_> {
        fn allocate(mut self, inject_failure: bool) -> Result<Self,Error> {
            if self.phase!=Phase::Reserved || self.buffer.is_some() { return Err(Error::Phase); }
            if inject_failure { return Err(Error::Allocation); }
            let mut b=Vec::new();
            b.try_reserve_exact(self.bytes).map_err(|_|Error::Allocation)?;
            b.resize(self.bytes,0);
            self.buffer=Some(b); Ok(self)
        }
        fn write(&mut self, offset:usize, data:&[u8])->Result<(),Error> {
            if self.phase!=Phase::Reserved || offset!=self.written { return Err(Error::Phase); }
            let end=offset.checked_add(data.len()).ok_or(Error::Limit)?;
            self.buffer.as_mut().ok_or(Error::Phase)?.get_mut(offset..end).ok_or(Error::Limit)?.copy_from_slice(data);
            self.written=end;Ok(())
        }
        fn publish(&mut self)->Result<(),Error> {
            if self.buffer.is_none() || self.written!=self.bytes { return Err(Error::Phase); }
            self.pool.locked().ledger.publish(self.ticket)?;
            self.phase=Phase::Queued; Ok(())
        }
        fn claim(&mut self)->Result<(),Error> {
            self.pool.locked().ledger.claim(self.ticket)?;
            self.phase=Phase::Running; Ok(())
        }
        fn read(&self)->Result<&[u8],Error> {
            if self.phase!=Phase::Running { return Err(Error::Phase); }
            Ok(self.buffer.as_ref().ok_or(Error::Phase)?.as_slice())
        }
    }
    impl Drop for Owned<'_> {
        fn drop(&mut self) {
            // Deallocate before acquiring the lock to refund. No public buffer escape.
            drop(self.buffer.take());
            self.pool.locked().ledger.release(self.ticket,self.phase==Phase::Running)
                .expect("private guard/ledger invariant");
        }
    }
    struct Header<'a>{pool:&'a Pool,bytes:Option<Vec<u8>>}
    impl Drop for Header<'_>{
        fn drop(&mut self){
            drop(self.bytes.take());
            let mut s=self.pool.locked();s.connections-=1;s.ledger.global_limit.bytes+=H as u64;
        }
    }
    struct Receiver<'a>{header:Header<'a>,actor:usize,generation:u64,used:usize,frame:Option<Owned<'a>>}
    fn length(h:&[u8])->Result<usize,Error>{
        if h.len()!=H || &h[..8]!=b"ATTO\x01\x01\x00\x00" || h[148..152]!=[0;4]{return Err(Error::Phase)}
        if (0..13).any(|i|h[8+8*i..16+8*i].iter().all(|&x|x==0)){return Err(Error::Phase)}
        let n=u32::from_be_bytes(h[144..148].try_into().unwrap()) as usize;
        if n>MAX{return Err(Error::Limit)}
        Ok(H+n)
    }
    impl<'a> Receiver<'a>{
        // Consume self on each step: an error drops the partial frame and connection.
        fn feed(mut self,chunk:&[u8],fail:bool)->Result<(Self,usize,Option<Owned<'a>>,bool),Error>{
            let mut consumed=0;
            if self.used<H{
                let n=(H-self.used).min(chunk.len());
                self.header.bytes.as_mut().unwrap()[self.used..self.used+n].copy_from_slice(&chunk[..n]);
                self.used+=n;consumed=n;
                if self.used<H{return Ok((self,consumed,None,false))}
            }
            if self.frame.is_none(){
                let n=length(self.header.bytes.as_ref().unwrap())?;
                let pool=self.header.pool;
                let owner=match pool.reserve(self.actor,self.generation,n){
                    Ok(r)=>r,
                    Err(Error::Limit)=>return Ok((self,consumed,None,true)),
                    Err(e)=>return Err(e),
                };
                let mut owner=owner.allocate(fail)?;
                owner.write(0,self.header.bytes.as_ref().unwrap())?;
                self.frame=Some(owner);
            }
            let f=self.frame.as_mut().unwrap();
            let n=(f.bytes-self.used).min(chunk.len()-consumed);
            f.write(self.used,&chunk[consumed..consumed+n])?;self.used+=n;consumed+=n;
            if self.used<f.bytes{return Ok((self,consumed,None,false))}
            let mut f=self.frame.take().unwrap();f.publish()?;self.used=0;
            Ok((self,consumed,Some(f),false))
        }
    }
    fn fixture(n:usize)->Vec<u8>{
        let mut b=vec![0;H+n];b[..8].copy_from_slice(b"ATTO\x01\x01\x00\x00");
        for i in 0..13{b[15+8*i]=(i+1) as u8}
        b[144..148].copy_from_slice(&(n as u32).to_be_bytes());b
    }
    pub fn run(){
        main();
        let lim=|bytes,messages|Limit{bytes,messages};
        let mut cases=0;
        for n in [0,1,3,255,MAX]{
            let b=fixture(n);
            for split in [0,1,H-1,H,b.len()]{
                let p=Pool::new(lim((2*H+b.len()) as u64,1),lim(b.len() as u64,1),2);
                let r=p.open(0,1,false).unwrap();let q=p.open(1,1,false).unwrap();
                assert!(matches!(p.open(0,1,false),Err(Error::Limit)));
                let (r,used,t,blocked)=r.feed(&b[..split],false).unwrap();assert_eq!(used,split);assert!(!blocked);
                let (r,mut t)=match t{Some(t)=>(r,t),None=>{let (r,used,t,blocked)=r.feed(&b[split..],false).unwrap();assert_eq!(used,b.len()-split);assert!(!blocked);(r,t.unwrap())}};
                t.claim().unwrap();assert_eq!(t.read().unwrap(),b.as_slice());
                let (q,used,_,blocked)=q.feed(&b,false).unwrap();assert_eq!(used,H);assert!(blocked);
                drop(r);p.check();assert_eq!(p.locked().ledger.global.bytes,b.len() as u64);
                let (q,used,_,blocked)=q.feed(&b[H..],false).unwrap();assert_eq!(used,0);assert!(blocked);
                drop(t);
                let (q,used,t,blocked)=q.feed(&b[H..],false).unwrap();assert_eq!(used,n);assert!(!blocked);
                drop(q);drop(t.unwrap());p.check();assert_eq!(p.locked().ledger.global,ZERO);
                assert_eq!(p.locked().connections,0);cases+=1;
            }
        }
        let p=Pool::new(lim((2*H+1) as u64,1),lim((H+1) as u64,1),1);
        assert!(matches!(p.open(0,1,true),Err(Error::Allocation)));assert_eq!(p.locked().connections,0);
        let b=fixture(1);let r=p.open(0,1,false).unwrap();assert!(matches!(r.feed(&b,true),Err(Error::Allocation)));
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        let r=p.open(0,1,false).unwrap();let (r,_,t,_)=r.feed(&b[..H],false).unwrap();assert!(t.is_none());drop(r);
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        // A connection is not a lease on actor generation. Retirement may occur
        // while a header is being received; stale admission must fail and refund it.
        let p=Pool::new(lim((2*H+1) as u64,1),lim((H+1) as u64,1),1);
        let r=p.open(0,1,false).unwrap();
        p.locked().ledger.retire(0).unwrap();
        assert!(matches!(r.feed(&fixture(1),false),Err(Error::Generation)));
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        let r=p.open(0,2,false).unwrap();
        let mut invalid=fixture(1);invalid[0]^=1;
        assert!(matches!(r.feed(&invalid,false),Err(Error::Phase)));
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        // Multiple frames in one chunk: consume exactly one, never the next header.
        let mut pair=fixture(1);pair.extend(fixture(0));
        let r=p.open(0,2,false).unwrap();
        let (r,used,t,blocked)=r.feed(&pair,false).unwrap();
        assert_eq!(used,H+1);assert!(!blocked);drop(t.unwrap());
        let (r,used,t,blocked)=r.feed(&pair[used..],false).unwrap();
        assert_eq!(used,H);assert!(!blocked);drop(r);drop(t.unwrap());
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        // Complete header with insufficient frame credit: closing frees the
        // header only; an empty retry may complete a zero-payload frame.
        let p=Pool::new(lim((2*H) as u64,1),lim(H as u64,1),2);
        let r=p.open(0,1,false).unwrap();let q=p.open(1,1,false).unwrap();
        let (r,used,t,blocked)=r.feed(&fixture(0),false).unwrap();
        assert_eq!(used,H);assert!(t.is_none()&&blocked);drop(q);
        let (r,used,t,blocked)=r.feed(&[],false).unwrap();
        assert_eq!(used,0);assert!(!blocked);drop(r);drop(t.unwrap());
        p.check();assert_eq!(p.locked().connections,0);assert_eq!(p.locked().ledger.global,ZERO);
        println!("AGGREGATE_RUST_STREAM_PASS split_cases={cases}");
    }
}
fn main(){concurrent::run();}
