import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inflateSync } from 'node:zlib'

const root = 'public/campus-3d/v8/'
const page = readFileSync(root + 'index.html', 'utf8')

test('精细校园入口小于 1 MB，首屏不内嵌室内、地形或图集', () => {
  assert.ok(Buffer.byteLength(page) < 1_000_000, '精细版仍在首屏传输整座校园')
  assert.doesNotMatch(page, /id="bin-(outside|landscape|interior|grade|atlas)"/)
  assert.ok(page.includes('innerWidth<780?2:1.55'))
  assert.match(page, /async obInside\(\)[\s\S]{0,300}await [^(]+\(["']interior["']\)/)
})
test('分包保留已验收的建筑、树木、路面高程、室内网格和无损贴图', () => {
  const hashes = {
    'outside.bin': 'b0d1c5214eb6ba59ee9e7462ecc26d8fa8f49823f648bc68a4e9e47a9fbbeb63',
    'landscape.bin': '59312e2994ec98eef38a00e43c6e0921a41cdbcbc170900f3307c2f1d02dbd26',
    'grade.bin': '54b55a001765d74eea29fb13aefc85dba22a3f0eda9c447323b0c878b4a789dd',
    'survey28.texture': 'ffe121951847bbb1c8634980ed0ecce3949d2258ac439a01c6b0445472376fda',
    'road29.texture': '36e3aa0b9a39a8eccd1d8ed5d8499a80d2d6fac59adfb2aa56faabf39b83aac1',
    'fold29.texture': 'fa8d4d53a6bac37f1981e1acbc0b3241a44da3eeef909c850c3d73da4bd2fc17',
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
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r29/assets/'))
  for (const name of ['survey28', 'road29', 'fold29']) {
    assert.ok(page.includes(`assetRoot+"${name}.texture"`))
    assert.ok(!page.includes(`id="${name}"`))
  }
  assert.ok(page.includes('suspension(eye,v.cam.position,oldHeading,dt,meters)'))
  assert.ok(page.includes('campusPlay(st,'))
  assert.doesNotMatch(page, /id="radarTexture"/)
  assert.match(page, /function enter\(\)\{[^}]*assetRoot\s*\+\s*'radar\.webp'/)
  const radar = readFileSync(root + 'assets/radar.webp')
  assert.equal(radar.toString('ascii', 8, 12), 'WEBP')
})

test('南门独立模型实际使用网站提供的资源地址', () => {
  assert.ok(page.includes('window.CAMPUS_3D_ASSET_BASE'))
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r29/south/'))
  assert.ok(page.includes('./south/south.js?v=v8r29'))
  assert.equal(createHash('sha256').update(readFileSync(root + 'south/south.glb.gz')).digest('hex'),
    '396de5212c27f52c55fe1de8641b921ee1b1a582a75f8283ec3c5fb8c0c01fce')
  assert.equal(createHash('sha256').update(readFileSync(root + 'south/lights.json')).digest('hex'),
    '04bce962fc4fdda7a1658152ff2c40953dc0ef6e0975e30f2a0a75530a49f18f')
  assert.ok(readFileSync(root + 'south/south.js', 'utf8').includes('window.CAMPUS_3D_ASSET_BASE'))
})
