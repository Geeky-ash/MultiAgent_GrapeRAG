import {useEffect,useRef} from "react"

// Project a deterministic cloud of document clusters onto tilted orbits.
export function Orbit(){
 const ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
  const canvas=ref.current!,ctx=canvas.getContext("2d")!
  const reduce=matchMedia("(prefers-reduced-motion: reduce)")
  let id=0,seed=1826,visible=true,last=-100,angle=0,drag:number|null=null
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647)
  const {sin,cos,PI}=Math
  const stars=Array.from({length:1350},()=>[rnd()*800,rnd()*680,rnd()**3*1.25,rnd()])
  const points=Array.from({length:850},(_,i)=>{
    const a=rnd()*PI*2,r=62+258*rnd()**1.3
    return {a,r,y:(rnd()-.5)*(65+r*.58),size:i<16?2+rnd()*3:rnd()**4*1.9+.3}
  })
  const core=Array.from({length:1350},()=>{
    const a=rnd()*2*PI,y=rnd()*2-1,d=Math.sqrt(1-y*y)*(rnd()<.15?rnd():1)
    return [cos(a)*d,y,sin(a)*d,rnd()]
  })
  function glow(x:number,y:number,r:number,color:string,power:number){
    const fill=ctx.createRadialGradient(x,y,0,x,y,r)
    fill.addColorStop(0,color);fill.addColorStop(1,"transparent")
    ctx.globalAlpha=power;ctx.fillStyle=fill;ctx.fillRect(x-r,y-r,r*2,r*2)
  }
  function dot(x:number,y:number,r:number,alpha:number,col="#ffbb7d"){
    ctx.globalAlpha=alpha;ctx.fillStyle=col;ctx.beginPath();ctx.arc(x,y,r,0,PI*2);ctx.fill()
  }
  function draw(clock:number){
    const scale=canvas.width/800
    ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,800,680)
    for(const [x,y,r,a] of stars)dot(x,y,r,.23+.46*a,"#ffe7ca")
    ctx.translate(400,341);ctx.rotate(-.43);ctx.globalCompositeOperation="lighter"
    glow(0,0,335,"#bd4a10",.29)
    const t=clock*.000041+angle
    for(let i=0;i<9;i++){
      ctx.beginPath();ctx.ellipse(0,0,135+i*31,47+i*12,.21*sin(.83*i+t),0,2*PI)
      ctx.strokeStyle="#ff974b";ctx.lineWidth=.85;ctx.globalAlpha=.12+.21*(1-i/9);ctx.stroke()
    }
    const p=points.map(({a,r,y,size})=>{
      const u=a+t*140/r,x=cos(u)*r,z=sin(u)*r
      return {x,y:y+z*.44+sin(a*4+t)*21,z,size}
    })
    for(let i=0;i<p.length;i++){
      const a=p[i]
      ctx.globalAlpha=.23;ctx.lineWidth=.7;ctx.strokeStyle="#ffa860";ctx.beginPath()
      for(let j=i+1;j<p.length;j++){
        const b=p[j],dx=b.x-a.x,dy=b.y-a.y
        if(dx*dx+dy*dy<2000&&Math.abs(a.z-b.z)<60){ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y)}
      }
      ctx.stroke()
      if(a.size>2)glow(a.x,a.y,6*a.size,"#ff6d13",.62)
      dot(a.x,a.y,a.size,.76+a.z/1600,a.size>2?"#fff0c1":"#ff9b48")
    }
    const hubs=[[-166,-160],[204,-63],[133,166],[-215,77],[36,-196],[276,50],[-80,157]]
    for(const [x,y] of hubs){
      for(let j=0;j<4;j++){
        ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(x*.7+j*5,y*.3-j*7,x,y)
        ctx.globalAlpha=.44-j*.1;ctx.lineWidth=1.1;ctx.strokeStyle="#ff9951";ctx.stroke()
      }
      glow(x,y,41,"#ff5e00",.7);glow(x,y,16,"#ff8b21",1);dot(x,y,4.7,1,"#fff9e0")
      ctx.globalAlpha=.6;ctx.beginPath();ctx.arc(x,y,11+2*sin(t*4+x),0,2*PI);ctx.stroke()
    }
    ctx.globalCompositeOperation="source-over";dot(0,0,76,1,"#241207")
    ctx.globalCompositeOperation="lighter";glow(0,0,201,"#ff6300",.53)
    for(let i=0;i<32;i++){
      ctx.lineWidth=.8;ctx.globalAlpha=.21;ctx.strokeStyle="#ff9742";ctx.beginPath()
      ctx.ellipse(0,0,76,4+71*Math.abs(sin(i*.23+t)),i*.058+t,0,PI*2);ctx.stroke()
    }
    for(const [x,y,z,sz] of core){
      const u=x*cos(3*t)-z*sin(3*t),v=z*cos(3*t)+x*sin(3*t)
      dot(76*u,76*y,.35+sz*.94,.47+v*.39,"#ffce87")
    }
    glow(0,0,38,"#ffb045",.44)
    ctx.globalAlpha=.95;ctx.lineWidth=2;ctx.strokeStyle="#ffbc6e";ctx.beginPath();ctx.arc(0,0,76,0,2*PI);ctx.stroke()
    ctx.globalAlpha=1;ctx.globalCompositeOperation="source-over"
  }
  function tick(now:number){
    if(visible&&!document.hidden&&now-last>45&&!reduce.matches){draw(now);last=now}
    id=requestAnimationFrame(tick)
  }
  const obs=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting})
  obs.observe(canvas)
  canvas.onpointerdown=e=>{drag=e.clientX;canvas.setPointerCapture(e.pointerId)}
  canvas.onpointermove=e=>{if(drag!==null){angle+=(e.clientX-drag)*.009;drag=e.clientX;draw(reduce.matches?0:performance.now())}}
  canvas.onlostpointercapture=()=>{drag=null}
  draw(0);id=requestAnimationFrame(tick)
  return ()=>{obs.disconnect();cancelAnimationFrame(id);canvas.onpointerdown=canvas.onpointermove=canvas.onlostpointercapture=null}
 },[])
 return <canvas aria-hidden ref={ref} width={1200} height={1020}/>
}
