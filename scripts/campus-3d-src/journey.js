import * as T from 'three'
import {plate} from './signs.js'
import {landscape} from './landscape.js'
import css from './journey.css'

const $=q=>document.querySelector(q)
const clamp=T.MathUtils.clamp
const names=['仰恩教学楼','图书馆','普照彩虹桥']
const seats=['跟车','车头','乘客','俯瞰']
export function tours({root,scene,sun,renderer,camera,control,vehicle,visit,draw,focus,closeCard,targets,enter,routes}){
  document.head.appendChild(document.createElement('style')).textContent=css
  const canvas=renderer.domElement
  const sky=landscape(scene,root,sun)
  const view=new T.PerspectiveCamera(52,1,.07,4000)
  const pin=$('#busPin'),mode=$('#perspectives'),station=$('#station'),slider=$('#clock')
  const wheels=vehicle.children.filter(o=>o.name.startsWith('车轮'))
  const origin=new T.Vector3(),look=new T.Vector3(),mark=new T.Vector3()
  const speeds=[1,3,8,20]
  let running=true,rate=0,clock=routes[0].times[3]+15,dir=0,active='',tab=0,dark=false
  let last=0,drag,angle=0,tilt=0,zoom=1
  vehicle.traverse(o=>{if(o.isMesh)o.receiveShadow=true})
  scene.add(vehicle)
  for(const s of [-1,1]){
    const sign=plate([.91,.032,.385,1.52,.102,'仰恩大学   ·   校园叮叮车','#155248','#ffefcf',90*s])
    sign.position.x*=s
    vehicle.add(sign)
  }
  vehicle.add(plate([0,-2.591,.691,.716,.104,'仰 恩 大 学','#f6f6ed','#1a5554',180]))
  vehicle.add(plate([0,2.363,2.052,1.32,.125,'校园叮叮车','#155248','#fff6cc']))
  const shade=new T.Mesh(new T.PlaneGeometry(1.89,4.48),new T.MeshBasicMaterial({color:0x152326,opacity:.49,transparent:true,depthWrite:false}))
  shade.rotation.x=-Math.PI/2
  shade.position.y=.053
  vehicle.add(shade)

  function sample(route,t){
    const f=route.frames
    let l=0,h=f.length-1
    while(l+1<h){
      const m=(l+h)>>1
      if(f[m][0]<=t)l=m
      else h=m
    }
    const a=f[l],b=f[h],k=clamp((t-a[0])/(b[0]-a[0]),0,1)
    const v=a.map((num,i)=>num+k*(b[i]-num))
    const u=f[Math.max(0,l-2)],w=f[Math.min(f.length-1,h+2)]
    return {p:new T.Vector3(v[1],v[3],v[2]),metres:v[4],yaw:Math.atan2(u[1]-w[1],u[2]-w[2]),
      pitch:Math.atan2(w[3]-u[3],Math.hypot(w[2]-u[2],w[1]-u[1]))}
  }
  const xy=(x,z)=>[(x+720)*.152+5,(z+420)*.152+5]
  const xy0=routes[0].frames.filter((_,i)=>i%6===0).map(f=>xy(f[1],f[2]).join(',')).join(' ')
  const chart=$('#routeMap')
  chart.innerHTML='<polyline points="'+xy0+'" fill="none" stroke="#a2bfb3" stroke-width="2.4" stroke-linejoin="round"/>'
  for(const [j,s] of routes[0].stops.entries()){
    const {p}=sample(routes[0],routes[0].times[j])
    const [x,z]=xy(p.x,p.z)
    chart.innerHTML+='<g data-idx="'+j+'" style="cursor:pointer"><circle cx="'+x+'" cy="'+z+'" r="8" fill="#f6f3dc"/><text x="'+x+'" y="'+(z+4)+'" text-anchor="middle" fill="#174439" font-weight="bold" font-size="12">'+(j+1)+'</text></g>'
    const [u,v,yh,yaw]=s.board
    scene.add(plate([u,v,yh,3.6,.382,(j+1)+'   '+s.name.split('（')[0],'#16554c','#fff5d6',yaw*180/Math.PI]))
  }
  chart.innerHTML+='<circle id="spot" r="6.3" fill="#ff8840" stroke="#fff" stroke-width="2" pointer-events="none"/>'
  chart.onclick=e=>{
    const hit=e.target.closest('[data-idx]')
    if(hit)locate(dir?6-Number(hit.dataset.idx):Number(hit.dataset.idx))
  }
  function refresh(){
    const r=routes[dir]
    slider.max=r.times.at(-1)
    station.replaceChildren(...r.stops.map((s,i)=>new Option((i+1)+'  '+s.name.split('（')[0],i)))
    $('#play').textContent=running?'Ⅱ 暂停':'▷ 继续'
    $('#speed').textContent=speeds[rate]+'×'
  }
  function locate(j){
    clock=Math.max(0,routes[dir].times[j]-(j===0?0:3.9))
    angle=0;tilt=0
  }
  station.onchange=()=>{locate(+station.value);station.blur()}
  $('#play').onclick=()=>{running=!running;refresh()}
  $('#speed').onclick=()=>{rate=(rate+1)%speeds.length;refresh()}
  slider.oninput=()=>{clock=+slider.value}
  $('#reverse').onclick=()=>{
    const x=sample(routes[dir],clock).p
    dir=1-dir
    const match=routes[dir].frames.reduce((a,b)=>Math.hypot(b[1]-x.x,b[2]-x.z)<Math.hypot(a[1]-x.x,a[2]-x.z)?b:a)
    clock=match[0]
    angle=0
    refresh()
  }
  function choose(j){
    tab=j
    zoom=1;angle=0;tilt=0
    for(const [i,button] of Array.from(mode.children).entries())button.classList.toggle('chosen',i===tab)
    if(active==='lake'){
      $('#rideTitle').textContent=names[j]
      $('#rideInfo').textContent='仰恩湖畔　·　'+(dark?'夜景':'日景')+'示意'
      $('#light').textContent=dark?'切换日景':'切换夜景'
      $('#stepIn').hidden=j===2
    }
  }
  function open(which){
    closeCard()
    active=which
    control.enabled=false
    document.body.classList.add('journey')
    $('#journey').hidden=false
    $('#shoreTools').hidden=which==='bus'
    $('#trip').hidden=$('#fleet').hidden=which==='lake'
    mode.replaceChildren()
    for(const [i,title] of (which==='bus'?seats:['仰恩楼','图书馆','彩虹桥']).entries()){
      const btn=document.createElement('button')
      btn.textContent=title
      btn.onclick=()=>choose(i)
      mode.append(btn)
    }
    dark=false
    refresh()
    choose(0)
  }
  function leave(){
    active=''
    control.enabled=true
    drag=null
    document.body.classList.remove('journey')
    $('#journey').hidden=true
    sky(null,false,false)
    draw()
  }
  $('#backMap').onclick=leave
  $('#light').onclick=()=>{dark=!dark;choose(tab)}
  $('#stepIn').onclick=()=>{
    const site=targets.find(t=>t.name===names[tab])
    leave();focus(site);enter(false)
  }
  $('#ride').onclick=pin.onclick=()=>open('bus')
  $('#lakeView').onclick=()=>open('lake')
  canvas.addEventListener('pointerdown',e=>{
    if(!active)return
    drag=[e.clientX,e.clientY]
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove',e=>{
    if(!active||!drag)return
    angle+=(e.clientX-drag[0])*.0045
    tilt=clamp(tilt+(e.clientY-drag[1])*.004,-.15,.79)
    drag=[e.clientX,e.clientY]
  })
  canvas.addEventListener('lostpointercapture',()=>drag=null)
  canvas.addEventListener('wheel',e=>{
    if(!active)return
    e.preventDefault()
    zoom=clamp(zoom*Math.exp(.001*e.deltaY),.72,1.67)
  },{passive:false})

  function position(time,idx){
    const r=routes[idx]
    const {p,yaw,pitch,metres}=sample(r,time)
    // 终点停靠四秒中的后三秒转向。下一方向首帧与同一停靠点对齐。
    const turn=clamp((time-r.times.at(-1)+3)/3,0,1)
    const heading=yaw+turn*turn*(3-2*turn)*Math.PI
    vehicle.position.copy(p)
    vehicle.position.y+=.024
    vehicle.rotation.set(pitch,heading,0,'YXZ')
    for(const w of wheels)w.rotation.x=-metres/.337
    const aspect=innerWidth/innerHeight
    view.aspect=aspect
    if(active==='bus'){
      const i=Math.max(0,r.times.findIndex(t=>t>=time))
      const waiting=r.times[i]-time<4
      const here=r.stops[i]
      $('#rideTitle').textContent=idx?'叮叮车　新区 → 旧区':'叮叮车　旧区 → 新区'
      $('#rideInfo').textContent='模拟行驶　·　'+(waiting?'停靠 ':'下一站 ')+here.name.split('（')[0]+(waiting?'':'　'+Math.round(Math.max(0,here.at-metres))+' m')
      $('#distance').textContent=(metres/1000).toFixed(2)+' / '+(r.length/1000).toFixed(2)+' km'
      station.value=String(i)
      slider.value=String(time)
      const [a,b]=xy(p.x,p.z)
      $('#spot').setAttribute('cx',a)
      $('#spot').setAttribute('cy',b)
      view.fov=tab===2?78:46
      if(tab===2){
        view.position.copy(origin.set(.324,1.531,.029).applyQuaternion(vehicle.quaternion).add(p))
        view.rotation.set(pitch-tilt,heading-angle,0,'YXZ')
      }else{
        const range=(tab===3?41:7.84)*zoom*Math.max(1,.91/aspect)
        const az=heading+angle+(tab===1?Math.PI+.46:tab===3?.41:-.321)
        const el=clamp((tab===3?.93:.281)+tilt,.098,1.495)
        look.copy(p).y+=1.03
        view.position.setFromSphericalCoords(range,Math.PI/2-el,az).add(look)
        view.lookAt(look)
      }
    }else if(active==='lake'){
      const {x,z,base,angle:az}=targets.find(t=>t.name===names[tab]).data
      const size=[225,191,148][tab]*zoom
      look.set(x,base+[6,7,9][tab],z)
      view.fov=2*Math.atan(Math.tan([25,32,38][tab]*Math.PI/360)*Math.max(1,1.56/aspect))*180/Math.PI
      const el=clamp([-.014,.051,.043][tab]+tilt,-.018,1.08)
      view.position.setFromSphericalCoords(size,Math.PI/2-el,-az*Math.PI/180+angle+[.062,-.084,-.122][tab]).add(look)
      view.position.y=Math.max(view.position.y,5)
      view.lookAt(look)
    }
    if(active){
      view.updateProjectionMatrix()
      sky(view,active==='lake'&&dark,active==='lake')
      renderer.render(scene,view)
    }else{
      const pt=mark.copy(p).project(camera)
      const x=(1+pt.x)*innerWidth/2,y=(1-pt.y)*innerHeight/2
      pin.hidden=x<34||x>innerWidth-35||y<80||y>innerHeight-94||!$('section').hidden
      pin.style.left=x+'px';pin.style.top=y+'px'
      if(Math.abs(pt.x)<1.03&&Math.abs(pt.y)<1.03&&camera.right*2/camera.zoom<650)renderer.render(scene,camera)
    }
  }
  let memo='',rafId=0,paused=false
  function tick(t){
    rafId=0
    if(paused)return
    rafId=requestAnimationFrame(tick)
    if(visit.active||document.hidden){last=t;return}
    if(t-last<(active?29:72))return
    const delta=Math.min(.24,(t-last)/1000)
    last=t
    if(running&&active!=='lake'&&location.hash!=='#film'){
      clock+=delta*speeds[rate]
      if(clock>=routes[dir].times.at(-1)){
        clock=0;dir=1-dir
        refresh()
      }
    }
    const key=[clock,active,tab,angle,tilt,zoom,dir,dark,innerWidth,innerHeight,running,rate].join('/')
    if(key===memo&&active)return
    memo=key
    position(clock,dir)
  }
  rafId=requestAnimationFrame(tick)
  if(location.hash==='#film')window.rideFrame=([kind,j,t,az,el,dist,evening])=>{
    if(kind!==active)open(kind)
    choose(j);clock=t;angle=az;tilt=el;zoom=dist;dark=evening
    position(t,0)
    return canvas
  }
  return {
    get active(){return Boolean(active)},
    leave,
    setPaused(next){
      paused=Boolean(next)
      if(!paused){
        last=performance.now()
        if(!rafId)rafId=requestAnimationFrame(tick)
        if(active)position(clock,dir)
      }else if(rafId){
        cancelAnimationFrame(rafId)
        rafId=0
      }
    }
  }
}
