// Backend-neutral multi-resource disposition model, not compiler IR integration.
// Two independent owner slots. Explicit exceptional edges; no implicit destructors.
const ops=["nop","acq0","acq1","use0","use1","drop0","drop1","exit","throw"];
function check(g,mutant=""){
 const seen=new Set(),q=[[0,0]];
 for(let i=0;i<q.length;i++){
  const [v,m]=q[i],key=v*4+m;if(seen.has(key))continue;
  if(mutant==="merge-paths"&&[0,1,2,3].some(x=>seen.has(v*4+x)))continue;
  seen.add(key);
  const n=g[v];let out=m;
  if(n.op==="exit"||n.op==="throw"){
   if(m!==0&&!(mutant==="throw-leak"&&n.op==="throw"))return false;
   continue;
  }
  if(n.op!=="nop"){
   const bit=1<<Number(n.op.slice(-1));
   if(n.op.startsWith("acq")){if(m&bit)return false;out=m|bit}
   if(n.op.startsWith("use")){if(!(m&bit)&&!(mutant==="cross-use"&&m))return false}
   if(n.op.startsWith("drop")){if(!(m&bit))return false;out=mutant==="drop-all"?0:m&~bit}
  }
  for(const e of n.to){if(mutant==="skip-exception"&&e.exception)continue;q.push([e.v,out])}
 }
 return true
}
// Independent path oracle uses explicit resource sets rather than bit masks.
function oracle(g){
 function visit(v,owners,path){
  const k=v+":"+owners.join(",");if(path.has(k))return true;
  const p=new Set(path);p.add(k);
  const n=g[v],a=new Set(owners);
  if(n.op==="exit"||n.op==="throw")return a.size===0;
  if(n.op!=="nop"){
   const r=Number(n.op.slice(-1));
   if(n.op.startsWith("acq")){if(a.has(r))return false;a.add(r)}
   else if(n.op.startsWith("use")){if(!a.has(r))return false}
   else {if(!a.delete(r))return false}
  }
  return n.to.every(e=>visit(e.v,[...a].sort(),p))
 }
 return visit(0,[],new Set())
}
// Three nodes; every nonempty successor subset, normal edges or one
// exceptional successor (when present). Terminal operations have no successors.
const choices=[{op:"exit",to:[]},{op:"throw",to:[]}];
for(const op of ops.slice(0,7))for(let mask=1;mask<8;mask++){
 const vs=[0,1,2].filter(v=>mask&(1<<v));
 for(const exceptional of [-1,...vs])
  choices.push({op,to:vs.map(v=>({v,exception:v===exceptional}))})
}
// Exhaustive smaller topology domain: all 3-node graphs with one successor
// or two distinct successors, at most one exceptional edge per node.
const domain=choices.filter(x=>x.to.length<=2);
const mutants=["merge-paths","throw-leak","cross-use","drop-all","skip-exception"];
let graphs=0,admitted=0,denied=0;const differences=Object.fromEntries(mutants.map(x=>[x,0]));
for(const a of domain)for(const b of domain)for(const c of domain){
 const g=[a,b,c],want=oracle(g),got=check(g);
 if(got!==want)throw Error("mismatch "+JSON.stringify(g));
 graphs++;if(got)admitted++;else denied++;
 for(const m of mutants)if(check(g,m)!==want)differences[m]++
}
// Larger fixtures require two resources simultaneously and distinct cleanup paths.
const e=(v,exception=false)=>({v,exception});
const n=(op,...to)=>({op,to});
const cases=[
 [true,[n("acq0",e(1)),n("acq1",e(2)),n("nop",e(3),e(4,true)),n("drop1",e(5)),n("drop1",e(6)),n("drop0",e(7)),n("drop0",e(8)),n("exit"),n("throw")]],
 [false,[n("acq0",e(1)),n("acq1",e(2)),n("nop",e(3),e(4,true)),n("drop1",e(5)),n("throw"),n("drop0",e(6)),n("exit")]],
 [false,[n("acq0",e(1)),n("use1",e(2)),n("drop0",e(3)),n("exit")]],
 [false,[n("acq0",e(1)),n("acq1",e(2)),n("drop0",e(3)),n("exit")]],
 [true,[n("acq0",e(1)),n("acq1",e(2)),n("drop0",e(3)),n("use1",e(4)),n("drop1",e(5)),n("exit")]]
];
for(const [want,g] of cases){
 if(check(g)!==want||oracle(g)!==want)throw Error("fixture mismatch");
 for(const m of mutants)if(check(g,m)!==want)differences[m]++
}
if(Object.values(differences).some(x=>!x))throw Error("undetected mutant "+JSON.stringify(differences));
console.log(JSON.stringify({graphs,admitted,denied,fixtures:cases.length,differences,scope:"two owner slots, explicit exceptional edges, finite-path safety"}));
