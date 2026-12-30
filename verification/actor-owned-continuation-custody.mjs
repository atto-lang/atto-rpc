// Two-slot custody model for owned continuation buffers; not Rust refinement.
const initial=()=>({p:"idle",g:0,n:0,charge:0,owner:"none",cancel:false});
const actions=[0,1].flatMap(i=>["admit","start","suspend","resume","cancel","ack","finish","destroy","refund","foreign-start","foreign-resume","foreign-cancel"].map(k=>({i,k})));
function step(s,{i,k},mutant){
 const t=s.map(x=>({...x})),a=t[i],b=t[1-i];
 switch(k){
 case "admit":if(a.p!=="idle"||a.g===2)return null;a.g++;a.n=0;a.p="queued";a.charge=1;a.owner="slot";break;
 case "start":if(a.p!=="queued"||a.cancel)return null;a.p="running";a.owner="run";break;
 case "suspend":if(a.p!=="running"||a.cancel||a.n===1)return null;a.n++;a.p="suspended";a.owner="slot";break;
 case "resume":if(a.p!=="suspended"||a.cancel)return null;a.p="running";a.owner="run";break;
 case "cancel":if(!["queued","running","suspended"].includes(a.p)||a.cancel)return null;a.cancel=true;if(mutant==="cancel-refund")a.charge=0;break;
 case "ack":if(!a.cancel||!["queued","suspended"].includes(a.p))return null;a.p="draining";a.owner="drain";break;
 case "finish":if(a.p!=="running")return null;a.p="draining";a.owner="drain";break;
 case "destroy":if(a.p!=="draining"||a.owner!=="drain")return null;a.owner="none";break;
 case "refund":if(a.p!=="draining"||(a.owner!=="none"&&mutant!=="early-refund"))return null;a.p="idle";a.charge=0;a.n=0;a.cancel=false;break;
 case "foreign-start":if(mutant!=="foreign-start"||a.p!=="queued"||a.cancel||a.g!==b.g||b.p==="idle")return null;a.p="running";a.owner="run";break;
 case "foreign-resume":if(mutant!=="foreign-resume"||a.p!=="suspended"||a.cancel||b.p!=="suspended"||a.g!==b.g||a.n!==b.n)return null;a.p="running";a.owner="run";break;
 case "foreign-cancel":if(mutant!=="foreign-cancel"||!["queued","running","suspended"].includes(a.p)||a.cancel||a.g!==b.g||b.p==="idle")return null;a.cancel=true;break;
 default:throw Error("unknown action");
 }
 return t;
}
function check(s,a,t){
 if(a.k.startsWith("foreign-"))return a.k;
 if(a.k==="refund"&&s[a.i].owner!=="none")return "early-refund";
 if(a.k==="cancel"&&s[a.i].charge!==t[a.i].charge)return "cancel-refund";
 for(const x of t){
  if(x.charge!==Number(x.p!=="idle"))return "charge";
  if(x.p==="idle"&&(x.owner!=="none"||x.cancel||x.n!==0))return "idle custody";
  if(["queued","suspended"].includes(x.p)&&x.owner!=="slot")return "slot custody";
  if(x.p==="running"&&x.owner!=="run")return "running custody";
  if(x.p==="draining"&&!["drain","none"].includes(x.owner))return "draining custody";
 }
 return null;
}
function explore(mutant=""){
 const init=[initial(),initial()],q=[init],seen=new Set([JSON.stringify(init)]);let enabled=0,rejected=0;
 for(let j=0;j<q.length;j++)for(const a of actions){
  const s=q[j],t=step(s,a,mutant);if(!t){rejected++;continue}
  enabled++;const v=check(s,a,t);if(v)return {violation:v};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
const result=explore();if(result.violation||!result.enabled)throw Error(JSON.stringify(result));
const mutants=["cancel-refund","early-refund","foreign-start","foreign-resume","foreign-cancel"];
for(const m of mutants){const r=explore(m);if(r.violation!==m)throw Error(m+JSON.stringify(r))}
console.log(JSON.stringify({result,negativeControls:mutants.length,scope:"two slots, two activations per slot, one suspension per activation, abstract custody"}));
