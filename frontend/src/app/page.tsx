"use client"

import {useEffect,useRef,useState} from "react"
import {ArrowUpRight,ArrowUp,BookOpen,ChevronLeft,FileText,FolderOpen,MessageSquare,Network,ThumbsDown,ThumbsUp,UploadCloud,X} from "lucide-react"
import {Brand,Landing,repo} from "./landing"
import {Graph} from "./graph"
import {Inspect,Passages,Trace,type Evidence} from "./dashboard"
import {events,update,type Doc,type Run} from "./run"

function Answer({run,inspect,feedback}:{run:Run;inspect:(e:Evidence)=>void;feedback:(yes:boolean)=>void}){
 return <section className="box answer">
  <div className="row spread"><h3>Answer</h3><span className="method">{run.method}</span></div>
  <div className="response">{run.answer?.split(/(\[[^\]\n]+\])/).map((part,i)=>{
    const id=part.startsWith("[")?part.slice(1,-1):""
    const item=id&&(run.passages.find(p=>p.id===id||p.source===id)??run.subgraph.find(e=>e.source===id||e.triple_id===id))
    return item?<button className="citation" key={i} onClick={()=>inspect(item)}>{part}</button>:part
  })}</div>
  {!!run.subgraph.length&&!run.fallback&&<div className="row controls rating"><small>Useful connections?</small>
    <button onClick={()=>feedback(true)} aria-label="Good connections"><ThumbsUp/></button>
    <button onClick={()=>feedback(false)} aria-label="Poor connections"><ThumbsDown/></button>
  </div>}
 </section>
}

