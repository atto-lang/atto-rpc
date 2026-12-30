// Serialized, in-memory reference ledger; not a concurrent runtime.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Limit { bytes: u64, messages: u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase { Reserved, Queued, Running }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Ticket { actor: usize, generation: u64, serial: u64 }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Entry { ticket: Ticket, bytes: u64, phase: Phase }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Error { Actor, Generation, Limit, Exhausted, Allocation, Ticket, Phase }
#[derive(Debug, PartialEq, Eq)]
struct Ledger {
    limits: [Limit; 2], global_limit: Limit, usage: [Limit; 2],
    global: Limit, generations: [u64; 2], next: u64, entries: Vec<Entry>
}
const ZERO: Limit = Limit { bytes: 0, messages: 0 };
fn add(a: Limit, bytes: u64, limit: Limit) -> Result<Limit, Error> {
    let n = Limit { bytes: a.bytes.checked_add(bytes).ok_or(Error::Limit)?,
                    messages: a.messages.checked_add(1).ok_or(Error::Limit)? };
    if n.bytes > limit.bytes || n.messages > limit.messages { return Err(Error::Limit); }
    Ok(n)
}
impl Ledger {
    fn new(global_limit: Limit, limits: [Limit; 2]) -> Self {
        Self { limits, global_limit, usage: [ZERO;2], global: ZERO,
               generations: [1;2], next: 1, entries: Vec::new() }
    }
    // The injection hook is for deterministic pre-allocation failure testing only.
    fn reserve(&mut self, actor: usize, generation: u64, bytes: u64, fail_alloc: bool) -> Result<Ticket, Error> {
        let current = *self.generations.get(actor).ok_or(Error::Actor)?;
        if current != generation { return Err(Error::Generation); }
        let next = self.next.checked_add(1).ok_or(Error::Exhausted)?;
        let global = add(self.global, bytes, self.global_limit)?;
        let local = add(self.usage[actor], bytes, self.limits[actor])?;
        if fail_alloc { return Err(Error::Allocation); }
        self.entries.try_reserve(1).map_err(|_| Error::Allocation)?;
        let ticket = Ticket { actor, generation, serial: self.next };
        self.entries.push(Entry { ticket, bytes, phase: Phase::Reserved });
        self.next = next; self.global = global; self.usage[actor] = local;
        Ok(ticket)
    }
    fn locate(&self, t: Ticket) -> Result<usize, Error> {
        if self.generations.get(t.actor).copied() != Some(t.generation) { return Err(Error::Generation); }
        self.entries.iter().position(|e| e.ticket == t).ok_or(Error::Ticket)
    }
    fn advance(&mut self, t: Ticket, from: Phase, to: Phase) -> Result<(), Error> {
        let i = self.locate(t)?;
        if self.entries[i].phase != from { return Err(Error::Phase); }
        self.entries[i].phase = to; Ok(())
    }
    fn publish(&mut self, t: Ticket) -> Result<(), Error> { self.advance(t, Phase::Reserved, Phase::Queued) }
    fn claim(&mut self, t: Ticket) -> Result<(), Error> { self.advance(t, Phase::Queued, Phase::Running) }
    fn release(&mut self, t: Ticket, settle: bool) -> Result<(), Error> {
        let i = self.locate(t)?;
        let e = self.entries[i];
        if (e.phase == Phase::Running) != settle { return Err(Error::Phase); }
        // All counters are private and conserved; only a live entry is refundable.
        self.entries.swap_remove(i);
        self.global.bytes -= e.bytes; self.global.messages -= 1;
        self.usage[t.actor].bytes -= e.bytes; self.usage[t.actor].messages -= 1;
        Ok(())
    }
    fn retire(&mut self, actor: usize) -> Result<(), Error> {
        let g = *self.generations.get(actor).ok_or(Error::Actor)?;
        if self.usage[actor] != ZERO { return Err(Error::Phase); }
        self.generations[actor] = g.checked_add(1).ok_or(Error::Exhausted)?;
        Ok(())
    }
    fn check(&self) {
        let mut actual = [ZERO;2]; let mut total = ZERO;
        for e in &self.entries {
            assert_eq!(self.generations[e.ticket.actor], e.ticket.generation);
            actual[e.ticket.actor].bytes += e.bytes; actual[e.ticket.actor].messages += 1;
            total.bytes += e.bytes; total.messages += 1;
        }
        assert_eq!(actual,self.usage); assert_eq!(total,self.global);
        for (a,l) in self.usage.iter().zip(self.limits) { assert!(a.bytes<=l.bytes&&a.messages<=l.messages); }
        assert!(total.bytes<=self.global_limit.bytes&&total.messages<=self.global_limit.messages);
    }
}
fn main() {
    let lim = |bytes,messages| Limit{bytes,messages};
    let mut cases=0;
    for global_bytes in 0..=4 { for global_messages in 0..=3 {
      for actor_bytes in 0..=3 { for actor_messages in 0..=2 {
        for a in 0..=3 { for b in 0..=3 {
            let mut l=Ledger::new(lim(global_bytes,global_messages),[lim(actor_bytes,actor_messages);2]);
            let x=l.reserve(0,1,a,false);
            assert_eq!(x.is_ok(),a<=global_bytes&&a<=actor_bytes&&global_messages>=1&&actor_messages>=1);
            l.check();
            let used=l.global;
            let y=l.reserve(1,1,b,false);
            assert_eq!(y.is_ok(),used.bytes+b<=global_bytes&&used.messages<global_messages&&b<=actor_bytes&&actor_messages>=1);
            l.check();
            if let Ok(t)=x {
                assert_eq!(l.claim(t),Err(Error::Phase));
                l.publish(t).unwrap(); l.claim(t).unwrap();
                assert_eq!(l.release(t,false),Err(Error::Phase));
                l.release(t,true).unwrap(); assert_eq!(l.release(t,true),Err(Error::Ticket));
            }
            if let Ok(t)=y { l.release(t,false).unwrap(); }
            l.check(); assert_eq!(l.global,ZERO); cases+=1;
        }}
      }}
    }}
    let mut l=Ledger::new(lim(10,1),[lim(10,2);2]);
    assert_eq!(l.reserve(0,1,1,true),Err(Error::Allocation));
    assert_eq!(l.next,1); assert_eq!(l.global,ZERO); l.check();
    let t=l.reserve(0,1,1,false).unwrap();
    assert_eq!(l.reserve(1,1,1,false),Err(Error::Limit));
    assert_eq!(l.retire(0),Err(Error::Phase));
    assert_eq!(l.publish(Ticket{actor:1,..t}),Err(Error::Ticket));
    l.release(t,false).unwrap(); l.retire(0).unwrap();
    assert_eq!(l.publish(t),Err(Error::Generation));
    assert_eq!(l.reserve(0,1,1,false),Err(Error::Generation));
    l.next=u64::MAX;
    assert_eq!(l.reserve(0,2,1,false),Err(Error::Exhausted)); l.check();
    println!("MAILBOX_LEDGER_PASS capacity_cases={cases} explicit_lifecycle=true");
}
