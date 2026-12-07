import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import {
  closeDatabase,
  getDatabase,
  type DatabaseClient
} from '../server/database/client'
import { runMigrations } from '../server/database/migrate'
import { competitionPopularityBallots, competitionPopularityVoteLogs, contents } from '../server/database/schema'
import {
  evaluatePopularityCaptchaNeed,
  listPopularityCaptchaSingerIds,
  POPULARITY_CAPTCHA_IP_SINGER_LIMIT,
  POPULARITY_CAPTCHA_IP_VOID_WINDOW_MS
} from '../server/modules/competition/popularity-captcha'
import {
  computePopularityGuardReport,
  moderatePopularityBallots,
  recordBlockedPopularityAttempt
} from '../server/modules/competition/popularity-guard'
import {
  maybeTriggerAutoPopularityInspection,
  isPopularitySoloVoteSafe,
  POPULARITY_MAX_PENDING_AGE_MS,
  POPULARITY_TAIL_IDLE_MS,
  preparePopularityInspection,
  readPopularityInspectionBacklog,
  runPopularityInspectionNow,
  sweepPopularityInspectionBacklog
} from '../server/modules/competition/popularity-inspector'
import {
  clearPasscodeFailureAttemptsForTests,
  handleWechatMpPopularityFollow,
  handleWechatMpPopularityMessage
} from '../server/modules/competition/popularity-wechat'
import {
  applyPopularityAction,
  createSinger,
  ensureCompetitionEvent,
  getPopularityAdminState,
  getPopularityPublicState,
  getPopularityStatus,
  getRoundByKey,
  recordPopularityBallot,
  updatePopularityDisplaySessionHash,
  updatePopularitySettings,
  withdrawPopularityBallot
} from '../server/modules/competition/service'
import {
  clearConsumedPageTicketNoncesForTests,
  computePopularityWechatPasscode,
  detectAutomatedPopularityAgent,
  hasBrowserFetchMetadata,
  hasMatchingPopularityDeviceCookie,
  HYBRID_FIRST_VOTE_MIN_DWELL_MS,
  issuePopularityDeviceToken,
  issuePopularityPageTicket,
  issuePopularityToken,
  issuePopularityWechatTicket,
  popularityEnvHash,
  popularityIpHash,
  popularityOpenIdHash,
  signPopularityDeviceCookie,
  summarizePopularityUserAgent,
  verifyPopularityPageTicket,
  verifyPopularityToken,
  verifyPopularityWechatPasscode,
  verifyPopularityWechatTicket
} from '../server/utils/competition-popularity'
import { hashOpaqueToken } from '../server/utils/security'
import { shouldSkipPageContextCookie } from '../server/utils/api-origin'
import type { PopularityInspectionDigest } from '../server/modules/competition/popularity-inspector'
import type { H3Event } from 'h3'
import { createApp, createError, createRouter, eventHandler, getHeader, getMethod, getQuery, getRequestURL, readRawBody, setHeader, toNodeListener, toWebHandler } from 'h3'
import { createServer } from 'node:http'
import { handlePopularityVote, handlePopularityWithdraw } from '../server/modules/competition/popularity-vote'
import { handlePopularityVisit } from '../server/modules/competition/popularity-visit-http'
import { createCaptchaChallengeForTests, getCaptchaScopeForTests } from '../server/utils/captcha'
import { solvePopularityVotePow } from '../shared/utils/popularity-pow'

function tempDb(): { client: DatabaseClient, path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'yeu-popularity-guard-test-'))
  const path = join(dir, 'test.sqlite')
  return { client: getDatabase(path), path }
}

function cleanup(client: DatabaseClient, path: string): void {
  closeDatabase(path)
  rmSync(join(path, '..'), { recursive: true, force: true })
}

function codeOf(error: unknown): string {
  return (error as { data?: { code?: string } }).data?.code ?? ''
}

function createEventWithSingers(client: DatabaseClient) {
  const contentId = randomUUID()
  client.db.insert(contents).values({
    id: contentId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()
  const event = ensureCompetitionEvent(client, contentId)
  const singers = Array.from({ length: 3 }, (_, idx) => createSinger(client, event.id, {
    name: `选手${idx + 1}`,
    song: `曲目${idx + 1}`,
    className: '26音乐1班',
    studentNo: `2026100${idx + 1}`,
    qq: `200100${idx + 1}`
  }))
  const finalRound = getRoundByKey(client, event.id, 'final')
  const insertEntry = client.sqlite.prepare(
    'INSERT INTO competition_round_entries (id, round_id, singer_id, sort_order, song) VALUES (?, ?, ?, ?, ?)'
  )
  singers.forEach((singer, idx) => {
    insertEntry.run(randomUUID(), finalRound.id, singer.id, idx + 1, `决赛曲${idx + 1}`)
  })
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 2,
    votesPerVoter: 1,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true
  })
  return { event, singers }
}

test('迁移 0086：防刷流水表、AI巡检表与扩展列就绪，pageTicket与脚本检测生效', () => {
  const { client, path } = tempDb()
  runMigrations(client)

  const tables = client.sqlite.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('competition_popularity_vote_logs', 'competition_popularity_inspections') ORDER BY name`
  ).all() as Array<{ name: string }>
  assert.deepEqual(tables.map(r => r.name), [
    'competition_popularity_inspections',
    'competition_popularity_vote_logs'
  ])

  const secret = 'guard-test-secret-0123456789abcdef'
  const eventId = randomUUID()
  const qr = issuePopularityToken(secret, eventId, 90_000)
  const verifiedQr = verifyPopularityToken(secret, qr.token)
  assert.ok(verifiedQr)
  assert.ok(verifiedQr.nonce.length > 0)
  assert.ok(verifiedQr.issuedAt && verifiedQr.issuedAt <= Date.now())

  const ticket = issuePopularityPageTicket(secret, eventId, 'device-hash-1', 0, 1_000_000)
  assert.ok(verifyPopularityPageTicket(secret, ticket, eventId, 'device-hash-1', 0, 1_002_000))
  assert.equal(verifyPopularityPageTicket(secret, ticket, eventId, 'device-hash-1', 1, 1_002_000), null)
  assert.equal(verifyPopularityPageTicket(secret, ticket, eventId, 'device-hash-other', 0, 1_002_000), null)
  assert.equal(verifyPopularityPageTicket(secret, ticket, randomUUID(), 'device-hash-1', 0, 1_002_000), null)

  assert.equal(detectAutomatedPopularityAgent('python-requests/2.31.0'), 'BOT_USER_AGENT')
  assert.equal(detectAutomatedPopularityAgent('curl/8.4.0'), 'BOT_USER_AGENT')
  assert.equal(detectAutomatedPopularityAgent(''), 'EMPTY_USER_AGENT')
  assert.equal(
    detectAutomatedPopularityAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47'),
    null
  )
  assert.equal(
    summarizePopularityUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47'),
    'iOS/WeChat'
  )

  const fakeCookieId = 'c'.repeat(32)
  const signedFakeCookie = signPopularityDeviceCookie(secret, fakeCookieId)
  const expectedDeviceHash = hashOpaqueToken(secret, 'competition-popularity-device', fakeCookieId)
  const fakeReqEvent = {
    node: { req: { headers: { cookie: `yeu_popularity_device=${signedFakeCookie}` } } }
  } as unknown as H3Event
  const unsignedCookieEvent = {
    node: { req: { headers: { cookie: `yeu_popularity_device=${fakeCookieId}` } } }
  } as unknown as H3Event
  const missingCookieEvent = {
    node: { req: { headers: {} } }
  } as unknown as H3Event
  assert.equal(hasMatchingPopularityDeviceCookie(fakeReqEvent, secret, expectedDeviceHash), true)
  assert.equal(hasMatchingPopularityDeviceCookie(fakeReqEvent, secret, 'mismatch-hash'), false)
  assert.equal(hasMatchingPopularityDeviceCookie(unsignedCookieEvent, secret, expectedDeviceHash), false, '未签名 Cookie 必须被拒绝')
  assert.equal(hasMatchingPopularityDeviceCookie(missingCookieEvent, secret, expectedDeviceHash), false)

  cleanup(client, path)
})

test('刷票预估、批量作废/恢复与作废设备锁改票联动准确', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 2,
    votesPerVoter: 1,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    autoQuarantine: false
  })
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]

  const sharedIp = popularityIpHash('secret-1', '198.51.100.2')
  const sharedEnv = 'env-same-phone-hash'

  // 给选手 B 投 3 张正常分散票
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `clean-dev-${i}`,
      singerB.id,
      0,
      popularityIpHash('secret-1', `203.0.113.${i + 1}`),
      {
        uaSummary: 'iOS/WeChat',
        envHash: `clean-env-${i}`,
        dwellMs: 4200,
        cookiePresent: true,
        qrNonce: `qr-${i}`,
        qrAgeMs: 5000,
        qrRotateSeconds: 30
      }
    )
  }

  // 给选手 A 注入 6 张同 IP + 同硬件环境 + 无 Cookie + 极短停留的刷票
  for (let i = 0; i < 6; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `brush-dev-${i}`,
      singerA.id,
      0,
      sharedIp,
      {
        uaSummary: 'Android/Chrome',
        envHash: sharedEnv,
        dwellMs: 650,
        cookiePresent: false,
        qrNonce: 'qr-stale-nonce',
        qrAgeMs: 80_000,
        qrRotateSeconds: 30
      }
    )
  }

  // 记录一次前置脚本拦截日志
  recordBlockedPopularityAttempt(client, event.id, {
    blockCode: 'BOT_USER_AGENT',
    deviceHash: 'bot-dev-1',
    ipHash: sharedIp,
    envHash: sharedEnv,
    qrNonce: 'qr-stale-nonce',
    singerId: singerA.id,
    uaSummary: 'Bot/Script',
    cookiePresent: false,
    dwellMs: null
  })

  const reportBefore = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  assert.equal(reportBefore.overview.validVotes, 9)
  assert.equal(reportBefore.overview.blockedAttempts, 1)
  assert.equal(reportBefore.overview.totalLogCount, 10)
  assert.ok(reportBefore.overview.estimatedBrushVotes >= 4, '应预估出明显刷票数量')

  const estA = reportBefore.singerEstimates.find(s => s.singerId === singerA.id)!
  const estB = reportBefore.singerEstimates.find(s => s.singerId === singerB.id)!
  assert.equal(estA.validVotes, 6)
  assert.equal(estB.validVotes, 3)
  assert.equal(estA.rawRank, 1)
  assert.ok(estA.estimatedRealVotes < estA.validVotes, '选手 A 净估票应明显低于原始有效票')
  assert.ok(estA.estimatedBrushVotes >= 4)
  assert.ok(estB.estimatedRealRank <= estA.estimatedRealRank, '去除刷票水分后选手 B 净排名应不低于 A')
  assert.ok(reportBefore.clusters.length >= 2, '应聚合同 IP 与同环境簇')

  // 整簇作废共享环境刷票
  const envCluster = reportBefore.clusters.find(c => c.kind === 'env')!
  assert.equal(envCluster.ballotCount, 6)
  const modVoid = moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'void',
    ballotIds: envCluster.ballotIds,
    reason: '同环境批量无痕刷票'
  })
  assert.equal(modVoid.updatedCount, 6)

  // 作废后公开票数与后台有效票即时只剩选手 B 的 3 票
  const adminAfterVoid = getPopularityAdminState(client, event.id)
  assert.equal(adminAfterVoid.totalVotes, 3)
  assert.equal(adminAfterVoid.voidedVotes, 6)
  const publicAfterVoid = getPopularityPublicState(client, event.id, 'brush-dev-0')
  assert.equal(publicAfterVoid.totalVotes, 3)
  assert.equal(publicAfterVoid.myBallot, null)
  assert.equal(publicAfterVoid.canChange, false)

  // 被作废设备尝试改票应被风控锁拒绝
  assert.throws(() => recordPopularityBallot(client, event.id, 'brush-dev-0', singerB.id, 1), err => (
    codeOf(err) === 'POPULARITY_BALLOT_VOIDED'
  ))

  // 恢复选票后重新计入
  const modRestore = moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'restore',
    ballotIds: envCluster.ballotIds
  })
  assert.equal(modRestore.updatedCount, 6)
  assert.equal(getPopularityAdminState(client, event.id).totalVotes, 9)

  // reset-votes 连同日志表一并清空
  applyPopularityAction(client, event.id, 'reset-votes')
  const logsAfterReset = client.db.select().from(competitionPopularityVoteLogs).all()
  assert.equal(logsAfterReset.length, 0)

  cleanup(client, path)
})

test('记忆 AI 巡检：满20条自动微批巡检并将跨批次memoryNote传给后续批次与单票巡检', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!

  // 制造 20 条投票日志触发自动微批
  const sharedIp = popularityIpHash('secret-2', '198.51.100.88')
  for (let i = 0; i < 20; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `auto-dev-${i}`,
      singerA.id,
      0,
      i < 10 ? sharedIp : popularityIpHash('secret-2', `203.0.114.${i}`),
      {
        uaSummary: i < 10 ? 'Android/Chrome' : 'iOS/WeChat',
        envHash: i < 10 ? 'auto-same-env' : `auto-env-${i}`,
        dwellMs: i < 10 ? 700 : 4500,
        cookiePresent: i >= 10,
        qrNonce: 'qr-batch-1',
        qrAgeMs: 4000,
        qrRotateSeconds: 30
      }
    )
  }

  const capturedBodies: Array<Record<string, unknown>> = []
  const mockFetch: typeof fetch = async (_url, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    capturedBodies.push(parsed)
    const callIdx = capturedBodies.length
    const content = callIdx === 1
      ? JSON.stringify({
          verdict: 'suspect',
          confidence: 91,
          estimatedBrushCount: 10,
          headline: '第1-20票存在同环境集中刷票',
          findings: ['seq 1-10 来自同一硬件环境且停留低于1秒'],
          flaggedSeqs: [1, 2, 3],
          memoryNote: 'ip与env聚集在1-10号，持续注水选手1'
        })
      : JSON.stringify({
          verdict: 'watch',
          confidence: 78,
          estimatedBrushCount: 1,
          headline: '第21票延续前序可疑环境特征',
          findings: ['seq 21 沿用此前记忆中的异常环境标签'],
          flaggedSeqs: [21],
          memoryNote: '第21票仍属同一可疑环境延续'
        })
    return new Response(JSON.stringify({
      choices: [{ message: { content } }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  const fakeConfig = {
    baseUrl: 'http://127.0.0.1:18080',
    apiKey: 'test-key',
    model: 'test-model',
    timeoutMs: 15_000
  }

  const autoPromise = maybeTriggerAutoPopularityInspection(client, event.id, fakeConfig, { fetchImpl: mockFetch })
  assert.ok(autoPromise, '第20条日志应触发自动微批巡检')
  await autoPromise

  // 重复检查尚未到第40条，不应再次自动触发
  assert.equal(maybeTriggerAutoPopularityInspection(client, event.id, fakeConfig, { fetchImpl: mockFetch }), null)

  // 新增第21票并发起单票上下文 AI 巡检，验证 rollingMemory 已携带第1批的 memoryNote
  recordPopularityBallot(client, event.id, 'auto-dev-20', singerA.id, 0, sharedIp, {
    uaSummary: 'Android/Chrome',
    envHash: 'auto-same-env',
    dwellMs: 800,
    cookiePresent: false,
    qrNonce: 'qr-batch-2',
    qrAgeMs: 4000,
    qrRotateSeconds: 30
  })

  const reportMid = computePopularityGuardReport(client, event.id, { aiConfigured: true })
  assert.equal(reportMid.inspections.length, 1)
  assert.equal(reportMid.rollingMemory.length, 1)
  assert.equal(reportMid.rollingMemory[0]?.memoryNote, 'ip与env聚集在1-10号，持续注水选手1')

  const targetLog = reportMid.logs.find(l => l.seq === 21)!
  assert.ok(targetLog)
  const preparedSingle = preparePopularityInspection(client, event.id, {
    mode: 'single-log',
    triggerSource: 'manual',
    adminId: 'admin-1',
    logId: targetLog.id
  })
  assert.ok(preparedSingle)
  assert.equal(preparedSingle.digest.rollingMemory.length, 1)
  assert.equal(preparedSingle.digest.rollingMemory[0]?.memoryNote, 'ip与env聚集在1-10号，持续注水选手1')

  const singleResult = await runPopularityInspectionNow(client, event.id, fakeConfig, {
    mode: 'single-log',
    triggerSource: 'manual',
    adminId: 'admin-1',
    logId: targetLog.id
  }, { fetchImpl: mockFetch })
  assert.ok(singleResult)
  assert.deepEqual(singleResult.flaggedSeqs, [21])
  assert.equal(capturedBodies.length, 2)

  // 验证第二次调用 AI 时 user prompt 里真实包含第一批 memoryNote
  const secondMessages = capturedBodies[1]?.messages as Array<{ content: string }>
  assert.ok(secondMessages[1]?.content.includes('ip与env聚集在1-10号，持续注水选手1'))

  cleanup(client, path)
})

test('0087 微信口令领票与唯一索引：动态口令核验、同一微信号跨设备防重投', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const secret = 'fortress-wechat-secret-0123456789'
  const now = 1_795_534_500_000

  const idxRows = client.sqlite.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('competition_popularity_ballots_event_openid_slot_unique', 'competition_popularity_ballots_event_quarantined_idx') ORDER BY name`
  ).all() as Array<{ name: string }>
  assert.deepEqual(idxRows.map(r => r.name), [
    'competition_popularity_ballots_event_openid_slot_unique',
    'competition_popularity_ballots_event_quarantined_idx'
  ])

  const passcode = computePopularityWechatPasscode(secret, event.id, now)
  assert.match(passcode, /^\d{2}$/)
  assert.equal(verifyPopularityWechatPasscode(secret, event.id, passcode, now), true)
  assert.equal(verifyPopularityWechatPasscode(secret, event.id, passcode, now + 59_000), true)

  // 非投票指令返回 null 交给原校园助手
  assert.equal(
    handleWechatMpPopularityMessage(client, {
      fromUserName: 'oUser_001',
      content: '图书馆几点关门',
      siteOrigin: 'https://yx.huiliyill.cn',
      secret,
      now
    }),
    null
  )

  // 错误口令返回提示
  const wrongReply = handleWechatMpPopularityMessage(client, {
    fromUserName: 'oUser_001',
    content: '投票 00',
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now
  })
  assert.ok(wrongReply && wrongReply.includes('口令不正确'))

  // 正确口令秒发专属 vt 链接
  const okReply = handleWechatMpPopularityMessage(client, {
    fromUserName: 'oUser_001',
    content: `投票 ${passcode}`,
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now
  })
  assert.ok(okReply && okReply.includes('/singer/popularity?vt='))
  const match = /\?vt=([^\s]+)/.exec(okReply!)
  assert.ok(match)
  const ticketRaw = decodeURIComponent(match![1]!)
  const verified = verifyPopularityWechatTicket(secret, ticketRaw, now + 1000)
  assert.ok(verified)
  assert.equal(verified.eventId, event.id)
  assert.equal(verified.openIdHash, popularityOpenIdHash(secret, event.id, 'oUser_001'))

  // 同一微信号在手机浏览器首次投票
  const s1 = recordPopularityBallot(client, event.id, 'browser-dev-1', singers[0]!.id, 0, 'ip-1', {
    voterOpenidHash: verified.openIdHash,
    cookiePresent: true,
    dwellMs: 4000,
    uaSummary: 'iOS/WeChat'
  })
  assert.equal(s1.totalVotes, 1)
  assert.equal(s1.wechatVerified, true)

  // 同一微信号把 vt 转发给另一台设备（换了 deviceHash）再首投同一个人仅幂等不加票；投给别人受同一张票 revision/改票规则约束
  const issuedOther = issuePopularityWechatTicket(secret, event.id, verified.openIdHash, 600_000, now)
  assert.ok(verifyPopularityWechatTicket(secret, issuedOther.ticket, now))
  assert.throws(() => recordPopularityBallot(client, event.id, 'browser-dev-2', singers[1]!.id, 0, 'ip-2', {
    voterOpenidHash: verified.openIdHash,
    cookiePresent: true,
    dwellMs: 4000
  }), err => codeOf(err) === 'POPULARITY_CONFLICT')
  assert.equal(getPopularityAdminState(client, event.id).totalVotes, 1)

  // Fetch Metadata 校验与大屏会话哈希更新
  const browserEvt = {
    node: { req: { headers: { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } } }
  } as unknown as H3Event
  const scriptEvt = {
    node: { req: { headers: {} } }
  } as unknown as H3Event
  assert.equal(hasBrowserFetchMetadata(browserEvt), true)
  assert.equal(hasBrowserFetchMetadata(scriptEvt), false)
  updatePopularityDisplaySessionHash(client, event.id, 'session-hash-v1')
  applyPopularityAction(client, event.id, 'rotate-display-key')
  const stateAfterRotate = getPopularityPublicState(client, event.id, '')
  assert.equal(stateAfterRotate.requiresWechatTicket, true)

  cleanup(client, path)
})

