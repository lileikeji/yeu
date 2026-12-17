import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (!process.argv[2]) throw new Error('请指定 V8 工作副本目录')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'scripts', 'campus-3d-src')
const campus = resolve(process.argv[2], 'source')
const route = resolve(process.argv[2], 'round7-fork')
const output = process.argv[3] ? resolve(process.argv[3]) : join(root, 'public', 'campus-3d', 'v8')
const south = join(output, 'south')
const read = (dir, name) => readFileSync(join(dir, name), 'utf8')
mkdirSync(south, { recursive: true })
mkdirSync(join(output, 'photos'), { recursive: true })

// 保留原包的网页网格、无损材质图集和渲染器，只拆出按需请求的照片。
let html = read(campus, 'base.html')
const hook = 'ri=!0,at("start").classList.add("gone")'
if (html.split(hook).length !== 2) throw new Error('漫游入口与分层精细版不匹配')
const tag = 'id="photos">'
const start = html.indexOf(tag) + tag.length
const end = html.indexOf('</script>', start)
const photos = JSON.parse(html.slice(start, end))
for (const [key, src] of Object.entries(photos)) {
  if (!/^[a-z0-9]+$/i.test(key) || !src.startsWith('data:image/webp;base64,')) throw new Error('原包相册格式变化')
  photos[key] = './photos/' + key + '.webp'
  writeFileSync(join(output, photos[key]), Buffer.from(src.split(',')[1], 'base64'))
}
html = html.slice(0, start) + JSON.stringify(photos) + html.slice(end)
execFileSync('python', [resolve(process.argv[2], 'round5-walk', 'thumbnails.py'), output], { stdio: 'inherit' })
const mobile = read(campus, 'mobile.js').split(';(() =>')[0]
const links = read(source, 'south-places.js') + '\n' + read(source, 'v8-map.js')
const css = read(campus, 'mobile.css') + '\n' + read(source, 'v8-embed.css')
// 分层版只有一个内联运行时。在构建副本移除校验工具，保留相册、推荐路线和室内模式。
function removeBlock(from, until) {
  const i = html.indexOf(from)
  const j = html.indexOf(until, i)
  if (i < 0 || j < i) throw new Error('原包入口已变更 ' + from)
  html = html.slice(0, i) + html.slice(j)
}
removeBlock('function qo(i){', 'function Dd(){')
removeBlock('case"platePrev":', 'case"clean":')
removeBlock('if(oe.open&&at("pairStage"))', 'if(oe.open&&at("gallery"))')
removeBlock('["<kbd>P</kbd>"', '["<kbd>H</kbd>"')
removeBlock('if(i.startsWith("sand")){', 'let o=["lakeside","court"]')
removeBlock('for(let i of ts)Qt(', 'var gd=Object.keys(Nt)')
removeBlock('J("pair",H("Camera")+(si?"\\u6C99', 'J("album",H("Image")')
removeBlock('+(e.group==="\\u6C99\\u76D8"?J("pair"', '+J("openPhoto"')
removeBlock('+J("pair",H("Camera")', ',o+="<h3>')
html = html
  .replace(',["pair","Camera",Nc]', '')
  .replace('if(a.code==="KeyP")return qo();', '')
  .replace('t==="pair"?qo():', '')
  .replace('Ue("sand"+n,{...l,history:!0}).then(()=>qo(n))', 'Ue("all",{...l,replace:!0})')
  .replaceAll('campus/sand1', 'campus/causeway')
  .replaceAll('campus/sand2', 'campus/river')
  .replaceAll('campus/sand3', 'campus/school')
  .replace('Q.mode==="campus"&&o&&st.toShot(Ld(Q.spot),!1)', 'st.request()')
  .replace('function Dc(){', 'function Dc(){nativeSearch();window.renderMapResults?.(at("query").value,at("dialogBody"))}function nativeSearch(){')
  .replace('at("dialogBody").querySelector("[data-act]")', 'at("dialogBody").querySelector("[data-map-id],[data-act]")')
  .replace('if(i==="campus"){r(', 'if(i==="campus"&&!window.appendCampusPins?.(Ur,at("labels"))){r(')
  .replace('Pc(),st&&st.setView(s,a,o,l,{shot:Ld(r)', 'Pc(),window.campusSelectionChanged?.(t.mapItem),st&&st.setView(s,a,o,l,{shot:t.mapItem?.shot||Ld(r)')
  .replace('a<184&&u.distanceTo(st.ctl.target)<86', 'a<184&&!h.hasAttribute("data-map-id")&&u.distanceTo(st.ctl.target)<86')
  .replace('g===0&&Nt[Q.spot].p', 'g===0&&!h.hasAttribute("data-map-id")&&Nt[Q.spot].p')
  .replace('this.ctl.minDistance=l?3.1:4.1', 'this.ctl.minDistance=l?3.1:t==="campus"?.45:4.1')
  .replace('this.cam.near=this.walking?.076:l?.082:1', 'this.cam.near=this.walking?.076:l?.082:.15')
  .replace('(r==="hc"||r==="ho")&&a==="out"', '(r==="hc"||r==="ho"||r==="gh")&&a==="out"')
  // 吉龙室内仍按原件的米制坐标漫游。窗外场景须执行楼体落位的逆变换。
  .replace('jl:[7,23,107]', 'jl:[187,23,107]')
  .replace('let[s,r]=Bs([t,e],i.pos[3])', 'if(i.siteScale){t*=i.siteScale[0];e*=i.siteScale[1];n*=i.siteScale[2]}let[s,r]=Bs([t,e],i.pos[3])')
  .replace('this.world.rotation.z=0', 'this.world.scale.setScalar(1),this.world.rotation.z=0')
  .replace('this.world.position.set(h[0],h[1],-e.pos[2]-n.z)', 'this.world.position.set(h[0],h[1],-e.pos[2]),e.siteScale&&(this.world.scale.fromArray(e.siteScale),this.world.position.divide(this.world.scale),this.world.scale.set(1/this.world.scale.x,1/this.world.scale.y,1/this.world.scale.z)),this.world.position.z-=n.z')
  .replace(/function O_\(\)\{let i=\[\[H\("Orbit"\).*?\],/, 'function O_(){let i=[[H("Orbit")+"校园与剖面","校园里拖动平移，右键旋转，滚轮缩放。触屏单指平移，双指缩放或转动。剖面里拖动旋转，右键或双指平移。"],')
  .replace('J("spot",Gs(c.img)', 'J("spot",Gs(c.img).replace("./photos/","./thumbs/")')
  .replace('J("slide",Gs(s.n)', 'J("slide",Gs(s.n).replace("./photos/","./thumbs/")')
  .replace(hook, 'ri=!0,window.mountCampusV8({viewer:st,spots:Nt,focus:Ue,state:Q,redraw:Pc,labels:Vc,renderSearch:Dc,close:Ko,mouse:Si,touch:En,icon:H,toast:Qi}),at("start").classList.add("gone")')
  .replace('</head>', () => `<style>${css}</style><script>${links}\n${read(source, 'v8-embed.js')}</script></head>`)
  .replace('</body>', () => `<script>${mobile}</script></body>`)
writeFileSync(join(output, 'index.html'), html)
execFileSync('python', ['-B', join(source, 'gonghe.py'), join(output, 'index.html')], { stdio: 'inherit' })

copyFileSync(join(source, 'south.html'), join(south, 'index.html'))
copyFileSync(join(route, 'lights.json'), join(south, 'lights.json'))
copyFileSync(join(route, 'south.glb.gz'), join(south, 'south.glb.gz'))
const win = process.platform === 'win32'
const bin = join(root, 'node_modules', '.bin', win ? 'esbuild.cmd' : 'esbuild')
const args = ['scripts/campus-3d-src/south.js', '--bundle', '--format=iife', '--minify', '--legal-comments=inline']
const bundle = execFileSync(win ? 'cmd.exe' : bin, win ? ['/d', '/c', bin, ...args] : args, { cwd: root, maxBuffer: 8 * 1024 * 1024 })
writeFileSync(join(south, 'south.js'), bundle)
copyFileSync(join(root, 'node_modules', 'three', 'LICENSE'), join(south, 'THREE-LICENSE.txt'))
console.log('V8 已生成，南门与校园共用主画布，灯光', JSON.parse(read(route, 'lights.json')).length)
