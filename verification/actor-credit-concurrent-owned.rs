// Serialized admission under one mutex; buffer lifetime owned by a move-only guard.
// Two-actor reference. Requested bytes only, not allocator capacity or RSS.
mod concurrent {
    include!("actor-mailbox-credit-ledger.rs");
    use std::sync::{Barrier, Mutex};
    use std::thread;

    struct Pool(Mutex<Ledger>);
    impl Pool {
        fn new(global: Limit, local: Limit) -> Self { Self(Mutex::new(Ledger::new(global,[local;2]))) }
        fn locked(&self) -> std::sync::MutexGuard<'_,Ledger> {
            // Poison is an invariant failure, not permission to continue.
            self.0.lock().expect("credit ledger poisoned")
        }
        fn reserve(&self, actor: usize, generation: u64, bytes: usize) -> Result<Owned<'_>,Error> {
            let charge=u64::try_from(bytes).map_err(|_|Error::Limit)?;
            let ticket=self.locked().reserve(actor,generation,charge,false)?;
            Ok(Owned { pool:self,ticket,bytes,phase:Phase::Reserved,buffer:None })
        }
    }
    struct Owned<'a> {
        pool: &'a Pool, ticket: Ticket, bytes: usize, phase: Phase,
        buffer: Option<Vec<u8>>,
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
            if self.phase!=Phase::Reserved { return Err(Error::Phase); }
            let end=offset.checked_add(data.len()).ok_or(Error::Limit)?;
            self.buffer.as_mut().ok_or(Error::Phase)?.get_mut(offset..end).ok_or(Error::Limit)?.copy_from_slice(data);
            Ok(())
        }
        fn publish(&mut self)->Result<(),Error> {
            if self.buffer.is_none() { return Err(Error::Phase); }
            self.pool.locked().publish(self.ticket)?;
            self.phase=Phase::Queued; Ok(())
        }
        fn claim(&mut self)->Result<(),Error> {
            self.pool.locked().claim(self.ticket)?;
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
            self.pool.locked().release(self.ticket,self.phase==Phase::Running)
                .expect("private guard/ledger invariant");
        }
    }
    fn competing(pool:&Pool,gate:&Barrier,actor:usize)->bool {
        gate.wait();
        let attempt=pool.reserve(actor,1,8);
        // Keep successful reservations alive until both admission attempts finish.
        gate.wait();
        let mut owned=match attempt {
            Ok(r)=>r.allocate(false).unwrap(),
            Err(Error::Limit)=>return false,
            Err(e)=>panic!("unexpected admission failure: {e:?}"),
        };
        owned.write(0,&[actor as u8;8]).unwrap();
        owned.publish().unwrap();owned.claim().unwrap();
        assert_eq!(owned.read().unwrap(), &[actor as u8;8]);
        assert_eq!(pool.locked().retire(actor),Err(Error::Phase));
        drop(owned);
        true
    }
    pub fn run() {
        main(); // Existing sequential matrix.
        let lim=|bytes,messages|Limit{bytes,messages};
        let mut profiles=0;
        for bytes in [0,8,16] { for messages in [0,1,2] {
            for _ in 0..64 {
                let pool=Pool::new(lim(bytes,messages),lim(8,1));
                let gate=Barrier::new(2);
                let wins=thread::scope(|s|{
                    let a=s.spawn(||competing(&pool,&gate,0));
                    let b=s.spawn(||competing(&pool,&gate,1));
                    u64::from(a.join().unwrap())+u64::from(b.join().unwrap())
                });
                assert_eq!(wins,(bytes/8).min(messages));
                let l=pool.locked();l.check();assert_eq!(l.global,ZERO);
                profiles+=1;
            }
        }}
        let pool=Pool::new(lim(8,1),lim(8,1));
        assert!(matches!(pool.reserve(0,1,8).unwrap().allocate(true),Err(Error::Allocation)));
        assert_eq!(pool.locked().global,ZERO);
        let mut f=pool.reserve(0,1,8).unwrap().allocate(false).unwrap();
        assert_eq!(f.claim(),Err(Error::Phase));
        assert_eq!(f.write(usize::MAX,&[0]),Err(Error::Limit));
        f.publish().unwrap();drop(f);
        pool.locked().retire(0).unwrap();
        assert!(matches!(pool.reserve(0,1,8),Err(Error::Generation)));
        thread::scope(|s|{
            let owner=pool.reserve(0,2,8).unwrap().allocate(false).unwrap();
            s.spawn(move ||{let mut x=owner;x.publish().unwrap();x.claim().unwrap();drop(x);}).join().unwrap();
        });
        pool.locked().check();assert_eq!(pool.locked().global,ZERO);
        assert_eq!(profiles,576);
        println!("CONCURRENT_OWNED_LEDGER_PASS paired_admission_trials={profiles}");
    }
}
fn main(){concurrent::run();}
