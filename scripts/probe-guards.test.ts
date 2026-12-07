/**
 * 探针守门：把几类「坏样本也能通过」的判定固定下来。
 *
 * ① 测窗内引擎回落（webgpu→webgl2）的样本必须作废；
 * ② 拖拽没真的把地图扫动时，run 与 old 基线都必须判失败；
 * ③ 主对比只有下限没有上限时 mean=20 / diffPercent=30 也会通过；
 * ④ line 采样缺失不能默认可见；
 * ⑤ 未知/空的 OVERLAY_SCENARIOS 必须报错，不能静默跑空集。
 *
 * 三个探针都带 entry guard，可以直接 import 而不触发浏览器流程。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectFpsProblems } from './probe-fps.mjs'
import { checkParity, comparisonProblems } from './probe-glass-parity.mjs'
import { SCENARIOS, lineElements, selectScenarios } from './probe-overlay-parity.mjs'

const SCENARIO_NAMES = ['half-static', 'half-drag', 'expanded-static', 'expanded-drag']

const scenario = (overrides: Record<string, unknown> = {}) => ({
  frames: 120,
  fps: 60,
  frameCost: { avgGapMs: 12, maxGapMs: 40, p95GapMs: 20 },
  engine: { start: 'webgpu', end: 'webgpu', changes: [] },
  ...overrides
})

const scenariosOf = (patch: Record<string, Record<string, unknown>> = {}) =>
  Object.fromEntries(SCENARIO_NAMES.map(name => [name, scenario(patch[name])]))

const movement = (moved: boolean, pixelShift: number) => ({
  moved,
  displacement: { pixelShift, cameraMoved: true, threshold: 0.02 }
})

const buildRun = (overrides: Record<string, unknown> = {}) => ({
  info: { engine: 'webgpu', adapter: { software: false, fallback: false } },
  errors: [],
  scenarios: scenariosOf(),
  dragModes: { half: 'pointer', expanded: 'pointer' },
  dragMovement: { half: movement(true, 0.08), expanded: movement(true, 0.08) },
  ...overrides
})

const baselineScenarios = () => Object.fromEntries(SCENARIO_NAMES.map(name => [name, { fps: 60 }]))

const buildBaseline = (overrides: Record<string, unknown> = {}) => ({
  info: { engine: 'webgl2' },
  errors: [],
  dragModes: { half: 'pointer', expanded: 'pointer' },
  dragMovement: { half: movement(true, 0.08), expanded: movement(true, 0.08) },
  scenarios: baselineScenarios(),
  ...overrides
})

const buildSaturation = (overrides: Record<string, unknown> = {}) => ({
  info: { engine: 'webgpu' },
  aborted: false,
  dragModes: { expanded: 'pointer' },
  dragMovement: { expanded: movement(true, 0.08) },
  scenarios: { 'expanded-static': scenario(), 'expanded-drag': scenario() },
  ...overrides
})

test('探针 fixture 基线：三个档位齐备时不应报任何问题', () => {
  assert.deepEqual(collectFpsProblems(buildRun(), buildBaseline(), buildSaturation()), [])
})

test('测窗内引擎回落（webgpu→webgl2）必须作废该样本', () => {
  const run = buildRun({
    scenarios: scenariosOf({
      'half-drag': {
        engine: { start: 'webgpu', end: 'webgl2', changes: [{ from: 'webgpu', to: 'webgl2', at: 900 }] }
      }
    })
  })
  const problems = collectFpsProblems(run, buildBaseline(), buildSaturation())
  assert.equal(problems.length, 1)
  assert.match(problems[0], /场景 half-drag 测窗内引擎变化 webgpu→webgl2，样本作废/)
  assert.equal((run.scenarios['half-drag'] as { invalid?: string }).invalid, 'engine-changed')
})

test('测窗内只换值不换终点（changes 有记录、start===end）也必须作废', () => {
  const run = buildRun({
    scenarios: scenariosOf({
      'expanded-static': {
        engine: { start: 'webgpu', end: 'webgpu', changes: [{ from: 'webgpu', to: 'webgl2', at: 120 }] }
      }
    })
  })
  const problems = collectFpsProblems(run, buildBaseline(), buildSaturation())
  assert.equal(problems.length, 1)
  assert.match(problems[0], /expanded-static 测窗内引擎变化 webgpu→webgl2/)
})

test('测窗内引擎稳定但不对（整段跑在 webgl2）也必须作废', () => {
  const run = buildRun({
    scenarios: scenariosOf({
      'half-static': { engine: { start: 'webgl2', end: 'webgl2', changes: [] } }
    })
  })
  const problems = collectFpsProblems(run, buildBaseline(), buildSaturation())
  assert.equal(problems.length, 1)
  assert.match(problems[0], /场景 half-static 测窗内引擎变化 webgl2 → webgl2，样本作废/)
  assert.equal((run.scenarios['half-static'] as { invalid?: string }).invalid, 'engine-changed')
})

test('old 基线窗要求整段 webgl2：稳定窗通过，回落窗作废', () => {
  const stable = buildBaseline({
    scenarios: { ...baselineScenarios(), 'half-static': { fps: 60, engine: { start: 'webgl2', end: 'webgl2', changes: [] } } }
  })
  assert.deepEqual(collectFpsProblems(buildRun(), stable, buildSaturation()), [])
  const dropped = buildBaseline({
    scenarios: { ...baselineScenarios(), 'expanded-drag': { fps: 60, engine: { start: 'webgpu', end: 'webgl2', changes: [{ from: 'webgpu', to: 'webgl2' }] } } }
  })
  const problems = collectFpsProblems(buildRun(), dropped, buildSaturation())
  assert.equal(problems.length, 1)
  assert.match(problems[0], /old 基线场景 expanded-drag 测窗内引擎变化 webgpu→webgl2/)
})

test('拖拽没真的移动地图：run 按像素位移阈值判失败', () => {
  const run = buildRun({ dragMovement: { half: movement(false, 0.001), expanded: movement(true, 0.08) } })
  const problems = collectFpsProblems(run, buildBaseline(), buildSaturation())
  assert.equal(problems.length, 1)
  assert.match(problems[0], /half 拖拽位移不足（pixelShift=0\.001 cameraMoved=true，阈值 0\.02）/)
})

test('拖拽没真的移动地图：old 基线同样判失败（pointer 模式也算）', () => {
  const problems = collectFpsProblems(
    buildRun(),
    buildBaseline({ dragMovement: { half: movement(true, 0.08), expanded: movement(false, 0.002) } }),
    buildSaturation()
  )
  assert.equal(problems.length, 1)
  assert.match(problems[0], /old 基线 expanded 拖拽位移不足/)
})

test('old 基线拖拽没命中真实画布（synthetic）判失败', () => {
  const problems = collectFpsProblems(
    buildRun(),
    buildBaseline({ dragModes: { half: 'synthetic', expanded: 'pointer' } }),
    buildSaturation()
  )
  assert.equal(problems.length, 1)
  assert.match(problems[0], /old 基线 half 拖拽没有命中真实地图画布/)
})

test('主对比必须有上限：mean=20 / diffPercent=30 不能通过', () => {
  const problems = comparisonProblems({ mean: 20, diffPercent: 30 })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /old\/new 差异超预算/)
  assert.match(problems[0], /maxMean|3/)
})

test('主对比下限仍在：0/0 视为没有可测差异', () => {
  const problems = comparisonProblems({ mean: 0, diffPercent: 0 })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /没有可测差异/)
})

test('主对比在预算内通过，边界值（3 / 1.5）不误杀', () => {
  assert.deepEqual(comparisonProblems({ mean: 0.9, diffPercent: 0.4 }), [])
  assert.deepEqual(comparisonProblems({ mean: 3, diffPercent: 1.5 }), [])
  assert.equal(comparisonProblems({ mean: 3.01, diffPercent: 0.4 }).length, 1)
})

test('line 采样缺失＝缺证：visible 必须为 false 且打 sampleMissing', () => {
  const probe = { lineExpected: [{ id: 'l1', x: 10, y: 20, size: 2 }, { id: 'l2', x: 30, y: 40, size: 2 }] }
  const rect = { left: 0, top: 0, width: 390, height: 844 }
  const [first, second] = lineElements(probe, rect, [null, { x: 30, y: 40, visible: true }])
  assert.equal(first.visible, false)
  assert.equal(first.sampleMissing, true)
  assert.equal(second.visible, true)
  assert.equal('sampleMissing' in second, false)
})

test('fps 预算守卫：missingTargets 非空、半屏上传 >40% 或展开上传 >60% 均判失败', () => {
  const withMissing = buildRun({
    scenarios: scenariosOf({
      'half-static': { budget: { missingTargets: ['map-dock'], uploadPercent: 18 } }
    })
  })
  assert.match(collectFpsProblems(withMissing, buildBaseline(), buildSaturation()).join(' '), /未命中 DOM 的 glass target：map-dock/)

  const halfOver = buildRun({
    scenarios: scenariosOf({
      'half-static': { budget: { missingTargets: [], uploadPercent: 41.2 } }
    })
  })
  assert.match(collectFpsProblems(halfOver, buildBaseline(), buildSaturation()).join(' '), /半屏上传占比 41\.2% 超过 40% 上限/)

  const expandedOver = buildRun({
    scenarios: scenariosOf({
      'expanded-static': { budget: { missingTargets: [], uploadPercent: 60.5 } }
    })
  })
  assert.match(collectFpsProblems(expandedOver, buildBaseline(), buildSaturation()).join(' '), /展开上传占比 60\.5% 超过 60% 上限/)

  const withinBudget = buildRun({
    scenarios: scenariosOf({
      'half-static': { budget: { missingTargets: [], uploadPercent: 24.5 } },
      'expanded-static': { budget: { missingTargets: [], uploadPercent: 38.2 } }
    })
  })
  assert.deepEqual(collectFpsProblems(withinBudget, buildBaseline(), buildSaturation()), [])
})

test('未知 OVERLAY_SCENARIOS 标签必须报错，不能静默跑空集', () => {
  assert.throws(() => selectScenarios('pins200-near,nope'), /未知标签 nope/)
  assert.throws(() => selectScenarios(' , '), /为空/)
})

test('OVERLAY_SCENARIOS 正常过滤，缺省返回全部八场景', () => {
  assert.deepEqual(selectScenarios('pins200-near,line-far').map(item => item.label), ['pins200-near', 'line-far'])
  assert.equal(selectScenarios(null).length, SCENARIOS.length)
  assert.equal(SCENARIOS.length, 8)
})

test('checkParity 对旧 WebGL2 参考同步校验 target/quad 包含性与防双绘 backdropFilter', () => {
  const rect = { left: 10, top: 120, width: 320, height: 240 }
  const makePanel = (id: string, label: string, patch: Record<string, unknown> = {}) => ({
    id,
    label,
    oldEngine: 'webgl2',
    newEngine: 'webgpu',
    cssEngine: 'css',
    oldRect: rect,
    newRect: rect,
    cssRect: rect,
    oldBackdropFilter: 'none',
    newBackdropFilter: 'none',
    cssBackdropFilter: 'blur(12px)',
    cssGlassCanvasCount: 0,
    cssInBounds: true,
    oldTargets: id,
    oldQuads: id,
    newTargets: id,
    newQuads: id,
    dockRect: { left: 10, top: 60, width: 320, height: 44 },
    rect,
    comparison: { mean: 0.4, diffPercent: 0.2 },
    oldFrames: 12,
    newFrames: 12,
    cssFrames: 12,
    oldErrors: [],
    newErrors: [],
    cssErrors: [],
    ...patch
  })
  const buildParityRun = (panelPatch: Record<string, unknown> = {}) => ({
    oldInfo: { engine: 'webgl2', scale: '50 m', mapCanvas: { width: 780, height: 1688, clientWidth: 390, clientHeight: 844 } },
    newInfo: { engine: 'webgpu', scale: '50 m', adapter: { fallback: false, software: false }, glassRect: rect, mapCanvas: { width: 780, height: 1688, clientWidth: 390, clientHeight: 844 } },
    negativeInfo: { engine: 'css', scale: '50 m', glassRect: rect },
    oldElapsedMs: 1200,
    newElapsedMs: 1200,
    negativeElapsedMs: 1200,
    oldErrors: [],
    newErrors: [],
    negativeErrors: [],
    comparison: { mean: 0.5, diffPercent: 0.3 },
    negative: { mean: 1.5, diffPercent: 2.0 },
    canvasContribution: { mean: 1.5, diffPercent: 2.0 },
    panels: [
      makePanel('display-settings', '显示设置', panelPatch),
      makePanel('transit-panel', '校外公交'),
      makePanel('bus-panel', '叮叮车')
    ]
  })

  assert.deepEqual(checkParity(buildParityRun()), [])
  assert.match(checkParity(buildParityRun({ oldTargets: '' })).join(' '), /未进入旧引擎 target 列表/)
  assert.match(checkParity(buildParityRun({ oldQuads: '' })).join(' '), /未进入旧引擎实际 quad 列表/)
  assert.match(checkParity(buildParityRun({ oldBackdropFilter: 'blur(12px)' })).join(' '), /旧引擎档仍叠 backdrop-filter/)
})
