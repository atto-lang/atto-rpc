// Executable host reference: mutex-serialized continuation grants.
// Trusted scheduler must stop executing before suspend/finish and destroy resources
// before release. No language-level ownership, fairness, or native Atto claim.
package main

import (
 "fmt"
 "sync"
)

type phase uint8
const (idle phase=iota; queued; running; suspended; draining)
type lease struct { generation, attempt uint64; marker byte }
type wake struct { owner *slot; generation, attempt uint64 }
type cleanup struct { generation uint64; marker byte }
type slot struct {
 mu sync.Mutex
 p phase
 generation, attempt uint64
 cancelled, charged bool
 active *lease
 pending *cleanup
}
func (s *slot) admit() bool {
 s.mu.Lock(); defer s.mu.Unlock()
 if s.p!=idle || s.generation==^uint64(0) {return false}
 s.generation++; s.attempt=0; s.cancelled=false; s.charged=true; s.p=queued; return true
}
func (s *slot) grant() *lease {
 l:=&lease{generation:s.generation,attempt:s.attempt};s.active=l;s.p=running;return l
}
func (s *slot) start() *lease {
 s.mu.Lock(); defer s.mu.Unlock()
 if s.p!=queued || s.cancelled{return nil};return s.grant()
}
func (s *slot) suspend(l *lease) (wake,bool) {
 s.mu.Lock(); defer s.mu.Unlock()
 if s.p!=running || l==nil || s.active!=l || s.cancelled || s.attempt==^uint64(0){return wake{},false}
 s.active=nil;s.attempt++;s.p=suspended;return wake{s,s.generation,s.attempt},true
}
func (s *slot) resume(w wake) *lease {
 s.mu.Lock();defer s.mu.Unlock()
 if s.p!=suspended || s.cancelled || w.owner!=s || w.generation!=s.generation || w.attempt!=s.attempt{return nil}
 return s.grant()
}
func (s *slot) cancel(g uint64) bool {
 s.mu.Lock();defer s.mu.Unlock()
 if g!=s.generation || s.cancelled || (s.p!=queued&&s.p!=running&&s.p!=suspended){return false}
 s.cancelled=true;return true
}
func (s *slot) drain() *cleanup {
 s.active=nil;s.p=draining;c:=&cleanup{generation:s.generation};s.pending=c;return c
}
func (s *slot) finish(l *lease) *cleanup {
 s.mu.Lock();defer s.mu.Unlock()
 if s.p!=running || l==nil || s.active!=l{return nil};return s.drain()
}
func (s *slot) acknowledge(g uint64) *cleanup {
 s.mu.Lock();defer s.mu.Unlock()
 if g!=s.generation || !s.cancelled || (s.p!=queued&&s.p!=suspended){return nil};return s.drain()
}
func (s *slot) release(c *cleanup) bool {
 s.mu.Lock();defer s.mu.Unlock()
 if s.p!=draining || c==nil || s.pending!=c{return false}
 s.pending=nil;s.charged=false;s.cancelled=false;s.p=idle;return true
}
func (s *slot) check() {
 s.mu.Lock();defer s.mu.Unlock()
 must((s.p==running)==(s.active!=nil));must((s.p==draining)==(s.pending!=nil));must(s.charged==(s.p!=idle))
}
func must(b bool){if !b{panic("invariant")}}
func race(n int, f func() *lease) *lease {
 gate:=make(chan struct{});out:=make(chan *lease,n);var wg sync.WaitGroup
 for i:=0;i<n;i++{wg.Add(1);go func(){defer wg.Done();<-gate;out<-f()}()};close(gate);wg.Wait();close(out)
 var winner *lease;for l:=range out{if l!=nil{must(winner==nil);winner=l}};must(winner!=nil);return winner
}
func main(){
 const trials=256
 for i:=0;i<trials;i++{
  s:=&slot{};must(s.admit());l:=race(8,s.start);s.check()
  w,ok:=s.suspend(l);must(ok);l2:=race(8,func()*lease{return s.resume(w)});must(s.finish(l)==nil)
  w2,ok:=s.suspend(l2);must(ok);must(s.resume(w)==nil)
  gate:=make(chan struct{});out:=make(chan *lease,1);done:=make(chan bool,1)
  go func(){<-gate;out<-s.resume(w2)}();go func(){<-gate;done<-s.cancel(w2.generation)}();close(gate)
  winner:=<-out;must(<-done);s.check();must(!s.admit())
  var c *cleanup
  if winner!=nil{must(s.acknowledge(w2.generation)==nil);c=s.finish(winner)}else{must(s.resume(w2)==nil);c=s.acknowledge(w2.generation)}
  must(c!=nil);s.check();must(!s.admit());must(s.release(c));must(!s.release(c));s.check()
  must(s.admit());must(!s.cancel(w2.generation));l3:=s.start();w3,ok:=s.suspend(l3);must(ok);must(s.resume(w2)==nil)
  l4:=s.resume(w3);must(l4!=nil);c2:=s.finish(l4);must(!s.release(c));must(s.release(c2));s.check()
 }
 s:=&slot{generation:^uint64(0)};must(!s.admit());s.check()
 s=&slot{};must(s.admit());l:=s.start();s.attempt=^uint64(0);_,ok:=s.suspend(l);must(!ok);must(s.release(s.finish(l)));s.check()
 // Equal generation/attempt counters on different slots are not interchangeable.
 for i:=0;i<trials;i++{
  a,b:=&slot{},&slot{};must(a.admit()&&b.admit())
  la,lb:=a.start(),b.start();must(a.finish(lb)==nil&&b.finish(la)==nil)
  wa,oka:=a.suspend(la);wb,okb:=b.suspend(lb);must(oka&&okb)
  must(wa.generation==wb.generation&&wa.attempt==wb.attempt)
  must(a.resume(wb)==nil&&b.resume(wa)==nil)
  la,lb=a.resume(wa),b.resume(wb);must(la!=nil&&lb!=nil)
  ca,cb:=a.finish(la),b.finish(lb);must(ca!=nil&&cb!=nil)
  must(!a.release(cb)&&!b.release(ca));must(a.release(ca)&&b.release(cb))
  a.check();b.check()
 }
 fmt.Printf("CONTINUATION_FENCING_PASS trials=%d contenders=8 foreign_slot_trials=%d\n",trials,trials)
}
