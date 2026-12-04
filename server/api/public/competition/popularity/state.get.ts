import { competitionPopularityStateQuerySchema } from '../../../../../shared/schemas/server'
import {
  ensureCompetitionEvent,
  findMusicAssociationContent,
  getPopularityPublicState,
  getPopularitySettings
} from '../../../../modules/competition/service'
import { useAppDatabase } from '../../../../utils/database'
import {
  detectAutomatedPopularityAgent,
  issuePopularityPageTicket,
  popularityIpHash,
  resolvePopularityDevice,
  verifyPopularityToken,
  verifyPopularityWechatTicket
} from '../../../../utils/competition-popularity'
import { assertRateLimit } from '../../../../utils/rate-limit'
import { evaluatePopularityCaptchaNeed, listPopularityCaptchaSingerIds } from '../../../../modules/competition/popularity-captcha'
import { getSecurityConfig, assertTrustedOrigin } from '../../../../utils/security'
import { parseQuery } from '../../../../utils/validation'
import { getClientIpAddress } from '../../../../utils/client-ip'
import { getHeader, setHeader } from 'h3'

export default defineEventHandler((event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'CDN-Cache-Control', 'no-store')
  assertTrustedOrigin(event)
  if (detectAutomatedPopularityAgent(getHeader(event, 'user-agent') || '') === 'BOT_USER_AGENT') {
    throw createError({
      statusCode: 403,
      message: '请在微信或手机浏览器中打开投票页面',
      data: { code: 'POPULARITY_SCRIPT_BLOCKED', blockCode: 'BOT_USER_AGENT', message: '请在微信或手机浏览器中打开投票页面' }
    })
  }
  const client = useAppDatabase(event)
  const ip = getClientIpAddress(event)
  // 开票瞬间整场观众会一起打开投票页，校园网 NAT 后同一出口 IP 的并发很高；
  // 领票是幂等只读操作，走进程内存计数避免高峰 SQLite 锁竞争，不承担防刷职责。
  assertRateLimit(event, `popularity-state:${ip}`, 3600, 60_000)

  const query = parseQuery(event, competitionPopularityStateQuerySchema)
  const security = getSecurityConfig(event)
  const contentId = findMusicAssociationContent(client).id
  const eventRow = ensureCompetitionEvent(client, contentId)
  const settings = getPopularitySettings(client, eventRow.id)

  // 无状态 SSR 壳模式：不读 cookie/ip/设备、不签发私人票据，允许 CDN 短暂缓存减轻开票并发回源。
  if (query.seed === '1' && !query.vt && !query.t && !query.d) {
    setHeader(event, 'Cache-Control', 'public, max-age=15, s-maxage=30')
    setHeader(event, 'CDN-Cache-Control', 'public, max-age=30, stale-while-revalidate=120')
    const state = getPopularityPublicState(client, eventRow.id, '', {
      wechatVerified: false,
      requiresWechatTicket: settings.authMode === 'wechat_mp',
      requiresQrScan: settings.authMode === 'device_strict'
    })
    return { ...state }
  }

  if (query.vt) {
    const wechatTicket = verifyPopularityWechatTicket(security.secret, query.vt)
    if (!wechatTicket || wechatTicket.eventId !== eventRow.id) {
      throw createError({
        statusCode: 403,
        message: '你的专属投票链接已过期或无效，请回公众号重新回复大屏口令领取',
        data: {
          code: 'POPULARITY_WECHAT_TICKET_INVALID',
          message: '你的专属投票链接已过期或无效，请回公众号重新回复大屏口令领取'
        }
      })
    }
    const identity = resolvePopularityDevice(
      event,
      security.secret,
      security.secureCookies,
      eventRow.id,
      query.d
    )
    const state = getPopularityPublicState(client, eventRow.id, identity.deviceHash, {
      wechatVerified: true,
      openIdHash: wechatTicket.openIdHash,
      requiresWechatTicket: false
    })
    const pageTicket = issuePopularityPageTicket(
      security.secret,
      eventRow.id,
      wechatTicket.openIdHash,
      state.revision
    )
    return { ...state, deviceToken: identity.token, pageTicket }
  }

  if (settings.authMode === 'wechat_mp') {
    const state = getPopularityPublicState(client, eventRow.id, '', {
      wechatVerified: false,
      requiresWechatTicket: true
    })
    return { ...state }
  }

  if (settings.authMode === 'hybrid') {
    const identity = resolvePopularityDevice(
      event,
      security.secret,
      security.secureCookies,
      eventRow.id,
      query.d
    )
    const state = getPopularityPublicState(client, eventRow.id, identity.deviceHash, {
      wechatVerified: false,
      requiresWechatTicket: false,
      requiresQrScan: false
    })
    const pageTicket = issuePopularityPageTicket(
      security.secret,
      eventRow.id,
      identity.deviceHash,
      state.revision
    )
    // 免关注通道的人机校验只在有历史证据时叫出来，正常观众不打扰。
    // 开关读后台设置，运维侧 NUXT_POPULARITY_CAPTCHA=off 仍可整体压掉。
    const stateNow = Date.now()
    const stateIpHash = ip === 'unknown' ? null : popularityIpHash(security.secret, ip)
    const checkCaptcha = settings.captchaEnabled && process.env.NUXT_POPULARITY_CAPTCHA !== 'off'
    const captchaRequired = checkCaptcha
      && evaluatePopularityCaptchaNeed(client, eventRow.id, {
        deviceHash: identity.deviceHash,
        ipHash: stateIpHash,
        now: stateNow
      }).required
    const captchaSingerIds = checkCaptcha
      ? listPopularityCaptchaSingerIds(client, eventRow.id, { ipHash: stateIpHash, now: stateNow })
      : []
    return {
      ...state,
      deviceToken: identity.token,
      pageTicket,
      ...(captchaRequired ? { captchaRequired } : {}),
      ...(captchaSingerIds.length > 0 ? { captchaSingerIds } : {})
    }
  }

  const payload = query.t ? verifyPopularityToken(security.secret, query.t) : null
  if (!payload || payload.eventId !== eventRow.id) {
    const state = getPopularityPublicState(client, eventRow.id, '', {
      wechatVerified: false,
      requiresWechatTicket: false,
      requiresQrScan: true
    })
    return { ...state }
  }

  const identity = resolvePopularityDevice(
    event,
    security.secret,
    security.secureCookies,
    eventRow.id,
    query.d
  )
  const state = getPopularityPublicState(client, eventRow.id, identity.deviceHash, {
    wechatVerified: false,
    requiresWechatTicket: false
  })
  const pageTicket = issuePopularityPageTicket(
    security.secret,
    eventRow.id,
    identity.deviceHash,
    state.revision
  )
  return { ...state, deviceToken: identity.token, pageTicket }
})
