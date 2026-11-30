import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import type { GlassSurface } from '../app/gpu/glass/surface'
import { GLASS_LEVELS } from '../app/gpu/glass/surface'

const readMobile = (name: string) => readFileSync(resolve('app/components/mobile', name), 'utf8')
const searchBar = readMobile('MobileSearchBar.vue')
const sectionHead = readMobile('SectionHead.vue')
const rowTile = readMobile('RowTile.vue')
const surface = readFileSync(resolve('app/gpu/glass/surface.ts'), 'utf8')
const primitives = readFileSync(resolve('app/pages/dev/primitives.vue'), 'utf8')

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
  assert.match(searchBar, /border-radius: 12px/)
  assert.match(searchBar, /border-radius: 14px/)
  assert.match(searchBar, /border-radius: 99px/)
  assert.match(searchBar, /class="mobile-search__body"/)
  for (const variant of ['procedures', 'guides'] as const) {
    const shell = cssRule(searchBar, `.mobile-search[data-variant='${variant}'] {`)
    assert.match(shell, /background: transparent/, `${variant} 外壳必须透明，玻璃由块 6 的 GlassShell 提供`)
    assert.match(shell, /border: 0/, `${variant} 外壳不能自带描边`)
    const body = cssRule(searchBar, `.mobile-search[data-variant='${variant}'] .mobile-search__body {`)
    assert.match(body, /background: var\(--surface\)/, `${variant} 的不透明底必须落在内层本体`)
    assert.match(body, /1px solid color-mix\(in oklab, var\(--ink\) 14%, transparent\)/, `${variant} 本体描边丢失`)
    assert.match(body, /var\(--mobile-search-body-inset, 0\)/, `${variant} 本体未给玻璃厚度留出 inset`)
  }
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

test('P4: GlassSurface 接口冻结，块 1 不放任何实现', () => {
  for (const method of ['mount', 'setSource', 'setParams', 'setFrozen', 'resize', 'destroy']) {
    assert.match(surface, new RegExp(method + ': \\('), `接口缺少 ${method}`)
  }
  assert.match(surface, /setFrozen: \(paused: boolean\) => void/)
  assert.match(surface, /resize: \(width: number, height: number, dpr: number\) => void/)
  assert.doesNotMatch(surface, /implements GlassSurface/)
  assert.doesNotMatch(surface, /navigator\.gpu/)
  assert.deepEqual([...GLASS_LEVELS], ['webgpu', 'css', 'flat'])
})

test('P5: setFrozen 在实现侧只做布尔开合，接口可直接实例化', () => {
  const calls: boolean[] = []
  const fixture: GlassSurface = {
    mount: () => {},
    setSource: () => {},
    setParams: () => {},
    setFrozen: (paused: boolean) => { calls.push(paused) },
    resize: () => {},
    destroy: () => {}
  }
  fixture.setFrozen(true)
  fixture.setFrozen(false)
  assert.deepEqual(calls, [true, false])
})

test('P6: dev/primitives 首行拦生产，且不进默认布局', () => {
  assert.match(primitives, /if \(!import\.meta\.dev\) \{\s*throw createError\(\{ statusCode: 404, statusMessage: 'Not Found' \}\)/)
  assert.match(primitives, /definePageMeta\(\{ layout: false \}\)/)
  assert.ok(
    primitives.indexOf('import.meta.dev') < primitives.indexOf('definePageMeta'),
    '生产拦截必须写在 definePageMeta 之前'
  )
})
