import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SCENARIOS, lineElements, selectScenarios } from './probe-overlay-parity.mjs'

test('line 采样缺失＝缺证：visible 必须为 false 且打 sampleMissing', () => {
  const probe = { lineExpected: [{ id: 'l1', x: 10, y: 20, size: 2 }, { id: 'l2', x: 30, y: 40, size: 2 }] }
  const rect = { left: 0, top: 0, width: 390, height: 844 }
  const [first, second] = lineElements(probe, rect, [null, { x: 30, y: 40, visible: true }])
  assert.equal(first.visible, false)
  assert.equal(first.sampleMissing, true)
  assert.equal(second.visible, true)
  assert.equal('sampleMissing' in second, false)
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
