import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { THEME_PALETTE_IDS } from '../app/utils/theme-mode'

const PAGES = ['paper'] as const
test('主题对比度只覆盖已发布的白纸配色', () => assert.deepEqual(THEME_PALETTE_IDS, PAGES))

// 注册配色 × 浅/深 的可读性回归：值来自 main.css，改色若跌破阈值这里直接红。
const CSS = readFileSync(new URL('../app/assets/css/main.css', import.meta.url), 'utf8')

test('嵌入校园按宿主色板切换夜景，浮层不保留独立色值', () => {
  const page = readFileSync(new URL('../public/campus-3d/v8/index.html', import.meta.url), 'utf8')
  assert.ok(page.includes('<link rel="stylesheet" href="./embed.css">'))
  const embedded = readFileSync(new URL('../public/campus-3d/v8/embed.css', import.meta.url), 'utf8')
  assert.ok(embedded.includes('var(--night-surface, Canvas)'))
  assert.doesNotMatch(embedded, /#[0-9a-f]{6,8}\b/i)
  assert.doesNotMatch(CSS, /\.glass-native[^{}]*\{[^}]*color:\s*#/i)
})

type Tokens = Record<string, string>
function collect(): Record<string, Tokens> {
  const out: Record<string, Tokens> = {}
  let cur = ''
  for (const line of CSS.split('\n')) {
    const head = line.match(/^(html(?:\.dark)?(?:\[data-palette='([a-z]+)'\])?)\s*\{/)
    if (head) {
      cur = (head[2] ?? 'root') + (head[1].startsWith('html.dark') ? '-dark' : '-light')
      out[cur] ??= {}
      continue
    }
    const decl = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/)
    if (decl && cur)
      out[cur][decl[1]] = decl[2].trim()
    if (line.trim() === '}' && cur)
      cur = ''
  }
  for (const [key, tokens] of Object.entries(out)) {
    const palette = out[key.replace(/-dark$/, '-light')]
    for (const [name, value] of Object.entries(tokens)) {
      const alias = value.match(/^var\((--night-[a-z-]+)\)$/)?.[1]
      if (alias) tokens[name] = palette?.[alias] ?? out['root-light'][alias]
    }
  }
  return out
}

function rgb(value: string): [number, number, number] | null {
  const m = value.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i)
  if (!m)
    return null
  let h = m[1]
  if (h.length === 3)
    h = h.split('').map(c => c + c).join('')
  return [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)]
}

function luminance(c: [number, number, number]) {
  const f = (v: number) => {
    const x = v / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])
}

function contrast(fg: string, bg: string) {
  const a = rgb(fg)
  const b = rgb(bg)
  if (!a || !b)
    return null
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const TEXT_MIN = 4.5

test('注册配色浅深模式下地图主色与普通、选中表面对比度至少 4.5:1', () => {
  assert.ok(CSS.includes('--map-glass: color-mix(in srgb, var(--surface) 84%, transparent);'))
  assert.ok(CSS.includes('--map-accent: var(--color-green-700);'))
  assert.ok(CSS.includes('--map-highlight: color-mix(in srgb, var(--color-green-500) 12%, transparent);'))
  assert.ok(CSS.includes('--map-highlight: color-mix(in srgb, var(--color-green-500) 12%, var(--surface));'))
  const blocks = collect()
  for (const palette of PAGES) {
    for (const mode of ['light', 'dark']) {
      const key = palette + '-' + mode
      const tokens = blocks[key]
      const accent = tokens['--color-green-700']
      const surface = rgb(tokens['--surface'])!
      const page = rgb(tokens['--page-bg'])!
      const glass = surface.map((channel, i) => channel * 0.84 + page[i] * 0.16)
      const tint = rgb(tokens['--color-green-500'])!
      for (const base of [surface, glass]) {
        const active = base.map((channel, i) => channel * 0.88 + tint[i] * 0.12)
        for (const channels of [base, active]) {
          const background = '#' + channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')
          const ratio = contrast(accent, background)
          assert.ok(ratio !== null && ratio >= TEXT_MIN, key + ' 地图主色对比度 ' + ratio)
        }
      }
    }
  }
})

test('全部配色 × 浅深：正文/次文/主色文字都过 4.5:1', () => {
  const blocks = collect()
  const rows: string[] = []
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const key = `${id}-${mode}`
      const t = blocks[key]
      assert.ok(t, `缺少 ${key} 变量块`)
      const checks: [string, string, string][] = [
        ['墨/纸', '--ink', '--page-bg'],
        ['墨/面', '--ink', '--surface'],
        ['次墨/纸', '--muted-ink', '--page-bg'],
        ['主色文字/纸', '--color-green-500', '--page-bg'],
        ['深主文字/纸', '--color-green-700', '--page-bg']
      ]
      for (const [label, fg, bg] of checks) {
        const ratio = contrast(t[fg], t[bg])
        assert.ok(ratio !== null, `${key} ${label} 无法解析`)
        rows.push(`${key} ${label} ${ratio.toFixed(2)}`)
        assert.ok(ratio >= TEXT_MIN, `${key} ${label} = ${ratio.toFixed(2)} < ${TEXT_MIN}`)
      }
      // 暗色下组件常用 dark:text-green-400
      if (mode === 'dark') {
        const ratio = contrast(t['--color-green-400'], t['--page-bg'])
        assert.ok(ratio !== null && ratio >= TEXT_MIN, `${key} 400 文字 = ${ratio?.toFixed(2)}`)
        rows.push(`${key} 400 文字 ${ratio.toFixed(2)}`)
      }
    }
  }
  assert.equal(rows.length, PAGES.length * 2 * 5 + PAGES.length)
})

