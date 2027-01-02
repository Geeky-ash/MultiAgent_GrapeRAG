import {useMemo,useRef,useState} from "react"
import {Minus,Plus,RotateCcw,Move3d,ArrowRight,Maximize2,X} from "lucide-react"
import type {Edge} from "./run"

function layout(edges:Edge[]){
 const degree=new Map<string,number>()
 for(const edge of edges)for(const name of [edge.subject,edge.object])degree.set(name,(degree.get(name)??0)+1)
 const names=[...degree.keys()].sort((a,b)=>degree.get(b)!-degree.get(a)!)
 const points=names.map((name,i)=>{
   const a=2*Math.PI*(i-1)/Math.max(names.length-1,1)-Math.PI/2
   const r=i===0?0:1
   return {name,x:r*Math.cos(a)*161,y:r*Math.sin(a)*124,z:r*Math.sin(3*a+.72)*74,degree:degree.get(name)!}
 })
 const links=edges.map(edge=>({from:points[names.indexOf(edge.subject)],to:points[names.indexOf(edge.object)]}))
 // Relax the layout only when the evidence changes.
 for(let t=0;t<80;t++){
   for(const {from:a,to:b} of links){
     const x=a.x-b.x,y=a.y-b.y,d=Math.hypot(x,y)||1
     const f=(d-127)/d*.034
     a.x-=x*f;a.y-=y*f;b.x+=x*f;b.y+=y*f
   }
   for(const a of points){
     for(const b of points){
       if(a===b)continue
       const x=a.x-b.x,y=a.y-b.y,d=Math.hypot(x,y*1.65)||1
       const f=Math.max(0,132-d)*.09/d
       a.x+=f*x;a.y+=f*y
     }
     a.x=Math.max(-181,Math.min(181,a.x));a.y=Math.max(-123,Math.min(123,a.y))
   }
 }
 return points
}

