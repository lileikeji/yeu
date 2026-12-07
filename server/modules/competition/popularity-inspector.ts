import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import type { DatabaseClient } from '../../database/client'
import {
  competitionEvents,
  competitionPopularityBallots,
  competitionPopularityInspections,
  competitionPopularityVoteLogs
} from '../../database/schema'
import type {
  CompetitionPopularityInspectionItem,
  CompetitionPopularityMemoryEntry
} from '../../../shared/types'
import { chatCompletionsUrl, insightConfigFromValues, type CompetitionInsightConfig } from './insight'
import {
  computePopularityGuardReport,
  invalidatePopularityGuardReportCache,
  POPULARITY_AUTO_BATCH_SIZE,
  POPULARITY_FAST_INSPECTION_COOLDOWN_MS
} from './popularity-guard'
import { ensurePopularityInspectionJob } from './popularity-inspection-jobs'
import { ensurePopularitySettings } from './service'

export type PopularityInspectionMode = 'auto-batch' | 'manual-batch' | 'single-log' | 'singer-focus'

export interface PopularityInspectionDigest {
  event: string
  mode: PopularityInspectionMode
  seqRange: { fromSeq: number, toSeq: number }
  targetSinger: string | null
  targetSeq: number | null
  candidateOverview: Array<{
    name: string
    validVotes: number
    voidedVotes: number
    estimatedBrushVotes: number
    estimatedRealVotes: number
  }>
  rollingMemory: Array<{
    mode: string
    fromSeq: number
    toSeq: number
    verdict: string
    estimatedBrushInBatch: number
    memoryNote: string
  }>
  /** 出口聚合：每个 ip 标签的日志条数与互不相同的浏览器指纹数（区分共用出口与刷票簇）。 */
  egress?: Array<{
    ip: string
    logs: number
    distinctFps: number
    /** 画像窗口内该出口的累计日志条数：慢速脚本单批只看得到 1 条，必须看整段。 */
    windowLogs?: number
    /** 画像窗口内该出口出现过的不同指纹数。 */
    windowDistinctFps?: number
    /** 画像窗口内该出口相邻两票的间隔变异系数，越接近 0 越机械。 */
    windowIntervalCv?: number | null
    /** 画像窗口内该出口投给同一选手的最大占比 0-1。 */
    windowTopSingerShare?: number
    /** 命中「同出口换指纹慢速注水」：windowLogs/windowDistinctFps/CV/占比同时越线。 */
    driftSuspected?: boolean
  }>
  /**
   * 批级模式：同一出口在同一批里密集投同一人，且设备与指纹全部互不相同、间隔等距。
   * 这是「每票换一身新皮」的直接签名，也是模型逐条列举最容易漏标的地方 ——
   * 2026-11-29 线上 20 条一批时模型每批漏 1-2 条，累计留下 45 张有效票。
   */
  batchDrift?: Array<{
    ip: string
    singer: string
    logs: number
    intervalCv: number | null
    distinctDevices: number
    distinctFps: number
  }>
  logs: Array<{
    seq: number
    at: string
    /** 原始毫秒时间戳：at 只是给人看的本地时间字符串，跨日志聚类必须用它。 */
    atMs: number
    action: string
    blockCode: string | null
    singer: string
    prevSinger: string | null
    dwellMs: number | null
    cookiePresent: boolean
    ua: string
    device: string
    /** 设备哈希原值：只有它能在内部判「是不是同一台设备」，device 短标签会因截断撞车。 */
    deviceKey: string | null
    ip: string | null
    env: string | null
    fp: string | null
    qr: string | null
    score: number
    status: 'valid' | 'quarantined' | 'voided' | 'cancelled' | 'blocked'
    wechatVerified: boolean
    adminProtected: boolean
    /** 同一 ip 标签在前后 60 秒内的日志条数：>=5 才算「真爆发」，孤立 1 条不是。 */
    ipBurst: number
    /** 距同一 ip 上一条日志的间隔毫秒（该 ip 首条为 null）。 */
    ipGapMs: number | null
    reasons: string[]
  }>
}

export interface PopularityInspectionParsedResult {
  verdict: 'clean' | 'watch' | 'suspect'
  confidence: number
  estimatedBrushCount: number
  headline: string
  findings: string[]
  flaggedSeqs: number[]
  releaseSeqs: number[]
  memoryNote: string
}

const MAX_LOGS_IN_PROMPT = 35
const MAX_FINDINGS = 6
const MAX_TEXT_LEN = 180
/** 「爆发」判定窗口：同一出口在这个窗口内的日志条数才算同一片机器洪流。 */
export const POPULARITY_IP_BURST_WINDOW_MS = 60_000
/** 窗口内至少这么多条同出口日志才算爆发；单条是真人，两条起就可能是换设备连投。 */
export const POPULARITY_IP_BURST_MIN_LOGS = 2
/** 同一选手在窗口内的爆发条数：代理池刷票每个出口只出现一次，靠这条轴才抓得住。 */
export const POPULARITY_SINGER_BURST_MIN_LOGS = 3
/** 孤立票要自动作废，自身分数必须硬到这一档，否则交人工。 */
export const POPULARITY_SOLO_VOID_SCORE_FLOOR = 80
/**
 * 票龄强制巡检：未检日志里最老那条超过这个年龄就必须进巡检，不再等攒满一批。
 *
 * 2026-11-29 线上实测：脚本改成 50 秒一票、每票换全新设备与指纹后，pendingCount 永远只有 1，
 * 「满 20 条才触发」这条门槛把巡检彻底卡住；尾巴只能靠 sweeper 插件补扫，而插件一个
 * NUXT_POPULARITY_INSPECTION_SWEEP=0 就能静默关掉。慢速注水因此可以一直不进入任何巡检。
 */
export const POPULARITY_MAX_PENDING_AGE_MS = 120_000
/** 出口全域画像窗口：单批只有一两条时，只有整段累计才看得出「同一出口换着指纹慢速注水」。 */
export const POPULARITY_EGRESS_PROFILE_WINDOW_MS = 2 * 60 * 60_000
/** 同一出口在画像窗口内累计这么多条，且指纹也这么多，才谈得上「换指纹注水」。 */
export const POPULARITY_EGRESS_DRIFT_MIN_LOGS = 40
export const POPULARITY_EGRESS_DRIFT_MIN_FPS = 30
/** 间隔变异系数低于这个值说明节奏机械；真人投票的 CV 通常远大于 0.4。 */
export const POPULARITY_EGRESS_DRIFT_MAX_CV = 0.18
/** 同一出口在窗口内投给单一选手的占比达到这个下限，才算「集中灌同一个人」。 */
export const POPULARITY_EGRESS_DRIFT_MIN_SINGER_SHARE = 0.8
/** 批级模式：同一批里同一出口投同一人至少这么多条，才谈得上「批内成模式」。 */
export const POPULARITY_BATCH_MODE_MIN_LOGS = 8
/** 批级模式的间隔变异系数上限：慢速脚本 40–60 秒一票时 CV 通常在 0.2 以内。 */
export const POPULARITY_BATCH_MODE_MAX_CV = 0.25
/**
 * 批级模式还必须落在「不像人」的停留时间上。下课集中扫码时，同一出口（校园网 NAT）
 * 十几个学生各用各的手机投同一个人，设备与指纹同样是全不相同的，间隔也可能很规整
 * ——2026-11-29 校园网仿真里 20 票 / 28 秒间隔的 CV 只有 0.20，单靠「换皮 + 等距」
 * 会把真实学生整批作废。真人在投票页要停留十几二十秒，脚本只有 3–6 秒。
 */