test('全部配色 × 浅深：纯净白字压在主色 600 上过 4.5:1（bg-green-600 + text-white）', () => {
  const blocks = collect()
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const t = blocks[`${id}-${mode}`]
      const ratio = contrast('#ffffff', t['--color-green-600'])
      assert.ok(ratio !== null && ratio >= TEXT_MIN, `${id}-${mode} 白字/600 = ${ratio?.toFixed(2)}`)
    }
  }
})

test('选区文字用 --surface，不得写死白色（暗色主题下会瞎）', () => {
  assert.ok(!/::selection\s*\{[^}]*color:\s*#ffffff/i.test(CSS), '::selection 仍写死 #ffffff')
  assert.ok(/::selection\s*\{[^}]*color:\s*var\(--surface\)/i.test(CSS), '::selection 未使用 --surface')
})

// —— T-019 追加：暗色 zinc 文字档 + 禁止写死白底 ——
// zinc 是全局灰阶，全部配色 palette 共用；主色阶 400/500 在浅底已提到 4.5:1 以上，
// 但暗底上原本只有 2.3–2.7:1，所以在 main.css 末尾的 html.dark 块里单独提亮一次。

function walkVue(dir: URL, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.'))
      continue
    const rel = prefix ? prefix + '/' + entry.name : entry.name
    if (entry.isDirectory())
      out.push(...walkVue(new URL(entry.name + '/', dir), rel))
    else if (entry.name.endsWith('.vue'))
      out.push(rel)
  }
  return out
}

test('全部配色暗色：zinc-400/500 文字压在 --surface 与 --page-bg 上都过 4.5:1', () => {
  const blocks = collect()
  const shared = blocks['root-dark']
  assert.ok(shared, '缺少 html.dark 公共暗色块（zinc 提亮应写在里面）')
  const tokens = ['--color-zinc-400', '--color-zinc-500']
  for (const id of PAGES) {
    const t = { ...shared, ...blocks[id + '-dark'] }
    for (const token of tokens) {
      for (const bg of ['--surface', '--page-bg']) {
        const ratio = contrast(t[token], t[bg])
        assert.ok(ratio !== null, id + ' 暗色 ' + token + ' / ' + bg + ' 无法解析')
        assert.ok(ratio! >= TEXT_MIN, id + ' 暗色 ' + token + ' / ' + bg + ' = ' + ratio!.toFixed(2) + ' < ' + TEXT_MIN)
      }
    }
  }
})

