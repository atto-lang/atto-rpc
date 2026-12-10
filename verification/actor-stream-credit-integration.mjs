// Integrated host reference: frame reservation precedes allocation.
// Logical retained buffer accounting, not allocator/GC or socket guarantees.
const H=152, MAX=65536;
function length(h){
 const v=new DataView(h.buffer,h.byteOffset,h.byteLength);
 if(v.getUint32(0)!==0x4154544f||v.getUint32(4)!==0x01010000||v.getUint32(148)!==0)throw Error("header");
 const n=v.getUint32(144);if(n>MAX)throw Error("size");
 for(let i=0;i<13;i++)if(v.getBigUint64(8+8*i)===0n)throw Error("identity");
 return H+n;
}
class Ledger {
 #entries=new Map();#next=1;#used=0;#local=[0,0];#count=[0,0];
 constructor(bytes,messages,localBytes,localMessages){
  for(const n of [bytes,messages,localBytes,localMessages])if(!Number.isSafeInteger(n)||n<0)throw Error("limit");
  this.limits=Object.freeze([bytes,messages,localBytes,localMessages]);
 }
 reserve(actor,n){
  if(![0,1].includes(actor)||!Number.isSafeInteger(n)||n<H||n>H+MAX)throw Error("reservation");
  const [b,m,lb,lm]=this.limits;
  if(n>b-this.#used||this.#entries.size>=m||n>lb-this.#local[actor]||this.#count[actor]>=lm)return null;
  if(this.#next===Number.MAX_SAFE_INTEGER)throw Error("exhaustion");
  const id=this.#next++,r={actor,n,phase:"reserved",frame:null};
  this.#entries.set(id,r);this.#used+=n;this.#local[actor]+=n;this.#count[actor]++;return id;
 }
 #get(actor,id,phase){const r=this.#entries.get(id);if(!r||r.actor!==actor||r.phase!==phase)throw Error("ticket/phase");return r}
 allocate(actor,id,fail=false){
  const r=this.#get(actor,id,"reserved");if(r.frame)throw Error("already allocated");
  if(fail)throw Error("injected allocation failure");
  r.frame=new Uint8Array(r.n);
 }
 write(actor,id,offset,bytes){
  const r=this.#get(actor,id,"reserved");if(!r.frame||offset<0||bytes.length>r.n-offset)throw Error("write");
  r.frame.set(bytes,offset);
 }
 publish(actor,id){const r=this.#get(actor,id,"reserved");if(!r.frame)throw Error("unallocated");r.phase="queued"}
 claim(actor,id){this.#get(actor,id,"queued").phase="running"}
 release(actor,id,phase){
  const r=this.#get(actor,id,phase);r.frame=null;this.#entries.delete(id);this.#used-=r.n;this.#local[actor]-=r.n;this.#count[actor]--;
 }
 snapshot(){return {bytes:this.#used,count:this.#entries.size,local:[...this.#local],counts:[...this.#count]}}
 check(){
  let bytes=0,allocated=0;const local=[0,0],counts=[0,0];
  for(const r of this.#entries.values()){bytes+=r.n;local[r.actor]+=r.n;counts[r.actor]++;allocated+=r.frame?.length||0;if(r.frame&&r.frame.length!==r.n)throw Error("allocation mismatch")}
  if(bytes!==this.#used||allocated>bytes||local.some((n,i)=>n!==this.#local[i])||counts.some((n,i)=>n!==this.#count[i]))throw Error("conservation");
  if(bytes>this.limits[0]||this.#entries.size>this.limits[1]||local.some(n=>n>this.limits[2])||counts.some(n=>n>this.limits[3]))throw Error("capacity");
 }
}
class Receiver {
 #header=new Uint8Array(H);#used=0;#id=null;#size=0;#closed=false;
 constructor(ledger,actor){this.ledger=ledger;this.actor=actor}
 feed(chunk,fail=false){
  if(this.#closed||!(chunk instanceof Uint8Array))throw Error("closed or invalid chunk");
  let consumed=0;
  try{
   if(this.#used<H){const n=Math.min(H-this.#used,chunk.length);this.#header.set(chunk.subarray(0,n),this.#used);this.#used+=n;consumed=n;if(this.#used<H)return {consumed,ticket:null,blocked:false}}
   if(this.#id===null){
    this.#size=length(this.#header);this.#id=this.ledger.reserve(this.actor,this.#size);
    if(this.#id===null)return {consumed,ticket:null,blocked:true};
    this.ledger.allocate(this.actor,this.#id,fail);this.ledger.write(this.actor,this.#id,0,this.#header);
   }
   const n=Math.min(this.#size-this.#used,chunk.length-consumed);
   this.ledger.write(this.actor,this.#id,this.#used,chunk.subarray(consumed,consumed+n));this.#used+=n;consumed+=n;
   if(this.#used<this.#size)return {consumed,ticket:null,blocked:false};
   const ticket=this.#id;this.ledger.publish(this.actor,ticket);this.#id=null;this.#used=0;return {consumed,ticket,blocked:false};
  }catch(e){this.close();throw e}
 }
 close(){if(this.#id!==null)this.ledger.release(this.actor,this.#id,"reserved");this.#id=null;this.#used=0;this.#closed=true}
}
const must=x=>{if(!x)throw Error("test")};
function frame(n){const b=new Uint8Array(H+n),v=new DataView(b.buffer);v.setUint32(0,0x4154544f);v.setUint32(4,0x01010000);for(let i=0;i<13;i++)v.setBigUint64(8+8*i,BigInt(i+1));v.setUint32(144,n);return b}
let cases=0;
for(const n of [0,1,3,255,65536]){
 const b=frame(n);
 for(const split of new Set([0,1,H-1,H,H+1,b.length-1,b.length].filter(x=>x>=0&&x<=b.length))){
  const l=new Ledger(b.length,1,b.length,1),r=new Receiver(l,0),q=new Receiver(l,1);
  const x=r.feed(b.subarray(0,split));l.check();
  const t=x.ticket??r.feed(b.subarray(split)).ticket;must(t!==null);l.check();
  must(l.snapshot().bytes===b.length);
  const y=q.feed(b);must(y.blocked&&y.consumed===H);l.check();
  l.claim(0,t);l.check();must(q.feed(b.subarray(H)).blocked);
  l.release(0,t,"running");l.check();
  const z=q.feed(b.subarray(H));must(z.ticket!==null&&!z.blocked);l.check();
  l.release(1,z.ticket,"queued");must(l.snapshot().bytes===0);l.check();cases++;
 }
}
for(const n of [0,1,65536]){
 const b=frame(n),l=new Ledger(b.length,1,b.length,1);
 const r=new Receiver(l,0);let rejected=false;try{r.feed(b,true)}catch(e){rejected=true}must(rejected&&l.snapshot().bytes===0);l.check();cases++;
 if(n){const q=new Receiver(l,0);q.feed(b.subarray(0,H));must(l.snapshot().bytes===b.length);q.close();must(l.snapshot().bytes===0);l.check();cases++}
}
// Invalid header is rejected before any credit consumption.
const b=frame(0);b[0]^=1;const l=new Ledger(H,1,H,1),r=new Receiver(l,0);let rejected=false;try{r.feed(b)}catch(e){rejected=true}must(rejected&&l.snapshot().count===0);l.check();cases++;
console.log(JSON.stringify({cases,headerBytes:H,maxPayload:MAX,scope:"logical buffer ownership"}));
