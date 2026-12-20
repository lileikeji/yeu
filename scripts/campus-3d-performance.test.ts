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
    'outside.bin': 'd55184deaac1f068abde3fe54142acc205900ba2a91d0a72858132fdbcfd757c',
    'landscape.bin': 'ce2ed56c09f2f3327a5f664297a434dba77a759b7c334f584a2fbb32b5f1d316',
    'grade.bin': 'bb78e7c88cd88130b05b49ec144fe6b6287ff91f9677859273492ff32dfc90db',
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
  assert.ok(page.includes('https://cdn.huiliyill.cn/campus-3d/v8r26/assets/'))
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
