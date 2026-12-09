// Candidate bounded one-frame pull receiver; no networking/authentication.
const H=152, MAX=65536;
function total(h){
 const v=new DataView(h.buffer,h.byteOffset,h.byteLength);
 if(v.getUint32(0)!==0x4154544f||v.getUint32(4)!==0x01010000||v.getUint32(148)!==0)throw Error("header");
 const n=v.getUint32(144);if(n>MAX)throw Error("size");
 for(let i=0;i<13;i++)if(v.getBigUint64(8+8*i)===0n)throw Error("identity");
 return H+n;
}
class Receiver {
 #h=new Uint8Array(H);#frame=null;#used=0;#closed=false;
 get retainedBytes(){return this.#h.length+(this.#frame?.length||0)}
 feed(chunk){
  if(this.#closed)throw Error("closed");
  if(!(chunk instanceof Uint8Array))throw TypeError("chunk");
  let consumed=0;
  try {
   if(!this.#frame){
    const n=Math.min(H-this.#used,chunk.length);
    this.#h.set(chunk.subarray(0,n),this.#used);this.#used+=n;consumed=n;
    if(this.#used<H)return {consumed,frame:null};
    const size=total(this.#h);
    this.#frame=new Uint8Array(size);this.#frame.set(this.#h);
   }
   const n=Math.min(this.#frame.length-this.#used,chunk.length-consumed);
   this.#frame.set(chunk.subarray(consumed,consumed+n),this.#used);
   this.#used+=n;consumed+=n;
   if(this.#used!==this.#frame.length)return {consumed,frame:null};
   const frame=this.#frame;this.#frame=null;this.#used=0;
   return {consumed,frame};
  }catch(e){this.#closed=true;this.#frame=null;this.#used=0;throw e}
 }
 finish(){
  if(this.#closed)throw Error("closed");
  this.#closed=true;const incomplete=this.#used!==0;
  this.#frame=null;this.#used=0;
  if(incomplete)throw Error("truncated");
 }
}
const must=x=>{if(!x)throw Error("assertion")};
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
const golden="4154544f01010000"+Array.from({length:13},(_,i)=>(i+1).toString(16).padStart(16,"0")).join("")+Array.from({length:32},(_,i)=>i.toString(16).padStart(2,"0")).join("")+"0000000300000000007fff";
const sample=Uint8Array.from(golden.match(/../g),s=>parseInt(s,16));
function frame(n){const b=new Uint8Array(H+n);b.set(sample.subarray(0,H));new DataView(b.buffer).setUint32(144,n);for(let i=0;i<n;i++)b[H+i]=i%256;return b}
function join(a,b){const c=new Uint8Array(a.length+b.length);c.set(a);c.set(b,a.length);return c}
let positives=0,negatives=0,peak=0;
function checkChunks(chunks,expected){
 const r=new Receiver(),out=[];
 for(const c of chunks){
  let pos=0;
  while(pos<c.length){
   const x=r.feed(c.subarray(pos));must(x.consumed>0&&x.consumed<=c.length-pos);pos+=x.consumed;
   peak=Math.max(peak,r.retainedBytes);must(r.retainedBytes<=2*H+MAX);
   if(x.frame)out.push(x.frame);
  }
 }
 r.finish();must(out.length===expected.length&&out.every((b,i)=>hex(b)===hex(expected[i])));positives++;
}
for(let i=0;i<=sample.length;i++)checkChunks([sample.subarray(0,i),sample.subarray(i)],[sample]);
const pair=join(sample,frame(0));for(let i=0;i<=pair.length;i++)checkChunks([pair.subarray(0,i),pair.subarray(i)],[sample,frame(0)]);
const big=frame(MAX);for(const size of [1,7,151,152,153,4096,65536]){const chunks=[];for(let i=0;i<big.length;i+=size)chunks.push(big.subarray(i,i+size));checkChunks(chunks,[big])}
function rejects(fn){let failed=false;try{fn()}catch(e){failed=true}must(failed);negatives++}
for(let n=1;n<sample.length;n++){const r=new Receiver();r.feed(sample.subarray(0,n));rejects(()=>r.finish());rejects(()=>r.feed(sample))}
for(const off of [0,4,5,6,7,148,149,150,151]){const r=new Receiver(),b=sample.slice();b[off]^=1;rejects(()=>r.feed(b));must(r.retainedBytes===H);rejects(()=>r.feed(sample))}
for(let i=0;i<13;i++){const r=new Receiver(),b=sample.slice();b.fill(0,8+i*8,16+i*8);rejects(()=>r.feed(b));must(r.retainedBytes===H)}
for(const n of [MAX+1,0xffffffff]){const r=new Receiver(),b=sample.slice();new DataView(b.buffer).setUint32(144,n);rejects(()=>r.feed(b));must(r.retainedBytes===H)}
const r=new Receiver(),x=r.feed(pair);must(x.consumed===sample.length&&hex(x.frame)===golden);const y=r.feed(pair.subarray(x.consumed));must(y.consumed===H&&hex(y.frame)===hex(frame(0)));must(hex(x.frame)===golden);r.finish();positives++;
console.log(JSON.stringify({positives,negatives,peakRetainedBytes:peak,limit:2*H+MAX,goldenHex:golden}));