export function Graph({edges,inspect}:{edges:Edge[];inspect:(e:Edge)=>void}){
 const [active,pick]=useState(""), [view,setView]=useState({yaw:0,pitch:0,zoom:1})
 const drag=useRef<{x:number;y:number;moved:boolean;target?:string}|null>(null)
 const [large,expand]=useState(false)
 const points=useMemo(()=>layout(edges),[edges])
 const selected=points.some(p=>p.name===active)?active:""
 const subset=edges.filter(e=>!selected||e.subject===selected||e.object===selected)
 const {sin,cos}=Math
 const projected=points.map(p=>{
   const z=p.z*cos(view.yaw)-p.x*sin(view.yaw),depth=z*cos(view.pitch)+p.y*sin(view.pitch)
   const scale=680/(680-depth)*view.zoom
   return {...p,x:260+(p.x*cos(view.yaw)+p.z*sin(view.yaw))*scale,
     y:182+(p.y*cos(view.pitch)-z*sin(view.pitch))*scale,scale,depth}
 }).sort((a,b)=>a.depth-b.depth)
 // Reserve space around nodes and already placed labels. Give the selection priority.
 const labels=new Map<string,{off:number;y:number;w:number;text:string}>()
 const placed:{x:number;y:number;w:number}[]=[]
 for(const p of [...projected].sort((a,b)=>Number(b.name===selected)-Number(a.name===selected)||b.degree-a.degree)){
   const active=p.name===selected
   if(points.length>13&&!active&&p.degree===1)continue
   const radius=(active||p.degree>1?15:10)*p.scale
   const text=p.name.length>17?p.name.slice(0,15)+"…":p.name
   const w=Math.min(text.length*9+15,162)
   const x=Math.max(w/2+3,Math.min(517-w/2,p.x))
   const options=[p.y+radius+22,p.y-radius-22]
   const y=options.find(v=>v>=14&&v<=356&&
     !placed.some(l=>Math.abs(l.x-x)<(l.w+w)/2+4&&Math.abs(l.y-v)<29)&&
     !projected.some(n=>n!==p&&Math.abs(n.x-x)<w/2+15*n.scale&&Math.abs(n.y-v)<14+15*n.scale))
   if(y===undefined&&!active)continue
   const top=y??options[p.y>317?1:0]
   labels.set(p.name,{off:x-p.x,y:top-p.y,w,text})
   placed.push({x,y:top,w})
 }
 const pos=new Map(projected.map(n=>[n.name,n]))
 const changeZoom=(d:number)=>setView(v=>({...v,zoom:Math.min(2.4,Math.max(.55,v.zoom+d))}))
 const reset=()=>{setView({yaw:0,pitch:0,zoom:1});pick("")}
 const content=<>
  <div className="row spread"><h3>Knowledge graph</h3><div className="row controls">
   <button aria-label="Zoom out" onClick={()=>changeZoom(-.18)}><Minus/></button>
   <button aria-label="Zoom in" onClick={()=>changeZoom(.18)}><Plus/></button>
   <button aria-label="Reset graph" onClick={reset}><RotateCcw/></button>
   <button aria-label={large?"Close expanded graph":"Expand graph"} onClick={()=>expand(!large)}>{large?<X/>:<Maximize2/>}</button>
  </div></div>
  <div className="graphCanvas">
   <svg viewBox="0 0 520 370" aria-label="3D knowledge graph. Drag to rotate or use the arrow keys." tabIndex={0}
    onKeyDown={e=>{if(e.key.startsWith("Arrow")){e.preventDefault();setView(v=>({...v,yaw:v.yaw+(e.key==="ArrowLeft"?-.15:e.key==="ArrowRight"?.15:0),pitch:v.pitch+(e.key==="ArrowDown"?.15:e.key==="ArrowUp"?-.15:0)}))}}}
    onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY,moved:false,target:(e.target as Element).closest("g[role=button]")?.getAttribute("aria-label")??undefined};e.currentTarget.setPointerCapture(e.pointerId)}}
    onPointerMove={e=>{const d=drag.current;if(!d)return
      const x=e.clientX-d.x,y=e.clientY-d.y
      if(!d.moved&&Math.hypot(x,y)<3)return
      drag.current={x:e.clientX,y:e.clientY,moved:true}
      setView(v=>({...v,yaw:v.yaw+x*.011,pitch:v.pitch-y*.011}))}}
    onPointerCancel={()=>{drag.current=null}}
    onPointerUp={e=>{
      if(drag.current&&!drag.current.moved){
        const hit=drag.current.target
        pick(hit&&selected!==hit?hit:"")
      }
      drag.current=null
    }}>
    <defs><radialGradient id="orb" cx="30%" cy="24%" r="80%"><stop stopColor="#fff7d5"/><stop offset=".37" stopColor="#ffbc7a"/><stop offset="1" stopColor="#db5c21"/></radialGradient></defs>
    {edges.map((edge,i)=>{
      const a=pos.get(edge.subject)!,b=pos.get(edge.object)!
      return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={selected&&subset.includes(edge)?"#ffab69":"#9d8269"} strokeWidth={2} opacity={!selected||subset.includes(edge)?.94:.19}/>
    })}
    {projected.map(p=>{
      const on=p.name===selected,hot=p.degree>1||on
      const radius=(hot?15:10)*p.scale
      const label=labels.get(p.name)
      return <g key={p.name} transform={'translate('+p.x+' '+p.y+')'} tabIndex={0} role="button" aria-label={p.name} aria-pressed={on}
        onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();pick(on?"":p.name)}}}
        opacity={!selected||subset.some(e=>[e.subject,e.object].includes(p.name))?1:.36}>
        <title>{p.name}</title>
        <circle r={Math.max(radius,20)} fill="transparent"/>
        <circle r={radius*1.55} fill={hot?"#ff92472b":"#b9bcff20"} stroke={on?"#ffb16d":"none"}/>
        <circle r={radius} fill={hot?"url(#orb)":"#c3c6f4"}/>
        {label&&<g transform={'translate('+label.off+' '+label.y+')'}>
          <rect x={-label.w/2} y="-13" width={label.w} height="26" rx="7" fill="#17181e"/>
          <text textAnchor="middle" y="6" fill="#fff5ec" fontSize="16">{label.text}</text>
        </g>}
      </g>
    })}
   </svg>
   {!points.length&&<div className="emptyGraph">No relationships found for this question.</div>}
  </div>
  <div className="line"><Move3d size={15}/>Drag to rotate · {points.length} nodes · {edges.length} links</div>
  {selected&&<button className="filter" onClick={()=>pick("")}>{selected}<X size={15}/></button>}
  <div className="links">{subset.map((e,i)=><button className="edge" key={i} onClick={()=>inspect(e)}>
    <span>{e.subject}</span> <b>{e.predicate.replaceAll("_"," ").toLowerCase()}</b> <ArrowRight size={14}/><span>{e.object}</span>
    <small>View grounding · {e.source||"Source unavailable"}</small>
  </button>)}</div>
 </>
 return large?<dialog className="graphPanel bigGraph" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>expand(false)}>{content}</dialog>:<section className="graphPanel box">{content}</section>
}