export const POPULARITY_BATCH_MODE_MAX_MEDIAN_DWELL_MS = 7_000
/** 批内任何一条的停留超过这个值，就不再按机器批处理：真人里总有人慢慢挑歌。 */
export const POPULARITY_BATCH_MODE_MAX_DWELL_MS = 12_000
/** 孤立票豁免的最低批容量：批内只有一两条时「无邻居」是必然结论，不是清白证据。 */
export const POPULARITY_SOLO_MIN_BATCH_LOGS = 3

export const POPULARITY_INSPECTOR_PROMPT = `你是仰恩大学歌手大赛人气奖投票的风控日志巡检与自动执法员。
输入包含：
1. candidateOverview：各选手当前有效票数与预估刷票数；
2. rollingMemory：之前各个巡检批次留下的跨批次记忆（历史 ip/env/qr 聚集特征与异常倾向）；
3. logs：本次待检的投票/改票/拦截日志（每条带 seq 序号、时间、动作、当前 status[valid/quarantined/voided/cancelled/blocked]、wechatVerified、adminProtected、停留 dwellMs、cookiePresent、ua、来源 IP 明文、脱敏短标签 device/env/fp/qr、规则分与命中原因）；
4. egress：按 IP 聚合的出口画像 —— logs/distinctFps 是本批条数与指纹数；windowLogs/windowDistinctFps/windowIntervalCv/windowTopSingerShare 是该出口近两小时的累计条数、累计指纹数、相邻两票间隔的变异系数、投给单一选手的最大占比；driftSuspected=true 表示系统已判定这是「同一出口换着指纹慢速注水」。
5. batchDrift：本批内部的同出口同选手模式 —— 某出口在本批里对同一选手连投至少 8 条、相邻间隔变异系数不超过 0.25、设备与指纹全部互不相同，且每条停留都不超过 12 秒（中位数不超过 7 秒），系统才会把它列出来。这是「每票换一身新皮、还懒得在页面上停留」的硬签名。校园网下课集中扫码同样满足「同出口 + 同选手 + 设备全不同」，唯一挡下来的是停留时间——所以 batchDrift 为空不代表这批干净，只是还不足以硬判。

你的职责（系统已开启自动执法，你的 flaggedSeqs 与 releaseSeqs 会直接执行数据库作废与放行）：
- 结合 rollingMemory 与本批 logs 判断是否存在刷票（同 IP/同 fp 跨设备切号、fp 缺失且同 env_xxx 切设备、等距节拍、缺少 Fetch 元数据、dwellMs 极短且无 cookie、同码段集中灌票、跨批次慢速注水）。
- 手机微信端同款机型（如 iPhone、华为/鸿蒙、主流安卓）的 env_xxx（Screen/UA/TZ）会大量碰撞：只要两条日志的 fp_xxx 非空且互不相同，就是不同真实手机，严禁仅凭 env_xxx 相同判刷票或写入 flaggedSeqs；只有同一 fp_xxx 跨设备反复出现，或 fp 缺失且同 env_xxx 切号，才算同机切号证据。
- 校园网、礼堂 WiFi 会把整场观众 NAT 到极少数公网 IP：同一个 IP 下出现大量互不相同的 fp、不同 ua、自然起伏的间隔，属于现场观众正常投票，不得仅凭「同 IP 集中投同一人」判刷票；真正的刷票簇特征是同一 fp 反复出现、间隔等距、dwellMs 极短。
- 开票瞬间几百人同投一位是正常的现场行为，logs 里的爆发类理由只算弱信号，不能单独作为作废依据。
- 慢速注水看的是出口画像而不是单票：egress 里 windowLogs 很大、windowDistinctFps 也很大（每票都换指纹）、windowIntervalCv 小于 0.18（节奏机械）、windowTopSingerShare 接近 1，同时这条票自身 device/env/fp 都是新值时，属于「同一出口换着指纹喂同一个人」，应当填入 flaggedSeqs。校园网现场观众的 windowLogs 也会大，但他们的 windowIntervalCv 会明显更高、间隔忽长忽短，且 windowTopSingerShare 不会长期贴着 1。
- batchDrift 非空说明系统已经确认「本批就是同一出口同一人的机械连投」，此时作废范围由系统按模式补齐，你不必也不可能逐条列全：只要 verdict 判 suspect 并说明该模式，引擎会把该出口该选手在本批里的日志全部作废。判 suspect 时不要为了「保守」而把整批写成 clean —— 那会让系统失去确定性执法的入口。
- 若赛事开启混合模式，wechatVerified=true 的单用户合规享有多票权益且允许把多票投给同一选手，勿将同一微信用户连续多票误判为刷票；应重点稽查 wechatVerified=false 的免关注异常簇（如切无痕/飞行模式换 IP 批量灌第一票）。
- 对确认刷票（且 adminProtected=false）的 seq 填入 flaggedSeqs，系统将直接自动作废其对应选票（voided=1）；对 adminProtected=true（管理员人工复核放行）不要重复标入 flaggedSeqs。
- 对本批处于 status='quarantined'（实时冻结待审）但核验为正常观众的选票（例如 wechatVerified=true 且停顿自然、无同环境重复切号），填入 releaseSeqs，系统将自动解除冻结放行计票。
- status='cancelled' 表示用户主动撤回选票（voter_cancel），同一设备撤回后再次投票属于正常改选，不得仅因撤回重投而判刷票；blockCode='CAPTCHA_REQUIRED' 仅代表前置触发图形验证码，不构成独立刷票定罪证据。
- 输出直白短句，写清 seq 序号、选手姓名、数字（票数、毫秒、IP 明文，必要时附 dev_/env_ 标签），禁用「闭环/赋能/全方位/深度/值得关注/综合来看/呈现出/彰显」等空话。
- memoryNote 用 1-2 句（不超过 140 字）提炼本批可留给下一批巡检记住的关键线索，只写客观观察事实（如某 IP/fp 出现频次与特征），禁止写入「已作废」「已冻结」等未确认的执法结论，避免误导后续批次。

输出严格 JSON：
{
  "verdict": "clean | watch | suspect",
  "confidence": 0-100 的整数,
  "estimatedBrushCount": 0-logs.length 的整数,
  "headline": "不超过 40 字的一句话结论",
  "findings": ["1-5 条短句核查发现，写清 seq 与人名/标签"],
  "flaggedSeqs": [确认刷票、应直接作废的日志 seq 整数数组],
  "releaseSeqs": [复核正常、应解除冻结放行的日志 seq 整数数组],
  "memoryNote": "不超过 140 字的跨批次记忆摘要"
}
只输出 JSON，不要 markdown 包裹或多余解释。`

function shortLabel(prefix: string, hash: string | null | undefined): string | null {
  if (!hash) return null
  return `${prefix}_${hash.slice(0, 6)}`
}

export function inspectorConfigFromValues(runtime: Record<string, unknown>): CompetitionInsightConfig | null {
  return insightConfigFromValues(runtime)
}