test('组件不再写死白底：app/**/*.vue 不得出现 bg-white，白色只允许白名单里的渲染层/字色', () => {
  // 白名单不是"以后随便写"，是这三处白色不属于 CSS 主题层：
  // 1) maplibre 的 paint 颜色写进 canvas，CSS 变量在那里不生效；
  // 2) nearby 的渐变写了浅/深两套，白色只在浅色一侧；
  // 3) 线路徽标上的 #fff 是压在彩色底上的字色，不是背景。
  const allow = new Set([
    'components/admin/AdminCoordinateReviewMap.vue',
    'pages/nearby.vue',
    'pages/transport/lines.vue'
  ])
  const files = walkVue(new URL('../app/', import.meta.url))
  assert.ok(files.length > 50, '没扫到 app/**/*.vue，路径可能错了')
  const bgWhite: string[] = []
  const whiteHex: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/' + rel, import.meta.url), 'utf8')
    if (/(^|[^\w-])bg-white(?![\w/-])/.test(src))
      bgWhite.push(rel)
    if (/#ffffff|#fff(?![\da-f])/i.test(src) && !allow.has(rel))
      whiteHex.push(rel + '(#fff)')
  }
  assert.deepEqual(bgWhite, [], '仍有 bg-white 白底：' + bgWhite.join(', '))
  assert.deepEqual(whiteHex, [], '有未登记的写死白色：' + whiteHex.join(', '))
  for (const rel of allow)
    assert.ok(existsSync(new URL('../app/' + rel, import.meta.url)), '白名单文件已不存在：' + rel)
})

test('全部配色暗色：--color-zinc-900 跟随该套 --surface（暗色卡片面不再钉死 #18181b）', () => {
  const blocks = collect()
  for (const id of PAGES) {
    const t = blocks[id + '-dark']
    assert.ok(t, '缺少 ' + id + '-dark 变量块')
    assert.ok(t['--color-zinc-900'], id + '-dark 缺少 --color-zinc-900')
    assert.equal(t['--color-zinc-900'].toLowerCase(), t['--surface']?.toLowerCase(), id + ' 暗色 --color-zinc-900 未等于 --surface')
  }
})

test('class 里不得出现 codemod 残片 var(--…)]:bg-', () => {
  const files = walkVue(new URL('../app/', import.meta.url))
  const broken: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/' + rel, import.meta.url), 'utf8')
    if (/var\(--[^)]*\)\]:bg-/.test(src))
      broken.push(rel)
  }
  assert.deepEqual(broken, [], '有 codemod 残片 var(--…)]:bg-：' + broken.join(', '))
})

test('浅渐变面板必须有暗色分支：class 串里出现 via-white 时同串要有 dark:from/via/to-', () => {
  const files = walkVue(new URL('../app/', import.meta.url))
  const broken: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/' + rel, import.meta.url), 'utf8')
    for (const m of src.matchAll(/class="([^"]*)"/g)) {
      const cls = m[1]
      if (!cls.includes('via-white')) continue
      if (!/\bdark:(from|via|to)-/.test(cls)) broken.push(rel + ' -> ' + cls.slice(0, 70))
    }
  }
  assert.deepEqual(broken, [], '浅渐变缺 dark 分支：' + broken.join(' | '))
})

test('品牌底不放白字：class 串同时出现 bg-green-700 与 text-white 即报红（全部配色暗色 green-700 全是浅色）', () => {
  const files = walkVue(new URL('../app/', import.meta.url))
  const broken: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/' + rel, import.meta.url), 'utf8')
    for (const m of src.matchAll(/class="([^"]*)"/g)) {
      const cls = m[1]
      if (!/\bbg-green-700\b/.test(cls)) continue
      if (/\btext-white\b/.test(cls)) broken.push(rel + ' -> ' + cls.slice(0, 70))
    }
  }
  assert.deepEqual(broken, [], '品牌底上有白字（暗色会白压白）：' + broken.join(' | '))
})

// ── T-021 歌手三页：写死色归零 + 暗色可读性守门 ────────────────────────────
// 背景：/singer、/singer/pre-register、/singer/register 三页原先有 128 处写死 hex
// （34 种暖橙/暖灰），换主题或切暗色时不再跟随，深底上会白压白。这里锁三件事：
// 1) 三页不允许再出现 hex 字面量（白名单是空的，一处都不放过）；
// 2) 全部配色 × 浅深的正文/次文压在 --surface 与 --page-bg 上都过 4.5:1，主色 700 压在卡片面上同理；
// 3) 这三页的外壳必须是 .singer-canvas 主题壳层，且该壳层用主题变量画，不回退到写死渐变。

function singerPages(): string[] {
  return walkVue(new URL('../app/pages/singer/', import.meta.url))
}

test('歌手三页不得再写死颜色：app/pages/singer/**/*.vue 的 #hex 归零', () => {
  const files = singerPages()
  assert.ok(files.length >= 3, '没扫到 app/pages/singer/*.vue：' + files.join(', '))
  const broken: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/pages/singer/' + rel, import.meta.url), 'utf8')
    for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b/g))
      broken.push(rel + ' → ' + m[0])
  }
  assert.deepEqual(broken, [], '歌手三页仍有写死 hex：' + broken.join(' | '))
})

