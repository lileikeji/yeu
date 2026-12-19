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
    'outside.bin': '68b33249ef1070c0d201b3622eb71ffd039fd4bf3eb2e3c12ca64919ac12b08d',
    'landscape.bin': 'ce2ed56c09f2f3327a5f664297a434dba77a759b7c334f584a2fbb32b5f1d316',
    'grade.bin': 'f86a46041e70519a8ce45460236f1dc5a0d18162691febf9e8f6cb1dc2389d2b',
    'interior.bin': '43cae8cdbfc2265ad6e56a127511dd69cc093e5596896a7ca31a454ef33c6132',
    'atlas.texture': 'a59d82137ecb296073137c459a3a7d08f30672a0b239b1b40b3f694358340548'
  }
  for (const [file, hash] of Object.entries(hashes)) {
    const data = readFileSync(root + 'assets/' + file)
    assert.equal(createHash('sha256').update(data).digest('hex'), hash, file)
    if (file === 'grade.bin') assert.equal(inflateSync(data).length, 7080 * 4380 * 2)
  }
})

test('南门独立模型实际使用网站提供的资源地址', () => {
  assert.ok(page.includes('window.CAMPUS_3D_ASSET_BASE'))
  assert.ok(readFileSync(root + 'south/south.js', 'utf8').includes('window.CAMPUS_3D_ASSET_BASE'))
})
