import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { GlassCard, GlassTabBar } from '@thegw/liquidglass-vue'

const read = (file: string) => readFileSync(file, 'utf8')
const fromLibrary = createRequire(import.meta.resolve('@thegw/liquidglass-vue'))
const { h, createSSRApp } = fromLibrary('vue')
const { renderToString } = fromLibrary('vue/server-renderer')

test('液态玻璃可服务端渲染，底栏只标记当前位置，保留键盘按钮和搜索入口', async () => {
  const items = ['首页', '地图', '办事', '生活'].map(label => ({ label, value: label }))
  const html = await renderToString(createSSRApp({
    render: () => h(GlassCard, null, () => h(GlassTabBar, { items, modelValue: '地图', searchLabel: '搜索地图' }))
  }))
  assert.equal(html.match(/data-glass-option/g)?.length, 4)
  assert.equal(html.match(/aria-current="page"/g)?.length, 1)
  assert.match(html, /aria-label="地图" aria-current="page"/)
  assert.match(html, /aria-label="搜索地图"/)
})

test('仅高德和 MapLibre 地图的 WebGL 画布保留缓冲', () => {
  const plugin = read('app/plugins/map-glass-canvas.client.ts')
  assert.match(plugin, /this\.closest\('\.amap-container, \.maplibregl-canvas'\)/)
  assert.doesNotMatch(plugin, /document\.querySelector/)
})

test('地图统计位于显示设置，版权条在移动导航上方', () => {
  const map = read('app/pages/map/index.vue')
  assert.doesNotMatch(read('app/components/PublicPageViewStats.vue'), /absolute|--mobile-nav-height/)
  assert.match(read('app/components/map/DisplaySettingsPanel.vue'), /<PublicPageViewStats variant="inline"/)
  assert.match(map, /\.amap-logo,[^{}]+\.amap-copyright,[^{}]+\.maplibregl-ctrl-bottom-right\s*\{\s*bottom: var\(--map-credit-bottom\)/)
})
