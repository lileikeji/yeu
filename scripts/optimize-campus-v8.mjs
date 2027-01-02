// 支持第 55 轮全校文化教学与运动区地标精细美化、航拍、湖面及南门分包，也保留 R21 / R26 内嵌版的历史转换路径。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'
import { addCampusWeather } from './campus-3d-src/weather-page.mjs'

const [, , input, output] = process.argv
if (!input || !output) throw Error('用法：node scripts/optimize-campus-v8.mjs <校园源目录> <精细校园目录>')
let html = readFileSync(join(input, 'index.html'), 'utf8').replaceAll('\r\n', '\n')
const southBytes = readFileSync(join(input, 'south/south.js'))
const south = southBytes.toString('utf8').replaceAll('\r\n', '\n')

if (existsSync(join(input, 'assets/street43.bin'))) {
  const version = 'v8r101'
  const objects = [
    'assets/aerial55.bin',
    'assets/atlas.texture',
    'assets/fold29.texture',
    'assets/grade.bin',
    'assets/interior.bin',
    'assets/lake55.bin',
    'assets/landscape.bin',
    'assets/outside.bin',
    'assets/radar.webp',
    'assets/road29.texture',
    'assets/street43.bin',
    'assets/survey28.texture',
    'landmarks/admin_center.glb.gz',
    'landmarks/basketball_compact.glb.gz',
    'landmarks/basketball_school.glb.gz',
    'landmarks/basketball_slate.glb.gz',
    'landmarks/basketball_south.glb.gz',
    'landmarks/bay_dorm_east.glb.gz',
    'landmarks/beiyuan_canteen_stairs.glb.gz',
    'landmarks/bike_shed_106.glb.gz',
    'landmarks/bike_shed_67.glb.gz',
    'landmarks/bike_shed_75.glb.gz',
    'landmarks/bike_shed_82.glb.gz',
    'landmarks/bike_shed_90.glb.gz',
    'landmarks/bike_shed_98.glb.gz',
    'landmarks/campus_crosswalks.glb.gz',
    'landmarks/campus_gate.glb.gz',
    'landmarks/campus_parking_fleet.glb.gz',
    'landmarks/campus_street_furniture.glb.gz',
    'landmarks/ceremonial_garden.glb.gz',
    'landmarks/changan_hall.glb.gz',
    'landmarks/changan_roof_windows_antennas.glb.gz',
    'landmarks/changchun_hall.glb.gz',
    'landmarks/chuangye_junction_stairs.glb.gz',
    'landmarks/court_29_30_walk.glb.gz',
    'landmarks/cross_campus_road_005_mid.glb.gz',
    'landmarks/cross_campus_road_005_north.glb.gz',
    'landmarks/cross_campus_road_005_south.glb.gz',
    'landmarks/dorm_bay.glb.gz',
    'landmarks/dorm_new_68.glb.gz',
    'landmarks/dorm_new_70.glb.gz',
    'landmarks/dorm_old_court_43.glb.gz',
    'landmarks/dorm_old_court_52.glb.gz',
    'landmarks/dorm_old_court_slope.glb.gz',
    'landmarks/dorm_old_river.glb.gz',
    'landmarks/east_beam_bridge.glb.gz',
    'landmarks/east_block_court.glb.gz',
    'landmarks/east_block_gable.glb.gz',
    'landmarks/east_block_garden.glb.gz',
    'landmarks/east_block_ridge.glb.gz',
    'landmarks/east_block_tall.glb.gz',
    'landmarks/east_block_terrace.glb.gz',
    'landmarks/east_block_veranda.glb.gz',
    'landmarks/east_canteen.glb.gz',
    'landmarks/east_river_dorm_paths.glb.gz',
    'landmarks/east_waterfront_road_029.glb.gz',
    'landmarks/faculty_tower.glb.gz',
    'landmarks/flag_plaza_terraces.glb.gz',
    'landmarks/football_seven.glb.gz',
    'landmarks/foundation_stadium.glb.gz',
    'landmarks/gate_15.glb.gz',
    'landmarks/girls_bay_courts.glb.gz',
    'landmarks/girls_dorm_gatehouse.glb.gz',
    'landmarks/gonghe_arc_wing_plaza.glb.gz',
    'landmarks/gonghe_hall.glb.gz',
    'landmarks/gonghe_playground_stairs_gallery.glb.gz',
    'landmarks/gonghe_trackside_apron.glb.gz',
    'landmarks/gonghe_west_wall_road.glb.gz',
    'landmarks/hechang_bridge_stairs.glb.gz',
    'landmarks/hechang_glazed_lobby.glb.gz',
    'landmarks/hechang_junction_dropoff.glb.gz',
    'landmarks/hechang_north.glb.gz',
    'landmarks/hechang_parking_lanes.glb.gz',
    'landmarks/hillside_archway_pavilions.glb.gz',
    'landmarks/info_center.glb.gz',
    'landmarks/info_center_lintel_steps.glb.gz',
    'landmarks/jilong_eaves_beasts.glb.gz',
    'landmarks/jilong_hall.glb.gz',
    'landmarks/jilong_inner_windows_piers.glb.gz',
    'landmarks/jilong_plaza_and_alleys.glb.gz',
    'landmarks/jilong_roof_ridges_balustrade.glb.gz',
    'landmarks/jilong_upper_road_corner.glb.gz',
    'landmarks/lakeside_annex.glb.gz',
    'landmarks/lakeside_forecourt.glb.gz',
    'landmarks/lakeside_road_018.glb.gz',
    'landmarks/lakeside_semicircle_plaza.glb.gz',
    'landmarks/lakeside_theater.glb.gz',
    'landmarks/library.glb.gz',
    'landmarks/library_central_road_surface.glb.gz',
    'landmarks/library_entry_stones.glb.gz',
    'landmarks/library_parterre.glb.gz',
    'landmarks/living_court_canopy.glb.gz',
    'landmarks/main_hall_entry_stones.glb.gz',
    'landmarks/main_plaza_bougainvillea.glb.gz',
    'landmarks/memorial_octagon_pavilion.glb.gz',
    'landmarks/nanyang_arc_track_details.glb.gz',
    'landmarks/nanyang_hall.glb.gz',
    'landmarks/new_campus_lane_walk_junction.glb.gz',
    'landmarks/new_campus_south_lane_034.glb.gz',
    'landmarks/new_campus_west_road_001.glb.gz',
    'landmarks/new_lakefront_boulevard.glb.gz',
    'landmarks/new_street_26_2f.glb.gz',
    'landmarks/new_street_37_2f.glb.gz',
    'landmarks/new_street_49_2f.glb.gz',
    'landmarks/new_street_50_4f.glb.gz',
    'landmarks/new_street_56_2f.glb.gz',
    'landmarks/new_street_60_2f.glb.gz',
    'landmarks/new_street_70_2f.glb.gz',
    'landmarks/new_street_70_3f.glb.gz',
    'landmarks/new_street_70_4f.glb.gz',
    'landmarks/north_canteen.glb.gz',
    'landmarks/north_track_battered_wall.glb.gz',
    'landmarks/north_track_field.glb.gz',
    'landmarks/north_track_wall_coping_shrubs.glb.gz',
    'landmarks/old_admin.glb.gz',
    'landmarks/old_campus_main_road_021.glb.gz',
    'landmarks/old_campus_main_road_023.glb.gz',
    'landmarks/old_core_granite_walk.glb.gz',
    'landmarks/old_dorm_east.glb.gz',
    'landmarks/old_dorm_waterside.glb.gz',
    'landmarks/old_faculty_tower.glb.gz',
    'landmarks/old_hechang_trefoil.glb.gz',
    'landmarks/old_lakeside_drive.glb.gz',
    'landmarks/old_library.glb.gz',
    'landmarks/old_street_1_1.glb.gz',
    'landmarks/old_street_1_2.glb.gz',
    'landmarks/old_street_2_1.glb.gz',
    'landmarks/old_street_3_1.glb.gz',
    'landmarks/old_street_4_1.glb.gz',
    'landmarks/old_street_4_2.glb.gz',
    'landmarks/old_street_shops_arcades.glb.gz',
    'landmarks/old_street_south.glb.gz',
    'landmarks/old_track_apron_sandpits.glb.gz',
    'landmarks/outer_hillside_road.glb.gz',
    'landmarks/puzhao_admin_apron.glb.gz',
    'landmarks/puzhao_auditorium.glb.gz',
    'landmarks/puzhao_bridge.glb.gz',
    'landmarks/puzhao_courtyard.glb.gz',
    'landmarks/puzhao_courtyard_garden_mep.glb.gz',
    'landmarks/puzhao_entry_stones.glb.gz',
    'landmarks/rainbow_bridge.glb.gz',
    'landmarks/residence_coaches.glb.gz',
    'landmarks/river_pavilion.glb.gz',
    'landmarks/roadshow_hall.glb.gz',
    'landmarks/roadshow_recycling_hydrant.glb.gz',
    'landmarks/roadshow_roadside_hedge.glb.gz',
    'landmarks/school_blue_annex.glb.gz',
    'landmarks/school_blue_gym.glb.gz',
    'landmarks/school_court_gallery.glb.gz',
    'landmarks/school_court_wing.glb.gz',
    'landmarks/school_fence.glb.gz',
    'landmarks/school_grove.glb.gz',
    'landmarks/school_lake_42.glb.gz',
    'landmarks/school_lake_48.glb.gz',
    'landmarks/school_lake_56.glb.gz',
    'landmarks/school_lake_white.glb.gz',
    'landmarks/school_red_roof.glb.gz',
    'landmarks/school_red_sidehall.glb.gz',
    'landmarks/school_south_court_east.glb.gz',
    'landmarks/school_south_court_gallery.glb.gz',
    'landmarks/school_south_court_west.glb.gz',
    'landmarks/school_track.glb.gz',
    'landmarks/school_trefoil_hall.glb.gz',
    'landmarks/school_twin_long.glb.gz',
    'landmarks/school_twin_north.glb.gz',
    'landmarks/school_twin_short.glb.gz',
    'landmarks/school_twin_south.glb.gz',
    'landmarks/security_office.glb.gz',
    'landmarks/shunan_bend_stairs_wall.glb.gz',
    'landmarks/shunan_hall.glb.gz',
    'landmarks/south_bank_dorm.glb.gz',
    'landmarks/south_bank_track.glb.gz',
    'landmarks/south_gate_curbs_markings_walls.glb.gz',
    'landmarks/south_gate_palm_refined.glb.gz',
    'landmarks/south_gate_purple_shrubs.glb.gz',
    'landmarks/south_gate_turnstile.glb.gz',
    'landmarks/south_rear_5f.glb.gz',
    'landmarks/south_stadium_bench_board.glb.gz',
    'landmarks/south_street_6f.glb.gz',
    'landmarks/south_street_7f.glb.gz',
    'landmarks/south_uphill_fork_detail.glb.gz',
    'landmarks/sports_center.glb.gz',
    'landmarks/stadium_stands.glb.gz',
    'landmarks/staff_turnover_dorm.glb.gz',
    'landmarks/stand_top_curb_grates.glb.gz',
    'landmarks/stand_top_nanyang_gutter.glb.gz',
    'landmarks/student_bus_apron_infill.glb.gz',
    'landmarks/student_street_slope_junction.glb.gz',
    'landmarks/student_street_south_roads.glb.gz',
    'landmarks/third_zone_signpost_slope.glb.gz',
    'landmarks/west_bay_a.glb.gz',
    'landmarks/west_bay_c.glb.gz',
    'landmarks/west_bay_causeway.glb.gz',
    'landmarks/west_bay_levee_path.glb.gz',
    'landmarks/west_canteen.glb.gz',
    'landmarks/west_canteen_gate16_island.glb.gz',
    'landmarks/west_gate_street_paving.glb.gz',
    'landmarks/west_living_lane_036.glb.gz',
    'landmarks/west_pond_walk.glb.gz',
    'landmarks/west_reservoir_walk.glb.gz',
    'landmarks/west_strip_157.glb.gz',
    'landmarks/west_strip_61.glb.gz',
    'landmarks/west_strip_80.glb.gz',
    'landmarks/west_strip_86.glb.gz',
    'landmarks/x304_bridge_and_abutments.glb.gz',
    'landmarks/xiangxian_hall.glb.gz',
    'landmarks/xiangxian_road_bridge.glb.gz',
    'landmarks/yangen_embankment_tree_belt.glb.gz',
    'landmarks/yangen_lake_embankment.glb.gz',
    'landmarks/yangen_lake_railings.glb.gz',
    'landmarks/yangen_pavilion.glb.gz',
    'landmarks/yangen_plinth_courts.glb.gz',
    'landmarks/yangen_roof_ac_unit.glb.gz',
    'landmarks/yangen_roof_mep_waterproof.glb.gz',
    'landmarks/yangen_stadium_side_wings.glb.gz',
    'landmarks/yangguang_mangu_wings.glb.gz',
    'landmarks/yongan_hall.glb.gz',
    'landmarks/yongfu_hall.glb.gz',
    'landmarks/yongkang_steps_court_edge.glb.gz',
    'landmarks/zechuan_center.glb.gz',
    'landmarks/zechuan_double_column_portico.glb.gz',
    'landmarks/zechuan_entry_stones.glb.gz',
    'landmarks/zechuan_lake_pavilion.glb.gz',
    'landmarks/zechuan_overlook.glb.gz',
    'landmarks/zechuan_roof_machine_house.glb.gz',
    'south/lights.json',
    'south/south.glb.gz'
  ]
  const manifest = '/* campus-objects ' + version + ' ' + JSON.stringify(objects) + ' */'
  if (!html.includes(manifest) || !south.includes(manifest)) throw Error('第 55 轮两个入口的对象清单不一致')
  for (const file of objects) {
    if (!existsSync(join(input, file))) throw Error('第 55 轮缺少分包 ' + file)
  }
  for (const marker of ['href="/lakeside.html?v=040-r86"', 'pack.shellGroups', 'new Pr("street43",street)', 'new Pr("aerial55",aerial)', "new Pr('lake55',bytes)", 'function lighting44(']) {
    if (!html.includes(marker)) throw Error('第 55 轮入口缺少 ' + marker)
  }
  const southHash = createHash('sha256').update(southBytes).digest('hex').slice(0, 12)
  html = html.replace(/\/campus-3d\/v8r\d+\/(assets|south)\//g, `/campus-3d/${version}/$1/`)
    .replace(/south\.js\?v=v8r\d+(?:-[a-f0-9]+)?/, `south.js?v=${version}-${southHash}`)
  cpSync(input, output, { recursive: true })
  writeFileSync(join(output, 'index.html'), html)
  console.log(version, '已同步湖面、道路、建筑、植被和南门分包')
  process.exit(0)
}

function patch(from, to) {
  if (html.indexOf(from) < 0 || html.indexOf(from) !== html.lastIndexOf(from)) throw Error('原包入口已变更 ' + from)
  html = html.replace(from, () => to)
}

const assets = new Map()
html = html.replace(/<script type="application\/octet-stream" id="bin-(outside|landscape|grade|interior|atlas)">([^<]+)<\/script>/g, (_, key, data) => {
  assets.set(key === 'atlas' ? 'atlas.texture' : key + '.bin', Buffer.from(data.split(',').at(-1), 'base64'))
  return ''
})
if (assets.size !== 5) throw Error('缺少精细校园分包')
for (const [id, file] of [['survey28', 'survey28.texture'], ['road29', 'road29.texture'], ['fold29', 'fold29.texture']]) {
  const match = html.match(new RegExp(`<script type="application/octet-stream" id="${id}">(.*?)<\\/script>`, 's'))
  if (!match) continue
  assets.set(file, Buffer.from(match[1].split(',').at(-1), 'base64'))
  html = html.replace(match[0], '')
}
const photos = html.match(/<script type="application\/json" id="photos">(.*?)<\/script>/s)
const photoFiles = new Map()
if (photos) {
  const photoMap = JSON.parse(photos[1])
  for (const [id, dataUrl] of Object.entries(photoMap)) {
    const match = String(dataUrl).match(/^data:image\/(webp|png|jpe?g);base64,(.+)$/s)
    if (!match) throw Error('照片资源格式不支持 ' + id)
    const extension = match[1] === 'jpeg' ? 'jpg' : match[1]
    const file = `${id}.${extension}`
    photoFiles.set(file, Buffer.from(match[2], 'base64'))
    photoMap[id] = `./photos/${file}`
  }
  html = html.replace(photos[0], `<script type="application/json" id="photos">${JSON.stringify(photoMap)}</script>`)
}
const smallPhotos = html.match(/<script type="application\/json" id="smallPhotos">.*?<\/script>/s)
if (smallPhotos) {
  html = html.replace(smallPhotos[0], '')
  patch('smallPhotos=JSON.parse(at("smallPhotos").textContent),', '')
  html = html.replaceAll(',"",smallPhotos)', ')')
}
const icons = html.match(/<script type="application\/json" id="icons">(.*?)<\/script>/s)
if (icons) {
  patch(icons[0], `<script type="application/octet-stream" id="bin-icons">${deflateSync(icons[1]).toString('base64')}</script>`)
  patch('JSON.parse(at("icons").textContent)', 'JSON.parse(od.decode(bc("icons")))')
}
const game = html.includes('function campusPlay(')
if (game) {
  const radar = html.match(/<script type="application\/octet-stream" id="radarTexture">([^<]+)<\/script>/)
  if (!radar) throw Error('缺少校园游戏雷达图')
  assets.set('radar.webp', execFileSync('python', ['-B', '-c', `
import io, sys
from PIL import Image
Image.open(io.BytesIO(sys.stdin.buffer.read())).save(sys.stdout.buffer, format='WEBP', quality=40, method=5)
`], { input: Buffer.from(radar[1], 'base64') }))
  patch(radar[0], '')
  patch("  $('playPlan').setAttribute('href','data:image/webp;base64,'+$('radarTexture').textContent)\n", '')
  patch('    models ||= actors(v,T)', `    if (!models) $('playPlan').setAttribute('href', assetRoot + 'radar.webp')
    models ||= actors(v,T)`)
}
patch('可离线打开。', '')
patch('function bc(i){', `
const assetRoot = location.protocol === 'https:' && location.hostname.endsWith('.huiliyill.cn')
  ? 'https://cdn.huiliyill.cn/campus-3d/v8r42/assets/' : './assets/'
async function loadPack(name) {
  const response = await fetch(assetRoot + name + '.bin')
  if (!response.ok) throw Error(name + ' ' + response.status)
  return new Uint8Array(await response.arrayBuffer())
}
let gradeBytes
function bc(i){
  if (i === 'grade') {
    const field = ed(gradeBytes)
    gradeBytes = null
    return field
  }
`)
patch('at("bin-atlas").textContent.trim()', 'assetRoot+"atlas.texture"')
for (const [from, to] of [
  ['at("fold29").textContent.trim()', 'assetRoot+"fold29.texture"'],
  ['at("survey28").textContent.trim()', 'assetRoot+"survey28.texture"'],
  ["at('road29').textContent.trim()", 'assetRoot+"road29.texture"']
]) {
  if (html.includes(from)) patch(from, to)
}
patch('constructor(t){let e=bc(t),n=new DataView(e.buffer,e.byteOffset)', 'constructor(t,bytes){let e=ed(bytes),n=new DataView(e.buffer,e.byteOffset)')
patch('async mount(){let t=new Pr("outside");', `async mount(){
  const [outside, landscape, heights] = await Promise.all(['outside','landscape','grade'].map(loadPack))
  gradeBytes = heights
  let t=new Pr("outside",outside);`)
patch('new Pr("landscape")', 'new Pr("landscape",landscape)')
patch('new Pr("interior")', 'new Pr("interior",await loadPack("interior"))')
patch('./south/south.js?v=v8r21', './south/south.js?v=v8r42')
if (game) {
  patch("script.src = './south/south.js?v=v8r42'", `window.CAMPUS_3D_ASSET_BASE = location.protocol === 'https:' && location.hostname.endsWith('.huiliyill.cn')
        ? 'https://cdn.huiliyill.cn/campus-3d/v8r42/south/'
        : '/campus-3d/v8/south/'
      script.src = './south/south.js?v=v8r42'`)
} else {
  patch('https://cdn.huiliyill.cn/campus-3d/v8r22/south/', 'https://cdn.huiliyill.cn/campus-3d/v8r42/south/')
}

// 从同一个外景分包提取远景树木和桥头沥青面，涵盖路肩及岔路。
const { trees, bend } = JSON.parse(execFileSync('python', ['-B', '-c', `
import sys, json, zlib
from campus_pack import Pack, transform
pack = Pack(zlib.decompress(sys.stdin.buffer.read()))
trees = {}
for _, key, _ in pack.header['trees']:
    vertices, _, faces = pack.read(key)
    trees[key] = [vertices.ravel().tolist(), faces.ravel().tolist()]
bend = []
for key, _, _, _, _, label, pose, _ in pack.header['uses']:
    if not label.startswith('南门实拍 · 桥头弯坡'):
        continue
    vertices, colors, faces = pack.read(key)
    local = transform(transform(vertices, pose), [1584, -712, 0, 31], True)
    # 消除网格量化带来的亚毫米间隙，与前段坡面共用 x=46 的接缝。
    local[abs(local[:, 0] - 46) < .001, 0] = 46
    asphalt = faces[(colors[faces[:, 0]] == [82, 86, 87, 18]).all(axis=1)]
    for (a, b, c), (p, q, d) in asphalt.reshape(-1, 2, 3):
        assert a == p and c == q
        bend.append(local[[b, a, c, d]].round(6).tolist())
print(json.dumps(dict(trees=trees, bend=bend)))
`], { cwd: new URL('./campus-3d-src/', import.meta.url), input: assets.get('outside.bin'), encoding: 'utf8' }))
if (html.includes('southEastRows = ')) {
  if (!bend.length) throw Error('缺少南门弯道沥青面')
  const rows = html.match(/southEastRows = .*\nsouthWestRows = (\[[\s\S]*?\n\])/)
  const west = JSON.parse(rows[1])
  const westQuads = west.slice(1).map((row, i) => [...west[i], ...row])
  patch(rows[0], `southEastRows = ${JSON.stringify(bend)}\nsouthWestRows = ${JSON.stringify(westQuads)}`)
  patch('x>=46 && x<71 && y>3 && y<19', 'x>=46 && x<71 && y>2 && y<19.1')
  patch('for(let i=1;i<rows.length;i++){\n      const [a,b]=rows[i-1], [c,d]=rows[i]', 'for (const [a,b,c,d] of rows) {')
}
await MeshoptSimplifier.ready
const treeIndices = {}
for (const [key, [vertices, faces]] of Object.entries(trees)) {
  const [indices] = MeshoptSimplifier.simplify(Uint16Array.from(faces), Float32Array.from(vertices), 3, 96, .18, ['Prune'])
  treeIndices[key] = Array.from(indices)
}
// 全景按树种合批。近景仍使用原包的 213 米分区和高清树冠。
patch('this.veget=Os(this.world)', 'this.veget=Os(this.world),this.farVeget=Os(this.world)')
patch('for(let[n,s,r]of t.treeInfo){', 'const treeIndices=' + JSON.stringify(treeIndices) + ';for(let[n,s,r]of t.treeInfo){')
patch('if(s!==n&&t.read(s).computeVertexNormals(),t.read(n).computeVertexNormals(),o)for', `
  const tree = t.read(s)
  tree.computeVertexNormals()
  if (s !== n) t.read(n).computeVertexNormals()
  Fs(this.farVeget,tree,this.mats.main,r,{k:"forest",full:tree,light:tree.clone().setIndex(treeIndices[s])})
  if(o)for`)
patch(game ? 'r=this.soft,a=r||this.forceLow||this.moving===1||!!this.transition' : 'r=this.soft,a=r||this.moving===1||!!this.transition', 'r=this.soft,a=r||this.forceLow')
patch(game ? 'let I=f*((r||this.forceLow)?1.86:1)' : 'let I=f*(r?1.86:1)', 'let I=f*(a?1.86:1)')
patch('for(let{low:u,hi:d,p,far:g}of this.groves){', `
  this.farVeget.visible = n === 'campus' && c > 1200 && this.cam.position.z > 300
  this.veget.visible = !this.farVeget.visible
  if (this.farVeget.visible) for (const tree of this.farVeget.children)
    tree.geometry = this.forceLow ? tree.userData.light : tree.userData.full
  if (this.veget.visible) for(let{low:u,hi:d,p,far:g}of this.groves){`)
patch(game ? 'u.visible=v<(this.forceLow?720:h+191),d&&(d.visible=u.visible&&!r&&v<(this.forceLow?85:a?163:293)' : 'u.visible=v<h+191,d&&(d.visible=u.visible&&!r&&v<(a?163:293)', 'u.visible=v<(this.forceLow&&this.walking?720:h+191),d&&(d.visible=u.visible&&!r&&v<(a?85:293)')

// 以实际相机变化覆盖惯性、滚轮、触控、飞行和室内外行走。静止后仅补绘一次。
patch('this.forceLow=!1,this.U=', 'this.fullRatio=this.render.getPixelRatio(),this.forceLow=!1,this.U=')
if (!game) patch('innerWidth<780?1.75:1.55', 'innerWidth<780?2:1.55')
patch('draw(t){if(this.frameID=0,!this.loaded)return;', `updateMotionQuality(){
  if (document.body.classList.contains('playing')) return
  const camera = this.cam
  if (!this.lastPose) this.lastPose = camera.matrixWorld.clone()
  else if (this.lastFov !== camera.fov || this.lastPose.elements.some((value, i) =>
    Math.abs(value - camera.matrixWorld.elements[i]) > (i >= 12 ? .001 : .00001))) {
    this.lastPose.copy(camera.matrixWorld)
    clearTimeout(this.settleTimer)
    this.settleTimer = setTimeout(() => {
      this.settleTimer = 0
      this.request()
    }, 160)
  }
  this.lastFov = camera.fov
  if (this.forceLow === !!this.settleTimer) return
  this.forceLow = !!this.settleTimer
  this.render.setPixelRatio(this.forceLow
    ? (innerWidth < 780 ? Math.min(this.fullRatio, 1.4) : Math.min(this.fullRatio, .9))
    : this.fullRatio)
  this.render.getDrawingBufferSize(this.U.viewSize.value)
}
draw(t){if(this.frameID=0,!this.loaded)return;`)
patch('this.cam.updateMatrixWorld(),this.selectLOD(),this.shadowPass(this.needDepth),this.needDepth=!1,',
  'this.cam.updateMatrixWorld(),this.updateMotionQuality(),this.selectLOD(),this.forceLow&&this.lastLight||(this.shadowPass(this.needDepth),this.needDepth=!1),')

const base = 'let e="/campus-3d/v8/south/"'
if (!south.includes(base)) throw Error('找不到南门资源入口')
mkdirSync(join(output, 'assets'), { recursive: true })
mkdirSync(join(output, 'south'), { recursive: true })
if (photoFiles.size) mkdirSync(join(output, 'photos'), { recursive: true })
for (const [file, bytes] of assets) writeFileSync(join(output, 'assets', file), bytes)
for (const [file, bytes] of photoFiles) writeFileSync(join(output, 'photos', file), bytes)
for (const file of ['south.glb.gz', 'lights.json']) {
  const source = join(input, 'south', file)
  if (existsSync(source)) copyFileSync(source, join(output, 'south', file))
}
writeFileSync(join(output, 'south/south.js'), south.replace(base, 'let e=window.CAMPUS_3D_ASSET_BASE||"/campus-3d/v8/south/"'))
html = addCampusWeather(html)
html = html.replace('[453,-396,4,45,25,75]', '[440.7947,-358.5953,4,45,25,75]')
  .replace('[426,-372,5,59,21,96]', '[459.8332,-341.6385,5,59,21,96]')
patch('vec3(.071,.291,.337),vec3(.103,.516,.514)', `vec3(.048,.118,.148),vec3(.127,.275,.326)`)
patch('vec3(.819,.902,.921),vec3(.272,.623,.828)', `vec3(.77,.855,.944),vec3(.174,.465,.808)`)
patch('smoothstep(.523,.776,cloud)*.586', `smoothstep(.452,.739,cloud)*.825`)
patch('eve=mix(vec3(.219,.276,.421),eve,smoothstep(.0,.055,h));', `eve=mix(vec3(.99,.711,.416),vec3(.235,.419,.64),smoothstep(.0,.44,h));
  eve=mix(eve,mix(vec3(1.,.78,.519),vec3(.77,.777,.826),smoothstep(.024,.32,h)),smoothstep(.414,.746,cloud)*.85);
  eve+=vec3(.265,.182,.094)*pow(max(dot(d,normalize(vec3(-.36,.925,.067))),0.),26.);`)
patch('vec3(.49,.581,.751)+vec3(.008,.014,.051)', `vec3(.223,.286,.41)+vec3(.008,.014,.035)`)
patch('vec3(.024,.066,.114)', `vec3(.02,.032,.038)`)
patch('col *= vec3(1.)-vec3(.125,.083,.025)*atmosphere.x*atmosphere.x;', `if (style==0. && paper<.5) {
   if (k==10. || k==8.) {
    float grove=.48*noise(wp.xy*.076)+.36*noise(wp.xy*.345)+.16*noise(wp.xy*1.69);
    col*=mix(vec3(.38,.504,.34),vec3(.887,.956,.733),grove);
   }
   if (k==9.) {
    float wear=noise(wp.xy*.338)*.47+noise(wp.xy*2.45)*.26+noise(wp.xy*17.)*.27;
    col*=.78+.292*wear;
   }
  }
  col *= vec3(1.)-vec3(.125,.083,.025)*atmosphere.x*atmosphere.x;`)
writeFileSync(join(output, 'index.html'), html)
