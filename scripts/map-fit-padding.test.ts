import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveMapFitPadding } from '../map/core/provider'

test('地图取景按设备和地点栏留白，极矮容器仍保留绘制面积', () => {
  assert.deepEqual(resolveMapFitPadding(1280, 800, 396), { top: 168, right: 88, bottom: 72, left: 396 })
  assert.deepEqual(resolveMapFitPadding(820, 900, 56), { top: 168, right: 88, bottom: 72, left: 56 })
  assert.deepEqual(resolveMapFitPadding(375, 812, 396), { top: 72, right: 56, bottom: 72, left: 56 })
  assert.equal(resolveMapFitPadding(768, 800, NaN).left, 56)
  assert.deepEqual(resolveMapFitPadding(NaN, NaN, NaN), resolveMapFitPadding(375, 812, 56))
  for (const height of [1, 80, 144, 200, 240]) {
    const { top, bottom } = resolveMapFitPadding(1280, height, 396)
    assert.ok(top >= 0 && bottom >= 0 && top + bottom < height)
  }
})
