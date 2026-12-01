/**
 * T-042 块 3 手风琴守门。
 *
 * 对应 tasks/P-017-mobile-ui-refactor/spec.md §5.2 / §6 M5 与 T-042 spec §3。
 * 每条断言都做过可红自证：把 defaultOpenId 初值改成全展开、去掉 inert、把 220ms 改成 200ms、
 * 把 46px 改成 40px、删掉 prefers-reduced-motion 块、把页面的 default-open-id 绑定拆掉，
 * 对应用例立刻变红。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { test } from 'node:test'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')

const accordion = read(join('app', 'components', 'mobile', 'AccordionGroup.vue'))
const page = read(join('app', 'pages', 'procedures', 'index.vue'))

test('默认只展开一组：未传 modelValue 时初值只含 defaultOpenId', () => {
  assert.match(accordion, /const innerOpen = ref<string\[\]>\(props\.defaultOpenId \? \[props\.defaultOpenId\] : \[\]\)/)
  // 受控模式下不改内部状态，只抛事件
  assert.match(accordion, /if \(props\.modelValue === undefined\) innerOpen\.value = next/)
  // 一次只切换被点的那一组，不顺手关别的组
  assert.match(accordion, /openIds\.value\.filter\(key => key !== id\)/)
})

test('可访问性：trigger 带 aria-expanded/aria-controls，panel 收起时不可聚焦', () => {
  assert.match(accordion, /:aria-expanded="isOpen\(group\.id\)"/)
  assert.match(accordion, /:aria-controls="\x60acc-panel-\$\{group\.id\}\x60"/)
  assert.match(accordion, /role="region"/)
  assert.match(accordion, /:inert="!isOpen\(group\.id\)"/)
  // 收起态整块 0 行高，不能留可点区域
  assert.match(accordion, /grid-template-rows: 0fr;/)
})

test('M5 动效：grid-template-rows 220ms，内容 160ms 且展开后延迟 60ms', () => {
  assert.match(accordion, /transition: grid-template-rows var\(--motion-normal, 220ms\) var\(--ease-standard, ease\);/)
  assert.match(accordion, /transition: opacity var\(--motion-fast, 160ms\) linear;/)
  assert.match(accordion, /transition-delay: var\(--stagger-2, 60ms\);/) // 60ms 走 --stagger-2，不写字面量
  // 箭头只在展开时转 180°，收起回正
  assert.match(accordion, /\.acc__group\.is-open \.acc__chevron \{\s*transform: rotate\(180deg\);/)
})

test('几何：收起组 46px、展开组 52px、条目 56px，都高于 44px 触控线', () => {
  assert.match(accordion, /height: 46px;/)
  assert.match(accordion, /\.acc__group\.is-open \.acc__trigger \{\s*height: 52px;/)
  assert.match(accordion, /min-height: 56px;/)
})

test('降级：折叠与箭头关过渡，展开内容保留 120ms 淡入', () => {
  const reduced = accordion.split('@media (prefers-reduced-motion: reduce)')[1] ?? ''
  const listBlock = reduced.split('.acc__list {')[1]?.split('}')[0] ?? ''
  assert.match(listBlock, /transition: opacity var\(--motion-quick, 120ms\) linear;/)
  assert.match(listBlock, /transition-duration: var\(--motion-quick, 120ms\) !important;/)
  assert.match(listBlock, /transition-delay: 0s !important;/)
  assert.doesNotMatch(listBlock, /transition:\s*none/)
  const others = reduced.split('.acc__list {')[0] ?? ''
  assert.match(others, /\.acc__trigger,/)
  assert.match(others, /\.acc__chevron,/)
  assert.match(others, /\.acc__panel\s*\{/)
  assert.match(others, /transition: none;/)
})

test('办事页降级：标题/副题/搜索保留 120ms 淡入，并顶住全局 .01ms', () => {
  const reduced = page.split('@media (prefers-reduced-motion: reduce)')[1] ?? ''
  assert.match(reduced, /animation: mpro-fade var\(--motion-quick, 120ms\) linear both;/)
  assert.match(reduced, /animation-duration: var\(--motion-quick, 120ms\) !important;/)
  assert.doesNotMatch(reduced, /animation: none;/)
  assert.match(page, /@keyframes mpro-fade\s*\{/)
})

/** 取出某个选择器的规则块，避免全页正则互相串味。 */
const ruleOf = (source: string, selector: string): string => {
  const start = source.indexOf(`${selector} {`)
  assert.ok(start >= 0, `缺少规则 ${selector}`)
  const end = source.indexOf('}', start)
  return source.slice(start, end)
}

