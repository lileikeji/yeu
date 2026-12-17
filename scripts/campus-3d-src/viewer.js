import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {interior} from './walk.js'
import {tours} from './journey.js'
import {closeups} from './closeups.js'
import {plate} from './signs.js'
import {elevation} from './elevation.js'
import css from './indoor.css'

if(new URLSearchParams(location.search).get('embed')==='1'){
  document.body.classList.add('embed')
}
document.head.appendChild(document.createElement('style')).textContent=css

const $=q=>document.querySelector(q)
const canvas=$('canvas'),pins=$('#pins'),input=$('#search input'),results=$('#results'),info=$('section')
const nav=[...document.querySelectorAll('nav button')]
const mobile=matchMedia('(max-width:767px),(pointer:coarse) and (max-height:560px)')
const browse=$('#browse')
$('#return2d').onclick=()=>window.parent.postMessage({type:'campus3d:close'},location.origin)
for(const [i,zone] of ['一','二','三'].entries()){
  const button=nav[i+1]
  button.setAttribute('aria-label',button.textContent)
  const label=()=>{button.textContent=mobile.matches?zone+'区':button.getAttribute('aria-label')}
  label()
  mobile.addEventListener('change',label)
}
browse.onclick=()=>browse.setAttribute('aria-expanded',String(browse.getAttribute('aria-expanded')!=='true'))
document.addEventListener('pointerdown',e=>{
  if(!$('#search').contains(e.target))results.hidden=true
  if(!browse.contains(e.target)&&!$('#options').contains(e.target))browse.setAttribute('aria-expanded','false')
})
$('#options').addEventListener('click',e=>{
  if(e.target.closest('button'))browse.setAttribute('aria-expanded','false')
})
const scene=new T.Scene()
const camera=new T.OrthographicCamera(-1,1,1,-1,2,13000)
const control=new OrbitControls(camera,canvas)
if(document.body.classList.contains('embed')){
  control.mouseButtons.LEFT=T.MOUSE.PAN
  control.mouseButtons.RIGHT=T.MOUSE.ROTATE
  control.touches.ONE=T.TOUCH.PAN
  control.touches.TWO=T.TOUCH.DOLLY_ROTATE
  $('#options p').textContent='单指平移 · 双指缩放或转动 · 点建筑查看'
  $('footer .tips').textContent='拖动平移　右键旋转　滚轮缩放　点击建筑查看'
  $('dialog p').textContent='单指平移，双指缩放或转动。电脑可用左键平移、右键旋转、滚轮缩放，按 Home 返回全校。'
}
control.minPolarAngle=.01
control.maxPolarAngle=1.43
control.screenSpacePanning=false
control.zoomToCursor=true
control.zoomSpeed=1.45
control.rotateSpeed=.68
control.minZoom=.51
control.maxZoom=90
const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true})
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFShadowMap
renderer.shadowMap.autoUpdate=false
const sun=new T.DirectionalLight(0xfff1d6,2.13)
sun.position.set(-1400,2200,900)
sun.castShadow=true
sun.shadow.mapSize.setScalar(mobile.matches?2048:4096)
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
  main:'湖侧有七座高拱窗，下层为三组门和四扇窗。两翼按照片建四层。门楣有照片依据，屋顶牌文与室内平面为示意。',
  court:'四边围合的教学楼，中间留出庭院。资料记载一楼设经管实验室、215 设模拟法庭、三楼设语音实验室，可按楼层进楼查看。',
  tower:'学校资料记载为四幢 22 层教师宿舍。编号仅用于区分模型中的四个体块。',
  rainbow:'向内收拢的两道红色拱肋跨过湖汊，深色细索交叉连接桥面。拱高、桥宽与索距为估算。',
  bridge:'仰恩桥从旧区跨向对岸。三道低拱和拱上开孔参照航拍，桥墩间距和高程为估算。',
  library:'按图书馆照片重建浅色门廊。可看一楼微型校史馆、二楼外文书和三楼 301 机房。圆形书架在二楼作示意。',
  heritage:'依据校园风光照片，用红墙、叠檐和金色屋面表现吉龙楼。',
  track:'跑道方向参考项目操场范围，场地尺寸和跑道线为示意。',
  shops:'街坊沿道路布置，宽街坊中间留有内街。店铺业态参考项目候选点，铺面划分、店招和室内均为示意。'
}
const siteNotes={
  '旧区行政楼':'二楼大会议室有长围桌和大屏，中会议室设椭圆桌和金塔挂画。左右位置、门前至 r80 的接路为示意。',
  '曼谷楼':'按学院资料在二楼布置 210 会议室，一楼设会计教研室。上层用途待核实。',
  '仰光楼':'按管理学院报道设置二楼 209 会议室，浅色长桌和靠窗边座参照现场照片。上层用途待核实。',
  '吉龙教学楼':'二楼 208 交流教室参考校方座谈会照片，采用蓝色座椅、单人写字板和投影白板。',
  '创业园':'旧区创业园入口参照校方开园照片。普贤楼为项目别名，2015 年展室陈设依据旧照，展室和取件区的位置为示意。',
  '泽钏教学楼':'按校方正面照片建四层、三座拱窗和双语门楣。三楼口语机房按考试照片布置，开间位置为示意。',
  '南洋楼':'校团委、学生会办公及团学活动空间，一楼进门设团学活动室与研讨空间。',
  '网络信息中心':'临湖第二教学区信息化枢纽，内设网络机房、服务大厅与办公区。',
  '文体中心':'第三教学区大型综合体育馆与毕业典礼场馆，室内设篮球馆、主席台与观众看台。',
  '普照大礼堂':'长边有金字门额，短边有五列竖窗和另一处门廊。观众厅取晚会布置，座椅数量与室内分区为估计。',
  '长安楼':'第一教学区宿舍。临体育场的立面参考校运会照片，楼层、材质与接路方式待实测。',
  '东苑餐厅':'门额与顶牌参考义卖合影，就餐区参考 2023 年照片。朝西开门、后厅连廊与上层布局为示意。',
  '北苑餐厅':'沿校车道路肩放样，台阶数量及立面为估计。',
  '西苑餐厅':'第三教学区，门廊、花池与路端铺面为示意。',
  '新区和昌教学楼':'校车 7 号站附近的四翼讲堂。四块浅蓝扇顶围绕八角天窗，门前有一对石狮。室内分层和教室位置为示意。',
  '和昌教学楼':'旧区的和昌阶梯教学楼。引桥通往上层，浅色弧形外墙下有连续窗带。背翼与室内分层为推测。',
  '旧区学生街 1':'旧区学生街入口，保留标志性红色跨街桁架牌坊，底层含饮品轻食店与商铺。',
  '新区学生街 5':'西侧北段。端面接纵街，橱窗、遮阳篷及步级均为示意。可进入街坊内景，室内未与各铺逐一对应。',
  '新区学生街 6':'西侧南段。小吃候选点只用于推测街段业态，铺位和经营情况未核实。',
  '新区学生街 9':'东侧北段。沿纵街补临街店面和接坡，楼基按模型地形抬高。',
  '新区学生街 10':'东侧南段。东侧沿街设灯和小桌，内街保留通道。实际店名、开间和楼层未核实。',
  '第一教学区南门':'南门在站亭斜对面的斑马线旁。出门下几级台阶，沿围墙外的下坡路可到旧区学生街尾部。台阶数和高差为估计。'
}

