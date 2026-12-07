import type { DatabaseClient } from '../../database/client'

/**
 * 人气奖现场投票只有十分钟，所有窗口都按「十分钟量级」定，别用小时级参数：
 * 一个两小时的作废窗口在这样的活动里等于永不生效。
 */
export const POPULARITY_CAPTCHA_IP_VOID_WINDOW_MS = 10 * 60 * 1000
export const POPULARITY_CAPTCHA_ENV_SWITCH_WINDOW_MS = 10 * 60 * 1000
export const POPULARITY_CAPTCHA_ENV_SWITCH_LIMIT = 2
/** 集中度窗口：近三分钟内单个选手吃掉全场六成以上的票就开始叫人机校验。 */
export const POPULARITY_CAPTCHA_TIDE_WINDOW_MS = 3 * 60 * 1000
export const POPULARITY_CAPTCHA_TIDE_MIN_VOTES = 10
export const POPULARITY_CAPTCHA_TIDE_SHARE = 0.6
/**
 * 同出口同选手的绝对量：十分钟内超过六票就不再免费。
 *
 * 这条不按占比算，因为占比可以被「顺手给别人也投几票」稀释掉——稀释只加票，
 * 不会让同一个出口对同一个选手的绝对票数变少。人群里一个宿舍、一个班级坐在
 * 一起投同一个人，六票是能自然出现的上限；第七票开始认得清验证码就能继续投，
 * 对真人只是三秒，对脚本则要买打码。
 */
export const POPULARITY_CAPTCHA_IP_SINGER_WINDOW_MS = 10 * 60 * 1000
export const POPULARITY_CAPTCHA_IP_SINGER_LIMIT = 6

export interface PopularityCaptchaNeed {
  required: boolean
  reasons: string[]
}

/**
 * 免关注通道的人机校验只在「已经出现异常迹象」时才叫出来，正常观众不打扰。
 *
 * 判据分两类，都不看本票的自称字段（脚本每票都能换新设备、新环境、新指纹）：
 *   1. 历史痕迹——该设备已被判定、该出口近十分钟出过作废票、该设备反复换环境；
 *   2. 票流形状——近三分钟内同一个选手吃掉全场六成以上的票，说明有人在灌，
 *      而被灌的那个人恰恰就是刷票目标，把校验压在他身上最划算；
 *   3. 绝对量——十分钟内同一个出口对同一个选手投了六票以上。这条专治「把目标
 *      票数稀释到六成以下」的绕法：多给几个人投票只会加大分母，不会减少同一个
 *      出口落在同一选手上的绝对票数。
 *
 * 十分钟窗口下第三条是唯一能在活动结束前真正起作用的规则：前两条要靠巡检
 * 出结论，而巡检本身要攒够一批票，二十分钟的活动往往等不到判定。
 */
