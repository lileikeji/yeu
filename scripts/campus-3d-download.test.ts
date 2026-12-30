import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('校园三维入口和重建脚本都保留 Windows 下载页', () => {
  const version = readFileSync('desktop/windows/lakeside.iss', 'utf8').match(/^AppVersion=(.+)$/m)![1]!.replaceAll('.', '')
  for (const source of ['public/campus-3d/v8/index.html', 'scripts/campus-3d-src/v8-embed.js']) {
    const text = readFileSync(source, 'utf8')
    assert.equal(text.split(`href="/lakeside.html?v=${version}"`).length - 1, 1, source)
  }
})

test('下载页头图和 CDN 预热使用同一发行版本', () => {
  const version = readFileSync('desktop/windows/lakeside.iss', 'utf8').match(/^AppVersion=(.+)$/m)![1]!.replaceAll('.', '')
  const page = readFileSync('public/lakeside.html', 'utf8')
  assert.equal(page.match(/<img src="([^"]+)"/)?.[1], `/lakeside/campus.webp?v=${version}`)
  assert.ok(readFileSync('scripts/warm-cdn.sh', 'utf8').includes(String.raw`grep -oE 'lakeside/campus\.webp\?v=[0-9]+' lakeside.html`))
})

test('游戏安装器、校验文件和安装向导共用版本号与文件名', () => {
  const page = readFileSync('public/lakeside.html', 'utf8')
  const installer = readFileSync('desktop/windows/lakeside.iss', 'utf8')
  const name = installer.match(/^OutputBaseFilename=(.+)$/m)![1]
  const version = installer.match(/^AppVersion=(.+)$/m)![1]
  assert.equal(version, '0.39')
  assert.equal(name, `YEU-Lakeside-${version}-Setup`)
  assert.ok(page.includes(`Windows x64 · ${version}`))
  assert.ok(page.includes(`https://github.com/lileikeji/yeu/releases/tag/lakeside-v${version}`))
  const bytes = Number(page.match(/class="download" title="([\d,]+) 字节"/)?.[1]?.replaceAll(',', ''))
  assert.equal(bytes, 850_719_601)
  const sha256 = '37d26ffe8f61a629c845910d6abd60ca4356e126162418137c537eef361fccf2'
  assert.ok(page.includes(`<code id="setup-sha256">${sha256}</code>`))
  for (const claim of ['366 处校园精模', '破坏沙盒模式', '<kbd>Tab</kbd>', '7 套装备与载具', '<kbd>R</kbd>', '一键复原']) {
    assert.ok(page.includes(claim), claim)
  }
  assert.ok(page.includes(`下载 Windows 安装包 · ${Math.round(bytes / 1048576)} MiB`))
  const url = `https://github.com/lileikeji/yeu/releases/download/lakeside-v${version}/${name}.exe`
  for (const suffix of ['', '.sha256']) assert.ok(page.includes(`href="${url}${suffix}"`))
  assert.ok(page.includes('144') && page.includes('8 GB') && page.includes('回车'))
  assert.ok(readFileSync('public/lakeside/campus.webp').length > 10000)
})