test('0087 实时自动冻结与 AI 巡检直接执法：等距节拍隔离不计票，AI 直接作废与放行，人工放行免疫', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 1,
    votesPerVoter: 1,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'device_strict',
    autoQuarantine: true,
    aiAutoModerate: true
  })

  const attackerIp = popularityIpHash('secret-fortress', '198.51.100.99')
  const baseNow = Date.now() - 120_000

  // 模仿 popularity-flood-v2.mjs：单 IP 每 10 秒等距投同一选手、每票换新设备与独立 env、无 Fetch Metadata
  for (let i = 0; i < 6; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `flood-v2-dev-${i}`,
      singerA.id,
      0,
      attackerIp,
      {
        uaSummary: 'iOS/Safari',
        envHash: `flood-v2-env-${i}`,
        dwellMs: 3100,
        cookiePresent: true,
        qrNonce: 'qr-v2',
        qrAgeMs: 4000,
        qrRotateSeconds: 30,
        missingFetchMeta: true,
        now: baseNow + i * 10_000
      }
    )
  }

  // 再制造 1 张因为礼堂同基站+点得快被规则误冻的正常票（随后 AI 复核放行，再加 1 张人工放行票测免疫）
  recordPopularityBallot(
    client,
    event.id,
    'false-positive-dev',
    singerB.id,
    0,
    attackerIp,
    {
      uaSummary: 'iOS/WeChat',
      envHash: 'clean-unique-env',
      dwellMs: 1100,
      cookiePresent: true,
      missingFetchMeta: false,
      now: baseNow + 65_000
    }
  )

  const adminBeforeAi = getPopularityAdminState(client, event.id)
  const reportBeforeAi = computePopularityGuardReport(client, event.id, { aiConfigured: true })
  // 回溯连坐只覆盖同机（同 env/同指纹）兄弟票，因此这里冻结的是节拍成立后的第 4-6 票。
  assert.ok((adminBeforeAi.quarantinedVotes ?? 0) >= 3, '等距节拍票应实时自动冻结隔离')
  assert.ok(adminBeforeAi.totalVotes < 4, '被冻结隔离的高危票不得计入公开有效票')
  assert.equal(getPopularityPublicState(client, event.id, '').totalVotes, adminBeforeAi.totalVotes)

  // 找到所有 seq，让 AI 巡检直接自动作废前 6 票（flaggedSeqs: [1..6]），并自动放行第 7 票（releaseSeqs: [7]）
  const releaseSeq = reportBeforeAi.logs.find(l => l.singerId === singerB.id)!.seq
  const mockAi: typeof fetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          verdict: 'suspect',
          confidence: 95,
          estimatedBrushCount: 6,
          headline: 'seq 1-6 为同IP 10s 等距脚本刷票',
          findings: ['seq 1-6 每10s规律切换设备与env且无Fetch元数据', `seq ${releaseSeq} 为微信正常停留误冻票`],
          flaggedSeqs: [1, 2, 3, 4, 5, 6],
          releaseSeqs: [releaseSeq],
          memoryNote: 'ip 存在每10秒换env稳态刷票'
        })
      }
    }]
  }), { status: 200, headers: { 'content-type': 'application/json' } })

  // 触发冻结加急自动巡检（未满 20 条，因 hasNewQuarantined=true 且 >=3 条直接触发）
  const fastAuto = maybeTriggerAutoPopularityInspection(client, event.id, {
    baseUrl: 'http://127.0.0.1:18080',
    apiKey: 'k',
    model: 'm',
    timeoutMs: 10_000
  }, { fetchImpl: mockAi, hasNewQuarantined: true })
  assert.ok(fastAuto, '存在实时冻结票且未检>=3条时应触发快速自动巡检')
  await fastAuto

  const adminAfterAi = getPopularityAdminState(client, event.id)
  assert.equal(adminAfterAi.voidedVotes, 6, 'AI 巡检应直接将 seq 1-6 自动置为 voided=1')
  assert.equal(adminAfterAi.quarantinedVotes, 0, 'AI 巡检应直接放行第 7 票并清零冻结池')
  assert.equal(adminAfterAi.totalVotes, 1, '最终仅保留经过 AI 放行的 1 张正常票')
  assert.equal(adminAfterAi.results.find(r => r.singerId === singerA.id)?.count, 0)
  assert.equal(adminAfterAi.results.find(r => r.singerId === singerB.id)?.count, 1)

  const reportAfterAi = computePopularityGuardReport(client, event.id, { aiConfigured: true })
  assert.equal(reportAfterAi.inspections[0]?.autoVoidedCount, 6)
  assert.equal(reportAfterAi.inspections[0]?.autoReleasedCount, 1)

  // 管理员手动恢复其中第 1 票后应写入 admin-restored 豁免标记，后续 AI 再次标疑该票也不得二次作废
  const seq1BallotId = reportAfterAi.logs.find(l => l.seq === 1)!.ballotId!
  moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'release',
    ballotIds: [seq1BallotId],
    reason: '人工复核确认为线下观众'
  })
  const immuneResult = await runPopularityInspectionNow(client, event.id, {
    baseUrl: 'http://127.0.0.1:18080',
    apiKey: 'k',
    model: 'm',
    timeoutMs: 10_000
  }, {
    mode: 'manual-batch',
    triggerSource: 'manual',
    adminId: 'admin-1',
    fromSeq: 1,
    toSeq: 7
  }, {
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            verdict: 'suspect',
            confidence: 92,
            estimatedBrushCount: 1,
            headline: '复测仍怀疑 seq 1',
            findings: ['复核 seq 1'],
            flaggedSeqs: [1],
            releaseSeqs: [],
            memoryNote: '复核测试'
          })
        }
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  assert.ok(immuneResult)
  assert.equal(immuneResult.autoVoidedCount, 0, '管理员手动恢复放行后的选票应豁免 AI 二次作废')
  assert.equal(getPopularityAdminState(client, event.id).totalVotes, 2)

  cleanup(client, path)
})

test('混合模式第一票防刷与单人多票免误伤：无PoW/短停留/缺Cookie拦截，无痕切号自动冻结，微信3票同投不误报', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '混合模式',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true
  })

  // 1) 同 IP + 同 envHash 免关注连续切换设备刷第一票，应实时静默冻结隔离
  const brushIp = popularityIpHash('hybrid-secret-0123456789abcdef0123', '198.51.100.77')
  const brushEnv = 'hybrid-brush-env'
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(client, event.id, `hybrid-brush-dev-${i}`, singerA.id, 0, brushIp, {
      uaSummary: 'iOS/Safari',
      envHash: brushEnv,
      dwellMs: 1400,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  const adminAfterBrush = getPopularityAdminState(client, event.id)
  assert.ok((adminAfterBrush.quarantinedVotes ?? 0) >= 1, '同IP+同硬件环境切无痕刷第一票应进入静默冻结池')

  // 2) 单个关注公众号用户把 3 票全投同一位选手 B，实时风控与事后簇分析均不得误判为刷票
  const realIp = popularityIpHash('hybrid-secret-0123456789abcdef0123', '203.0.113.55')
  const realOpenId = 'real-wechat-openid-hash-001'
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(client, event.id, 'real-wx-dev-1', singerB.id, i, realIp, {
      uaSummary: 'iOS/WeChat',
      envHash: 'real-iphone-env',
      dwellMs: 2500,
      cookiePresent: true,
      missingFetchMeta: false,
      voterOpenidHash: realOpenId
    })
  }
  // 2.5) 4 台不同 IP、同款 iPhone envHash 投不同选手，不得误判为同环境刷票
  for (let i = 0; i < 4; i += 1) {
    const devId = `same-iphone-diff-ip-dev-${i}`
    const targetSinger = singers[i % singers.length]!
    recordPopularityBallot(
      client,
      event.id,
      devId,
      targetSinger.id,
      0,
      popularityIpHash('hybrid-secret-0123456789abcdef0123', `203.0.115.${10 + i}`),
      {
        uaSummary: 'iOS/WeChat',
        envHash: 'shared-iphone15-pro-env',
        dwellMs: 2800,
        cookiePresent: true,
        missingFetchMeta: false
      }
    )
  }

  const report = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  const wxLogs = report.logs.filter(log => log.singerId === singerB.id && log.wechatVerified)
  assert.equal(wxLogs.length, 3)
  assert.ok(wxLogs.every(log => log.effectiveScore < 30), '单个微信观众连投3票同选手不应被误标为 watch/suspect')
  assert.ok(
    report.logs.filter(log => log.uaSummary === 'iOS/WeChat' && !log.wechatVerified).every(log => log.effectiveScore < 30),
    '不同 IP 下同款手机观众不应因 envHash 相同而被误判为可疑'
  )
  assert.equal(getPopularityAdminState(client, event.id).results.find(r => r.singerId === singerB.id)?.count, 4)

  // 3) 通过真实 H3 路由入口验证免关注第一票的 Cookie / 1200ms 停留 / PoW 拦截与放行
  assert.equal(HYBRID_FIRST_VOTE_MIN_DWELL_MS, 1200)
  const testSecret = '0'.repeat(32)
  const prevDbPath = process.env.NUXT_DATABASE_PATH
  const prevSecret = process.env.NUXT_ADMIN_SESSION_SECRET
  const prevSiteUrl = process.env.NUXT_PUBLIC_SITE_URL
  process.env.NUXT_DATABASE_PATH = path
  process.env.NUXT_ADMIN_SESSION_SECRET = testSecret
  process.env.NUXT_PUBLIC_SITE_URL = 'https://yx.huiliyill.cn'

  const g = globalThis as {
    useRuntimeConfig?: (e?: H3Event) => Record<string, unknown>
    getHeader?: typeof getHeader
    getMethod?: typeof getMethod
    getRequestURL?: typeof getRequestURL
    readRawBody?: typeof readRawBody
    setHeader?: typeof setHeader
    createError?: typeof createError
  }
  const prevRuntimeConfig = g.useRuntimeConfig
  const prevGetHeader = g.getHeader
  const prevGetMethod = g.getMethod
  const prevGetRequestURL = g.getRequestURL
  const prevReadRawBody = g.readRawBody
  const prevSetHeader = g.setHeader
  const prevCreateError = g.createError
  g.useRuntimeConfig = () => ({
    databasePath: path,
    adminSessionSecret: testSecret,
    public: { siteUrl: 'https://yx.huiliyill.cn' }
  })
  g.getHeader = getHeader
  g.getMethod = getMethod
  g.getRequestURL = getRequestURL
  g.readRawBody = readRawBody
  g.setHeader = setHeader
  g.createError = createError

  try {
    const app = createApp()
    const router = createRouter()
    router.post('/api/public/competition/popularity/vote', eventHandler(e => handlePopularityVote(e)))
    app.use(router)
    const webHandler = toWebHandler(app)

    const deviceId = 'a'.repeat(32)
    const signedDeviceCookie = signPopularityDeviceCookie(testSecret, deviceId)
    const deviceHash = hashOpaqueToken(testSecret, 'competition-popularity-device', deviceId)
    const deviceToken = `${Buffer.from(`${event.id}.${deviceId}`).toString('base64url')}`
    void deviceToken

    // 缺少 PoW 的免关注请求 -> 403 INVALID_VOTE_PROOF
    const oldTicket = issuePopularityPageTicket(testSecret, event.id, deviceHash, 0, Date.now() - 2000)
    const noPowRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedDeviceCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: oldTicket
      })
    }))
    assert.equal(noPowRes.status, 403)
    const noPowBody = await noPowRes.json() as { data?: { blockCode?: string } }
    assert.equal(noPowBody.data?.blockCode, 'INVALID_VOTE_PROOF')

    // 停留不足 1200ms（即便带正确 PoW）-> 403 TOO_FAST_SUBMIT
    const fastTicket = issuePopularityPageTicket(testSecret, event.id, deviceHash, 0, Date.now() - 500)
    const fastPow = solvePopularityVotePow(fastTicket, singerB.id)
    const fastRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedDeviceCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: fastTicket,
        pow: fastPow
      })
    }))
    assert.equal(fastRes.status, 403)
    const fastBody = await fastRes.json() as { data?: { blockCode?: string } }
    assert.equal(fastBody.data?.blockCode, 'TOO_FAST_SUBMIT')

    // 带匹配 Cookie、停留 >= 1200ms 且带正确 PoW：干净设备没有任何历史证据，
    // 自适应人机校验不打扰，直接放行。
    const validPow = solvePopularityVotePow(oldTicket, singerB.id)
    const okRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedDeviceCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: oldTicket,
        pow: validPow,
        env: { tz: 'Asia/Shanghai', lang: 'zh-CN', screen: '390x840', touch: 5, cores: 6, dpr: 300, wd: false, fp: 'E2E-Browser-FP-ABC123' }
      })
    }))
    assert.equal(okRes.status, 200, '干净设备的首票不应被要求填验证码')
    const okBody = await okRes.json() as { votesUsed: number, votesRemaining: number }
    assert.equal(okBody.votesUsed, 1)
    assert.equal(okBody.votesRemaining, 0)

    // 该选手此前已有直接落库的测试票，按指纹字段精确定位本次 HTTP 投票写入的那一行。
    const fpBallot = client.db.select().from(competitionPopularityBallots)
      .all()
      .find(row => row.clientFp === 'e2e-browser-fp-abc123')
    assert.ok(fpBallot, '投票成功应把指纹按小写归一化后落库')
    assert.equal(fpBallot.singerId, singerB.id)
    assert.equal(typeof fpBallot.envHash, 'string', '指纹不应改变实时 envHash 的写入')

    // 该设备出现被判定的票之后，同设备的下一票才叫人机校验。
    client.sqlite.prepare(
      'UPDATE competition_popularity_ballots SET quarantined = 1, quarantined_reason = ? WHERE event_id = ? AND device_hash = ?'
    ).run('测试：该设备已被判定', event.id, deviceHash)
    const flaggedRevision = getPopularityPublicState(client, event.id, deviceHash).revision
    const flaggedTicket = issuePopularityPageTicket(testSecret, event.id, deviceHash, flaggedRevision, Date.now() - 5000)
    const flaggedRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedDeviceCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: flaggedRevision,
        pageTicket: flaggedTicket,
        pow: solvePopularityVotePow(flaggedTicket, singerB.id)
      })
    }))
    assert.equal(flaggedRes.status, 403, '被判定的设备再投票应要求人机校验')
    const flaggedBody = await flaggedRes.json() as { data?: { blockCode?: string } }
    assert.equal(flaggedBody.data?.blockCode, 'CAPTCHA_REQUIRED')

    // 后台开关：关掉「可疑流量弹验证码」后，即便设备已被判定也直接放行。
    const castGuestVote = (rawDeviceId: string, ticket: string, pow: string, singerId: string, revision: number) =>
      webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'origin': 'https://yx.huiliyill.cn',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
          'cookie': `yeu_popularity_device=${signPopularityDeviceCookie(testSecret, rawDeviceId)}`,
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty'
        },
        body: JSON.stringify({ singerId, revision, pageTicket: ticket, pow })
      }))

    const adminSettings = () => getPopularityAdminState(client, event.id).settings
    const setCaptchaEnabled = (captchaEnabled: boolean) => {
      updatePopularitySettings(client, event.id, { ...adminSettings(), captchaEnabled })
      assert.equal(adminSettings().captchaEnabled, captchaEnabled, '后台开关应能往返读写')
    }

    setCaptchaEnabled(false)
    assert.equal(adminSettings().captchaEnabled, false)
    const offRes = await castGuestVote(
      deviceId,
      flaggedTicket,
      solvePopularityVotePow(flaggedTicket, singerB.id),
      singerB.id,
      flaggedRevision
    )
    assert.notEqual((await offRes.json() as { data?: { blockCode?: string } }).data?.blockCode, 'CAPTCHA_REQUIRED', '关闭开关后不应再出现 CAPTCHA_REQUIRED 拦截')

    setCaptchaEnabled(true)
    const onDeviceId = 'c'.repeat(32)
    const onDeviceHash = hashOpaqueToken(testSecret, 'competition-popularity-device', onDeviceId)
    const onTicket = issuePopularityPageTicket(testSecret, event.id, onDeviceHash, 0, Date.now() - 5000)
    assert.equal(adminSettings().captchaEnabled, true)
    const cleanGuestRes = await castGuestVote(
      onDeviceId,
      onTicket,
      solvePopularityVotePow(onTicket, singers[0]!.id),
      singers[0]!.id,
      0
    )
    assert.equal(cleanGuestRes.status, 200, '开关打开时干净设备仍然不打扰，只有可疑设备才弹验证码')

    // 0104：HTTP 入口写入的拦截/投票流水都要带明文 IP（本测试没有 TCP peer，按实现回退为 unknown）
    const httpLogs = client.sqlite.prepare(
      `SELECT action, ip FROM competition_popularity_vote_logs WHERE event_id = ? AND device_hash = ? ORDER BY seq`
    ).all(event.id, deviceHash) as Array<{ action: string, ip: string }>
    assert.ok(httpLogs.length >= 3, `HTTP 入口应留下拦截与成功投票流水，实际 ${httpLogs.length} 条`)
    assert.ok(httpLogs.every(row => row.ip === 'unknown'), `流水明文 IP 应取 getClientIpAddress 结果，实际 ${JSON.stringify(httpLogs)}`)
  } finally {
    g.useRuntimeConfig = prevRuntimeConfig
    g.getHeader = prevGetHeader
    g.getMethod = prevGetMethod
    g.getRequestURL = prevGetRequestURL
    g.readRawBody = prevReadRawBody
    g.setHeader = prevSetHeader
    g.createError = prevCreateError
    if (prevDbPath === undefined) delete process.env.NUXT_DATABASE_PATH
    else process.env.NUXT_DATABASE_PATH = prevDbPath
    if (prevSecret === undefined) delete process.env.NUXT_ADMIN_SESSION_SECRET
    else process.env.NUXT_ADMIN_SESSION_SECRET = prevSecret
    if (prevSiteUrl === undefined) delete process.env.NUXT_PUBLIC_SITE_URL
    else process.env.NUXT_PUBLIC_SITE_URL = prevSiteUrl
    cleanup(client, path)
  }
})
test('client_fp：同一浏览器指纹跨 4 台设备投同一选手，巡检抬到 70 分并单独成簇', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 2,
    votesPerVoter: 1,
    allowRepeatVote: false,
    qrRotateSeconds: 30,
    showResults: true,
    autoQuarantine: false
  })
  const singerA = singers[0]!
  const sharedFingerprint = 'shared-browser-fp-0123456789abcdef'

  // 4 台设备：IP 与 envHash 各不相同，只有浏览器指纹一致 —— 只应触发指纹规则。
  for (let i = 0; i < 4; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `fp-dev-${i}`,
      singerA.id,
      0,
      popularityIpHash('secret-1', `198.51.100.${100 + i}`),
      {
        uaSummary: 'iOS/WeChat',
        envHash: `fp-env-${i}`,
        clientFp: sharedFingerprint,
        dwellMs: 4200,
        cookiePresent: true,
        qrNonce: `qr-fp-${i}`,
        qrAgeMs: 5000,
        qrRotateSeconds: 30
      }
    )
  }

  const report = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  const fpCluster = report.clusters.find(cluster => cluster.kind === 'fp')
  assert.ok(fpCluster, '同指纹 4 台设备应形成一个 fp 簇')
  assert.equal(fpCluster.ballotCount, 4)
  assert.ok(fpCluster.maxSuspicionScore >= 70, `同指纹簇分数应不低于 70，实际 ${fpCluster.maxSuspicionScore}`)
  assert.equal(fpCluster.topSingerName, singerA.name)
  cleanup(client, path)
})

