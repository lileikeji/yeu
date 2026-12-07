/**
 * 图形验证码（注册反扒与投票人机校验）：自实现位图 PNG + SVG 容器，无第三方依赖。
 *
 * - 挑战：GET /api/auth/captcha 或 /api/public/competition/popularity/captcha
 *   → { captchaId, svg }，文本 5 字符（去 I/O/0/1），10 分钟有效，一次性（校验后即删）。
 * - 存储：进程内 Map（上限 MAX_CAPTCHA_CHALLENGES 条，防内存耗尽）。
 * - 反扒：答案 hash 存储；字符在服务端光栅化为带随机旋转/缩放/波纹扭曲、干扰线与噪点的
 *   PNG 位图并嵌入 `<svg><image href="data:image/png;base64,..."/></svg>`，绝不输出 `<text>` 明文。
 *   可选绑定 `scope`（如 ipHash），阻止跨出口共享验证码池。
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { deflateSync } from 'node:zlib'

const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CAPTCHA_LENGTH = 5
const CAPTCHA_TTL_MS = 10 * 60 * 1000
const CAPTCHA_MAX_ATTEMPTS = 5
const MAX_CAPTCHA_CHALLENGES = 30_000
const SVG_WIDTH = 150
const SVG_HEIGHT = 44

interface CaptchaEntry {
  codeHash: string
  expiresAt: number
  attempts: number
  scope: string | null
}

export interface CaptchaChallengeOptions {
  scope?: string
}

const challenges = new Map<string, CaptchaEntry>()

/** 上次清理过期挑战的时间：每 60 秒最多全扫一次，避免每张图都 O(n) 遍历。 */
let lastSweepAt = 0
const SWEEP_INTERVAL_MS = 60 * 1000

export interface CaptchaChallenge {
  captchaId: string
  svg: string
}

/** 5×7 点阵字模（仅覆盖 CAPTCHA_ALPHABET 32 个无歧义字符）。 */
const GLYPH_5X7: Record<string, readonly string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  2: ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110']
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBytes, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([len, typeBytes, data, crcBuf])
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const stride = 1 + width * 3
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), rowStart + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function blendPixel(
  rgb: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  color: readonly [number, number, number],
  alpha = 1
): void {
  if (x < 0 || x >= width || y < 0 || y >= height) return
  const idx = (y * width + x) * 3
  if (alpha >= 1) {
    rgb[idx] = color[0]
    rgb[idx + 1] = color[1]
    rgb[idx + 2] = color[2]
    return
  }
  const inv = 1 - alpha
  rgb[idx] = Math.round(rgb[idx]! * inv + color[0] * alpha)
  rgb[idx + 1] = Math.round(rgb[idx + 1]! * inv + color[1] * alpha)
  rgb[idx + 2] = Math.round(rgb[idx + 2]! * inv + color[2] * alpha)
}

function drawLine(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: readonly [number, number, number],
  alpha: number
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const px = Math.round(x0 + (x1 - x0) * t)
    const py = Math.round(y0 + (y1 - y0) * t)
    blendPixel(rgb, width, height, px, py, color, alpha)
  }
}

function drawGlyph(
  rgb: Uint8Array,
  width: number,
  height: number,
  char: string,
  cx: number,
  cy: number,
  scale: number,
  angleRad: number,
  wavePhase: number,
  color: readonly [number, number, number]
): void {
  const bitmap = GLYPH_5X7[char]
  if (!bitmap) return
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  const halfW = 2.5 * scale
  const halfH = 3.5 * scale
  const bound = Math.ceil(Math.hypot(halfW, halfH) + 2)
  const minX = Math.max(0, Math.floor(cx - bound))
  const maxX = Math.min(width - 1, Math.ceil(cx + bound))
  const minY = Math.max(0, Math.floor(cy - bound))
  const maxY = Math.min(height - 1, Math.ceil(cy + bound))

  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      const dx = px - cx
      const dy = py - cy + Math.sin((px - cx) * 0.22 + wavePhase) * 0.9
      const localX = dx * cos + dy * sin
      const localY = -dx * sin + dy * cos
      const gx = Math.floor((localX + halfW) / scale)
      const gy = Math.floor((localY + halfH) / scale)
      if (gx < 0 || gx >= 5 || gy < 0 || gy >= 7) continue
      if (bitmap[gy]![gx] === '1') {
        blendPixel(rgb, width, height, px, py, color, 0.95)
      }
    }
  }
}

function randomCode(): string {
  let code = ''
  for (let i = 0; i < CAPTCHA_LENGTH; i++) {
    code += CAPTCHA_ALPHABET[randomInt(CAPTCHA_ALPHABET.length)]
  }
  return code
}

