export type Edge = {subject:string; predicate:string; object:string; source?:string; triple_id?:string}
export type Passage = {id:string; text:string; source?:string; truncated?:boolean}
export type Metrics = {faithfulness:number; answer_relevance:number; temporal_validity:number}
export const stages = ["planner","retriever","generator","verifier","fallback"] as const
export type Stage = typeof stages[number]
export type Step = {
  node:Stage; attempt:number; duration_ms?:number; strategy?:string; depth?:number
  chunks?:number; triples?:number; score?:number; passed?:boolean; method?:string; metrics?:Metrics
}
export type Run = {
  query:string; steps:Step[]; subgraph:Edge[]; passages:Passage[]; method?:string; metrics?:Metrics
  answer?:string; score?:number; threshold?:number; fallback?:boolean; error?:string
}
export type Doc = {name:string; text:string}
export const ms = (n:number) => n>=1000?(n/1000).toFixed(2)+" s": n<0.01?"<0.01 ms":n+" ms"
export function describe(s:Step){
  if(s.duration_ms===undefined) return "Running…"
  switch(s.node){
    case "planner":return "Suggested "+s.strategy+" search · depth "+s.depth
    case "retriever":return s.strategy+" · "+s.chunks+(s.chunks===1?" passage · ":" passages · ")+s.triples+(s.triples===1?" link":" links")
    case "generator":return s.method
    case "verifier":return s.score?.toFixed(2)+(s.passed?" · Passed":" · Below threshold")
    case "fallback":return "Insufficient evidence"
  }
}
type Payload = Step & Partial<Run> & {type:string}
export function update(run:Run, msg:Payload):Run{
  if(msg.type==="done"){
    const {answer,score,method,metrics,subgraph,passages,threshold,fallback}=msg
    if(!answer)throw new Error("Missing answer")
    return {...run,answer,score,method,metrics,threshold,fallback,subgraph:subgraph??[],passages:passages??[]}
  }
  if(!stages.includes(msg.node))return run
  const {subgraph,passages,...row}=msg
  const steps=run.steps.filter(x=>x.node!==msg.node||x.attempt!==msg.attempt)
  return {...run,steps:[...steps,row],subgraph:subgraph??run.subgraph,passages:passages??run.passages}
}
export async function* events(res:Response):AsyncGenerator<Payload>{
  if(!res.ok||!res.body)throw new Error("Failed request")
  const reader=res.body.getReader(), decoder=new TextDecoder()
  let buffer=""
  try{
    while(true){
      const {value,done}=await reader.read()
      buffer+=decoder.decode(value,{stream:!done})
      const lines=buffer.split(/\r?\n/)
      buffer=done?"":lines.pop()!
      for(const line of lines){
        if(!line.startsWith("data:"))continue
        const msg=JSON.parse(line.slice(5)) as Payload
        yield msg
        if(msg.type==="done")return
      }
      if(done)throw new Error("Incomplete response")
    }
  }finally{await reader.cancel().catch(()=>{})}
}
