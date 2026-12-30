// Bounded interprocedural disposition contract. Two formal owner parameters.
// No fresh allocation inside callee. Explicit terminal normal/exceptional outcomes.
// Returned live parameter identities are transferred to caller-selected destinations.
// Abstract finite-path safety, not actual Atto MIR integration or liveness.
const ops=["nop","use0","use1","drop0","drop1"];
const choices=[{op:"return",to:[]},{op:"throw",to:[]}];
for(const op of ops)for(let m=1;m<8;m++)choices.push({op,to:[0,1,2].filter(i=>m&(1<<i))});
function summary(g,input,mutant=""){
 const q=[[0,input]],seen=new Set(),out=new Set();
 for(let i=0;i<q.length;i++){
  const [v,live]=q[i],key=v*4+live,n=g[v];
  if(seen.has(key))continue;
  if(mutant==="first-path"&&[0,1,2,3].some(x=>seen.has(v*4+x)))continue;
  seen.add(key);
  if(n.op==="return"||n.op==="throw"){
   if(mutant==="omit-exception"&&n.op==="throw")continue;
   out.add((mutant==="wrong-outcome"?"return":n.op)+":"+live);continue;
  }
  let next=live;
  if(n.op!=="nop"){
   const bit=1<<Number(n.op.slice(-1));
   if(!(live&bit))return null;
   if(n.op.startsWith("drop"))next=mutant==="drop-all"?0:live&~bit;
  }
  for(const v of n.to)q.push([v,next]);
 }
 return [...out].sort();
}
function oracle(g,input){
 const out=new Set();let valid=true;
 function walk(v,owned,path){
  const key=v+":"+owned.join(",");if(path.has(key)||!valid)return;
  const p=new Set(path);p.add(key);const n=g[v],r=Number(n.op.slice(-1));
  if(n.op==="return"||n.op==="throw"){
   out.add(n.op+":"+owned.reduce((m,i)=>m+(2**i),0));return
  }
  if(n.op!=="nop"&&!owned.includes(r)){valid=false;return}
  const next=n.op.startsWith("drop")?owned.filter(x=>x!==r):owned;
  for(const w of n.to)walk(w,next,p)
 }
 walk(0,[0,1].filter(i=>input&(1<<i)),new Set());
 return valid?[...out].sort():null
}
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const mutants=["first-path","omit-exception","wrong-outcome","drop-all"];
const diff=Object.fromEntries(mutants.map(m=>[m,0]));
let graphs=0,contracts=0,admitted=0,denied=0,emptySummaries=0;
for(const a of choices)for(const b of choices)for(const c of choices){
 const g=[a,b,c];graphs++;
 for(let input=0;input<4;input++){
  const want=oracle(g,input),got=summary(g,input);contracts++;
  if(!eq(got,want))throw Error("summary disagreement");
  if(got===null)denied++;else{admitted++;if(!got.length)emptySummaries++}
  for(const m of mutants)if(!eq(summary(g,input,m),want))diff[m]++;
 }
}
// Caller consumes two actual argument owners. Return mapping may differ by
// normal/exceptional outcome. -1 means absent argument or absent destination.
// A returned owner needs an empty destination and cannot be duplicated.
function compose(slots,args,dest,mask,mutant=""){
 const base=[...slots],owners=[0,0];
 for(let i=0;i<2;i++){
  const a=args[i];if(a===-1)continue;
  if(!base[a]){if(mutant!=="alias-args"||!slots[a])return null}
  owners[i]=slots[a];base[a]=0;
 }
 for(let i=0;i<2;i++)if(mask&(1<<i)){
  const d=dest[i];if(!owners[i]||d===-1||(base[d]&&mutant!=="overwrite"))return null;
  base[d]=owners[i]
 }
 return base
}
function composeOracle(slots,args,dest,mask){
 const location=new Map(slots.flatMap((r,i)=>r?[[r,i]]:[])),inFlight=new Map();
 for(let i=0;i<2;i++){
  if(args[i]===-1)continue;
  const id=[...location].find(([,v])=>v===args[i])?.[0];
  if(id===undefined)return null;
  location.delete(id);inFlight.set(i,id)
 }
 for(let i=0;i<2;i++)if(mask&(1<<i)){
  if(!inFlight.has(i)||dest[i]===-1||[...location.values()].includes(dest[i]))return null;
  location.set(inFlight.get(i),dest[i])
 }
 const result=[0,0,0];for(const [r,i] of location)result[i]=r;return result
}
let calls=0,accepted=0,rejected=0;
const callDiff={"alias-args":0,overwrite:0};
for(let a=0;a<4;a++)for(let b=0;b<4;b++)for(let c=0;c<4;c++){
 const slots=[a,b,c],live=slots.filter(Boolean);if(new Set(live).size!==live.length)continue;
 for(let x=-1;x<3;x++)for(let y=-1;y<3;y++)
 for(let d=-1;d<3;d++)for(let e=-1;e<3;e++)for(let mask=0;mask<4;mask++){
  const args=[x,y],dest=[d,e],want=composeOracle(slots,args,dest,mask),got=compose(slots,args,dest,mask);
  calls++;if(!eq(got,want))throw Error("call disagreement");
  if(got===null)rejected++;else accepted++;
  for(const m of Object.keys(callDiff))if(!eq(compose(slots,args,dest,mask,m),want))callDiff[m]++
 }
}
// Compose each reachable outcome independently; consume-on-throw cannot be
// assumed from consume-on-return.
const sample=[{op:"nop",to:[1,2]},{op:"drop0",to:[1,2]},{op:"throw",to:[]}];
// An invalid repeated drop is denied; a valid distinct normal/throw fixture
// requires a fourth node.
if(summary(sample,1)!==null)throw Error("repeated drop");
const g=[{op:"nop",to:[1,3]},{op:"drop0",to:[2]},{op:"return",to:[]},{op:"throw",to:[]}];
const s=summary(g,1);
if(!eq(s,["return:0","throw:1"]))throw Error("outcome fixture");
if(!eq(compose([1,0,2],[0,-1],[1,-1],0),[0,0,2]))throw Error("normal disposition");
if(!eq(compose([1,0,2],[0,-1],[1,-1],1),[0,1,2]))throw Error("exception disposition");
if([...Object.values(diff),...Object.values(callDiff)].some(n=>n===0))throw Error("undetected mutant");
console.log(JSON.stringify({graphs,contracts,admitted,denied,emptySummaries,summaryMutants:diff,calls,accepted,rejected,callMutants:callDiff,fixtures:2,scope:"two callee owners, three caller slots, explicit outcome-specific summaries"}));