test('办事页消费：只展开第一组，筛选项变化时重建手风琴', () => {
  assert.match(page, /<MobileAccordionGroup/)
  assert.match(page, /:groups="groups"/)
  assert.match(page, /:default-open-id="defaultOpenId"/)
  assert.match(page, /:key="\x60\$\{query\}|\$\{audience\}\x60"/)
  assert.match(page, /const defaultOpenId = computed\(\(\) => groups\.value\[0\]\?\.id \?\? ''\)/)
  assert.doesNotMatch(page, /md:grid-cols-3/)
})

test('M6 收起：顶栏落在 44px 裁剪层里，只动 transform，收起 200ms / 展开 160ms', () => {
  // 裁剪层钉在安全区下方，收起时顶栏被裁掉而不是滑到状态栏上（可红：删掉 overflow 即被覆盖）
  const clip = ruleOf(page, '.mpro__barclip')
  assert.match(clip, /position: absolute;/)
  assert.match(clip, /top: env\(safe-area-inset-top, 0px\);/)
  assert.match(clip, /height: 44px;/)
  assert.match(clip, /overflow: hidden;/)

  const bar = ruleOf(page, '.mpro__bar')
  assert.match(bar, /position: relative;/)
  assert.match(bar, /transform: translateY\(0\);/)
  assert.match(bar, /transition: transform var\(--motion-fast, 160ms\)/)
  assert.doesNotMatch(bar, /height: var|transition:[^;]*height/)
  assert.doesNotMatch(bar, /position: absolute/)

  const collapsed = ruleOf(page, '.mpro__bar.is-collapsed')
  assert.match(collapsed, /transform: translateY\(-100%\);/)
  assert.match(collapsed, /transition-duration: var\(--motion-base, 200ms\);/)
  assert.doesNotMatch(collapsed, /height|opacity/)

  // 覆盖层由滚动区留白承托，收起时不回流
  assert.match(ruleOf(page, '.mpro__scroll'), /padding-top: 44px;/)
  // 收起态退出 tab 序与无障碍树
  assert.match(page, /:inert="scrolled"/)
  assert.match(page, /:class="\{ 'is-collapsed': scrolled \}"/)

  // 迟滞：下滚 24 收起、回顶 8 展开
  assert.match(page, /if \(top > 24\) \{\s*scrolled\.value = true/)
  assert.match(page, /else if \(top < 8\) \{\s*scrolled\.value = false/)
})

test('常找瓦片：第 4 格暖色底，文字用可读的 bus-accent', () => {
  assert.match(page, /v-for="\(entry, index\) in tiles"/)
  assert.match(page, /:class="\{ 'is-accent': index === 3 \}"/)
  const tile = ruleOf(page, '.mpro__tile.is-accent')
  assert.match(tile, /background: var\(--bus-accent-soft\);/)
  // 纯暖橙在 soft 底上只有 4.1–4.35:1，必须混 ink 拉到 ≥4.5
  assert.match(tile, /color: color-mix\(in srgb, var\(--bus-accent\) 72%, var\(--ink\)\);/)
  assert.doesNotMatch(tile, /--bus-accent-ink/)
})

test('收起组标题退成灰字，展开组保持正文色', () => {
  assert.match(accordion, /\.acc__group:not\(\.is-open\) \.acc__label \{\s*color: var\(--muted-ink\);/)
})

test('搜索外壳挂 GlassShell（强玻璃），本体仍由共用件提供', () => {
  assert.match(page, /import GlassShell from '~\/components\/mobile\/GlassShell\.vue'/)
  assert.match(page, /<GlassShell\s+class="mpro__search"\s+tone="strong"/)
  assert.match(page, /\.mpro__search \{[\s\S]*?border-radius: 14px;/)
})
