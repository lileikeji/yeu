import { createHmac, randomBytes } from 'node:crypto'
import { getCookie, getHeader, setCookie } from 'h3'
import type { H3Event } from 'h3'

import { createOpaqueToken, hashOpaqueToken, safeEqual } from './security'

const TOKEN_PURPOSE = 'competition-popularity-token'
const DEVICE_PURPOSE = 'competition-popularity-device'
const DEVICE_COOKIE_PURPOSE = 'competition-popularity-device-cookie'
const DEVICE_TOKEN_PURPOSE = 'competition-popularity-device-token'
const PAGE_TICKET_PURPOSE = 'competition-popularity-page-ticket'
const IP_PURPOSE = 'competition-popularity-ip'
const ENV_PURPOSE = 'competition-popularity-env'
const PASSCODE_PURPOSE = 'competition-popularity-wechat-passcode'
const OPENID_PURPOSE = 'competition-popularity-openid'
const WECHAT_TICKET_PURPOSE = 'competition-popularity-wechat-ticket'
const DISPLAY_SESSION_PURPOSE = 'competition-popularity-display-session'
const DEVICE_COOKIE = 'yeu_popularity_device'
const DISPLAY_SESSION_COOKIE = 'yeu_popularity_display'

const PAGE_TICKET_TTL_MS = 30 * 60_000
const WECHAT_TICKET_TTL_MS = 45 * 60_000
const PASSCODE_WINDOW_MS = 60_000
export const POPULARITY_MIN_DWELL_MS = 400
export const HYBRID_FIRST_VOTE_MIN_DWELL_MS = 1200

const AUTOMATED_UA_PATTERN = /curl|wget|python-requests|python-urllib|aiohttp|httpx|go-http-client|go-resty|apache-httpclient|java\/|libwww-perl|mechanize|okhttp|axios|node-fetch|undici|got\/|postmanruntime|insomnia|httpie|headlesschrome|phantomjs|playwright|puppeteer|selenium|webdriver|jsdom|electron/i

export interface PopularityTokenPayload {
  eventId: string
  expiresAt: number
  nonce: string
  issuedAt: number | null
}

export interface PopularityDeviceTokenPayload {
  eventId: string
  deviceId: string
}

export interface PopularityPageTicketPayload {
  eventId: string
  deviceHash: string
  expectedRevision: number
  issuedAt: number
  expiresAt: number
  nonce: string
}

export interface PopularityWechatTicketPayload {
  eventId: string
  openIdHash: string
  issuedAt: number
  expiresAt: number
}

export interface PopularityVoteEnvInput {
  tz?: string
  lang?: string
  screen?: string
  touch?: number
  cores?: number
  mem?: number
  dpr?: number
  gpu?: string
  /** 浏览器综合指纹（canvas/WebGL/字体/Audio/MIME 哈希）；不参与实时 envHash，仅供巡检识别“同指纹切身份”。 */
  fp?: string
  wd?: boolean
}

/**
 * 大屏二维码只带短期签名，不落库：同一张码在 TTL 内可以被多台设备扫，
 * 过期后大屏自动换下一张。token 绑定 eventId，换赛事不能复用。
 */
