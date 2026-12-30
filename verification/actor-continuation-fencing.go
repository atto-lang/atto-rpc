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
type activation struct { generation uint64; marker byte }
type wake struct { owner *slot; generation, attempt uint64 }
type cleanup struct { generation uint64; marker byte }
type slot struct {
 mu sync.Mutex
 p phase
 generation, attempt uint64
 cancelled, charged bool
 current *activation
 active *lease
 pending *cleanup
}
func (s *slot) admit() *activation {
 s.mu.Lock(); defer s.mu.Unlock()
 if s.p!=idle || s.generation==^uint64(0) {return nil}
 s.generation++; s.attempt=0; s.cancelled=false; s.charged=true; s.p=queued
 s.current=&activation{generation:s.generation};return s.current
}
func (s *slot) grant() *lease {
 l:=&lease{generation:s.generation,attempt:s.attempt};s.active=l;s.p=running;return l
}
func (s *slot) start(a *activation) *lease {
 s.mu.Lock(); defer s.mu.Unlock()
 if a==nil || s.current!=a || s.p!=queued || s.cancelled{return nil};return s.grant()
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
func (s *slot) cancel(a *activation) bool {
 s.mu.Lock();defer s.mu.Unlock()
 if a==nil || s.current!=a || s.cancelled || (s.p!=queued&&s.p!=running&&s.p!=suspended){return false}
 s.cancelled=true;return true
}
func (s *slot) drain() *cleanup {
 s.active=nil;s.p=draining;c:=&cleanup{generation:s.generation};s.pending=c;return c
}
func (s *slot) finish(l *lease) *cleanup {
 s.mu.Lock();defer s.mu.Unlock()
 if s.p!=running || l==nil || s.active!=l{return nil};return s.drain()
}
func (s *slot) acknowledge(a *activation) *cleanup {
 s.mu.Lock();defer s.mu.Unlock()
 if a==nil || s.current!=a || !s.cancelled || (s.p!=queued&&s.p!=suspended){return nil};return s.drain()
}
func (s *slot) release(c *cleanup) bool {
 s.mu.Lock();defer s.mu.Unlock()
 if s.p!=draining || c==nil || s.pending!=c{return false}
 s.pending=nil;s.current=nil;s.charged=false;s.cancelled=false;s.p=idle;return true
}
func (s *slot) check() {
 s.mu.Lock();defer s.mu.Unlock()
 must((s.p==running)==(s.active!=nil));must((s.p==draining)==(s.pending!=nil));must(s.charged==(s.p!=idle));must((s.current!=nil)==s.charged);if s.current!=nil{must(s.current.generation==s.generation)}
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
  s:=&slot{};a:=s.admit();must(a!=nil);l:=race(8,func()*lease{return s.start(a)});s.check()
  w,ok:=s.suspend(l);must(ok);l2:=race(8,func()*lease{return s.resume(w)});must(s.finish(l)==nil)
  w2,ok:=s.suspend(l2);must(ok);must(s.resume(w)==nil)
  gate:=make(chan struct{});out:=make(chan *lease,1);done:=make(chan bool,1)
  go func(){<-gate;out<-s.resume(w2)}();go func(){<-gate;done<-s.cancel(a)}();close(gate)
  winner:=<-out;must(<-done);s.check();must(s.admit()==nil)
  var c *cleanup
  if winner!=nil{must(s.acknowledge(a)==nil);c=s.finish(winner)}else{must(s.resume(w2)==nil);c=s.acknowledge(a)}
  must(c!=nil);s.check();must(s.admit()==nil);must(s.release(c));must(!s.release(c));s.check()
  a2:=s.admit();must(a2!=nil);must(!s.cancel(a));must(s.start(a)==nil);must(s.acknowledge(a)==nil);l3:=s.start(a2);w3,ok:=s.suspend(l3);must(ok);must(s.resume(w2)==nil)
  l4:=s.resume(w3);must(l4!=nil);c2:=s.finish(l4);must(!s.release(c));must(s.release(c2));s.check()
 }
 s:=&slot{generation:^uint64(0)};must(s.admit()==nil);s.check()
 s=&slot{};a:=s.admit();must(a!=nil);l:=s.start(a);s.attempt=^uint64(0);_,ok:=s.suspend(l);must(!ok);must(s.release(s.finish(l)));s.check()
 // Equal generation/attempt counters on different slots are not interchangeable.
 for i:=0;i<trials;i++{
  a,b:=&slot{},&slot{};aa,ab:=a.admit(),b.admit();must(aa!=nil&&ab!=nil)
  must(aa.generation==ab.generation);must(a.start(ab)==nil&&b.start(aa)==nil)
  must(!a.cancel(ab)&&!b.cancel(aa));must(!a.cancel(nil)&&a.start(nil)==nil)
  la,lb:=a.start(aa),b.start(ab);must(a.finish(lb)==nil&&b.finish(la)==nil)
  wa,oka:=a.suspend(la);wb,okb:=b.suspend(lb);must(oka&&okb)
  must(wa.generation==wb.generation&&wa.attempt==wb.attempt)
  must(a.resume(wb)==nil&&b.resume(wa)==nil)
  la,lb=a.resume(wa),b.resume(wb);must(la!=nil&&lb!=nil)
  ca,cb:=a.finish(la),b.finish(lb);must(ca!=nil&&cb!=nil)
  must(!a.release(cb)&&!b.release(ca));must(a.release(ca)&&b.release(cb))
  a.check();b.check()
  aa2,ab2:=a.admit(),b.admit();must(aa2!=nil&&ab2!=nil)
  must(a.start(aa)==nil&&!a.cancel(aa));must(a.cancel(aa2)&&b.cancel(ab2))
  must(a.acknowledge(ab2)==nil&&b.acknowledge(aa2)==nil&&a.acknowledge(aa)==nil)
  must(a.acknowledge(nil)==nil);must(a.release(a.acknowledge(aa2))&&b.release(b.acknowledge(ab2)))
  a.check();b.check()
 }
 fmt.Printf("CONTINUATION_FENCING_PASS trials=%d contenders=8 foreign_slot_and_activation_trials=%d\n",trials,trials)
}