export function evaluatePopularityCaptchaNeed(
  client: DatabaseClient,
  eventId: string,
  input: { deviceHash: string, ipHash: string | null, singerId?: string, now: number }
): PopularityCaptchaNeed {
  const sqlite = client.sqlite
  const reasons: string[] = []

  const deviceConvict = sqlite.prepare(
    `SELECT count(*) AS n FROM competition_popularity_ballots
     WHERE event_id = ? AND device_hash = ?
       AND (quarantined = 1 OR (voided = 1 AND COALESCE(voided_reason, '') != 'voter_cancel'))`
  ).get(eventId, input.deviceHash) as { n: number } | undefined
  if (Number(deviceConvict?.n ?? 0) > 0) reasons.push('本设备已有被判定的票')

  if (input.ipHash) {
    const ipConvict = sqlite.prepare(
      `SELECT count(*) AS n FROM competition_popularity_ballots
       WHERE event_id = ? AND ip_hash = ?
         AND voided = 1 AND COALESCE(voided_reason, '') != 'voter_cancel'
         AND created_at >= ?`
    ).get(eventId, input.ipHash, input.now - POPULARITY_CAPTCHA_IP_VOID_WINDOW_MS) as { n: number } | undefined
    if (Number(ipConvict?.n ?? 0) > 0) reasons.push('该出口近期出现作废票')
  }

  const envSwitch = sqlite.prepare(
    `SELECT count(DISTINCT env_hash) AS n FROM competition_popularity_ballots
     WHERE event_id = ? AND device_hash = ? AND created_at >= ? AND env_hash IS NOT NULL`
  ).get(eventId, input.deviceHash, input.now - POPULARITY_CAPTCHA_ENV_SWITCH_WINDOW_MS) as { n: number } | undefined
  if (Number(envSwitch?.n ?? 0) >= POPULARITY_CAPTCHA_ENV_SWITCH_LIMIT) reasons.push('同一设备反复更换环境')

  if (input.singerId && input.ipHash) {
    const outletSinger = sqlite.prepare(
      `SELECT count(*) AS n FROM competition_popularity_ballots
       WHERE event_id = ? AND ip_hash = ? AND singer_id = ? AND voided = 0 AND created_at >= ?`
    ).get(
      eventId,
      input.ipHash,
      input.singerId,
      input.now - POPULARITY_CAPTCHA_IP_SINGER_WINDOW_MS
    ) as { n: number } | undefined
    if (Number(outletSinger?.n ?? 0) >= POPULARITY_CAPTCHA_IP_SINGER_LIMIT) {
      reasons.push('同一出口集中投同一选手')
    }
  }

  if (input.singerId) {
    const tide = sqlite.prepare(
      `SELECT
         count(*) AS total,
         sum(CASE WHEN singer_id = ? THEN 1 ELSE 0 END) AS focused,
         sum(CASE WHEN singer_id = ? AND voided = 0 THEN 1 ELSE 0 END) AS focused_alive
       FROM competition_popularity_ballots
       WHERE event_id = ? AND created_at >= ?`
    ).get(input.singerId, input.singerId, eventId, input.now - POPULARITY_CAPTCHA_TIDE_WINDOW_MS) as
      { total: number, focused: number, focused_alive: number } | undefined
    const total = Number(tide?.total ?? 0)
    const focused = Number(tide?.focused_alive ?? 0)
    if (focused >= POPULARITY_CAPTCHA_TIDE_MIN_VOTES && total > 0 && focused / total >= POPULARITY_CAPTCHA_TIDE_SHARE) {
      reasons.push('该选手票流高度集中')
    }
  }

  return { required: reasons.length > 0, reasons }
}

/**
 * 列出当前出口或全场票流已触发人机校验的选手 ID，供 GET /state 与撤回响应提前下发给前端，
 * 让普通观众点击时直接弹出图形验证码，不必先盲打一次 403 CAPTCHA_REQUIRED。
 */
export function listPopularityCaptchaSingerIds(
  client: DatabaseClient,
  eventId: string,
  input: { ipHash: string | null, now: number }
): string[] {
  const sqlite = client.sqlite
  const singerIds = new Set<string>()

  if (input.ipHash) {
    const outletRows = sqlite.prepare(
      `SELECT singer_id AS singerId
       FROM competition_popularity_ballots
       WHERE event_id = ? AND ip_hash = ? AND voided = 0 AND created_at >= ?
       GROUP BY singer_id
       HAVING count(*) >= ?`
    ).all(
      eventId,
      input.ipHash,
      input.now - POPULARITY_CAPTCHA_IP_SINGER_WINDOW_MS,
      POPULARITY_CAPTCHA_IP_SINGER_LIMIT
    ) as Array<{ singerId: string }>
    for (const row of outletRows) {
      if (row.singerId) singerIds.add(row.singerId)
    }
  }

  const tideWindowStart = input.now - POPULARITY_CAPTCHA_TIDE_WINDOW_MS
  const totalRow = sqlite.prepare(
    `SELECT count(*) AS total FROM competition_popularity_ballots
     WHERE event_id = ? AND created_at >= ?`
  ).get(eventId, tideWindowStart) as { total: number } | undefined
  const total = Number(totalRow?.total ?? 0)
  if (total > 0) {
    const singerRows = sqlite.prepare(
      `SELECT singer_id AS singerId, count(*) AS focused
       FROM competition_popularity_ballots
       WHERE event_id = ? AND voided = 0 AND created_at >= ?
       GROUP BY singer_id
       HAVING count(*) >= ?`
    ).all(eventId, tideWindowStart, POPULARITY_CAPTCHA_TIDE_MIN_VOTES) as Array<{ singerId: string, focused: number }>
    for (const row of singerRows) {
      if (row.singerId && Number(row.focused) / total >= POPULARITY_CAPTCHA_TIDE_SHARE) {
        singerIds.add(row.singerId)
      }
    }
  }

  return Array.from(singerIds)
}
