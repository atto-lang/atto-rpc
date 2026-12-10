// Single-threaded ownership reference: buffer is dropped before refund.
// Budget counts requested frame bytes, not allocator overhead/RSS.
use std::cell::Cell;
#[derive(Debug, PartialEq, Eq)]
enum Error { Capacity, Allocation, Invalid }
struct Budget { bytes: usize, messages: usize, used: Cell<(usize,usize)> }
impl Budget {
    fn new(bytes: usize, messages: usize) -> Self { Self { bytes, messages, used: Cell::new((0,0)) } }
    fn reserve(&self, n: usize) -> Result<Reservation<'_>, Error> {
        if n == 0 { return Err(Error::Invalid); }
        let (b,m) = self.used.get();
        let b = b.checked_add(n).ok_or(Error::Capacity)?;
        let m = m.checked_add(1).ok_or(Error::Capacity)?;
        if b > self.bytes || m > self.messages { return Err(Error::Capacity); }
        self.used.set((b,m));
        Ok(Reservation { budget: self, n, buffer: None })
    }
}
struct Reservation<'a> { budget: &'a Budget, n: usize, buffer: Option<Vec<u8>> }
impl<'a> Reservation<'a> {
    fn allocate(mut self, inject_failure: bool) -> Result<Frame<'a>,Error> {
        if inject_failure { return Err(Error::Allocation); }
        let mut b = Vec::new();
        b.try_reserve_exact(self.n).map_err(|_| Error::Allocation)?;
        b.resize(self.n,0);
        self.buffer = Some(b);
        Ok(Frame(self))
    }
}
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        // No references to the buffer can outlive this owner in safe Rust.
        drop(self.buffer.take());
        let (b,m)=self.budget.used.get();
        self.budget.used.set((b-self.n,m-1));
    }
}
struct Frame<'a>(Reservation<'a>);
struct Queued<'a>(Frame<'a>);
struct Running<'a>(Frame<'a>);
impl<'a> Frame<'a> {
    fn bytes_mut(&mut self) -> &mut [u8] { self.0.buffer.as_mut().unwrap().as_mut_slice() }
    fn publish(self) -> Queued<'a> { Queued(self) }
}
impl<'a> Queued<'a> { fn claim(self) -> Running<'a> { Running(self.0) } }
impl Running<'_> {
    fn bytes(&self) -> &[u8] { self.0.0.buffer.as_ref().unwrap().as_slice() }
    fn settle(self) { drop(self); }
}
fn main() {
    let mut cases=0;
    for capacity in 0..=8 {
      for messages in 0..=2 {
        for n in 1..=9 {
          let budget=Budget::new(capacity,messages);
          let reserve=budget.reserve(n);
          assert_eq!(reserve.is_ok(),n<=capacity&&messages>0);
          if let Ok(r)=reserve {
            assert_eq!(budget.used.get(),(n,1));
            let mut f=r.allocate(false).unwrap();
            f.bytes_mut()[0]=7;
            let q=f.publish();
            assert_eq!(budget.used.get(),(n,1));
            let run=q.claim();assert_eq!(run.bytes()[0],7);
            assert_eq!(budget.reserve(n).is_ok(),n<=capacity-n&&messages>1);
            assert_eq!(budget.used.get(),(n,1));
            run.settle();
          }
          assert_eq!(budget.used.get(),(0,0));cases+=1;
        }
      }
    }
    let budget=Budget::new(8,1);
    assert!(matches!(budget.reserve(8).unwrap().allocate(true),Err(Error::Allocation)));
    assert_eq!(budget.used.get(),(0,0));
    drop(budget.reserve(8).unwrap().allocate(false).unwrap().publish());
    assert_eq!(budget.used.get(),(0,0));
    drop(budget.reserve(8).unwrap());
    assert_eq!(budget.used.get(),(0,0));
    assert_eq!(cases,243);
    println!("RAII_BUFFER_PASS cases={cases} cancellation_and_failure=true");
}
