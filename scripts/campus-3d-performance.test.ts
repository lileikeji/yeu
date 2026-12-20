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
    'outside.bin': '4d6057eb380b8a74550c69ec5ba61a6fe379ef0140315c833f93a3e2159ed6e6',
    'landscape.bin': '20cb3f1fb8d6331d2744fbbc6c0328419e1996aae8cebc76fcb831f46caf2670',
    'grade.bin': '09ee40492c6b72cdfce49e86e145ad774d643cee8e5c8a807350dbfa136c509b',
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
