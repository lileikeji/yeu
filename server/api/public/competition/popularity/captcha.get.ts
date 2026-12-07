import { createCaptchaChallenge } from '../../../../utils/captcha'
import { getClientIpAddress } from '../../../../utils/client-ip'
import { resolvePopularityCaptchaScope } from '../../../../utils/competition-popularity'
import { assertRateLimit } from '../../../../utils/rate-limit'
import { assertTrustedOrigin, getSecurityConfig } from '../../../../utils/security'
import { setHeader } from 'h3'

/**
 * 人气奖投票专用图形验证码。
 *
 * 与 `/api/auth/captcha`（注册反撞库，30 次/小时/IP）分开是必须的：
 * 开票瞬间整场观众在同一个校园网出口后面，按 IP 计 30 次/小时的额度
 * 会让第 31 个人之后全部 429。这里按「一个出口最多六千次/十分钟」放行，
 * 单人一票只拉一张，实际占用远低于额度。
 *
 * 限流走进程内存（不传 client），验证码本身也不落库：全场两千人一起投票
 * 时这条路径完全不产生 SQLite 写入。优先绑定签名设备 Cookie，避免校园网多 IP 漂移误杀。
 */
export default defineEventHandler((event) => {
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'CDN-Cache-Control', 'no-store')
  assertTrustedOrigin(event)
  const ip = getClientIpAddress(event)
  assertRateLimit(event, `popularity-captcha-ip:${ip}`, 6000, 10 * 60 * 1000)
  const security = getSecurityConfig(event)
  const scope = resolvePopularityCaptchaScope(event, security.secret, ip)
  return createCaptchaChallenge(scope ? { scope } : undefined)
})
