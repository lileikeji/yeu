import type { PinInstance, ScreenPoint } from './levels'

/** 顶点布局：position(2) + local(2) + color(3)，与 renderer 的 pin 管线一致。 */
export const PIN_VERTEX_STRIDE = 7
export const LINE_VERTEX_STRIDE = 5

export function parseHex(color: string): [number, number, number] {
  const value = color.replace('#', '')
  return [
    Number.parseInt(value.slice(0, 2), 16) / 255,
    Number.parseInt(value.slice(2, 4), 16) / 255,
    Number.parseInt(value.slice(4, 6), 16) / 255
  ]
}

const PIN_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], [1, -1], [-1, 1],
  [-1, 1], [1, -1], [1, 1]
]

/** 每枚图钉 6 个顶点，local 用来在片元里裁成圆。 */
export function buildPinVertices(pins: readonly PinInstance[], radius: number, color: string): Float32Array {
  const fallback = parseHex(color)
  const out = new Float32Array(pins.length * PIN_CORNERS.length * PIN_VERTEX_STRIDE)
  let offset = 0
  for (const pin of pins) {
    const [r, g, b] = pin.color ? parseHex(pin.color) : fallback
    for (const [lx, ly] of PIN_CORNERS) {
      out[offset++] = pin.x + lx * radius
      out[offset++] = pin.y + ly * radius
      out[offset++] = lx
      out[offset++] = ly
      out[offset++] = r
      out[offset++] = g
      out[offset++] = b
    }
  }
  return out
}

/** 屏幕空间折线：每段扩成 quad，接头补 12 边形，避免折角出现缺口。 */
export function buildLineVertices(points: readonly ScreenPoint[], width: number, color: string): Float32Array {
  if (points.length < 2) return new Float32Array(0)
  const [r, g, b] = parseHex(color)
  const half = width / 2
  const segments = points.length - 1
  const joinCount = Math.max(0, points.length - 2)
  const out = new Float32Array((segments * 6 + joinCount * 12 * 3) * LINE_VERTEX_STRIDE)
  let offset = 0
  const push = (x: number, y: number): void => {
    out[offset++] = x
    out[offset++] = y
    out[offset++] = r
    out[offset++] = g
    out[offset++] = b
  }
  for (let index = 0; index < segments; index += 1) {
    const a = points[index]!
    const c = points[index + 1]!
    const dx = c.x - a.x
    const dy = c.y - a.y
    const length = Math.hypot(dx, dy) || 1
    const nx = (-dy / length) * half
    const ny = (dx / length) * half
    push(a.x + nx, a.y + ny)
    push(c.x + nx, c.y + ny)
    push(a.x - nx, a.y - ny)
    push(a.x - nx, a.y - ny)
    push(c.x + nx, c.y + ny)
    push(c.x - nx, c.y - ny)
  }
  for (let index = 1; index < points.length - 1; index += 1) {
    const center = points[index]!
    for (let step = 0; step < 12; step += 1) {
      const a0 = (step / 12) * Math.PI * 2
      const a1 = ((step + 1) / 12) * Math.PI * 2
      push(center.x, center.y)
      push(center.x + Math.cos(a0) * half, center.y + Math.sin(a0) * half)
      push(center.x + Math.cos(a1) * half, center.y + Math.sin(a1) * half)
    }
  }
  return out
}

