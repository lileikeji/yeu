import * as T from 'three'
import {plate} from './signs.js'

const $=q=>document.querySelector(q)
const H=3.85, pi=Math.PI, clamp=T.MathUtils.clamp
const keys=new Set(),stick=new T.Vector2()
let store
export function interior(renderer,world,unpack,leave){
  const canvas=renderer.domElement
  const view=new T.PerspectiveCamera(68,1,.052,3100)
  const planView=new T.OrthographicCamera(-1,1,1,-1,.05,600)
  const scene=new T.Scene()
  const fog=0xc7dfde
  scene.background=new T.Color(fog)
  scene.fog=new T.FogExp2(fog,.002)
  const glow=new T.HemisphereLight(0xfff8e8,0xf0ebda,2.12)
  const key=new T.DirectionalLight(0xffefd8,1.78)
  key.castShadow=true
  key.shadow.mapSize.setScalar(2048)
  Object.assign(key.shadow.camera,{near:.1,far:92,left:-18,right:18,top:18,bottom:-18})
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.normalBias=.012
  key.shadow.bias=-.00023
  const rim=new T.DirectionalLight(0xd6ebff,.54)
  rim.position.set(4,3,2)
  scene.add(glow,key,key.target,rim)
  const context=new T.Group()
  scene.add(context)
  for(const obj of world.children){
    if(obj.name==='沙盘底座')continue
    const m=new T.Mesh(obj.geometry,obj.material)
    m.position.copy(obj.position)
    m.quaternion.copy(obj.quaternion)
    m.scale.copy(obj.scale)
    m.userData.owner=obj.userData.owner
    m.userData.courtyard=obj.userData.courtyard||obj.userData.diningExterior
    context.add(m)
  }
  let house,floors,kit,deck,buildings,floorIndex=0,flight=-1
  let x=0,z=0,yaw=0,pitch=0,cut=false,drag,activeRoom,ready=false
  let marker,doorStart,frame=0,last=0,shadowAnchor=new T.Vector3()
  let entryZ=12.76,stairOffset=0
  const pad=$('#pad'),mode=$('#mapMode'),bar=$('#shortcuts'),select=$('#level')
  const rot=new T.Quaternion(),eye=new T.Vector3()
  function coords(px,pz){
    if(Math.abs(px)<house.userData.half)return [deck.children[0],px/deck.children[0].scale.x,pz]
    const room=deck.children.find(o=>o.userData.room&&Boolean(o.userData.front)===(pz>0)
      &&Math.abs(px-o.position.x)<=o.userData.span/2+1e-6)
    const sign=pz>0?-1:1
    return [room,(px-room.position.x)*sign/room.scale.x,pz*sign]
  }
  function move(dx,dz){
    const nx=x+dx,nz=z+dz
    const stairZ=nz-stairOffset
    if(Math.abs(nx)>deck.userData.span/2-.36||stairZ< -8.53)return
    if(Math.abs(nz)>1.47&&Math.abs(Math.abs(nx)-house.userData.half)<.33)return
    const [room,lx,lz]=coords(nx,nz)
    const spec=kit[room.userData.part]
    if(room.userData.room){
      if(lz< -8.41)return
      if(lz< -1.48){
        if(1.8-Math.abs(lz)>-.33&&Math.abs(lx)>.51)return
        if(Math.abs(lx)>room.userData.span/(2*room.scale.x)-.35)return
      }
    }else{
      if(nz>8.52&&(floorIndex!==0||Math.abs(lx)>.84&&nz<9.43))return
      if(nz>9.43&&Math.abs(lx)>({'创业园':.84,'北苑餐厅':1.15}[house.userData.title]??2.29))return
      if(nz>entryZ+.89){exit();return}
      if(stairZ> -7.19&&stairZ< -1.59&&Math.abs(Math.abs(lx)-1.1)<.33)return
      if(Math.abs(lx)<.8&&stairZ< -1.8&&stairZ> -7&&flight<0){
        if(z-stairOffset>=-1.8&&floorIndex<floors.length-1)flight=floorIndex
        else if(z-stairOffset<=-7&&floorIndex>0)flight=floorIndex-1
        else return
      }
    }
    for(const [x1,z1,x2,z2] of spec.blocks)
      if(lx>x1-.2&&lx<x2+.2&&lz>z1-.2&&lz<z2+.2)return
    x=nx;z=nz
    if(flight>=0&&(stairZ<=-7||stairZ>=-1.8)){
      const next=flight+(stairZ<=-7?1:0)
      flight=-1
      if(next!==floorIndex){
        z+=deck.position.z-floors[next].position.z
        level(next)
      }
    }
  }
  function locationName(){
    if(flight>=0)return '楼梯'
    if(stairOffset&&z< -1.8)return '后厅连廊'
    return Math.abs(z)<1.8?'走廊':z>9?'入口外廊':'前厅'
  }
  function setRoom(room){
    if(room===activeRoom)return
    activeRoom=room
    for(const b of document.querySelectorAll('#plan button, #shortcuts button')){
      b.classList.toggle('here',b.room===room)
      b.classList.toggle('active',b.room===room)
    }
    const label=room?kit[room.userData.part].label:locationName()
    $('#where').textContent=(floorIndex+1)+'F · '+label.replace('舒适型示意','舒适型')+'　室内示意'
  }
  function render(){
    if(!ready)return
    const ratio=innerWidth/innerHeight
    const h=flight>=0?flight*H+(stairOffset-z-1.8)*H/5.2:floorIndex*H
    const beyond=(z-8.94)*house.scale.z-1.94
    const drop=house.userData.title==='北苑餐厅'?clamp(beyond/.326,0,10)*.16:
      house.userData.title==='西苑餐厅'?clamp(beyond/.34,0,3)*.113:0
    eye.set(x,h+(1.61-drop)/house.scale.y,z+deck.position.z).applyMatrix4(house.matrixWorld)
    if(cut){
      const span=Math.max(25,deck.userData.span*1.08,25*ratio)
      const flip=ratio<.87
      const depth=floors[0].userData.stairOffset?20-stairOffset:0
      const size=Math.max(flip?Math.max(32,ratio*deck.userData.span*1.42):span,
        1.35*depth*house.scale.z*(flip?1:ratio))
      Object.assign(planView,{left:-size/2,right:size/2,top:size/ratio/2,bottom:-size/ratio/2})
      planView.updateProjectionMatrix()
      const center=new T.Vector3(0,0,depth?depth*.06+stairOffset/2:1.3).applyMatrix4(deck.matrixWorld)
      planView.position.copy(new T.Vector3(flip?12:0,60,flip?0:15).applyQuaternion(house.quaternion).add(center))
      planView.up.set(flip?1:0,0,flip?0:-1).applyQuaternion(house.quaternion)
      planView.lookAt(center)
      renderer.render(scene,planView)
      for(const tag of $('#roomTags').children){
        const {room}=tag
        const side=room.userData.front?1:-1
        const edge=new T.Vector3(room.position.x,2,9.5*side).applyMatrix4(deck.matrixWorld).project(planView)
        const across=flip?innerHeight:innerWidth
        const margin=flip?35:58
        const delta=Math.sign(room.position.x)*Math.max(margin,Math.abs(flip?edge.y:edge.x)*across*.5)
        const u=flip?clamp((edge.x+1)*innerWidth/2+side*51,44,innerWidth-44):innerWidth/2+delta
        const v=flip?innerHeight/2-delta:clamp((1-edge.y)*innerHeight/2+side*34,102,innerHeight-125)
        tag.style.left=u+'px'
        tag.style.top=v+'px'
      }
      return
    }
    view.aspect=ratio
    view.fov=ratio<.8?82:67
    view.updateProjectionMatrix()
    view.position.copy(eye)
    view.quaternion.copy(house.quaternion).multiply(rot.setFromEuler(new T.Euler(pitch,-yaw,0,'YXZ')))
    if(eye.distanceTo(shadowAnchor)>8){
      shadowAnchor.copy(eye)
      key.position.copy(eye).add(new T.Vector3(-17,23,-18).applyQuaternion(house.quaternion))
      key.target.position.copy(eye)
      renderer.shadowMap.needsUpdate=true
    }
    const [r]=coords(x,z)
    const selected=r.userData.room&&Math.abs(z)>1.8?r:null
    const status=selected?.uuid??locationName()
    if(marker.dataset.status!==status){
      marker.dataset.status=status
      activeRoom=undefined
      setRoom(selected)
    }
    const top=stairOffset?100*(z+9-stairOffset)/(18-stairOffset):50+z*5.55
    marker.style.cssText='left:'+clamp(50+100*x/deck.userData.span,1,99)+'%;top:'+clamp(top,0,98)+'%;transform:translate(-50%,-50%) rotate('+yaw+'rad)'
    renderer.render(scene,view)
  }
  function redraw(){
    if(!frame)frame=requestAnimationFrame(tick)
  }
  function tick(now){
    frame=0
    if(!ready)return
    const dt=Math.min(.06,(now-last)/1000)
    last=now
    const forward=Number(keys.has('KeyW')||keys.has('ArrowUp'))-Number(keys.has('KeyS')||keys.has('ArrowDown'))-stick.y
    const side=Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'))+stick.x
    if(doorStart){
      const f=clamp((now-doorStart)/1750,0,1)
      z=entryZ-(entryZ-5.75)*f*f*(3-2*f)
      pitch=.016-.098*f
      if(f>=1)doorStart=0
    }else if(!cut&&(forward||side)){
      const speed=dt*(keys.has('ShiftLeft')?5.2:3.05)/Math.max(1,Math.hypot(forward,side))
      const n=Math.ceil(speed/.062)||1
      for(let j=0;j<n&&ready;j++){
        move((Math.sin(yaw)*forward+Math.cos(yaw)*side)*speed/n,0)
        if(ready)move(0,(Math.sin(yaw)*side-Math.cos(yaw)*forward)*speed/n)
      }
    }
    render()
    if(ready&&(doorStart||forward||side))redraw()
  }
  function clearMotion(){
    keys.clear();stick.set(0,0);drag=null;doorStart=0
    $('#pad i').style.transform=''
  }
  function present(){
    context.visible=!cut
    scene.background.setHex(cut?0xe9eee6:fog)
    scene.fog.density=cut?0:.002
    $('#walk').classList.toggle('cutaway',cut)
    mode.textContent=cut?'继续步行':'楼层剖视'
    $('#guide').textContent=cut?'点击房间进入，或选择下方地点':innerWidth<690?'左侧摇杆行走　·　拖动看四周　·　可点下方地点':'W A S D 或方向键行走　·　拖动看四周　·　Esc 返回校园'
    for(const [j,f] of floors.entries()){
      f.visible=cut?j===floorIndex:Math.abs(j-floorIndex)<=1
      for(const m of f.children)m.castShadow=j===floorIndex
    }
    const roof=house.children.at(-1)
    roof.visible=!cut&&(floorIndex>=floors.length-2||roof.userData.part==='roof_gonghe'||stairOffset!==0)
    shadowAnchor.set(1e4,1e4,1e4)
    if(cut){
      key.target.position.copy(new T.Vector3(0,0,stairOffset/2).applyMatrix4(deck.matrixWorld))
      key.position.copy(key.target.position).add(new T.Vector3(-8,28,14))
      renderer.shadowMap.needsUpdate=true
    }
    redraw()
  }
  function jump(room){
    clearMotion()
    flight=-1
    cut=false
    x=room?room.position.x:0
    const front=room?.userData.front
    z=room?(front?2.48:-2.48):5.53
    yaw=front?pi:0
    pitch=['history','grand','speechlab','examlab','twinclass','contest'].includes(room?.userData.part)?-.025:room?-.15:-.06
    if(['conference','boardroom'].includes(room?.userData.part)){
      const big=room.userData.part==='conference'
      x+=big?-7.95:5.06
      z=-5.36
      yaw=big?pi/2:-pi/2
      pitch=-.055
    }
    present()
  }
  function level(j){
    deck=floors[j]
    stairOffset=deck.userData.stairOffset??0
    floorIndex=j
    select.value=String(j)
    const outline=$('#plan')
    outline.replaceChildren()
    bar.replaceChildren()
    $('#roomTags').replaceChildren()
    function shortcut(name,room){
      const b=document.createElement('button')
      b.textContent=name
      b.room=room
      b.onclick=()=>jump(room)
      bar.append(b)
      if(room){
        const tag=b.cloneNode(true)
        tag.room=room
        if(room.userData.front)tag.className='front'
        tag.onclick=b.onclick
        $('#roomTags').append(tag)
      }
    }
    const center=document.createElement('button')
    center.className='core'
    center.style.width=200*house.userData.half/deck.userData.span+'%'
    center.style.left=(50-100*house.userData.half/deck.userData.span)+'%'
    center.title='前厅'
    center.onclick=()=>jump(null)
    outline.append(center)
    shortcut('前厅',null)
    const seen=new Set()
    for(const obj of deck.children){
      const d=obj.userData,spec=kit[d.part]
      if(!obj.signage){
        for(const s of spec.signs)obj.add(plate(s))
        if(d.part.startsWith('core')){
          obj.add(plate([0,stairOffset-8.497,1.78,1.67,.81,(j+1)+' F','#144d47','#fff5d6']))
          if(!j&&!['core_arches10','core_auditorium10','core_post10','core_life10','core_east10'].includes(d.part))obj.add(plate([0,12.54,3.29,6.64,.56,house.userData.title,'#16473f','#fff1c8']))
        }
        obj.signage=true
      }
      if(!d.room)continue
      const b=document.createElement('button')
      const band=100/(18-stairOffset)
      b.style.cssText='height:'+7.02*band+'%;top:'+(d.front?10.98-stairOffset:-stairOffset)*band+'%;left:'+(50+100*(obj.position.x-d.span/2)/deck.userData.span)+'%;width:'+100*d.span/deck.userData.span+'%'
      b.title=spec.label+' · '+d.seq
      b.setAttribute('aria-label',b.title)
      b.room=obj
      b.onclick=()=>jump(obj)
      outline.append(b)
      if(!seen.has(d.part)){
        shortcut(spec.label.replace(' · 舒适型示意',''),obj)
        seen.add(d.part)
      }
    }
    marker=document.createElement('b')
    outline.append(marker)
    activeRoom=undefined
    setRoom(null)
    present()
  }
  function exit(){
    clearMotion()
    ready=false
    scene.remove(house)
    house=null
    $('#walk').hidden=true
    document.body.classList.remove('inside')
    renderer.shadowMap.needsUpdate=true
    leave()
  }
  $('#exit').onclick=exit
  select.onchange=()=>{
    clearMotion();flight=-1;x=0;z=4.98;pitch=-.04;yaw=0
    level(+select.value)
    select.blur()
  }
  mode.onclick=()=>{clearMotion();cut=!cut;present()}
  window.addEventListener('blur',clearMotion)
  window.addEventListener('keydown',e=>{
    if(!ready||e.target===select||$('#gallery').open)return
    if(e.code==='Escape'){if(cut){cut=false;present()}else exit();return}
    if(!['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowRight','ArrowLeft','ShiftLeft'].includes(e.code))return
    e.preventDefault();doorStart=0;keys.add(e.code);redraw()
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  canvas.addEventListener('pointerdown',e=>{
    if(!ready)return
    doorStart=0
    if(cut){
      const ray=new T.Raycaster()
      ray.setFromCamera({x:2*e.clientX/innerWidth-1,y:1-2*e.clientY/innerHeight},planView)
      const [hit]=ray.intersectObjects(deck.children,false)
      if(hit)jump(hit.object.userData.room?hit.object:null)
    }else{
      drag=[e.pointerId,e.clientX,e.clientY]
      canvas.setPointerCapture(e.pointerId)
    }
  })
  canvas.addEventListener('pointermove',e=>{
    if(!ready||drag?.[0]!==e.pointerId)return
    yaw+=(e.clientX-drag[1])*.005
    pitch=clamp(pitch-(e.clientY-drag[2])*.004,-1.32,1.32)
    drag=[e.pointerId,e.clientX,e.clientY]
    redraw()
  })
  canvas.addEventListener('lostpointercapture',()=>drag=null)
  function steer(e){
    const r=pad.getBoundingClientRect()
    stick.set(e.clientX-r.x-r.width/2,e.clientY-r.y-r.height/2).divideScalar(r.width*.305).clampLength(0,1)
    $('#pad i').style.transform='translate('+stick.x*30+'px,'+stick.y*30+'px)'
    redraw()
  }
  pad.onpointerdown=e=>{doorStart=0;pad.setPointerCapture(e.pointerId);steer(e)}
  pad.onpointermove=e=>{if(pad.hasPointerCapture(e.pointerId))steer(e)}
  pad.onlostpointercapture=()=>{stick.set(0,0);$('#pad i').style.transform=''}
  if(location.hash==='#film'){
    window.walkFrame=([px,pz,angle,tilt])=>{
      doorStart=0
      x=px;z=pz;yaw=angle;pitch=tilt
      render()
      return canvas
    }
  }
  return {
    exit,
    get active(){return Boolean(house)},
    resize(){if(ready)present()},
    async enter(site,section,place){
      if(!store){
        store=await unpack('#indoor')
        kit=store.parser.json.extras.kit
        buildings=new Map(store.scene.children.map(o=>[o.userData.title,o]))
        store.scene.traverse(m=>{if(m.isMesh)m.receiveShadow=true})
        // 室内共用顶点色材质，局部坐标保持木纹、踢脚处暗部和光带与房间同步。
        const material=store.scene.children[0].children[0].children[0].material
        material.onBeforeCompile=shader=>{
          shader.vertexShader='varying vec3 localPt;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nlocalPt=position;')
          shader.fragmentShader='varying vec3 localPt;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
            #include <color_fragment>
            vec3 c=diffuseColor.rgb;
            vec3 p=localPt;
            float grain=sin(158.*p.x+3.*sin(7.*p.z)+sin(59.*p.y));
            float fiber=sin(53.*p.x+4.*sin(3.*p.y+p.z));
            float wood=smoothstep(.04,.24,c.r-c.b)*step(c.g,c.r);
            float fleck=fract(52.982*fract(dot(floor(p.xz*250.),vec2(.06711,.00584))));
            float edge=mix(.82,1.,smoothstep(.01,.5,p.y));
            float wash=.98+.06*cos(1.6*p.x)*cos(p.z*1.5);
            diffuseColor.rgb*=wash*edge*(1.+wood*(grain*.034+fiber*.046)+.022*(fleck-.5));
          `)
        }
      }
      house=buildings.get(site.name)
      scene.add(house)
      floors=house.children.filter(m=>m.userData.level)
      house.updateMatrixWorld(true)
      for(const o of context.children)o.visible=o.userData.owner!==site.name||!!o.userData.courtyard
      entryZ={'创业园':18.41,'北苑餐厅':14.65,'西苑餐厅':11.44}[site.name]??12.76
      $('#walk').hidden=false
      document.body.classList.add('inside')
      $('#title').textContent=site.name
      select.replaceChildren(...floors.map((_,i)=>new Option((i+1)+' F',String(i))))
      clearMotion()
      ready=true;flight=-1;x=0;z=section?5.53:entryZ;yaw=0;pitch=-.06;cut=section
      level(place?place[1]-1:0)
      if(place)jump(deck.children.find(o=>o.userData.part===place[2]))
      else if(!section&&!matchMedia('(prefers-reduced-motion: reduce)').matches)doorStart=performance.now()
      else if(!section)z=5.53
      last=performance.now()
      render()
    }
  }
}
