import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const readMobile = (name: string) => readFileSync(resolve('app/components/mobile', name), 'utf8')
const searchBar = readMobile('MobileSearchBar.vue')
const sectionHead = readMobile('SectionHead.vue')
const rowTile = readMobile('RowTile.vue')

/** 取出单个 CSS 规则块的声明体，避免 [\s\S]*? 跨块误匹配。 */
const cssRule = (source: string, selector: string) => {
  const start = source.indexOf(selector)
  assert.notEqual(start, -1, '缺少选择器 ' + selector)
  const open = source.indexOf('{', start)
  const close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

test('P1: MobileSearchBar props 契约与三种变体尺寸', () => {
  assert.match(searchBar, /modelValue\?: string/)
  assert.match(searchBar, /variant\?: 'home' \| 'procedures' \| 'guides'/)
  assert.match(searchBar, /placeholder\?: string/)
  assert.match(searchBar, /filterLabel\?: string/)
  assert.match(searchBar, /sticky\?: boolean/)
  assert.match(searchBar, /'update:modelValue': \[value: string\]/)
  assert.match(searchBar, /'submit': \[value: string\]/)
  assert.match(searchBar, /'filter': \[\]/)
  assert.match(searchBar, /:aria-label="placeholder"/)
  assert.match(searchBar, /height: 38px/)
  assert.match(searchBar, /height: 48px/)
  assert.match(searchBar, /height: 42px/)
  assert.match(searchBar, /border-radius: 999px;/)
  assert.match(searchBar, /border-radius: inherit;/)
  assert.match(searchBar, /border-radius: 99px/)
  assert.match(searchBar, /class="mobile-search__body"/)
  for (const variant of ['procedures', 'guides'] as const) {
    const shell = cssRule(searchBar, `.mobile-search[data-variant='${variant}'] {`)
    assert.match(shell, /background: transparent/, `${variant} 外壳必须透明，玻璃由 LiquidSurface 提供`)
    assert.match(shell, /border: 0/, `${variant} 外壳不能自带描边`)
    const body = cssRule(searchBar, `.mobile-search[data-variant='${variant}'] .mobile-search__body {`)
    assert.match(body, /background: color-mix\(in srgb, var\(--surface\) 48%, transparent\)/, `${variant} 本体应保持半透明以透出外层玻璃`)
    assert.match(body, /1px solid color-mix\(in oklab, var\(--ink\) 14%, transparent\)/, `${variant} 本体描边丢失`)
    assert.match(body, /var\(--mobile-search-body-inset, 0\)/, `${variant} 本体未给玻璃厚度留出 inset`)
  }
  assert.match(searchBar, /@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?background: var\(--surface\);/)
  assert.match(searchBar, /\.mobile-search__filter:active \{[\s\S]*?transform: scale\(0\.95\);/)
  assert.match(searchBar, /\.mobile-search__filter:focus-visible \{[\s\S]*?outline: 2px solid var\(--ink\);/)
  assert.doesNotMatch(searchBar, /\.mobile-search__input:focus-visible/, '聚焦环必须挂在外层整颗胶囊容器，不能给内层 input 单独套方框割裂左侧图标')
  assert.match(searchBar, /\.mobile-search__body:focus-within \{[\s\S]*?box-shadow:/, '外层胶囊本体须承载聚焦指示')
  assert.match(searchBar, /\.mobile-search\[data-variant='home'\]:focus-within \{[\s\S]*?box-shadow:/, 'home 变体整颗胶囊须承载聚焦指示')
  const home = cssRule(searchBar, `.mobile-search[data-variant='home'] {`)
  assert.match(home, /background: var\(--surface-sunken\)/, 'home 保持单层下沉底')
})

test('P2: SectionHead 只认 title，动作与全大写小节名可选', () => {
  assert.match(sectionHead, /title: string/)
  assert.match(sectionHead, /actionLabel\?: string/)
  assert.match(sectionHead, /caps\?: boolean/)
  assert.match(sectionHead, /defineEmits<\{\s*action: \[\]/)
  assert.match(sectionHead, /font-size: 17px/)
  assert.match(sectionHead, /caps: false/, '全大写是变体，默认必须是 17px 常态')
  assert.match(sectionHead, /letter-spacing: 1.4px/)
  assert.match(sectionHead, /text-transform: uppercase/)
})

test('P3: RowTile 52px 主行、1px --line 分隔，有 to 才渲染链接与箭头', () => {
  assert.match(rowTile, /title: string/)
  assert.match(rowTile, /meta\?: string/)
  assert.match(rowTile, /to\?: string/)
  assert.match(rowTile, /Number\.isFinite|Boolean\(to\)/)
  assert.match(rowTile, /NuxtLink/)
  assert.match(rowTile, /min-height: 52px/)
  assert.match(rowTile, /border-bottom: 1px solid var\(--line\)/)
  assert.match(rowTile, /background: var\(--press-bg\)/)
})
