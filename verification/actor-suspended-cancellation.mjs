// Bounded actor suspension/cancellation model. Atomic scheduler events, no runtime refinement.
const init={phase:"idle",credit:0,owner:false,epoch:0,token:0,cancel:false};
const actions=["admit","start","suspend","resume-current","resume-stale","cancel","finish","cleanup","refund","restart"];
function step(s,a,m=""){
 const t={...s};
 switch(a){
 case "admit":if(s.phase!=="idle"||s.epoch===3)return null;t.phase="queued";t.credit=1;t.owner=true;t.token=s.epoch+1;t.epoch++;break;
 case "start":if(s.phase!=="queued")return null;t.phase="running";break;
 case "suspend":if(s.phase!=="running"||s.cancel)return null;t.phase="suspended";break;
 case "resume-current":if(s.phase!=="suspended"||(s.cancel&&m!=="resume-cancelled"))return null;t.phase="running";break;
 case "resume-stale":if(s.phase!=="suspended"||s.epoch<2||m!=="stale-resume")return null;t.phase="running";break;
 case "cancel":
  if(!["queued","running","suspended"].includes(s.phase)||s.cancel)return null;
  t.cancel=true;if(s.phase!=="running")t.phase="draining";
  if(m==="cancel-refund")t.credit=0;break;
 case "finish":if(s.phase!=="running")return null;t.phase="draining";break;
 case "cleanup":if(s.phase!=="draining")return null;t.phase="released";t.owner=false;break;
 case "refund":if(s.phase!=="released"&&!(m==="early-refund"&&s.phase==="draining"))return null;t.credit=0;t.phase="idle";t.cancel=false;t.token=0;break;
 case "restart":if(s.phase!=="idle"||s.epoch===3)return null;t.epoch++;break;
 default:throw Error("action");
 }
 return t;
}
function check(s,a,t){
 if(a==="resume-stale")return "stale continuation";
 if(a==="refund"&&s.owner)return "refund with live owner";
 if(a==="cancel"&&t.credit!==s.credit)return "cancellation changed charge";
 if(t.owner&&!t.credit)return "unfunded owner";
 if(t.phase==="running"&&s.phase==="suspended"&&s.cancel)return "cancelled resume";
 if(t.phase==="idle"&&(t.credit||t.owner||t.token||t.cancel))return "idle leak";
 if(t.phase!=="idle"&&t.token!==t.epoch)return "invalid generation";
 if(t.phase!=="idle"&&t.credit!==1)return "missing charge";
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
const controls={"stale-resume":"stale continuation","cancel-refund":"cancellation changed charge","early-refund":"refund with live owner"};
for(const [m,want] of Object.entries(controls)){const r=explore(m);if(r.violation!==want)throw Error(m+JSON.stringify(r))}
console.log(JSON.stringify({result,negativeControls:Object.keys(controls).length,scope:"single slot, three generations, atomic scheduler events"}));
