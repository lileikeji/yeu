import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {interior} from './walk.js'
import {tours} from './journey.js'
import {plate} from './signs.js'
import css from './indoor.css'

if(new URLSearchParams(location.search).get('embed')==='1'){
  document.body.classList.add('embed')
}
document.head.appendChild(document.createElement('style')).textContent=css

const $=q=>document.querySelector(q)
const canvas=$('canvas'),pins=$('#pins'),input=$('#search input'),results=$('#results'),info=$('section')
const nav=[...document.querySelectorAll('nav button')]
const scene=new T.Scene()
const camera=new T.OrthographicCamera(-1,1,1,-1,2,13000)
const control=new OrbitControls(camera,canvas)
control.minPolarAngle=.01
control.maxPolarAngle=1.43
control.screenSpacePanning=false
control.zoomToCursor=true
control.zoomSpeed=1.45
control.rotateSpeed=.68
control.minZoom=.51
control.maxZoom=41
const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFShadowMap
renderer.shadowMap.autoUpdate=false
const sun=new T.DirectionalLight(0xfff1d6,2.13)
sun.position.set(-1400,2200,900)
sun.castShadow=true
sun.shadow.mapSize.setScalar(innerWidth>740?4096:2048)
Object.assign(sun.shadow.camera,{left:-1720,right:1720,bottom:-1640,top:1640,near:220,far:5500})
sun.shadow.camera.updateProjectionMatrix()
sun.shadow.bias=-.00022
sun.shadow.normalBias=.7
sun.shadow.radius=2.2
scene.add(sun,new T.HemisphereLight(0xf5ffff,0xffeee1,1.87))
const ground=new T.Mesh(new T.PlaneGeometry(15000,15000),new T.ShadowMaterial({opacity:.135}))
ground.rotation.x=-Math.PI/2
ground.position.y=-42
ground.receiveShadow=true
scene.add(ground)

const poses=[
 [-42,122,18,3240,33,46],
 [677,-291,16,1230,15,52],
 [18,53,18,760,9,44],
 [-657,506,17,1250,24,47]
]
const details={
 main:'临湖立面以浅色阶梯形门楼和高拱窗为特征，两侧为红色教学楼翼。可进楼体验多媒体、阶梯教室与实验室。',
 court:'四边围合的教学楼，中间留出庭院。资料记载一楼设经管实验室、215 设模拟法庭、三楼设语音实验室，可按楼层进楼查看。',
 tower:'学校资料记载为四幢 22 层教师宿舍。编号仅用于区分模型中的四个体块。',
 rainbow:'橙红双拱跨过湖汊，连接第一教学区和对岸运动场一侧。桥跨和吊杆为示意。',
 library:'第二教学区图书馆。校方介绍一楼设微型校史馆，三楼 301 设机房，二楼起设特色阅览区与中图法分类借阅区。',
 heritage:'依据校园风光照片，用红墙、叠檐和金色屋面表现吉龙楼。',
 track:'跑道方向参考项目操场范围，场地尺寸和跑道线为示意。',
 shops:'学生街采用分组街区体块，补充了临街橱窗、店招灯箱、空调外机与旧区学生街入口牌坊。'
}
const siteNotes={
 '泽钏教学楼':'电脑中心与计算机实验室主要所在楼栋，立面采用米白竖向凸肋与挑高玻璃门廊，室内含网络机房与计算机实验室。',
 '南洋楼':'校团委、学生会办公及团学活动空间，一楼进门设团学活动室与研讨空间。',
 '网络信息中心':'临湖第二教学区信息化枢纽，内设网络机房、服务大厅与办公区。',
 '文体中心':'第三教学区大型综合体育馆与毕业典礼场馆，室内设篮球馆、主席台与观众看台。',
 '普照大礼堂':'红砖与浅灰壁柱相间的礼堂建筑，内设大舞台报告厅与阶梯座席。',
 '东苑餐厅':'旧区主要食堂之一，外立面保留纯白主体与醒目橙红楼梯间塔体。',
 '新区和昌教学楼':'紧邻校车 7 号站，采用灰白现代门楼立面，室内以大阶梯教室和多媒体教室为主。',
 '旧区学生街 1':'旧区学生街东侧入口，保留标志性红色跨街桁架牌坊，底层含饮品轻食店与商铺。',
 '第一教学区南门':'双侧门卫岗亭、红砖门柱与电动道闸，是叮叮车进入旧区湖畔路段的重要节点。'
}
const FALLBACK_ASSETS={
 '#model':'./models/YEU.v4.glb.gz',
 '#indoor':'./models/Interiors.v4.glb.gz',
 '#cart':'./models/DingDing.v4.glb.gz',
 '#motion':'./motion.v4.json'
}
const SLOT_MAP={
 '#model':'model',
 '#indoor':'indoor',
 '#cart':'cart',
 '#motion':'motion'
}
let resolvedAssets={
 version:'v4',
 assets:{
  model:FALLBACK_ASSETS['#model'],
  indoor:FALLBACK_ASSETS['#indoor'],
  cart:FALLBACK_ASSETS['#cart'],
  motion:FALLBACK_ASSETS['#motion']
 }
}
const NAME_ALIASES={
 '仰恩楼':'仰恩教学楼',
 '大礼堂':'普照大礼堂',
 '体育馆':'文体中心',
 '仰恩文体中心':'文体中心',
 '新区体育馆':'文体中心',
 '新区图书馆':'图书馆',
 '仰恩图书馆':'图书馆',
 '泽钏楼':'泽钏教学楼',
 '泽钏电脑中心':'泽钏教学楼',
 '和昌楼':'和昌教学楼',
 '学生街':'旧区学生街 1',
 '旧区学生街':'旧区学生街 1',
 '南门':'第一教学区南门',
 '第一教学区门楼':'第一教学区南门',
 '彩虹桥':'普照彩虹桥',
 '操场':'湖边操场',
 '新区运动场':'新区操场',
 '大学生创业园':'创业园',
 '旧区创业园':'创业园',
 '四大金刚':'教师公寓 1 号体块'
}

