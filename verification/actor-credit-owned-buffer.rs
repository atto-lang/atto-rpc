// Integrates the existing serialized ledger with move-only buffer ownership.
// Reference only: single-threaded, requested byte accounting, no socket or RSS claim.
mod integrated {
    include!("actor-mailbox-credit-ledger.rs");
    use std::cell::RefCell;

    struct Owned<'a> {
        ledger: &'a RefCell<Ledger>,
        ticket: Ticket,
        bytes: usize,
        phase: Phase,
        buffer: Option<Vec<u8>>,
    }
    impl<'a> Owned<'a> {
        fn reserve(ledger: &'a RefCell<Ledger>, actor: usize, generation: u64, bytes: usize) -> Result<Self, Error> {
            let charge = u64::try_from(bytes).map_err(|_| Error::Limit)?;
            let ticket = ledger.borrow_mut().reserve(actor,generation,charge,false)?;
            Ok(Self { ledger,ticket,bytes,phase:Phase::Reserved,buffer:None })
        }
        fn allocate(mut self, inject_failure: bool) -> Result<Self, Error> {
            if self.phase != Phase::Reserved || self.buffer.is_some() { return Err(Error::Phase); }
            if inject_failure { return Err(Error::Allocation); }
            let mut buffer = Vec::new();
            buffer.try_reserve_exact(self.bytes).map_err(|_| Error::Allocation)?;
            buffer.resize(self.bytes,0);
            self.buffer=Some(buffer);
            Ok(self)
        }
        fn write(&mut self, offset: usize, bytes: &[u8]) -> Result<(),Error> {
            if self.phase!=Phase::Reserved { return Err(Error::Phase); }
            let end=offset.checked_add(bytes.len()).ok_or(Error::Limit)?;
            self.buffer.as_mut().ok_or(Error::Phase)?.get_mut(offset..end).ok_or(Error::Limit)?.copy_from_slice(bytes);
            Ok(())
        }
        fn publish(&mut self) -> Result<(),Error> {
            if self.buffer.is_none() { return Err(Error::Phase); }
            self.ledger.borrow_mut().publish(self.ticket)?;
            self.phase=Phase::Queued; Ok(())
        }
        fn claim(&mut self) -> Result<(),Error> {
            self.ledger.borrow_mut().claim(self.ticket)?;
            self.phase=Phase::Running; Ok(())
        }
        fn read(&self) -> Result<&[u8],Error> {
            if self.phase!=Phase::Running { return Err(Error::Phase); }
            Ok(self.buffer.as_ref().ok_or(Error::Phase)?.as_slice())
        }
    }
    impl Drop for Owned<'_> {
        fn drop(&mut self) {
            drop(self.buffer.take());
            self.ledger.borrow_mut().release(self.ticket,self.phase==Phase::Running).expect("private owner/ledger invariant");
        }
    }
    pub fn run() {
        main(); // Run the existing capacity matrix too.
        let lim=|bytes,messages|Limit{bytes,messages};
        let mut cases=0;
        for capacity in 0..=8 { for messages in 0..=2 { for n in 0..=9 {
            let l=RefCell::new(Ledger::new(lim(capacity,messages),[lim(8,1);2]));
            let r=Owned::reserve(&l,0,1,n);
            assert_eq!(r.is_ok(),n as u64<=capacity&&n<=8&&messages>0);
            if let Ok(r)=r {
                assert_eq!(l.borrow().global,lim(n as u64,1));
                let mut f=r.allocate(false).unwrap();
                assert_eq!(f.claim(),Err(Error::Phase));
                f.write(0,&vec![7;n]).unwrap();
                assert_eq!(f.write(usize::MAX,&[0]),Err(Error::Limit));
                f.publish().unwrap();
                assert_eq!(f.write(0,&[]),Err(Error::Phase));
                f.claim().unwrap();
                assert_eq!(f.read().unwrap(),vec![7;n].as_slice());
                let other=Owned::reserve(&l,1,1,n);
                assert_eq!(other.is_ok(),2*n as u64<=capacity&&messages>1);
                drop(other);
                l.borrow().check();
                drop(f);
            }
            assert_eq!(l.borrow().global,ZERO);l.borrow().check();cases+=1;
        }}}
        let l=RefCell::new(Ledger::new(lim(8,1),[lim(8,1);2]));
        assert!(matches!(Owned::reserve(&l,0,1,8).unwrap().allocate(true),Err(Error::Allocation)));
        assert_eq!(l.borrow().global,ZERO);
        let mut f=Owned::reserve(&l,0,1,8).unwrap().allocate(false).unwrap();
        assert_eq!(l.borrow_mut().retire(0),Err(Error::Phase));
        f.publish().unwrap();drop(f);
        l.borrow_mut().retire(0).unwrap();
        assert!(matches!(Owned::reserve(&l,0,1,8),Err(Error::Generation)));
        drop(Owned::reserve(&l,0,2,8).unwrap());
        assert_eq!(l.borrow().global,ZERO);l.borrow().check();
        assert_eq!(cases,270);
        println!("INTEGRATED_RAII_LEDGER_PASS cases={cases}");
    }
}
fn main(){integrated::run();}