export function parsePopularityInspectionOutput(
  text: string,
  allowedSeqs: Set<number>,
  maxBrushCount: number
): PopularityInspectionParsedResult | null {
  const raw = (text || '').trim()
  if (!raw) return null
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  const candidate = fenced?.[1]?.trim() || (start >= 0 && end > start ? raw.slice(start, end + 1) : '')
  if (!candidate) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const rec = parsed as Record<string, unknown>

  const headline = typeof rec.headline === 'string' ? rec.headline.trim().slice(0, MAX_TEXT_LEN) : ''
  if (!headline) return null

  const verdictRaw = typeof rec.verdict === 'string' ? rec.verdict.trim().toLowerCase() : 'watch'
  const verdict: PopularityInspectionParsedResult['verdict']
    = verdictRaw === 'clean' || verdictRaw === 'suspect' ? verdictRaw : 'watch'

  const confRaw = Number(rec.confidence)
  const confidence = Number.isFinite(confRaw) ? Math.min(100, Math.max(0, Math.round(confRaw))) : 60

  const brushRaw = Number(rec.estimatedBrushCount)
  const estimatedBrushCount = Number.isFinite(brushRaw)
    ? Math.min(maxBrushCount, Math.max(0, Math.round(brushRaw)))
    : 0

  const findings = Array.isArray(rec.findings)
    ? rec.findings
        .filter((item): item is string => typeof item === 'string')
        .map(item => item.trim().slice(0, MAX_TEXT_LEN))
        .filter(Boolean)
        .slice(0, MAX_FINDINGS)
    : []

  const flaggedSeqs = Array.isArray(rec.flaggedSeqs)
    ? Array.from(new Set(
        rec.flaggedSeqs
          .map(item => Number(item))
          .filter(num => Number.isInteger(num) && allowedSeqs.has(num))
      )).slice(0, MAX_LOGS_IN_PROMPT)
    : []

  const flaggedSet = new Set(flaggedSeqs)
  const releaseSeqs = Array.isArray(rec.releaseSeqs)
    ? Array.from(new Set(
        rec.releaseSeqs
          .map(item => Number(item))
          .filter(num => Number.isInteger(num) && allowedSeqs.has(num) && !flaggedSet.has(num))
      )).slice(0, MAX_LOGS_IN_PROMPT)
    : []

  const memoryNote = typeof rec.memoryNote === 'string'
    ? rec.memoryNote.trim().slice(0, MAX_TEXT_LEN)
    : ''

  return {
    verdict,
    confidence,
    estimatedBrushCount,
    headline,
    findings,
    flaggedSeqs,
    releaseSeqs,
    memoryNote
  }
}