test('client_fp：同一设备（同一 deviceHash）持同一指纹连投多票，不触发指纹规则', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 10,
    votesPerVoter: 3,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    autoQuarantine: false
  })

  // 真实观众：一台设备一个 deviceHash，三票投给不同选手。
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      'single-device-hash',
      singers[i]!.id,
      i,
      popularityIpHash('secret-1', '198.51.100.200'),
      {
        uaSummary: 'iOS/WeChat',
        envHash: 'single-device-env',
        clientFp: 'same-device-browser-fp',
        dwellMs: 3200,
        cookiePresent: true,
        qrNonce: 'qr-single',
        qrAgeMs: 5000,
        qrRotateSeconds: 30
      }
    )
  }

  const report = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  assert.equal(report.clusters.find(cluster => cluster.kind === 'fp'), undefined, '同一设备不应形成指纹簇')
  cleanup(client, path)
})

test('共用出口免误伤：礼堂同一 WiFi 下 6 台不同手机构成聚集分但无机器证据，不自动冻结', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA] = singers as [typeof singers[number]]

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '现场扫码',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 3,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    autoQuarantine: true,
    aiAutoModerate: true
  })

  // 真实观众：同一出口 IP，各自不同手机（envHash 各不相同），都投人气最高的同一位选手。
  const sharedIp = popularityIpHash('secret-1', '198.51.100.88')
  for (let i = 0; i < 6; i += 1) {
    recordPopularityBallot(client, event.id, `crowd-device-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `crowd-iphone-${i}`,
      clientFp: `crowd-fp-${i}`,
      dwellMs: 2600 + i * 250,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }

  const admin = getPopularityAdminState(client, event.id)
  assert.equal(admin.quarantinedVotes ?? 0, 0, '同一出口的正常观众不应进入冻结池')
  assert.equal(admin.results.find(r => r.singerId === singerA.id)?.count, 6, '正常观众的票应全部计入')

  // 同一出口 + 同一台机器换多个指纹环境投同一选手，属于机器证据，仍应进入冻结池。
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(client, event.id, 'crowd-rotator-device', singerA.id, i, sharedIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `crowd-rotator-${i}`,
      clientFp: `crowd-rotator-fp-${i}`,
      dwellMs: 3000,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  assert.ok(
    (getPopularityAdminState(client, event.id).quarantinedVotes ?? 0) >= 1,
    '同一设备换指纹环境仍应实时冻结'
  )
  const crowdFrozen = client.sqlite.prepare(
    `SELECT COUNT(*) AS n FROM competition_popularity_ballots
     WHERE event_id = ? AND quarantined = 1 AND device_hash LIKE 'crowd-device-%'`
  ).get(event.id) as { n: number }
  assert.equal(crowdFrozen.n, 0, '回溯连坐不能冻结同一出口下的其他正常观众')
  cleanup(client, path)
})

function tailSweepFetch(flaggedBatches: number[][]): { fetchImpl: typeof fetch, calls: () => number } {
  let call = 0
  const fetchImpl: typeof fetch = async () => {
    const seqs = flaggedBatches[call] ?? []
    call += 1
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            verdict: 'suspect',
            confidence: 95,
            estimatedBrushCount: seqs.length,
            headline: `seq ${seqs.join(',')} 同出口免核验连投`,
            findings: ['同 IP 换设备连投同一选手，全部未微信核验'],
            flaggedSeqs: seqs,
            releaseSeqs: [],
            memoryNote: '同出口连投'
          })
        }
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl, calls: () => call }
}

test('巡检水位：脚本停止后不足一批的尾巴必须由补扫作废，不能烂在库里', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const sharedIp = popularityIpHash('secret-9', '203.0.113.7')

  // 先 20 条够一批，脚本又灌了 7 条后被掐断：这 7 条就是线上 2026-11-28 的漏检形态
  for (let i = 0; i < 20; i += 1) {
    recordPopularityBallot(client, event.id, `tail-dev-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'Android/Chrome',
      envHash: `tail-env-${i}`,
      clientFp: `tail-fp-${i}`,
      dwellMs: 1500,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  // 模型一律不标：这条用例只测分批水位与补扫，执法语义由孤立票/批级模式各自的用例覆盖。
  const mock = tailSweepFetch([[], []])
  // 拉票团节奏忽长忽短：不为命中的是「批级模式执法」，这条用例只测分批水位与补扫。
  const restampLog = client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
  )
  const scatter = [5_000, 47_000, 3_000, 120_000, 8_000, 61_000, 15_000]
  let witness = Date.now() - 30 * 60_000
  const restampRange = (from: number, to: number) => {
    for (let seq = from; seq <= to; seq += 1) {
      witness += scatter[seq % scatter.length]!
      restampLog.run(witness, event.id, seq)
    }
  }
  restampRange(1, 20)

  const firstBatch = maybeTriggerAutoPopularityInspection(client, event.id, config, { fetchImpl: mock.fetchImpl })
  assert.ok(firstBatch, '满 20 条应照常触发第一批自动巡检')
  await firstBatch

  for (let i = 20; i < 27; i += 1) {
    recordPopularityBallot(client, event.id, `tail-dev-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'Android/Chrome',
      envHash: `tail-env-${i}`,
      clientFp: `tail-fp-${i}`,
      dwellMs: 1500,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }

  restampRange(21, 27)
  const backlog = readPopularityInspectionBacklog(client, event.id)
  assert.equal(backlog.latestSeq, 27)
  assert.equal(backlog.lastToSeq, 20)
  assert.equal(backlog.pendingCount, 7, '第一批之后 seq 21-27 仍是无人巡检的尾巴')
  assert.equal(getPopularityAdminState(client, event.id).voidedVotes, 0, '模型没标，第一批不该扣票')

  const swept = await sweepPopularityInspectionBacklog(client, event.id, config, { fetchImpl: mock.fetchImpl })
  assert.equal(swept.batches, 1)
  assert.equal(swept.inspected, 7, '补扫必须把 21-27 全部纳入 digest')
  assert.equal(swept.voided, 0, '模型没标，补扫只走巡检不扣票')
  assert.equal(readPopularityInspectionBacklog(client, event.id).pendingCount, 0, '补扫后水位必须追上最新 seq')
  assert.equal(getPopularityAdminState(client, event.id).voidedVotes, 0)

  // 无积压时不得白烧一次模型调用
  const idle = await sweepPopularityInspectionBacklog(client, event.id, config, { fetchImpl: mock.fetchImpl })
  assert.equal(idle.batches, 0)
  assert.equal(mock.calls(), 2)

  cleanup(client, path)
})

test('孤立票护栏：脚本收手 14 分钟后真人补投的一票，不因「同IP集中」被整片连坐作废', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const sharedIp = popularityIpHash('secret-11', '203.0.113.9')

  // 6 票机器洪流（10 秒节拍）
  for (let i = 0; i < 6; i += 1) {
    recordPopularityBallot(client, event.id, `solo-bot-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'Android/Chrome',
      envHash: `solo-bot-env-${i}`,
      clientFp: `solo-bot-fp-${i}`,
      dwellMs: 800,
      cookiePresent: false
    })
  }
  // 第 7 票：真人隔了 14 分钟才来，同一出口、带 cookie、停留正常
  recordPopularityBallot(client, event.id, 'solo-real-user', singerA.id, 0, sharedIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'solo-real-env',
    dwellMs: 2400,
    cookiePresent: true
  })
  client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = 7'
  ).run(Date.now() - 14 * 60_000, event.id)

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock: typeof fetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          verdict: 'suspect',
          confidence: 99,
          estimatedBrushCount: 7,
          headline: 'ip 同簇连投，尾票应作废',
          findings: ['seq1-6 机器洪流', 'seq7 同簇尾巴'],
          flaggedSeqs: [1, 2, 3, 4, 5, 6, 7],
          releaseSeqs: [],
          memoryNote: '同出口历史脏'
        })
      }
    }]
  }), { status: 200, headers: { 'content-type': 'application/json' } })

  const result = await runPopularityInspectionNow(client, event.id, config, {
    mode: 'singer-focus',
    triggerSource: 'manual',
    adminId: 'admin-1',
    singerId: singerA.id
  }, { fetchImpl: mock })

  assert.ok(result)
  assert.equal(result.autoVoidedCount, 6, '只作废 6 条机器洪流')
  const solo = client.sqlite.prepare(
    `SELECT voided, voided_by FROM competition_popularity_ballots WHERE device_hash = 'solo-real-user'`
  ).get() as { voided: number, voided_by: string | null }
  assert.equal(solo.voided, 0, '孤立真人票不得自动作废')
  assert.equal(solo.voided_by, null)

  cleanup(client, path)
})

test('孤立票护栏不放过代理池：每个出口只出现一次，靠同选手簇作废', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!

  // 3 票三秒内投同一选手，但每票换一个出口（与线上刷票脚本一致），设备/环境/指纹全不重复
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(
      client,
      event.id,
      `pool-dev-${i}`,
      singerA.id,
      0,
      popularityIpHash('secret-12', `203.0.116.${i + 1}`),
      {
        uaSummary: 'Android/Chrome',
        envHash: `pool-env-${i}`,
        clientFp: `pool-fp-${i}`,
        dwellMs: 2200,
        cookiePresent: true
      }
    )
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock: typeof fetch = async () => new Response(JSON.stringify({
    choices: [{
      message: {
        content: JSON.stringify({
          verdict: 'suspect',
          confidence: 88,
          estimatedBrushCount: 3,
          headline: '同一选手三秒内被三个新出口灌票',
          findings: ['seq1-3 换设备换出口连投同一选手'],
          flaggedSeqs: [1, 2, 3],
          releaseSeqs: [],
          memoryNote: '代理池簇'
        })
      }
    }]
  }), { status: 200, headers: { 'content-type': 'application/json' } })

  const result = await runPopularityInspectionNow(client, event.id, config, {
    mode: 'singer-focus',
    triggerSource: 'manual',
    adminId: 'admin-1',
    singerId: singerA.id
  }, { fetchImpl: mock })

  assert.ok(result)
  assert.equal(result.autoVoidedCount, 3, '换出口连投同一选手的簇必须整片作废，不能被「每出口只一票」放过')

  cleanup(client, path)
})

test('孤立票判据单测：同出口无邻居、同选手无簇才算孤立', () => {
  const log = (seq: number, atMs: number, extra: Partial<PopularityInspectionDigest['logs'][number]> = {}) => ({
    seq,
    at: '00:00:00',
    atMs,
    action: 'cast',
    blockCode: null,
    singer: '林敬凯',
    prevSinger: null,
    dwellMs: 2400,
    cookiePresent: true,
    ua: 'iOS/WeChat',
    device: `dev-${seq}`,
    ip: `ip-${seq}`,
    env: `env-${seq}`,
    fp: `fp-${seq}`,
    qr: null,
    score: 52,
    status: 'valid' as const,
    wechatVerified: false,
    adminProtected: false,
    ipBurst: 1,
    ipGapMs: null,
    reasons: [],
    ...extra
  })
  const base = 1_795_891_000_000

  assert.equal(
    isPopularitySoloVoteSafe(log(1, base), [log(1, base), log(2, base + 14 * 60_000)]),
    true,
    '隔了 14 分钟才来的一票，周边没有同出口邻居、同选手也没有簇，必须豁免'
  )
  assert.equal(
    isPopularitySoloVoteSafe(log(1, base), [log(1, base), log(2, base + 3_000), log(3, base + 6_000)]),
    false,
    '三票换三个出口三秒内投同一选手，属于代理池簇，不许豁免'
  )
  assert.equal(
    isPopularitySoloVoteSafe(
      log(1, base, { dwellMs: 20_000 }),
      [
        log(1, base, { dwellMs: 20_000 }),
        log(2, base + 20_000, { dwellMs: 20_000 }),
        log(3, base + 40_000, { dwellMs: 20_000 })
      ]
    ),
    true,
    '同出口下三个人间隔二十秒投同一人、各自停留二十秒：校园网下课常态，必须豁免'
  )
  assert.equal(
    isPopularitySoloVoteSafe(log(1, base, { score: 88 }), [log(1, base, { score: 88 })]),
    false,
    '分数到 80 以上直接可作废'
  )
})

