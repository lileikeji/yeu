/**
 * T-042 块 4 图瓦片守门。
 *
 * 对应 tasks/P-017-mobile-ui-refactor/spec.md §5.3 / §6 M7 与 T-042 spec §3。
 * 可红自证：把 media 高度改成 88、圆角改 14、tag 从绝对定位改回流内、
 * 去掉校车宽卡的 grid-column、把吸顶搜索的 position: sticky 删掉，对应用例立刻变红。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { test } from 'node:test'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')

const tile = read(join('app', 'components', 'mobile', 'GalleryTile.vue'))
const page = read(join('app', 'pages', 'guides', 'index.vue'))

test('图瓦片几何：media 96、圆角 16、tag 左上 10、内边距 9/11/11', () => {
  assert.match(tile, /height: 96px;/)
  assert.match(tile, /border-radius: 16px;/)
  assert.match(tile, /position: absolute;\s*top: 10px;\s*left: 10px;/)
  assert.match(tile, /padding: 9px 11px 11px;/)
  assert.match(tile, /font-size: 14px;/)
  assert.match(tile, /font-size: 11px;/)
  // 标题行高收紧，瓦片整体 153px
  assert.match(tile, /line-height: 1\.3;/)
})

test('标题与摘要单行省略，摘要不撑高瓦片', () => {
  assert.match(tile, /text-overflow: ellipsis;\s*white-space: nowrap;/)
  assert.match(tile, /overflow: hidden;\s*color: var\(--muted-ink\);\s*font-size: 11px;/)
})

// 宽卡样式已就位；数据源（实时到站 / 校车指南）未接入，页面暂不渲染该变体。
test('校车宽卡样式：跨两列、左侧 3px 暖橙边、soft 底、时间 20px', () => {
  assert.match(tile, /\.gtile--bus \{\s*grid-column: 1 \/ -1;/)
  assert.match(tile, /border-left: 3px solid var\(--bus-accent\);/)
  assert.match(tile, /background: var\(--bus-accent-soft\);/)
  assert.match(tile, /font-size: 20px;/)
  // 宽卡不显示图位
  assert.match(tile, /\.gtile--bus \.gtile__media \{\s*display: none;/)
})

test('生活页：两列网格 gap 10、分组标签跨列、页面 padding 0 12', () => {
  assert.match(page, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);\s*gap: 10px;/)
  assert.match(page, /\.mgal__group-label \{[\s\S]*?grid-column: 1 \/ -1;/)
  assert.match(page, /\.mgal__page \{\s*padding: 0 12px;/)
  assert.match(page, /font-size: 24px;/)
})

test('吸顶搜索胶囊：sticky top 0 + page-bg 72% 渐隐收口', () => {
  assert.match(page, /position: sticky;\s*top: 0;/)
  assert.match(page, /background: linear-gradient\(var\(--page-bg\) 72%, transparent\);/)
  assert.match(page, /<MobileSearchBar[\s\S]*variant="guides"[\s\S]*sticky/)
})

test('M7 进场：每片 60ms 只给首屏前四片，key 与 delay 都用 slug', () => {
  assert.match(tile, /animation: gtile-in var\(--motion-slow, 320ms\)/)
  assert.match(tile, /@keyframes gtile-in \{\s*from \{\s*opacity: 0;\s*transform: scale\(1\.02\);/)
  assert.match(page, /delays\.set\(item\.slug, index < 4 \? `calc\(var\(--stagger-2, 60ms\) \* \$\{index\}\)` : '0ms'\)/)
  assert.match(page, /:key="item\.slug"/)
  assert.match(page, /:style="\{ animationDelay: tileDelay\.get\(item\.slug\) \}"/)
  assert.doesNotMatch(page, /tileDelay\.get\(item\.id\)/)
})

test('M1/M2：搜索与标题同组 0ms、副题 40ms、分组 80ms，都用 240ms rise', () => {
  assert.match(page, /\.mgal__title \{[\s\S]*?animation: mgal-rise var\(--motion-medium, 240ms\)/)
  assert.match(page, /\.mgal__sub \{[\s\S]*?animation-delay: var\(--stagger-1, 40ms\);/)
  const bar = page.match(/\.mgal__bar-sticky \{[\s\S]*?\}/)?.[0] ?? ''
  assert.match(bar, /animation: mgal-rise var\(--motion-medium, 240ms\) var\(--ease-standard, ease\) both;/)
  assert.doesNotMatch(bar, /\s40ms\sboth;/) // 注意 240ms 里也含 40ms，必须锚住延迟位
  assert.match(page, /animation: mgal-rise var\(--motion-medium, 240ms\) var\(--ease-standard, ease\) calc\(var\(--stagger-1, 40ms\) \* 2\) both;/) // 链路：80ms = --stagger-1 × 2
})

test('M3 按压 120ms：背景与缩放都带过渡', () => {
  assert.match(tile, /transition:\s*background-color var\(--motion-quick, 120ms\) linear,\s*transform var\(--motion-quick, 120ms\)/)
  assert.match(tile, /\.gtile:active \{\s*background: var\(--press-bg\);\s*transform: scale\(var\(--motion-press-scale, 0\.995\)\);/)
})

test('降级：瓦片与页面块只留 120ms 淡入，且用 !important 顶住全局 .01ms', () => {
  assert.match(tile, /@media \(prefers-reduced-motion: reduce\) \{\s*\.gtile \{\s*animation: gtile-fade var\(--motion-quick, 120ms\) linear both;\s*animation-duration: var\(--motion-quick, 120ms\) !important;/)
  const pageReduce = page.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/)?.[0] ?? ''
  assert.match(pageReduce, /animation: mgal-fade var\(--motion-quick, 120ms\) linear both;/)
  assert.match(pageReduce, /animation-duration: var\(--motion-quick, 120ms\) !important;/)
})

test('搜索胶囊外壳挂 GlassShell（强玻璃），本体留共用件', () => {
  assert.match(page, /import GlassShell from '~\/components\/mobile\/GlassShell\.vue'/)
  assert.match(page, /<GlassShell\s+class="mgal__glass"\s+tone="strong"/)
})

test('分组不再用分类名做 tag，避免与组标签重复', () => {
  assert.doesNotMatch(page, /tag: category\.label/)
  assert.doesNotMatch(page, /:tag="item\.tag"/)
})

test('不渲染空分组，空态文案按是否输入切换', () => {
  assert.match(page, /\.filter\(group => group\.count > 0\)/)
  assert.match(page, /query\.trim\(\) \? guideListMessages\.emptyMatchTitle : '还没有整理好的指南'/)
})

test('精选横卡与语义色板柔底替代机械斜纹，分组快跳芯片原生横滑', () => {
  assert.match(tile, /featured\?: boolean/)
  assert.match(tile, /accent\?: 'neutral' \| 'warm' \| 'blue' \| 'green'/)
  assert.match(tile, /\.gtile--featured \{\s*grid-column: 1 \/ -1;\s*flex-direction: row;/)
  assert.match(tile, /\.gtile--accent-green \.gtile__media/)
  assert.match(tile, /\.gtile--accent-blue \.gtile__media/)
  assert.match(tile, /\.gtile--accent-warm \.gtile__media/)
  assert.doesNotMatch(tile, /repeating-linear-gradient/)
  assert.match(page, /class="mgal__jump"/)
  assert.match(page, /\.mgal__jump \{[\s\S]*?overflow-x: auto;[\s\S]*?scroll-snap-type: x proximity;/)
  assert.match(page, /:featured="itemIndex === 0"/)
  assert.match(page, /:accent="group\.accent"/)
})
