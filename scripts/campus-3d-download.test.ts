import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('校园三维入口、重建模板和预热清单使用同一下载页修订号', () => {
  const version = readFileSync('desktop/windows/lakeside.iss', 'utf8').match(/^AppVersion=(.+)$/m)![1]!.replaceAll('.', '')
  const link = `lakeside.html?v=${version}-r86`
  const warm = readFileSync('scripts/warm-cdn.sh', 'utf8').match(/grep -oE '(lakeside[^']+)' "\$dir\/index.html"/)
  assert.ok(warm)
  for (const source of ['public/campus-3d/v8/index.html', 'scripts/campus-3d-src/v8-embed.js']) {
    const text = readFileSync(source, 'utf8')
    assert.deepEqual(text.match(/href="\/lakeside\.html[^"]*"/g), [`href="/${link}"`], source)
    assert.deepEqual(text.match(new RegExp(warm[1]!, 'g')), [link], source)
  }
})

test('0.40 下载页和预热清单使用 r86 实机头图，安装包版本独立', () => {
  const version = readFileSync('desktop/windows/lakeside.iss', 'utf8').match(/^AppVersion=(.+)$/m)![1]!.replaceAll('.', '')
  const page = readFileSync('public/lakeside.html', 'utf8')
  const image = `lakeside/campus.webp?v=${version}-r86`
  assert.equal(page.match(/<img src="([^"]+)"/)?.[1], '/' + image)
  const warm = readFileSync('scripts/warm-cdn.sh', 'utf8').match(/grep -oE '(lakeside\/campus[^']+)' lakeside.html/)
  assert.ok(warm)
  assert.deepEqual(page.match(new RegExp(warm[1]!, 'g')), [image])
  const hero = readFileSync('public/lakeside/campus.webp')
  assert.equal(hero.toString('ascii', 8, 16), 'WEBPVP8 ')
  assert.deepEqual([hero.readUInt16LE(26), hero.readUInt16LE(28)], [1920, 1080])
  assert.equal(createHash('sha256').update(hero).digest('hex'), 'e11da3c32c0544ab9d6acf301d08abff77630032d5eaf13893509a88edf4d19b')
})

test('游戏安装器、校验文件和安装向导共用版本号与文件名', () => {
  const page = readFileSync('public/lakeside.html', 'utf8')
  const installer = readFileSync('desktop/windows/lakeside.iss', 'utf8')
  const name = installer.match(/^OutputBaseFilename=(.+)$/m)![1]
  const version = installer.match(/^AppVersion=(.+)$/m)![1]
  assert.equal(version, '0.40')
  assert.equal(name, `YEU-Lakeside-${version}-Setup`)
  assert.ok(page.includes(`Windows x64 · ${version}`))
  assert.ok(page.includes(`https://github.com/lileikeji/yeu/releases/tag/lakeside-v${version}`))
  const bytes = Number(page.match(/class="download" title="([\d,]+) 字节"/)?.[1]?.replaceAll(',', ''))
  assert.equal(bytes, 881_722_644)
  const sha256 = '86dac8aa458a14a51fe153da71a5477f45495563c34d2df9968d668ba9432ea3'
  assert.ok(page.includes(`<code id="setup-sha256">${sha256}</code>`))
  for (const claim of ['369 处校园精模', '破坏沙盒模式', '<kbd>Tab</kbd>', '7 套装备与载具', '<kbd>R</kbd>', '一键复原']) {
    assert.ok(page.includes(claim), claim)
  }
  assert.ok(page.includes(`下载 Windows 安装包 · ${Math.round(bytes / 1048576)} MiB`))
  const url = `https://github.com/lileikeji/yeu/releases/download/lakeside-v${version}/${name}.exe`
  for (const suffix of ['', '.sha256']) assert.ok(page.includes(`href="${url}${suffix}"`))
  assert.ok(page.includes('144') && page.includes('8 GB') && page.includes('回车'))
})
