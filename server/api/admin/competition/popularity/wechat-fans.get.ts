import { useAdminRequest } from '../../../../utils/http'
import { getWechatFansTotal } from '../../../../modules/wechat/account-stats'

/**
 * 公众号粉丝总数（后台「投票页访问」面板用）。
 *
 * 只返回聚合数字，不返回 AppID/AppSecret；未配置的号位直接标 configured=false。
 * 站点自己的 follows 表只统计「本次投票扫码关注」的去重人数，粉丝总数只有微信侧知道。
 */

interface WechatFansAccountResult {
  slot: 'primary' | 'alt'
  appIdHint: string
  configured: boolean
  total: number | null
  fetchedAt: number | null
  error: string | null
  wechatErrorCode: number | null
}

function maskAppId(appId: string): string {
  if (appId.length <= 8) return appId
  return `${appId.slice(0, 6)}…${appId.slice(-4)}`
}

function readAccount(runtime: Record<string, unknown>, slot: 'primary' | 'alt'): { appId: string, appSecret: string } {
  const idKey = slot === 'primary' ? 'wechatMpAppId' : 'wechatMpAltAppId'
  const secretKey = slot === 'primary' ? 'wechatMpAppSecret' : 'wechatMpAltAppSecret'
  const envKey = slot === 'primary' ? 'WECHAT_MP_APP_ID' : 'WECHAT_MP_ALT_APP_ID'
  const envSecretKey = slot === 'primary' ? 'WECHAT_MP_APP_SECRET' : 'WECHAT_MP_ALT_APP_SECRET'
  const appId = String(runtime[idKey] || process.env[envKey] || '').trim()
  const appSecret = String(runtime[secretKey] || process.env[envSecretKey] || '').trim()
  return { appId, appSecret }
}

export default defineEventHandler(async (event) => {
  useAdminRequest(event)
  const runtime = useRuntimeConfig(event) as Record<string, unknown>

  const accounts: WechatFansAccountResult[] = []
  for (const slot of ['primary', 'alt'] as const) {
    const { appId, appSecret } = readAccount(runtime, slot)
    const configured = Boolean(appId && appSecret)
    const result: WechatFansAccountResult = {
      slot,
      appIdHint: appId ? maskAppId(appId) : '',
      configured,
      total: null,
      fetchedAt: null,
      error: null,
      wechatErrorCode: null
    }
    if (configured) {
      try {
        const summary = await getWechatFansTotal({ appId, appSecret })
        result.total = summary.total
        result.fetchedAt = summary.fetchedAt
      } catch (error) {
        const data = (error as { data?: { code?: unknown, wechatErrorCode?: unknown } }).data
        result.error = typeof data?.code === 'string' ? data.code : 'WECHAT_FANS_UNAVAILABLE'
        const upstreamCode = Number(data?.wechatErrorCode)
        result.wechatErrorCode = Number.isFinite(upstreamCode) && upstreamCode > 0 ? upstreamCode : null
      }
    }
    accounts.push(result)
  }

  return { accounts }
})