test('全部配色 × 浅深：--ink / --muted-ink 压 --surface 与 --page-bg 都过 4.5:1（歌手页正文底）', () => {
  const blocks = collect()
  const rows: string[] = []
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const key = `${id}-${mode}`
      const t = blocks[key]
      assert.ok(t, `缺少 ${key} 变量块`)
      for (const fg of ['--ink', '--muted-ink'] as const) {
        for (const bg of ['--surface', '--page-bg'] as const) {
          const ratio = contrast(t[fg], t[bg])
          assert.ok(ratio !== null, `${key} ${fg}/${bg} 无法解析`)
          rows.push(`${key} ${fg}/${bg} ${ratio.toFixed(2)}`)
          assert.ok(ratio >= TEXT_MIN, `${key} ${fg}/${bg} = ${ratio.toFixed(2)} < ${TEXT_MIN}`)
        }
      }
      const accent = contrast(t['--color-green-700'], t['--surface'])
      assert.ok(accent !== null, `${key} --color-green-700 / --surface 无法解析`)
      rows.push(`${key} 主色700/面 ${accent.toFixed(2)}`)
      assert.ok(accent >= TEXT_MIN, `${key} 主色700/面 = ${accent.toFixed(2)} < ${TEXT_MIN}`)
    }
  }
  assert.equal(rows.length, PAGES.length * 2 * 5)
})

test('歌手三页外壳走 .singer-canvas 主题壳层（main.css 里有该块，且用 --page-bg / --color-green-600 画）', () => {
  const block = CSS.match(/\.singer-canvas\s*\{([^}]*)\}/)
  assert.ok(block, 'main.css 缺少 .singer-canvas 块')
  const body = block[1]
  assert.ok(/var\(--page-bg\)/.test(body), '.singer-canvas 未使用 --page-bg')
  assert.ok(/var\(--color-green-600\)/.test(body), '.singer-canvas 未使用 --color-green-600')
  const missing: string[] = []
  for (const rel of singerPages()) {
    const src = readFileSync(new URL('../app/pages/singer/' + rel, import.meta.url), 'utf8')
    if (!/class="singer-canvas\b/.test(src)) missing.push(rel)
  }
  assert.deepEqual(missing, [], '这些页面外壳没换成 singer-canvas：' + missing.join(', '))
})

// ===== R-008 F1/F2 修正后的两条守门（2026-11-15，t16） =====
// F1：浅色下 --muted-ink 压 .singer-canvas 顶端只有 2.91:1（paper 浅 #6f6f6f on #c5c5c5）。
// 修法是浅色不再放径向光晕、线性只留 4% 的 --surface 洗色，顶端比 --page-bg 更亮；
// 暗色暗底有余量，保留 18% 径向 + 10% 线性。这条断言按同一套公式逐套复算文字落点。
// F2：register.vue 的静态 bg-green-600(#16a34a) 不跟主题，白字压它八套一律 3.3:1，故禁止静态品牌色工具类。
const SINGER_LIGHT_WASH = 0.04
const SINGER_DARK_LINEAR = 0.1
const SINGER_DARK_RADIAL = 0.18

function mixSingerRgb(a: number[], b: number[], t: number): number[] {
  return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * t))
}

function singerHex(c: number[]): string {
  return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('')
}

test('歌手页 canvas 顶端（弱化文字实际落点）过 4.5:1：浅色 = 4% --surface 洗色，暗色 = 18% 径向 + 10% 线性', () => {
  const blocks = collect()
  const rows: string[] = []
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const key = `${id}-${mode}`
      const t = blocks[key]
      assert.ok(t, `缺少 ${key} 变量块`)
      const page = rgb(t['--page-bg'])
      const surface = rgb(t['--surface'])
      const accent = rgb(t['--color-green-600'])
      assert.ok(page && surface && accent, `${key} 的 --page-bg/--surface/--color-green-600 无法解析`)
      const top = mode === 'light'
        ? mixSingerRgb(surface, accent, SINGER_LIGHT_WASH)
        : mixSingerRgb(mixSingerRgb(page, accent, SINGER_DARK_LINEAR), accent, SINGER_DARK_RADIAL)
      const topHex = singerHex(top)
      const ratio = contrast(t['--muted-ink'], topHex)
      assert.ok(ratio !== null, `${key} canvas 顶端对比度无法解析`)
      rows.push(`${key} canvas 顶端 ${topHex} ↔ 弱化文字 ${ratio.toFixed(2)}`)
      assert.ok(ratio >= TEXT_MIN, `${key} canvas 顶端 ${topHex} 压 --muted-ink = ${ratio.toFixed(2)} < ${TEXT_MIN}`)
    }
  }
  assert.equal(rows.length, PAGES.length * 2)
})