/** 生成光栅化 PNG 扭曲验证码（嵌入 SVG image，无明文 `<text>` 可被正则提取）。 */
function renderSvg(code: string): string {
  const rgb = new Uint8Array(SVG_WIDTH * SVG_HEIGHT * 3)
  for (let y = 0; y < SVG_HEIGHT; y += 1) {
    for (let x = 0; x < SVG_WIDTH; x += 1) {
      const idx = (y * SVG_WIDTH + x) * 3
      const noise = randomInt(-4, 5)
      rgb[idx] = Math.min(255, Math.max(230, 245 - Math.round((x / SVG_WIDTH) * 8) + noise))
      rgb[idx + 1] = Math.min(255, Math.max(232, 248 - Math.round((y / SVG_HEIGHT) * 6) + noise))
      rgb[idx + 2] = Math.min(255, Math.max(236, 252 + noise))
    }
  }

  const lineColors: ReadonlyArray<readonly [number, number, number]> = [
    [148, 163, 184],
    [129, 140, 248],
    [45, 212, 191]
  ]
  for (let i = 0; i < 5; i += 1) {
    drawLine(
      rgb,
      SVG_WIDTH,
      SVG_HEIGHT,
      randomInt(0, SVG_WIDTH),
      randomInt(0, SVG_HEIGHT),
      randomInt(0, SVG_WIDTH),
      randomInt(0, SVG_HEIGHT),
      lineColors[randomInt(lineColors.length)]!,
      0.55
    )
  }

  const colors: ReadonlyArray<readonly [number, number, number]> = [
    [51, 65, 85],
    [15, 118, 110],
    [67, 56, 202],
    [185, 28, 28],
    [161, 98, 7]
  ]
  const chars = code.split('')
  for (let index = 0; index < chars.length; index += 1) {
    const cx = 19 + index * 28 + randomInt(-2, 3)
    const cy = 22 + randomInt(-4, 5)
    const scale = 2.7 + randomInt(0, 6) * 0.1
    const angle = (randomInt(-22, 23) * Math.PI) / 180
    const wavePhase = randomInt(0, 628) / 100
    const color = colors[randomInt(colors.length)]!
    drawGlyph(rgb, SVG_WIDTH, SVG_HEIGHT, chars[index]!, cx, cy, scale, angle, wavePhase, color)
  }

  for (let i = 0; i < 75; i += 1) {
    const dx = randomInt(1, SVG_WIDTH - 1)
    const dy = randomInt(1, SVG_HEIGHT - 1)
    const dotColor = lineColors[randomInt(lineColors.length)]!
    blendPixel(rgb, SVG_WIDTH, SVG_HEIGHT, dx, dy, dotColor, 0.75)
    if (i % 3 === 0) {
      blendPixel(rgb, SVG_WIDTH, SVG_HEIGHT, dx + 1, dy, dotColor, 0.5)
    }
  }

  const pngBase64 = encodeRgbPng(SVG_WIDTH, SVG_HEIGHT, rgb).toString('base64')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" role="img" aria-label="图形验证码"><image width="${SVG_WIDTH}" height="${SVG_HEIGHT}" href="data:image/png;base64,${pngBase64}"/></svg>`
}

function storeCaptchaChallenge(code: string, options?: CaptchaChallengeOptions): CaptchaChallenge {
  const now = Date.now()
  if (now - lastSweepAt >= SWEEP_INTERVAL_MS || challenges.size >= MAX_CAPTCHA_CHALLENGES) {
    lastSweepAt = now
    for (const [id, entry] of challenges) {
      if (entry.expiresAt <= now) challenges.delete(id)
    }
  }
  while (challenges.size >= MAX_CAPTCHA_CHALLENGES) {
    const oldestKey = challenges.keys().next().value
    if (!oldestKey) break
    challenges.delete(oldestKey)
  }
  const normalizedCode = code.trim().toUpperCase()
  const captchaId = randomBytes(16).toString('base64url')
  const scope = options?.scope?.trim() || null
  challenges.set(captchaId, {
    codeHash: createHash('sha256').update(normalizedCode).digest('hex'),
    expiresAt: now + CAPTCHA_TTL_MS,
    attempts: 0,
    scope
  })
  return { captchaId, svg: renderSvg(normalizedCode) }
}

export function createCaptchaChallenge(options?: CaptchaChallengeOptions): CaptchaChallenge {
  return storeCaptchaChallenge(randomCode(), options)
}

/** 测试专用：注入已知答案的验证码挑战，便于在无明文 SVG 暴露的情况下测试校验逻辑。 */
export function createCaptchaChallengeForTests(
  code: string,
  options?: CaptchaChallengeOptions
): CaptchaChallenge {
  return storeCaptchaChallenge(code, options)
}

/** 测试专用：读取已签发验证码绑定的 scope（不暴露答案）。 */
export function getCaptchaScopeForTests(captchaId: string): string | null {
  return challenges.get(captchaId.trim())?.scope ?? null
}

function matchesScope(expected: string | null, actual: string | undefined): boolean {
  if (!expected) return true
  const normalized = actual?.trim() || ''
  if (!normalized) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(normalized)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** 校验图形验证码：通过返回 true（一次性消耗）；失败/过期/超次/scope 不匹配返回 false。 */
export function verifyCaptcha(
  captchaId: string,
  answer: string,
  options?: CaptchaChallengeOptions
): boolean {
  const id = captchaId.trim()
  const entry = challenges.get(id)
  if (!entry) return false
  if (entry.expiresAt <= Date.now() || entry.attempts >= CAPTCHA_MAX_ATTEMPTS) {
    challenges.delete(id)
    return false
  }
  entry.attempts += 1
  if (!matchesScope(entry.scope, options?.scope)) {
    return false
  }
  const answerHash = createHash('sha256')
    .update(answer.trim().toUpperCase())
    .digest('hex')
  if (answerHash !== entry.codeHash) return false
  challenges.delete(id)
  return true
}
