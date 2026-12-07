import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const layoutSource = readFileSync(resolve('app/layouts/default.vue'), 'utf8')
const panelSource = readFileSync(resolve('app/components/map/DisplaySettingsPanel.vue'), 'utf8')

test('map display settings are isolated behind a typed presentation component', () => {
  assert.match(pageSource, /<MapDisplaySettingsPanel\b/)
  assert.match(pageSource, /:base-style="mapBaseStyle"/)
  assert.match(pageSource, /:display-options="mapDisplayOptions"/)
  assert.match(pageSource, /@set-base-style="setMapBaseStyle"/)
  assert.match(pageSource, /@toggle-option="toggleDisplayOption"/)
  assert.match(pageSource, /@set-label-size="setLabelSize"/)
  assert.doesNotMatch(pageSource, /const mapBaseStyleOptions/)
  assert.doesNotMatch(pageSource, /行政分块等待学校或高德提供可信边界数据后开放/)

  assert.match(panelSource, /defineProps<\{/)
  assert.match(panelSource, /defineEmits<\{/)
  assert.match(panelSource, /type DisplayToggleKey = Exclude<keyof MapDisplayOptions, 'labelSize'>/)
  assert.match(panelSource, /emit\('setBaseStyle', style\.value\)/)
  assert.match(panelSource, /emit\('toggleOption', item\.key\)/)
  assert.match(panelSource, /emit\('setLabelSize', size\.value\)/)
  assert.doesNotMatch(panelSource, /createRuntimeMapProvider|useRoute|useRouter/)
  assert.match(panelSource, /区域范围/)
  assert.match(panelSource, /合并附近标记/)
  assert.match(panelSource, /title="校园分区暂时没有可确认的范围"/)
  assert.doesNotMatch(panelSource, /绘图层|自动聚合|行政分块/)
  assert.match(pageSource, /地图显示设置/)
  assert.doesNotMatch(pageSource, /地图图层与显示设置/)
})

test('map display settings syncs shared open state between header trigger and map page', () => {
  assert.match(panelSource, /id="map-display-settings-panel"/)
  assert.match(panelSource, /top-\[calc\(env\(safe-area-inset-top\)\+58px\)\]/)
  assert.match(layoutSource, /useState<boolean>\('map:display-settings-open', \(\) => false\)/)
  assert.match(layoutSource, /aria-controls="map-display-settings-panel"/)
  assert.match(layoutSource, /:aria-expanded="mapDisplaySettingsOpen"/)
  assert.match(pageSource, /useState<boolean>\('map:display-settings-open', \(\) => false\)/)
  assert.match(pageSource, /watch\(sharedDisplaySettingsOpen,/)
  assert.match(pageSource, /watch\(displaySettingsOpen,/)
  assert.match(pageSource, /onBeforeRouteLeave\(\(\) => \{\r?\n\s+displaySettingsOpen\.value = false\r?\n\s+sharedDisplaySettingsOpen\.value = false/)
})

test('map display settings keeps high-contrast tokens across light and dark palettes', () => {
  assert.doesNotMatch(panelSource, /dark:text-green-200/, 'paper 暗色下 green-200 映射到深灰导致文字隐身')
  assert.doesNotMatch(panelSource, /bg-green-600 text-white/, '浅色下 bg-green-600 + text-white 对比度不足 4.5:1')
  assert.match(panelSource, /bg-\[var\(--ink\)\] text-\[var\(--surface\)\]/)
  assert.match(panelSource, /map-display-option--active border-\[color-mix\(in_srgb,var\(--ink\)_38%,transparent\)\] text-\[var\(--ink\)\]/)
})