test('叮叮车暖橙 token：全部配色 palette × 浅深都过 4.5:1（橙压面板底、橙底文字各一遍）', () => {
  const blocks = collect()
  const lightAccent = CSS.match(/--bus-accent: (#[0-9a-f]{6});/i)?.[1]
  assert.ok(lightAccent, '--bus-accent 浅色 token 缺失')
  const darkBlock = blocks['root-dark']
  assert.ok(darkBlock, '缺少 html.dark 变量块')
  const darkAccent = darkBlock['--bus-accent']
  const darkInk = darkBlock['--bus-accent-ink']
  assert.ok(darkAccent && darkInk, 'html.dark 缺 --bus-accent / --bus-accent-ink')
  const rows: string[] = []
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const key = id + '-' + mode
      const block = blocks[key]
      assert.ok(block, '缺少 ' + key + ' 变量块')
      const accent = mode === 'light' ? lightAccent : darkAccent
      const ink = mode === 'light' ? '#ffffff' : darkInk
      const onSurface = contrast(accent, block['--surface'])
      const inkOnAccent = contrast(ink, accent)
      assert.ok(onSurface !== null && inkOnAccent !== null, key + ' 叮叮车暖橙无法解析')
      rows.push(key + ' 橙 ' + accent + ' ↔ --surface ' + onSurface.toFixed(2) + '，橙底文字 ' + inkOnAccent.toFixed(2))
      assert.ok(onSurface >= TEXT_MIN, key + ' 暖橙压面板底 = ' + onSurface.toFixed(2) + ' < ' + TEXT_MIN)
      assert.ok(inkOnAccent >= TEXT_MIN, key + ' 橙底文字 ' + ink + ' = ' + inkOnAccent.toFixed(2) + ' < ' + TEXT_MIN)
    }
  }
  assert.equal(rows.length, PAGES.length * 2)
})

test('歌手三页不得再用静态品牌色工具类：bg|text|border|ring-(green|emerald)-(500|600|700) 归零', () => {
  const files = singerPages()
  assert.ok(files.length >= 3, '没扫到 app/pages/singer/*.vue：' + files.join(', '))
  const broken: string[] = []
  for (const rel of files) {
    const src = readFileSync(new URL('../app/pages/singer/' + rel, import.meta.url), 'utf8')
    const hits = src.match(/(?:bg|text|border|ring)-(?:green|emerald)-(?:500|600|700)\b/g) ?? []
    if (hits.length) broken.push(rel + ' → ' + [...new Set(hits)].join(', '))
  }
  assert.deepEqual(broken, [], '这些页面还有静态品牌色工具类：' + broken.join(' | '))
})

const GLASS_LIGHT_ALPHA = 0.72
const GLASS_DARK_ALPHA = 0.76
const GLASS_LIGHT_DARK_BG_MIN = 5.5
// L ≈ 0.20 对应 sRGB 灰值 rgb(124, 124, 124)，用于模拟深色卫星底图；#ffffff 为最亮路网（L = 1.0）。
const DARK_SATELLITE_RGB: [number, number, number] = [124, 124, 124]
const BRIGHT_ROAD_RGB: [number, number, number] = [255, 255, 255]

function mixGlassRgb(
  surface: [number, number, number],
  backdrop: [number, number, number],
  alpha: number
): [number, number, number] {
  return [
    Math.round(surface[0] * alpha + backdrop[0] * (1 - alpha)),
    Math.round(surface[1] * alpha + backdrop[1] * (1 - alpha)),
    Math.round(surface[2] * alpha + backdrop[2] * (1 - alpha))
  ]
}

