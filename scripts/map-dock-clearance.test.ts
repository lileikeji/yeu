import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const pageSource = readFileSync(resolve('app/pages/map/index.vue'), 'utf8')
const sheet = readFileSync(resolve('app/components/map/Sheet.vue'), 'utf8')

test('两个列表独立滚动，安全区只由抽屉框架保留一次', () => {
  for (const name of ['map-sheet-results', 'map-place-list']) {
    assert.ok(pageSource.includes(name + ' min-h-0 flex-1 overflow-y-auto overscroll-y-contain'))
  }
  assert.equal(sheet.match(/padding-bottom: env\(safe-area-inset-bottom/g)?.length, 1)
  assert.ok(!sheet.includes('--mobile-nav-height'))
})