test('出口漂移判据：本批只有一条干净日志，也按出口画像否决孤立票豁免', () => {
  const base = 1_795_891_000_000
  const clean = {
    seq: 1,
    at: '00:00:00',
    atMs: base,
    action: 'cast' as const,
    blockCode: null,
    singer: '林敬凯',
    prevSinger: null,
    dwellMs: 3_400,
    cookiePresent: true,
    ua: 'iOS/WeChat',
    device: 'dev-clean',
    ip: 'ip_7f3a91',
    env: 'env-clean',
    fp: 'fp-clean',
    qr: null,
    score: 30,
    status: 'valid' as const,
    wechatVerified: false,
    adminProtected: false,
    ipBurst: 1,
    ipGapMs: null,
    reasons: [] as string[]
  }

  assert.equal(
    isPopularitySoloVoteSafe(clean, [clean]),
    true,
    '单条干净日志、同出口无邻居、同选手无簇时保持豁免'
  )

  assert.equal(
    isPopularitySoloVoteSafe(clean, [clean], [{
      ip: 'ip_7f3a91',
      logs: 1,
      distinctFps: 1,
      windowLogs: 300,
      windowDistinctFps: 300,
      windowIntervalCv: 0.04,
      windowTopSingerShare: 1,
      driftSuspected: true
    }]),
    false,
    '同一出口两小时 300 票、每票换指纹、间隔等距且全喂一人，跨批证据必须否决豁免'
  )

  assert.equal(
    isPopularitySoloVoteSafe(clean, [clean], [{
      ip: 'ip_7f3a91',
      logs: 1,
      distinctFps: 1,
      windowLogs: 320,
      windowDistinctFps: 260,
      windowIntervalCv: 1.72,
      windowTopSingerShare: 0.31,
      driftSuspected: false
    }]),
    true,
    '校园网高峰条数同样多，但间隔散乱、票分散给多个选手，不能连坐'
  )
})

