// Aggregate header + frame credit model. Abstract atomic ownership transitions.
function explore(cfg, mutant=""){
 const {bytes:CAP,connections:C,frames:F}=cfg,H=2;
 const init={used:0,conn:0,frames:0,slots:[{open:false,p:"idle",n:0},{open:false,p:"idle",n:0}]};
 const actions=[0,1].flatMap(i=>[...["open","close","publish","claim","cancel","finish","drop","refund"].map(k=>({i,k})),...[2,3].map(n=>({i,k:"reserve",n}))]);
 function step(s,a){
  const t={...s,slots:s.slots.map(x=>({...x}))},r=t.slots[a.i];
  switch(a.k){
   case "open":
    if(r.open||(s.conn>=C&&mutant!=="connection-cap")||(s.used+H>CAP&&mutant!=="header-cap"))return null;
    r.open=true;t.conn++;t.used+=H;break;
   case "close":
    if(!r.open)return null;
    r.open=false;t.conn--;if(mutant!=="header-leak")t.used-=H;
    if(r.p==="receiving")r.p="draining";break;
   case "reserve":
    if(!r.open||r.p!=="idle"||(s.frames>=F&&mutant!=="frame-count")||(s.used+a.n>CAP&&mutant!=="frame-cap"))return null;
    r.p="receiving";r.n=a.n;t.frames++;t.used+=a.n;break;
   case "publish":if(r.p!=="receiving"||!r.open)return null;r.p="queued";break;
   case "claim":if(r.p!=="queued")return null;r.p="running";break;
   case "cancel":if(!["receiving","queued"].includes(r.p))return null;r.p="draining";break;
   case "finish":if(r.p!=="running")return null;r.p="draining";break;
   case "drop":if(r.p!=="draining")return null;r.p="released";break;
   case "refund":
    if(r.p!=="released"&&!(mutant==="early-refund"&&r.p==="draining"))return null;
    t.used-=r.n;t.frames--;r.p="idle";r.n=0;break;
   default:throw Error("action");
  }
  return t;
 }
 function check(s,a,t){
  if(a.k==="refund"&&s.slots[a.i].p!=="released")return "early refund";
  if(t.conn>C)return "connection cap";
  if(t.frames>F)return "frame count";
  if(t.used>CAP)return "aggregate bytes";
  const c=t.slots.filter(r=>r.open).length,f=t.slots.filter(r=>r.p!=="idle");
  if(t.conn!==c||t.frames!==f.length||t.used!==H*c+f.reduce((n,r)=>n+r.n,0))return "conservation";
  if(t.slots.some(r=>r.p==="receiving"&&!r.open))return "orphan receive";
  return null;
 }
 const q=[init],seen=new Set([JSON.stringify(init)]);let enabled=0,rejected=0;
 for(let i=0;i<q.length;i++)for(const a of actions){
  const s=q[i],t=step(s,a);if(!t){rejected++;continue}
  enabled++;const v=check(s,a,t);if(v)return {violation:v};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
const profiles=[{bytes:3,connections:2,frames:2},{bytes:5,connections:2,frames:2},{bytes:10,connections:1,frames:2},{bytes:10,connections:2,frames:1}];
const results=profiles.map(p=>explore(p));if(results.some(r=>r.violation||!r.enabled))throw Error(JSON.stringify(results));
const controls=[["connection-cap",2,"connection cap"],["frame-count",3,"frame count"],["header-cap",0,"aggregate bytes"],["frame-cap",0,"aggregate bytes"],["header-leak",1,"conservation"],["early-refund",1,"early refund"]];
for(const [m,i,want] of controls){const r=explore(profiles[i],m);if(r.violation!==want)throw Error(m+JSON.stringify(r))}
console.log(JSON.stringify({profiles,results,totals:results.reduce((a,r)=>({states:a.states+r.states,enabled:a.enabled+r.enabled,rejected:a.rejected+r.rejected}),{states:0,enabled:0,rejected:0}),negativeControls:controls.length}));
