import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  buildLineVertices,
  buildLinesVertices,
  buildPinVertices,
  findPinCenters,
  hitTestPins,
  matchPinCenters,
  LINE_VERTEX_STRIDE,
  PIN_VERTEX_STRIDE
} from '../app/gpu/overlay/geometry'
import { PIN_COLOR } from '../app/gpu/overlay/levels'

test('buildPinVertices：每钉 6 顶点，位置围绕中心 ±radius，颜色归一化', () => {
  const data = buildPinVertices([{ id: 'a', x: 100, y: 50 }, { id: 'b', x: 10, y: 20 }], 7, PIN_COLOR)
  assert.equal(data.length, 2 * 6 * PIN_VERTEX_STRIDE)
  const xs = [data[0]!, data[7]!, data[14]!, data[21]!, data[28]!, data[35]!]
  assert.deepEqual(xs.slice().sort((left, right) => left - right), [93, 93, 93, 107, 107, 107])
  const first = Array.from(data.slice(0, 7))
  assert.equal(first[2], -1)
  assert.equal(first[3], -1)
  assert.ok(Math.abs(first[4]! - 226 / 255) < 1e-6)
  assert.ok(Math.abs(first[5]! - 69 / 255) < 1e-6)
  assert.ok(Math.abs(first[6]! - 47 / 255) < 1e-6)
})

test('buildLineVertices：段 quad + 接头 12 边形，少于两点为空', () => {
  assert.equal(buildLineVertices([{ x: 0, y: 0 }], 2, '#ffffff').length, 0)
  const two = buildLineVertices([{ x: 0, y: 0 }, { x: 10, y: 0 }], 2, '#ffffff')
  assert.equal(two.length, 6 * LINE_VERTEX_STRIDE)
  const three = buildLineVertices([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2, '#ffffff')
  assert.equal(three.length, (2 * 6 + 1 * 36) * LINE_VERTEX_STRIDE)
})

test('hitTestPins：命中半径内最近的一枚，半径外返回 null', () => {
  const pins = [{ id: 'a', x: 10, y: 10 }, { id: 'b', x: 18, y: 10 }]
  assert.equal(hitTestPins?.(pins, 12, 10, 5), 'a')
  assert.equal(hitTestPins(pins, 17, 10, 5), 'b')
  assert.equal(hitTestPins(pins, 40, 40, 5), null)
})

test('findPinCenters：按颜色取连通域质心，丢弃小碎片', () => {
  const width = 60
  const height = 30
  const pixels = new Uint8Array(width * height * 4)
  const paint = (cx: number, cy: number, radius: number): void => {
    for (let y = cy - radius; y <= cy + radius; y += 1) {
      for (let x = cx - radius; x <= cx + radius; x += 1) {
        const index = (y * width + x) * 4
        pixels[index] = 226
        pixels[index + 1] = 69
        pixels[index + 2] = 47
        pixels[index + 3] = 255
      }
    }
  }
  paint(10, 10, 3)
  paint(40, 20, 4)
  paint(55, 3, 1)
  const centers = findPinCenters(pixels, width, height, PIN_COLOR, 10, 24)
  assert.equal(centers.length, 2)
  assert.ok(Math.abs(centers[0]!.x - 10) < 0.01)
  assert.ok(Math.abs(centers[0]!.y - 10) < 0.01)
  assert.equal(centers[0]!.area, 49)
  assert.ok(Math.abs(centers[1]!.x - 40) < 0.01)
  assert.equal(centers[1]!.area, 81)
})

test('matchPinCenters：最近邻配对，超出阈值记 null', () => {
  const expected = [{ id: 'a', x: 10, y: 10 }, { id: 'b', x: 50, y: 50 }]
  const matched = matchPinCenters(expected, [{ x: 11, y: 10, area: 30 }], 5)
  assert.deepEqual(matched[0], { id: 'a', x: 11, y: 10 })
  assert.equal(matched[1], null)
})

test('逐钉颜色覆盖底色，顶点颜色按钉取值', () => {
  const pins = [{ id: 'a', x: 10, y: 20 }, { id: 'b', x: 30, y: 40, color: '#1a6cf5' }]
  const vertices = buildPinVertices(pins, 7, '#e2452f')
  assert.equal(vertices.length, 2 * 6 * 7)
  assert.deepEqual(Array.from(vertices.slice(4, 7)).map(value => Math.round(value * 255)), [226, 69, 47])
  const second = 6 * 7
  assert.deepEqual(Array.from(vertices.slice(second + 4, second + 7)).map(value => Math.round(value * 255)), [26, 108, 245])
})

test('buildLinesVertices 把多条线各自建段后拼接', () => {
  const first = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]
  const second = [{ x: 50, y: 50 }, { x: 60, y: 60 }]
  const merged = buildLinesVertices([first, second], 2, '#dc2626')
  assert.equal(buildLineVertices(first, 2, '#dc2626').length, 48 * 5)
  assert.equal(buildLineVertices(second, 2, '#dc2626').length, 6 * 5)
  assert.equal(merged.length, 48 * 5 + 6 * 5)
})
const rendererSource = readFileSync(resolve('app/gpu/overlay/renderer.ts'), 'utf8')

test('pin 着色器的 smoothstep 边界递增，避免 WGSL 常量边导致模块编译失败', () => {
  // WGSL 规定 smoothstep 两个 const 边界必须 low < high，写反（1.0, 0.9）会让模块创建失败。
  assert.match(rendererSource, /1\.0 - smoothstep\(0\.9, 1\.0, distance\)/)
  assert.ok(!/smoothstep\(1\.0, 0\.9/.test(rendererSource), 'pin 渐变仍用降序边界')
})
