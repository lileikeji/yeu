import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inflateSync } from 'node:zlib'

const root = 'public/campus-3d/v8/'
const page = readFileSync(root + 'index.html', 'utf8')

test('启动时读取的楼栋、图标和照片数据均可解码', () => {
  const nodes = new Map([...page.matchAll(/<script [^>]*id="([^"]+)">([\s\S]*?)<\/script>/g)].map(m => [m[1], m[2]]))
  for (const [, key] of page.matchAll(/JSON\.parse\(at\("([^"]+)"\)\.textContent\)/g)) {
    assert.ok(nodes.has(key), key)
    JSON.parse(nodes.get(key)!)
  }
  const decode = (key: string) => {
    const data = nodes.get('bin-' + key)
    assert.ok(data, key)
    return JSON.parse(inflateSync(Buffer.from(data, 'base64')).toString())
  }
  const ids = decode('model').buildings.map((b: { id: string }) => b.id)
  assert.equal(ids.length, 10)
  assert.ok(ids.includes('gh') && ids.includes('jl'))
  assert.ok(decode('icons').MapPin)
  assert.equal(Object.keys(JSON.parse(nodes.get('photos')!)).length, 147)
})

test('精细校园入口小于 1 MB，首屏不内嵌室内、地形或图集', () => {
  assert.ok(Buffer.byteLength(page) < 1_000_000, '精细版仍在首屏传输整座校园')
  assert.doesNotMatch(page, /id="bin-(outside|landscape|interior|grade|atlas)"/)
  assert.ok(page.includes('innerWidth<780?2:1.55'))
  assert.match(page, /async obInside\(\)[\s\S]{0,300}await [^(]+\(["']interior["']\)/)
})
test('分包保留已验收的建筑、树木、路面高程、室内网格和无损贴图', () => {
  const hashes = {
    'outside.bin': '29f8950b9557b34903b23caf9afb766a35f86c830aac51b4019549f588e565e2',
    'landscape.bin': '24d1fb7c5d476dd53bf9e2a4438264b0eda34327eac542baa943b9e47bd9b78c',
    'grade.bin': '42ac85821d642ca9a2c1a8fe3df7aafe30eea853cf928ae348e7532537107051',
    'interior.bin': '43cae8cdbfc2265ad6e56a127511dd69cc093e5596896a7ca31a454ef33c6132',
    'atlas.texture': 'a59d82137ecb296073137c459a3a7d08f30672a0b239b1b40b3f694358340548'
  }
  for (const [file, hash] of Object.entries(hashes)) {
    const data = readFileSync(root + 'assets/' + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), hash, file)
    if (file === 'grade.bin') assert.equal(inflateSync(data).length, 7080 * 4380 * 2)
  }
})

test('第41轮照片关系库统一照片锚点、相机和尺度提示', () => {
  const relations = JSON.parse(readFileSync(root + 'relations-round41.json', 'utf8'))
  assert.equal(relations.version, 'round41-relations-1')
  assert.equal(Object.keys(relations.photos).length, 30)
  assert.equal(relations.cameras['8'][2], 50)
  assert.equal(relations.scale_hints['13'].hc_roof, 1.13)
  assert.ok(relations.relations.some((r: { a: string, b: string, relation: string }) => r.a === 'court_group' && r.b === 'central_path' && r.relation === 'split-by'))
  assert.ok(relations.evidence.inferred.includes('lens intrinsics and camera height'))
})

test('游戏使用与校碑广场同版的外场、高程和按需加载的雷达图', () => {
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r36/assets/'))
  assert.ok(page.includes('campusPlay(st,'))
  assert.doesNotMatch(page, /id="radarTexture"/)
  assert.match(page, /function enter\(\)\{[^}]*assetRoot\s*\+\s*'radar\.webp'/)
  const radar = readFileSync(root + 'assets/radar.webp')
  assert.equal(radar.toString('ascii', 8, 12), 'WEBP')
})

test('南门独立模型实际使用网站提供的资源地址', () => {
  assert.ok(page.includes('window.CAMPUS_3D_ASSET_BASE'))
  assert.ok(readFileSync(root + 'south/south.js', 'utf8').includes('window.CAMPUS_3D_ASSET_BASE'))
})
