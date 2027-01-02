import {ArrowUpRight,ArrowRight,FileText,Compass,ScanSearch,Feather,ShieldCheck,GitBranch,Orbit as OrbitIcon,Layers} from "lucide-react"
import {Orbit} from "./orbit"
export const repo="https://github.com/Geeky-ash/MultiAgent_GrapeRAG"
export function Brand(){return <a className="brand" href="#home" aria-label="Adaptive GraphRAG home"><OrbitIcon size={34} strokeWidth={1.7}/><span>Adaptive <b>GraphRAG</b></span></a>}
const flow=[
 [Compass,"Planner","Finds the key terms and decides how to search."],
 [ScanSearch,"Retriever","Collects passages and follows links across files."],
 [Feather,"Generator","Uses the evidence to write a cited answer."],
 [ShieldCheck,"Verifier","Checks support, relevance and freshness."]
] as const
export function Landing({sample}:{sample:()=>void}){
 return <div className="landing" id="home">
  <header className="mast wrap">
    <Brand/>
    <nav><a href="#how">How it works</a><a href={repo} target="_blank" rel="noreferrer">GitHub <ArrowUpRight size={15}/></a></nav>
    <a className="btn quiet" href="#workspace">Open workspace <ArrowUpRight size={17}/></a>
  </header>
  <main>
   <div className="hero wrap">
    <div className="copy">
      <div className="eyebrow"><span className="spark"/> Multi-agent document search</div>
      <h1>Ask your PDFs.<br/><em>See the evidence.</em></h1>
      <p>Get answers across documents and follow the connections back to the passages that support them.</p>
      <div className="row ctas"><a className="btn gold" href="#workspace">Open workspace <ArrowRight size={19}/></a>
       <button className="btn quiet" onClick={sample}><FileText size={17}/>Try sample PDF</button></div>
    </div>
    <figure className="orbit" aria-label="Illustration of connected evidence">
      <Orbit/>
      <span className="tag doc"><FileText/>Documents</span><span className="tag facts"><Layers/>Passages</span><span className="tag rel"><GitBranch/>Relationships</span>
      <span className="tag check"><ShieldCheck/>Verification</span>
    </figure>
   </div>
   <section id="how" className="wrap">
    <div className="eyebrow sectionLabel">How it works <span/></div>
    <div className="process">{flow.map(([Icon,name,detail],i)=><article key={name}>
     <div className="row"><Icon size={27} strokeWidth={1.55}/><span>0{i+1}</span>{i<3&&<i/>}</div>
     <h2>{name}</h2><p>{detail}</p>
    </article>)}</div>
   </section>
  </main>
  <footer className="wrap row spread"><span>Adaptive GraphRAG</span><a href={repo} target="_blank" rel="noreferrer">View source on GitHub <ArrowUpRight size={15}/></a></footer>
 </div>
}
