/**
 * T-042 块 6 液态玻璃守门（P-017 glass.md §1.1/§3、P-017 §7.1）。
 *
 * 覆盖：十个 token 的浅/暗值、GlassShell 的降级链、CSS 兜底接口、
 * WebGPU 保留为可选实现的回归守卫、ShellDock 的三态不透明契约。
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const read = (path: string): string => readFileSync(resolve(path), 'utf8')
const css = read('app/assets/css/main.css')
const shell = read('app/components/mobile/GlassShell.vue')
const dock = read('app/components/ShellDock.vue')
const cssImpl = read('app/gpu/glass/css.ts')
const surface = read('app/gpu/glass/surface.ts')
const device = read('app/gpu/device.ts')

const TOKENS: Array<[string, string, string]> = [
  ['--glass-fill-top', '74%', '34%'],
  ['--glass-fill-bottom', '54%', '22%'],
  ['--glass-card-fill-top', '62%', '30%'],
  ['--glass-card-fill-bottom', '38%', '18%'],
  ['--glass-rim', '78%', '26%'],
  ['--glass-grain', '3%', '4%'],
  ['--glass-blur', '18px', '22px'],
  ['--glass-refract-strength', '0.14', '0.18'],
  ['--glass-refract-width', '0.18', '0.18']
]

function tokenValue(source: string, name: string, occurrence = 0): string | null {
  const matches = [...source.matchAll(new RegExp(`${name}:\\s*([^;]+);`, 'g'))]
  return matches[occurrence]?.[1]?.trim() ?? null
}

test('十个玻璃 token 与 glass.md §1.1 逐字一致，浅/暗各一份', () => {
  for (const [name, light, dark] of TOKENS) {
    assert.equal(tokenValue(css, name, 0), light, `${name} 浅色值不对`)
    assert.equal(tokenValue(css, name, 1), dark, `${name} 暗色值不对`)
    assert.equal(css.match(new RegExp(`${name}:`, 'g'))?.length, 2, `${name} 只该有浅/暗两份`)
  }
  assert.equal(tokenValue(css, '--glass-border', 0), 'color-mix(in oklab, var(--ink) 13%, transparent)')
  assert.equal(tokenValue(css, '--glass-border', 1), 'color-mix(in oklab, var(--ink) 22%, transparent)')
})

test('GlassShell 只读 token 不写死数值，并按 CSS/flat 上报 data-glass-level', () => {
  assert.match(shell, /defineProps<\{/)
  assert.match(shell, /data-glass-level="level"/)
  assert.match(shell, /const level = ref<'css' \| 'flat'>\('flat'\)/)
  assert.match(shell, /readPercent\(style, fillTop, fallback\.fillTop\)/)
  assert.match(shell, /readPercent\(style, fillBottom, fallback\.fillBottom\)/)
  assert.match(shell, /readPercent\(style, '--glass-blur', fallback\.blur\)/)
  assert.match(shell, /new CssGlassSurface\(\)/)
  assert.doesNotMatch(shell, /WebGpuGlassSurface/)
  assert.doesNotMatch(shell, /blur\(18px\)/)
  assert.match(shell, /aria-hidden="true"/)
  assert.match(shell, /const refractScale = medium \? 0 : 1/)
  assert.match(shell, /refractStrength: readPercent\(style, '--glass-refract-strength', fallback\.refractStrength\) \* refractScale/)
  assert.match(shell, /grain: readPercent\(style, '--glass-grain', fallback\.grain\) \* \(medium \? 0 : 1\)/)
})

test('WebGPU 引擎保留为可选实现，Shell 仍只走 CSS/flat 兜底', () => {
  assert.doesNotMatch(shell, /data-glass-level='webgpu'/)
  assert.doesNotMatch(shell, /gpu\.ready/)
  assert.equal(existsSync(resolve('app/gpu/glass/webgpu.ts')), true, 'webgpu.ts 应保留为可选实现')
  assert.match(shell, /CSS\.supports\('backdrop-filter', 'blur\(1px\)'\)/)
  assert.match(shell, /level\.value = 'flat'/)
})

test('CSS 兜底实现同一接口：backdrop-filter + -webkit-backdrop-filter + 强玻璃参数常量', async () => {
  assert.match(cssImpl, /export class CssGlassSurface implements GlassSurface/)
  assert.match(cssImpl, /const dark = this\.params\.fillTop <= 50/)
  assert.match(cssImpl, /const saturation = dark \? 150 : 180/)
  assert.match(cssImpl, /const brightness = dark \? 0\.92 : 1\.06/)
  assert.match(cssImpl, /const filter = `blur\(\$\{this\.params\.blur\}px\) saturate\(\$\{saturation\}%\) brightness\(\$\{brightness\}\)`/)
  assert.match(cssImpl, /this\.host\.style\.backdropFilter = filter/)
  assert.match(cssImpl, /this\.host\.style\.setProperty\('-webkit-backdrop-filter', filter\)/)
  assert.match(cssImpl, /this\.host\.style\.removeProperty\('-webkit-backdrop-filter'\)/)
  assert.match(cssImpl, /fillTop: 74/)
  assert.match(cssImpl, /fillBottom: 54/)
  assert.doesNotMatch(cssImpl, /GLASS_DOCK_PARAMS_DARK/)
  assert.match(cssImpl, /setFrozen\(_paused: boolean\): void/)

  // 运行期回归：mount / setParams 必须同步写入标准与 WebKit 前缀，destroy 时一并清理。
  const { CssGlassSurface } = await import('../app/gpu/glass/css')
  const props = new Map<string, string>()
  const hostStyle = {
    backdropFilter: '',
    setProperty(name: string, value: string) {
      props.set(name, value)
    },
    removeProperty(name: string) {
      props.delete(name)
      if (name === 'backdrop-filter') this.backdropFilter = ''
      return ''
    }
  }
  const fakeCanvas = { parentElement: { style: hostStyle } } as unknown as HTMLCanvasElement
  const surfaceImpl = new CssGlassSurface()
  surfaceImpl.mount(fakeCanvas)
  assert.equal(hostStyle.backdropFilter, 'blur(18px) saturate(180%) brightness(1.06)')
  assert.equal(props.get('-webkit-backdrop-filter'), 'blur(18px) saturate(180%) brightness(1.06)')
  surfaceImpl.setParams({ fillTop: 38, blur: 22 })
  assert.equal(hostStyle.backdropFilter, 'blur(22px) saturate(150%) brightness(0.92)')
  assert.equal(props.get('-webkit-backdrop-filter'), 'blur(22px) saturate(150%) brightness(0.92)')
  surfaceImpl.destroy()
  assert.equal(hostStyle.backdropFilter, '')
  assert.equal(props.has('-webkit-backdrop-filter'), false)
})

test('device 只有一块共享实例，lost 后重置缓存', () => {
  assert.match(device, /let sharedDevice: Promise<GPUDevice \| null> \| null = null/)
  assert.match(device, /void device\.lost\.then\(\(\) => \{\s*sharedDevice = null/)
  assert.match(device, /export function getSharedDevice\(\): Promise<GPUDevice \| null>/)
})

test('ShellDock 悬浮态才挂玻璃；sheet 两态与 detached 保持原不透明底色', () => {
  assert.match(dock, /const dockGlassOn = computed\(\(\) => !isMapDock\.value\)/)
  assert.match(dock, /<GlassShell\s+v-if="dockGlassOn"\s+class="dock-glass-layer"\s*\/>/)
  for (const state of ['half', 'expanded']) {
    const at = dock.indexOf(`.shell-dock-root.shell-dock--sheet-${state} {`)
    assert.ok(at > 0, `${state} 态规则缺失`)
    const block = dock.slice(at, at + 700)
    assert.match(block, /background: transparent;/, `${state} 态应继续衬在面板玻璃上`)
  }
  const detachedAt = dock.indexOf('.shell-dock-root.shell-dock--sheet-detached {')
  assert.ok(detachedAt > 0, 'detached 态规则缺失')
  const detached = dock.slice(detachedAt, detachedAt + 420)
  assert.match(detached, /background: var\(--surface\);/)
  assert.doesNotMatch(detached, /background: transparent/)
  assert.match(dock, /\.dock-glass \{\s*background: transparent;/)
  assert.match(dock, /\.shell-dock-root\.dock-glass \{[\s\S]{0,120}?contain: none;/, '非地图悬浮玻璃态必须解除 contain: layout 的 Backdrop Root 阻断')
})

test('GlassShell 实例材质落在 glass.md §1.1 区间：填充 74→54 / 34→22、rim、边框、兜底模糊', () => {
  const lightTop = Number.parseFloat(tokenValue(css, '--glass-fill-top', 0) ?? '')
  const lightBottom = Number.parseFloat(tokenValue(css, '--glass-fill-bottom', 0) ?? '')
  const darkTop = Number.parseFloat(tokenValue(css, '--glass-fill-top', 1) ?? '')
  const darkBottom = Number.parseFloat(tokenValue(css, '--glass-fill-bottom', 1) ?? '')
  assert.ok(lightTop >= 34 && lightTop <= 74, '浅色填充起点越界')
  assert.ok(lightBottom >= 22 && lightBottom <= 54, '浅色填充终点越界')
  assert.ok(darkTop >= 34 && darkTop <= 74, '暗色填充起点越界')
  assert.ok(darkBottom >= 22 && darkBottom <= 54, '暗色填充终点越界')
  assert.ok(lightTop > lightBottom && darkTop > darkBottom, '填充必须上深下浅')
  assert.equal(tokenValue(css, '--glass-rim', 0), '78%')
  assert.equal(tokenValue(css, '--glass-rim', 1), '26%')
  assert.match(cssImpl, /rim: 78/)
  assert.match(cssImpl, /blur: 18/)
  assert.match(shell, /readPercent\(style, '--glass-rim', fallback\.rim\)/)
})

test('冻结接口签名保持块 1 的六方法，不改 GlassSurface', () => {
  for (const method of ['mount', 'setParams', 'setFrozen', 'resize', 'destroy']) {
    assert.match(surface, new RegExp(`${method}: \\(`), `${method} 签名被改`)
  }
  assert.match(surface, /setFrozen: \(paused: boolean\) => void/)
})

test('GlassShell 同步监听 data-palette，并具备斜向菲涅耳高光、双内阴影与降透明兜底', () => {
  assert.match(shell, /attributeFilter:\s*\['class', 'data-palette'\]/)
  assert.match(shell, /class="glass-shell__sheen"/)
  assert.match(shell, /\.glass-shell__sheen \{[\s\S]*?linear-gradient\(\s*135deg,/)
  assert.match(shell, /\.glass-shell__rim \{[\s\S]*?inset 0 1px 0[\s\S]*?inset 0 -1px 0[\s\S]*?inset 0 0 0 1px var\(--glass-border\)/)
  assert.match(shell, /@media \(prefers-reduced-transparency: reduce\) \{[\s\S]*?background: var\(--surface\);[\s\S]*?\.glass-shell\[data-tone='medium'\] \.glass-shell__sheen[\s\S]*?opacity: 0;/)
  assert.match(shell, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?transition: none;/)
})
