// Trusted host reference: a non-Clone running guard owns the admitted buffer.
// One slot, requested bytes only. No async executor, distributed authentication,
// physical allocator-capacity, fairness or native Atto refinement claim.
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Clone)]
struct Activation(Arc<u64>);
impl Activation {
    fn same(&self, other: &Self) -> bool { Arc::ptr_eq(&self.0, &other.0) }
}
#[derive(Clone)]
struct Wake { activation: Activation, attempt: u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase { Idle, Queued, Running, Suspended, Draining }
struct State {
    phase: Phase, generation: u64, attempt: u64, cancelled: bool,
    active: Option<Activation>, stored: Option<Vec<u8>>, charged: usize,
}
struct Slot { state: Mutex<State>, capacity: usize }
struct Run<'a> { slot: &'a Slot, activation: Activation, buffer: Option<Vec<u8>> }

impl Slot {
    fn new(capacity: usize) -> Self {
        Self { capacity, state: Mutex::new(State { phase: Phase::Idle, generation: 0,
            attempt: 0, cancelled: false, active: None, stored: None, charged: 0 }) }
    }
    fn lock(&self) -> MutexGuard<'_, State> { self.state.lock().expect("slot poisoned") }
    fn matches(s: &State, a: &Activation) -> bool {
        s.active.as_ref().is_some_and(|x| x.same(a))
    }
    fn admit(&self, n: usize, fail: bool) -> Option<Activation> {
        let mut s = self.lock();
        if s.phase != Phase::Idle || n > self.capacity { return None; }
        let generation = s.generation.checked_add(1)?;
        // Bounded fallible allocation under this reference's private lock.
        // No user callbacks run here. Allocation contention is not optimized.
        if fail { return None; }
        let mut b = Vec::new();
        b.try_reserve_exact(n).ok()?;
        b.resize(n, 0);
        let a = Activation(Arc::new(generation));
        s.generation = generation; s.attempt = 0; s.cancelled = false;
        s.active = Some(a.clone()); s.stored = Some(b); s.charged = n;
        s.phase = Phase::Queued;
        Some(a)
    }
    fn grant<'a>(&'a self, s: &mut State, a: &Activation) -> Run<'a> {
        let buffer = s.stored.take().expect("stored buffer");
        s.phase = Phase::Running;
        Run { slot: self, activation: a.clone(), buffer: Some(buffer) }
    }
    fn start(&self, a: &Activation) -> Option<Run<'_>> {
        let mut s = self.lock();
        if s.phase != Phase::Queued || s.cancelled || !Self::matches(&s, a) { return None; }
        Some(self.grant(&mut s, a))
    }
    fn resume(&self, w: &Wake) -> Option<Run<'_>> {
        let mut s = self.lock();
        if s.phase != Phase::Suspended || s.cancelled || !Self::matches(&s, &w.activation)
            || s.attempt != w.attempt { return None; }
        Some(self.grant(&mut s, &w.activation))
    }
    fn cancel(&self, a: &Activation) -> bool {
        let mut s = self.lock();
        if !Self::matches(&s, a) || s.cancelled ||
            !matches!(s.phase, Phase::Queued | Phase::Running | Phase::Suspended) { return false; }
        s.cancelled = true; true
    }
    fn acknowledge(&self, a: &Activation) -> bool {
        let b = {
            let mut s = self.lock();
            if !Self::matches(&s, a) || !s.cancelled ||
                !matches!(s.phase, Phase::Queued | Phase::Suspended) { return false; }
            s.phase = Phase::Draining;
            s.stored.take().expect("stored buffer")
        };
        drop(b); // no refund before destruction
        self.refund(a); true
    }
    fn refund(&self, a: &Activation) {
        let mut s = self.lock();
        assert!(Self::matches(&s, a) && s.phase == Phase::Draining && s.stored.is_none());
        s.active = None; s.charged = 0; s.cancelled = false; s.phase = Phase::Idle;
    }
    fn check(&self) {
        let s = self.lock();
        assert_eq!(s.active.is_some(), s.phase != Phase::Idle);
        assert_eq!(s.stored.is_some(), matches!(s.phase, Phase::Queued | Phase::Suspended));
        assert!(s.charged <= self.capacity);
        if s.phase == Phase::Idle { assert_eq!(s.charged, 0); assert!(!s.cancelled); }
        if let Some(b) = &s.stored { assert_eq!(s.charged, b.len()); }
    }
}
impl<'a> Run<'a> {
    fn bytes(&mut self) -> &mut [u8] { self.buffer.as_mut().expect("live guard").as_mut_slice() }
    fn suspend(mut self) -> Result<Wake, Self> {
        let slot = self.slot;
        let mut s = slot.lock();
        assert!(Slot::matches(&s, &self.activation) && s.phase == Phase::Running);
        if s.cancelled || s.attempt == u64::MAX { drop(s); return Err(self); }
        s.attempt += 1;
        s.stored = self.buffer.take();
        s.phase = Phase::Suspended;
        Ok(Wake { activation: self.activation.clone(), attempt: s.attempt })
    }
}
impl Drop for Run<'_> {
    fn drop(&mut self) {
        if let Some(b) = self.buffer.take() {
            {
                let mut s = self.slot.lock();
                assert!(Slot::matches(&s, &self.activation) && s.phase == Phase::Running);
                s.phase = Phase::Draining;
            }
            drop(b);
            self.slot.refund(&self.activation);
        }
    }
}