test('票龄兜底：不足一批的慢速单票超时后也必须由投票路径拉起巡检', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const sharedIp = popularityIpHash('secret-slow-egress', '203.0.113.9')

  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(client, event.id, `slow-dev-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'iPhone/WeChat',
      envHash: `slow-env-${i}`,
      clientFp: `slow-fp-${i}`,
      dwellMs: 3_200,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[1, 2, 3]])
  const backlog = readPopularityInspectionBacklog(client, event.id)
  assert.equal(backlog.pendingCount, 3, '三条日志远不到一批')
  assert.ok(backlog.oldestPendingAt > 0, '必须能读到最早未巡检日志的时间')

  assert.equal(
    maybeTriggerAutoPopularityInspection(client, event.id, config, {
      fetchImpl: mock.fetchImpl,
      now: backlog.oldestPendingAt + POPULARITY_MAX_PENDING_AGE_MS - 1
    }),
    null,
    '票龄没到阈值前，请求路径不应额外烧 AI 额度'
  )

  const stale = maybeTriggerAutoPopularityInspection(client, event.id, config, {
    fetchImpl: mock.fetchImpl,
    now: backlog.oldestPendingAt + POPULARITY_MAX_PENDING_AGE_MS + 1
  })
  assert.ok(stale, 'pendingCount 不足一批但票龄超时，必须兜底拉起巡检')
  await stale
  assert.equal(readPopularityInspectionBacklog(client, event.id).pendingCount, 0)
  assert.equal(getPopularityAdminState(client, event.id).voidedVotes, 3)

  cleanup(client, path)
})

test('出口画像：等距换指纹灌同一个人会被标出，人多且分散的校园网不会被误标', () => {
  const buildEgress = (spreadSingers: boolean) => {
    const { client, path: dbPath } = tempDb()
    runMigrations(client)
    const { event, singers } = createEventWithSingers(client)
    const egressHash = popularityIpHash('secret-profile', '203.0.113.20')
    const base = Date.now() - 60 * 60_000

    for (let i = 0; i < 45; i += 1) {
      const singer = spreadSingers ? singers[i % singers.length]! : singers[0]!
      recordPopularityBallot(client, event.id, `prof-dev-${i}`, singer.id, 0, egressHash, {
        uaSummary: 'iPhone/WeChat',
        envHash: `prof-env-${i}`,
        clientFp: `prof-fp-${i}`,
        dwellMs: 3_400,
        cookiePresent: true,
        missingFetchMeta: false
      })
    }

    const restamp = client.sqlite.prepare(
      'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
    )
    let cursor = base
    for (let i = 0; i < 45; i += 1) {
      cursor += spreadSingers ? 2_000 + ((i * 7919) % 90_000) : 50_000
      restamp.run(cursor, event.id, i + 1)
    }

    const prepared = preparePopularityInspection(client, event.id, { fromSeq: 1, toSeq: 45 })
    const entry = prepared?.digest.egress?.[0]
    cleanup(client, dbPath)
    return entry
  }

  const drifting = buildEgress(false)
  assert.ok(drifting, '必须产出出口画像')
  assert.equal(drifting.windowLogs, 45, '窗口条数按整段算，而不是本批')
  assert.equal(drifting.windowDistinctFps, 45, '每票一套新指纹')
  assert.ok(drifting.windowIntervalCv != null && drifting.windowIntervalCv <= 0.01, '等距节奏的变异系数应接近 0')
  assert.equal(drifting.windowTopSingerShare, 1)
  assert.equal(drifting.driftSuspected, true, '等距 + 换指纹 + 全喂一人必须标为出口漂移')

  const organic = buildEgress(true)
  assert.ok(organic, '必须产出出口画像')
  assert.equal(organic.windowLogs, 45)
  assert.ok(organic.windowIntervalCv != null && organic.windowIntervalCv > 0.2, '真人投票节奏散乱')
  assert.ok(organic.windowTopSingerShare < 0.8, '票分散给多个选手')
  assert.equal(organic.driftSuspected, false, '校园网高峰不能因为出口人多就被标成注水')
})

test('出口漂移直接执法：模型一条 seq 都没标，等距换指纹的整段仍被作废', async () => {
  const { client, path: dbPath } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const egressHash = popularityIpHash('secret-drift-enforce', '203.0.113.31')
  const base = Date.now() - 60 * 60_000

  for (let i = 0; i < 45; i += 1) {
    recordPopularityBallot(client, event.id, `drift-dev-${i}`, singerA.id, 0, egressHash, {
      uaSummary: 'iPhone/WeChat',
      envHash: `drift-env-${i}`,
      clientFp: `drift-fp-${i}`,
      dwellMs: 3_400,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  const restamp = client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
  )
  let cursor = base
  for (let i = 0; i < 45; i += 1) {
    cursor += 50_000
    restamp.run(cursor, event.id, i + 1)
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[]])
  const item = await runPopularityInspectionNow(
    client,
    event.id,
    config,
    { mode: 'auto-batch', fromSeq: 1, toSeq: 20 },
    { fetchImpl: mock.fetchImpl }
  )
  assert.ok(item, '巡检结果必须落库')

  const voided = client.sqlite.prepare(
    'SELECT COUNT(*) AS total, MAX(voided_reason) AS reason FROM competition_popularity_ballots WHERE event_id = ? AND voided = 1'
  ).get(event.id) as { total: number, reason: string | null }
  assert.ok(voided.total >= 20, `模型没标任何 seq 也要按出口漂移作废本批，实际作废 ${voided.total}`)
  assert.match(String(voided.reason), /出口漂移/, '作废原因必须写清是出口漂移证据')

  cleanup(client, dbPath)
})

test('批级模式直接执法：模型只标了 1 条，同出口等距灌同一人的整批也全被作废', async () => {
  const { client, path: dbPath } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const egressHash = popularityIpHash('secret-batch-mode', '203.0.113.44')
  const base = Date.now() - 40 * 60_000

  for (let i = 0; i < 20; i += 1) {
    recordPopularityBallot(client, event.id, `batch-dev-${randomUUID()}`, singerA.id, 0, egressHash, {
      uaSummary: 'iPhone/WeChat',
      envHash: `batch-env-${randomUUID()}`,
      clientFp: randomUUID(),
      dwellMs: 3_400,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  const restamp = client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
  )
  let cursor = base
  for (let i = 0; i < 20; i += 1) {
    cursor += 50_000
    restamp.run(cursor, event.id, i + 1)
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[1]])
  await runPopularityInspectionNow(
    client,
    event.id,
    config,
    { mode: 'auto-batch', fromSeq: 1, toSeq: 20 },
    { fetchImpl: mock.fetchImpl }
  )

  const voided = client.sqlite.prepare(
    'SELECT COUNT(*) AS total FROM competition_popularity_ballots WHERE event_id = ? AND voided = 1'
  ).get(event.id) as { total: number }
  assert.equal(voided.total, 20, '模型只标 1 条，批级模式必须补齐整批 20 条')

  cleanup(client, dbPath)
})

test('批级模式不误伤拉票团：同出口但票分散、间隔散乱时只按模型标注处理', async () => {
  const { client, path: dbPath } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const egressHash = popularityIpHash('secret-batch-organic', '203.0.113.45')
  const base = Date.now() - 40 * 60_000

  for (let i = 0; i < 20; i += 1) {
    const singer = singers[i % singers.length]!
    recordPopularityBallot(client, event.id, `organic-dev-${i}`, singer.id, 0, egressHash, {
      uaSummary: 'iPhone/WeChat',
      envHash: `organic-env-${i}`,
      clientFp: `organic-fp-${i}`,
      dwellMs: 4_100,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  const restamp = client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
  )
  let cursor = base
  for (let i = 0; i < 20; i += 1) {
    cursor += 2_000 + ((i * 7919) % 90_000)
    restamp.run(cursor, event.id, i + 1)
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[1]])
  await runPopularityInspectionNow(
    client,
    event.id,
    config,
    { mode: 'auto-batch', fromSeq: 1, toSeq: 20 },
    { fetchImpl: mock.fetchImpl }
  )

  const voided = client.sqlite.prepare(
    'SELECT COUNT(*) AS total FROM competition_popularity_ballots WHERE event_id = ? AND voided = 1'
  ).get(event.id) as { total: number }
  // 同出口但每票各自独立设备、间隔散乱：既不批级连坐，模型单点标注也只能转人工复核。
  assert.equal(voided.total, 0, '现场拉票团不能被批级模式连坐，孤立单点标注也不自动作废')

  cleanup(client, dbPath)
})

test('校园网下课集中扫码：同出口 20 票间隔规整，但真人停留十几秒，不得触发批级作废', async () => {
  const { client, path: dbPath } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  // 整栋宿舍一个 NAT 出口：20 个人各用各的手机，投完还回页面上看结果。
  const egressHash = popularityIpHash('secret-campus-nat', '10.20.30.40')
  const base = Date.now() - 40 * 60_000
  const dwellPool = [8_600, 11_400, 7_900, 13_200, 9_700, 10_300, 16_800, 8_100, 12_600, 14_400]
  const hex32 = () => randomUUID().replace(/-/g, '')

  for (let i = 0; i < 20; i += 1) {
    recordPopularityBallot(client, event.id, hex32(), singerA.id, 0, egressHash, {
      uaSummary: 'Android/WeChat',
      envHash: hex32(),
      clientFp: hex32(),
      dwellMs: dwellPool[i % dwellPool.length]!,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }
  const restamp = client.sqlite.prepare(
    'UPDATE competition_popularity_vote_logs SET created_at = ? WHERE event_id = ? AND seq = ?'
  )
  let cursor = base
  for (let i = 0; i < 20; i += 1) {
    cursor += 28_000 + (i % 3) * 4_000
    restamp.run(cursor, event.id, i + 1)
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[1]])
  await runPopularityInspectionNow(
    client,
    event.id,
    config,
    { mode: 'auto-batch', fromSeq: 1, toSeq: 20 },
    { fetchImpl: mock.fetchImpl }
  )

  const voided = client.sqlite.prepare(
    'SELECT COUNT(*) AS total FROM competition_popularity_ballots WHERE event_id = ? AND voided = 1'
  ).get(event.id) as { total: number }
  // 批级模式不命中（停留时间挡住了），模型即便误标一条也会被孤立票护栏拦下：
  // 同出口 20 票但每台设备各投各的、停留十几秒，没有任何机器证据。
  assert.equal(voided.total, 0, '校园网下课集中投是真人常态：既不批级连坐，也不按模型误标扣票')

  cleanup(client, dbPath)
})

test('巡检水位：尾巴静止超过阈值才补扫，投票进行中不打断当场节奏', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const sharedIp = popularityIpHash('secret-10', '203.0.113.8')

  for (let i = 0; i < 7; i += 1) {
    recordPopularityBallot(client, event.id, `tail2-dev-${i}`, singerA.id, 0, sharedIp, {
      uaSummary: 'Android/Chrome',
      envHash: `tail2-env-${i}`,
      clientFp: `tail2-fp-${i}`,
      dwellMs: 1500,
      cookiePresent: true,
      missingFetchMeta: false
    })
  }

  const config = { baseUrl: 'http://127.0.0.1:18080', apiKey: 'k', model: 'm', timeoutMs: 10_000 }
  const mock = tailSweepFetch([[1, 2, 3, 4, 5, 6, 7]])
  const backlog = readPopularityInspectionBacklog(client, event.id)
  assert.equal(backlog.pendingCount, 7)

  assert.equal(
    maybeTriggerAutoPopularityInspection(client, event.id, config, {
      fetchImpl: mock.fetchImpl,
      allowTailSweep: true,
      now: backlog.lastLogAt + 1
    }),
    null,
    '尾巴刚写入、尚未静止时不应触发补扫'
  )

  const tail = maybeTriggerAutoPopularityInspection(client, event.id, config, {
    fetchImpl: mock.fetchImpl,
    allowTailSweep: true,
    now: backlog.lastLogAt + POPULARITY_TAIL_IDLE_MS + 1
  })
  assert.ok(tail, '尾巴静止超过阈值后应补扫')
  await tail
  assert.equal(readPopularityInspectionBacklog(client, event.id).pendingCount, 0)
  assert.equal(getPopularityAdminState(client, event.id).voidedVotes, 7)

  cleanup(client, path)
})

test('0104：投票与拦截流水都落明文 IP，后台投影与搜索都能直接读到', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA] = singers as [typeof singers[number], typeof singers[number], typeof singers[number]]
  const plainIp = '203.0.113.77'
  const ipHash = popularityIpHash('secret-plain-ip', plainIp)

  recordPopularityBallot(client, event.id, 'plain-ip-device-1', singerA.id, 0, ipHash, {
    uaSummary: 'iOS/WeChat',
    envHash: 'env-plain-ip',
    dwellMs: 9_000,
    cookiePresent: true,
    ipAddress: plainIp
  })
  recordBlockedPopularityAttempt(client, event.id, {
    blockCode: 'BOT_USER_AGENT',
    deviceHash: 'plain-ip-device-2',
    ipHash,
    ip: plainIp,
    envHash: null,
    qrNonce: null,
    singerId: singerA.id,
    uaSummary: 'python-requests/2.31.0',
    cookiePresent: false,
    dwellMs: null
  })

  const rows = client.sqlite.prepare(
    `SELECT action, ip FROM competition_popularity_vote_logs WHERE event_id = ? ORDER BY seq`
  ).all(event.id) as Array<{ action: string, ip: string }>
  assert.deepEqual(rows.map(row => [row.action, row.ip]), [['cast', plainIp], ['blocked', plainIp]])

  const report = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  assert.deepEqual(report.logs.map(log => log.ip), [plainIp, plainIp])
  assert.ok(report.logs.every(log => log.ipTag?.startsWith('ip_')), '短标签仍保留，供历史日志兜底')

  const searched = computePopularityGuardReport(client, event.id, { aiConfigured: false, q: plainIp })
  assert.equal(searched.logs.length, 2, '搜索框输入明文 IP 应命中两条日志')

  cleanup(client, path)
})

test('自适应人机校验判据：干净设备不打扰，被判过/换过环境/出口出过事才要验证码', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA] = singers as [typeof singers[number], typeof singers[number], typeof singers[number]]
  const cleanIp = popularityIpHash('secret-captcha', '198.51.100.201')
  const dirtyIp = popularityIpHash('secret-captcha', '198.51.100.202')
  const now = Date.now()
  // 让同一台设备可以留下两条不同环境的历史，才能验证「反复换环境」这条判据。
  updatePopularitySettings(client, event.id, {
    ...getPopularityAdminState(client, event.id).settings,
    votesPerVoter: 2
  })

  // 1) 全新设备 + 全新出口：现场两千人的常态，不该弹验证码
  assert.equal(
    evaluatePopularityCaptchaNeed(client, event.id, { deviceHash: 'fresh-device', ipHash: cleanIp, now }).required,
    false
  )

  // 2) 该设备已经有被判定的票
  recordPopularityBallot(client, event.id, 'convicted-device', singerA.id, 0, cleanIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'env-convicted',
    dwellMs: 6000,
    cookiePresent: true
  })
  client.sqlite.prepare(
    'UPDATE competition_popularity_ballots SET quarantined = 1 WHERE event_id = ? AND device_hash = ?'
  ).run(event.id, 'convicted-device')
  const convicted = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'convicted-device',
    ipHash: cleanIp,
    now
  })
  assert.equal(convicted.required, true)
  assert.deepEqual(convicted.reasons, ['本设备已有被判定的票'])

  // 3) 同一台设备反复换环境（切号脚本的典型动作）
  for (const [slot, env] of [[0, 'env-switch-1'], [1, 'env-switch-2']] as const) {
    recordPopularityBallot(client, event.id, 'switch-device', singerA.id, slot, cleanIp, {
      uaSummary: 'iOS/WeChat',
      envHash: env,
      dwellMs: 5000,
      cookiePresent: true
    })
  }
  const switched = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'switch-device',
    ipHash: cleanIp,
    now
  })
  assert.equal(switched.required, true)
  assert.deepEqual(switched.reasons, ['同一设备反复更换环境'])

  // 4) 该出口近期出现过作废票：同一出口的新设备也要过一次人机校验
  recordPopularityBallot(client, event.id, 'outlet-sinner', singerA.id, 0, dirtyIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'env-outlet',
    dwellMs: 5000,
    cookiePresent: true
  })
  client.sqlite.prepare(
    'UPDATE competition_popularity_ballots SET voided = 1 WHERE event_id = ? AND device_hash = ?'
  ).run(event.id, 'outlet-sinner')
  const outlet = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'another-fresh-device',
    ipHash: dirtyIp,
    now
  })
  assert.equal(outlet.required, true)
  assert.deepEqual(outlet.reasons, ['该出口近期出现作废票'])

  // 5) 作废票过了十分钟窗口就不再连坐同出口
  assert.equal(
    evaluatePopularityCaptchaNeed(client, event.id, {
      deviceHash: 'another-fresh-device',
      ipHash: dirtyIp,
      now: now + POPULARITY_CAPTCHA_IP_VOID_WINDOW_MS + 1000
    }).required,
    false
  )

  // 6) 票流集中：三分钟内同一选手吃掉全场六成以上，灌票目标本人开始要校验
  const tideNow = now + 4 * 60_000
  for (let i = 0; i < 10; i += 1) {
    recordPopularityBallot(client, event.id, `tide-device-${i}`, singerA.id, 0, cleanIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `env-tide-${i}`,
      dwellMs: 5000,
      cookiePresent: true,
      now: tideNow - 60_000
    })
  }
  const tide = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'fresh-tide-device',
    ipHash: cleanIp,
    singerId: singerA.id,
    now: tideNow
  })
  assert.equal(tide.required, true)
  assert.deepEqual(tide.reasons, ['同一出口集中投同一选手', '该选手票流高度集中'])

  // 票分散到其他选手时不该被连坐
  assert.equal(
    evaluatePopularityCaptchaNeed(client, event.id, {
      deviceHash: 'fresh-tide-device',
      ipHash: cleanIp,
      singerId: singers[2]!.id,
      now: tideNow
    }).required,
    false
  )

  // 7) 同出口同选手的绝对票数：把占比稀释掉也挡得住
  const quotaIp = popularityIpHash('secret-captcha', '198.51.100.203')
  const quotaNow = now + 30 * 60_000
  for (let i = 0; i < POPULARITY_CAPTCHA_IP_SINGER_LIMIT - 1; i += 1) {
    recordPopularityBallot(client, event.id, `quota-device-${i}`, singerA.id, 0, quotaIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `env-quota-${i}`,
      dwellMs: 9000,
      cookiePresent: true,
      now: quotaNow - 30_000
    })
  }
  // 五票仍在免费额度内：一个宿舍坐在一起投同一个人，不该被打扰
  const warmup = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'quota-fresh-device',
    ipHash: quotaIp,
    singerId: singerA.id,
    now: quotaNow
  })
  assert.equal(warmup.required, false, `五票不该命中：${warmup.reasons.join(',')}`)

  // 第六票投完，这个出口对这个选手的下一次投票就要认验证码
  recordPopularityBallot(client, event.id, 'quota-device-last', singerA.id, 0, quotaIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'env-quota-last',
    dwellMs: 9000,
    cookiePresent: true,
    now: quotaNow - 10_000
  })
  // 再往另一个选手身上补票，把目标选手的三分钟占比压到六成以下
  for (let i = 0; i < 20; i += 1) {
    recordPopularityBallot(client, event.id, `quota-noise-${i}`, singers[1]!.id, 0, quotaIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `env-noise-${i}`,
      dwellMs: 9000,
      cookiePresent: true,
      now: quotaNow - 5_000
    })
  }
  const quota = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash: 'quota-fresh-device',
    ipHash: quotaIp,
    singerId: singerA.id,
    now: quotaNow
  })
  assert.equal(quota.required, true, '同出口给同一选手的第六票之后必须校验，稀释分母不能绕过')
  assert.deepEqual(quota.reasons, ['同一出口集中投同一选手'])

  // 同一出口换一个没被集中投的选手，仍然放行
  assert.equal(
    evaluatePopularityCaptchaNeed(client, event.id, {
      deviceHash: 'quota-fresh-device',
      ipHash: quotaIp,
      singerId: singers[2]!.id,
      now: quotaNow
    }).required,
    false
  )

  cleanup(client, path)
})

test('防刷加固：小程序接口必校验vt、未签名Cookie被拒、pageTicket一次性防重放且不误耗验证码重试', async () => {
  clearConsumedPageTicketNoncesForTests()
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]
  const testSecret = 'test-secret-for-popularity-hardening-32bytes!'

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '混合模式',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: true,
    maxChanges: 2,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true,
    captchaEnabled: true
  })

  const prevDbPath = process.env.NUXT_DATABASE_PATH
  const prevSecret = process.env.NUXT_ADMIN_SESSION_SECRET
  const prevSiteUrl = process.env.NUXT_PUBLIC_SITE_URL
  process.env.NUXT_DATABASE_PATH = path
  process.env.NUXT_ADMIN_SESSION_SECRET = testSecret
  process.env.NUXT_PUBLIC_SITE_URL = 'https://yx.huiliyill.cn'

  const g = globalThis as {
    useRuntimeConfig?: (e?: H3Event) => Record<string, unknown>
    getHeader?: typeof getHeader
    getMethod?: typeof getMethod
    getRequestURL?: typeof getRequestURL
    readRawBody?: typeof readRawBody
    setHeader?: typeof setHeader
    createError?: typeof createError
  }
  const prevRuntimeConfig = g.useRuntimeConfig
  const prevGetHeader = g.getHeader
  const prevGetMethod = g.getMethod
  const prevGetRequestURL = g.getRequestURL
  const prevReadRawBody = g.readRawBody
  const prevSetHeader = g.setHeader
  const prevCreateError = g.createError
  g.useRuntimeConfig = () => ({
    databasePath: path,
    adminSessionSecret: testSecret,
    public: { siteUrl: 'https://yx.huiliyill.cn' }
  })
  g.getHeader = getHeader
  g.getMethod = getMethod
  g.getRequestURL = getRequestURL
  g.readRawBody = readRawBody
  g.setHeader = setHeader
  g.createError = createError

  try {
    const app = createApp()
    const router = createRouter()
    router.post('/api/public/competition/popularity/vote', eventHandler(e => handlePopularityVote(e)))
    router.post('/api/public/competition/popularity/withdraw', eventHandler(e => handlePopularityWithdraw(e)))
    router.post('/api/miniapp/v1/popularity/vote', eventHandler(e => handlePopularityVote(e, {
      requireBrowserOrigin: false,
      allowSessionTokenIdentity: true,
      requireWechatTicket: true
    })))
    router.post('/api/miniapp/v1/popularity/withdraw', eventHandler(e => handlePopularityWithdraw(e, {
      requireBrowserOrigin: false,
      allowSessionTokenIdentity: true,
      requireWechatTicket: true
    })))
    app.use(router)
    const webHandler = toWebHandler(app)

    const deviceId = 'd'.repeat(32)
    const signedCookie = signPopularityDeviceCookie(testSecret, deviceId)
    const deviceHash = hashOpaqueToken(testSecret, 'competition-popularity-device', deviceId)
    const ticket0 = issuePopularityPageTicket(testSecret, event.id, deviceHash, 0, Date.now() - 3000)

    // 1) 小程序通道不带 vt 企图绕过浏览器防线 -> 403 MINIAPP_TICKET_REQUIRED
    const miniappNoVtVote = await webHandler(new Request('https://yx.huiliyill.cn/api/miniapp/v1/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47 MiniProgramEnv/Mac'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: ticket0
      })
    }))
    assert.equal(miniappNoVtVote.status, 403)
    assert.equal(((await miniappNoVtVote.json()) as { data?: { blockCode?: string } }).data?.blockCode, 'MINIAPP_TICKET_REQUIRED')

    const miniappNoVtWithdraw = await webHandler(new Request('https://yx.huiliyill.cn/api/miniapp/v1/popularity/withdraw', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47 MiniProgramEnv/Mac'
      },
      body: JSON.stringify({ singerId: singerA.id })
    }))
    assert.equal(miniappNoVtWithdraw.status, 403)
    assert.equal(((await miniappNoVtWithdraw.json()) as { data?: { code?: string } }).data?.code, 'MINIAPP_TICKET_REQUIRED')

    // 小程序带有效 vt 与设备令牌 d 可正常投票与撤回
    const wxOpenIdHash = popularityOpenIdHash(testSecret, event.id, 'miniapp-openid-1')
    const vt = issuePopularityWechatTicket(testSecret, event.id, wxOpenIdHash).ticket
    const wxTicket = issuePopularityPageTicket(testSecret, event.id, wxOpenIdHash, 0, Date.now() - 3000)
    const miniappDeviceToken = issuePopularityDeviceToken(testSecret, event.id, 'miniapp-dev-' + 'm'.repeat(24))
    const miniappOk = await webHandler(new Request('https://yx.huiliyill.cn/api/miniapp/v1/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47 MiniProgramEnv/Mac'
      },
      body: JSON.stringify({
        vt,
        d: miniappDeviceToken,
        singerId: singerA.id,
        revision: 0,
        pageTicket: wxTicket
      })
    }))
    assert.equal(miniappOk.status, 200)

    // 2) 未签名伪造的裸 Cookie -> 403 MISSING_DEVICE_COOKIE
    const unsignedRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${deviceId}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: ticket0,
        pow: solvePopularityVotePow(ticket0, singerA.id)
      })
    }))
    assert.equal(unsignedRes.status, 403)
    assert.equal(((await unsignedRes.json()) as { data?: { blockCode?: string } }).data?.blockCode, 'MISSING_DEVICE_COOKIE')

    // 3) 正常投完 1 票后撤回，使 revision 回到 0，此时重放同一张 ticket0 必须被拒绝（PAGE_TICKET_REPLAYED）
    const castOkRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: ticket0,
        pow: solvePopularityVotePow(ticket0, singerA.id)
      })
    }))
    assert.equal(castOkRes.status, 200)

    const withdrawRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/withdraw', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({ singerId: singerA.id })
    }))
    assert.equal(withdrawRes.status, 200)

    const replayRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: ticket0,
        pow: solvePopularityVotePow(ticket0, singerB.id)
      })
    }))
    assert.equal(replayRes.status, 403)
    assert.equal(((await replayRes.json()) as { data?: { blockCode?: string } }).data?.blockCode, 'PAGE_TICKET_REPLAYED')

    // 4) CAPTCHA_REQUIRED 返回 403 后，用同一 pageTicket + 正确验证码重试应可成功投票
    const retryDev = 'e'.repeat(32)
    const retryCookie = signPopularityDeviceCookie(testSecret, retryDev)
    const retryDevHash = hashOpaqueToken(testSecret, 'competition-popularity-device', retryDev)
    // 通过同设备短时间切换 2 套环境（均已主动撤回不占配额）合法触发 CAPTCHA_REQUIRED
    for (const envHash of ['retry-env-1', 'retry-env-2']) {
      client.sqlite.prepare(
        `INSERT INTO competition_popularity_ballots
           (id, event_id, singer_id, device_hash, env_hash, vote_index, quarantined, voided, voided_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 1, 'voter_cancel', ?, ?)`
      ).run(randomUUID(), event.id, singerA.id, retryDevHash, envHash, Date.now(), Date.now())
    }

    const retryTicket = issuePopularityPageTicket(testSecret, event.id, retryDevHash, 0, Date.now() - 3000)
    const retryPow = solvePopularityVotePow(retryTicket, singerB.id)
    const needCaptchaRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${retryCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: retryTicket,
        pow: retryPow
      })
    }))
    assert.equal(needCaptchaRes.status, 403)
    assert.equal(((await needCaptchaRes.json()) as { data?: { blockCode?: string } }).data?.blockCode, 'CAPTCHA_REQUIRED')

    const { captchaId } = createCaptchaChallengeForTests('M8P4K')
    const retryWithCaptchaRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${retryCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: 0,
        pageTicket: retryTicket,
        pow: retryPow,
        captchaId,
        captchaCode: 'M8P4K'
      })
    }))
    assert.equal(retryWithCaptchaRes.status, 200, 'CAPTCHA_REQUIRED 未消耗 pageTicket，提交验证码重试应成功')
  } finally {
    g.useRuntimeConfig = prevRuntimeConfig
    g.getHeader = prevGetHeader
    g.getMethod = prevGetMethod
    g.getRequestURL = prevGetRequestURL
    g.readRawBody = prevReadRawBody
    g.setHeader = prevSetHeader
    g.createError = prevCreateError
    if (prevDbPath === undefined) delete process.env.NUXT_DATABASE_PATH
    else process.env.NUXT_DATABASE_PATH = prevDbPath
    if (prevSecret === undefined) delete process.env.NUXT_ADMIN_SESSION_SECRET
    else process.env.NUXT_ADMIN_SESSION_SECRET = prevSecret
    if (prevSiteUrl === undefined) delete process.env.NUXT_PUBLIC_SITE_URL
    else process.env.NUXT_PUBLIC_SITE_URL = prevSiteUrl
    cleanup(client, path)
  }
})
test('防刷加固：多票模式风控作废占用配额禁止补投、禁止撤回冻结票洗白及撤回次数上限', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '多票防作废补投',
    opensAt: Date.now() - 5_000,
    closesAt: Date.now() + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    wechatBonusVotes: 0,
    autoQuarantine: true,
    aiAutoModerate: true
  })

  // 1) 投满 2 票后，管理员作废其中 1 票；该设备不得再补投第 3 票
  recordPopularityBallot(client, event.id, 'slot-void-dev', singerA.id, 0)
  recordPopularityBallot(client, event.id, 'slot-void-dev', singerB.id, 1)
  const allMine = client.db.select().from(competitionPopularityBallots)
    .all()
    .filter(row => row.eventId === event.id && row.deviceHash === 'slot-void-dev')
  assert.equal(allMine.length, 2)
  moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'void',
    ballotIds: [allMine[0]!.id],
    reason: '风控作废'
  })

  const stateAfterVoid = getPopularityPublicState(client, event.id, 'slot-void-dev')
  assert.equal(stateAfterVoid.votesRemaining, 0, '风控作废票应继续占用配额')
  assert.throws(
    () => recordPopularityBallot(client, event.id, 'slot-void-dev', singerA.id, stateAfterVoid.revision),
    err => codeOf(err) === 'POPULARITY_BALLOT_VOIDED'
  )

  // 2) 被冻结的选票（quarantined=1）不得通过 withdraw 撤回洗白
  recordPopularityBallot(client, event.id, 'quar-dev', singerA.id, 0)
  client.sqlite.prepare(
    `UPDATE competition_popularity_ballots SET quarantined = 1 WHERE event_id = ? AND device_hash = ?`
  ).run(event.id, 'quar-dev')
  assert.throws(
    () => withdrawPopularityBallot(client, event.id, 'quar-dev', { singerId: singerA.id }),
    err => codeOf(err) === 'POPULARITY_BALLOT_QUARANTINED'
  )

  // 3) 正常撤回重投达到上限（5 次）后，第 6 次撤回被拒
  for (let i = 0; i < 5; i += 1) {
    const rev = getPopularityPublicState(client, event.id, 'limit-dev').revision
    recordPopularityBallot(client, event.id, 'limit-dev', singerA.id, rev)
    withdrawPopularityBallot(client, event.id, 'limit-dev', { singerId: singerA.id })
  }
  const revAfter5 = getPopularityPublicState(client, event.id, 'limit-dev').revision
  recordPopularityBallot(client, event.id, 'limit-dev', singerA.id, revAfter5)
  assert.throws(
    () => withdrawPopularityBallot(client, event.id, 'limit-dev', { singerId: singerA.id }),
    err => codeOf(err) === 'POPULARITY_WITHDRAW_LIMIT'
  )

  cleanup(client, path)
})

test('防刷加固：公众号关注开启passcodeRotate时不直发vt，连续错口令触发1分钟限流', () => {
  clearPasscodeFailureAttemptsForTests()
  const { client, path } = tempDb()
  runMigrations(client)
  const { event } = createEventWithSingers(client)
  const secret = 'test-secret-wechat-passcode-guard-32bytes'
  const now = Date.now()

  // 1) passcodeRotate = true 时，关注事件只能提示输入口令，不得直接发 vt 链接
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '公众号口令防绕过',
    opensAt: now - 10_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    qrRotateSeconds: 30,
    passcodeRotate: true,
    showResults: true,
    authMode: 'wechat_mp'
  })

  const followWithPasscode = handleWechatMpPopularityFollow(client, {
    fromUserName: 'wx-attacker-open-1',
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now
  })
  assert.equal(followWithPasscode.includes('vt='), false, '开启口令时关注事件不能直接下发 vt 链接')
  assert.match(followWithPasscode, /口令/)

  // 2) 连续输错 5 次口令后，第 6 次即便传对口令也应被 1 分钟窗口限流
  const validCode = computePopularityWechatPasscode(secret, event.id, now)
  const previousCode = computePopularityWechatPasscode(secret, event.id, now - 30_000)
  const wrongCode = ['10', '11', '12'].find(code => code !== validCode && code !== previousCode) ?? '13'
  for (let i = 0; i < 5; i += 1) {
    const reply = handleWechatMpPopularityMessage(client, {
      fromUserName: 'wx-brute-user',
      content: `投票 ${wrongCode}`,
      siteOrigin: 'https://yx.huiliyill.cn',
      secret,
      now: now + i * 100
    })
    assert.ok(reply && reply.includes('口令不正确'))
  }
  const blocked6th = handleWechatMpPopularityMessage(client, {
    fromUserName: 'wx-brute-user',
    content: `投票 ${validCode}`,
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now: now + 1000
  })
  assert.ok(blocked6th && blocked6th.includes('口令错误次数过多'))
  assert.equal(blocked6th.includes('vt='), false)

  // 超过 60 秒窗口后应自动解除限流并正确下发 vt
  const afterCooldownCode = computePopularityWechatPasscode(secret, event.id, now + 61_000)
  const recovered = handleWechatMpPopularityMessage(client, {
    fromUserName: 'wx-brute-user',
    content: `投票 ${afterCooldownCode}`,
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now: now + 61_000
  })
  assert.ok(recovered && recovered.includes('vt='))

  // 3) passcodeRotate = false 时，关注事件仍按设计直接下发 vt 链接
  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '关闭口令直发',
    opensAt: now - 10_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    qrRotateSeconds: 30,
    passcodeRotate: false,
    showResults: true,
    authMode: 'wechat_mp'
  })
  const followWithoutPasscode = handleWechatMpPopularityFollow(client, {
    fromUserName: 'wx-normal-open-2',
    siteOrigin: 'https://yx.huiliyill.cn',
    secret,
    now
  })
  assert.equal(followWithoutPasscode.includes('vt='), true)

  cleanup(client, path)
})

test('回归：同设备主动撤回重投不误报换环境、不误触验证码、不被blocked空指纹击穿护栏且暴露风控计数', () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]
  const now = Date.now()
  const ipHash = popularityIpHash('regression-secret', '112.47.224.172')
  const deviceHash = 'reg-device-hash-0001'
  const envHash = 'reg-env-hash-0001'
  const clientFp = 'reg-fp-hash-0001'

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '混合模式撤回重投回归',
    opensAt: now - 60_000,
    closesAt: now + 300_000,
    allowChange: true,
    maxChanges: 3,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true,
    captchaEnabled: true
  })

  // 1) 同设备同环境：投 -> 撤回 -> 重投 -> 撤回 -> 重投
  for (let round = 0; round < 3; round += 1) {
    const t = now + round * 10_000
    const castState = recordPopularityBallot(client, event.id, deviceHash, singerA.id, 0, ipHash, {
      uaSummary: 'Windows/Edge',
      envHash,
      clientFp,
      dwellMs: 8500,
      cookiePresent: true,
      missingFetchMeta: false,
      now: t
    })
    assert.equal(castState.votesUsed, 1)
    if (round < 2) {
      const withdrawState = withdrawPopularityBallot(client, event.id, deviceHash, {
        singerId: singerA.id,
        now: t + 4_000
      })
      assert.equal(withdrawState.votesUsed, 0)
    }
  }

  // 验证三轮投票均无「同设备更换指纹环境」误报且 score=0
  const ballotRows = client.db.select().from(competitionPopularityBallots)
    .where(eq(competitionPopularityBallots.eventId, event.id))
    .all()
  assert.equal(ballotRows.length, 3)
  for (const row of ballotRows) {
    assert.equal(row.suspicionScore, 0, '同环境撤回重投不应打风险分')
    assert.equal(
      String(row.suspicionReasonsJson || '[]').includes('同设备更换指纹环境'),
      false,
      '同 envHash 不应命中同设备更换指纹环境'
    )
  }

  // 2) 主动撤回后，本设备与同出口 IP 均不应误触验证码
  const captchaNeed = evaluatePopularityCaptchaNeed(client, event.id, {
    deviceHash,
    ipHash,
    singerId: singerA.id,
    now: now + 25_000
  })
  assert.equal(captchaNeed.required, false, `主动撤回不应触发验证码，实际 reasons=${captchaNeed.reasons.join(',')}`)

  // 3) 风控报表 voidedVotes 与 estimatedBrushVotes 不应将 voter_cancel 计入作废/刷票
  const report = computePopularityGuardReport(client, event.id)
  assert.equal(report.overview.voidedVotes, 0, '主动撤回不计入风控 voidedVotes')
  assert.equal(report.overview.estimatedBrushVotes, 0, '主动撤回不计入预估刷票数')

  // 4) 巡检日志准备把 voter_cancel 标为 cancelled；同批混入 blocked(fp=null) 时孤立票护栏仍豁免
  recordBlockedPopularityAttempt(client, event.id, {
    blockCode: 'CAPTCHA_REQUIRED',
    deviceHash,
    ipHash,
    ip: '112.47.224.172',
    envHash,
    qrNonce: null,
    singerId: singerA.id,
    uaSummary: 'Windows/Edge',
    cookiePresent: true,
    dwellMs: 1300
  })
  const prepared = preparePopularityInspection(client, event.id, {
    mode: 'auto-batch',
    triggerSource: 'auto',
    adminId: null,
    fromSeq: 1,
    toSeq: 10
  })
  assert.ok(prepared)
  const cancelledLogs = prepared.digest.logs.filter(item => item.status === 'cancelled')
  assert.equal(cancelledLogs.length, 2, '前两轮主动撤回票在巡检摘要中应标记为 cancelled')
  const latestValidLog = prepared.digest.logs.find(item => item.action === 'cast' && item.status === 'valid')
  assert.ok(latestValidLog)
  assert.equal(
    isPopularitySoloVoteSafe(latestValidLog, prepared.digest.logs, prepared.digest.egress),
    true,
    '同批存在 blocked(fp=null) 与 cancelled 记录时，孤立票护栏不应被 null!=fp 击穿'
  )

  // 5) 公共状态正确返回 moderationVoidedCount 与 quarantinedCount
  const activeBallot = ballotRows.find(b => Number(b.voided) === 0)!
  moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'void',
    ballotIds: [activeBallot.id],
    reason: '测试风控作废'
  })
  const stateAfterModVoid = getPopularityPublicState(client, event.id, deviceHash)
  assert.equal(stateAfterModVoid.moderationVoidedCount, 1)
  assert.equal(stateAfterModVoid.quarantinedCount, 0)
  assert.equal(stateAfterModVoid.canWithdraw, false)

  // 另投一张给 singerB 并置为冻结，验证 quarantinedCount
  const qBallotId = randomUUID()
  client.db.insert(competitionPopularityBallots).values({
    id: qBallotId,
    eventId: event.id,
    singerId: singerB.id,
    deviceHash: 'reg-device-q',
    voteIndex: 0,
    quarantined: 1,
    quarantinedReason: '测试冻结',
    voided: 0,
    createdAt: now + 30_000,
    updatedAt: now + 30_000
  }).run()
  const stateQuarantined = getPopularityPublicState(client, event.id, 'reg-device-q')
  assert.equal(stateQuarantined.quarantinedCount, 1)
  assert.equal(stateQuarantined.moderationVoidedCount, 0)
  assert.equal(stateQuarantined.canWithdraw, false)

  cleanup(client, path)
})

test('回归：同WiFi同款iPhone不误冻、公众号通道低风控、明文IP出口画像与clean防误作废', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB, singerC] = singers as [typeof singers[number], typeof singers[number], typeof singers[number]]
  const now = Date.now()
  const auditoriumIp = popularityIpHash('auditorium-secret', '112.47.224.88')
  const sameIphoneEnv = 'iphone-390x840-applegpu-env'

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '礼堂实测场景',
    opensAt: now - 60_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true,
    captchaEnabled: true
  })

  // 1) 同 WiFi 4 台同款 iPhone（同 envHash、互异 clientFp、自然不规则间隔）免关注同投选手 A：0 冻结、0 连坐
  const naturalOffsets = [0, 3_200, 11_800, 24_500]
  for (let i = 0; i < 4; i += 1) {
    recordPopularityBallot(client, event.id, `iphone-real-dev-${i}`, singerA.id, 0, auditoriumIp, {
      uaSummary: 'iOS/WeChat',
      envHash: sameIphoneEnv,
      clientFp: `iphone-real-fp-${i}`,
      dwellMs: 4200 + i * 300,
      cookiePresent: true,
      missingFetchMeta: false,
      now: now + naturalOffsets[i]!
    })
  }
  assert.equal(getPopularityAdminState(client, event.id).quarantinedVotes, 0, '同款iPhone互异指纹不得误冻结')

  // 2) 同 WiFi 2 台同款设备（同 envHash、无 clientFp）投选手 B：不冻结；同 clientFp 2 台则立即冻结
  for (let i = 0; i < 2; i += 1) {
    recordPopularityBallot(client, event.id, `nofp-2-dev-${i}`, singerB.id, 0, auditoriumIp, {
      uaSummary: 'iOS/WeChat',
      envHash: 'nofp-2-env',
      dwellMs: 3200,
      cookiePresent: true,
      missingFetchMeta: false,
      now: now + 20_000 + i * 5000
    })
  }
  assert.equal(getPopularityAdminState(client, event.id).quarantinedVotes, 0, '2台无指纹同机型不应直接冻结')

  for (let i = 0; i < 2; i += 1) {
    recordPopularityBallot(client, event.id, `samefp-brush-dev-${i}`, singerC.id, 0, auditoriumIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `samefp-env-${i}`,
      clientFp: 'shared-incognito-fp-xyz',
      dwellMs: 2800,
      cookiePresent: true,
      missingFetchMeta: false,
      now: now + 30_000 + i * 4000
    })
  }
  const fpFrozen = client.sqlite.prepare(
    `SELECT COUNT(*) AS n FROM competition_popularity_ballots WHERE event_id = ? AND singer_id = ? AND quarantined = 1`
  ).get(event.id, singerC.id) as { n: number }
  assert.equal(fpFrozen.n, 2, '同IP+同高熵指纹切号2台应立即冻结且回溯第1台')

  // 3) 公众号已核验用户（voterOpenidHash）同 WiFi + 同 envHash + 800ms 连投 3 票：不冻结、低分、不加 NAT 事后分
  const wxOpenId = 'wx-openid-hash-low-risk'
  for (let i = 0; i < 3; i += 1) {
    recordPopularityBallot(client, event.id, `wx-dev-${i}`, singerA.id, i, auditoriumIp, {
      uaSummary: 'iOS/WeChat',
      envHash: sameIphoneEnv,
      clientFp: 'wx-fp-001',
      dwellMs: 800,
      cookiePresent: true,
      missingFetchMeta: false,
      voterOpenidHash: wxOpenId,
      now: now + 45_000 + i * 900
    })
  }
  const wxRows = client.db.select().from(competitionPopularityBallots)
    .where(eq(competitionPopularityBallots.voterOpenidHash, wxOpenId))
    .all()
  assert.equal(wxRows.length, 3)
  assert.ok(wxRows.every(row => Number(row.quarantined) === 0), '公众号已核验用户连投不得被实时冻结')
  assert.ok(wxRows.every(row => Number(row.suspicionScore) < 30), '公众号已核验用户风控分应保持低位')

  const guardReport = computePopularityGuardReport(client, event.id, { aiConfigured: false })
  const wxReportLogs = guardReport.logs.filter(log => log.wechatVerified)
  assert.equal(wxReportLogs.length, 3)
  assert.ok(wxReportLogs.every(log => log.effectiveScore < 30), '事后聚类不得给公众号票叠加同IP/同环境高分')

  // 4) AI 巡检：日志带明文 IP 时，digest.egress 仍正确聚合出口画像；verdict=clean 时即使 confidence>=65 也不得作废
  const driftIpPlain = '203.0.113.20'
  const driftIpHash = popularityIpHash('auditorium-secret', driftIpPlain)
  const baseDrift = now - 60 * 60_000
  for (let i = 0; i < 42; i += 1) {
    recordPopularityBallot(client, event.id, `plain-drift-dev-${i}`, singerB.id, 0, driftIpHash, {
      uaSummary: 'Android/Chrome',
      envHash: `plain-drift-env-${i}`,
      clientFp: `plain-drift-fp-${i}`,
      dwellMs: 3000,
      cookiePresent: true,
      missingFetchMeta: false,
      ipAddress: driftIpPlain,
      now: baseDrift + i * 50_000
    })
  }
  const totalLogsRow = client.sqlite.prepare(
    `SELECT MAX(seq) AS maxSeq FROM competition_popularity_vote_logs WHERE event_id = ?`
  ).get(event.id) as { maxSeq: number }
  const maxSeq = Number(totalLogsRow.maxSeq)
  const preparedPlain = preparePopularityInspection(client, event.id, {
    mode: 'manual-batch',
    triggerSource: 'manual',
    adminId: 'admin-1',
    fromSeq: maxSeq - 19,
    toSeq: maxSeq
  })
  assert.ok(preparedPlain)
  const egressHit = preparedPlain.digest.egress?.find(e => e.ip === driftIpPlain)
  assert.ok(egressHit, '明文 IP 日志必须也能产出对应出口画像')
  assert.equal(egressHit.windowLogs, 42)
  assert.equal(egressHit.driftSuspected, true, '带明文 IP 时等距换指纹注水必须触发 driftSuspected')

  // 确认 verdict=clean + confidence=90 绝不因为 confidence>=65 而误作废
  const cleanRes = await runPopularityInspectionNow(client, event.id, {
    baseUrl: 'http://127.0.0.1:18080',
    apiKey: 'k',
    model: 'm',
    timeoutMs: 10_000
  }, {
    mode: 'manual-batch',
    triggerSource: 'manual',
    adminId: 'admin-1',
    fromSeq: maxSeq - 19,
    toSeq: maxSeq
  }, {
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            verdict: 'clean',
            confidence: 90,
            estimatedBrushCount: 0,
            headline: 'AI 复核为正常观众',
            findings: ['确认为正常投票'],
            flaggedSeqs: [maxSeq],
            releaseSeqs: [],
            memoryNote: '复核正常'
          })
        }
      }]
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  })
  assert.ok(cleanRes)
  assert.equal(cleanRes.autoVoidedCount, 0, 'verdict=clean 时即使 confidence>=65 也不得执行自动作废')

  // 5) listPopularityCaptchaSingerIds 满 6 票预告知
  for (let i = 0; i < POPULARITY_CAPTCHA_IP_SINGER_LIMIT; i += 1) {
    recordPopularityBallot(client, event.id, `cap-pre-dev-${i}`, singerA.id, 0, auditoriumIp, {
      uaSummary: 'iOS/WeChat',
      envHash: `cap-pre-env-${i}`,
      clientFp: `cap-pre-fp-${i}`,
      dwellMs: 4200,
      cookiePresent: true,
      now: now + 60_000 + i * 1000
    })
  }
  const preCaptchaIds = listPopularityCaptchaSingerIds(client, event.id, {
    ipHash: auditoriumIp,
    now: now + 70_000
  })
  assert.ok(preCaptchaIds.includes(singerA.id), '同出口同选手满6票应预告知需要图形验证码')

  // 6) moderatePopularityBallots 恢复跳过 voter_cancel 且撞唯一索引不 500
  const cancelDev = 'restore-cancel-dev-1'
  recordPopularityBallot(client, event.id, cancelDev, singerA.id, 0, auditoriumIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'cancel-env-1',
    clientFp: 'cancel-fp-1',
    dwellMs: 3500,
    cookiePresent: true,
    now: now + 80_000
  })
  withdrawPopularityBallot(client, event.id, cancelDev, { singerId: singerA.id, now: now + 82_000 })
  recordPopularityBallot(client, event.id, cancelDev, singerB.id, 0, auditoriumIp, {
    uaSummary: 'iOS/WeChat',
    envHash: 'cancel-env-1',
    clientFp: 'cancel-fp-1',
    dwellMs: 3500,
    cookiePresent: true,
    now: now + 84_000
  })
  const cancelRows = client.db.select().from(competitionPopularityBallots)
    .where(eq(competitionPopularityBallots.deviceHash, cancelDev))
    .all()
  const cancelledRow = cancelRows.find(r => r.voidedReason === 'voter_cancel')!
  const activeRow = cancelRows.find(r => Number(r.voided) === 0)!
  moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'void',
    ballotIds: [activeRow.id],
    reason: '测试冲突恢复'
  })
  // 再插入一行作废同槽位（如历史风控作废）并尝试与 voter_cancel、已重投票一起 restore
  const voidedDupId = randomUUID()
  client.db.insert(competitionPopularityBallots).values({
    id: voidedDupId,
    eventId: event.id,
    singerId: singerA.id,
    deviceHash: cancelDev,
    voteIndex: activeRow.voteIndex,
    voided: 1,
    voidedReason: '测试历史作废',
    createdAt: now + 85_000,
    updatedAt: now + 85_000
  }).run()
  const restoreRes = moderatePopularityBallots(client, event.id, 'admin-1', {
    mode: 'restore',
    ballotIds: [cancelledRow.id, activeRow.id, voidedDupId]
  })
  assert.equal(restoreRes.updatedCount, 1, 'restore 应跳过 voter_cancel 且在唯一索引冲突时不抛 500')

  // 7) getPopularityStatus 与公众号消息在不同窗口状态下的提示
  assert.equal(getPopularityStatus(client, event.id, now), 'open')
  assert.equal(getPopularityStatus(client, event.id, now - 120_000), 'scheduled')
  assert.equal(getPopularityStatus(client, event.id, now + 400_000), 'closed')

  cleanup(client, path)
})

test('回归：撤回后秒重投不吃TOO_FAST_SUBMIT，持vt公众号/小程序连投30次不被25/分IP限流误杀', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA, singerB] = singers as [typeof singers[number], typeof singers[number]]
  const testSecret = '1'.repeat(32)
  const now = Date.now()

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '礼堂高并发压测',
    opensAt: now - 60_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true,
    captchaEnabled: true
  })

  const prevDbPath = process.env.NUXT_DATABASE_PATH
  const prevSecret = process.env.NUXT_ADMIN_SESSION_SECRET
  const prevSiteUrl = process.env.NUXT_PUBLIC_SITE_URL
  process.env.NUXT_DATABASE_PATH = path
  process.env.NUXT_ADMIN_SESSION_SECRET = testSecret
  process.env.NUXT_PUBLIC_SITE_URL = 'https://yx.huiliyill.cn'

  const g = globalThis as {
    useRuntimeConfig?: (e?: H3Event) => Record<string, unknown>
    getHeader?: typeof getHeader
    getMethod?: typeof getMethod
    getRequestURL?: typeof getRequestURL
    readRawBody?: typeof readRawBody
    setHeader?: typeof setHeader
    createError?: typeof createError
  }
  const prevRuntimeConfig = g.useRuntimeConfig
  const prevGetHeader = g.getHeader
  const prevGetMethod = g.getMethod
  const prevGetRequestURL = g.getRequestURL
  const prevReadRawBody = g.readRawBody
  const prevSetHeader = g.setHeader
  const prevCreateError = g.createError
  g.useRuntimeConfig = () => ({
    databasePath: path,
    adminSessionSecret: testSecret,
    public: { siteUrl: 'https://yx.huiliyill.cn' }
  })
  g.getHeader = getHeader
  g.getMethod = getMethod
  g.getRequestURL = getRequestURL
  g.readRawBody = readRawBody
  g.setHeader = setHeader
  g.createError = createError

  try {
    clearConsumedPageTicketNoncesForTests()
    const app = createApp()
    const router = createRouter()
    router.post('/api/public/competition/popularity/vote', eventHandler(e => handlePopularityVote(e)))
    router.post('/api/public/competition/popularity/withdraw', eventHandler(e => handlePopularityWithdraw(e)))
    app.use(router)
    const webHandler = toWebHandler(app)

    // 1) 免关注投票 -> 立即撤回 -> 0ms 秒重投（不应吃 TOO_FAST_SUBMIT）
    const devId = 'w'.repeat(32)
    const devHash = hashOpaqueToken(testSecret, 'competition-popularity-device', devId)
    const signedCookie = signPopularityDeviceCookie(testSecret, devId)
    const firstTicket = issuePopularityPageTicket(testSecret, event.id, devHash, 0, Date.now() - 2000)
    const castRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: firstTicket,
        pow: solvePopularityVotePow(firstTicket, singerA.id)
      })
    }))
    assert.equal(castRes.status, 200)

    const withdrawRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/withdraw', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({ singerId: singerA.id })
    }))
    assert.equal(withdrawRes.status, 200)
    const withdrawBody = await withdrawRes.json() as { pageTicket: string, revision: number }

    const recastRes = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
        'cookie': `yeu_popularity_device=${signedCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerB.id,
        revision: withdrawBody.revision,
        pageTicket: withdrawBody.pageTicket,
        pow: solvePopularityVotePow(withdrawBody.pageTicket, singerB.id)
      })
    }))
    assert.equal(recastRes.status, 200, '主动撤回后立即重投不应因 1200ms 停留门槛被拒')

    // 2) 同出口 IP 下 35 个持 vt 公众号用户连续投票，绝不应在第 26 个触发 429
    for (let i = 0; i < 35; i += 1) {
      const openIdHash = popularityOpenIdHash(testSecret, event.id, `wx-crowd-${i}`)
      const vt = issuePopularityWechatTicket(testSecret, event.id, openIdHash, 600_000).ticket
      const wxTicket = issuePopularityPageTicket(testSecret, event.id, openIdHash, 0, Date.now() - 2000)
      const wxDevId = `x${String(i).padStart(31, '0')}`
      const res = await webHandler(new Request('https://yx.huiliyill.cn/api/public/competition/popularity/vote', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'origin': 'https://yx.huiliyill.cn',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.47',
          'cookie': `yeu_popularity_device=${signPopularityDeviceCookie(testSecret, wxDevId)}`,
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty'
        },
        body: JSON.stringify({
          vt,
          singerId: singerA.id,
          revision: 0,
          pageTicket: wxTicket
        })
      }))
      assert.equal(res.status, 200, `同出口第 ${i + 1} 个公众号用户不应被 429 拦截`)
    }
  } finally {
    g.useRuntimeConfig = prevRuntimeConfig
    g.getHeader = prevGetHeader
    g.getMethod = prevGetMethod
    g.getRequestURL = prevGetRequestURL
    g.readRawBody = prevReadRawBody
    g.setHeader = prevSetHeader
    g.createError = prevCreateError
    if (prevDbPath === undefined) delete process.env.NUXT_DATABASE_PATH
    else process.env.NUXT_DATABASE_PATH = prevDbPath
    if (prevSecret === undefined) delete process.env.NUXT_ADMIN_SESSION_SECRET
    else process.env.NUXT_ADMIN_SESSION_SECRET = prevSecret
    if (prevSiteUrl === undefined) delete process.env.NUXT_PUBLIC_SITE_URL
    else process.env.NUXT_PUBLIC_SITE_URL = prevSiteUrl
    cleanup(client, path)
  }
})

