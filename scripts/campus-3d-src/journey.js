import * as T from 'three'
import {plate} from './signs.js'
import {locateBuses} from './live.mjs'
import {landscape} from './landscape.js'
import css from './journey.css'

const $=q=>document.querySelector(q)
const clamp=T.MathUtils.clamp
const names=['仰恩教学楼','图书馆','普照彩虹桥']
const seats=['跟车','车头','乘客','俯瞰']
export function tours({detail,root,scene,sun,renderer,camera,control,vehicle,visit,draw,focus,closeCard,targets,enter,routes}){
  document.head.appendChild(document.createElement('style')).textContent=css
  const canvas=renderer.domElement
  const sky=landscape(scene,root,sun)
  const view=new T.PerspectiveCamera(52,1,.07,4000)
  const busApiPath=typeof __BUS_API__!=='undefined'?__BUS_API__:'/api/public/bus-rt-d3e2fd11'
  const pin=$('#busPin'),mode=$('#perspectives'),selector=$('#car')
  const origin=new T.Vector3(),look=new T.Vector3(),mark=new T.Vector3()
  let active='',tab=0,dark=false,cars=[],status='正在获取车辆位置',revision=0,paused=false,pollTimer=0,refreshing=false
  let last=0,drag,angle=0,tilt=0,zoom=1
  vehicle.traverse(o=>{if(o.isMesh)o.receiveShadow=true})
  const fleet=new T.Group()
  const path=routes[0].frames.filter((_,i)=>i%6===0).map(([,x,z,y])=>new T.Vector3(x,y+1,z))
  const line=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(path),path.length,3.3,6),new T.MeshBasicMaterial({color:0xde5628}))
  for(const {at} of routes[0].stops){
    const [,x,z,y]=routes[0].frames[Math.round(at)]
    const stop=new T.Mesh(new T.SphereGeometry(14,16,10),new T.MeshBasicMaterial({color:0xffed9c}))
    stop.position.set(x,y+6,z)
    line.add(stop)
  }
  line.visible=false
  scene.add(line)
  scene.add(fleet)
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

  const xy=(x,z)=>[(x+720)*.152+5,(z+420)*.152+5]
  const xy0=routes[0].frames.filter((_,i)=>i%6===0).map(f=>xy(f[1],f[2]).join(',')).join(' ')
  const chart=$('#routeMap')
  chart.innerHTML='<polyline points="'+xy0+'" fill="none" stroke="#a2bfb3" stroke-width="2.4" stroke-linejoin="round"/>'
  for(const [j,s] of routes[0].stops.entries()){
    const [,east,south]=routes[0].frames[Math.round(s.at)]
    const [x,z]=xy(east,south)
    chart.innerHTML+='<g><circle cx="'+x+'" cy="'+z+'" r="8" fill="#f6f3dc"/><text x="'+x+'" y="'+(z+4)+'" text-anchor="middle" fill="#174439" font-weight="bold" font-size="12">'+(j+1)+'</text></g>'
    const [u,v,yh,yaw]=s.board
    scene.add(plate([u,v,yh,3.6,.382,(j+1)+'   '+s.name.split('（')[0],'#16554c','#fff5d6',yaw*180/Math.PI]))
  }
  chart.innerHTML+='<circle id="spot" r="6.3" fill="#ff8840" stroke="#fff" stroke-width="2" pointer-events="none"/>'
  const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})
  function display(list,message){
    cars=list
    status=message
    const chosen=selector.value
    selector.replaceChildren(...cars.map(({bus})=>new Option(bus.busName,bus.busName)))
    if(cars.some(c=>c.bus.busName===chosen))selector.value=chosen
    for(const o of fleet.children)o.visible=false
    cars.forEach(({point,yaw,pitch},i)=>{
      if(!fleet.children[i])fleet.add(vehicle.clone())
      const obj=fleet.children[i]
      obj.visible=true
      obj.position.set(point[1],point[3]+.024,point[2])
      obj.rotation.set(pitch,yaw,0,'YXZ')
    })
    revision++
    if(!active&&!visit.active&&!detail.active)draw()
  }
  selector.onchange=()=>{choose(0);revision++}
  async function refresh(){
    clearTimeout(pollTimer)
    if(!paused&&!document.hidden&&!refreshing){
      refreshing=true
      let result
      try{
        const response=await fetch(busApiPath,{cache:'no-store',signal:AbortSignal.timeout(8000)})
        if(!response.ok)throw Error(response.status===403?'请从园项目的三维校园页进入':response.status===503?'校车定位服务未配置':'定位服务暂不可用')
        const data=await response.json()
        result=locateBuses(data,routes,Date.now())
        result.message+=' · '+time(data.fetchedAt)
      }catch(e){
        result={cars:[],message:navigator.onLine?(e.name==='Error'?e.message:'未能获取校车定位'):'网络已断开'}
      }finally{
        refreshing=false
      }
      display(result.cars,result.message)
    }
    pollTimer=setTimeout(refresh,5000)
  }
  if(new URL(document.baseURI).protocol==='file:')status='离线文件无法获取实时定位'
  else refresh()
  window.addEventListener('offline',()=>display([],'网络已断开'))
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&cars.length)display([],'正在刷新定位')
  })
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
    choose(0)
  }
  function leave(){
    active=''
    line.visible=false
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

  function position(){
    const index=selector.selectedIndex
    const car=cars[index]
    line.visible=active==='bus'&&!car
    const aspect=innerWidth/innerHeight
    view.aspect=aspect
    view.near=.07
    if(active==='bus'){
      mode.hidden=!car
      selector.hidden=!car
      $('#spot').style.display=car?'':'none'
      $('#liveNote').textContent=car?'沿线 '+cars.length+' 辆 · 按上报位置显示':'未显示车辆'
      if(!car){
        $('#rideTitle').textContent='叮叮车 · 线路概览'
        $('#rideInfo').textContent=status
        $('#distance').textContent='双向七站'
        view.fov=46
        view.position.set(496,1000,740)
        view.lookAt(12,0,36)
        view.near=10
      }else{
      const {bus,dir,point:[metres],yaw:heading,pitch}=car
      const obj=fleet.children[index],p=obj.position
      $('#rideTitle').textContent=bus.busName+(dir?'　新区 → 旧区':'　旧区 → 新区')
      $('#rideInfo').textContent='同步 '+time(bus.updatedAt)+(bus.siteName?' · '+bus.siteName:'')
      $('#distance').textContent=(metres/1000).toFixed(2)+' / '+(routes[dir].length/1000).toFixed(2)+' km'
      const [a,b]=xy(p.x,p.z)
      $('#spot').setAttribute('cx',a)
      $('#spot').setAttribute('cy',b)
      view.fov=tab===2?78:46
      if(tab===2){
        view.position.copy(origin.set(.324,1.531,.029).applyQuaternion(obj.quaternion).add(p))
        view.rotation.set(pitch-tilt,heading-angle,0,'YXZ')
      }else{
        const range=(tab===3?41:7.84)*zoom*Math.max(1,.91/aspect)
        const az=heading+angle+(tab===1?Math.PI+.46:tab===3?.41:-.321)
        const el=clamp((tab===3?.93:.281)+tilt,.098,1.495)
        look.copy(p).y+=1.03
        view.position.setFromSphericalCoords(range,Math.PI/2-el,az).add(look)
        view.lookAt(look)
      }
      }
    }else if(active==='lake'){
      mode.hidden=false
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
      if(line.visible)scene.fog=null
      renderer.render(scene,view)
    }else{
      if(!car){pin.hidden=true;return}
      const pt=mark.copy(fleet.children[index].position).project(camera)
      pin.textContent=car.bus.busName
      const x=(1+pt.x)*innerWidth/2,y=(1-pt.y)*innerHeight/2
      pin.hidden=x<34||x>innerWidth-35||y<80||y>innerHeight-94||!$('section').hidden
      pin.style.left=x+'px';pin.style.top=y+'px'
      if(Math.abs(pt.x)<1.03&&Math.abs(pt.y)<1.03&&camera.right*2/camera.zoom<650)renderer.render(scene,camera)
    }
  }
  let memo=''
  function tick(t){
    requestAnimationFrame(tick)
    if(paused||visit.active||detail.active||document.hidden){last=t;return}
    if(t-last<(active?29:72))return
    last=t
    if(cars.some(({bus})=>Date.now()-Date.parse(bus.updatedAt)>15000))display([],'定位已过期')
    const key=[revision,active,tab,angle,tilt,zoom,dark,innerWidth,innerHeight,...camera.position.toArray(),camera.zoom,$('section').hidden].join('/')
    if(key===memo)return
    memo=key
    position()
  }
  requestAnimationFrame(tick)
  if(location.hash==='#film')window.rideFrame=([kind,j,,az,el,dist,evening])=>{
    if(kind!==active)open(kind)
    choose(j);angle=az;tilt=el;zoom=dist;dark=evening
    position()
    return canvas
  }
  function setPaused(next){
    paused=Boolean(next)
    if(!paused&&!document.hidden&&!cars.length)refresh()
  }
  return {get active(){return Boolean(active)},leave,sky,setPaused}
}