const targets=[]
const gltfCache=new Map()
const jsonCache=new Map()
const SLOT_MAP={
  '#model':'model',
  '#indoor':'indoor',
  '#cart':'cart',
  '#motion':'motion',
  '#elevation':'elevation',
  '#thumbs':'thumbs'
}
const ASSET_VERSION='v7r27'
const MANIFEST_SS_KEY='yeu-campus-3d-manifest-v7r27'
const FALLBACK_ASSETS={
  '#model':'/campus-3d/models/v7r27/YEU.v7r27.glb.gz',
  '#indoor':'/campus-3d/models/v7r22/Interiors.v7r22.glb',
  '#cart':'/campus-3d/models/v7r22/DingDing.v7r22.glb',
  '#motion':'/campus-3d/models/v7r22/motion.v7r22.json',
  '#elevation':'/campus-3d/models/v7r22/elevation.v7r22.json',
  '#thumbs':'/campus-3d/models/v7r27/thumbs.v7r27.json'
}
let resolvedAssets={version:ASSET_VERSION,assets:{
  model:FALLBACK_ASSETS['#model'],
  indoor:FALLBACK_ASSETS['#indoor'],
  cart:FALLBACK_ASSETS['#cart'],
  motion:FALLBACK_ASSETS['#motion'],
  elevation:FALLBACK_ASSETS['#elevation'],
  thumbs:FALLBACK_ASSETS['#thumbs']
}}
let oldCacheCleaned=false

