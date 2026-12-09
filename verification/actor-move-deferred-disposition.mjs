// Abstract two-resource move and deferred-cleanup model.
// Resource identities 1 and 2 are issued at most once per invocation.
// Deferred cleanup is identity-bound, LIFO, and runs during explicit unwind.
// No inferred exception edges, actual MIR, allocator, or liveness claim.
const initial={slots:[0,0],issued:0,disposed:0,stack:[],mode:"normal"};
const actions=[
 ...[0,1].flatMap(i=>[1,2].map(r=>({k:"acquire",i,r}))),
 ...[0,1].flatMap(i=>["move","defer","drop","use"].map(k=>({k,i}))),
 {k:"return"},{k:"throw"},{k:"cancel"},{k:"cleanup"},{k:"exit"}
];
function step(s,a,mutant=""){
 const t={...s,slots:[...s.slots],stack:[...s.stack]},i=a.i,r=s.slots[i];
 if(s.mode==="done")return null;
 switch(a.k){
 case "acquire":
  if(s.mode!=="normal"||r||(s.issued&(1<<a.r)))return null;
  t.slots[i]=a.r;t.issued|=1<<a.r;break;
 case "move":
  if(s.mode!=="normal"||!r||(s.slots[1-i]&&mutant!=="overwrite"))return null;
  t.slots[1-i]=r;if(mutant!=="copy")t.slots[i]=0;break;
 case "defer":
  if(s.mode!=="normal"||!r||(s.stack.includes(r)&&mutant!=="duplicate-defer"))return null;
  t.stack.push(r);break;
 case "use":
  if(s.mode!=="normal"||!r)return null;break;
 case "drop":
  if(!r||s.stack.includes(r))return null;
  t.slots[i]=0;t.disposed|=1<<r;break;
 case "return":case "throw":case "cancel":
  if(s.mode!=="normal")return null;t.mode=a.k;break;
 case "cleanup":{
  if(s.mode==="normal"||!s.stack.length)return null;
  const d=mutant==="fifo"?t.stack.shift():t.stack.pop();
  const j=t.slots.indexOf(d);if(j<0)return null;
  t.slots[j]=0;t.disposed|=1<<d;break;
 }
 case "exit":
  if(s.mode==="normal"||s.stack.length||(s.slots.some(Boolean)&&mutant!=="leak-exit"))return null;
  t.mode="done";break;
 default:throw Error("action");
 }
 return t;
}
function invariant(s,a,t){
 const live=t.slots.filter(Boolean),liveMask=live.reduce((m,r)=>m|(1<<r),0);
 if(new Set(live).size!==live.length)return "duplicate-owner";
 if((liveMask&t.disposed)!==0||(liveMask|t.disposed)!==t.issued)return "conservation";
 if(new Set(t.stack).size!==t.stack.length)return "duplicate-defer";
 if(t.stack.some(r=>!live.includes(r)))return "dangling-defer";
 if(a.k==="cleanup"&&(t.disposed^s.disposed)!==(1<<s.stack.at(-1)))return "cleanup-order";
 if(t.mode==="done"&&(live.length||t.stack.length||t.issued!==t.disposed))return "exit-leak";
 return null;
}
// Independent relational oracle uses identity-to-location maps and an immutable
// obligation list, not slot updates or bit-mask accounting.
function oracle(s,a){
 const loc=new Map(s.slots.flatMap((r,i)=>r?[[r,i]]:[]));
 const issued=new Set([1,2].filter(r=>s.issued&(1<<r)));
 const disposed=new Set([1,2].filter(r=>s.disposed&(1<<r)));
 const obligations=[...s.stack];let mode=s.mode;
 const resource=[...loc].find(([,j])=>j===a.i)?.[0];
 if(mode==="done")return null;
 if(a.k==="acquire"){
  if(mode!=="normal"||resource!==undefined||issued.has(a.r))return null;
  issued.add(a.r);loc.set(a.r,a.i)
 }else if(a.k==="move"){
  if(mode!=="normal"||resource===undefined||[...loc.values()].includes(1-a.i))return null;
  loc.set(resource,1-a.i)
 }else if(a.k==="defer"){
  if(mode!=="normal"||resource===undefined||obligations.includes(resource))return null;
  obligations.push(resource)
 }else if(a.k==="use"){
  if(mode!=="normal"||resource===undefined)return null
 }else if(a.k==="drop"){
  if(resource===undefined||obligations.includes(resource))return null;
  loc.delete(resource);disposed.add(resource)
 }else if(["return","throw","cancel"].includes(a.k)){
  if(mode!=="normal")return null;mode=a.k
 }else if(a.k==="cleanup"){
  if(mode==="normal"||!obligations.length)return null;
  const r=obligations.pop();if(!loc.delete(r))throw Error("oracle lost resource");disposed.add(r)
 }else if(a.k==="exit"){
  if(mode==="normal"||loc.size||obligations.length)return null;mode="done"
 }else throw Error("oracle action");
 const slots=[0,0];for(const [r,i] of loc)slots[i]=r;
 const mask=set=>[...set].reduce((m,r)=>m|(1<<r),0);
 return {slots,issued:mask(issued),disposed:mask(disposed),stack:obligations,mode};
}
function explore(mutant=""){
 const q=[initial],seen=new Set([JSON.stringify(initial)]);let enabled=0,rejected=0;
 for(let j=0;j<q.length;j++)for(const a of actions){
  const s=q[j],t=step(s,a,mutant);
  if(!mutant&&JSON.stringify(t)!==JSON.stringify(oracle(s,a)))throw Error("oracle disagreement");
  if(!t){rejected++;continue}enabled++;
  const v=invariant(s,a,t);if(v)return {violation:v};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
const result=explore();if(result.violation||!result.enabled)throw Error(JSON.stringify(result));
const controls={copy:"duplicate-owner",overwrite:"conservation","duplicate-defer":"duplicate-defer",fifo:"cleanup-order","leak-exit":"exit-leak"};
for(const [m,want] of Object.entries(controls)){
 const r=explore(m);if(r.violation!==want)throw Error(m+JSON.stringify(r))
}
// Explicit witness: defer identity survives a move, then exceptional cleanup.
let s=initial;
for(const a of [{k:"acquire",i:0,r:1},{k:"defer",i:0},{k:"move",i:0},{k:"throw"},{k:"cleanup"},{k:"exit"}]){
 const t=step(s,a);if(!t||invariant(s,a,t))throw Error("witness");s=t
}
if(s.mode!=="done"||s.disposed!==2)throw Error("witness disposition");
console.log(JSON.stringify({result,negativeControls:Object.keys(controls).length,explicitWitnesses:1,scope:"two unique resources, two slots, identity-bound deferred LIFO cleanup"}));
