/**
 * T-043 R4：玻璃覆盖守门。
 *
 * 守住三件事：WebGL2 上下文只留在旧折射实现里；地图页只挂一块 WebGPU 玻璃画布；
 * DOM 玻璃（backdrop-filter）文件集合不越出既定白名单。
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { test } from 'node:test'
import * as ts from 'typescript'

const ROOT = resolve('.')
const CODE_EXT = /\.(ts|vue|js|mjs|css|scss|sass|less)$/

const GLASS_ALLOWLIST = [
  'app/components/IntroOverlay.vue',
  'app/components/PublicPageViewStats.vue',
  'app/components/PwaUpdatePrompt.vue',
  'app/components/ShellDock.vue',
  'app/components/admin/AdminCommandPalette.vue',
  'app/components/admin/AdminOrganizationVisualEditor.vue',
  'app/components/map/MapPinPopover.vue',
  'app/components/map/OfficialCampusPlan.vue',
  'app/components/mobile/GalleryTile.vue',
  'app/components/mobile/GlassShell.vue',
  'app/components/panorama/BaiduCampusViewer.vue',
  'app/components/student-rules/ZongceBonusCalculator.vue',
  'app/composables/useMapGlassRefraction.ts',
  'app/gpu/glass/css.ts',
  'app/layouts/admin.vue',
  'app/layouts/default.vue',
  'app/pages/admin/audit/index.vue',
  'app/pages/admin/knowledge/graph.vue',
  'app/pages/admin/login.vue',
  'app/pages/admin/visitors/index.vue',
  'app/pages/judge/index.vue',
  'app/pages/map/index.vue',
  'app/pages/nearby.vue',
  'app/pages/panorama.vue'
] as const

// 地图三面板的 backdrop 是引擎不可用时的 CSS 回落，只能服务 data-glass-target；
// 单独成表，避免它们混在通用 DOM 玻璃白名单里被顺手扩大。
const MAP_GLASS_FALLBACK_ALLOWLIST = [
  'app/components/MapBusRoutePanel.vue',
  'app/components/MapTransitPanel.vue',
  'app/components/map/DisplaySettingsPanel.vue'
] as const

const ALL_GLASS_ALLOWLIST = [...GLASS_ALLOWLIST, ...MAP_GLASS_FALLBACK_ALLOWLIST] as const

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.nuxt' || entry.name === '.output') continue
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (CODE_EXT.test(entry.name)) out.push(full)
  }
  return out
}

function rel(path: string): string {
  return relative(ROOT, path).split('\\').join('/')
}

function sourceRoots(): string[] {
  const files = new Set<string>()
  for (const dir of ['app', 'map']) {
    for (const file of walk(resolve(dir))) files.add(file)
  }
  return [...files]
}

function scriptSource(file: string, source: string): string {
  if (!file.endsWith('.vue')) return source
  return [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n')
}

function scanSources(sources: Map<string, string>) {
  const webgl2: { file: string, line: number }[] = []
  const unresolved: { file: string, line: number }[] = []
  for (const [file, source] of sources) {
    const text = scriptSource(file, source)
    if (!text.trim()) continue
    const sf = ts.createSourceFile(file.replace(/\.vue$/, '.ts'), text, ts.ScriptTarget.Latest, true)
    const consts = new Map<string, string>()
    // 文件级近似：不建作用域、不追踪别名链；解析不了就进 unresolved 显式判红。
    const collectConsts = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const value = literalValue(node.initializer)
        if (value) consts.set(node.name.text, value)
      }
      ts.forEachChild(node, collectConsts)
    }
    collectConsts(sf)
    const visit = (node: ts.Node) => {
      const callee = ts.isCallExpression(node) ? node.expression : null
      const methodArg = callee && ts.isElementAccessExpression(callee) ? callee.argumentExpression : null
      const method = callee
        ? (ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : methodArg
              ? literalValue(methodArg) ?? (ts.isIdentifier(methodArg) ? consts.get(methodArg.text) ?? null : null)
              : null)
        : null
      if (ts.isCallExpression(node) && method === 'getContext') {
        const arg = node.arguments[0]
        const literal = arg ? literalValue(arg) : null
        const value = literal ?? (arg && ts.isIdentifier(arg) ? consts.get(arg.text) ?? null : null)
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1
        if (value === 'webgl2') webgl2.push({ file, line })
        else if (value === null) unresolved.push({ file, line })
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return { webgl2, unresolved }
}

function literalValue(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text === 'experimental-webgl2' ? 'webgl2' : node.text
  }
  return null
}

function scanWebgl2Comparisons(sources: Map<string, string>) {
  const hits: { file: string, line: number }[] = []
  for (const [file, source] of sources) {
    const text = scriptSource(file, source)
    if (!text.trim()) continue
    const sf = ts.createSourceFile(file.replace(/\.vue$/, '.ts'), text, ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => {
      if (ts.isBinaryExpression(node)) {
        const operator = node.operatorToken.kind
        const isEquality = operator === ts.SyntaxKind.EqualsEqualsToken
          || operator === ts.SyntaxKind.EqualsEqualsEqualsToken
          || operator === ts.SyntaxKind.ExclamationEqualsToken
          || operator === ts.SyntaxKind.ExclamationEqualsEqualsToken
        const left = node.right
        const right = node.left
        const compares = isEquality
          && ((literalValue(left) === 'webgl2' && (ts.isIdentifier(right) || ts.isPropertyAccessExpression(right)))
            || (literalValue(right) === 'webgl2' && (ts.isIdentifier(left) || ts.isPropertyAccessExpression(left))))
        if (compares) hits.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1 })
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return hits
}

test('WebGL2 上下文只允许出现在旧折射实现里', () => {
  const sources = new Map<string, string>()
  for (const file of sourceRoots()) sources.set(rel(file), readFileSync(file, 'utf8'))
  const result = scanSources(sources)
  assert.deepEqual(result.unresolved, [], '存在无法解析的 getContext 参数，需先补规则')
  assert.equal(result.webgl2.length, 2, `WebGL2 上下文调用应为 2 处，实际 ${result.webgl2.map(hit => `${hit.file}:${hit.line}`).join(', ')}`)
  assert.deepEqual([...new Set(result.webgl2.map(hit => hit.file))], ['app/composables/useMapGlassRefraction.ts'])
})

test('WebGL2 字符串比较只允许出现在画布补丁插件、灰度选路与地图页意图判定里', () => {
  const sources = new Map<string, string>()
  for (const file of sourceRoots()) sources.set(rel(file), readFileSync(file, 'utf8'))
  const hits = scanWebgl2Comparisons(sources)
  const allowed = new Set(['app/gpu/glass/intent.ts', 'app/gpu/glass/rollout.ts', 'app/pages/map/index.vue', 'app/plugins/map-glass-canvas.client.ts'])
  assert.deepEqual([...new Set(hits.map(hit => hit.file))].filter(file => !allowed.has(file)), [])
})

test('WebGL2 扫描能解析字面量、模板、元素访问与同文件常量', () => {
  const result = scanSources(new Map([
    ['a.ts', 'const type = \'webgl2\'; canvas.getContext(type)'],
    ['b.ts', 'canvas.getContext(`experimental-webgl2`)'],
    ['c.ts', 'const type = \'webgl2\'; const alias = type; canvas.getContext(alias)'],
    ['d.ts', 'canvas.getContext(type)'],
    ['e.ts', 'canvas[\'getContext\'](\'webgl2\')'],
    ['f.ts', 'const m = \'getContext\'; canvas[m](\'webgl2\')']
  ]))
  assert.deepEqual(result.webgl2.map(hit => hit.file), ['a.ts', 'b.ts', 'e.ts', 'f.ts'])
  assert.deepEqual(result.unresolved.map(hit => hit.file), ['c.ts', 'd.ts'])
})

test('地图页只创建并挂载一块 WebGPU 玻璃画布', () => {
  const page = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  const start = page.indexOf('async function mountWebGpuGlass')
  assert.ok(start >= 0, '缺少 mountWebGpuGlass')
  const end = page.slice(start).search(/\r?\n\}\r?\n/)
  assert.ok(end > 0, 'mountWebGpuGlass 边界不完整')
  const body = page.slice(start, start + end)
  assert.equal((body.match(/document\.createElement\('canvas'\)/g) ?? []).length, 1)
  assert.equal((body.match(/layer\.append\(canvas\)/g) ?? []).length, 1)
  assert.ok(body.includes('canvas.dataset.glassCanvas = \'webgpu\''))
  assert.ok(body.includes('canvas.style.zIndex = \'1\''))
})

/**
 * 判定源码是否声明了真实开启的 DOM 玻璃（backdrop-filter / backdrop-blur）。
 * 显式禁用声明（backdrop-filter: none / -webkit-backdrop-filter: none / backdrop-blur-none）不计入开启玻璃。
 */
