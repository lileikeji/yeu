import { createError } from 'h3'
import { getWechatAccessToken, invalidateWechatAccessToken } from './share'

/**
 * 公众号账号级数据：目前只有粉丝总数。
 *
 * 微信 `/cgi-bin/user/get` 返回的 `total` 是公众号当前粉丝总数（关注-取关后的净值），
 * `count` 只是本次拉取到的 openid 条数（上限 10000），不能用它当粉丝数。
 */

interface WechatFansResponse {
  total?: number
  count?: number
  errcode?: number
  errmsg?: string
}

export interface WechatFansSummary {
  total: number
  fetchedAt: number
}

const CACHE_TTL_MS = 5 * 60_000
const TOKEN_INVALID_CODES = new Set([40001, 40014, 42001])

const fansCache = new Map<string, WechatFansSummary>()

function upstreamError(code: string, detail: Record<string, unknown> = {}): Error {
  return createError({
    statusCode: 502,
    statusMessage: '公众号粉丝数暂时不可用',
    data: { code, ...detail }
  })
}

export function parseWechatFansTotal(payload: WechatFansResponse): number {
  if (payload.errcode) {
    throw upstreamError('WECHAT_FANS_UPSTREAM_ERROR', {
      wechatErrorCode: Number(payload.errcode) || null
    })
  }
  const total = Number(payload.total)
  if (!Number.isFinite(total) || total < 0) {
    throw upstreamError('WECHAT_FANS_BAD_PAYLOAD')
  }
  return Math.trunc(total)
}

async function requestFansPayload(appId: string, appSecret: string): Promise<WechatFansResponse> {
  const accessToken = await getWechatAccessToken(appId, appSecret)
  const url = new URL('https://api.weixin.qq.com/cgi-bin/user/get')
  url.searchParams.set('access_token', accessToken)

  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000)
    })
  } catch {
    throw upstreamError('WECHAT_FANS_NETWORK_ERROR')
  }
  if (!response.ok) {
    throw upstreamError('WECHAT_FANS_HTTP_ERROR', { upstreamStatus: response.status })
  }
  return await response.json() as WechatFansResponse
}

/** 读公众号粉丝总数；进程内缓存 5 分钟，token 失效时自动重取一次。 */
export async function getWechatFansTotal(input: {
  appId: string
  appSecret: string
  now?: number
}): Promise<WechatFansSummary> {
  const now = input.now ?? Date.now()
  const cached = fansCache.get(input.appId)
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) return cached

  let payload = await requestFansPayload(input.appId, input.appSecret)
  if (payload.errcode && TOKEN_INVALID_CODES.has(Number(payload.errcode))) {
    invalidateWechatAccessToken(input.appId)
    payload = await requestFansPayload(input.appId, input.appSecret)
  }

  const summary: WechatFansSummary = {
    total: parseWechatFansTotal(payload),
    fetchedAt: now
  }
  fansCache.set(input.appId, summary)
  return summary
}

export function clearWechatFansCacheForTests(): void {
  fansCache.clear()
}