test('2026-12-04 真人实测回归：同款机型互异指纹不重罚、跨IP同env访问免误判、自动巡检单飞、鸿蒙与微信停留优化', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const [singerA] = singers as [typeof singers[number]]
  const testSecret = '2'.repeat(32)
  const now = Date.now()

  updatePopularitySettings(client, event.id, {
    enabled: true,
    title: '人气奖投票',
    subtitle: '真人实测回归',
    opensAt: now - 60_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 1,
    wechatBonusVotes: 2,
    allowRepeatVote: true,
    allowWithdraw: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid',
    autoQuarantine: true,
    aiAutoModerate: true,
    captchaEnabled: true
  })

  // 1) 鸿蒙 UA 识别（OpenHarmony 与 HarmonyOS + Android）
  assert.equal(
    summarizePopularityUserAgent('Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 MicroMessenger/8.0.50'),
    'HarmonyOS/WeChat'
  )
  assert.equal(
    summarizePopularityUserAgent('Mozilla/5.0 (Linux; Android 12; HarmonyOS; NOH-AN00) AppleWebKit/537.36 MicroMessenger/8.0.47'),
    'HarmonyOS/WeChat'
  )

  // 2) 4 台同款 iPhone（同 envHash + 互异 clientFp）在 15 分钟内跨 IP / 同 IP 投同一选手，不应吃 +45/+40 重罚，回溯报表也不应抬到 65/80
  const sharedEnv = hashOpaqueToken(testSecret, 'competition-popularity-env', 'ios-wechat-14pro')
  const ip1 = popularityIpHash(testSecret, '219.144.88.197')
  const ip2 = popularityIpHash(testSecret, '219.144.88.218')
  for (let i = 0; i < 4; i += 1) {
    recordPopularityBallot(client, event.id, `ipdev${i}`, singerA.id, 0, i < 3 ? ip1 : ip2, {
      uaSummary: 'iOS/WeChat',
      envHash: sharedEnv,
      clientFp: `fp-distinct-${i}`.padEnd(20, '0'),
      dwellMs: 4500,
      cookiePresent: true,
      noPageVisit: false,
      now: now + i * 1000
    })
  }
  const latestIphone = client.sqlite.prepare(
    "SELECT suspicion_score AS score, suspicion_reasons_json AS reasons, quarantined FROM competition_popularity_ballots WHERE device_hash = 'ipdev3'"
  ).get() as { score: number, reasons: string, quarantined: number }
  assert.equal(latestIphone.reasons.includes('15分钟同硬件跨IP切号'), false, '互异 clientFp 不应触发 15分钟同硬件切号 +45')
  assert.equal(latestIphone.reasons.includes('同设备环境'), false, '互异 clientFp 不应触发 同设备环境 +40')
  assert.ok(latestIphone.score < 30, `4 台互异指纹真实 iPhone 得分应低，实际=${latestIphone.score} (${latestIphone.reasons})`)
  assert.equal(latestIphone.quarantined, 0)

  const report = computePopularityGuardReport(client, event.id, { limit: 20 })
  const latestReportItem = report.logs.find(log => log.deviceTag === 'dev_ipdev2')
  assert.ok(latestReportItem)
  assert.ok(
    latestReportItem.effectiveScore < 65,
    `互异指纹的同款 iPhone 在回溯报表里不应被抬到 65/80，实际=${latestReportItem.effectiveScore} (${latestReportItem.suspicionReasons.join(',')})`
  )

  // 3) 已验证微信用户在 1200-2500ms 连投多票不产生「快速投票」噪声
  const wxOpenIdHash = popularityOpenIdHash(testSecret, event.id, 'wx-fast-multi-voter')
  recordPopularityBallot(client, event.id, 'wx-multi-dev', singerA.id, 0, ip1, {
    uaSummary: 'iOS/WeChat',
    envHash: sharedEnv,
    clientFp: 'fp-wx-multi-000001',
    dwellMs: 1500,
    cookiePresent: true,
    noPageVisit: false,
    voterOpenidHash: wxOpenIdHash,
    now: now + 5000
  })
  const wxBallot = client.sqlite.prepare(
    "SELECT suspicion_score AS score, suspicion_reasons_json AS reasons FROM competition_popularity_ballots WHERE device_hash = 'wx-multi-dev'"
  ).get() as { score: number, reasons: string }
  assert.equal(wxBallot.reasons.includes('快速投票'), false, '微信已核验连投不应记入快速投票噪声')
  assert.equal(wxBallot.score, 0)

  // 4) 同选手爆发时，慢停留(>10s)且具有独立 fp 的真人票不应被同批快刷票连坐
  const baseTs = 1_796_000_000_000
  const slowHuman = {
    seq: 100,
    at: '00:00:10',
    atMs: baseTs + 10_000,
    action: 'cast' as const,
    blockCode: null,
    singer: '选手1',
    prevSinger: null,
    dwellMs: 14_500,
    cookiePresent: true,
    ua: 'iOS/WeChat',
    device: 'dev-slow',
    deviceKey: 'dev-slow-full',
    ip: '219.144.88.218',
    env: 'env_shared',
    fp: 'fp_slow_human_unique',
    qr: null,
    score: 15,
    status: 'valid' as const,
    wechatVerified: false,
    adminProtected: false,
    ipBurst: 1,
    ipGapMs: null,
    reasons: [] as string[]
  }
  const fastBots = [1, 2, 3, 4].map(idx => ({
    ...slowHuman,
    seq: 100 + idx,
    atMs: baseTs + idx * 2_000,
    dwellMs: 3_500,
    device: `dev-bot-${idx}`,
    deviceKey: `dev-bot-${idx}`,
    fp: `fp_bot_${idx}`
  }))
  assert.equal(
    isPopularitySoloVoteSafe(slowHuman, [slowHuman, ...fastBots]),
    true,
    '慢停留(>=10s)且指纹独立的真人票不应被同选手爆发快刷连坐'
  )

  // 5) 自动巡检并发单飞：首次未结束时，新投票改变 toSeq 不应并发触发第二次 LLM 请求
  const prevDbPath = process.env.NUXT_DATABASE_PATH
  const prevSecret = process.env.NUXT_ADMIN_SESSION_SECRET
  const prevSiteUrl = process.env.NUXT_PUBLIC_SITE_URL
  const prevTrustProxy = process.env.NUXT_TRUST_PROXY
  process.env.NUXT_DATABASE_PATH = path
  process.env.NUXT_ADMIN_SESSION_SECRET = testSecret
  process.env.NUXT_PUBLIC_SITE_URL = 'https://yx.huiliyill.cn'
  process.env.NUXT_TRUST_PROXY = 'true'

  const g = globalThis as {
    useRuntimeConfig?: (e?: H3Event) => Record<string, unknown>
    getHeader?: typeof getHeader
    getMethod?: typeof getMethod
    getRequestURL?: typeof getRequestURL
    readRawBody?: typeof readRawBody
    setHeader?: typeof setHeader
    createError?: typeof createError
  }
  const prevRuntimeConfig = g.useRuntimeConfig
  const prevGetHeader = g.getHeader
  const prevGetMethod = g.getMethod
  const prevGetRequestURL = g.getRequestURL
  const prevReadRawBody = g.readRawBody
  const prevSetHeader = g.setHeader
  const prevCreateError = g.createError
  g.useRuntimeConfig = () => ({
    databasePath: path,
    adminSessionSecret: testSecret,
    public: { siteUrl: 'https://yx.huiliyill.cn' }
  })
  g.getHeader = getHeader
  g.getMethod = getMethod
  g.getRequestURL = getRequestURL
  g.readRawBody = readRawBody
  g.setHeader = setHeader
  g.createError = createError

  let server: ReturnType<typeof createServer> | null = null
  try {
    // 插入一批未检日志触发自动巡检（使未检日志总数 >= 20 条），然后在 fetch 挂起期间再插 1 条使 toSeq 变化
    for (let i = 0; i < 16; i += 1) {
      recordPopularityBallot(client, event.id, `auto-singleflight-${i}`, singerA.id, 0, ip1, {
        uaSummary: 'iOS/WeChat',
        envHash: sharedEnv,
        clientFp: `fp-single-${i}`.padEnd(20, '0'),
        dwellMs: 4000,
        cookiePresent: true,
        noPageVisit: false,
        now: now + 10_000 + i * 200
      })
    }
    let resolveLlm!: () => void
    const llmGate = new Promise<void>((resolve) => {
      resolveLlm = resolve
    })
    let llmCalls = 0
    const fakeAiConfig = { baseUrl: 'https://ai.example/v1', apiKey: 'test-key', model: 'test-model', timeoutMs: 5000 }
    const slowFetch = (async () => {
      llmCalls += 1
      await llmGate
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              verdict: 'clean',
              confidence: 90,
              estimatedBrushCount: 0,
              headline: '正常',
              findings: ['全部正常'],
              flaggedSeqs: [],
              releaseSeqs: [],
              memoryNote: '无异常'
            })
          }
        }]
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch

    const p1 = maybeTriggerAutoPopularityInspection(client, event.id, fakeAiConfig, { fetchImpl: slowFetch })
    assert.ok(p1, '达到攒批数量应触发首次自动巡检')
    // 挂起期间新进 1 票使 latestSeq / toSeq 增长
    recordPopularityBallot(client, event.id, 'auto-singleflight-extra', singerA.id, 0, ip1, {
      uaSummary: 'iOS/WeChat',
      envHash: sharedEnv,
      clientFp: 'fp-single-extra-0001',
      dwellMs: 4200,
      cookiePresent: true,
      noPageVisit: false,
      now: now + 13_000
    })
    const p2 = maybeTriggerAutoPopularityInspection(client, event.id, fakeAiConfig, { fetchImpl: slowFetch })
    resolveLlm()
    await Promise.all([p1, p2].filter(Boolean))
    assert.equal(llmCalls, 1, `同赛事 auto-batch 正在运行时改变 toSeq 不应并发发起第 2 次 LLM 调用，实际调用=${llmCalls}`)

    // 6) 校园网 IP 漂移（219.144.88.197 -> 219.144.88.218）：/visit 命中跨 IP 同 envHash，不应触发「页面无访问记录直投」
    clearConsumedPageTicketNoncesForTests()
    const app = createApp()
    const router = createRouter()
    router.post('/api/public/competition/popularity/visit', eventHandler(e => handlePopularityVisit(e)))
    router.post('/api/public/competition/popularity/vote', eventHandler(e => handlePopularityVote(e)))
    app.use(router)
    server = createServer(toNodeListener(app))
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    const roamDevId = 'r'.repeat(32)
    const roamDevHash = hashOpaqueToken(testSecret, 'competition-popularity-device', roamDevId)
    const roamCookie = signPopularityDeviceCookie(testSecret, roamDevId)
    const roamEnv = { fp: 'fp-roam-nat-device-001', lang: 'zh-CN', tz: 'Asia/Shanghai', screen: '390x844', dpr: 300, cores: 6 }
    const roamUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) MicroMessenger/8.0.50'

    const visitRes = await fetch(`${baseUrl}/api/public/competition/popularity/visit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': roamUa,
        'x-forwarded-for': '219.144.88.197',
        'cookie': `yeu_popularity_device=${roamCookie}`
      },
      body: JSON.stringify({ page: 'vote', env: roamEnv })
    })
    assert.equal(visitRes.status, 200)

    const roamTicket = issuePopularityPageTicket(testSecret, event.id, roamDevHash, 0, Date.now() - 2500)
    const roamSingerId = singers[2]!.id
    const roamVoteRes = await fetch(`${baseUrl}/api/public/competition/popularity/vote`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': roamUa,
        'x-forwarded-for': '219.144.88.218',
        'cookie': `yeu_popularity_device=${roamCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: roamSingerId,
        revision: 0,
        pageTicket: roamTicket,
        pow: solvePopularityVotePow(roamTicket, roamSingerId),
        env: roamEnv
      })
    })
    const roamVoteBody = await roamVoteRes.json() as Record<string, unknown>
    assert.equal(roamVoteRes.status, 200, `roamVoteRes failed: ${JSON.stringify(roamVoteBody)}`)
    const roamBallot = client.sqlite.prepare(
      'SELECT suspicion_reasons_json AS reasons FROM competition_popularity_ballots WHERE device_hash = ?'
    ).get(roamDevHash) as { reasons: string }
    assert.equal(roamBallot.reasons.includes('页面无访问记录直投'), false, '同 envHash 跨校园网 IP 投票不应误判页面无访问记录直投')

    // 7) 图形验证码绑定设备 Cookie：IP 从 .197 飘移到 .218 时仍能验码通过；无此 Cookie 或换设备 Cookie 必须失败
    const gAny = globalThis as Record<string, unknown>
    const prevDefineEventHandler = gAny.defineEventHandler
    gAny.defineEventHandler = eventHandler
    try {
      const captchaModule = await import('../server/api/public/competition/popularity/captcha.get')
      router.get('/api/public/competition/popularity/captcha', captchaModule.default)
    } finally {
      gAny.defineEventHandler = prevDefineEventHandler
    }

    const capDevId = 'c'.repeat(32)
    const capDevHash = hashOpaqueToken(testSecret, 'competition-popularity-device', capDevId)
    const capCookie = signPopularityDeviceCookie(testSecret, capDevId)
    const capGetRes = await fetch(`${baseUrl}/api/public/competition/popularity/captcha`, {
      headers: {
        'origin': 'https://yx.huiliyill.cn',
        'x-forwarded-for': '219.144.88.197',
        'cookie': `yeu_popularity_device=${capCookie}`
      }
    })
    assert.equal(capGetRes.status, 200)
    const capGetBody = await capGetRes.json() as { captchaId: string }
    assert.equal(getCaptchaScopeForTests(capGetBody.captchaId), `dev:${capDevHash}`, 'GET /captcha 应优先绑定 dev:deviceHash 作用域')

    // 此时 singerA 已满足全场 60% 潮汐阈值，对 singerA 投票必触发自适应人机校验，直接测试跨 IP 提交验证码
    const needCap = evaluatePopularityCaptchaNeed(client, event.id, { deviceHash: capDevHash, ipHash: ip2, singerId: singerA.id, now: Date.now() })
    assert.equal(needCap.required, true, 'singerA 潮汐触发应要求人机校验')

    const knownCap = createCaptchaChallengeForTests('K7M2P', { scope: `dev:${capDevHash}` })
    const otherDevId = 'd'.repeat(32)
    const otherDevHash = hashOpaqueToken(testSecret, 'competition-popularity-device', otherDevId)
    const otherNeedCap = evaluatePopularityCaptchaNeed(client, event.id, { deviceHash: otherDevHash, ipHash: ip2, singerId: singerA.id, now: Date.now() })
    assert.equal(otherNeedCap.required, true, 'otherDevHash 对 singerA 同样触发人机校验')
    const otherDevCookie = signPopularityDeviceCookie(testSecret, otherDevId)
    const otherTicket = issuePopularityPageTicket(testSecret, event.id, otherDevHash, 0, Date.now() - 2500)
    const wrongScopeVote = await fetch(`${baseUrl}/api/public/competition/popularity/vote`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': roamUa,
        'x-forwarded-for': '219.144.88.218',
        'cookie': `yeu_popularity_device=${otherDevCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: otherTicket,
        pow: solvePopularityVotePow(otherTicket, singerA.id),
        captchaId: knownCap.captchaId,
        captchaCode: 'K7M2P'
      })
    })
    assert.equal(wrongScopeVote.status, 403, '不同设备 Cookie 盗用他人验证码必须被拒绝')

    const capTicket = issuePopularityPageTicket(testSecret, event.id, capDevHash, 0, Date.now() - 2500)
    const crossIpVote = await fetch(`${baseUrl}/api/public/competition/popularity/vote`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'origin': 'https://yx.huiliyill.cn',
        'user-agent': roamUa,
        'x-forwarded-for': '219.144.88.218',
        'cookie': `yeu_popularity_device=${capCookie}`,
        'sec-fetch-mode': 'cors',
        'sec-fetch-dest': 'empty'
      },
      body: JSON.stringify({
        singerId: singerA.id,
        revision: 0,
        pageTicket: capTicket,
        pow: solvePopularityVotePow(capTicket, singerA.id),
        captchaId: knownCap.captchaId,
        captchaCode: 'K7M2P'
      })
    })
    assert.equal(crossIpVote.status, 200, '同设备 Cookie 即使校园网 IP 从 .197 漂移到 .218 也应验码通过')

    // 8) 对照验证：若缺少 clientFp（真实脚本不发 fp），同 envHash 聚集依然必须触发重罚与回溯抬分
    const botEnv = hashOpaqueToken(testSecret, 'competition-popularity-env', 'bot-missing-fp')
    const botIp = popularityIpHash(testSecret, '198.51.100.77')
    for (let i = 0; i < 4; i += 1) {
      recordPopularityBallot(client, event.id, `bot-nofp-${i}`, singers[1]!.id, 0, botIp, {
        uaSummary: 'iOS/WeChat',
        envHash: botEnv,
        clientFp: null,
        dwellMs: 4500,
        cookiePresent: true,
        noPageVisit: false,
        now: now + 20_000 + i * 1000
      })
    }
    const botBallot = client.sqlite.prepare(
      "SELECT suspicion_score AS score, suspicion_reasons_json AS reasons FROM competition_popularity_ballots WHERE device_hash = 'bot-nofp-3'"
    ).get() as { score: number, reasons: string }
    assert.ok(botBallot.score >= 80, `缺少 clientFp 时同 env 切号仍应重罚，实际=${botBallot.score} (${botBallot.reasons})`)

    // 9) 同校园网 IP 下 10 台互异指纹真手机 1 分钟内连投同一选手：聚集(40)+爆发(<=15) 最高 55，不踩 60 高危线
    const natIp = popularityIpHash(testSecret, '219.144.88.222')
    const burstOffsets = [0, 1200, 3800, 5100, 8900, 11_400, 15_200, 18_500, 24_100, 29_700]
    for (let i = 0; i < 10; i += 1) {
      recordPopularityBallot(client, event.id, `nat-burst-${i}`, singers[1]!.id, 0, natIp, {
        uaSummary: 'Android/WeChat',
        envHash: hashOpaqueToken(testSecret, 'competition-popularity-env', `nat-env-${i % 3}`),
        clientFp: `fp-nat-burst-${i}`,
        dwellMs: 4200 + (i % 4) * 900,
        cookiePresent: true,
        noPageVisit: false,
        now: now + 60_000 + burstOffsets[i]!
      })
    }
    const tenthBurst = client.sqlite.prepare(
      "SELECT suspicion_score AS score, suspicion_reasons_json AS reasons, quarantined FROM competition_popularity_ballots WHERE device_hash = 'nat-burst-9'"
    ).get() as { score: number, reasons: string, quarantined: number }
    assert.ok(
      tenthBurst.score < 60 && tenthBurst.score <= 55,
      `纯聚集+同选手爆发应压在 55 分(<60)以下，实际=${tenthBurst.score} (${tenthBurst.reasons})`
    )
    assert.equal(tenthBurst.quarantined, 0)
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()))
    }
    g.useRuntimeConfig = prevRuntimeConfig
    g.getHeader = prevGetHeader
    g.getMethod = prevGetMethod
    g.getRequestURL = prevGetRequestURL
    g.readRawBody = prevReadRawBody
    g.setHeader = prevSetHeader
    g.createError = prevCreateError
    if (prevDbPath === undefined) delete process.env.NUXT_DATABASE_PATH
    else process.env.NUXT_DATABASE_PATH = prevDbPath
    if (prevSecret === undefined) delete process.env.NUXT_ADMIN_SESSION_SECRET
    else process.env.NUXT_ADMIN_SESSION_SECRET = prevSecret
    if (prevSiteUrl === undefined) delete process.env.NUXT_PUBLIC_SITE_URL
    else process.env.NUXT_PUBLIC_SITE_URL = prevSiteUrl
    if (prevTrustProxy === undefined) delete process.env.NUXT_TRUST_PROXY
    else process.env.NUXT_TRUST_PROXY = prevTrustProxy
    cleanup(client, path)
  }
})

test('高并发扩容：0107 索引命中 EXPLAIN QUERY PLAN、/state?seed=1 无状态 CDN 缓存、Nitro 缓存头插件与风控报告水位缓存', async () => {
  const { client, path } = tempDb()
  runMigrations(client)
  const { event, singers } = createEventWithSingers(client)
  const singerA = singers[0]!
  const now = Date.now()
  const baseSettings = {
    enabled: true,
    title: '人气奖投票',
    subtitle: '高并发压测',
    opensAt: now - 10_000,
    closesAt: now + 300_000,
    allowChange: false,
    maxChanges: 0,
    votesPerVoter: 3,
    allowRepeatVote: true,
    qrRotateSeconds: 30,
    showResults: true,
    authMode: 'hybrid' as const,
    autoQuarantine: true
  }
  updatePopularitySettings(client, event.id, baseSettings)

  // 1) 索引与执行计划验证
  const indexRows = client.sqlite.prepare(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (
       'competition_popularity_ballots_event_env_idx',
       'competition_popularity_ballots_event_ip_fp_singer_idx',
       'competition_popularity_visits_event_envhash_created_idx'
     )`
  ).all() as Array<{ name: string }>
  assert.equal(indexRows.length, 3, '0107 迁移应创建 3 个高并发复核索引')

  const envPlan = client.sqlite.prepare(
    `EXPLAIN QUERY PLAN SELECT count(*) AS n FROM competition_popularity_ballots WHERE event_id = ? AND env_hash = ?`
  ).all(event.id, 'env-1') as Array<{ detail: string }>
  assert.match(envPlan.map(r => r.detail).join('\n'), /competition_popularity_ballots_event_env_idx/)

  const ipFpPlan = client.sqlite.prepare(
    `EXPLAIN QUERY PLAN SELECT count(*) AS n FROM competition_popularity_ballots WHERE event_id = ? AND ip_hash = ? AND client_fp = ?`
  ).all(event.id, 'ip-1', 'fp-1') as Array<{ detail: string }>
  assert.match(ipFpPlan.map(r => r.detail).join('\n'), /competition_popularity_ballots_event_ip_fp_singer_idx/)

  const visitPlan = client.sqlite.prepare(
    `EXPLAIN QUERY PLAN SELECT 1 AS hit FROM competition_popularity_visits WHERE event_id = ? AND page = 'vote' AND env_hash = ? AND created_at BETWEEN ? AND ? LIMIT 1`
  ).all(event.id, 'env-1', now - 60_000, now) as Array<{ detail: string }>
  assert.match(visitPlan.map(r => r.detail).join('\n'), /competition_popularity_visits_event_envhash_created_idx/)

  // 2) Nitro 收尾缓存头插件源码契约与无状态页 Cookie 跳过函数验证
  const cdnPluginSource = readFileSync(join(process.cwd(), 'server/plugins/popularity-cdn-cache-headers.ts'), 'utf8')
  assert.match(cdnPluginSource, /hooks\.hook\('beforeResponse'/)
  assert.match(cdnPluginSource, /getResponseHeader\(event,\s*'set-cookie'\)/)
  assert.match(cdnPluginSource, /query\.vt \|\| query\.t/)
  assert.match(cdnPluginSource, /applyStrictNoStoreHeaders/)
  assert.match(cdnPluginSource, /removeResponseHeader\(event,\s*'Surrogate-Control'\)/)
  assert.match(cdnPluginSource, /removeResponseHeader\(event,\s*'Edge-Control'\)/)
  assert.match(cdnPluginSource, /removeResponseHeader\(event,\s*'Pragma'\)/)

  assert.equal(shouldSkipPageContextCookie('/singer/popularity', ''), true)
  assert.equal(shouldSkipPageContextCookie('/singer/popularity/', '?id=singer-1'), true)
  assert.equal(shouldSkipPageContextCookie('/singer/popularity', '?vt=secret-ticket'), false)
  assert.equal(shouldSkipPageContextCookie('/singer/popularity', '?t=qr-ticket'), false)
  assert.equal(shouldSkipPageContextCookie('/', ''), false)
  assert.equal(shouldSkipPageContextCookie('/bus', ''), false)

  // 3) computePopularityGuardReport 水位缓存与 allowStaleMs 验证
  const ipHash = popularityIpHash('secret-1', '219.144.88.197')
  recordPopularityBallot(client, event.id, 'cache-dev-1', singerA.id, 0, ipHash, {
    uaSummary: 'iOS/WeChat',
    envHash: 'cache-env-1',
    clientFp: 'cache-fp-1',
    dwellMs: 4200,
    cookiePresent: true,
    noPageVisit: false,
    now
  })
  const firstReport = computePopularityGuardReport(client, event.id, { limit: 20, aiConfigured: false })
  const secondReport = computePopularityGuardReport(client, event.id, { limit: 20, aiConfigured: true })
  assert.equal(secondReport.generatedAt, firstReport.generatedAt, '水位未变化时应复用同一份缓存报告')
  assert.equal(secondReport.aiConfigured, true, '命中缓存后应覆盖调用方当前的 aiConfigured 状态')
  assert.equal(secondReport.overview.validVotes, 1)

  recordPopularityBallot(client, event.id, 'cache-dev-2', singerA.id, 0, ipHash, {
    uaSummary: 'Android/WeChat',
    envHash: 'cache-env-2',
    clientFp: 'cache-fp-2',
    dwellMs: 4500,
    cookiePresent: true,
    noPageVisit: false,
    now: now + 50
  })
  const staleReport = computePopularityGuardReport(client, event.id, { limit: 20, allowStaleMs: 3_000 })
  assert.equal(staleReport.overview.validVotes, 1, '带 allowStaleMs=3000 在缓存窗口内应直接复用旧报告避免扫表阻塞')

  const freshReport = computePopularityGuardReport(client, event.id, { limit: 20 })
  assert.equal(freshReport.overview.validVotes, 2, '未传 allowStaleMs 时应检测到水位变化并重算最新票数')

  // 4) GET /api/public/competition/popularity/state?seed=1 无状态缓存契约验证
  const g = globalThis as Record<string, unknown>
  const prevDbPath = process.env.NUXT_DATABASE_PATH
  const prevSecret = process.env.NUXT_ADMIN_SESSION_SECRET
  const prevSiteUrl = process.env.NUXT_PUBLIC_SITE_URL
  const prevTrustProxy = process.env.NUXT_TRUST_PROXY
  const prevRuntimeConfig = g.useRuntimeConfig
  const prevGetHeader = g.getHeader
  const prevGetMethod = g.getMethod
  const prevGetQuery = g.getQuery
  const prevGetRequestURL = g.getRequestURL
  const prevReadRawBody = g.readRawBody
  const prevSetHeader = g.setHeader
  const prevCreateError = g.createError
  const prevDefineEventHandler = g.defineEventHandler

  process.env.NUXT_DATABASE_PATH = path
  process.env.NUXT_ADMIN_SESSION_SECRET = 'scale-state-secret-1234567890-abcdef'
  process.env.NUXT_PUBLIC_SITE_URL = 'https://yx.huiliyill.cn'
  process.env.NUXT_TRUST_PROXY = 'true'
  g.useRuntimeConfig = () => ({
    databasePath: path,
    adminSessionSecret: process.env.NUXT_ADMIN_SESSION_SECRET,
    public: { siteUrl: 'https://yx.huiliyill.cn' }
  })
  g.getHeader = getHeader
  g.getMethod = getMethod
  g.getQuery = getQuery
  g.getRequestURL = getRequestURL
  g.readRawBody = readRawBody
  g.setHeader = setHeader
  g.createError = createError
  g.defineEventHandler = eventHandler

  let server: ReturnType<typeof createServer> | null = null
  try {
    const { default: handlePopularityState } = await import('../server/api/public/competition/popularity/state.get')
    const app = createApp()
    const router = createRouter()
    router.get('/api/public/competition/popularity/state', handlePopularityState as never)
    app.use(router)
    server = createServer(toNodeListener(app))
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    const seedRes = await fetch(`${baseUrl}/api/public/competition/popularity/state?seed=1`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.50 NetType/WIFI',
        'x-forwarded-for': '219.144.88.197'
      }
    })
    assert.equal(seedRes.status, 200)
    assert.match(seedRes.headers.get('cache-control') || '', /public.*s-maxage=30/)
    assert.match(seedRes.headers.get('cdn-cache-control') || '', /public.*max-age=30/)
    assert.equal(seedRes.headers.get('set-cookie'), null, 'seed=1 绝不能下发 Set-Cookie，否则无法进 CDN 缓存')
    const seedBody = await seedRes.json() as Record<string, unknown>
    assert.equal('deviceToken' in seedBody, false, 'seed=1 不能包含 deviceToken')
    assert.equal('pageTicket' in seedBody, false, 'seed=1 不能包含 pageTicket')
    assert.equal(seedBody.requiresWechatTicket, false)
    assert.equal(seedBody.requiresQrScan, false)

    updatePopularitySettings(client, event.id, { ...baseSettings, authMode: 'wechat_mp' })
    const wechatSeedRes = await fetch(`${baseUrl}/api/public/competition/popularity/state?seed=1`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50',
        'x-forwarded-for': '219.144.88.197'
      }
    })
    assert.equal(wechatSeedRes.status, 200)
    const wechatSeedBody = await wechatSeedRes.json() as Record<string, unknown>
    assert.equal(wechatSeedBody.requiresWechatTicket, true)

    updatePopularitySettings(client, event.id, { ...baseSettings, authMode: 'hybrid' })
    const fullRes = await fetch(`${baseUrl}/api/public/competition/popularity/state`, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50',
        'x-forwarded-for': '219.144.88.197'
      }
    })
    assert.equal(fullRes.status, 200)
    assert.match(fullRes.headers.get('cdn-cache-control') || '', /no-store/)
    const fullBody = await fullRes.json() as Record<string, unknown>
    assert.equal(typeof fullBody.deviceToken, 'string')
    assert.equal(typeof fullBody.pageTicket, 'string')
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()))
    }
    g.defineEventHandler = prevDefineEventHandler
    g.useRuntimeConfig = prevRuntimeConfig
    g.getHeader = prevGetHeader
    g.getMethod = prevGetMethod
    g.getQuery = prevGetQuery
    g.getRequestURL = prevGetRequestURL
    g.readRawBody = prevReadRawBody
    g.setHeader = prevSetHeader
    g.createError = prevCreateError
    if (prevDbPath === undefined) delete process.env.NUXT_DATABASE_PATH
    else process.env.NUXT_DATABASE_PATH = prevDbPath
    if (prevSecret === undefined) delete process.env.NUXT_ADMIN_SESSION_SECRET
    else process.env.NUXT_ADMIN_SESSION_SECRET = prevSecret
    if (prevSiteUrl === undefined) delete process.env.NUXT_PUBLIC_SITE_URL
    else process.env.NUXT_PUBLIC_SITE_URL = prevSiteUrl
    if (prevTrustProxy === undefined) delete process.env.NUXT_TRUST_PROXY
    else process.env.NUXT_TRUST_PROXY = prevTrustProxy
    cleanup(client, path)
  }
})