/** 多条折线各建一段，拼成一个顶点缓冲；线路之间不能连成一条，否则会出现跨线跳笔。 */
export function buildLinesVertices(lines: readonly (readonly ScreenPoint[])[], width: number, color: string): Float32Array {
  const parts = lines.map(line => buildLineVertices(line, width, color))
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Float32Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** CPU 命中测试：一屏通常 < 200 个图钉，取最近且在半径 + 2px 内的一个。 */
export function hitTestPins(pins: readonly PinInstance[], x: number, y: number, radius: number): string | null {
  let best: string | null = null
  let bestDistance = radius + 2
  for (const pin of pins) {
    const distance = Math.hypot(pin.x - x, pin.y - y)
    if (distance <= bestDistance) {
      best = pin.id
      bestDistance = distance
    }
  }
  return best
}

export interface PinCenter {
  x: number
  y: number
  area: number
}

/**
 * 从 RGBA 像素里按颜色取连通域质心（4 邻接），面积小于 minArea 的碎片丢弃。
 * GPU readback 与单测共用同一份实现，避免「测量代码」与「断言代码」各写一套。
 */
export function findPinCenters(
  pixels: Uint8Array,
  width: number,
  height: number,
  color: string,
  tolerance = 10,
  minArea = 24
): PinCenter[] {
  const [tr, tg, tb] = parseHex(color).map(channel => Math.round(channel * 255)) as [number, number, number]
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      if (pixels[index + 3]! < 240) continue
      if (Math.abs(pixels[index]! - tr) > tolerance) continue
      if (Math.abs(pixels[index + 1]! - tg) > tolerance) continue
      if (Math.abs(pixels[index + 2]! - tb) > tolerance) continue
      mask[y * width + x] = 1
    }
  }
  const centers: PinCenter[] = []
  const queue = new Int32Array(width * height)
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1) continue
    let head = 0
    let tail = 0
    queue[tail++] = start
    mask[start] = 2
    let sumX = 0
    let sumY = 0
    let area = 0
    while (head < tail) {
      const current = queue[head++]!
      const x = current % width
      const y = (current - x) / width
      sumX += x
      sumY += y
      area += 1
      if (x > 0 && mask[current - 1] === 1) {
        mask[current - 1] = 2
        queue[tail++] = current - 1
      }
      if (x + 1 < width && mask[current + 1] === 1) {
        mask[current + 1] = 2
        queue[tail++] = current + 1
      }
      if (y > 0 && mask[current - width] === 1) {
        mask[current - width] = 2
        queue[tail++] = current - width
      }
      if (y + 1 < height && mask[current + width] === 1) {
        mask[current + width] = 2
        queue[tail++] = current + width
      }
    }
    if (area >= minArea) centers.push({ x: sumX / area, y: sumY / area, area })
  }
  return centers
}

/** 逐枚图钉按期望中心采样真实像素：圆心 + 半径环命中，密集重叠时不会像连通域那样合并。 */
export interface PinSample {
  id: string
  visible: boolean
  centerHit: boolean
  ringHits: number
  nearest: number | null
  x: number | null
  y: number | null
}

export function samplePinPresence(
  pixels: Uint8Array,
  width: number,
  height: number,
  expected: readonly PinInstance[],
  scale: number,
  color: string,
  ringRadius = 5.5,
  tolerance = 12
): PinSample[] {
  const [tr, tg, tb] = parseHex(color).map(channel => Math.round(channel * 255)) as [number, number, number]
  const matches = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false
    const index = (y * width + x) * 4
    if (pixels[index + 3]! < 200) return false
    return Math.abs(pixels[index]! - tr) <= tolerance
      && Math.abs(pixels[index + 1]! - tg) <= tolerance
      && Math.abs(pixels[index + 2]! - tb) <= tolerance
  }
  const ring = Array.from({ length: 8 }, (_, index) => {
    const angle = (Math.PI / 4) * index
    return [Math.cos(angle) * ringRadius, Math.sin(angle) * ringRadius] as const
  })
  const centers = expected.map(pin => [Number(pin.x) * scale, Number(pin.y) * scale] as const)
  const searchRadius = Math.ceil((ringRadius + 3) * scale)
  const ownership = centers.map(([x, y], index) => {
    let nearestOther = Number.POSITIVE_INFINITY
    for (let other = 0; other < centers.length; other += 1) {
      if (other === index) continue
      const [otherX, otherY] = centers[other]!
      nearestOther = Math.min(nearestOther, Math.hypot(x - otherX, y - otherY))
    }
    return Number.isFinite(nearestOther) ? Math.min(searchRadius, nearestOther / 2) : searchRadius
  })
  return expected.map((pin, pinIndex) => {
    const centerX = Number(pin.x) * scale
    const centerY = Number(pin.y) * scale
    const hit = (offsetX: number, offsetY: number) => matches(
      Math.round(centerX + offsetX * scale),
      Math.round(centerY + offsetY * scale)
    )
    const centerHit = hit(0, 0)
    const ringHits = ring.filter(([offsetX, offsetY]) => hit(offsetX, offsetY)).length
    let nearest: number | null = null
    let sumX = 0
    let sumY = 0
    let count = 0
    const ownershipRadius = ownership[pinIndex]!
    for (let dy = -searchRadius; dy <= searchRadius; dy += 1) {
      for (let dx = -searchRadius; dx <= searchRadius; dx += 1) {
        const pixelX = Math.round(centerX) + dx
        const pixelY = Math.round(centerY) + dy
        if (!matches(pixelX, pixelY)) continue
        const distance = Math.hypot(dx, dy) / scale
        if (nearest == null || distance < nearest) nearest = distance
        let owner = pinIndex
        let ownerDistance = Number.POSITIVE_INFINITY
        for (let index = 0; index < centers.length; index += 1) {
          const [otherX, otherY] = centers[index]!
          const candidate = Math.hypot(pixelX - otherX, pixelY - otherY)
          if (candidate < ownerDistance) {
            ownerDistance = candidate
            owner = index
          }
        }
        if (owner !== pinIndex) continue
        if (Math.hypot(dx, dy) > ownershipRadius) continue
        sumX += pixelX
        sumY += pixelY
        count += 1
      }
    }
    const margin = ringRadius * scale
    const nearEdge = centerX < margin || centerX > width - margin || centerY < margin || centerY > height - margin
    return {
      id: String(pin.id),
      visible: centerHit && (nearEdge || ringHits >= 7),
      centerHit,
      ringHits,
      nearest: nearest == null ? null : Math.round(nearest * 100) / 100,
      x: count ? (sumX / count + 0.5) / scale : null,
      y: count ? (sumY / count + 0.5) / scale : null
    }
  })
}