let selected,active=0,labels=true,baseWidth=0,visit,trip,heights,detail,surveyModeFn

function size(){
  const ratio=innerWidth/innerHeight
  baseWidth=3240*Math.max(1,ratio/2.2)
  Object.assign(camera,{left:-baseWidth/2,right:baseWidth/2,top:baseWidth/ratio/2,bottom:-baseWidth/ratio/2})
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile.matches?1.5:2))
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
  const az=kind==='main'?-angle-18:tower?38:bridge?13:22-angle
  pose([x,z,base+(tower?35:bridge?12:10),Math.max(169,Math.max(span,depth)*(innerWidth<650?1.62:2.08)),az,bridge?20:tower?25:31])
}
function focusByName(rawName){
  const q=String(rawName||'').trim()
  if(!q)return false
  const exact=targets.find(t=>t.name===q)
  if(exact){focus(exact);return true}
  const fuzzy=targets.find(t=>t.search.includes(q.toLowerCase()))
  if(fuzzy){focus(fuzzy);return true}
  return false
}
function openView(i){
  closeCard()
  if(i===4) return focus(targets.find(t=>t.data.kind==='rainbow'))
  selectTab(i)
  if(!i&&innerWidth/innerHeight<.85){
    pose([62,282,18,Math.max(1720,innerWidth/innerHeight*3040),123,59])
  }else pose(poses[i])
}
function draw(){
  if(visit?.active||trip?.active)return
  if(detail?.active){detail.draw();return}
  renderer.render(scene,camera)
  heights?.project()
  const ang=control.getAzimuthalAngle()
  $('#needle').setAttribute('transform','translate(0 7) rotate('+ang*180/Math.PI+')')
  if(!labels) return
  const used=[...document.querySelectorAll('header,aside,nav,#search,#browse,#return2d,#tours,#examples:not([hidden]),section:not([hidden]),#survey:not([hidden])')].map(el=>el.getBoundingClientRect())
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
    el.onclick=()=>{results.hidden=true;input.value='';input.blur();focus(site)}
    results.append(el)
  }
  if(!found.length) results.textContent='　未收录该名称，可试试“图书馆”'
  results.hidden=false
}
async function loadManifest(){
  try{
    if(typeof sessionStorage!=='undefined'){
      const cached=sessionStorage.getItem(MANIFEST_SS_KEY)
      if(cached){
        const parsed=JSON.parse(cached)
        if(parsed&&parsed.exp>Date.now()&&parsed.data?.assets){
          resolvedAssets={version:parsed.data.version||ASSET_VERSION,assets:parsed.data.assets}
          return
        }
      }
    }
  }catch{
    // 隐私模式或解析失败时忽略 sessionStorage 缓存
  }
  const ctrl=typeof AbortController!=='undefined'?new AbortController():null
  const timer=ctrl?setTimeout(()=>ctrl.abort(),4000):0
  try{
    const res=await fetch('/api/public/campus-3d/assets?v='+ASSET_VERSION,ctrl?{signal:ctrl.signal}:undefined)
    if(!res.ok)return
    const data=await res.json()
    const a=data&&data.assets
    if(a&&a.model&&a.indoor&&a.cart&&a.motion&&a.elevation&&a.thumbs){
      resolvedAssets={version:data.version||ASSET_VERSION,assets:a}
      try{
        if(typeof sessionStorage!=='undefined'){
          sessionStorage.setItem(MANIFEST_SS_KEY,JSON.stringify({exp:Date.now()+300000,data:resolvedAssets}))
        }
      }catch{
        // 忽略存储限额
      }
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
    const keep='yeu-campus-3d-'+version
    if(!oldCacheCleaned){
      oldCacheCleaned=true
      void caches.keys().then(names=>Promise.all(names.filter(n=>n.startsWith('yeu-campus-3d-')&&n!==keep).map(n=>caches.delete(n)))).catch(()=>{})
    }
    return await caches.open(keep)
  }catch{
    return null
  }
}
async function readStreamWithProgress(res,showProgress){
  const total=Number(res.headers.get('content-length'))||0
  const isEncoded=Boolean(res.headers.get('content-encoding'))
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
      loading.textContent=!isEncoded&&total>0&&loaded<=total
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
  const version=resolvedAssets.version||ASSET_VERSION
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
        const isJson=slot==='motion'||slot==='elevation'||slot==='thumbs'
        const ct=isJson?'application/json; charset=utf-8':'model/gltf-binary'
        void cache.put(cacheUrl,new Response(bytes.slice().buffer,{headers:{'Content-Type':ct}})).catch(()=>{})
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
async function loadJson(id){
  if(!FALLBACK_ASSETS[id])throw new Error('Unknown json key: '+id)
  if(!jsonCache.has(id)){
    const promise=(async()=>{
      const bytes=await readSlotBytes(id,false)
      const buf=await gunzipIfNeeded(bytes)
      return JSON.parse(new TextDecoder().decode(buf))
    })().catch(err=>{
      jsonCache.delete(id)
      throw err
    })
    jsonCache.set(id,promise)
  }
  return await jsonCache.get(id)
}

async function start(){
  await loadManifest()
  const [{scene:root},{scene:vehicle},routes,elevationData]=await Promise.all([
    unpack('#model',true),
    unpack('#cart',false),
    loadJson('#motion'),
    loadJson('#elevation')
  ])
  scene.add(root)
  visit=interior(renderer,root,unpack,()=>{control.enabled=true;draw()})
  async function enter(cut,place){
    control.enabled=false
    $('#loading').textContent='正在载入室内…'
    $('#loading').hidden=false
    $('#visit').inert=true
    try{
      await visit.enter(selected,cut,place)
    }finally{
      $('#visit').inert=false
      $('#loading').hidden=true
    }
  }
  $('#enter').onclick=()=>enter(false)
  $('#cut').onclick=()=>enter(true)

  const gallery=$('#gallery')
  const placesBox=$('#places')
  const change=$('#explore').cloneNode(true)
  change.id='change'
  $('#walk').append(change)
  const FEATURED_PLACES=[
    ['普照教学楼',2,'moot','215 模拟法庭'],['图书馆',2,'roundread','圆形书架阅览区'],['吉龙教学楼',2,'blue','208 交流教室'],
    ['普照大礼堂',1,'grand','礼堂观众席'],['曼谷楼',2,'ledger','210 会议室'],['仰光楼',2,'council','209 会议室'],
    ['图书馆',3,'edit','301 影像工作站'],['图书馆',2,'foreign','外文书区'],['普照教学楼',3,'lang','语音实验室'],
    ['文体中心',1,'ping','乒乓球室'],['创业园',1,'post','邮政取件区'],['陕西楼',1,'suite5','五人寝室'],
    ['东苑餐厅',1,'eastmeal','东苑就餐区'],['旧区学生街 1',1,'coffee','烘焙铺'],['新区行政楼',1,'career','就业与资助咨询'],
    ['西苑餐厅',1,'canteen','自选餐区'],
    ['新区和昌教学楼',1,'studioTV','录播教室'],['图书馆',1,'history','微型校史馆'],['普照教学楼',1,'finlab','经管仿真实验室'],
    ['旧区行政楼',2,'conference','大会议室'],['旧区行政楼',2,'boardroom','中会议室'],
    ['泽钏教学楼',3,'speechlab','301 口语机房'],['泽钏教学楼',3,'examlab','309 计算机考场'],
    ['共和教学楼',2,'twinclass','203 双屏教室'],['共和教学楼',2,'contest','220 答辩教室'],
    ['创业园',1,'maker','2015 开园展室'],
    ['长春楼',2,'circle','团体辅导室'],['长春楼',2,'sand','沙盘游戏室']
  ]
  let galleryReady=false
  async function openGallery(){
    gallery.showModal()
    if(galleryReady)return
    if(!placesBox.childElementCount){
      const msg=document.createElement('p')
      msg.className='places-loading'
      msg.textContent='正在载入特色空间图览…'
      placesBox.replaceChildren(msg)
    }
    try{
      const thumbs=await loadJson('#thumbs')
      if(galleryReady)return
      placesBox.replaceChildren()
      for(const place of FEATURED_PLACES){
        const [name,floor,key,title]=place
        const button=document.createElement('button')
        button.dataset.room=key
        button.innerHTML='<img alt=""><span>'+name+'　/　'+floor+'F</span><b>'+title+'</b>'
        if(thumbs[key])button.firstChild.src=thumbs[key]
        button.onclick=()=>{
          gallery.close()
          if(visit.active)visit.exit()
          focus(targets.find(t=>t.name===name))
          enter(false,place)
        }
        placesBox.append(button)
      }
      galleryReady=true
    }catch{
      const errMsg=document.createElement('p')
      errMsg.className='places-loading'
      errMsg.textContent='特色空间图览载入失败，请稍后重试。'
      placesBox.replaceChildren(errMsg)
    }
  }
  change.onclick=$('#explore').onclick=()=>openGallery()
  $('#gallery .close').onclick=()=>gallery.close()

  for(const b of document.querySelectorAll('#examples [data-place]')){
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
    if(data.kind==='rainbow')at.y+=18
    const shift=({main:16,library:12})[data.kind]||0
    const rad=data.angle*Math.PI/180
    const extra={library:' 校史馆',tower:' 四大金刚 教工宿舍',dorm:' 宿舍',track:' 体育场 操场',rainbow:' 彩虹桥',main:' 仰恩楼',zechuan:' 泽钏楼 泽钏电脑中心 机房',park:' 普贤楼 大学生创业园'}
    const site={obj,name,data,pin,search:name+' 第'+data.zone+'教学区'+(extra[data.kind]||''),
      at:new T.Vector3(data.x-shift*Math.sin(rad),at.y,data.z+shift*Math.cos(rad)),half:pin.offsetWidth/2+2,
      rank:rank<0?100:rank,max:rank>=0?(rank<6?8000:2400):data.kind==='shops'?270:data.kind==='dorm'?980:1450}
    pin.onclick=()=>{if(!survey.hidden)surveyModeFn(false);focus(site)}
    targets.push(site)
  })
  targets.sort((a,b)=>a.rank-b.rank)

  const plaques={
    // 仰恩楼的门楣和楼顶字、图书馆馆名已随三维模型导入。
    '吉龙教学楼':{off:12.9,y:11,w:11,text:'吉龙教学楼',bg:'#803d2d',fg:'#ffe0a0'},
    '普照教学楼':{off:0,y:4.75,w:8.8,text:'普照教学楼',bg:'#803d2d',fg:'#ffe0a0',shiftX:65.65,side:-90},
    '旧区行政楼':{off:12.6,y:4.7,w:7.2,text:'行政楼',bg:'#ebe4d2',fg:'#8b3326'},
    '新区行政楼':{off:13.1,y:4.7,w:7.2,text:'行政楼',bg:'#ebe4d2',fg:'#8b3326'},
    '网络信息中心':{off:11.7,y:4.7,w:7.8,text:'网络信息中心',bg:'#1b4d6d',fg:'#fff3d6'},
    '文体中心':{off:32.4,y:6.2,w:12.5,text:'仰恩文体中心',bg:'#3a4348',fg:'#f7d688'},
    '南洋楼':{off:10.0,y:4.6,w:6.2,text:'南洋楼',bg:'#803d2d',fg:'#ffe0a0'},
    '祥贤楼':{off:13.5,y:4.6,w:7.4,text:'祥贤楼',bg:'#803d2d',fg:'#ffe0a0'},
    '旧区学生街 1':{off:0,y:6.83,w:6.35,text:'仰恩学生街',bg:'#9e291d',fg:'#ffe28a',shiftX:-18.96,side:90}
  }
  for(const site of targets){
    const {x,z,angle,base,depth}=site.data
    const a=angle*Math.PI/180
    const cfg=plaques[site.name]
    if(cfg){
      const extra=cfg.side||0
      const lx=cfg.shiftX||0
      const lz=cfg.off
      const sign=plate([0,0,0,cfg.w,cfg.w*.235,cfg.text,cfg.bg,cfg.fg,-angle-extra])
      sign.position.set(x+lx*Math.cos(a)-lz*Math.sin(a),base+cfg.y,z+lx*Math.sin(a)+lz*Math.cos(a))
      scene.add(sign)
    }else if(['曼谷楼','仰光楼'].includes(site.name)){
      const lz=depth/2+2.96
      const sign=plate([0,0,0,4.6,1.05,site.name,'#e4dfd0','#263638',-angle])
      sign.position.set(x-lz*Math.sin(a),base+3.55,z+lz*Math.cos(a))
      scene.add(sign)
    }
  }

  detail=closeups({root,renderer,scene,canvas,control,draw,sky:view=>trip.sky(view,false,false)})
  trip=tours({detail,root,scene,sun,renderer,camera,control,vehicle,visit,draw,focus,closeCard,targets,enter,routes})
  renderer.shadowMap.needsUpdate=true
  size()
  const initialFocus=new URLSearchParams(location.search).get('focus')
  if(!initialFocus||!focusByName(initialFocus)){
    openView(0)
  }

  const survey=$('#survey'),area=$('#survey select')
  heights=elevation(camera,elevationData)
  const layers=['叮叮车道与站台','车行路网','步行小道','项目标注通道','校主陵园石阶'].map((name,i)=>{
    const obj=root.getObjectByName(name)
    const color=['#cf4221','#445765','#047c82','#b32377','#6740bb'][i]
    $('#legend').children[i].style.setProperty('--swatch',color)
    return {obj,original:obj.material,highlight:new T.MeshBasicMaterial({color,side:T.DoubleSide})}
  })
  for(const t of targets.filter(t=>['bridge','rainbow'].includes(t.data.kind))){
    layers.push({obj:t.obj,original:t.obj.material,highlight:layers[1].highlight})
  }
  const trees=root.getObjectByName('植被示意')
  const views=[
    [552,-158,255,'吉龙楼与曼谷楼之间有斜向支路。点任一路面查看对应的高程曲线。'],
    [638,-277,152,'粉色折线来自项目「这里有路」的区域标注。南端接礼堂东侧步行线，宽度为估算。'],
    [115,30,293,'校方确认石牌坊与百级石阶。紫色范围含平台，入口朝向和分段为示意。'],
    [-45,47,412,'图书馆东侧支路连到临湖校车线，通往泽钏楼的支路按步行线表示。'],
    [-773,426,618,'学生街外围车行线与和昌楼前的校车终点。'],
    [-650,815,494,'青色是仅在步行规划中出现的路线，坡度来自地形，台阶位置待核实。'],
    [536,31,333,'下层校外水泥路全段等高。校车沿上层弯道行驶，两侧高处沿边设围墙。'],
    [653,-501,457,'教学楼与宿舍间的细路采用窄铺面。步行结果没有明确的台阶标记。'],
    [837,-682,191,'步行线与湖岸重叠，在模型中用架空步道衔接。现场是堤岸还是桥面仍待核实。'],
    [799,-88,775,'仰恩桥和普照彩虹桥按高德过桥折线调整。桥头高差和桥宽为估算。'],
    [461,86,395,'从南门外沿围墙下坡，绕到旧区学生街尾部。桥下的水泥路另行等高。']
  ]
  const choices=['r45','r0','stairs','r132','r119','r131','r10','r136','r145','rainbow','r25']
  area.onchange=()=>{
    const [x,z,w,note]=views[area.selectedIndex]
    $('#survey p').textContent=note
    $('#survey output').textContent='点路面看剖面 · A 为起点，B 为终点'
    heights.select(choices[area.selectedIndex])
    const width=innerWidth<700?w*.79:w
    pose([x,z+(innerWidth<700?width*.27:0),12,width,0,89])
  }
  surveyModeFn=function surveyMode(on){
    survey.hidden=!on
    $('#routeHeight').toggleAttribute('hidden',!on)
    if(trees)trees.visible=!on
    for(const layer of layers)layer.obj.material=on?layer.highlight:layer.original
    renderer.shadowMap.needsUpdate=true
    if(on){closeCard();selectTab(-1);area.onchange()}
    else draw()
  }
  $('#paths').onclick=()=>surveyModeFn(true)
  $('#done').onclick=()=>surveyModeFn(false)

  window.shotView=view=>{labels=false;pose(view);return canvas}
  $('#loading').hidden=true
  control.addEventListener('change',draw)
  window.onresize=()=>{size();if(detail.active){detail.draw();return}if(trip.active)return;if(visit.active)visit.resize();else if(active>=0&&active<4)openView(active);else draw()}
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
  document.addEventListener('keydown',e=>{
    if(detail.active){if(e.key==='Escape')detail.exit();return}
    if(visit.active)return
    if(trip.active){if(e.key==='Escape')trip.leave();return}
    if(!survey.hidden && ['Escape','Home'].includes(e.key))surveyModeFn(false)
    if(e.key==='Escape'){results.hidden=true;browse.setAttribute('aria-expanded','false');closeCard();draw()}
    if(e.key==='Home'&&e.target!==input) openView(0)
  })
  let down
  canvas.addEventListener('pointerdown',e=>{down=e.isPrimary?e:null})
  canvas.addEventListener('pointercancel',()=>{down=null})
  canvas.addEventListener('pointermove',e=>{
    if(down&&Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>(e.pointerType==='touch'?8:4))down=null
  })
  canvas.addEventListener('pointerup',e=>{
    if(visit.active||trip.active||detail.active||e.button!==0||e.pointerId!==down?.pointerId)return
    down=null
    const ray=new T.Raycaster()
    ray.setFromCamera({x:e.clientX/innerWidth*2-1,y:1-e.clientY/innerHeight*2},camera)
    if(!survey.hidden){
      const [road]=ray.intersectObjects(layers.map(l=>l.obj),false)
      if(road){
        const {x,z}=road.point
        heights.click(road.object.name,x,z)
        $('#survey output').textContent=road.object.name+'　东 '+Math.round(x)+' m　南 '+Math.round(z)+' m'
        return
      }
    }
    const [hit]=ray.intersectObjects(targets.map(t=>t.obj),false)
    if(hit){
      if(!survey.hidden)surveyModeFn(false)
      focus(targets.find(t=>t.obj===hit.object))
    }
  })

  if(window.parent!==window){
    for(const host of [$('#tours'),$('#journey #head')]){
      const campus=document.createElement('button')
      campus.textContent='精细校园'
      campus.onclick=()=>window.parent.postMessage({type:'campus3d:campus'},location.origin)
      host.prepend(campus)
    }
    $('#backMap').textContent='沿线地图'
  }
  window.addEventListener('message',e=>{
    if(e.origin!==window.location.origin||e.source!==window.parent)return
    const msg=e.data
    if(!msg||typeof msg!=='object')return
    if(msg.type==='campus3d:transit'){
      $('#ride').click()
    }else if(msg.type==='campus3d:focus'){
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
      if(detail?.active)detail.exit()
      if(trip?.active)trip.leave()
      if(!survey.hidden)surveyModeFn(false)
      openView(0)
    }
  })
  if(window.parent!==window){
    window.parent.postMessage({type:'campus3d:ready',count:targets.length},window.location.origin)
  }
}
start().catch(e=>{$('#loading').textContent='无法加载模型，请使用支持 WebGL 2 的新版浏览器。';console.error(e)})
