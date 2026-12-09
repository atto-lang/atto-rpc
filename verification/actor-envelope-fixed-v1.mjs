// Candidate fixed binary envelope for review, NOT a ratified wire protocol.
// No authentication, semantic digest verification, storage, or network I/O.
// Inputs are complete, already bounded frames. Streaming preflight accepts a fixed header.
const H=152, MAX=65536;
const F=["cluster","tenant","namespace","actor","incarnation","operation","schema","principal","command","term","epoch","attempt","deadline"];
const MAX64=(1n<<64n)-1n;
function fail(s){throw new Error(s)}
function view(b){return new DataView(b.buffer,b.byteOffset,b.byteLength)}
function prefix(b){
 if(!(b instanceof Uint8Array)||b.length<H)fail("truncated header");
 const v=view(b);
 if(v.getUint32(0)!==0x4154544f||v.getUint8(4)!==1||v.getUint8(5)!==1||v.getUint16(6)!==0)fail("unsupported header");
 const n=v.getUint32(144);
 if(n>MAX||v.getUint32(148)!==0)fail("invalid length/reserved");
 for(let i=0;i<F.length;i++)if(v.getBigUint64(8+8*i)===0n)fail("zero identity");
 return H+n;
}
function encode(e){
 if(!e||!(e.payload instanceof Uint8Array)||e.payload.length>MAX||!(e.digest instanceof Uint8Array)||e.digest.length!==32)fail("invalid payload/digest");
 for(const f of F)if(typeof e[f]!=="bigint"||e[f]<=0n||e[f]>MAX64)fail("invalid identity");
 const b=new Uint8Array(H+e.payload.length),v=view(b);
 v.setUint32(0,0x4154544f);v.setUint8(4,1);v.setUint8(5,1);
 F.forEach((f,i)=>v.setBigUint64(8+8*i,e[f]));
 b.set(e.digest,112);v.setUint32(144,e.payload.length);b.set(e.payload,H);
 return b;
}
function decode(b){
 const n=prefix(b);if(b.length!==n)fail("frame length mismatch");
 const v=view(b),e={};
 F.forEach((f,i)=>e[f]=v.getBigUint64(8+8*i));
 e.digest=b.slice(112,144);e.payload=b.slice(H);
 return e;
}
const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const fixture=Object.fromEntries(F.map((f,i)=>[f,BigInt(i+1)]));
fixture.digest=Uint8Array.from({length:32},(_,i)=>i);
fixture.payload=Uint8Array.of(0,127,255);
let positives=0,negatives=0;
function must(x){if(!x)fail("test failed")}
function rejects(fn){let rejected=false;try{fn()}catch(e){rejected=true}must(rejected);negatives++}
for(const n of [0,1,3,255,256,65535,65536]){
 for(const id of [1n,256n,9007199254740993n,MAX64]){
  const e={...fixture,actor:id,payload:Uint8Array.from({length:n},(_,i)=>i%256)};
  const b=encode(e),d=decode(b);
  must(F.every(f=>d[f]===e[f])&&equal(d.digest,e.digest)&&equal(d.payload,e.payload)&&equal(encode(d),b));
  must(prefix(b.subarray(0,H))===b.length);positives++;
 }
}
const b=encode(fixture);
for(let n=0;n<b.length;n++)rejects(()=>decode(b.subarray(0,n)));
for(let i=0;i<F.length;i++){
 const c=b.slice();view(c).setBigUint64(8+i*8,0n);rejects(()=>decode(c));
 for(const bad of [0n,-1n,MAX64+1n,1])rejects(()=>encode({...fixture,[F[i]]:bad}));
}
for(const offset of [0,4,5,6,7,148,149,150,151]){
 const c=b.slice();c[offset]^=1;rejects(()=>decode(c));
}
for(const len of [0,2,4,MAX+1,0xffffffff]){
 const c=b.slice();view(c).setUint32(144,len);rejects(()=>decode(c));
}
rejects(()=>decode(new Uint8Array(b.length+1).map((_,i)=>b[i]||0)));
rejects(()=>encode({...fixture,digest:new Uint8Array(31)}));
rejects(()=>encode({...fixture,payload:new Uint8Array(MAX+1)}));
// Exact golden bytes written independently of the encoder.
const hex=x=>Array.from(x,c=>c.toString(16).padStart(2,"0")).join("");
const expected="4154544f01010000"+Array.from({length:13},(_,i)=>(i+1).toString(16).padStart(16,"0")).join("")+Array.from({length:32},(_,i)=>i.toString(16).padStart(2,"0")).join("")+"0000000300000000007fff";
must(hex(b)===expected);positives++;
const detached=decode(b);b[H]=99;must(detached.payload[0]===0);positives++;
console.log(JSON.stringify({positiveCases:positives,rejectedCases:negatives,headerBytes:H,maxPayload:MAX,goldenHex:expected}));