fn main() {
    use std::sync::Barrier;
    use std::thread;
    for _ in 0..256 {
        let a = Slot::new(8); let b = Slot::new(8);
        assert!(a.admit(9, false).is_none() && a.admit(8, true).is_none());
        let x = a.admit(8, false).unwrap(); let y = b.admit(8, false).unwrap();
        assert!(a.start(&y).is_none() && !a.cancel(&y));
        let gate = Barrier::new(8);
        let mut r = thread::scope(|scope| {
            let mut handles = Vec::new();
            for _ in 0..8 {
                let (a, x, gate) = (&a, &x, &gate);
                handles.push(scope.spawn(move || { gate.wait(); a.start(x) }));
            }
            let mut winner = None;
            for h in handles {
                if let Some(run) = h.join().unwrap() { assert!(winner.is_none()); winner = Some(run); }
            }
            winner.unwrap()
        });
        r.bytes()[0] = 42;
        let w = match r.suspend() { Ok(w) => w, Err(_) => panic!("suspend") };
        let other = b.start(&y).unwrap();
        let wb = match other.suspend() { Ok(w) => w, Err(_) => panic!("suspend") };
        assert!(a.resume(&wb).is_none() && b.resume(&w).is_none());
        let mut r = a.resume(&w).unwrap();
        assert_eq!(r.bytes()[0], 42);
        let w2 = match r.suspend() { Ok(w) => w, Err(_) => panic!("suspend") };
        assert!(a.resume(&w).is_none());
        let (run, cancelled) = thread::scope(|scope| {
            let wake = scope.spawn(|| a.resume(&w2));
            let cancel = scope.spawn(|| a.cancel(&x));
            (wake.join().unwrap(), cancel.join().unwrap())
        });
        assert!(cancelled && a.admit(0, false).is_none());
        if let Some(run) = run {
            assert!(!a.acknowledge(&x));
            let run = match run.suspend() { Ok(_) => panic!("cancelled suspend"), Err(r) => r };
            drop(run);
        } else {
            assert!(a.resume(&w2).is_none());
            assert!(a.acknowledge(&x));
        }
        assert!(b.cancel(&y) && b.acknowledge(&y));
        a.check(); b.check();
        let next = a.admit(0, false).unwrap();
        assert!(!a.cancel(&x) && a.start(&x).is_none() && a.resume(&w2).is_none());
        drop(a.start(&next).unwrap()); a.check();
    }
    let s = Slot::new(0);
    s.lock().generation = u64::MAX;
    assert!(s.admit(0, false).is_none()); s.check();
    println!("OWNED_CONTINUATION_PASS trials=256 contenders=8");
}