/** 折线等细线按期望点邻域采样；distance 为命中的最近像素到期望点的 CSS 距离。 */
export interface PointSample {
  id: string
  visible: boolean
  distance: number | null
  x: number | null
  y: number | null
}

export function samplePointPresence(
  pixels: Uint8Array,
  width: number,
  height: number,
  points: readonly { id: string, x: number, y: number }[],
  scale: number,
  color: string,
  tolerance = 24,
  radius = 2
): PointSample[] {
  const [tr, tg, tb] = parseHex(color).map(channel => Math.round(channel * 255)) as [number, number, number]
  const matches = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false
    const index = (y * width + x) * 4
    if (pixels[index + 3]! < 80) return false
    return Math.abs(pixels[index]! - tr) <= tolerance
      && Math.abs(pixels[index + 1]! - tg) <= tolerance
      && Math.abs(pixels[index + 2]! - tb) <= tolerance
  }
  const reach = Math.ceil(radius * scale)
  return points.map((point) => {
    const centerX = point.x * scale
    const centerY = point.y * scale
    let best = Number.POSITIVE_INFINITY
    let bestX = 0
    let bestY = 0
    for (let offsetY = -reach; offsetY <= reach; offsetY += 1) {
      for (let offsetX = -reach; offsetX <= reach; offsetX += 1) {
        const pixelX = Math.round(centerX) + offsetX
        const pixelY = Math.round(centerY) + offsetY
        if (!matches(pixelX, pixelY)) continue
        const distance = Math.hypot(offsetX, offsetY)
        if (distance < best) {
          best = distance
          bestX = pixelX
          bestY = pixelY
        }
      }
    }
    return {
      id: point.id,
      visible: best <= reach,
      distance: Number.isFinite(best) ? best / scale : null,
      x: Number.isFinite(best) ? (bestX + 0.5) / scale : null,
      y: Number.isFinite(best) ? (bestY + 0.5) / scale : null
    }
  })
}

/** 把连通域质心与期望点按最近邻配对；超出 maxDistance 的期望点记 null。 */
export function matchPinCenters(
  expected: readonly PinInstance[],
  centers: readonly PinCenter[],
  maxDistance: number
): Array<PinInstance & { x: number, y: number } | null> {
  return expected.map((pin) => {
    let best: PinCenter | null = null
    let bestDistance = maxDistance
    for (const center of centers) {
      const distance = Math.hypot(center.x - pin.x, center.y - pin.y)
      if (distance <= bestDistance) {
        best = center
        bestDistance = distance
      }
    }
    return best ? { id: pin.id, x: best.x, y: best.y } : null
  })
}