export default function Home(){
 const [inside,enter]=useState(false)
 const [mode,setMode]=useState("Connecting")
 const [files,setFiles]=useState<string[]>([]),[docs,setDocs]=useState<Doc[]>([])
 const [busy,setBusy]=useState<"upload"|"ask"|null>(null)
 const [note,notify]=useState(""),[query,ask]=useState("")
 const [gemini,enable]=useState(true),[weights,weigh]=useState<Record<string,number>>({})
 const [runs,setRuns]=useState<Run[]>([]),[index,show]=useState(0)
 const [item,inspect]=useState<Evidence|null>(null)
 const [sidebar,open]=useState(false)
 const input=useRef<HTMLInputElement>(null)
 const filePicker=useRef<HTMLInputElement>(null)
 const request=useRef<AbortController|null>(null)
 const run=runs[index]
 useEffect(()=>{
   function route(){
     if(location.hash==="#workspace"||location.hash==="#home")window.scrollTo({top:0})
     enter(location.hash==="#workspace");open(false);inspect(null)}
   route()
   window.addEventListener("hashchange",route)
   const health=new AbortController()
   fetch("/api/health",{signal:health.signal}).then(r=>r.json()).then(data=>setMode(data.mode==="gemini"?"Gemini demo":data.mode==="extractive"?"PDF excerpts":"Local Gemini")).catch(()=>{if(!health.signal.aborted)setMode("Offline")})
   return ()=>{window.removeEventListener("hashchange",route);health.abort();request.current?.abort()}
 },[])
 const local=mode==="Local Gemini"
 const locked=!!busy
 async function upload(selected?:File[]){
   if(locked||selected?.length===0)return
   if(selected&&!local&&(selected.length>5||selected.reduce((s,f)=>s+f.size,0)>3000000)){notify("Choose up to five PDFs totaling 3 MB or less.");return}
   setBusy("upload");notify("")
   try{
     const body=new FormData()
     if(selected){selected.forEach(f=>body.append("files",f))}
     else{
       const pdf=await fetch("/Sample_Resume.pdf")
       if(!pdf.ok)throw Error()
       body.append("files",await pdf.blob(),"Sample_Resume.pdf")
     }
     const res=await fetch("/api/upload",{method:"POST",body})
     const data=await res.json()
     if(!res.ok){notify(typeof data.detail==="string"?data.detail:"Choose readable PDF files.");return}
     setFiles(data.uploaded_docs);setDocs(data.documents??[]);weigh({});setRuns([]);show(0);open(false)
     ask(selected?"":"What skills does the candidate have?")
   }catch{notify("Upload failed. Check your connection and try a smaller text PDF.")}
   finally{setBusy(null);requestAnimationFrame(()=>input.current?.focus())}
 }
 function sample(){location.hash="workspace";enter(true);void upload()}
 async function submit(e:React.FormEvent){
   e.preventDefault()
   if(!query.trim()||locked||!files.length)return
   const controller=new AbortController()
   request.current=controller
   let current:Run={query:query.trim(),steps:[],passages:[],subgraph:[]}
   const previous=runs.slice(0,19)
   setRuns([current,...previous]);show(0);open(false);setBusy("ask");notify("");ask("")
   window.scrollTo({top:0})
   try{
     const response=await fetch("/api/chat_stream",{method:"POST",signal:controller.signal,headers:{"Content-Type":"application/json"},
       body:JSON.stringify({query:current.query,documents:docs,weights,use_gemini:mode==="Gemini demo"&&gemini})})
     for await(const message of events(response)){
       current=update(current,message);setRuns([current,...previous])
     }
   }catch{
     setRuns([{...current,error:controller.signal.aborted?"Run stopped.":"The run was interrupted. Check your connection or documents and try again."},...previous])
     ask(current.query)
   }finally{setBusy(null);request.current=null}
 }
 async function feedback(positive:boolean){
   if(!run||locked)return
   if(!local){
     const next={...weights}
     for(const edge of run.subgraph){
       const id=edge.triple_id
       if(id)next[id]=Math.max(.1,Math.min(1,(weights[id]??1)*(positive?1.2:.5)))
     }
     weigh(next);notify("Feedback applied for the next question in this tab.")
   }else{
     try{
       const response=await fetch("/api/feedback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({subgraph:run.subgraph,is_positive:positive})})
       if(!response.ok)throw Error()
       notify((await response.json()).message)
     }catch{notify("Could not save your feedback.")}
   }
 }
 if(!inside)return <Landing sample={sample}/>
 const canAsk=!!files.length&&!locked&&!["Connecting","Offline"].includes(mode)
 return <div id="workspace" className="workspace">
   <header className="bar row spread">
    <Brand/>
    <div className="row"><a className="back" href="#home"><ChevronLeft size={16}/>Overview</a>
      <button className="btn quiet mobile" onClick={()=>open(!sidebar)} aria-expanded={sidebar}><FolderOpen size={16}/>Files &amp; runs</button>
      <a className="back" href={repo} target="_blank" rel="noreferrer">GitHub <ArrowUpRight size={15}/></a>
    </div>
   </header>
   <div className="desk">
    <input ref={filePicker} type="file" multiple hidden accept=".pdf" aria-label="Select PDFs" disabled={locked} onChange={e=>{const chosen=Array.from(e.target.files??[]);e.target.value="";void upload(chosen)}}/>
    <aside className={"library"+(sidebar?" opened":"")}>
      <div className="row spread"><h3><BookOpen/>Knowledge base</h3><button className="mobile plain" aria-label="Close files" onClick={()=>open(false)}><X/></button></div>
      <button disabled={locked} className="drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void upload(Array.from(e.dataTransfer.files))}} onClick={()=>filePicker.current?.click()}>
       <UploadCloud size={24}/>{busy==="upload"?"Reading files…":"Upload PDFs"}
      </button>
      <small>{local?"Local uploads accumulate on this server.":"Choose up to 5 text PDFs together, 3 MB total. A new upload replaces this tab’s files and runs."}</small>
      {files.map((f,i)=><div className="filename" key={i}><FileText size={16}/>{f}</div>)}
      <div className="history"><div className="eyebrow">Recent runs</div>
       {!runs.length&&<small>Questions from this tab will appear here.</small>}
       {runs.map((r,j)=><button disabled={locked} key={j} className={index===j?"current":""} onClick={()=>{show(j);open(false);notify("");window.scrollTo({top:0})}}><MessageSquare size={15}/><span>{r.query}</span></button>)}
      </div>
      <div className="line"><i className="spark"/>{mode}</div>
    </aside>
    <main className="station">
      {note&&<div role="status" className="note row spread">{note}<button className="plain" aria-label="Dismiss" onClick={()=>notify("")}><X size={15}/></button></div>}
      {!run?<div className="start">
        <div className="seal"><Network size={31}/></div>
        <h1>{files.length?"What would you like to know?":"Explore your documents"}</h1>
        <p>{files.length?"Ask a question below to see how each agent uses your files.":"Upload PDFs together to search across them, or try a sample résumé to see the agents in action."}</p>
        <div className="row ctas"><button disabled={locked} className="btn gold" onClick={()=>filePicker.current?.click()}><UploadCloud size={18}/>{busy==="upload"?"Uploading…":files.length?"Choose PDFs":"Upload PDFs"}</button>
        {!files.length&&<button className="btn quiet" disabled={locked} onClick={sample}><FileText size={17}/>Try sample PDF</button>}</div>
      </div>:<div className="results">
       <div className="resultMain">
        <div className="eyebrow">Your question</div>
        <h1>{run.query}</h1>
        {run.error&&<p role="alert">{run.error}</p>}
        {run.answer?<Answer run={run} inspect={inspect} feedback={feedback}/>:!run.error&&<p role="status" className="status"><i className="spark"/>{run.steps.at(-1)?.node??"Preparing documents"}…</p>}
        <Trace run={run}/>
       </div>
       <div className="evidence">
         {(run.answer||run.subgraph.length>0)?<Graph key={index+"-"+runs.length+"-"+run.query} edges={run.subgraph} inspect={inspect}/>:<div className="box placeholder"><Network/> {run.error?"No graph returned":"Waiting for retrieved links"}</div>}
         {run.passages.length>0&&<Passages run={run} inspect={inspect}/>}
       </div>
      </div>}
      <div className="composer">
        {mode==="Gemini demo"&&<label><input type="checkbox" checked={gemini} disabled={locked} onChange={e=>enable(e.target.checked)}/><span><b>Use Gemini</b> · Sends the question and retrieved evidence to Google. Uncheck for PDF excerpts only.</span></label>}
        <form onSubmit={submit}>
          <input ref={input} type="text" aria-label="Ask about your documents" placeholder={files.length?"Ask about your documents…":"Upload a PDF to get started"} disabled={!canAsk} value={query} maxLength={500} onChange={e=>ask(e.target.value)}/>
          {busy==="ask"?<button type="button" className="btn quiet" onClick={()=>request.current?.abort()}>Stop</button>:<button className="btn gold" type="submit" disabled={!canAsk||!query.trim()}>Execute <ArrowUp size={18}/></button>}
        </form>
        <small>{local?"Local Gemini may send content to Google.":"Use sample data only. Refreshing clears this tab."} Check answers against the source PDFs.</small>
      </div>
    </main>
   </div>
   {item&&run&&<Inspect item={item} run={run} close={()=>inspect(null)}/>}
 </div>
}
