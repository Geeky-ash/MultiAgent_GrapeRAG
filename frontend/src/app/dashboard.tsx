import {Activity,Check,ChevronRight,Clock3,ShieldCheck} from "lucide-react"
import {describe,ms,stages,type Run,type Metrics,type Passage,type Edge} from "./run"
import {useEffect,useRef} from "react"

function Scores({metrics}:{metrics:Metrics}){
 return <div className="scores">{([["Text support",metrics.faithfulness],["Relevance",metrics.answer_relevance],["Freshness",metrics.temporal_validity]] as const).map(([name,value])=>
   <div key={name}><span className="row spread">{name} <strong>{value.toFixed(2)}</strong></span><meter min={0} max={1} value={value} aria-label={name}/></div>)}</div>
}

export function Trace({run}:{run:Run}){
 const attempt=run.steps.at(-1)?.attempt??1
 const total=run.steps.reduce((sum,s)=>sum+(s.duration_ms??0),0)
 const busy=!run.answer&&!run.error
 return <section className="trace box">
   <div className="row spread"><h3><Activity/>Agent activity</h3><span className="line"><Clock3 size={14}/>{busy?"Running":ms(Number(total.toFixed(2)))+" in agents"}</span></div>
   {Array.from({length:attempt},(_,i)=><details key={i} open={i+1===attempt}>
     <summary>Attempt {i+1} {i+1<attempt?" · Below threshold":""}</summary>
     <ol>{stages.map(node=>{
       const step=run.steps.find(s=>s.node===node&&s.attempt===i+1)
       if(!step&&node==="fallback")return null
       const done=step?.duration_ms!==undefined
       return <li key={node} className={done?step?.passed===false?"below":"complete":step&&busy?"running":""}>
         <i>{done?<Check size={12}/>:null}</i>
         <div><b>{node}</b><small>{step?(!done&&!busy?"Stopped":describe(step)):busy?"Waiting":"Skipped"}</small></div>
         {done&&<code>{ms(step.duration_ms!)}</code>}
       </li>
     })}</ol>
    {i+1<attempt&&run.steps.find(s=>s.attempt===i+1&&s.metrics)?.metrics&&<Scores metrics={run.steps.find(s=>s.attempt===i+1&&s.metrics)!.metrics!}/>}
   </details>)}
   {run.metrics&&<><div className="row spread measure"><h3><ShieldCheck/>Verification score</h3><strong>{run.score?.toFixed(2)}</strong></div>
     <Scores metrics={run.metrics}/>
     <small>{run.fallback?"Last rejected answer. ":""}Pass threshold {run.threshold?.toFixed(2)}. Scores are estimates. Check the original PDFs.</small></>}
 </section>
}

export type Evidence = Passage|Edge
export function Inspect({item,run,close}:{item:Evidence;run:Run;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const dialog=ref.current!;dialog.showModal();return ()=>dialog.close()},[])
 const passages="text" in item?[item]:run.passages.filter(p=>p.source===item.source)
 return <dialog ref={ref} className="box inspect" onCancel={close}>
   <div className="row spread"><h3>View grounding</h3><button className="btn quiet" onClick={close}>Close</button></div>
   {"subject" in item&&<p className="relation">{item.subject} <b>{item.predicate.replaceAll("_"," ").toLowerCase()}</b> {item.object}</p>}
   <div className="eyebrow">Document source</div>
   <h2>{item.source||"Source unavailable"}</h2>
   {passages.length>0&&<div className="eyebrow">Retrieved text</div>}
   {passages.map(p=><blockquote key={p.id}>{p.text}{p.truncated?"…":""}<small>{p.id}</small></blockquote>)}
   <small>Compare this evidence with the original PDF before relying on it.</small>
 </dialog>
}
export function Passages({run,inspect}:{run:Run;inspect:(p:Passage)=>void}){
 return <section className="box sources"><h3>Retrieved passages <span>{run.passages.length}</span></h3>
 {run.passages.map(p=><button key={p.id} onClick={()=>inspect(p)}>
    <div><b>{p.source||p.id}</b><small>{p.id}</small></div><ChevronRight size={17}/>
 </button>)}</section>
}