export async function requestPopularityInspection(
  config: CompetitionInsightConfig,
  digest: PopularityInspectionDigest,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<PopularityInspectionParsedResult | null> {
  const doFetch = options.fetchImpl ?? fetch
  const url = chatCompletionsUrl(config.baseUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeoutMs)
  const allowedSeqs = new Set(digest.logs.map(l => l.seq))
  try {
    const response = await doFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'authorization': `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: POPULARITY_INSPECTOR_PROMPT },
          { role: 'user', content: JSON.stringify(digest) }
        ]
      }),
      signal: controller.signal
    })
    if (!response.ok) return null
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    return parsePopularityInspectionOutput(
      payload.choices?.[0]?.message?.content ?? '',
      allowedSeqs,
      digest.logs.length
    )
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export interface RunPopularityInspectionInput {
  mode: PopularityInspectionMode
  triggerSource: 'auto' | 'manual'
  adminId: string | null
  fromSeq?: number
  toSeq?: number
  logId?: string
  singerId?: string
}

export interface PreparedPopularityInspection {
  fromSeq: number
  toSeq: number
  targetLogId: string | null
  targetSingerId: string | null
  logCount: number
  digest: PopularityInspectionDigest
}

export function preparePopularityInspection(
  client: DatabaseClient,
  eventId: string,
  input: RunPopularityInspectionInput
): PreparedPopularityInspection | null {
  const eventRow = client.db.select({ title: competitionEvents.title })
    .from(competitionEvents)
    .where(eq(competitionEvents.id, eventId))
    .get()
  const report = computePopularityGuardReport(client, eventId, {
    limit: 20,
    allowStaleMs: input.triggerSource === 'auto' ? 3_000 : 0
  })
  const singerNameById = new Map(report.singerEstimates.map(s => [s.singerId, s.name]))

  let targetLogId: string | null = null
  let targetSingerId: string | null = null
  let targetSeq: number | null = null
  let selectedRows: Array<typeof competitionPopularityVoteLogs.$inferSelect>

  if (input.mode === 'single-log' && input.logId) {
    const target = client.db.select().from(competitionPopularityVoteLogs)
      .where(and(
        eq(competitionPopularityVoteLogs.eventId, eventId),
        eq(competitionPopularityVoteLogs.id, input.logId)
      ))
      .get()
    if (!target) return null
    targetLogId = target.id
    targetSingerId = target.singerId
    targetSeq = Number(target.seq)
    const minSeq = Math.max(1, targetSeq - 5)
    const maxSeq = targetSeq + 5
    selectedRows = client.db.select().from(competitionPopularityVoteLogs)
      .where(and(
        eq(competitionPopularityVoteLogs.eventId, eventId),
        gte(competitionPopularityVoteLogs.seq, minSeq),
        lte(competitionPopularityVoteLogs.seq, maxSeq)
      ))
      .orderBy(asc(competitionPopularityVoteLogs.seq))
      .all()
  } else if (input.mode === 'singer-focus' && input.singerId) {
    targetSingerId = input.singerId
    selectedRows = client.db.select().from(competitionPopularityVoteLogs)
      .where(and(
        eq(competitionPopularityVoteLogs.eventId, eventId),
        eq(competitionPopularityVoteLogs.singerId, input.singerId)
      ))
      .orderBy(desc(competitionPopularityVoteLogs.seq))
      .limit(MAX_LOGS_IN_PROMPT)
      .all()
      .reverse()
  } else if (input.fromSeq != null && input.toSeq != null) {
    selectedRows = client.db.select().from(competitionPopularityVoteLogs)
      .where(and(
        eq(competitionPopularityVoteLogs.eventId, eventId),
        gte(competitionPopularityVoteLogs.seq, input.fromSeq),
        lte(competitionPopularityVoteLogs.seq, input.toSeq)
      ))
      .orderBy(asc(competitionPopularityVoteLogs.seq))
      .limit(MAX_LOGS_IN_PROMPT)
      .all()
  } else {
    selectedRows = client.db.select().from(competitionPopularityVoteLogs)
      .where(eq(competitionPopularityVoteLogs.eventId, eventId))
      .orderBy(desc(competitionPopularityVoteLogs.seq))
      .limit(POPULARITY_AUTO_BATCH_SIZE)
      .all()
      .reverse()
  }

  if (selectedRows.length === 0) return null

  const fromSeq = Number(selectedRows[0]!.seq)
  const toSeq = Number(selectedRows[selectedRows.length - 1]!.seq)

  const ballotIds = Array.from(new Set(
    selectedRows.map(r => r.ballotId).filter((id): id is string => Boolean(id))
  ))
  const ballotRows = ballotIds.length > 0
    ? client.db.select({
        id: competitionPopularityBallots.id,
        voided: competitionPopularityBallots.voided,
        voidedReason: competitionPopularityBallots.voidedReason,
        quarantined: competitionPopularityBallots.quarantined,
        voidedBy: competitionPopularityBallots.voidedBy,
        voterOpenidHash: competitionPopularityBallots.voterOpenidHash,
        clientFp: competitionPopularityBallots.clientFp
      })
        .from(competitionPopularityBallots)
        .where(and(
          eq(competitionPopularityBallots.eventId, eventId),
          inArray(competitionPopularityBallots.id, ballotIds)
        ))
        .all()
    : []
  const ballotMap = new Map(ballotRows.map(b => [b.id, b]))

  const recentMemories: CompetitionPopularityMemoryEntry[] = report.rollingMemory.slice(-8)
  const digest: PopularityInspectionDigest = {
    event: eventRow?.title || '仰恩大学歌手大赛',
    mode: input.mode,
    seqRange: { fromSeq, toSeq },
    targetSinger: targetSingerId ? (singerNameById.get(targetSingerId) ?? null) : null,
    targetSeq,
    candidateOverview: report.singerEstimates.slice(0, 15).map(item => ({
      name: item.name,
      validVotes: item.validVotes,
      voidedVotes: item.voidedVotes,
      estimatedBrushVotes: item.estimatedBrushVotes,
      estimatedRealVotes: item.estimatedRealVotes
    })),
    rollingMemory: recentMemories.map(m => ({
      mode: m.mode,
      fromSeq: m.fromSeq,
      toSeq: m.toSeq,
      verdict: m.verdict,
      estimatedBrushInBatch: m.estimatedBrushInBatch,
      memoryNote: m.memoryNote
    })),
    logs: selectedRows.map((row) => {
      let reasons: string[] = []
      try {
        const parsed = JSON.parse(row.suspicionReasonsJson || '[]') as unknown
        if (Array.isArray(parsed)) reasons = parsed.filter((x): x is string => typeof x === 'string')
      } catch {
        reasons = []
      }
      const ballot = row.ballotId ? ballotMap.get(row.ballotId) : undefined
      const status: 'valid' | 'quarantined' | 'voided' | 'cancelled' | 'blocked' = row.action === 'blocked'
        ? 'blocked'
        : ballot && Number(ballot.voided) === 1
          ? (ballot.voidedReason === 'voter_cancel' ? 'cancelled' : 'voided')
          : ballot && Number(ballot.quarantined) === 1
            ? 'quarantined'
            : 'valid'
      const fp = shortLabel('fp', ballot?.clientFp)
      return {
        seq: Number(row.seq),
        at: new Date(Number(row.createdAt)).toLocaleTimeString('zh-CN', { hour12: false }),
        atMs: Number(row.createdAt),
        action: row.action,
        blockCode: row.blockCode,
        singer: row.singerId ? (singerNameById.get(row.singerId) ?? '未知') : '—',
        prevSinger: row.prevSingerId ? (singerNameById.get(row.prevSingerId) ?? '未知') : null,
        dwellMs: row.dwellMs == null ? null : Number(row.dwellMs),
        cookiePresent: Number(row.cookiePresent) === 1,
        ua: row.uaSummary,
        device: shortLabel('dev', row.deviceHash) ?? 'dev_none',
        deviceKey: row.deviceHash ? String(row.deviceHash) : null,
        ip: row.ip?.trim() ? row.ip.trim() : shortLabel('ip', row.ipHash),
        env: shortLabel('env', row.envHash),
        fp,
        qr: shortLabel('qr', row.qrNonce),
        score: Number(row.suspicionScore),
        status,
        wechatVerified: Boolean(ballot?.voterOpenidHash),
        adminProtected: ballot?.voidedBy === 'admin-restored',
        ipBurst: 1,
        ipGapMs: null,
        reasons
      }
    })
  }

  // 出口节奏：给每条日志补上「同 ip 前后 60 秒有几条」与「距同 ip 上一条多久」。
  // 这两个数是把「整片爆发」和「爆发之后隔了十几分钟又冒出来的一票」分开的唯一依据：
  // 2026-11-28 脚本刷完 14 分钟后真人补投的那一票，就是被「同 IP 集中」整片连坐作废的。
  const timingWindow = {
    from: Math.min(...selectedRows.map(r => Number(r.createdAt))) - POPULARITY_IP_BURST_WINDOW_MS,
    to: Math.max(...selectedRows.map(r => Number(r.createdAt))) + POPULARITY_IP_BURST_WINDOW_MS
  }
  const ipHashes = Array.from(new Set(
    selectedRows.map(r => r.ipHash).filter((hash): hash is string => Boolean(hash))
  ))
  const ipTimeline = ipHashes.length > 0
    ? client.db.select({
        seq: competitionPopularityVoteLogs.seq,
        ipHash: competitionPopularityVoteLogs.ipHash,
        createdAt: competitionPopularityVoteLogs.createdAt
      })
        .from(competitionPopularityVoteLogs)
        .where(and(
          eq(competitionPopularityVoteLogs.eventId, eventId),
          inArray(competitionPopularityVoteLogs.ipHash, ipHashes),
          gte(competitionPopularityVoteLogs.createdAt, timingWindow.from - 60 * 60_000),
          lte(competitionPopularityVoteLogs.createdAt, timingWindow.to)
        ))
        .orderBy(asc(competitionPopularityVoteLogs.createdAt))
        .all()
    : []
  const timesByIp = new Map<string, number[]>()
  for (const item of ipTimeline) {
    const ip = String(item.ipHash ?? '')
    if (!ip) continue
    const bucket = timesByIp.get(ip) ?? []
    bucket.push(Number(item.createdAt))
    timesByIp.set(ip, bucket)
  }
  const selectedBySeq = new Map(selectedRows.map(row => [Number(row.seq), row]))
  for (const log of digest.logs) {
    const row = selectedBySeq.get(log.seq)
    const ip = String(row?.ipHash ?? '')
    const times = ip ? (timesByIp.get(ip) ?? []) : []
    if (times.length === 0) continue
    const at = Number(row?.createdAt ?? 0)
    let burst = 0
    let gapMs: number | null = null
    for (const stamp of times) {
      if (stamp >= at - POPULARITY_IP_BURST_WINDOW_MS && stamp <= at + POPULARITY_IP_BURST_WINDOW_MS) burst += 1
      if (stamp < at && (gapMs === null || at - stamp < gapMs)) gapMs = at - stamp
    }
    log.ipBurst = burst
    log.ipGapMs = gapMs
  }

  // 出口聚合：校园网会把整场观众 NAT 到少数几个公网 IP，
  // 同一个 ip 标签下出现大量互不相同的浏览器指纹才是「正常观众」，重复指纹才是刷票。
  // 用原始 ipHash 对齐出口画像，避免 log.ip 为明文 IP 时与 shortLabel('ip', ipHash) 失配。
  const digestLogBySeq = new Map(digest.logs.map(item => [item.seq, item]))
  const ipStats = new Map<string, { displayIp: string, ipHash: string | null, logs: number, fps: Set<string> }>()
  for (const row of selectedRows) {
    const log = digestLogBySeq.get(Number(row.seq))
    if (!log || !log.ip) continue
    const ipHash = row.ipHash ? String(row.ipHash) : null
    const groupKey = ipHash || log.ip
    const entry = ipStats.get(groupKey) ?? { displayIp: log.ip, ipHash, logs: 0, fps: new Set<string>() }
    entry.logs += 1
    if (log.fp) entry.fps.add(log.fp)
    ipStats.set(groupKey, entry)
  }

  // 出口全域画像：慢速脚本每票换一套设备/环境/指纹时，本批只有一两条，
  // 只有把该出口近两小时的整段拉出来，才看得到「条数很多 + 指纹很多 + 间隔等距 + 全喂同一个人」。
  // 校园网高峰同样条数很多，但间隔散乱、票分散给多个选手，CV 与 topSingerShare 都过不了线。
  const profileSince = Date.now() - POPULARITY_EGRESS_PROFILE_WINDOW_MS
  const profileRows = ipHashes.length > 0
    ? client.sqlite.prepare(
        `SELECT l.ip_hash AS ipHash, l.created_at AS at, l.singer_id AS singerId, b.client_fp AS fp
         FROM competition_popularity_vote_logs l
         LEFT JOIN competition_popularity_ballots b ON b.id = l.ballot_id
         WHERE l.event_id = ? AND l.created_at >= ? AND l.ip_hash IN (${ipHashes.map(() => '?').join(', ')})
         ORDER BY l.created_at DESC
         LIMIT 4000`
      ).all(eventId, profileSince, ...ipHashes) as Array<{ ipHash: string | null, at: number, singerId: string | null, fp: string | null }>
    : []
  const profileByIp = new Map<string, {
    logs: number
    fps: Set<string>
    times: number[]
    singerCount: Map<string, number>
  }>()
  for (const row of profileRows) {
    const key = String(row.ipHash ?? '')
    if (!key) continue
    const entry = profileByIp.get(key) ?? {
      logs: 0,
      fps: new Set<string>(),
      times: [] as number[],
      singerCount: new Map<string, number>()
    }
    entry.logs += 1
    if (row.fp) entry.fps.add(String(row.fp))
    entry.times.push(Number(row.at))
    if (row.singerId) {
      const singerId = String(row.singerId)
      entry.singerCount.set(singerId, (entry.singerCount.get(singerId) ?? 0) + 1)
    }
    profileByIp.set(key, entry)
  }

  const computeIntervalCv = (times: number[]): number | null => {
    if (times.length < 4) return null
    const sorted = [...times].sort((a, b) => a - b)
    const gaps: number[] = []
    for (let i = 1; i < sorted.length; i += 1) {
      const gap = sorted[i]! - sorted[i - 1]!
      if (gap > 0) gaps.push(gap)
    }
    if (gaps.length < 3) return null
    const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
    if (mean <= 0) return null
    const variance = gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length
    return Number((Math.sqrt(variance) / mean).toFixed(4))
  }

  digest.egress = Array.from(ipStats.values())
    .map((stat) => {
      const profile = stat.ipHash ? profileByIp.get(stat.ipHash) : undefined
      const intervalCv = profile ? computeIntervalCv(profile.times) : null
      const topSingerShare = profile && profile.logs > 0
        ? Math.max(...Array.from(profile.singerCount.values())) / profile.logs
        : 0
      const driftSuspected = Boolean(profile)
        && profile!.logs >= POPULARITY_EGRESS_DRIFT_MIN_LOGS
        && profile!.fps.size >= POPULARITY_EGRESS_DRIFT_MIN_FPS
        && intervalCv != null
        && intervalCv <= POPULARITY_EGRESS_DRIFT_MAX_CV
        && topSingerShare >= POPULARITY_EGRESS_DRIFT_MIN_SINGER_SHARE
      return {
        ip: stat.displayIp,
        logs: stat.logs,
        distinctFps: stat.fps.size,
        windowLogs: profile?.logs ?? stat.logs,
        windowDistinctFps: profile?.fps.size ?? stat.fps.size,
        windowIntervalCv: intervalCv,
        windowTopSingerShare: Number(topSingerShare.toFixed(3)),
        driftSuspected
      }
    })
    .sort((a, b) => (b.windowLogs ?? 0) - (a.windowLogs ?? 0))
    .slice(0, 5)

  // 批级模式：同一批里同一出口 + 同一选手成串，且 device/fp 全不相同、间隔等距。
  // 模型逐条列举每批会漏 1-2 条，执法不能依赖它的列举，必须自己按模式补齐。
  // 唯一性必须看原始哈希：digest 里给模型看的是截断短标签，前缀相同的设备会被误判成同一台。
  const rawDeviceBySeq = new Map<number, string>()
  const rawFpBySeq = new Map<number, string>()
  for (const row of selectedRows) {
    const seq = Number(row.seq)
    rawDeviceBySeq.set(seq, String(row.deviceHash ?? ''))
    const rawFp = row.ballotId ? ballotMap.get(row.ballotId)?.clientFp : null
    if (rawFp) rawFpBySeq.set(seq, String(rawFp))
  }
  const batchGroups = new Map<string, PopularityInspectionDigest['logs']>()
  for (const item of digest.logs) {
    if (!item.ip) continue
    const key = `${item.ip}\u0000${item.singer}`
    const list = batchGroups.get(key)
    if (list) list.push(item)
    else batchGroups.set(key, [item])
  }
  digest.batchDrift = Array.from(batchGroups.entries())
    .map(([key, items]) => {
      const [ip = '', singer = ''] = key.split('\u0000')
      const intervalCv = computeIntervalCv(items.map(item => item.atMs))
      const devices = new Set(items.map(item => rawDeviceBySeq.get(item.seq) ?? ''))
      const fps = new Set(items.map(item => rawFpBySeq.get(item.seq)).filter((fp): fp is string => Boolean(fp)))
      const dwells = items
        .map(item => item.dwellMs)
        .filter((value): value is number => typeof value === 'number' && value >= 0)
        .sort((a, b) => a - b)
      const medianDwell = dwells.length > 0 ? dwells[Math.floor(dwells.length / 2)]! : null
      const slowestDwell = dwells.length > 0 ? dwells[dwells.length - 1]! : null
      const suspected = items.length >= POPULARITY_BATCH_MODE_MIN_LOGS
        && intervalCv != null
        && intervalCv <= POPULARITY_BATCH_MODE_MAX_CV
        && devices.size === items.length
        && fps.size === items.length
        // 停留时间是「人 vs 脚本」最稳的分界：缺失或偏慢就退回模型判断，不做硬执法。
        && dwells.length >= Math.ceil(items.length * 0.6)
        && medianDwell != null
        && medianDwell <= POPULARITY_BATCH_MODE_MAX_MEDIAN_DWELL_MS
        && slowestDwell != null
        && slowestDwell <= POPULARITY_BATCH_MODE_MAX_DWELL_MS
      return {
        ip,
        singer,
        logs: items.length,
        intervalCv,
        distinctDevices: devices.size,
        distinctFps: fps.size,
        suspected
      }
    })
    .filter(entry => entry.suspected)
    .map(entry => ({
      ip: entry.ip,
      singer: entry.singer,
      logs: entry.logs,
      intervalCv: entry.intervalCv,
      distinctDevices: entry.distinctDevices,
      distinctFps: entry.distinctFps
    }))

  return {
    fromSeq,
    toSeq,
    targetLogId,
    targetSingerId,
    logCount: selectedRows.length,
    digest
  }
}

/**
 * 孤立票判定：这一票周边没有同出口洪流，自身也没有机器证据时，不许自动作废。
 *
 * 2026-11-28 线上：脚本 02:38:55 收手，真人 02:53:23 用同一出口正常投了一票，
 * 因为「同 IP 集中投该选手」继续累加，被巡检整片连坐作废。判据必须落在
 * 「这一票自己有没有机器证据」上，而不是「它所在的出口历史脏不脏」。
 */
export function isPopularitySoloVoteSafe(
  log: PopularityInspectionDigest['logs'][number],
  batchLogs: PopularityInspectionDigest['logs'],
  egress?: PopularityInspectionDigest['egress']
): boolean {
  if (log.wechatVerified && log.status !== 'quarantined' && log.score < 90) return true
  if (log.status === 'quarantined') return false
  if (log.score >= POPULARITY_SOLO_VOID_SCORE_FLOOR) return false
  // 「同一出口 60 秒内出现两票以上」在校园网几乎必然成立（整栋宿舍一个 NAT，下课十分钟
  // 涌进几十票），单凭它不能否定孤立票：出口维度的硬判据交给下面的跨批出口漂移。

  // 出口全域漂移：单票自己看起来很干净（全新设备/环境/指纹），但同一个出口近两小时
  // 是以等距节奏、每票换指纹地灌同一个人，这属于跨批证据，不能再按「孤立票」放行。
  const egressHit = (egress ?? []).find(entry => entry.ip === log.ip)
  if (egressHit?.driftSuspected) return false

  const effectiveBatchLogs = batchLogs.filter(item => item.action !== 'blocked' && item.status !== 'cancelled')

  // 批内只有一两条时，「同出口无邻居、同选手无簇」是必然成立的：它不算清白证据，
  // 但也撑不起定罪。这时没有跨批异常就按证据不足放行并留人工复核。
  if (effectiveBatchLogs.length < POPULARITY_SOLO_MIN_BATCH_LOGS) return true

  // 代理池刷票每个出口只出现一次，ipBurst 恒为 1；真正露馅的是「同一选手在几十秒内被灌了好几票」。
  // 但下课集中扫码时，十几个学生 60 秒内投同一个人是常态，区别同样在停留时间：
  // 真人要在投票页挑人、确认、看结果，脚本 3–6 秒就走。停留偏慢时不在这里定罪。
  const sameSingerBurst = effectiveBatchLogs.filter(item => item.singer === log.singer
    && Math.abs(item.atMs - log.atMs) <= POPULARITY_IP_BURST_WINDOW_MS)
  if (sameSingerBurst.length >= POPULARITY_SINGER_BURST_MIN_LOGS) {
    const hasUniqueSlowHumanDwell = typeof log.dwellMs === 'number'
      && log.dwellMs >= 10_000
      && Boolean(log.fp)
      && effectiveBatchLogs.filter(item => item.fp && item.fp === log.fp).length <= 1
    if (!hasUniqueSlowHumanDwell) {
      const burstDwells = sameSingerBurst
        .map(item => item.dwellMs)
        .filter((value): value is number => typeof value === 'number' && value >= 0)
        .sort((a, b) => a - b)
      const burstMedian = burstDwells.length > 0 ? burstDwells[Math.floor(burstDwells.length / 2)]! : null
      if (burstMedian == null || burstMedian <= POPULARITY_BATCH_MODE_MAX_MEDIAN_DWELL_MS) return false
    }
  }

  // 机器证据只认一种：同一台设备（device 哈希相同）在短时间内换了环境或指纹。
  // 「同一台设备投了两票」是真人改票再投；「同一个二维码被几十个人扫」是现场海报，
  // 校园网里这两件事每分钟都在发生，都不算机器证据。
  // 注意必须比原始哈希：device 短标签在长前缀下会截断撞车（dev_campus1 / dev_campus2 → dev_campus）。
  const deviceKey = log.deviceKey ?? log.device
  const sameDevice = batchLogs.filter(item => item.action !== 'blocked' && (item.deviceKey ?? item.device) === deviceKey)
  return !sameDevice.some(item => (
    (Boolean(item.env) && Boolean(log.env) && item.env !== log.env)
    || (Boolean(item.fp) && Boolean(log.fp) && item.fp !== log.fp)
  ))
}

export function savePopularityInspectionResult(
  client: DatabaseClient,
  eventId: string,
  input: RunPopularityInspectionInput,
  prepared: PreparedPopularityInspection,
  parsed: PopularityInspectionParsedResult,
  model: string
): CompetitionPopularityInspectionItem {
  const id = randomUUID()
  const now = Date.now()
  const settings = ensurePopularitySettings(client, eventId)
  const aiAutoModerate = Boolean(settings.aiAutoModerate ?? true)

  let autoVoidedCount = 0
  let autoReleasedCount = 0
  let flaggedBallotIds: string[] = []

  client.sqlite.transaction(() => {
    const seqRows = client.db.select({
      seq: competitionPopularityVoteLogs.seq,
      ballotId: competitionPopularityVoteLogs.ballotId
    })
      .from(competitionPopularityVoteLogs)
      .where(and(
        eq(competitionPopularityVoteLogs.eventId, eventId),
        gte(competitionPopularityVoteLogs.seq, prepared.fromSeq),
        lte(competitionPopularityVoteLogs.seq, prepared.toSeq)
      ))
      .all()

    const ballotBySeq = new Map<number, string>()
    for (const row of seqRows) {
      if (row.ballotId) ballotBySeq.set(Number(row.seq), row.ballotId)
    }

    flaggedBallotIds = Array.from(new Set(
      parsed.flaggedSeqs
        .map(seq => ballotBySeq.get(seq) ?? null)
        .filter((bid): bid is string => Boolean(bid))
    ))

    if (aiAutoModerate) {
      const flaggedSet = new Set(parsed.flaggedSeqs)
      // 孤立票护栏：模型很容易把「爆发之后隔了十几分钟又冒出来的一票」当成同簇尾巴。
      // 只有同出口真爆发（窗口内 >=2 条）、同选手在窗口内被灌 >=3 票、或这一票自带机器证据
      // （同设备/同环境/同指纹重复、已被实时冻结、分数硬到 SOLO_VOID_SCORE_FLOOR），
      // 才允许自动作废；否则记下来交人工。
      const soloSkipped: number[] = []
      const aiSaysSuspect = parsed.verdict === 'suspect' || (parsed.verdict === 'watch' && parsed.confidence >= 65)
      const voidableSeqs = aiSaysSuspect
        ? parsed.flaggedSeqs.filter((seq) => {
            const item = prepared.digest.logs.find(log => log.seq === seq)
            if (!item) return false
            if (isPopularitySoloVoteSafe(item, prepared.digest.logs, prepared.digest.egress)) {
              soloSkipped.push(seq)
              return false
            }
            return true
          })
        : []
      if (soloSkipped.length > 0) {
        console.warn(`[popularity-inspector] 跳过孤立票自动作废 seq=${soloSkipped.join(',')}（同出口无爆发、同选手无簇、无机器证据）`)
      }
      const voidableSet = new Set(voidableSeqs)
      // 出口漂移与批级模式都是确定性证据，不依赖模型怎么逐条列举：同一出口在两小时窗口内
      // 等距换指纹灌同一个人（egress），或同一批里同出口同选手成串且设备/指纹全不同（batch），
      // 本批属于该组合的每一票都直接进作废集，防止模型偶发判轻、漏标几条就把整段放行。
      const driftSeqs: number[] = []
      if (aiSaysSuspect) {
        const egressDriftIps = new Set(
          (prepared.digest.egress ?? []).filter(entry => entry.driftSuspected).map(entry => entry.ip)
        )
        const batchDriftKeys = new Set(
          (prepared.digest.batchDrift ?? []).map(entry => `${entry.ip}\u0000${entry.singer}`)
        )
        for (const item of prepared.digest.logs) {
          if (!item.ip || item.wechatVerified) continue
          const hit = egressDriftIps.has(item.ip)
            || batchDriftKeys.has(`${item.ip}\u0000${item.singer}`)
          if (!hit) continue
          if (item.status === 'quarantined' || item.adminProtected) continue
          if (voidableSet.has(item.seq)) continue
          voidableSet.add(item.seq)
          driftSeqs.push(item.seq)
        }
        if (driftSeqs.length > 0) {
          console.warn(`[popularity-inspector] 出口漂移/批级模式直接作废 seq=${driftSeqs.join(',')}（同出口等距换指纹灌同一人）`)
        }
      }
      const voidTargetIds = Array.from(new Set([
        ...parsed.flaggedSeqs
          .filter(seq => voidableSet.has(seq))
          .map(seq => ballotBySeq.get(seq) ?? null),
        ...driftSeqs.map(seq => ballotBySeq.get(seq) ?? null)
      ].filter((bid): bid is string => Boolean(bid))))

      if (voidTargetIds.length > 0) {
        const voidReason = driftSeqs.length > 0
          ? `AI巡检自动作废（含出口漂移 ${driftSeqs.length} 票）: ${parsed.headline}`
          : `AI巡检自动作废: ${parsed.headline}`
        const placeholders = voidTargetIds.map(() => '?').join(', ')
        const voidRes = client.sqlite.prepare(
          `UPDATE competition_popularity_ballots
           SET voided = 1, quarantined = 0, quarantined_reason = NULL,
               voided_by = 'ai-inspector', voided_reason = ?, voided_at = ?, updated_at = ?
           WHERE event_id = ? AND id IN (${placeholders})
             AND voided = 0 AND COALESCE(voided_by, '') != 'admin-restored'`
        ).run(voidReason, now, now, eventId, ...voidTargetIds)
        autoVoidedCount = Number(voidRes.changes ?? 0)
      }

      const voidedIdSet = new Set(voidTargetIds)
      const releaseSeqs = new Set<number>(parsed.releaseSeqs)
      if (parsed.verdict === 'clean' && parsed.confidence >= 70) {
        for (const item of prepared.digest.logs) {
          if (item.status === 'quarantined' && !flaggedSet.has(item.seq)) {
            releaseSeqs.add(item.seq)
          }
        }
      }

      const releaseTargetIds = Array.from(new Set(
        Array.from(releaseSeqs)
          .map(seq => ballotBySeq.get(seq) ?? null)
          .filter((bid): bid is string => typeof bid === 'string' && bid.length > 0)
          .filter(bid => !voidedIdSet.has(bid))
      ))

      if (releaseTargetIds.length > 0) {
        const placeholders = releaseTargetIds.map(() => '?').join(', ')
        const releaseRes = client.sqlite.prepare(
          `UPDATE competition_popularity_ballots
           SET quarantined = 0, quarantined_reason = NULL, updated_at = ?
           WHERE event_id = ? AND id IN (${placeholders})
             AND quarantined = 1 AND voided = 0`
        ).run(now, eventId, ...releaseTargetIds)
        autoReleasedCount = Number(releaseRes.changes ?? 0)
      }
    }

    client.db.insert(competitionPopularityInspections).values({
      id,
      eventId,
      mode: input.mode,
      fromSeq: prepared.fromSeq,
      toSeq: prepared.toSeq,
      targetLogId: prepared.targetLogId,
      targetSingerId: prepared.targetSingerId,
      logCount: prepared.logCount,
      verdict: parsed.verdict,
      confidence: parsed.confidence,
      estimatedBrushInBatch: parsed.estimatedBrushCount,
      headline: parsed.headline,
      findingsJson: JSON.stringify(parsed.findings),
      flaggedSeqsJson: JSON.stringify(parsed.flaggedSeqs),
      memoryNote: parsed.memoryNote,
      model,
      triggerSource: input.triggerSource,
      createdByAdminId: input.adminId,
      autoVoidedCount,
      autoReleasedCount,
      createdAt: now
    }).run()
  })()

  invalidatePopularityGuardReportCache(client, eventId)

  return {
    id,
    mode: input.mode,
    fromSeq: prepared.fromSeq,
    toSeq: prepared.toSeq,
    targetLogId: prepared.targetLogId,
    targetSingerId: prepared.targetSingerId,
    targetSingerName: prepared.digest.targetSinger,
    logCount: prepared.logCount,
    verdict: parsed.verdict,
    confidence: parsed.confidence,
    estimatedBrushInBatch: parsed.estimatedBrushCount,
    headline: parsed.headline,
    findings: parsed.findings,
    flaggedSeqs: parsed.flaggedSeqs,
    flaggedBallotIds,
    memoryNote: parsed.memoryNote,
    model,
    triggerSource: input.triggerSource,
    autoVoidedCount,
    autoReleasedCount,
    createdAt: now
  }
}

export async function runPopularityInspectionNow(
  client: DatabaseClient,
  eventId: string,
  config: CompetitionInsightConfig,
  input: RunPopularityInspectionInput,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<CompetitionPopularityInspectionItem | null> {
  const prepared = preparePopularityInspection(client, eventId, input)
  if (!prepared) return null
  const parsed = await requestPopularityInspection(config, prepared.digest, options)
  if (!parsed) return null
  return savePopularityInspectionResult(client, eventId, input, prepared, parsed, config.model)
}

/**
 * 尾巴补扫的静止阈值，与票龄兜底（POPULARITY_MAX_PENDING_AGE_MS）对齐。
 *
 * 旧值 10 秒是有害的：慢速脚本 40–60 秒一票时，每条新日志都会把 idle 打到 0、再涨到 10 秒，
 * 于是补扫每 15 秒就抓 1 条去问一次模型（2026-11-29 线上 106 次 `inspected=1`，最后把 Nuxt
 * 事件循环压死）。投票期间不打扰、真正停下来两分钟后一次清尾，才是补扫该有的样子。
 */
export const POPULARITY_TAIL_IDLE_MS = 120_000
/** 积压时单批上限，与 digest 的 MAX_LOGS_IN_PROMPT 对齐；再大就会截断日志。 */
export const POPULARITY_SWEEP_BATCH_SIZE = MAX_LOGS_IN_PROMPT

export interface PopularityInspectionBacklog {
  latestSeq: number
  lastToSeq: number
  pendingCount: number
  lastLogAt: number
  /** 水位之后最老一条日志的写入时间：票龄强制巡检就看它，0 表示没有积压。 */
  oldestPendingAt: number
}

/** 巡检水位：auto-batch 已覆盖到哪一条，还剩多少条从没进过任何批次。 */
export function readPopularityInspectionBacklog(
  client: DatabaseClient,
  eventId: string
): PopularityInspectionBacklog {
  const logRow = client.sqlite.prepare(
    `SELECT COALESCE(MAX(seq), 0) AS maxSeq, COALESCE(MAX(created_at), 0) AS lastAt
     FROM competition_popularity_vote_logs WHERE event_id = ?`
  ).get(eventId) as { maxSeq: number, lastAt: number } | undefined
  const latestSeq = Number(logRow?.maxSeq ?? 0)
  const lastRow = client.sqlite.prepare(
    `SELECT COALESCE(MAX(to_seq), 0) AS lastToSeq FROM competition_popularity_inspections
     WHERE event_id = ? AND mode = 'auto-batch'`
  ).get(eventId) as { lastToSeq: number } | undefined
  const lastToSeq = Number(lastRow?.lastToSeq ?? 0)
  const pendingRow = client.sqlite.prepare(
    `SELECT COALESCE(MIN(created_at), 0) AS oldestAt FROM competition_popularity_vote_logs
     WHERE event_id = ? AND seq > ?`
  ).get(eventId, lastToSeq) as { oldestAt: number } | undefined
  return {
    latestSeq,
    lastToSeq,
    pendingCount: Math.max(0, latestSeq - lastToSeq),
    lastLogAt: Number(logRow?.lastAt ?? 0),
    oldestPendingAt: Number(pendingRow?.oldestAt ?? 0)
  }
}

/**
 * 每满 20 条新增投票日志时在后台自动启动微批巡检；另有两条加急通道：
 * 产生实时冻结且未检积压 >= 3 条，或出现「聚集但无机器证据」的高危未冻票且积压 >= 5 条。
 * 加急通道带 45 秒冷却，避免一次刷票把巡检调用打成洪水。巡检结论会直接自动作废确认刷票或放行正常冻结票。
 *
 * 触发只挂在投票请求上：脚本一停，最后不足一批的尾巴就永远排不上队，事后也不会有人补扫
 * （2026-11-28 线上 80 票因此从未进入巡检）。allowTailSweep 打开后，只要最后一条日志静止超过
 * POPULARITY_TAIL_IDLE_MS，就用一次带冷却的补扫把尾巴清掉。
 */
export function maybeTriggerAutoPopularityInspection(
  client: DatabaseClient,
  eventId: string,
  config: CompetitionInsightConfig | null,
  options: {
    fetchImpl?: typeof fetch
    hasNewQuarantined?: boolean
    hasHighRiskPending?: boolean
    allowTailSweep?: boolean
    now?: number
  } = {}
): Promise<void> | null {
  if (!config) return null
  const backlog = readPopularityInspectionBacklog(client, eventId)
  const latestSeq = backlog.latestSeq
  const lastToSeq = backlog.lastToSeq
  const pendingCount = backlog.pendingCount
  if (latestSeq <= 0) return null

  const now = options.now ?? Date.now()
  const idleMs = backlog.lastLogAt > 0 ? now - backlog.lastLogAt : 0
  const fastQuarantineTrigger = Boolean(options.hasNewQuarantined) && pendingCount >= 3
  const fastRiskTrigger = Boolean(options.hasHighRiskPending) && pendingCount >= 5
  const tailSweepTrigger = Boolean(options.allowTailSweep)
    && pendingCount > 0
    && idleMs >= POPULARITY_TAIL_IDLE_MS
  // 票龄兜底：慢速脚本把 pendingCount 压在 1 条，攒批门槛与尾巴静止条件都可能永远不成立，
  // 只有「最老一条未检日志已经放了 2 分钟」是它绕不开的绝对条件。
  const stalePendingTrigger = pendingCount > 0
    && backlog.oldestPendingAt > 0
    && now - backlog.oldestPendingAt >= POPULARITY_MAX_PENDING_AGE_MS
  if (
    pendingCount < POPULARITY_AUTO_BATCH_SIZE
    && !fastQuarantineTrigger
    && !fastRiskTrigger
    && !tailSweepTrigger
    && !stalePendingTrigger
  ) return null

  if (
    (fastQuarantineTrigger || fastRiskTrigger || tailSweepTrigger || stalePendingTrigger)
    && pendingCount < POPULARITY_AUTO_BATCH_SIZE
  ) {
    const lastAutoRow = client.sqlite.prepare(
      `SELECT COALESCE(MAX(created_at), 0) AS lastAt FROM competition_popularity_inspections
       WHERE event_id = ? AND trigger_source = 'auto'`
    ).get(eventId) as { lastAt: number } | undefined
    if (now - Number(lastAutoRow?.lastAt ?? 0) < POPULARITY_FAST_INSPECTION_COOLDOWN_MS) return null
  }

  const fromSeq = lastToSeq + 1
  const batchSize = pendingCount >= POPULARITY_AUTO_BATCH_SIZE
    ? POPULARITY_SWEEP_BATCH_SIZE
    : pendingCount
  const toSeq = Math.min(latestSeq, fromSeq + batchSize - 1)
  const jobKey = `auto:${eventId}`
  const { promise } = ensurePopularityInspectionJob(eventId, jobKey, 'auto-batch', config.model, async () => {
    const result = await runPopularityInspectionNow(client, eventId, config, {
      mode: 'auto-batch',
      triggerSource: 'auto',
      adminId: null,
      fromSeq,
      toSeq
    }, options)
    return Boolean(result)
  })
  return promise
}

export interface PopularityInspectionSweepResult {
  batches: number
  inspected: number
  voided: number
}

/**
 * 把水位之后积压的日志成批补扫完（每批 POPULARITY_SWEEP_BATCH_SIZE 条，串行）。
 *
 * 为什么需要它：自动巡检只在投票请求里被动触发，脚本 3 票/秒 时模型一次 3-6 秒，
 * 积压只会越滚越大；投票一停，尾巴彻底没人管。这里由进程内的定时器驱动，
 * 与请求路径解耦，单次最多 maxBatches 批，AI 返回失败立即停下等下一轮。
 */
export async function sweepPopularityInspectionBacklog(
  client: DatabaseClient,
  eventId: string,
  config: CompetitionInsightConfig | null,
  options: { fetchImpl?: typeof fetch, maxBatches?: number } = {}
): Promise<PopularityInspectionSweepResult> {
  const summary: PopularityInspectionSweepResult = { batches: 0, inspected: 0, voided: 0 }
  if (!config) return summary
  const maxBatches = Math.max(1, options.maxBatches ?? 2)
  while (summary.batches < maxBatches) {
    const backlog = readPopularityInspectionBacklog(client, eventId)
    if (backlog.pendingCount <= 0) break
    const fromSeq = backlog.lastToSeq + 1
    const toSeq = Math.min(backlog.latestSeq, fromSeq + POPULARITY_SWEEP_BATCH_SIZE - 1)
    const holder: { item: CompetitionPopularityInspectionItem | null } = { item: null }
    const jobKey = `auto:${eventId}`
    const { promise, job } = ensurePopularityInspectionJob(eventId, jobKey, 'auto-batch', config.model, async () => {
      const item = await runPopularityInspectionNow(client, eventId, config, {
        mode: 'auto-batch',
        triggerSource: 'auto',
        adminId: null,
        fromSeq,
        toSeq
      }, options)
      holder.item = item
      return Boolean(item)
    })
    await promise
    const item = holder.item
    // 同一区间已有在跑的批次（投票请求抢先触发）时不重复计数，留给下一轮。
    if (job.state !== 'done' || !item) break
    summary.batches += 1
    summary.inspected += item.logCount
    summary.voided += item.autoVoidedCount
  }
  return summary
}
