// Bounded actor cancellation and continuation identity model.
// Abstract atomic scheduler events, not a runtime refinement or liveness proof.
const init={phase:"idle",credit:0,owner:false,epoch:0,token:0,seq:0,cancel:false,wake:false};
const actions=["admit","start","suspend","queue-wake","resume-current","resume-stale-generation","resume-stale-attempt","cancel","ack-cancel","finish","cleanup","refund","restart"];
function step(s,a,m=""){
 const t={...s};
 switch(a){
 case "admit":if(s.phase!=="idle"||s.epoch===3)return null;t.phase="queued";t.credit=1;t.owner=true;t.token=s.epoch+1;t.epoch++;break;
 case "start":if(s.phase!=="queued"||s.cancel)return null;t.phase="running";break;
 case "suspend":if(s.phase!=="running"||s.cancel||s.seq===2)return null;t.phase="suspended";t.seq++;break;
 case "queue-wake":if(s.phase!=="suspended"||s.wake||s.cancel)return null;t.wake=true;break;
 case "resume-current":if(s.phase!=="suspended"||!s.wake||(s.cancel&&m!=="cancelled-resume"))return null;t.phase="running";t.wake=false;break;
 case "resume-stale-generation":if(s.phase!=="suspended"||s.epoch<2||m!=="stale-generation")return null;t.phase="running";t.wake=false;break;
 case "resume-stale-attempt":if(s.phase!=="suspended"||s.seq<2||m!=="stale-attempt")return null;t.phase="running";t.wake=false;break;
 case "cancel":
  if(!["queued","running","suspended"].includes(s.phase)||s.cancel)return null;
  t.cancel=true;if(m==="cancel-refund")t.credit=0;break;
 case "ack-cancel":if(!s.cancel||!["queued","suspended"].includes(s.phase))return null;t.phase="draining";t.wake=false;break;
 case "finish":if(s.phase!=="running")return null;t.phase="draining";break;
 case "cleanup":if(s.phase!=="draining")return null;t.phase="released";t.owner=false;break;
 case "refund":if(s.phase!=="released"&&!(m==="early-refund"&&s.phase==="draining"))return null;t.credit=0;t.phase="idle";t.cancel=false;t.token=0;t.seq=0;t.wake=false;break;
 case "restart":if(s.phase!=="idle"||s.epoch===3)return null;t.epoch++;break;
 default:throw Error("action");
 }
 return t;
}
function check(s,a,t){
 if(a==="resume-stale-generation")return "stale generation";
 if(a==="resume-stale-attempt")return "stale suspension attempt";
 if(a==="refund"&&s.owner)return "refund with live owner";
 if(a==="cancel"&&t.credit!==s.credit)return "cancellation changed charge";
 if(t.owner&&!t.credit)return "unfunded owner";
 if(t.phase==="running"&&s.phase==="suspended"&&s.cancel)return "cancelled resume";
 if(t.wake&&t.phase!=="suspended")return "wake outside suspension";
 if(t.phase==="idle"&&(t.credit||t.owner||t.token||t.cancel||t.seq||t.wake))return "idle leak";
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
const controls={"stale-generation":"stale generation","stale-attempt":"stale suspension attempt","cancel-refund":"cancellation changed charge","early-refund":"refund with live owner","cancelled-resume":"cancelled resume"};
for(const [m,want] of Object.entries(controls)){const r=explore(m);if(r.violation!==want)throw Error(m+JSON.stringify(r))}
console.log(JSON.stringify({result,negativeControls:Object.keys(controls).length,scope:"single slot, three generations, two suspensions per activation, atomic scheduler events"}));
