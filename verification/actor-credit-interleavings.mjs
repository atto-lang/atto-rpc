// Explicit interleaving model for serialized reservation and deferred refund.
// Two competing clients, one global message slot; byte budget is independent.
// A lock serializes the check/charge transaction, while release is outside it.
const CAP=3, COUNT=1;
const initial={lock:-1,bytes:0,count:0,p:[{phase:"idle",n:0},{phase:"idle",n:0}]};
const actions=[0,1].flatMap(i=>[...[1,2,3].map(n=>({i,k:"begin",n})),...["lock","check","charge","unlock","allocate","fail","drop","refund"].map(k=>({i,k}))]);
const held=p=>["charged","reserved","allocated","released"].includes(p);
function step(s,a,m=""){
 const t={...s,p:s.p.map(x=>({...x}))},r=t.p[a.i],i=a.i;
 switch(a.k){
 case "begin":if(r.phase!=="idle")return null;r.n=a.n;r.phase="waiting";break;
 case "lock":if(r.phase!=="waiting"||(s.lock!==-1&&m!=="split-check"))return null;t.lock=i;r.phase="locked";break;
 case "check":
  if(r.phase!=="locked"||(s.lock!==i&&m!=="split-check"))return null;
  if(s.bytes+r.n>CAP||s.count>=COUNT){r.phase="denied";break}
  r.phase="checked";break;
 case "charge":
  if(r.phase!=="checked"||(s.lock!==i&&m!=="split-check"))return null;
  t.bytes+=r.n;t.count++;r.phase="charged";break;
 case "unlock":
  if(!["charged","denied"].includes(r.phase)||(s.lock!==i&&m!=="split-check"))return null;
  if(s.lock===i)t.lock=-1;
  r.phase=r.phase==="charged"?"reserved":"done";break;
 case "allocate":if(r.phase!=="reserved")return null;r.phase="allocated";break;
 case "fail":if(r.phase!=="reserved")return null;r.phase="released";break;
 case "drop":if(r.phase!=="allocated")return null;r.phase="released";break;
 case "refund":
  if(r.phase!=="released"&&!(m==="early-refund"&&r.phase==="allocated"))return null;
  // Refund is an atomic counter update under the same lock, abstracted as one step.
  if(s.lock!==-1&&m!=="refund-overlap")return null;
  t.bytes-=r.n;t.count--;if(m==="double-refund")t.count--;
  r.phase="done";break;
 default:throw Error("unknown");
 }
 return t;
}
function check(s,a,t){
 if(a.k==="refund"&&s.p[a.i].phase!=="released")return "refund before release";
 if(a.k==="refund"&&s.lock!==-1)return "refund overlaps transaction";
 if(t.bytes>CAP||t.count>COUNT)return "over-admission";
 const active=t.p.filter(r=>held(r.phase));
 if(t.bytes!==active.reduce((n,r)=>n+r.n,0)||t.count!==active.length)return "conservation";
 return null;
}
function explore(m=""){
 const q=[initial],seen=new Set([JSON.stringify(initial)]);let enabled=0,rejected=0;
 for(let i=0;i<q.length;i++)for(const a of actions){
  const s=q[i],t=step(s,a,m);if(!t){rejected++;continue}
  enabled++;const v=check(s,a,t);if(v)return {violation:v,states:seen.size,enabled};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
const result=explore();if(result.violation||!result.enabled)throw Error(JSON.stringify(result));
const controls={"split-check":"over-admission","early-refund":"refund before release","refund-overlap":"refund overlaps transaction","double-refund":"conservation"};
for(const [m,want] of Object.entries(controls)){const r=explore(m);if(r.violation!==want)throw Error(m+":"+JSON.stringify(r))}
console.log(JSON.stringify({result,negativeControls:Object.keys(controls).length,bounds:{clients:2,bytes:CAP,messages:COUNT}}));
