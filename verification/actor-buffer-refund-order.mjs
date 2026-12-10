// Abstract physical buffer lifetime model: release ownership before refund.
// No concurrent implementation or allocator/RSS guarantee.
const CAP=2, COUNT=1, N=2;
const init={slots:Array.from({length:N},()=>({p:"idle",n:0})),used:0,count:0};
const actions=[...Array.from({length:N},(_,i)=>i).flatMap(i=>[
 ...[1,2].map(n=>({i,k:"reserve",n})),
 ...["alloc","publish","claim","cancel","finish","drop","refund","fail"].map(k=>({i,k}))
])];
const live=p=>["allocated","queued","running","draining"].includes(p);
function step(s,a,m=""){
 const t={slots:s.slots.map(x=>({...x})),used:s.used,count:s.count},r=t.slots[a.i];
 switch(a.k){
 case "reserve":
  if(r.p!=="idle"||s.used+a.n>CAP||(s.count>=COUNT&&m!=="count"))return null;
  r.p="reserved";r.n=a.n;t.used+=a.n;t.count++;break;
 case "alloc":
  if(r.p!=="reserved")return null;r.p="allocated";break;
 case "publish":
  if(r.p!=="allocated")return null;r.p="queued";break;
 case "claim":
  if(r.p!=="queued")return null;r.p="running";break;
 case "cancel":
  if(!["reserved","allocated","queued","running"].includes(r.p))return null;
  if(r.p==="running"&&m!=="running-cancel")return null;
  r.p=r.p==="reserved"?"released":"draining";break;
 case "finish":
  if(r.p!=="running")return null;r.p="draining";break;
 case "drop":
  if(r.p!=="draining")return null;r.p="released";break;
 case "fail":
  if(r.p!=="reserved")return null;r.p="released";break;
 case "refund":
  if(r.p!=="released"&&!(m==="early-refund"&&live(r.p)))return null;
  t.used-=r.n;t.count--;if(m==="double-refund")t.used-=r.n;
  r.p="idle";r.n=0;break;
 default:throw Error("action");
 }
 return t;
}
function check(s,a,t){
 if(a.k==="refund"&&s.slots[a.i].p!=="released")return "refund before release";
 if(a.k==="cancel"&&s.slots[a.i].p==="running")return "cancel while running";
 if(t.count>COUNT)return "message cap";
 if(t.used>CAP)return "byte cap";
 const outstanding=t.slots.filter(x=>x.p!=="idle");
 if(t.used!==outstanding.reduce((n,x)=>n+x.n,0)||t.count!==outstanding.length)return "conservation";
 if(t.slots.filter(x=>live(x.p)).reduce((n,x)=>n+x.n,0)>t.used)return "unfunded buffer";
 return null;
}
function explore(m=""){
 const q=[init],seen=new Set([JSON.stringify(init)]);let enabled=0,rejected=0;
 for(let i=0;i<q.length;i++)for(const a of actions){
  const s=q[i],t=step(s,a,m);if(!t){rejected++;continue}
  enabled++;const v=check(s,a,t);if(v)return {violation:v};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
const result=explore();if(result.violation||!result.enabled)throw Error(JSON.stringify(result));
const controls={"count":"message cap","early-refund":"refund before release","running-cancel":"cancel while running","double-refund":"conservation"};
for(const [m,want] of Object.entries(controls)){const r=explore(m);if(r.violation!==want)throw Error(m+":"+JSON.stringify(r))}
console.log(JSON.stringify({result,negativeControls:Object.keys(controls).length,bounds:{CAP,COUNT,N}}));
