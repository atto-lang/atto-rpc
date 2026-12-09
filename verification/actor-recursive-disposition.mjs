// Recursive finite-path ownership summaries over a one-owner abstract domain.
// Two functions, two incoming ownership states, finite outcome lattice.
// A bad outcome propagates through calls; divergence has no terminal outcome.
// No recursion termination, runtime stack bound, or real compiler claim.
const terminal=["return","throw","use","consume"];
const choices=terminal.map(op=>({op}));
for(const target of [0,1])for(const post of ["return","throw","consume","use","catch"])choices.push({op:"call",target,post});
const ret=(v)=>"R"+v,exc=(v)=>"X"+v;
function direct(op,v){
 if(op==="return")return ret(v);
 if(op==="throw")return exc(v);
 if(op==="use")return v?ret(1):"E";
 if(op==="consume")return v?ret(0):"E";
 throw Error(op)
}
function follow(out,post,mutant=""){
 if(out==="E")return mutant==="ignore-error"?null:"E";
 const v=Number(out[1]);
 if(out[0]==="X"&&post!=="catch")return mutant==="swallow-exception"?ret(v):out;
 return direct(post==="catch"?"return":post,v)
}
function fixed(program,mutant=""){
 const rows=Array.from({length:4},()=>new Set());
 let rounds=0,changed=true;
 while(changed){
  changed=false;rounds++;
  for(let f=0;f<2;f++)for(let v=0;v<2;v++)for(const clause of program[f]){
   const out=clause.op==="call"?[...rows[clause.target*2+v]].map(x=>follow(x,clause.post,mutant)):[direct(clause.op,v)];
   for(const x of out)if(x!==null&&!rows[f*2+v].has(x)){rows[f*2+v].add(x);changed=true}
  }
  if(mutant==="one-pass")break;
  if(rounds>21)throw Error("finite lattice bound");
 }
 return {rows:rows.map(r=>[...r].sort()),rounds}
}
// Independent depth-bounded evaluator uses explicit return/throw/error
// records, recursive call expansion, and memoization by remaining depth.
// At most 4*5 facts can be added in the monotone finite domain.
function oracle(program){
 const memo=new Map();
 function evalAt(f,owner,d){
  if(d===0)return [];
  const key=[f,owner,d].join(":");if(memo.has(key))return memo.get(key);
  const result=new Map();
  function put(kind,live){result.set(kind+Number(live),{kind,live})}
  function local(op,live){
   if(op==="return"||op==="catch")put("R",live);
   else if(op==="throw")put("X",live);
   else if(!live)put("E",false);
   else put("R",op==="use")
  }
  for(const c of program[f]){
   if(c.op!=="call"){local(c.op,owner);continue}
   for(const o of evalAt(c.target,owner,d-1)){
    if(o.kind==="E")put("E",false);
    else if(o.kind==="X"&&c.post!=="catch")put("X",o.live);
    else local(c.post,o.live)
   }
  }
  const out=[...result.values()];memo.set(key,out);return out
 }
 return [0,1,2,3].map(i=>evalAt(i>>1,Boolean(i&1),21).map(o=>o.kind==="E"?"E":o.kind+Number(o.live)).sort())
}
const pairs=[];
for(let i=0;i<choices.length;i++)for(let j=i;j<choices.length;j++)pairs.push([choices[i],choices[j]]);
const mutants=["ignore-error","swallow-exception","one-pass"],diff=Object.fromEntries(mutants.map(m=>[m,0]));
let programs=0,contracts=0,safe=0,unsafe=0,divergent=0,maxRounds=0;
for(const a of pairs)for(const b of pairs){
 const program=[a,b],got=fixed(program),want=oracle(program);
 if(JSON.stringify(got.rows)!==JSON.stringify(want))throw Error("oracle mismatch");
 programs++;maxRounds=Math.max(maxRounds,got.rounds);
 for(const r of got.rows){contracts++;if(r.includes("E"))unsafe++;else{safe++;if(!r.length)divergent++}}
 for(const m of mutants)if(JSON.stringify(fixed(program,m).rows)!==JSON.stringify(want))diff[m]++
}
if(Object.values(diff).some(n=>!n))throw Error("undetected mutant");
console.log(JSON.stringify({programs,contracts,safe,unsafe,emptyOutcome:divergent,maxRounds,mutants:diff,scope:"two functions, one owner, explicit outcome-specific recursion, finite-path safety"}));
