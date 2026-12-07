import { createHash, randomBytes } from 'node:crypto'
import { createError } from 'h3'

interface WechatTokenResponse {
  access_token?: string
  expires_in?: number
  errcode?: number
  errmsg?: string
}

interface WechatTicketResponse {
  ticket?: string
  expires_in?: number
  errcode?: number
  errmsg?: string
}

interface CachedCredential {
  appId: string
  value: string
  expiresAt: number
}

export interface WechatJsSdkSignature {
  appId: string
  nonceStr: string
  timestamp: number
  signature: string
  url: string
  jsApiList: [
    'updateAppMessageShareData',
    'updateTimelineShareData',
    'onMenuShareAppMessage',
    'onMenuShareTimeline'
  ]
}

// 一个进程可能同时服务多个公众号（主号 + 副号）：缓存必须按 appId 分槽，
// 否则交替取 token 会互相覆盖，且微信侧旧 token 会在 5 分钟后失效。
const tokenCache = new Map<string, CachedCredential>()
const ticketCache = new Map<string, CachedCredential>()
const tokenPromises = new Map<string, Promise<string>>()
const ticketPromises = new Map<string, Promise<string>>()

function credentialExpiresAt(expiresIn: number | undefined): number {
  const lifetimeSeconds = Math.max(60, Math.min(7200, Number(expiresIn) || 7200) - 300)
  return Date.now() + lifetimeSeconds * 1000
}

function cachedValue(cache: Map<string, CachedCredential>, appId: string): string | null {
  const entry = cache.get(appId)
  if (!entry || entry.expiresAt <= Date.now()) return null
  return entry.value
}

function wechatApiError(operation: string, payload: { errcode?: number, errmsg?: string }): Error {
  return createError({
    statusCode: 502,
    statusMessage: '微信分享配置暂时不可用',
    data: {
      code: 'WECHAT_JS_SDK_UPSTREAM_ERROR',
      operation,
      wechatErrorCode: Number(payload.errcode) || null
    }
  })
}

async function requestWechatJson<T>(url: URL): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000)
    })
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: '微信分享配置暂时不可用',
      data: { code: 'WECHAT_JS_SDK_NETWORK_ERROR' }
    })
  }

  if (!response.ok) {
    throw createError({
      statusCode: 502,
      statusMessage: '微信分享配置暂时不可用',
      data: { code: 'WECHAT_JS_SDK_HTTP_ERROR', upstreamStatus: response.status }
    })
  }

  return await response.json() as T
}

/**
 * 取公众号 access_token（进程内按 appId 缓存到过期前 5 分钟）。
 * 关注/粉丝数等其他微信开放接口也必须走这里，重复自建获取会让旧 token 提前失效。
 */
export async function getWechatAccessToken(appId: string, appSecret: string): Promise<string> {
  const cached = cachedValue(tokenCache, appId)
  if (cached) return cached
  const pending = tokenPromises.get(appId)
  if (pending) return await pending

  const promise = (async () => {
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token')
    url.searchParams.set('grant_type', 'client_credential')
    url.searchParams.set('appid', appId)
    url.searchParams.set('secret', appSecret)
    const payload = await requestWechatJson<WechatTokenResponse>(url)
    if (!payload.access_token || payload.errcode) throw wechatApiError('access_token', payload)
    tokenCache.set(appId, {
      appId,
      value: payload.access_token,
      expiresAt: credentialExpiresAt(payload.expires_in)
    })
    return payload.access_token
  })()

  tokenPromises.set(appId, promise)
  try {
    return await promise
  } finally {
    tokenPromises.delete(appId)
  }
}

/** 微信侧报 token 失效（40001/42001）时丢掉本地缓存，下次调用重新获取。 */
export function invalidateWechatAccessToken(appId?: string): void {
  if (appId) {
    tokenCache.delete(appId)
    return
  }
  tokenCache.clear()
}

async function fetchJsApiTicket(appId: string, appSecret: string): Promise<string> {
  const cached = cachedValue(ticketCache, appId)
  if (cached) return cached
  const pending = ticketPromises.get(appId)
  if (pending) return await pending

  const promise = (async () => {
    const accessToken = await getWechatAccessToken(appId, appSecret)
    const url = new URL('https://api.weixin.qq.com/cgi-bin/ticket/getticket')
    url.searchParams.set('access_token', accessToken)
    url.searchParams.set('type', 'jsapi')
    const payload = await requestWechatJson<WechatTicketResponse>(url)
    if (!payload.ticket || payload.errcode) throw wechatApiError('jsapi_ticket', payload)
    ticketCache.set(appId, {
      appId,
      value: payload.ticket,
      expiresAt: credentialExpiresAt(payload.expires_in)
    })
    return payload.ticket
  })()

  ticketPromises.set(appId, promise)
  try {
    return await promise
  } finally {
    ticketPromises.delete(appId)
  }
}

export function normalizeWechatShareUrl(rawUrl: string, allowedHosts: readonly string[]): string {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw createError({ statusCode: 400, statusMessage: '分享页面地址无效' })
  }

  const allowed = new Set(allowedHosts.map(host => host.trim().toLowerCase()).filter(Boolean))
  if (
    url.protocol !== 'https:'
    || (url.port && url.port !== '443')
    || !allowed.has(url.hostname.toLowerCase())
    || url.username
    || url.password
  ) {
    throw createError({ statusCode: 400, statusMessage: '分享页面地址不受支持' })
  }
  url.hash = ''
  return url.toString()
}

export function buildWechatJsSdkSignature(
  ticket: string,
  nonceStr: string,
  timestamp: number,
  url: string
): string {
  const source = [
    `jsapi_ticket=${ticket}`,
    `noncestr=${nonceStr}`,
    `timestamp=${timestamp}`,
    `url=${url}`
  ].join('&')
  return createHash('sha1').update(source).digest('hex')
}

export async function createWechatJsSdkSignature(input: {
  appId: string
  appSecret: string
  url: string
}): Promise<WechatJsSdkSignature> {
  const nonceStr = randomBytes(16).toString('hex')
  const timestamp = Math.floor(Date.now() / 1000)
  const ticket = await fetchJsApiTicket(input.appId, input.appSecret)
  return {
    appId: input.appId,
    nonceStr,
    timestamp,
    signature: buildWechatJsSdkSignature(ticket, nonceStr, timestamp, input.url),
    url: input.url,
    jsApiList: [
      'updateAppMessageShareData',
      'updateTimelineShareData',
      'onMenuShareAppMessage',
      'onMenuShareTimeline'
    ]
  }
}

export function clearWechatShareCachesForTests(): void {
  tokenCache.clear()
  ticketCache.clear()
  tokenPromises.clear()
  ticketPromises.clear()
}
