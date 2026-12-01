import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_THEME_PALETTE,
  THEME_BOOT_SCRIPT,
  THEME_PALETTE_IDS,
  THEME_PALETTE_STORAGE_KEY,
  THEME_PALETTES,
  THEME_PALETTE_THEME_COLORS,
  THEME_PALETTE_THEME_COLORS_DARK,
  isThemePalette,
  resolveThemePalette
} from '../app/utils/theme-mode'
import { detectMotionSupport } from '../app/composables/useSupports'

const css = readFileSync(resolve('app/assets/css/main.css'), 'utf8')
const vueSource = readFileSync(resolve('app/components/ThemeModeToggle.vue'), 'utf8')

/* 2026-11-14 用户裁定「重做，全部配色都不要」：原 9 套（绿/靛蓝/紫罗兰/玫瑰/青蓝 +
   clay/mercury/oura/mist）全部作废；2026-11-15 定型为 paper/mist/cream/berry 四套。
   本文件守住四套的 id 契约、boot script 白名单与默认 paper 契约。 */

function relativeLuminance(hex: string): number {
  const value = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const first = relativeLuminance(a)
  const second = relativeLuminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

// A. theme-mode.ts 导出契约

test('A1: palette storage key and default palette are pinned', () => {
  assert.equal(THEME_PALETTE_STORAGE_KEY, 'yeu-palette')
  assert.equal(DEFAULT_THEME_PALETTE, 'paper')
})

test('A2: 四套配色候选都在册，label / swatch / theme-color 齐全', () => {
  assert.deepEqual([...THEME_PALETTE_IDS], ['paper', 'mist', 'cream', 'berry'])
  assert.equal(THEME_PALETTES.length, THEME_PALETTE_IDS.length)
  for (const p of THEME_PALETTES) {
    assert.ok(p.label.length > 0, `${p.id} 缺少 label`)
    assert.ok(p.swatchClass.length > 0, `${p.id} 缺少 swatchClass`)
  }
  assert.deepEqual(Object.keys(THEME_PALETTE_THEME_COLORS).sort(), [...THEME_PALETTE_IDS].sort())
  assert.equal(THEME_PALETTE_THEME_COLORS.mist, '#f4f6f9')
  assert.equal(THEME_PALETTE_THEME_COLORS.cream, '#faf7f2')
})

test('A3: 未知值与非在册 id 回落 paper，在册 id 原样保留', () => {
  for (const raw of [null, undefined, '', 'INDIGO', 'bogus', 'aurora ', 'green', 'clay', 'dorm']) {
    assert.equal(resolveThemePalette(raw as string | null | undefined), 'paper')
  }
  for (const id of THEME_PALETTE_IDS) {
    assert.equal(resolveThemePalette(id), id)
  }
})

test('A4: isThemePalette 只认在册四套', () => {
  for (const id of THEME_PALETTE_IDS) assert.equal(isThemePalette(id), true)
  for (const raw of ['clay', 'green', 'dorm', '', 'bogus']) assert.equal(isThemePalette(raw), false)
})

test('B5: boot script 白名单与 THEME_PALETTE_IDS 一致，仍写 data-palette', () => {
  assert.ok(THEME_BOOT_SCRIPT.includes('yeu-palette'), 'boot script 未读取 yeu-palette')
  assert.ok(THEME_BOOT_SCRIPT.includes('data-palette'), 'boot script 未写 data-palette')
  assert.ok(THEME_BOOT_SCRIPT.includes('\'paper\''), 'boot script 白名单缺少 paper')
  assert.ok(!THEME_BOOT_SCRIPT.includes('\'green\''), 'boot script 仍残留 green 白名单')
})

test('B6: boot script 保留暗色切换', () => {
  assert.ok(THEME_BOOT_SCRIPT.includes('classList.toggle(\'dark\''))
  assert.ok(THEME_BOOT_SCRIPT.includes('classList.toggle(\'light\''))
})

// C. main.css 结构

test('C7: 默认配色是白纸 paper（html:not([data-palette]) 覆盖 :root 的旧极光紫）', () => {
  assert.equal(DEFAULT_THEME_PALETTE, 'paper')
  assert.match(css, /html:not\(\[data-palette\]\)\s*\{[^}]*--page-bg:\s*#f4f4f5/i, '默认纸面不是 #f4f4f5')
  assert.match(css, /html:not\(\[data-palette\]\)\s*\{[^}]*--color-green-500:\s*#171717/i, '默认主色不是 #171717')
})

test('C8: 四套各有浅/深主块，且主块里定义了纸面变量（阶梯补块不算）', () => {
  const heads = css.split('\n').map(line => line.trim()).filter(line => /^(html(\.dark)?)?\[data-palette=/.test(line))
  const ids = heads.map(line => (line.match(/data-palette=['"]?([a-z]+)/) ?? [])[1]).filter(Boolean)
  assert.deepEqual([...new Set(ids)].sort(), ['berry', 'cream', 'mist', 'paper'], `配色应为四套，实得 ${ids.join(',')}`)
  for (const id of ['paper', 'mist', 'cream', 'berry']) {
    const light = new RegExp(`html\\[data-palette='${id}'\\]\\s*\\{[^}]*--page-bg:`, 'i')
    const dark = new RegExp(`html\\.dark\\[data-palette='${id}'\\]\\s*\\{[^}]*--page-bg:`, 'i')
    assert.match(css, light, `${id} 缺浅色主块`)
    assert.match(css, dark, `${id} 缺暗色主块`)
  }
})

test('C9: 默认纸面/墨色是 paper 的白灰，不再是旧极光紫', () => {
  assert.match(css, /html:not\(\[data-palette\]\)\s*\{[^}]*--ink:\s*#0a0a0a/i, '默认墨色不是 #0a0a0a')
  assert.match(css, /html\.dark:not\(\[data-palette\]\)\s*\{[^}]*--page-bg:\s*#0a0a0a/i, '默认暗色纸面不是 #0a0a0a')
})

// D. 对比度

test('D10: 白字压在主色 600 上 ≥ 4.5:1（四套都测，见 theme-contrast.test.ts）', () => {
  const ratio = contrast('#ffffff', '#171717')
  assert.ok(ratio >= 4.5, `白字对比度 ${ratio.toFixed(2)} < 4.5`)
})

test('D11: 正文墨色压在纸面上 ≥ 7:1', () => {
  const ratio = contrast('#0a0a0a', '#f4f4f5')
  assert.ok(ratio >= 7, `正文对比度 ${ratio.toFixed(2)} < 7`)
})

// E. 组件

test('E12: 只有一套配色时下拉菜单不渲染配色组', () => {
  assert.ok(vueSource.includes('palettes.length > 1'), '缺少「只有一套不渲染配色组」的守卫')
})

// F. 浏览器 UI 色（地址栏 / PWA 标题栏）跟随纸面色，明暗各一套

test('F13: 暗色 theme-color 与各套 html.dark 的 --page-bg 对齐，boot script 也带暗色映射', () => {
  assert.deepEqual(Object.keys(THEME_PALETTE_THEME_COLORS_DARK).sort(), [...THEME_PALETTE_IDS].sort())
  for (const id of THEME_PALETTE_IDS) {
    const block = css.match(new RegExp(`html\\.dark\\[data-palette='${id}'\\]\\s*\\{([^}]*)\\}`, 'i'))
    assert.ok(block, `缺少 ${id} 暗色主块`)
    const pageBg = block[1].match(/--page-bg:\s*(#[0-9a-f]{6})/i)
    assert.ok(pageBg, `${id} 暗色主块缺 --page-bg`)
    assert.equal(
      THEME_PALETTE_THEME_COLORS_DARK[id].toLowerCase(),
      pageBg[1].toLowerCase(),
      `${id} 暗色 theme-color 与 --page-bg 不一致`
    )
    assert.ok(
      THEME_BOOT_SCRIPT.includes(`'${id}':'${THEME_PALETTE_THEME_COLORS_DARK[id]}'`),
      `boot script 缺少 ${id} 暗色 theme-color`
    )
    assert.notEqual(
      THEME_PALETTE_THEME_COLORS_DARK[id].toLowerCase(),
      THEME_PALETTE_THEME_COLORS[id].toLowerCase(),
      `${id} 明暗 theme-color 相同，暗色地址栏会发亮`
    )
  }
  assert.ok(THEME_BOOT_SCRIPT.includes('theme-color'), 'boot script 未写 theme-color')
})

// G. SSR 与首屏一致：主题相关节点不能靠 JS 条件渲染（SSR 不知道用户存的暗色），否则首屏 hydration mismatch

test('G14: 品牌 logo 与主题按钮图标由 CSS 切明暗，不按 isDark 条件渲染', () => {
  const layout = readFileSync(resolve('app/layouts/default.vue'), 'utf8')
  const errorPage = readFileSync(resolve('app/error.vue'), 'utf8')
  for (const [name, source] of [['default.vue', layout], ['error.vue', errorPage]] as const) {
    assert.ok(source.includes('/images/brand/system-logo-mark-light.png'), `${name} 缺少浅色 logo`)
    assert.ok(source.includes('/images/brand/system-logo-mark.png'), `${name} 缺少暗色 logo`)
    assert.doesNotMatch(source, /isSiteDark/, `${name} 仍按 isDark 条件渲染 logo，首屏会 hydration mismatch`)
    assert.doesNotMatch(source, /:src="is/, `${name} 的 logo src 不应是条件绑定`)
  }
  assert.ok(vueSource.includes('i-lucide-sun'), '主题按钮缺少太阳图标')
  assert.ok(vueSource.includes('i-lucide-moon'), '主题按钮缺少月亮图标')
  assert.ok(
    // 图标外包自绘 span 再挂工具类：@nuxt/icon 的 .iconify 规则会盖掉 svg 自身的 hidden/dark:hidden
    vueSource.includes('flex dark:hidden') && vueSource.includes('hidden dark:flex'),
    '主题按钮图标未用 CSS 切明暗'
  )
  assert.doesNotMatch(vueSource, /:icon="/, '主题按钮仍条件绑定图标，首屏会 hydration mismatch')
  assert.doesNotMatch(vueSource, /isDark/, '主题按钮仍按 isDark 派生渲染，首屏会 hydration mismatch')
})

// H. 动效 token 与 @supports 降级（P-017 motion.md §4 / §5）

const MOTION_TIME_VALUES = {
  '--motion-quick': '120ms',
  '--motion-fast': '160ms',
  '--motion-base': '200ms',
  '--motion-normal': '220ms',
  '--motion-medium': '240ms',
  '--motion-slow': '320ms',
  '--motion-delay': '120ms',
  '--stagger-1': '40ms',
  '--stagger-2': '60ms'
} as const

function cssTokenValue(name: string): string | undefined {
  return css.match(new RegExp(name + ':\\s*([^;]+);'))?.[1].trim()
}

const SPRING_FULL = 'linear(0, 0.009, 0.035 2.1%, 0.141, 0.281 6.7%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, 0.991, 0.977 51%, 0.974 53.8%, 0.975 57.1%, 0.981 60.3%, 1 65%, 1.011 69.3%, 1.014 72.4%, 1.009 78.3%, 1.003 86.6%, 1)'

test('H15: 六档时长与交错/编排延迟 token 与 motion.md 完全一致', () => {
  for (const [name, value] of Object.entries(MOTION_TIME_VALUES)) {
    assert.equal(cssTokenValue(name), value, name + ' 与 motion.md 不一致')
  }
  assert.equal(cssTokenValue('--motion-rise'), '8px', '进场位移基准被改坏')
  assert.equal(cssTokenValue('--motion-press-scale'), '0.995', '按压缩放基准被改坏')
  assert.equal(
    cssTokenValue('--press-bg'),
    'var(--surface-sunken, color-mix(in oklab, var(--ink) 6%, var(--surface)))',
    'M3 按压底色主值不是 --surface-sunken'
  )
})

test('H16: 三条曲线 token 存在，弹簧是 linear() 且带 @supports 降级', () => {
  assert.equal(cssTokenValue('--ease-standard'), 'cubic-bezier(0.2, 0, 0, 1)')
  assert.equal(cssTokenValue('--ease-exit'), 'cubic-bezier(0.4, 0, 1, 1)')
  assert.equal(cssTokenValue('--ease-spring'), SPRING_FULL, '弹簧曲线被截断或改写')
  const fallbackBlock = css.match(/@supports not \(transition-timing-function: linear\(0, 1\)\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(fallbackBlock, 'linear() 不支持时缺少 --ease-spring 的贝塞尔降级')
  const fallbackDecls = [...fallbackBlock.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2]!.trim()])
  assert.deepEqual(fallbackDecls, [['--ease-spring', 'cubic-bezier(0.34, 1.56, 0.64, 1)']], '@supports 块只应覆盖 --ease-spring')
})

test('H17: reduced-motion 把位移与缩放归零，只留 120ms 透明度档', () => {
  const block = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(block, '缺少 prefers-reduced-motion: reduce 块')
  assert.match(block, /--motion-rise:\s*0px/)
  assert.match(block, /--motion-press-scale:\s*1;/)
  assert.equal(cssTokenValue('--motion-quick'), '120ms', 'reduced-motion 只留 120ms 透明度档的前提被改坏')
})

test('H18: useSupports 把四项能力探测映射成能力表', () => {
  const seen: string[] = []
  const support = detectMotionSupport({
    supports: (property, value) => {
      seen.push(property + ':' + value)
      return property === 'transition-timing-function' || property === 'animation-timeline'
    },
    startViewTransition: true
  })
  assert.deepEqual(support, {
    springEasing: true,
    startingStyle: false,
    scrollTimeline: true,
    viewTransition: true
  })
  assert.deepEqual(seen, [
    'transition-timing-function:linear(0, 1)',
    'transition-behavior:allow-discrete',
    'animation-timeline:view()'
  ])
})

// I. 三页与两个共用件的 token 消费（P-017 motion.md §3：组件里不写字面量）

const MOTION_TARGETS = [
  'app/pages/index.vue',
  'app/pages/procedures/index.vue',
  'app/pages/guides/index.vue',
  'app/components/mobile/AccordionGroup.vue',
  'app/components/mobile/GalleryTile.vue'
] as const

const MOTION_TOKEN_NAMES = new Set<string>([
  ...Object.keys(MOTION_TIME_VALUES),
  '--motion-rise',
  '--motion-press-scale',
  '--ease-standard',
  '--ease-exit',
  '--ease-spring'
])

const motionSources = new Map(
  MOTION_TARGETS.map(file => [file, readFileSync(resolve(file), 'utf8')] as const)
)

function motionDeclarations(source: string): string[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...withoutComments.matchAll(/\b(?:animation|transition)(?:-[a-z]+)?\s*:\s*([^;]+);/g)].map(match =>
    match[1]!.trim()
  )
}

test('I19: 三页与两个共用件只引用已定义的动效 token', () => {
  for (const file of MOTION_TARGETS) {
    const source = motionSources.get(file)!
    for (const match of source.matchAll(/var\((--(?:motion|stagger|ease)-[a-z0-9-]+)/g)) {
      assert.ok(MOTION_TOKEN_NAMES.has(match[1]!), file + ' 引用了未定义的动效 token ' + match[1])
    }
  }
})

test('I20: 首页的时长与曲线全部走 token，无裸毫秒与裸贝塞尔', () => {
  const declarations = motionDeclarations(motionSources.get('app/pages/index.vue')!)
  assert.ok(declarations.length >= 10, '首页动效声明数量异常，扫描口径可能失效')
  for (const declaration of declarations) {
    const withoutVars = declaration.replace(/var\([^)]*\)/g, '')
    assert.doesNotMatch(withoutVars, /\b\d+(?:\.\d+)?ms\b/, '首页仍有裸毫秒：' + declaration)
    assert.doesNotMatch(withoutVars, /cubic-bezier\(|linear\(/, '首页仍有裸曲线：' + declaration)
  }
})

test('I21: token fallback 与定义一致，变量失效时观感不漂移', () => {
  for (const file of MOTION_TARGETS) {
    const source = motionSources.get(file)!
    for (const match of source.matchAll(/var\((--(?:motion|stagger)-[a-z0-9-]+),\s*([^)]+)\)/g)) {
      const expected = cssTokenValue(match[1]!)
      assert.ok(expected, file + ' 的 ' + match[1] + ' 未在 main.css 定义')
      assert.equal(match[2]!.trim(), expected, file + ' 的 ' + match[1] + ' fallback 与 token 不一致')
    }
  }
})

test('I22: 五个目标文件都带 reduced-motion 覆盖，且不写死曲线', () => {
  for (const file of MOTION_TARGETS) {
    const source = motionSources.get(file)!
    assert.doesNotMatch(source, /cubic-bezier\(|linear\(/, file + ' 写死了曲线')
    const block = source.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    assert.ok(block, file + ' 缺少 prefers-reduced-motion: reduce 块')
    assert.match(block, /(?:animation|transition)(?:-[a-z]+)?\s*:/, file + ' 的 reduced-motion 块未覆盖动效声明')
  }
})