const targets=[]
const gltfCache=new Map()
let selected,active=0,labels=true,baseWidth=0,visit,trip

function size(){
  const ratio=innerWidth/innerHeight
  baseWidth=3240*Math.max(1,ratio/2.2)
  Object.assign(camera,{left:-baseWidth/2,right:baseWidth/2,top:baseWidth/ratio/2,bottom:-baseWidth/ratio/2})
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.setSize(innerWidth,innerHeight,false)
}
function pose([x,z,y,width,az,el]){
  const a=az*Math.PI/180,e=el*Math.PI/180
  control.target.set(x,y,z)
  camera.position.set(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e)).multiplyScalar(3950).add(control.target)
  camera.zoom=baseWidth/(width===3240?baseWidth:width*Math.max(1,(innerWidth/innerHeight)/1.62))
  camera.updateProjectionMatrix()
  control.update()
  draw()
}
function selectTab(index){
  active=index
  nav.forEach((el,i)=>el.setAttribute('aria-pressed',String(i===index)))
}
function closeCard(){
  selected?.pin.classList.remove('chosen')
  info.hidden=true
  $('#examples').hidden=false
  selected=null
}
function focus(site){
  if(!site)return
  closeCard()
  selected=site
  const {x,z,base,angle,kind,span,depth,zone}=site.data
  const tower=kind==='tower',bridge=kind==='rainbow'||kind==='bridge'
  site.pin.classList.add('chosen')
  selectTab(kind==='rainbow'?4:-1)
  info.hidden=false
  $('#examples').hidden=true
  $('#visit').hidden=site.data.floors<2
  $('section small').textContent='第'+zone+'教学区  ·  示意模型'
  $('section h2').textContent=site.name
  $('section p').textContent=siteNotes[site.name]||details[kind]||(site.data.floors>=2?'可进楼步行，或剖开楼层选房间。室内布局为示意。':'建筑轮廓、尺寸和位置为估算。')
  const az=kind==='main'? -angle-18 : tower?38:bridge?13:22-angle
  pose([x,z,base+(tower?35:bridge?12:10),Math.max(169,Math.max(span,depth)*(innerWidth<650?1.62:2.08)),az,bridge?20:tower?25:31])
}
function focusByName(rawName){
  if(typeof rawName!=='string')return false
  const cleaned=rawName.trim().replace(/[（(][^）)]*[）)]/g,'').replace(/\s+/g,' ')
  if(!cleaned)return false
  const canonical=NAME_ALIASES[cleaned]||cleaned
  const site=targets.find(t=>t.name===canonical)
    ||targets.find(t=>t.name.replace(/\s+/g,'')===canonical.replace(/\s+/g,''))
    ||targets.find(t=>t.name.includes(canonical)||canonical.includes(t.name))
    ||targets.find(t=>t.search.toLowerCase().includes(canonical.toLowerCase()))
  if(!site)return false
  if(trip?.active)trip.leave()
  focus(site)
  return true
}
function openView(i){
  closeCard()
  if(i===4) return focus(targets.find(t=>t.data.kind==='rainbow'))
  selectTab(i)
  if(!i&&innerWidth/innerHeight<.85){
    pose([-42,122,18,Math.max(1720,innerWidth/innerHeight*3040),123,59])
  }else pose(poses[i])
}
function draw(){
  if(visit?.active||trip?.active)return
  renderer.render(scene,camera)
  const ang=control.getAzimuthalAngle()
  $('#needle').setAttribute('transform','translate(0 7) rotate('+ang*180/Math.PI+')')
  if(!labels) return
  const used=[...document.querySelectorAll('header,aside,nav,#search,#tours,#examples:not([hidden]),section:not([hidden])')].map(el=>el.getBoundingClientRect())
  const width=baseWidth/camera.zoom
  for(const site of selected?[selected,...targets.filter(t=>t!==selected)]:targets){
    const {pin,at}=site
    pin.hidden=true
    if(site!==selected && (width>site.max || (selected && width<390))) continue
    const p=at.clone().project(camera)
    const x=(1+p.x)*innerWidth/2,y=(1-p.y)*innerHeight/2
    const r={left:x-site.half,right:x+site.half,top:y-49,bottom:y+3}
    if(r.left<4||r.right>innerWidth-4||r.top<6||r.bottom>innerHeight-18) continue
    if(used.some(b=>r.left<b.right+6&&r.right>b.left-6&&r.top<b.bottom+3&&r.bottom>b.top-3)) continue
    used.push(r)
    pin.hidden=false
    pin.style.left=x+'px'
    pin.style.top=y+'px'
  }
}
function list(){
  const query=input.value.trim().toLowerCase()
  results.replaceChildren()
  const found=targets.filter(t=>t.search.includes(query))
  for(const site of found){
    const el=document.createElement('button')
    el.textContent=site.name
    const zone=document.createElement('small')
    zone.textContent='第'+site.data.zone+'教学区'
    el.append(zone)
    el.onclick=()=>{results.hidden=true;input.value='';focus(site)}
    results.append(el)
  }
  if(!found.length) results.textContent='　未收录该名称，可试试“图书馆”'
  results.hidden=false
}
async function loadManifest(){
  const ctrl=typeof AbortController!=='undefined'?new AbortController():null
  const timer=ctrl?setTimeout(()=>ctrl.abort(),4000):0
  try{
    const res=await fetch('/api/public/campus-3d/assets',ctrl?{signal:ctrl.signal}:undefined)
    if(!res.ok)return
    const data=await res.json()
    if(data&&data.assets&&data.assets.model&&data.assets.indoor&&data.assets.cart&&data.assets.motion){
      resolvedAssets={version:data.version||'v4',assets:data.assets}
    }
  }catch{
    // 网络或接口异常时自动回落同源静态资源
  }finally{
    if(timer)clearTimeout(timer)
  }
}
async function openAssetCache(version){
  try{
    if(typeof caches==='undefined')return null
    return await caches.open('yeu-campus-3d-'+version)
  }catch{
    return null
  }
}
async function readStreamWithProgress(res,showProgress){
  const total=Number(res.headers.get('content-length'))||0
  if(res.body&&showProgress){
    const reader=res.body.getReader()
    const chunks=[]
    let loaded=0
    const loading=$('#loading')
    while(true){
      const {done,value}=await reader.read()
      if(done)break
      chunks.push(value)
      loaded+=value.byteLength
      const mb=(loaded/1048576).toFixed(1)
      loading.textContent=total
        ?`正在载入三维校园… ${mb} / ${(total/1048576).toFixed(1)} MB`
        :`正在载入三维校园… ${mb} MB`
    }
    const bytes=new Uint8Array(loaded)
    let offset=0
    for(const chunk of chunks){
      bytes.set(chunk,offset)
      offset+=chunk.byteLength
    }
    return bytes
  }
  return new Uint8Array(await res.arrayBuffer())
}
async function readSlotBytes(id,showProgress){
  const slot=SLOT_MAP[id]
  const fallback=FALLBACK_ASSETS[id]
  if(!slot||!fallback)throw new Error('Unknown asset key: '+id)
  const primary=resolvedAssets.assets[slot]||fallback
  const version=resolvedAssets.version||'v4'
  const cache=await openAssetCache(version)
  const cacheUrl=new URL('/campus-3d/__cache__/'+version+'/'+slot,location.origin).href
  if(cache){
    try{
      const hit=await cache.match(cacheUrl)
      if(hit){
        return new Uint8Array(await hit.arrayBuffer())
      }
    }catch{
      // 忽略异常缓存记录，继续走网络
    }
  }
  const candidates=primary===fallback?[fallback]:[primary,fallback]
  let lastErr
  for(const url of candidates){
    try{
      const isCrossOrigin=/^https?:\/\//i.test(url)&&!url.startsWith(location.origin)
      const res=await fetch(url,isCrossOrigin?{mode:'cors'}:undefined)
      if(!res.ok)throw new Error('HTTP '+res.status+' '+url)
      const bytes=await readStreamWithProgress(res,showProgress)
      if(cache){
        try{
          const ct=slot==='motion'?'application/json; charset=utf-8':'application/octet-stream'
          await cache.put(cacheUrl,new Response(bytes.slice().buffer,{headers:{'Content-Type':ct}}))
        }catch{
          // 隐私模式或配额不足时跳过写缓存
        }
      }
      return bytes
    }catch(err){
      lastErr=err
    }
  }
  throw lastErr||new Error('Failed to load asset: '+id)
}
async function gunzipIfNeeded(bytes){
  if(bytes.length>=2&&bytes[0]===0x1f&&bytes[1]===0x8b){
    const raw=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return await new Response(raw).arrayBuffer()
  }
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
}
async function unpack(id,showProgress=false){
  if(!FALLBACK_ASSETS[id])throw new Error('Unknown model key: '+id)
  if(!gltfCache.has(id)){
    const promise=(async()=>{
      const bytes=await readSlotBytes(id,showProgress)
      const buf=await gunzipIfNeeded(bytes)
      return await new GLTFLoader().parseAsync(buf,'')
    })().catch(err=>{
      gltfCache.delete(id)
      throw err
    })
    gltfCache.set(id,promise)
  }
  return await gltfCache.get(id)
}
async function loadMotion(){
  const bytes=await readSlotBytes('#motion',false)
  const buf=await gunzipIfNeeded(bytes)
  return JSON.parse(new TextDecoder().decode(buf))
}
async function start(){
  await loadManifest()
  const [{scene:root},{scene:vehicle},routes]=await Promise.all([
    unpack('#model',true),
    unpack('#cart',false),
    loadMotion()
  ])
  scene.add(root)
  visit=interior(renderer,root,unpack,()=>{control.enabled=true;draw()})
  async function enter(cut){
    control.enabled=false
    $('#loading').textContent='正在载入室内…'
    $('#loading').hidden=false
    $('#visit').inert=true
    try{
      await visit.enter(selected,cut)
    }finally{
      $('#visit').inert=false
      $('#loading').hidden=true
    }
  }
  $('#enter').onclick=()=>enter(false)
  $('#cut').onclick=()=>enter(true)
  for(const b of document.querySelectorAll('#examples button')){
    b.onclick=()=>{focus(targets.find(t=>t.name===b.dataset.place));enter(false)}
  }
  const landmarks=['普照彩虹桥','仰恩教学楼','图书馆','吉龙教学楼','普照教学楼','湖边操场','文体中心','新区操场','泽钏教学楼','仰恩桥']
  root.traverse(obj=>{
    if(!obj.isMesh) return
    obj.receiveShadow=true
    obj.castShadow=obj.name!=='仰恩湖'
    const data=obj.userData
    if(!data.kind) return
    const name=obj.name.replaceAll('_',' ')
    const pin=document.createElement('button')
    pin.textContent=name
    pin.className='pin'
    pins.append(pin)
    const rank=landmarks.indexOf(name)
    const at=new T.Box3().setFromObject(obj).max
    const shift=({main:16,library:-24,curve:2})[data.kind]||0
    const rad=data.angle*Math.PI/180
    const extra={library:' 校史馆',tower:' 四大金刚 教工宿舍',dorm:' 宿舍',track:' 体育场 操场',rainbow:' 彩虹桥',main:' 仰恩楼'}
    const site={obj,name,data,pin,search:name+' 第'+data.zone+'教学区'+(extra[data.kind]||''),
      at:new T.Vector3(data.x-shift*Math.sin(rad),at.y,data.z+shift*Math.cos(rad)),half:pin.offsetWidth/2+2,
      rank:rank<0?100:rank,max:rank>=0?(rank<6?8000:2400):data.kind==='shops'?270:data.kind==='dorm'?980:1450}
    pin.onclick=()=>focus(site)
    targets.push(site)
  })
  targets.sort((a,b)=>a.rank-b.rank)
  const plaques={
    '仰恩教学楼':{off:22.965,y:6.34,w:7.1,text:'仰恩教学楼',bg:'#803d2d',fg:'#ffe0a0'},
    '图书馆':{off:-6.2,y:12,w:14,text:'仰恩图书馆',bg:'#803d2d',fg:'#ffe0a0'},
    '吉龙教学楼':{off:14.4,y:11,w:11,text:'吉龙教学楼',bg:'#803d2d',fg:'#ffe0a0'},
    '普照教学楼':{off:0,y:4.75,w:8.8,text:'普照教学楼',bg:'#803d2d',fg:'#ffe0a0',shiftX:65.65,side:-90},
    '普照大礼堂':{off:25.1,y:7.1,w:11.5,text:'普照大礼堂',bg:'#8c2f24',fg:'#ffe4a8'},
    '旧区行政楼':{off:12.6,y:4.7,w:7.2,text:'行政楼',bg:'#ebe4d2',fg:'#8b3326'},
    '新区行政楼':{off:13.1,y:4.7,w:7.2,text:'行政楼',bg:'#ebe4d2',fg:'#8b3326'},
    '网络信息中心':{off:11.7,y:4.7,w:7.8,text:'网络信息中心',bg:'#1b4d6d',fg:'#fff3d6'},
    '泽钏教学楼':{off:13.3,y:4.9,w:8.2,text:'泽钏电脑中心',bg:'#1d4b63',fg:'#ffe39e'},
    '文体中心':{off:32.4,y:6.2,w:12.5,text:'仰恩文体中心',bg:'#3a4348',fg:'#f7d688'},
    '新区和昌教学楼':{off:19.08,y:5.05,w:8.4,text:'和昌教学楼',bg:'#e2ddd0',fg:'#8b3326'},
    '和昌教学楼':{off:24.08,y:5.05,w:8.6,text:'和昌教学楼',bg:'#e2ddd0',fg:'#8b3326'},
    '创业园':{off:13.2,y:4.7,w:7.4,text:'大学生创业园',bg:'#175447',fg:'#ffe4a6'},
    '南洋楼':{off:10.0,y:4.6,w:6.2,text:'南洋楼',bg:'#803d2d',fg:'#ffe0a0'},
    '祥贤楼':{off:13.5,y:4.6,w:7.4,text:'祥贤楼',bg:'#803d2d',fg:'#ffe0a0'},
    '东苑餐厅':{off:16.25,y:4.35,w:7.6,text:'东苑餐厅',bg:'#c9542b',fg:'#fff8ea'},
    '北苑餐厅':{off:10.85,y:4.35,w:7.2,text:'北苑餐厅',bg:'#1a5c4c',fg:'#fff8ea'},
    '西苑餐厅':{off:18.35,y:4.35,w:7.6,text:'西苑餐厅',bg:'#1a5c4c',fg:'#fff8ea'},
    '第一教学区南门':{off:5.02,y:5.25,w:7.6,text:'第一教学区',bg:'#f2ead8',fg:'#963628',shiftX:-12,side:0},
    '旧区学生街 1':{off:0,y:13.4,w:9.6,text:'仰恩学生街',bg:'#9e291d',fg:'#ffe28a',shiftX:-19.25,side:90}
  }
  for(const site of targets){
    const {kind,x,z,angle,base,depth}=site.data
    const a=angle*Math.PI/180
    const cfg=plaques[site.name]
    if(cfg){
      const extra=cfg.side||0
      const lx=cfg.shiftX||0
      const lz=cfg.off
      const sign=plate([0,0,0,cfg.w,cfg.w*.235,cfg.text,cfg.bg,cfg.fg,-angle-extra])
      sign.position.set(x+lx*Math.cos(a)-lz*Math.sin(a),base+cfg.y,z+lx*Math.sin(a)+lz*Math.cos(a))
      scene.add(sign)
    }else if(kind==='dorm' && ['衡山楼','长安楼','长春楼','仰光楼','甘肃楼','安徽楼','陕西楼','辽宁楼'].includes(site.name)){
      const lz=depth/2+1.95
      const sign=plate([0,0,0,4.6,1.05,site.name,'#e4dfd0','#263638',-angle])
      sign.position.set(x-lz*Math.sin(a),base+3.55,z+lz*Math.cos(a))
      scene.add(sign)
    }
  }
  trip=tours({root,scene,sun,renderer,camera,control,vehicle,visit,draw,focus,closeCard,targets,enter,routes})
  renderer.shadowMap.needsUpdate=true
  size()
  const initialFocus=new URLSearchParams(location.search).get('focus')
  if(!initialFocus||!focusByName(initialFocus)){
    openView(0)
  }
  window.shotView=view=>{labels=false;pose(view);return canvas}
  $('#loading').hidden=true
  control.addEventListener('change',draw)
  window.onresize=()=>{size();if(trip.active)return;if(visit.active)visit.resize();else if(active>=0&&active<4)openView(active);else draw()}
  nav.forEach((btn,i)=>btn.onclick=()=>openView(i))
  $('#labels').onclick=()=>{labels=!labels;pins.hidden=!labels;$('#labels').setAttribute('aria-pressed',String(labels));draw()}
  $('#north').onclick=()=>{const t=control.target;pose([t.x,t.z,t.y,baseWidth/camera.zoom/Math.max(1,innerWidth/innerHeight/1.62),0,89])}
  for(const [key,k] of [['#plus',1.45],['#minus',1/1.45]]) $(key).onclick=()=>{
    camera.zoom=T.MathUtils.clamp(camera.zoom*k,control.minZoom,control.maxZoom)
    camera.updateProjectionMatrix()
    draw()
  }
  $('section .close').onclick=()=>{closeCard();draw()}
  $('#about').onclick=$('#help').onclick=()=>$('dialog').showModal()
  $('dialog .close').onclick=()=>$('dialog').close()
  input.oninput=input.onfocus=list
  input.onkeydown=e=>{if(e.key==='Enter')results.querySelector('button')?.click()}
  document.addEventListener('pointerdown',e=>{if(!$('#search').contains(e.target))results.hidden=true})
  document.addEventListener('keydown',e=>{
    if(visit.active)return
    if(trip.active){if(e.key==='Escape')trip.leave();return}
    if(e.key==='Escape'){results.hidden=true;closeCard();draw()}
    if(e.key==='Home'&&e.target!==input) openView(0)
  })
  let down
  canvas.addEventListener('pointerdown',e=>{down=e})
  canvas.addEventListener('pointerup',e=>{
    if(visit.active||trip.active||e.button!==0||!down||Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>4)return
    const ray=new T.Raycaster()
    ray.setFromCamera({x:e.clientX/innerWidth*2-1,y:1-e.clientY/innerHeight*2},camera)
    const [hit]=ray.intersectObjects(targets.map(t=>t.obj),false)
    if(hit) focus(targets.find(t=>t.obj===hit.object))
  })
  window.addEventListener('message',e=>{
    if(e.origin!==window.location.origin)return
    const msg=e.data
    if(!msg||typeof msg!=='object')return
    if(msg.type==='campus3d:focus'){
      focusByName(msg.name)
    }else if(msg.type==='campus3d:visibility'){
      const activeState=Boolean(msg.active)
      trip?.setPaused(!activeState)
      if(activeState){
        size()
        if(visit?.active)visit.resize()
        else draw()
      }
    }else if(msg.type==='campus3d:reset'){
      if(trip?.active)trip.leave()
      openView(0)
    }
  })
  if(window.parent!==window){
    window.parent.postMessage({type:'campus3d:ready',count:targets.length},window.location.origin)
  }
}
start().catch(e=>{$('#loading').textContent='无法加载模型，请使用支持 WebGL 2 的新版浏览器。';console.error(e)})
