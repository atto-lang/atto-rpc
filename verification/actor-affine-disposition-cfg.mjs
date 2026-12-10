// Proposed backend-neutral disposition contract for one affine execution owner.
// Finite CFG, normal/exceptional edges explicitly supplied, no language parser.
// Safety of finite paths only; a cycle retaining authority is not a liveness proof.
const OPS=["nop","acquire","use","consume","exit"];
function next(op,live){
 switch(op){
 case "nop":return live;
 case "acquire":return live?null:1;
 case "use":return live?1:null;
 case "consume":return live?0:null;
 case "exit":return live?null:0;
 default:throw Error("unknown op");
 }
}
function verify(nodes,mutant=""){
 if(!nodes.length)throw Error("empty graph");
 for(const n of nodes){
  if(!OPS.includes(n.op)||!Array.isArray(n.to)||n.to.some(i=>!Number.isInteger(i)||i<0||i>=nodes.length))throw Error("invalid CFG");
  if((n.op==="exit")!==(n.to.length===0))throw Error("invalid terminal");
 }
 const masks=nodes.map(()=>0),work=[[0,0]];let head=0;
 while(head<work.length){
  const [i,l]=work[head++],bit=1<<l;
  if(masks[i]&bit)continue;
  if(mutant==="first-path"&&masks[i])continue;
  masks[i]|=bit;
  const n=nodes[i];let v=next(n.op,l);
  if(mutant==="leak-exit"&&n.op==="exit")v=0;
  if(mutant==="double-acquire"&&n.op==="acquire")v=1;
  if(mutant==="dead-use"&&n.op==="use")v=l;
  if(v===null)return false;
  for(const j of n.to)work.push([j,v]);
 }
 return true;
}
// Independent oracle: enumerate simple product-state paths. A repeated pair
// can be removed without changing a finite counterexample.
function oracle(nodes){
 function walk(i,live,path){
  const key=i*2+Number(live);
  if(path.has(key))return true;
  const p=new Set(path);p.add(key);const n=nodes[i];
  if((n.op==="acquire"&&live)||((n.op==="consume"||n.op==="use")&&!live)||(n.op==="exit"&&live))return false;
  const out=n.op==="acquire"?true:n.op==="consume"?false:live;
  return n.to.every(j=>walk(j,out,p));
 }
 return walk(0,false,new Set());
}
// Each of three nodes chooses exit or one of four operations with any
// nonempty successor set, including self-loops and exceptional branches.
const choices=[{op:"exit",to:[]}];
for(const op of OPS.slice(0,4))for(let m=1;m<8;m++)choices.push({op,to:[0,1,2].filter(i=>m&(1<<i))});
let graphs=0,admitted=0,denied=0;
const mutants=["first-path","leak-exit","double-acquire","dead-use"],differences=Object.fromEntries(mutants.map(x=>[x,0]));
for(const a of choices)for(const b of choices)for(const c of choices){
 const g=[a,b,c],want=oracle(g),got=verify(g);
 if(got!==want)throw Error("oracle disagreement "+JSON.stringify(g));
 graphs++;if(got)admitted++;else denied++;
 for(const m of mutants)if(verify(g,m)!==want)differences[m]++;
}
if(Object.values(differences).some(x=>x===0))throw Error("undetected mutant");
const examples=[
 {name:"balanced",g:[{op:"acquire",to:[1]},{op:"consume",to:[2]},{op:"exit",to:[]}],want:true},
 {name:"exceptional leak",g:[{op:"acquire",to:[1,2]},{op:"consume",to:[2]},{op:"exit",to:[]}],want:false},
 {name:"retaining loop",g:[{op:"acquire",to:[1]},{op:"use",to:[1]}],want:true},
 {name:"double release",g:[{op:"acquire",to:[1]},{op:"consume",to:[2]},{op:"consume",to:[3]},{op:"exit",to:[]}],want:false}
];
for(const x of examples)if(verify(x.g)!==x.want||oracle(x.g)!==x.want)throw Error(x.name);
console.log(JSON.stringify({graphs,admitted,denied,differences,examples:examples.length,scope:"single owner, explicit finite CFG edges, finite-path safety only"}));
