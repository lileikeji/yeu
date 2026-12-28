import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

const MAX_PUBLIC_RASTER_BYTES = 256 * 1024

test('public media excludes official-plan, handbook and legacy logo copies', () => {
  assert.equal(existsSync(resolve('public/images/xiaohongshu-recreations-2026-07-15')), false)
  assert.equal(existsSync(resolve('public/images/yeu-campus-plan-2025.jpg')), false)
  assert.equal(existsSync(resolve('public/images/yeu-logo.svg')), false)
  assert.equal(existsSync(resolve('app/assets/brand/yeu-logo.svg')), false)
  assert.equal(existsSync(resolve('public/icons/yeu-seal.jpg')), false)
  assert.equal(existsSync(resolve('public/icons/site-logo.png')), false)
  assert.equal(existsSync(resolve('public/media/handbooks/yeu-freshman-handbook-2026.pdf')), false)
})

test('site chrome uses a generic welcome mark without claiming official endorsement', () => {
  const layout = readFileSync(resolve('app/layouts/default.vue'), 'utf8')

  assert.doesNotMatch(layout, /site-logo|yeu-seal|仰恩大学校标|yeu-logo/)
  assert.match(layout, /aria-label="迎新指南首页"/)
  // The chrome mark is a generic brand image (system-logo-mark-light), not the
  // official school seal; keep it referencing the generic mark and the site name.
  assert.match(layout, /system-logo-mark-light.png/)
  assert.match(layout, /迎新指南/)
})

test('public raster images stay below the direct-delivery budget', () => {
  const publicRoot = resolve('public')
  const rasterFiles = readdirSync(publicRoot, {
    encoding: 'utf8',
    recursive: true
  }).filter(path => /\.(?:png|jpe?g|webp|gif)$/i.test(path))

  assert.ok(rasterFiles.length > 0)
  for (const relativePath of rasterFiles) {
    const bytes = statSync(resolve(publicRoot, relativePath)).size
    if (relativePath === join('campus-3d', 'v8', 'assets', 'radar.webp')) {
      // 游戏雷达仅在首次进入游戏时下载，固定已验收的纹理和加载时机。
      const page = readFileSync(resolve(publicRoot, 'campus-3d/v8/index.html'), 'utf8')
      assert.match(page, /function enter\(\)\{\s*if \(!models\) \$\('playPlan'\)\.setAttribute\('href', assetRoot \+ 'radar\.webp'\)/)
      assert.equal(bytes, 372474)
      assert.equal(createHash('sha256').update(readFileSync(resolve(publicRoot, relativePath))).digest('hex'),
        'd88cc17b04723b9777a6c865e76145aac7e53df2a644857a000b4f2297773a8b')
      continue
    }
    assert.ok(
      bytes <= MAX_PUBLIC_RASTER_BYTES,
      `${relativePath} is ${bytes} bytes; generate a thumbnail or use an explicit media loading strategy`
    )
  }
})

test('intro hero ships only the optimized delivery asset', () => {
  assert.equal(existsSync(resolve('public/images/intro/yeu-campus-hero.webp')), true)
  assert.equal(existsSync(resolve('public/images/intro/yeu-campus-hero.jpg')), false)
})
