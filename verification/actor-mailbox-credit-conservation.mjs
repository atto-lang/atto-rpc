// Bounded host reference for actor mailbox byte/message credit accounting.
// Atomic transitions; no concurrent runtime, network, or persistence claim.
const GLOBAL_BYTES=3,GLOBAL_MSG=2,ACTOR_BYTES=2,ACTOR_MSG=1,MAX_TICKET=3;
const initial={next:1,records:[],global:[0,0],actors:[[0,0],[0,0]]};
const actions=[...[0,1].flatMap(actor=>[1,2,3].map(bytes=>({kind:"reserve",actor,bytes}))),...[0,1].flatMap(actor=>[1,2,3].flatMap(ticket=>["publish","claim","cancel","settle"].map(kind=>({kind,actor,ticket}))))];
const clone=s=>({next:s.next,records:s.records.map(x=>({...x})),global:[...s.global],actors:s.actors.map(x=>[...x])});
function transition(s,a,m=""){
 const t=clone(s),c=t.actors[a.actor],g=t.global;
 if(a.kind==="reserve"){
  if((s.next>MAX_TICKET&&m!=="reuse")||
     (g[0]+a.bytes>GLOBAL_BYTES&&m!=="global-bytes")||
     (g[1]>=GLOBAL_MSG&&m!=="global-count")||
     (c[0]+a.bytes>ACTOR_BYTES&&m!=="actor-bytes")||
     (c[1]>=ACTOR_MSG&&m!=="actor-count"))return s;
  const id=s.next>MAX_TICKET?1:s.next;
  t.next=id+1;t.records.push({id,actor:a.actor,bytes:a.bytes,phase:"reserved"});
  g[0]+=a.bytes;g[1]++;c[0]+=a.bytes;c[1]++;return t;
 }
 const r=t.records.find(x=>x.id===a.ticket);
 if(!r||(r.actor!==a.actor&&m!=="foreign-ticket"))return s;
 if(a.kind==="publish"&&r.phase==="reserved"){r.phase="queued";return t}
 if(a.kind==="claim"&&r.phase==="queued"){r.phase="running";return t}
 if((a.kind==="cancel"&&(r.phase==="reserved"||r.phase==="queued"))||(a.kind==="settle"&&r.phase==="running")){
  t.records=t.records.filter(x=>x!==r);
  const own=t.actors[r.actor];g[0]-=r.bytes;g[1]--;own[0]-=r.bytes;own[1]--;
  if(m==="double-refund")g[0]-=r.bytes;
  return t;
 }
 return s;
}
function violation(s,a,t){
 if(t===s)return null;
 if(t.next<s.next||t.next>MAX_TICKET+1)return "ticket reuse";
 if(a.kind!=="reserve"&&!s.records.some(r=>r.id===a.ticket&&r.actor===a.actor))return "foreign ticket";
 if(t.global[0]>GLOBAL_BYTES)return "global bytes";
 if(t.global[1]>GLOBAL_MSG)return "global count";
 if(t.actors.some(c=>c[0]>ACTOR_BYTES))return "actor bytes";
 if(t.actors.some(c=>c[1]>ACTOR_MSG))return "actor count";
 if(new Set(t.records.map(r=>r.id)).size!==t.records.length)return "duplicate ticket";
 let gb=0,gm=0;
 for(let actor=0;actor<2;actor++){
  const rs=t.records.filter(r=>r.actor===actor);
  const b=rs.reduce((n,r)=>n+r.bytes,0);
  if(t.actors[actor][0]!==b||t.actors[actor][1]!==rs.length)return "actor conservation";
  gb+=b;gm+=rs.length;
 }
 if(t.global[0]!==gb||t.global[1]!==gm)return "global conservation";
 return null;
}
function explore(m=""){
 const q=[initial],seen=new Set([JSON.stringify(initial)]);let enabled=0,rejected=0;
 for(let i=0;i<q.length;i++)for(const a of actions){
  const s=q[i],before=JSON.stringify(s),t=transition(s,a,m);
  if(JSON.stringify(s)!==before)throw Error("input changed");
  if(t===s){rejected++;continue}
  enabled++;const v=violation(s,a,t);if(v)return {violation:v};
  const k=JSON.stringify(t);if(!seen.has(k)){seen.add(k);q.push(t)}
 }
 return {states:seen.size,enabled,rejected};
}
// Global message bound equals sum of per-actor bounds, so global count guard
// is redundant in this profile. Test that separately with a stricter profile
// in a future model, rather than claiming detection of an equivalent mutant.
const baseline=explore();if(baseline.violation||!baseline.enabled)throw Error(JSON.stringify(baseline));
const controls={"reuse":"ticket reuse","global-bytes":"global bytes","actor-bytes":"actor bytes","actor-count":"actor count","foreign-ticket":"foreign ticket","double-refund":"global conservation"};
for(const [m,want] of Object.entries(controls)){const r=explore(m);if(r.violation!==want)throw Error(m+":"+JSON.stringify(r))}
console.log(JSON.stringify({baseline,controls:Object.keys(controls).length,bounds:{GLOBAL_BYTES,GLOBAL_MSG,ACTOR_BYTES,ACTOR_MSG,MAX_TICKET}}));