function hasDomGlassBackdrop(source: string): boolean {
  const stripped = source
    .replace(/(?:-webkit-)?backdrop-filter\s*:\s*none(?:\s*!important)?\s*;?/gi, '')
    .replace(/\bbackdrop-blur-none\b/g, '')
  return /backdrop-filter|backdrop-blur/.test(stripped)
}

test('DOM 玻璃文件集合不越出白名单', () => {
  // 纯函数自证：显式关闭毛玻璃不计入，真实开启必须拦截。
  assert.equal(hasDomGlassBackdrop('.a { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }'), false)
  assert.equal(hasDomGlassBackdrop('<div class="backdrop-blur-none" />'), false)
  assert.equal(hasDomGlassBackdrop('.a { backdrop-filter: blur(12px); }'), true)
  assert.equal(hasDomGlassBackdrop('<div class="backdrop-blur-md" />'), true)
  assert.equal(hasDomGlassBackdrop('.a { backdrop-filter: none !important; } .b { backdrop-filter: blur(8px); }'), true)

  const actual = new Set<string>()
  for (const file of sourceRoots()) {
    if (hasDomGlassBackdrop(readFileSync(file, 'utf8'))) actual.add(rel(file))
  }
  assert.equal(actual.size, 27, 'backdrop 文件数量变化，需要先更新覆盖清单')
  for (const file of actual) {
    assert.ok((ALL_GLASS_ALLOWLIST as readonly string[]).includes(file), `新增 DOM 玻璃文件未登记：${file}`)
  }
  for (const file of ALL_GLASS_ALLOWLIST) {
    assert.ok(actual.has(file), `白名单文件已不含 backdrop：${file}`)
  }
  // 地图面板只能待在专用回落表里，且必须真的是玻璃 target。
  for (const file of MAP_GLASS_FALLBACK_ALLOWLIST) {
    assert.ok(!(GLASS_ALLOWLIST as readonly string[]).includes(file), `地图面板不应混入通用 DOM 玻璃白名单：${file}`)
    assert.ok(readFileSync(resolve(file), 'utf8').includes('data-glass-target'), `地图面板缺少 data-glass-target：${file}`)
  }
})

test('FPS 浮层只在 dev 的 ?fps=1 下启用', () => {
  const page = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
  assert.ok(page.includes('params.get(\'fps\') === \'1\''))
  assert.ok(page.includes('data-glass-fps-overlay'))
  assert.ok(page.includes('{{ glassEngine }}'))
  assert.ok(page.includes('import.meta.dev'))
})