test('全部配色 × 浅深：--glass-muted-ink 压玻璃混叠暗卫星图(L=0.20)与亮路网(L=1.0)全过 4.5:1', () => {
  const blocks = collect()
  const rows: string[] = []
  for (const id of PAGES) {
    for (const mode of ['light', 'dark'] as const) {
      const key = `${id}-${mode}`
      const block = blocks[key]
      assert.ok(block, `缺少 ${key} 变量块`)
      const inkHex = block['--glass-muted-ink']
      assert.ok(inkHex, `${key} 缺少 --glass-muted-ink`)
      const surface = rgb(block['--surface'])
      assert.ok(surface, `${key} --surface 无法解析`)

      const alpha = mode === 'light' ? GLASS_LIGHT_ALPHA : GLASS_DARK_ALPHA
      const overDark = singerHex(mixGlassRgb(surface, DARK_SATELLITE_RGB, alpha))
      const overBright = singerHex(mixGlassRgb(surface, BRIGHT_ROAD_RGB, alpha))

      const darkRatio = contrast(inkHex, overDark)
      const brightRatio = contrast(inkHex, overBright)
      assert.ok(darkRatio !== null && brightRatio !== null, `${key} --glass-muted-ink 无法计算对比度`)

      rows.push(`${key} ${inkHex} sat=${darkRatio.toFixed(2)} road=${brightRatio.toFixed(2)}`)
      assert.ok(
        darkRatio >= TEXT_MIN,
        `${key} --glass-muted-ink(${inkHex}) 压暗卫星混叠底(${overDark}) = ${darkRatio.toFixed(2)} < ${TEXT_MIN}`
      )
      assert.ok(
        brightRatio >= TEXT_MIN,
        `${key} --glass-muted-ink(${inkHex}) 压亮路网混叠底(${overBright}) = ${brightRatio.toFixed(2)} < ${TEXT_MIN}`
      )
      if (mode === 'light') {
        assert.ok(
          darkRatio > GLASS_LIGHT_DARK_BG_MIN,
          `${key} 浅色 --glass-muted-ink 压暗卫星混叠底 = ${darkRatio.toFixed(2)} <= ${GLASS_LIGHT_DARK_BG_MIN}`
        )
      }
    }
  }
  assert.equal(rows.length, PAGES.length * 2)
})

test('液态弹簧 token、reduced-motion 与 reduced-transparency 降级规则齐备', () => {
  const springTokens = [
    ['--ease-spring-snappy', '--dur-spring-snappy'],
    ['--ease-spring-sheet', '--dur-spring-sheet'],
    ['--ease-spring-settle', '--dur-spring-settle'],
    ['--ease-liquid-out', '--dur-liquid-out']
  ] as const

  const rootBlock = CSS.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(rootBlock, 'main.css 缺少 :root 块')
  for (const [ease, dur] of springTokens) {
    assert.match(rootBlock, new RegExp(`${ease}:\\s*cubic-bezier\\(`), `:root 缺少 ${ease} 的 cubic-bezier 兜底`)
    assert.match(rootBlock, new RegExp(`${dur}:\\s*\\d+ms;`), `:root 缺少 ${dur}`)
  }

  const supportsLinear = CSS.match(/@supports \(transition-timing-function: linear\(0, 1\)\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(supportsLinear, 'main.css 缺少 @supports (transition-timing-function: linear(0, 1)) 块')
  for (const [ease] of springTokens) {
    const match = supportsLinear.match(new RegExp(`${ease}:\\s*linear\\(([^)]+)\\);`))
    assert.ok(match, `@supports linear() 块缺少 ${ease}`)
    const stops = match[1].split(',').map(part => part.trim()).filter(Boolean)
    assert.ok(stops.length <= 12, `${ease} 采样点 ${stops.length} 超过 12 个上限`)
  }

  const reducedTransparency = CSS.match(/@media \(prefers-reduced-transparency: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(reducedTransparency, 'main.css 缺少 prefers-reduced-transparency: reduce 回落块')
  assert.match(reducedTransparency, /\.liquid-surface\[data-glass-host\]\[data-glass-ready\]/)
  assert.match(reducedTransparency, /border-color:\s*var\(--sheet-hairline\) !important/)
  assert.match(reducedTransparency, /\.liquid-surface > canvas,[^{]+\{\s*display: none/)
  assert.match(reducedTransparency, /\.glass-tab-bar/)
  assert.match(reducedTransparency, /background:\s*var\(--surface\)/)
  assert.match(reducedTransparency, /backdrop-filter:\s*none/)
  assert.doesNotMatch(reducedTransparency, /--glass-[a-z0-9-]+\s*:/, 'reduced-transparency 不得重复声明 --glass-* 变量')
})