export function issuePopularityToken(
  secret: string,
  eventId: string,
  ttlMs: number
): { token: string, expiresAt: number } {
  const issuedAt = Date.now()
  const expiresAt = issuedAt + Math.max(30_000, Math.min(600_000, ttlMs))
  const nonce = randomBytes(12).toString('base64url')
  const payload = Buffer.from(`${eventId}.${expiresAt}.${nonce}.${issuedAt}`).toString('base64url')
  const signature = createHmac('sha256', secret)
    .update(TOKEN_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  return { token: `${payload}.${signature}`, expiresAt }
}

export function verifyPopularityToken(secret: string, token: string): PopularityTokenPayload | null {
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = token.slice(0, separator)
  const signature = token.slice(separator + 1)
  const expected = createHmac('sha256', secret)
    .update(TOKEN_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  if (!safeEqual(signature, expected)) return null

  let decoded: string
  try {
    decoded = Buffer.from(payload, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const [eventId, expiresRaw, nonceRaw = '', issuedRaw] = decoded.split('.')
  const expiresAt = Number(expiresRaw)
  if (!eventId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
  const issuedParsed = issuedRaw === undefined ? Number.NaN : Number(issuedRaw)
  return {
    eventId,
    expiresAt,
    nonce: nonceRaw.slice(0, 16),
    issuedAt: Number.isFinite(issuedParsed) && issuedParsed > 0 ? issuedParsed : null
  }
}

/**
 * 页面加载凭证：由 GET /state 签发，绑定赛事、设备哈希与预期选票版本号，
 * 投票时服务端用 Date.now() - issuedAt 反推出真实页面停留毫秒数并防止旧凭证重放。
 */
export function issuePopularityPageTicket(
  secret: string,
  eventId: string,
  deviceHash: string,
  expectedRevision = 0,
  now = Date.now()
): string {
  const expiresAt = now + PAGE_TICKET_TTL_MS
  const rev = Math.max(0, Math.trunc(expectedRevision))
  const nonce = randomBytes(8).toString('base64url')
  const payload = Buffer.from(`${eventId}.${deviceHash}.${rev}.${now}.${expiresAt}.${nonce}`).toString('base64url')
  const signature = createHmac('sha256', secret)
    .update(PAGE_TICKET_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  return `${payload}.${signature}`
}

export function verifyPopularityPageTicket(
  secret: string,
  ticket: string | null | undefined,
  eventId: string,
  deviceHash: string,
  expectedRevision?: number,
  now = Date.now()
): PopularityPageTicketPayload | null {
  if (!ticket) return null
  const separator = ticket.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = ticket.slice(0, separator)
  const signature = ticket.slice(separator + 1)
  const expected = createHmac('sha256', secret)
    .update(PAGE_TICKET_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  if (!safeEqual(signature, expected)) return null

  let decoded: string
  try {
    decoded = Buffer.from(payload, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const [ticketEventId, ticketDeviceHash, revRaw, issuedRaw, expiresRaw, nonce = ''] = decoded.split('.')
  const ticketRevision = Number(revRaw)
  const issuedAt = Number(issuedRaw)
  const expiresAt = Number(expiresRaw)
  if (
    !ticketEventId
    || ticketEventId !== eventId
    || !ticketDeviceHash
    || !safeEqual(ticketDeviceHash, deviceHash)
    || !Number.isInteger(ticketRevision)
    || ticketRevision < 0
    || (expectedRevision !== undefined && ticketRevision !== expectedRevision)
    || !Number.isFinite(issuedAt)
    || !Number.isFinite(expiresAt)
    || issuedAt > now + 5000
    || expiresAt <= now
    || nonce.length < 6
  ) {
    return null
  }
  return {
    eventId: ticketEventId,
    deviceHash: ticketDeviceHash,
    expectedRevision: ticketRevision,
    issuedAt,
    expiresAt,
    nonce
  }
}

const MAX_CONSUMED_PAGE_TICKETS = 50_000
const PAGE_TICKET_SWEEP_INTERVAL_MS = 60_000
const consumedPageTicketNonces = new Map<string, number>()
let lastPageTicketSweepAt = 0

/**
 * 仅检查 pageTicket nonce 是否已被消耗（只读，不写入），用于拦截重放而不误伤正常人机校验重试。
 */
export function isPopularityPageTicketNonceConsumed(
  nonce: string,
  now = Date.now()
): boolean {
  const cleanNonce = nonce.trim()
  if (cleanNonce.length < 6) return true
  const existingExp = consumedPageTicketNonces.get(cleanNonce)
  return existingExp !== undefined && existingExp > now
}

/**
 * 一次性消耗 pageTicket nonce，防止 30 分钟有效期内重放旧票据（如撤回回退 revision 后复用）。
 * 必须在验证码校验通过之后再调用，避免 CAPTCHA_REQUIRED 重试时提前把有效票据消耗掉。
 */
export function consumePopularityPageTicketNonce(
  nonce: string,
  expiresAt: number,
  now = Date.now()
): boolean {
  const cleanNonce = nonce.trim()
  if (cleanNonce.length < 6) return false
  if (now - lastPageTicketSweepAt >= PAGE_TICKET_SWEEP_INTERVAL_MS || consumedPageTicketNonces.size >= MAX_CONSUMED_PAGE_TICKETS) {
    lastPageTicketSweepAt = now
    for (const [key, exp] of consumedPageTicketNonces) {
      if (exp <= now) consumedPageTicketNonces.delete(key)
    }
  }
  const existingExp = consumedPageTicketNonces.get(cleanNonce)
  if (existingExp !== undefined && existingExp > now) {
    return false
  }
  while (consumedPageTicketNonces.size >= MAX_CONSUMED_PAGE_TICKETS) {
    const oldestKey = consumedPageTicketNonces.keys().next().value
    if (!oldestKey) break
    consumedPageTicketNonces.delete(oldestKey)
  }
  consumedPageTicketNonces.set(cleanNonce, expiresAt)
  return true
}

export function clearConsumedPageTicketNoncesForTests(): void {
  consumedPageTicketNonces.clear()
}

/**
 * 设备令牌由服务端签名，浏览器存 localStorage；它比 HttpOnly cookie 多活一层：
 * 清 cookie 不会重置投票身份，只有清站点数据/无痕窗口才会换成新设备。
 */
export function issuePopularityDeviceToken(
  secret: string,
  eventId: string,
  deviceId: string
): string {
  const payload = Buffer.from(`${eventId}.${deviceId}`).toString('base64url')
  const signature = createHmac('sha256', secret)
    .update(DEVICE_TOKEN_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  return `${payload}.${signature}`
}

export function verifyPopularityDeviceToken(
  secret: string,
  token: string | null | undefined
): PopularityDeviceTokenPayload | null {
  if (!token) return null
  const separator = token.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = token.slice(0, separator)
  const signature = token.slice(separator + 1)
  const expected = createHmac('sha256', secret)
    .update(DEVICE_TOKEN_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  if (!safeEqual(signature, expected)) return null

  let decoded: string
  try {
    decoded = Buffer.from(payload, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const separatorIndex = decoded.indexOf('.')
  if (separatorIndex <= 0) return null
  const eventId = decoded.slice(0, separatorIndex)
  const deviceId = decoded.slice(separatorIndex + 1)
  if (!eventId || deviceId.length < 24 || deviceId.length > 128) return null
  return { eventId, deviceId }
}

export function popularityIpHash(secret: string, ip: string): string {
  return hashOpaqueToken(secret, IP_PURPOSE, ip)
}

export function signPopularityDeviceCookie(secret: string, deviceId: string): string {
  const signature = createHmac('sha256', secret)
    .update(DEVICE_COOKIE_PURPOSE)
    .update('\0')
    .update(deviceId)
    .digest('base64url')
  return `${deviceId}.${signature}`
}

export function verifyPopularityDeviceCookie(
  secret: string,
  rawCookie: string | null | undefined
): string | null {
  if (!rawCookie) return null
  const separator = rawCookie.lastIndexOf('.')
  if (separator <= 0) return null
  const deviceId = rawCookie.slice(0, separator)
  const signature = rawCookie.slice(separator + 1)
  if (!validDeviceId(deviceId) || !signature) return null
  const expected = createHmac('sha256', secret)
    .update(DEVICE_COOKIE_PURPOSE)
    .update('\0')
    .update(deviceId)
    .digest('base64url')
  return safeEqual(signature, expected) ? deviceId : null
}

export function hasPopularityDeviceCookie(event: H3Event, secret?: string): boolean {
  const raw = getCookie(event, DEVICE_COOKIE)
  if (!secret) return validDeviceId(raw)
  return verifyPopularityDeviceCookie(secret, raw) !== null
}

export function readPopularityDeviceHashFromCookie(
  event: H3Event,
  secret: string
): string | null {
  const cookieDevice = verifyPopularityDeviceCookie(secret, getCookie(event, DEVICE_COOKIE))
  if (!cookieDevice) return null
  return hashOpaqueToken(secret, DEVICE_PURPOSE, cookieDevice)
}

/** 优先按签名设备 Cookie 绑定人机校验，避免校园网多 IP 漂移导致跨出口验码失败。 */
export function resolvePopularityCaptchaScope(
  event: H3Event,
  secret: string,
  ip: string
): string | undefined {
  const cookieDeviceHash = readPopularityDeviceHashFromCookie(event, secret)
  if (cookieDeviceHash) return `dev:${cookieDeviceHash}`
  if (ip && ip !== 'unknown') return `ip:${popularityIpHash(secret, ip)}`
  return undefined
}

/**
 * 校验投票请求回传的 yeu_popularity_device HttpOnly Cookie 是否存在、通过服务端 HMAC 验签且与当前设备哈希一致。
 * 真实浏览器打开投票页访问 /state 时必已种下签名 Cookie，投票必定带回；
 * 脚本自己编造的未签名 Cookie 或丢弃 Cookie 都将被直接阻断。
 */
export function hasMatchingPopularityDeviceCookie(
  event: H3Event,
  secret: string,
  deviceHash: string
): boolean {
  const cookieHash = readPopularityDeviceHashFromCookie(event, secret)
  if (!cookieHash) return false
  return safeEqual(cookieHash, deviceHash)
}

export function summarizePopularityUserAgent(userAgent: string | null | undefined): string {
  const value = (userAgent || '').trim()
  if (!value) return 'unknown'
  if (AUTOMATED_UA_PATTERN.test(value) || value.length < 12) return 'Bot/Script'
  const platform = /iPhone|iPad|iPod/i.test(value)
    ? 'iOS'
    : /HarmonyOS|OpenHarmony/i.test(value)
      ? 'HarmonyOS'
      : /Android/i.test(value)
        ? 'Android'
        : /Windows/i.test(value)
          ? 'Windows'
          : /Mac OS X/i.test(value)
            ? 'macOS'
            : /Linux/i.test(value)
              ? 'Linux'
              : 'Other'
  const browser = /MicroMessenger/i.test(value)
    ? 'WeChat'
    : /MiniProgram/i.test(value)
      ? 'MiniProgram'
      : /Edg/i.test(value)
        ? 'Edge'
        : /Chrome|CriOS/i.test(value)
          ? 'Chrome'
          : /Safari/i.test(value)
            ? 'Safari'
            : /Firefox/i.test(value)
              ? 'Firefox'
              : 'Other'
  return `${platform}/${browser}`
}

export function detectAutomatedPopularityAgent(userAgent: string | null | undefined): string | null {
  const value = (userAgent || '').trim()
  if (AUTOMATED_UA_PATTERN.test(value)) return 'BOT_USER_AGENT'
  if (value.length < 12) return 'EMPTY_USER_AGENT'
  return null
}

export function popularityEnvHash(
  secret: string,
  event: H3Event,
  clientEnv?: PopularityVoteEnvInput | null
): string {
  const uaSummary = summarizePopularityUserAgent(getHeader(event, 'user-agent'))
  const acceptLanguage = (getHeader(event, 'accept-language') || '').split(',')[0]?.trim().toLowerCase() || ''
  const secPlatform = (getHeader(event, 'sec-ch-ua-platform') || '').replace(/"/g, '').trim().toLowerCase()
  const parts = [
    uaSummary,
    acceptLanguage,
    secPlatform,
    (clientEnv?.tz || '').trim().toLowerCase(),
    (clientEnv?.lang || '').trim().toLowerCase(),
    (clientEnv?.screen || '').trim().toLowerCase(),
    clientEnv?.touch !== undefined ? String(clientEnv.touch) : '',
    clientEnv?.cores !== undefined ? String(clientEnv.cores) : '',
    clientEnv?.mem !== undefined ? String(clientEnv.mem) : '',
    clientEnv?.dpr !== undefined ? String(clientEnv.dpr) : '',
    (clientEnv?.gpu || '').trim().toLowerCase()
  ]
  return hashOpaqueToken(secret, ENV_PURPOSE, parts.join('|'))
}

function validDeviceId(value: string | undefined | null): value is string {
  return Boolean(value && value.length >= 24 && value.length <= 128)
}

/**
 * 解析本机设备身份：优先验签 localStorage 令牌，其次 HttpOnly cookie，
 * 都没有才新建。每次响应都返回新的签名令牌，页面负责持久化。
 */
export function resolvePopularityDevice(
  event: H3Event,
  secret: string,
  secureCookies: boolean,
  eventId: string,
  clientToken?: string
): { deviceHash: string, token: string } {
  const claimed = verifyPopularityDeviceToken(secret, clientToken)
  const rawCookie = getCookie(event, DEVICE_COOKIE)
  const cookieDevice = verifyPopularityDeviceCookie(secret, rawCookie)
  const deviceId = claimed?.eventId === eventId
    ? claimed.deviceId
    : cookieDevice ?? createOpaqueToken()
  const signedCookie = signPopularityDeviceCookie(secret, deviceId)

  if (rawCookie !== signedCookie) {
    setCookie(event, DEVICE_COOKIE, signedCookie, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      maxAge: 60 * 60 * 24 * 365
    })
  }

  return {
    deviceHash: hashOpaqueToken(secret, DEVICE_PURPOSE, deviceId),
    token: issuePopularityDeviceToken(secret, eventId, deviceId)
  }
}

/** 每分钟轮换的 2 位现场动态口令（10–99），供大屏展示与公众号回复领票核对。 */
export function computePopularityWechatPasscode(
  secret: string,
  eventId: string,
  now = Date.now()
): string {
  const bucket = Math.floor(now / PASSCODE_WINDOW_MS)
  const digest = createHmac('sha256', secret)
    .update(PASSCODE_PURPOSE)
    .update('\0')
    .update(`${eventId}:${bucket}`)
    .digest()
  const numeric = 10 + (digest.readUInt16BE(0) % 90)
  return String(numeric)
}

export function verifyPopularityWechatPasscode(
  secret: string,
  eventId: string,
  code: string | null | undefined,
  now = Date.now()
): boolean {
  const normalized = (code || '').trim()
  if (!/^\d{2}$/.test(normalized)) return false
  const current = computePopularityWechatPasscode(secret, eventId, now)
  const previous = computePopularityWechatPasscode(secret, eventId, now - PASSCODE_WINDOW_MS)
  return safeEqual(normalized, current) || safeEqual(normalized, previous)
}

export function popularityOpenIdHash(secret: string, eventId: string, openId: string): string {
  return hashOpaqueToken(secret, OPENID_PURPOSE, `${eventId}:${openId.trim()}`)
}

export function issuePopularityWechatTicket(
  secret: string,
  eventId: string,
  openIdHash: string,
  ttlMs = WECHAT_TICKET_TTL_MS,
  now = Date.now()
): { ticket: string, expiresAt: number } {
  const expiresAt = now + Math.max(60_000, Math.min(3 * 3600_000, ttlMs))
  const nonce = randomBytes(10).toString('base64url')
  const payload = Buffer.from(`${eventId}.${openIdHash}.${now}.${expiresAt}.${nonce}`).toString('base64url')
  const signature = createHmac('sha256', secret)
    .update(WECHAT_TICKET_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  return { ticket: `${payload}.${signature}`, expiresAt }
}

export function verifyPopularityWechatTicket(
  secret: string,
  ticket: string | null | undefined,
  now = Date.now()
): PopularityWechatTicketPayload | null {
  if (!ticket) return null
  const separator = ticket.lastIndexOf('.')
  if (separator <= 0) return null
  const payload = ticket.slice(0, separator)
  const signature = ticket.slice(separator + 1)
  const expected = createHmac('sha256', secret)
    .update(WECHAT_TICKET_PURPOSE)
    .update('\0')
    .update(payload)
    .digest('base64url')
  if (!safeEqual(signature, expected)) return null

  let decoded: string
  try {
    decoded = Buffer.from(payload, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const [eventId, openIdHash, issuedRaw, expiresRaw] = decoded.split('.')
  const issuedAt = Number(issuedRaw)
  const expiresAt = Number(expiresRaw)
  if (
    !eventId
    || !openIdHash
    || openIdHash.length < 16
    || !Number.isFinite(issuedAt)
    || !Number.isFinite(expiresAt)
    || issuedAt > now + 5000
    || expiresAt <= now
  ) {
    return null
  }
  return { eventId, openIdHash, issuedAt, expiresAt }
}

export function issuePopularityDisplaySession(
  event: H3Event,
  secret: string,
  secureCookies: boolean
): string {
  const sessionToken = createOpaqueToken()
  setCookie(event, DISPLAY_SESSION_COOKIE, sessionToken, {
    path: '/api/public/competition/popularity',
    httpOnly: true,
    sameSite: 'strict',
    secure: secureCookies,
    maxAge: 60 * 60 * 12
  })
  return hashOpaqueToken(secret, DISPLAY_SESSION_PURPOSE, sessionToken)
}

export function hasValidPopularityDisplaySession(
  event: H3Event,
  secret: string,
  expectedSessionHash: string | null | undefined
): boolean {
  if (!expectedSessionHash) return false
  const sessionToken = getCookie(event, DISPLAY_SESSION_COOKIE)
  if (!validDeviceId(sessionToken)) return false
  const actualHash = hashOpaqueToken(secret, DISPLAY_SESSION_PURPOSE, sessionToken)
  return safeEqual(actualHash, expectedSessionHash)
}

export function hasBrowserFetchMetadata(event: H3Event): boolean {
  const mode = (getHeader(event, 'sec-fetch-mode') || '').trim().toLowerCase()
  const dest = (getHeader(event, 'sec-fetch-dest') || '').trim().toLowerCase()
  return (mode === 'cors' || mode === 'same-origin') && dest === 'empty'
}

export function hasCrossSiteFetchMetadata(event: H3Event): boolean {
  const site = (getHeader(event, 'sec-fetch-site') || '').trim().toLowerCase()
  return site === 'cross-site'
}
