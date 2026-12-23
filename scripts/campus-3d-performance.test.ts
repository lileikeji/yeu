import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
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

test('南门、停车场、体育场、山坡石阶和移位楼栋的落脚高度与铺装一致', () => {
  const methods = page.slice(page.indexOf('loadHeights(){'), page.indexOf('findStart(t,e,'))
  const field = inflateSync(readFileSync(root + 'assets/grade.bin'))
  const ground = runInNewContext('new class { ' + methods + ' }', { bc: () => field })
  ground.loadHeights()
  for (const [x, y, z] of [
    [1618.428528, -677.092019, 14.227377],
    [1613.64676238, -672.01345399, 13.82565588],
    [1614.404186, -671.632226, 14.057224],
    [1621.715447, -669.312772, 15.393611],
    [1664.431904, -628.263890, 20.20],
    [1666.660648, -628.297039, 19.88],
    [1668.660115, -628.215594, 19.56],
    [1729.312031, -532.752555, 16.08],
    [1757.312262, -513.439683, 15.44],
    [1797.765951, -499.685263, 13.68],
    [1802.807450, -499.371128, 13.20],
    [1806.790773, -496.347960, 13.04],
    [669.736033, -527.739357, .64],
    [651, -476, .56],
    [1302.159717, -494.943465, 4.72],
    [293.985801, -274.261697, .32],
    [752, -382, 0],
    [214.5, -286.166667, .44],
    [294.166667, -343.166667, .44],
    [364.166667, -393.166667, .44],
    [259.833333, -579.833333, .44],
    [305.833333, -531.833333, .44],
    [255.833333, -503.833333, .44],
    [362.166667, -491.5, .44],
    [407.5, -450.166667, .44],
    [465.833333, -345.5, .32],
    [444.833333, -361.5, .12]
  ]) {
    const actual = ground.grade(x, y)
    assert.ok(Math.abs(actual - z) < .01, `${x}, ${y} 路面 ${z}，落脚点 ${actual}`)
  }
})

test('精细校园入口小于 1 MB，首屏不内嵌室内、地形或图集', () => {
  assert.ok(Buffer.byteLength(page) < 1_000_000, '精细版仍在首屏传输整座校园')
  assert.doesNotMatch(page, /id="bin-(outside|landscape|interior|grade|atlas)"/)
  assert.ok(page.includes('innerWidth<780?2:1.55'))
  assert.match(page, /async obInside\(\)[\s\S]{0,300}await [^(]+\(["']interior["']\)/)
})
test('分包保留已验收的建筑、树木、路面高程、室内网格和无损贴图', () => {
  const hashes = {
    'outside.bin': '815d890574b5eb1f3f7b9ffc5e2b48cf7554055a591df89f869294e0431a83f8',
    'landscape.bin': '5f4b8d80b4f742158a7aac21644e12afc2198810182a5e54694a10391bb02ae5',
    'grade.bin': '40bc8ccd423952fe491273ec6e83cdf4fa6b9212d7aa36665aebd339ea00e06f',
    'interior.bin': '43cae8cdbfc2265ad6e56a127511dd69cc093e5596896a7ca31a454ef33c6132',
    'atlas.texture': 'a59d82137ecb296073137c459a3a7d08f30672a0b239b1b40b3f694358340548'
  }
  for (const [file, hash] of Object.entries(hashes)) {
    const data = readFileSync(root + 'assets/' + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), hash, file)
    if (file === 'grade.bin') assert.equal(inflateSync(data).length, 7080 * 4380 * 2)
  }
})

test('游戏使用与校碑广场同版的外场、高程和按需加载的雷达图', () => {
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r42/assets/'))
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r42/south/'))
  assert.ok(page.includes('[440.7947,-358.5953,4,45,25,75]'))
  assert.ok(page.includes('[459.8332,-341.6385,5,59,21,96]'))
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

test('航拍关系库按同一地点关联原图、三维控制点和机位', () => {
  const db = JSON.parse(readFileSync(root + 'relations-round42.json', 'utf8'))
  assert.equal(db.version, 42)
  assert.equal(Object.keys(db.photos).length, 30)
  for (const key of Object.keys(db.photos)) {
    const photo = db.photos[key]
    assert.match(photo.sha256, /^[0-9a-f]{64}$/)
    assert.equal(db.cameras[key].flat().length, 8)
    for (const id of photo.shared) assert.ok(db.landmarks[id].photos.includes(key))
    for (const xy of Object.values(photo.anchors) as number[][]) {
      assert.equal(xy.length, 2)
      assert.ok(xy.every(v => v >= 0 && v <= 1))
    }
  }
  assert.ok(db.photos[8].shared.includes('court_group'))
  assert.ok(!db.photos[11].shared.includes('court_group'))
  assert.ok(db.photos[11].shared.includes('bay_courts'))
  assert.ok(db.photos[23].shared.includes('shop_blocks'))
  assert.deepEqual(db.landmarks.water_pavilion.photos, ['28', '29'])
  assert.deepEqual(db.viewport, [900, 1200])
  const fitted = Object.keys(db.photos).filter(k => db.photos[k].controls.length)
  assert.equal(fitted.length, 25)
  assert.deepEqual(db.mirrorX, ['2'])
  for (const k of fitted) {
    const [eye, aim, fov, yaw] = db.cameras[k]
    const angle = yaw * Math.PI / 180
    const delta = aim.map((v: number, i: number) => v - eye[i])
    const [fx, fy, fz] = delta.map((v: number) => v / Math.hypot(...delta))
    const right = [Math.cos(angle), Math.sin(angle)]
    const roll = (db.roll[k] ?? 0) * Math.PI / 180
    const focal = 600 / Math.tan(fov * Math.PI / 360)
    const errors: number[] = []
    for (const { world, pixel, errorPx } of db.photos[k].controls) {
      const [x, y, z] = world.map((v: number, i: number) => v - eye[i])
      const depth = x * fx + y * fy + z * fz
      assert.ok(depth > 0)
      const horizontal = x * right[0] + y * right[1]
      const vertical = fz * (x * right[1] - y * right[0]) + z * (right[0] * fy - right[1] * fx)
      const u = 450 + (db.mirrorX.includes(k) ? -1 : 1) * focal * (horizontal * Math.cos(roll) + vertical * Math.sin(roll)) / depth
      const v = 600 + (db.principalShiftY[k] ?? 0) - focal * (vertical * Math.cos(roll) - horizontal * Math.sin(roll)) / depth
      const error = Math.hypot(u - pixel[0], v - pixel[1])
      assert.ok(Math.abs(error - errorPx) < .02)
      errors.push(error)
    }
    assert.ok(errors.length >= 4)
    errors.sort((a, b) => a - b)
    const mid = Math.floor(errors.length / 2)
    const median = (errors[mid] + errors[Math.floor((errors.length - 1) / 2)]) / 2
    assert.ok(median < 17 && Math.abs(median - db.photos[k].medianErrorPx) < .02, k)
  }
  assert.ok(readFileSync('app/pages/campus-3d.vue', 'utf8').includes('/campus-3d/v8/?embed=1'))
})
