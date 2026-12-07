import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import * as XLSX from '@e965/xlsx'
import {
  calculateCompetitionTotal,
  competitionMaxTotal,
  DEFAULT_COMPETITION_DIMENSIONS,
  plainSortName
} from '../shared/utils/competition'
import {
  competitionEmailBodyToHtml,
  createEmailImage,
  adminUpsertRoundScoresBatch,
  setRevivalPicks,
  createJudgeAccount,
  createJudgeAccounts,
  deleteEmailImage,
  createSinger,
  ensureCompetitionEvent,
  commitAccompanimentKey,
  findMusicAssociationContent,
  confirmAdvanceRoster,
  listRoundEntryRows,
  reopenAdvanceRoster,
  listAdvanceRows,
  getAdminCompetitionPayload,
  getCallBoard,
  getRankBoard,
  getRoundDimensionMax,
  getRoundDimensions,
  clearRoundRoster,
  clearRoundScores,
  getEmailTemplate,
  getJudgePayload,
  getRoundByKey,
  getSingerQueuePosition,
  getCurrentSinger,
  importSingers,
  emailImageAttachments,
  isMusicAssociationContent,
  listEmailImages,
  loadEmailImagesForBody,
  lookupPreRegistrations,
  getRegistrationState,
  listPreRegistrations,
  moveCurrentEntry,
  moveRoundEntry,
  parseSingerWorkbook,
  preRegisterFromForm,
  prelimDayDates,
  resolvePrelimDay,
  qqFromEmail,
  registerSingerFromForm,
  reorderRoundEntries,
  renderCompetitionEmailTemplate,
  setEntryDay,
  setEntryCheckIn,
  setEntrySong,
  applyEntrySortOrders,
  setEntryAccompaniment,
  registerDrawNumber,
  setRoundDay,
  buildEmailSendPlan,
  buildReminderPlan,
  listSingers,
  getSongEditor,
  submitSongByThreeFactors,
  submitAccompanimentByThreeFactors,
  buildAccompanimentArchive,
  buildAccompanimentArchiveToFile,
  confirmReceiptByToken,
  createNextEdition,
  listEditions,
  lookupCompetitionResult,
  openResultQuery,
  setEntryAdvanced,
  confirmAdvanceRoster,
  submitJudgeScore,
  updateCompetitionEvent,
  buildCompetitionExport,
  updateEmailTemplate,
  updateSinger,
  updateJudge,
  updateRound,
  cleanSongTitle
} from '../server/modules/competition/service'
import { closeDatabase, getDatabase } from '../server/database/client'
import { verifyPassword } from '../server/utils/password'
import { StreamingZip } from '../server/utils/zip-archive'
import { runMigrations } from '../server/database/migrate'
import { competitionEvents, competitionFinalSongs, competitionJudges, competitionRoundEntries, contents } from '../server/database/schema'
import { competitionSingerSchema } from '../shared/schemas/server'

function scoresForAll(value: number): Record<string, number> {
  return Object.fromEntries(DEFAULT_COMPETITION_DIMENSIONS.map(dimension => [dimension.key, value]))
}

function roundView(payload: ReturnType<typeof getAdminCompetitionPayload>, key: 'prelim' | 'semi' | 'final' | 'final2') {
  return payload.rounds.find(round => round.key === key)!
}

/** 测试里用选手库造人，默认没签到；评委看得到、能排队，就得先签到。 */
function checkInEntries(
  client: ReturnType<typeof getDatabase>,
  contentId: string,
  key?: 'prelim' | 'semi' | 'final'
): void {
  const payload = getAdminCompetitionPayload(client, contentId)
  const eventId = payload.event.id
  const keys: ('prelim' | 'semi' | 'final')[] = key ? [key] : ['prelim', 'semi', 'final']
  for (const roundKey of keys) {
    const round = getRoundByKey(client, eventId, roundKey)
    if (round.status === 'closed') continue
    for (const entry of roundView(payload, roundKey).entries) setEntryCheckIn(client, round, entry.id, true)
  }
}

/** 用例跑在真实时钟上：初赛当天会把「今天就是初赛日」判成真，这里把届次钉到 2031，让初赛日期只由 fixture 决定。 */
const PINNED_EDITION = '2031 第六届'

function ensureCompetitionEventPinned(client: TestClient, contentId: string) {
  const created = ensureCompetitionEvent(client, contentId)
  if (created.edition === '') {
    updateCompetitionEvent(client, created, {
      title: created.title,
      edition: PINNED_EDITION,
      // 该入参缺省即「关闭登记」，必须原样带回去，否则后续用例全被判「登记已结束」。
      registrationOpen: created.registrationOpen !== false,
      dimensions: DEFAULT_COMPETITION_DIMENSIONS
    })
  }
  return ensureCompetitionEvent(client, contentId)
}

test('等权五维时总分等于各维度累加，满分 100（每维 20）', () => {
  assert.equal(competitionMaxTotal(DEFAULT_COMPETITION_DIMENSIONS), 50)
  assert.equal(calculateCompetitionTotal(DEFAULT_COMPETITION_DIMENSIONS, scoresForAll(10)), 50)
  assert.equal(calculateCompetitionTotal(DEFAULT_COMPETITION_DIMENSIONS, {
    pitch: 9,
    rhythm: 8,
    emotion: 7,
    timbre: 6,
    stage: 5
  }), 35)
})

test('权重不等时按加权平均 × 维度数折算，仍保持满分 100', () => {
  const dimensions = [
    { key: 'a', label: 'A', weight: 2 },
    { key: 'b', label: 'B', weight: 1 },
    { key: 'c', label: 'C', weight: 1 },
    { key: 'd', label: 'D', weight: 1 },
    { key: 'e', label: 'E', weight: 1 }
  ]
  assert.equal(calculateCompetitionTotal(dimensions, { a: 10, b: 0, c: 0, d: 0, e: 0 }), 16.67)
  assert.equal(calculateCompetitionTotal(dimensions, { a: 10, b: 10, c: 10, d: 10, e: 10 }), 50)
})

test('结果邮件模板渲染：占位符替换、未识别保留、正文转 HTML', () => {
  const rendered = renderCompetitionEmailTemplate(
    '{{姓名}} 同学：初赛 {{平均分}} 分（第{{名次}}名，{{结果}}）',
    { 姓名: '张三', 平均分: '88.88', 名次: '3', 结果: '晋级' }
  )
  assert.equal(rendered, '张三 同学：初赛 88.88 分（第3名，晋级）')
  assert.equal(renderCompetitionEmailTemplate('你好 {{名字}}', { 姓名: '张三' }), '你好 {{名字}}')

  const html = competitionEmailBodyToHtml('第一行\n<b>注意</b>')
  assert.equal(html.includes('<br>'), true)
  assert.equal(html.includes('<b>'), false)
})

test('名单导入识别姓名/歌曲/班级表头并跳过空行', () => {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    ['姓名', '歌曲', '班级'],
    ['张三', '晴天', '26音乐学1班'],
    ['', '', ''],
    ['李四', '后来', ''],
    ['王五', '如愿']
  ])
  XLSX.utils.book_append_sheet(workbook, sheet, '名单')
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer

  assert.deepEqual(parseSingerWorkbook(new Uint8Array(bytes)), [
    { name: '张三', song: '晴天', className: '26音乐学1班' },
    { name: '李四', song: '后来', className: null },
    { name: '王五', song: '如愿', className: null }
  ])
})

test('名单导入缺少姓名或歌曲时给出行号错误', () => {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    ['姓名', '歌曲'],
    ['只有姓名', '']
  ])
  XLSX.utils.book_append_sheet(workbook, sheet, '名单')
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer

  assert.throws(
    () => parseSingerWorkbook(new Uint8Array(bytes)),
    (error: unknown) => (error as { data?: { message?: string } }).data?.message === '第 2 行缺少歌曲'
  )
})

test('数据库：三轮独立评委、初赛前 N 晋级、随机抽签、手动改序、弃权与决赛排行', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  const otherClubId = randomUUID()
  client.db.insert(contents).values([
    {
      id: musicId,
      kind: 'club',
      slug: 'music-association',
      title: '音乐协会',
      summary: 'test',
      status: 'published'
    },
    {
      id: otherClubId,
      kind: 'club',
      slug: 'dance-association',
      title: '舞蹈协会',
      summary: 'test',
      status: 'published'
    }
  ]).run()

  assert.equal(findMusicAssociationContent(client).id, musicId)
  assert.equal(isMusicAssociationContent(client, musicId), true)
  assert.equal(isMusicAssociationContent(client, otherClubId), false)

  const event = ensureCompetitionEvent(client, musicId)
  const rounds = getAdminCompetitionPayload(client, musicId).rounds
  assert.deepEqual(rounds.map(round => round.key), ['prelim', 'semi', 'final', 'final2'])
  assert.equal(rounds[0]!.advanceCount, 30)
  assert.equal(rounds[1]!.advanceCount, null)
  assert.equal(rounds[2]!.advanceCount, 6)
  assert.equal(rounds[3]!.advanceCount, null)

  // 再次 ensure 不会重复建轮次。
  ensureCompetitionEvent(client, musicId)
  assert.equal(getAdminCompetitionPayload(client, musicId).rounds.length, 4)

  const singerA = createSinger(client, event.id, { name: '张三', song: '晴天' })
  const singerB = createSinger(client, event.id, { name: '李四', song: '后来' })
  const singerC = createSinger(client, event.id, { name: '王五', song: '如愿' })

  const imported = importSingers(client, event.id, [
    { name: '张三', song: '晴天', className: null },
    { name: '赵六', song: '小幸运', className: '26音乐学1班' }
  ])
  assert.deepEqual(imported, { imported: 1, skipped: 1 })

  // 现场扫码登记：进选手库 + 初赛名单，按学号去重；歌曲必填且不能写「待定」。
  setRoundDay(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const registered = registerSingerFromForm(client, musicId, {
    className: '26工商管理1班',
    name: '陈七',
    studentNo: '20260099',
    phone: '13800001234',
    email: 'chen7@example.com',
    qq: '30000001',
    song: '晴天'
  })
  assert.ok(registered.sortOrder > 0)
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      className: '26工商管理1班',
      name: '陈七空',
      studentNo: '20260098',
      phone: '13800001236',
      email: 'chen7k@example.com',
      qq: '30000002',
      song: '   '
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'song'
  )
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      className: '26工商管理1班',
      name: '陈七待',
      studentNo: '20260097',
      phone: '13800001237',
      email: 'chen7d@example.com',
      qq: '30000003',
      song: '待定'
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'song'
  )
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      className: '26工商管理1班',
      name: '陈七二',
      studentNo: '20260099',
      phone: '13800001235',
      email: 'chen72@example.com',
      qq: '30000004',
      song: '后来'
    }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'SINGER_ALREADY_REGISTERED'
  )
  const payloadAfterRegister = getAdminCompetitionPayload(client, musicId)
  const registeredSinger = payloadAfterRegister.singers.find(singer => singer.studentNo === '20260099')!
  assert.equal(registeredSinger.source, 'form')
  assert.equal(registeredSinger.song, '晴天')
  assert.equal(registeredSinger.email, 'chen7@example.com')
  assert.equal(payloadAfterRegister.rounds[0]!.entries.some(entry => entry.singer.id === registeredSinger.id), true)

  // 赛前预报名 → 现场按姓名检索 → 确认后一键带出并标记来源 pre。
  preRegisterFromForm(client, musicId, {
    name: '孙九',
    className: '26汉语言文学2班',
    studentNo: '20260077',
    phone: '13800000777',
    email: 'sun9@example.com',
    qq: '30000005',
    song: '起风了',
    preferredDay: 1
  })
  assert.throws(
    () => preRegisterFromForm(client, musicId, {
      name: '孙九二',
      className: '26汉语言文学2班',
      studentNo: '20260077',
      phone: '13800000778',
      email: 'sun92@example.com',
      qq: '30000006',
      song: '后来',
      preferredDay: 1
    }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'ALREADY_PRE_REGISTERED'
  )
  // 双因子检索：姓名 + 学号后四位；返回值只带掩码学号，不带手机/邮箱/完整学号。
  const candidates = lookupPreRegistrations(client, musicId, '孙九', '0077')
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0]!.name, '孙九')
  assert.equal(candidates[0]!.studentNoMasked, '****0077')
  assert.equal(candidates[0]!.hasContact, true)
  assert.equal('email' in candidates[0]!, false)
  assert.equal('phone' in candidates[0]!, false)
  // 后四位不对、或只给姓名（后四位为空）都查不到人。
  assert.equal(lookupPreRegistrations(client, musicId, '孙九', '0078').length, 0)
  assert.equal(lookupPreRegistrations(client, musicId, '孙九', '').length, 0)

  setRoundDay(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const preRegistered = registerSingerFromForm(client, musicId, {
    className: '26汉语言文学2班',
    name: '孙九',
    studentNo: '20260077',
    phone: '13800000777',
    email: 'sun9@example.com',
    qq: '30000007',
    song: '起风了',
    preRegistrationId: candidates[0]!.id
  })
  const preSinger = getAdminCompetitionPayload(client, musicId).singers
    .find(singer => singer.id === preRegistered.id)!
  assert.equal(preSinger.source, 'pre')
  assert.equal(preSinger.preRegistrationId, candidates[0]!.id)
  // 已使用的预报名不再出现在检索结果；再登记同预报名会被拒绝。
  assert.equal(lookupPreRegistrations(client, musicId, '孙九', '0077').length, 0)
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      className: 'x',
      name: '孙九',
      studentNo: '20260078',
      phone: '13800000778',
      email: 'sun92@example.com',
      qq: '30000008',
      song: '后来',
      preRegistrationId: candidates[0]!.id
    }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'PRE_REGISTRATION_ALREADY_USED'
  )

  // 邮件模板：默认模板可直接用，更新后生效。
  assert.equal(getEmailTemplate(client, event.id, 'prelim').body.includes('{{姓名}}'), true)
  const updatedTemplate = updateEmailTemplate(client, event.id, 'prelim', {
    subject: '初赛结果',
    body: '{{姓名}} 你好，成绩 {{平均分}}'
  })
  assert.equal(updatedTemplate.body, '{{姓名}} 你好，成绩 {{平均分}}')

  checkInEntries(client, musicId)
  let prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', advanceCount: 2 })

  const prelimJudges = await createJudgeAccounts(client, prelim, 2)
  assert.equal(prelimJudges.length, 2)
  assert.match(prelimJudges[0]!.username, /^judge\d+$/)
  assert.equal(prelimJudges[0]!.displayName.startsWith('初赛评委'), true)

  const prelimJudgeOne = { ...prelimJudges[0]!, eventId: event.id, roundId: prelim.id }
  const prelimJudgeTwo = { ...prelimJudges[1]!, eventId: event.id, roundId: prelim.id }

  submitJudgeScore(client, prelimJudgeOne, singerA.id, { scores: scoresForAll(10), comment: '很好' })
  submitJudgeScore(client, prelimJudgeTwo, singerA.id, { scores: scoresForAll(10) })
  submitJudgeScore(client, prelimJudgeOne, singerB.id, { scores: scoresForAll(9) })
  submitJudgeScore(client, prelimJudgeTwo, singerB.id, { scores: scoresForAll(9) })
  // 王五不评分 → 初赛弃权

  // 已有评分后锁定维度/占比，避免不同快照的总分不可比。
  assert.throws(
    () => updateCompetitionEvent(client, event, {
      title: event.title,
      dimensions: DEFAULT_COMPETITION_DIMENSIONS.map(dimension =>
        dimension.key === 'pitch' ? { ...dimension, weight: 30 } : dimension)
    }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_HAS_SCORES'
  )

  prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'closed' })

  let payload = getAdminCompetitionPayload(client, musicId)
  const prelimView = roundView(payload, 'prelim')
  assert.equal(prelimView.entries.length, 6)
  assert.equal(prelimView.entries[0]!.singer.id, singerA.id)
  assert.equal(prelimView.entries[0]!.average, 50)
  assert.equal(prelimView.entries[0]!.qualified, true)
  assert.equal(prelimView.entries[0]!.forfeited, false)
  assert.equal(prelimView.entries[1]!.singer.id, singerB.id)
  assert.equal(prelimView.entries[1]!.average, 45)
  assert.equal(prelimView.entries[1]!.qualified, true)
  const forfeited = prelimView.entries.find(entry => entry.singer.id === singerC.id)!
  assert.equal(forfeited.average, null)
  assert.equal(forfeited.forfeited, true)
  assert.equal(forfeited.rank, null)

  // 初赛结束后不能再改分。
  assert.throws(
    () => submitJudgeScore(client, prelimJudgeOne, singerC.id, { scores: scoresForAll(7) }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_SCORING_CLOSED'
  )

  // 生成复赛：取前 2 名，随机抽签。
  const advanced = confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  checkInEntries(client, musicId)
  assert.equal(advanced.advanced, 2)
  payload = getAdminCompetitionPayload(client, musicId)
  const semiInitial = roundView(payload, 'semi')
  assert.equal(semiInitial.entries.length, 2)
  assert.deepEqual(new Set(semiInitial.entries.map(entry => entry.singer.id)), new Set([singerA.id, singerB.id]))
  assert.ok(semiInitial.entries.every(entry => entry.advancedFromRank !== null))

  // 手动调整出场顺序。
  const reversedIds = [...semiInitial.entries]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .reverse()
    .map(entry => entry.id)
  let semi = getRoundByKey(client, event.id, 'semi')
  reorderRoundEntries(client, semi, reversedIds)
  payload = getAdminCompetitionPayload(client, musicId)
  assert.deepEqual(
    roundView(payload, 'semi').entries
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map(entry => entry.id),
    reversedIds
  )

  // 复赛取第 1 名进决赛。
  semi = getRoundByKey(client, event.id, 'semi')
  updateRound(client, semi, { status: 'open', advanceCount: 1 })
  const semiJudges = await createJudgeAccounts(client, semi, 1)
  // 用户名全局唯一（judge1 已被初赛占用），但展示名仍按本轮从 1 开始。
  assert.equal(semiJudges[0]!.displayName, '复赛评委1')
  const semiJudge = { ...semiJudges[0]!, eventId: event.id, roundId: semi.id }
  submitJudgeScore(client, semiJudge, singerA.id, { scores: scoresForAll(8) })
  submitJudgeScore(client, semiJudge, singerB.id, { scores: scoresForAll(9) })
  semi = getRoundByKey(client, event.id, 'semi')
  updateRound(client, semi, { status: 'closed' })

  payload = getAdminCompetitionPayload(client, musicId)
  const semiView = roundView(payload, 'semi')
  assert.equal(semiView.entries[0]!.singer.id, singerB.id)
  assert.equal(semiView.entries[0]!.qualified, true)
  assert.equal(semiView.entries[1]!.singer.id, singerA.id)
  assert.equal(semiView.entries[1]!.qualified, false)

  const finalAdvanced = confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'semi'))
  checkInEntries(client, musicId)
  assert.equal(finalAdvanced.advanced, 1)
  payload = getAdminCompetitionPayload(client, musicId)
  const finalView = roundView(payload, 'final')
  assert.equal(finalView.entries.length, 1)
  assert.equal(finalView.entries[0]!.singer.id, singerB.id)

  // 下一轮名单已生成后，不能重新打开上一轮。
  assert.throws(
    () => updateRound(client, getRoundByKey(client, event.id, 'semi'), { status: 'open' }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'ROUND_DOWNSTREAM_LOCKED'
  )

  // 决赛评分并结束。
  let finalRound = getRoundByKey(client, event.id, 'final')
  updateRound(client, finalRound, { status: 'open' })
  const finalJudges = await createJudgeAccounts(client, finalRound, 1)
  const finalJudge = { ...finalJudges[0]!, eventId: event.id, roundId: finalRound.id }
  submitJudgeScore(client, finalJudge, singerB.id, { scores: scoresForAll(9) })
  finalRound = getRoundByKey(client, event.id, 'final')
  updateRound(client, finalRound, { status: 'closed' })

  payload = getAdminCompetitionPayload(client, musicId)
  const finalResult = roundView(payload, 'final')
  assert.equal(finalResult.entries.length, 1)
  assert.equal(finalResult.entries[0]!.average, 45)
  assert.equal(finalResult.entries[0]!.rank, 1)
  // 决赛第一轮现在取前六进第二轮，唯一选手自然在晋级线内。
  assert.equal(finalResult.entries[0]!.qualified, true)

  // 初赛评委也能在决赛结束后看到决赛总结果；评委端不暴露联系方式。
  const prelimJudgePayload = getJudgePayload(client, prelimJudgeOne)
  assert.equal(prelimJudgePayload.round.key, 'prelim')
  assert.equal(prelimJudgePayload.roundResults?.length, 6)
  assert.equal(prelimJudgePayload.finalResults?.length, 1)
  assert.equal(prelimJudgePayload.finalResults?.[0]?.singer.id, singerB.id)
  assert.equal('email' in prelimJudgePayload.singers[0]!, false)
  assert.equal('phone' in prelimJudgePayload.singers[0]!, false)

  // 已结束的轮次不能手动改序。
  assert.throws(
    () => reorderRoundEntries(client, getRoundByKey(client, event.id, 'final'), [finalResult.entries[0]!.id]),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'ROUND_CLOSED'
  )

  // 登记开关关闭后拒绝现场登记。
  updateCompetitionEvent(client, event, {
    title: event.title,
    registrationOpen: false,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS
  })
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      className: '26工商管理2班',
      name: '周八',
      qq: '30000009',
      studentNo: '20260088',
      phone: '13800004321',
      email: 'zhou8@example.com'
    }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_REGISTRATION_CLOSED'
  )

  closeDatabase(':memory:')
})

test('数据库：顺序评分只认当前选手，启用中评委全员提交才自动切下一位', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '张三', song: '晴天' })
  createSinger(client, event.id, { name: '李四', song: '后来' })
  createSinger(client, event.id, { name: '王五', song: '如愿' })
  checkInEntries(client, musicId)

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  const judges = await createJudgeAccounts(client, reload(), 3)
  const actors = judges.map(judge => ({ ...judge, eventId: event.id, roundId: reload().id }))

  const view = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  const entries = view.entries
  assert.equal(entries.length, 3)
  // 未开启顺序评分时保持自由打分。
  assert.equal(view.current, null)

  const codeOf = (code: string) => (error: unknown) => (error as { data?: { code?: string } }).data?.code === code

  const started = moveCurrentEntry(client, reload(), 'start')
  assert.equal(started?.singer.id, entries[0]!.singer.id)
  assert.equal(started?.index, 1)
  assert.equal(started?.total, 3)
  assert.equal(started?.judgeTotal, 3)
  assert.equal(started?.submitted.length, 0)
  assert.equal(started?.pending.length, 3)
  assert.equal(started?.allSubmitted, false)
  // 评委进度表：逐评委一行，顺序与评委账号一致，初始全部未提交。
  assert.deepEqual(started?.judges.map(item => item.name), judges.map(judge => judge.displayName))
  assert.ok(started?.judges.every(item => item.submitted === false))

  // 不是当前这位的选手，评分直接被拒。
  assert.throws(
    () => submitJudgeScore(client, actors[0]!, entries[1]!.singer.id, { scores: scoresForAll(9) }),
    codeOf('COMPETITION_NOT_CURRENT_SINGER')
  )

  submitJudgeScore(client, actors[0]!, entries[0]!.singer.id, { scores: scoresForAll(9), comment: '第一个' })
  let current = getCurrentSinger(client, reload())
  assert.equal(current?.submitted.length, 1)
  assert.equal(current?.allSubmitted, false)
  // 进度表里只有第一位变成已提交，其余仍是未提交。
  assert.deepEqual(current?.judges.map(item => item.submitted), [true, false, false])

  // 还差两位时不能手动切下一位。
  assert.throws(() => moveCurrentEntry(client, reload(), 'next'), codeOf('COMPETITION_PENDING_JUDGES'))

  submitJudgeScore(client, actors[1]!, entries[0]!.singer.id, { scores: scoresForAll(9) })
  assert.equal(getCurrentSinger(client, reload())?.allSubmitted, false)
  submitJudgeScore(client, actors[2]!, entries[0]!.singer.id, { scores: scoresForAll(9) })

  // 第三位提交后自动切到下一位，不需要手动点。
  current = getCurrentSinger(client, reload())
  assert.equal(current?.singer.id, entries[1]!.singer.id)
  assert.equal(current?.index, 2)
  assert.equal(current?.submitted.length, 0)

  // 上一位可以回看，回退后再提交不会推进。
  assert.equal(moveCurrentEntry(client, reload(), 'prev')?.singer.id, entries[0]!.singer.id)
  submitJudgeScore(client, actors[0]!, entries[0]!.singer.id, { scores: scoresForAll(8.5) })
  assert.equal(getCurrentSinger(client, reload())?.singer.id, entries[0]!.singer.id)

  // 跳过此人 → 强制下一位，缺人也不拦。
  assert.equal(moveCurrentEntry(client, reload(), 'skip')?.singer.id, entries[1]!.singer.id)

  // 「跳过」后的最后一位也缺人：next 仍然抛，skip 直接结束。
  moveCurrentEntry(client, reload(), 'skip')
  moveCurrentEntry(client, reload(), 'skip')
  assert.equal(getCurrentSinger(client, reload()), null)

  // 退出顺序评分后回到自由打分。
  moveCurrentEntry(client, reload(), 'start')
  assert.ok(getCurrentSinger(client, reload()))
  assert.equal(moveCurrentEntry(client, reload(), 'stop'), null)
  assert.equal(getCurrentSinger(client, reload()), null)
  submitJudgeScore(client, actors[0]!, entries[2]!.singer.id, { scores: scoresForAll(7) })

  // 评委端看到的是同一位当前选手，提交进度也同步。
  moveCurrentEntry(client, reload(), 'start')
  const judgePayload = getJudgePayload(client, { ...actors[0]!, roundId: reload().id })
  assert.equal(judgePayload.current?.singer.id, entries[0]!.singer.id)
  assert.equal(judgePayload.current?.judgeTotal, 3)
  assert.equal(judgePayload.current?.submitted.includes(judges[0]!.displayName), true)

  // 关闭本轮评分时指针自动清空，重开不会卡在旧位置。
  updateRound(client, reload(), { status: 'closed' })
  assert.equal(getCurrentSinger(client, reload()), null)
  closeDatabase(':memory:')
})

test('数据库：邮件插图上传、正文标记转内嵌 cid、附件按引用去重、删除后失效', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()
  const event = ensureCompetitionEvent(client, musicId)

  // 1×1 PNG，够验证 base64 往返与字节数。
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const image = createEmailImage(client, event.id, { filename: '海报.png', mime: 'image/png', data: png })
  assert.equal(image.mime, 'image/png')
  assert.equal(image.byteSize, Buffer.from(png, 'base64').byteLength)
  assert.equal(image.url, `/media/competition/${image.id}.png`)
  assert.equal(listEmailImages(client, event.id).length, 1)

  const body = `恭喜晋级！\n[[图片:${image.id}]]\n[[图片:${image.id}]]\n证书见下一封`
  const loaded = loadEmailImagesForBody(client, event.id, body)
  assert.equal(loaded.length, 1)
  const html = competitionEmailBodyToHtml(body, loaded)
  assert.equal(html.includes(`src="cid:email-image-${image.id}"`), true)

  // 同一张图引用两次只挂一个附件，避免邮件体积翻倍。
  const attachments = emailImageAttachments(body, loaded)
  assert.equal(attachments.length, 1)
  assert.equal(attachments[0]?.cid, `email-image-${image.id}`)
  assert.equal(Buffer.from(attachments[0]!.data, 'base64').equals(Buffer.from(png, 'base64')), true)
  assert.equal(emailImageAttachments('<p>纯文字</p>', loaded).length, 0)

  // 只收位图；空内容与非图片类型直接拒。
  const messageOf = (fn: () => unknown): string => {
    try {
      fn()
    } catch (error) {
      const data = (error as { data?: { message?: string } }).data
      return String(data?.message || (error as Error).message)
    }
    return ''
  }
  assert.match(messageOf(() => createEmailImage(client, event.id, { mime: 'image/svg+xml', data: png })), /JPG \/ PNG/)
  assert.match(messageOf(() => createEmailImage(client, event.id, { mime: 'image/png', data: '' })), /为空/)

  // 删除后列表与正文取图同时失效。
  assert.equal(deleteEmailImage(client, event.id, image.id), true)
  assert.equal(deleteEmailImage(client, event.id, image.id), false)
  assert.equal(listEmailImages(client, event.id).length, 0)
  assert.equal(loadEmailImagesForBody(client, event.id, body).length, 0)
  closeDatabase(':memory:')
})

test('数据库：没签到的人不进评委名单，签到才进，取消签到后移出并清空当前选手', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '张三', song: '晴天' })
  createSinger(client, event.id, { name: '李四', song: '后来' })

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  const judges = await createJudgeAccounts(client, reload(), 2)
  const actor = { ...judges[0]!, eventId: event.id, roundId: reload().id }

  const entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const [first, second] = [entries[0]!, entries[1]!]

  // 两个人都还没到场：评委端一个都看不到。
  assert.equal(getJudgePayload(client, actor).singers.length, 0)
  assert.throws(
    () => submitJudgeScore(client, actor, first.singer.id, { scores: scoresForAll(10) }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_NOT_CHECKED_IN'
  )

  // 签到一个，名单里出现一个。
  setEntryCheckIn(client, reload(), first.id, true)
  assert.deepEqual(getJudgePayload(client, actor).singers.map(item => item.name), ['张三'])

  // 顺序评分停在他身上，取消签到后名单清空、当前指针也清掉。
  moveCurrentEntry(client, reload(), 'start')
  assert.equal(getCurrentSinger(client, reload())?.singer.id, first.singer.id)
  setEntryCheckIn(client, reload(), first.id, false)
  assert.equal(getCurrentSinger(client, reload()), null)
  assert.equal(getJudgePayload(client, actor).singers.length, 0)

  // 两个人签到后恢复正常，签到时间落在条目上。
  setEntryCheckIn(client, reload(), first.id, true)
  setEntryCheckIn(client, reload(), second.id, true)
  const payload = getJudgePayload(client, actor)
  assert.deepEqual(payload.singers.map(item => item.name), ['张三', '李四'])
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
    .every(entry => typeof entry.checkedInAt === 'number'), true)

  closeDatabase(':memory:')
})

test('数据库：顺序评分按「本场到岗人数」收票，账号多于当天人数也能切人', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '张三', song: '晴天' })
  createSinger(client, event.id, { name: '李四', song: '后来' })
  checkInEntries(client, musicId)

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  // 9 个账号、当天只有 6 人到岗：初赛两天共用 prelim 轮的真实情形。
  const judges = await createJudgeAccounts(client, reload(), 9)
  const actors = judges.map(judge => ({ ...judge, eventId: event.id, roundId: reload().id }))
  updateRound(client, reload(), { judgeCount: 6 })

  const entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const started = moveCurrentEntry(client, reload(), 'start')
  assert.equal(started?.judgeTotal, 6)
  assert.equal(started?.allSubmitted, false)
  // 进度表仍然列出 9 个账号，只是收票门槛是 6。
  assert.equal(started?.judges.length, 9)
  // 还差几位就列几位，不把另外 3 个不值班的也算成缺人。
  assert.equal(started?.pending.length, 6)

  for (let index = 0; index < 6; index += 1) {
    submitJudgeScore(client, actors[index]!, entries[0]!.singer.id, { scores: scoresForAll(8 + index * 0.1) })
  }
  // 第 6 票提交后自动切人，第 7–9 位不需要提交。
  assert.equal(getCurrentSinger(client, reload())?.singer.id, entries[1]!.singer.id)

  // 门槛改成 9（全员到岗）时，再回到自由/严格模式仍按新值生效。
  updateRound(client, reload(), { judgeCount: 9 })
  moveCurrentEntry(client, reload(), 'start')
  assert.equal(getCurrentSinger(client, reload())?.judgeTotal, 9)
  closeDatabase(':memory:')
})

test('数据库：初赛分天——两天各有自己的顺序与到岗评委，排名仍整轮结束才出', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  for (const [name, song] of [['张三', '晴天'], ['李四', '后来'], ['王五', '如愿'], ['赵六', '起风了']] as const) {
    createSinger(client, event.id, { name, song })
    checkInEntries(client, musicId)
  }

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  const judges = await createJudgeAccounts(client, reload(), 9)

  // 3 位两天都在（day = null），3 位只第一天，3 位只第二天。
  for (const [index, judge] of judges.entries()) {
    const day = index < 3 ? null : index < 6 ? 1 : 2
    await updateJudge(client, reload().id, judge.id, { day })
  }

  const view = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  const entries = view.entries
  setEntryDay(client, reload(), entries[0]!.id, 1)
  setEntryDay(client, reload(), entries[1]!.id, 1)
  setEntryDay(client, reload(), entries[2]!.id, 2)
  setEntryDay(client, reload(), entries[3]!.id, 2)

  // 第一天：名单只有 2 位，收票 6 位（3 位两天都在 + 3 位第一天的）。
  setRoundDay(client, reload(), 1)
  const day1 = moveCurrentEntry(client, reload(), 'start')
  assert.equal(day1?.day, 1)
  assert.equal(day1?.total, 2)
  assert.equal(day1?.index, 1)
  assert.equal(day1?.judgeTotal, 6)
  assert.equal(day1?.judges.length, 6)
  assert.equal(day1?.singer.id, entries[0]!.singer.id)

  // 不是当天的人不给评；第一天的 6 票齐了自动切到第一天第二位。
  const actors = judges.map(judge => ({ ...judge, eventId: event.id, roundId: reload().id }))
  // 第二天的人（index 6-8）替第一天顶票必须被拒。
  assert.throws(
    () => submitJudgeScore(client, actors[6]!, entries[0]!.singer.id, { scores: scoresForAll(9) }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_JUDGE_OFF_DAY'
  )
  // 5 位当天评委投完还不切人（第二天那票不计入）。
  for (let index = 0; index < 5; index += 1) {
    submitJudgeScore(client, actors[index]!, entries[0]!.singer.id, { scores: scoresForAll(9) })
  }
  assert.equal(getCurrentSinger(client, reload())?.singer.id, entries[0]!.singer.id)
  assert.equal(getCurrentSinger(client, reload())?.submitted.length, 5)
  // 第 6 位当天评委投完才自动切到第一位之后。
  submitJudgeScore(client, actors[5]!, entries[0]!.singer.id, { scores: scoresForAll(9) })
  assert.equal(getCurrentSinger(client, reload())?.singer.id, entries[1]!.singer.id)
  assert.equal(getCurrentSinger(client, reload())?.index, 2)

  // 切到第二天：指针清空，从第二天第一位重新开始，收票还是 6 位。
  setRoundDay(client, reload(), 2)
  assert.equal(getCurrentSinger(client, reload()), null)
  const day2 = moveCurrentEntry(client, reload(), 'start')
  assert.equal(day2?.day, 2)
  assert.equal(day2?.total, 2)
  assert.equal(day2?.index, 1)
  assert.equal(day2?.judgeTotal, 6)
  assert.equal(day2?.singer.id, entries[2]!.singer.id)
  // 第一天那位的分数在第二天不算数，进度表 6 行全未提交。
  assert.equal(day2?.submitted.length, 0)
  assert.ok(day2?.judges.every(item => item.submitted === false))

  // 整轮还开着：名次一律不给，只有平均分。
  const openView = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  // 进行中就实时给名次，但还没结束谁都不算晋级。
  assert.equal(openView.entries.filter(item => item.rank !== null).length, 1)
  assert.equal(openView.entries.find(item => item.rank !== null)?.rank, 1)
  assert.ok(openView.entries.every(item => item.qualified === false))

  // 结束后才出排名与晋级标记。
  updateRound(client, reload(), { status: 'closed', advanceCount: 2 })
  const closedView = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  const ranked = closedView.entries.filter(item => item.rank !== null)
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0]!.singer.id, entries[0]!.singer.id)
  assert.equal(ranked[0]!.qualified, true)

  closeDatabase(':memory:')
})

test('数据库：届次/赛程/表单字段可配置，预报名带自选天，现场登记按当天归天', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  // 默认值：赛程 4 行（初赛两天 + 复赛 + 决赛），表单 8 项，全部必填。
  const initial = getRegistrationState(client, musicId)
  assert.equal(initial.edition, '')
  assert.equal(initial.schedule.length, 4)
  assert.equal(initial.schedule.filter(item => item.key === 'prelim').length, 2)
  assert.deepEqual(
    initial.formFields.map(field => field.key),
    ['name', 'className', 'studentNo', 'phone', 'email', 'qq', 'song', 'preferredDay']
  )
  assert.equal(initial.formFields.every(field => field.required), true)

  // 改成自定义届次、两行赛程、三个字段（其余字段不再出现在表单里）。
  updateCompetitionEvent(client, event, {
    title: '新声歌手大赛',
    registrationOpen: true,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS,
    edition: '2026 第六届',
    schedule: [
      { key: 'prelim', dateLabel: '11 月 14 日（周六）', timeLabel: '19:00 开始', venue: '旧区宏船楼 303', note: '' },
      { key: 'final', dateLabel: '12 月 5 日（周六）', timeLabel: '19:00 - 21:30', venue: '旧区普照大礼堂', note: '决赛' }
    ],
    formFields: [
      { key: 'name', label: '姓名', required: true, enabled: true },
      { key: 'song', label: '参赛曲目', required: true, enabled: true },
      { key: 'preferredDay', label: '打算哪天来', required: false, enabled: true }
    ]
  })

  const saved = getRegistrationState(client, musicId)
  assert.equal(saved.edition, '2026 第六届')
  assert.equal(saved.schedule.length, 2)
  assert.equal(saved.schedule[1]?.venue, '旧区普照大礼堂')
  assert.deepEqual(saved.formFields.map(field => field.label), ['姓名', '参赛曲目', '打算哪天来'])
  assert.equal(saved.formFields.find(field => field.key === 'song')?.required, true)

  // 预报名：preferredDay 只收 1 / 2，其他值当没填。
  const fullPre = {
    className: '26音乐学1班',
    phone: '13800000009',
    email: 'pre@example.com'
  }
  preRegisterFromForm(client, musicId, {
    ...fullPre,
    name: '测试甲',
    studentNo: '20260011',
    preferredDay: 2,
    qq: '30000010',
    song: '晴天'
  })
  preRegisterFromForm(client, musicId, {
    ...fullPre,
    name: '测试乙',
    studentNo: '20260012',
    preferredDay: 9,
    qq: '30000011',
    song: '后来'
  })
  // 必填项缺失时服务端直接拦下。
  assert.throws(
    () => preRegisterFromForm(client, musicId, { name: '测试丙', preferredDay: 1 }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'song'
  )
  const pres = listPreRegistrations(client, event.id)
  assert.equal(pres.find(item => item.name === '测试甲')?.preferredDay, 2)
  assert.equal(pres.find(item => item.name === '测试乙')?.preferredDay, null)

  // 现场登记直接进当天：rounds.active_day 是第几天就归到哪天。
  const reload = () => getRoundByKey(client, event.id, 'prelim')
  setRoundDay(client, reload(), 2)
  registerSingerFromForm(client, musicId, {
    name: '现场甲',
    qq: '30000013',
    song: '起风了',
    studentNo: '2026001',
    phone: '13800000001',
    email: 'live1@example.com'
  })
  const day2Entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  assert.equal(day2Entries.find(entry => entry.singer.name === '现场甲')?.contestDay, 2)

  // 换到跟今天无关的日子，才能稳定验证「非初赛日现场不收人」。
  updateCompetitionEvent(client, event, {
    title: '新声歌手大赛',
    registrationOpen: true,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS,
    schedule: [
      { key: 'prelim', dateLabel: '12 月 20 日（周六）', timeLabel: '19:00 开始', venue: '旧区宏船楼 303', note: '' },
      { key: 'prelim', dateLabel: '12 月 21 日（周日）', timeLabel: '19:00 开始', venue: '旧区宏船楼 303', note: '' }
    ]
  })

  // 不分天且今天不在初赛那两天：现场不收人，避免把人排错日期。
  setRoundDay(client, reload(), null)
  assert.throws(
    () => registerSingerFromForm(client, musicId, {
      name: '现场乙',
      qq: '30000014',
      song: '如愿',
      studentNo: '2026002',
      phone: '13800000002',
      email: 'live2@example.com'
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'day'
  )

  closeDatabase(':memory:')
})

test('数据库：评委可以自定义账号密码，重名报 409，改账号密码后旧密码失效', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)
  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')

  const custom = await createJudgeAccount(client, round, {
    username: 'judge_alpha',
    password: '123456',
    displayName: '一号评委'
  })
  assert.equal(custom.username, 'judge_alpha')
  assert.equal(custom.password, '123456')
  assert.equal(custom.displayName, '一号评委')

  const stored = client.db.select().from(competitionJudges).all().find(row => row.id === custom.id)!
  assert.equal(await verifyPassword('123456', stored.passwordHash), true)

  // 账号重名（不区分大小写）要被挡住。
  await assert.rejects(
    () => createJudgeAccount(client, round, { username: 'JUDGE_ALPHA', password: 'abcdef' }),
    (error: unknown) => {
      const tagged = error as { data?: { code?: string } }
      return tagged.data?.code === 'JUDGE_USERNAME_TAKEN'
    }
  )

  // 密码不足 6 位要被挡住。
  await assert.rejects(
    () => createJudgeAccount(client, round, { username: 'judge_beta', password: '12345' }),
    (error: unknown) => {
      const tagged = error as { data?: { code?: string } }
      return tagged.data?.code === 'VALIDATION_ERROR'
    }
  )

  // 留空自动生成，账号不重复。
  const auto = await createJudgeAccount(client, round)
  assert.ok(auto.username.length >= 3)
  assert.ok(auto.password.length >= 6)

  // 改账号 + 改密码，旧密码失效。
  const updated = await updateJudge(client, round.id, custom.id, {
    username: 'judge_gamma',
    password: 'newpass1'
  })
  assert.equal(updated.username, 'judge_gamma')
  const after = client.db.select().from(competitionJudges).all().find(row => row.id === custom.id)!
  assert.equal(await verifyPassword('123456', after.passwordHash), false)
  assert.equal(await verifyPassword('newpass1', after.passwordHash), true)

  closeDatabase(':memory:')
})

test('数据库：拖动排序把选手挪到目标前后，分天时不影响另一天的相对顺序', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  for (const [name, song] of [['甲', '晴天'], ['乙', '后来'], ['丙', '如愿'], ['丁', '起风了']] as const) {
    createSinger(client, event.id, { name, song })
    checkInEntries(client, musicId)
  }

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  const entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const byName = (name: string) => entries.find(entry => entry.singer.name === name)!

  // 甲 拖到 丙 后面：乙/丙/甲/丁
  moveRoundEntry(client, reload(), byName('甲').id, byName('丙').id, 'after')
  assert.deepEqual(
    roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries.map(entry => entry.singer.name),
    ['乙', '丙', '甲', '丁']
  )

  // 丁 拖到 乙 前面：丁/乙/丙/甲
  moveRoundEntry(client, reload(), byName('丁').id, byName('乙').id, 'before')
  assert.deepEqual(
    roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries.map(entry => entry.singer.name),
    ['丁', '乙', '丙', '甲']
  )

  // 分成两天后，只重排第一天，第二天的相对顺序不变。
  setEntryDay(client, reload(), byName('丁').id, 1)
  setEntryDay(client, reload(), byName('乙').id, 1)
  setEntryDay(client, reload(), byName('丙').id, 2)
  setEntryDay(client, reload(), byName('甲').id, 2)
  setRoundDay(client, reload(), 1)
  moveRoundEntry(client, reload(), byName('乙').id, byName('丁').id, 'before')
  const afterMove = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  assert.deepEqual(
    afterMove.filter(entry => entry.contestDay === 1).map(entry => entry.singer.name),
    ['乙', '丁']
  )
  // 第二天的相对顺序不受影响。
  assert.deepEqual(
    afterMove.filter(entry => entry.contestDay === 2).map(entry => entry.singer.name),
    ['丙', '甲']
  )

  closeDatabase(':memory:')
})

test('数据库：评委端进度只算当天到场的人，新扫码登记后总人数实时增加', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  for (const [name, song] of [['张三', '晴天'], ['李四', '后来'], ['王五', '如愿']] as const) {
    createSinger(client, event.id, { name, song })
  }
  checkInEntries(client, musicId, 'prelim')

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  const judges = await createJudgeAccounts(client, reload(), 2)
  const actor = { ...judges[0]!, eventId: event.id, roundId: reload().id }

  const entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  setEntryDay(client, reload(), entries[0]!.id, 1)
  setEntryDay(client, reload(), entries[1]!.id, 1)
  setEntryDay(client, reload(), entries[2]!.id, 2)
  setRoundDay(client, reload(), 1)

  // 第一天的评委只看到第一天的人，进度分母也是当天人数。
  const first = getJudgePayload(client, actor)
  assert.equal(first.singers.length, 2)
  assert.deepEqual(first.progress, { scored: 0, total: 2 })

  // 现场扫码登记的新人立刻进当天名单，总人数跟着涨。
  registerSingerFromForm(client, musicId, {
    name: '新来的',
    className: '26音乐学1班',
    studentNo: '20260100',
    phone: '13800009999',
    email: 'new@example.com',
    qq: '30000015',
    song: '夜曲'
  })
  checkInEntries(client, musicId)
  const afterScan = getJudgePayload(client, actor)
  assert.equal(afterScan.singers.length, 3)
  assert.deepEqual(afterScan.progress, { scored: 0, total: 3 })
  assert.equal(afterScan.singers.at(-1)?.name, '新来的')

  // 自己评过的人只算当天，评第二天的不会把进度顶上去。
  submitJudgeScore(client, actor, entries[0]!.singer.id, { scores: scoresForAll(10) })
  assert.deepEqual(getJudgePayload(client, actor).progress, { scored: 1, total: 3 })

  closeDatabase(':memory:')
})

test('数据库：免登录叫号台只给叫号信息，按出场顺序，不露电话邮箱评分', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  createSinger(client, event.id, { name: '阿甲', song: '晴天', className: '26音乐学1班' })
  createSinger(client, event.id, { name: '阿乙', song: '后来', className: '26英语1班' })
  setRoundDay(client, round, 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  for (const entry of roster) setEntryCheckIn(client, getRoundByKey(client, event.id, 'prelim'), entry.id, true)

  const board = getCallBoard(client, musicId)
  assert.equal(board.round.activeDay, 1)
  assert.equal(board.total, 2)
  assert.deepEqual(board.rows.map(row => [row.position, row.name, row.song]), [
    [1, '阿甲', '晴天'],
    [2, '阿乙', '后来']
  ])
  assert.equal('phone' in board.rows[0]!, false)
  assert.equal('email' in board.rows[0]!, false)
  assert.equal('average' in board.rows[0]!, false)
  assert.equal(board.current, null)
  assert.equal(board.next?.name, '阿甲')

  const judge = await createJudgeAccounts(client, round, 1)
  updateRound(client, round, { status: 'open', judgeCount: 1 })
  moveCurrentEntry(client, getRoundByKey(client, event.id, 'prelim'), 'start')
  submitJudgeScore(client, { ...judge[0]!, eventId: event.id, roundId: round.id }, roster[0]!.singer.id, { scores: scoresForAll(8) })

  const live = getCallBoard(client, musicId)
  assert.equal(live.current?.name, '阿乙')
  assert.equal(live.rows[0]!.state, 'finished')
  assert.equal(live.next, null)

  closeDatabase(':memory:')
})

test('数据库：第一张评分自动开始叫号，当天评委评完自动下一位', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  createSinger(client, event.id, { name: '乙二', song: '后来' })
  setRoundDay(client, round, 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  for (const entry of roster) setEntryCheckIn(client, getRoundByKey(client, event.id, 'prelim'), entry.id, true)

  const judges = await createJudgeAccounts(client, round, 2)
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'open', judgeCount: 2 })
  assert.equal(getCurrentSinger(client, getRoundByKey(client, event.id, 'prelim')), null)

  // 没人点「开始」，第一张评分就把这位设成正在唱。
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, roster[0]!.singer.id, { scores: scoresForAll(8) })
  const started = getCurrentSinger(client, getRoundByKey(client, event.id, 'prelim'))
  assert.equal(started?.singer.id, roster[0]!.singer.id)
  assert.equal(started?.judgeTotal, 2)
  assert.equal(started?.allSubmitted, false)

  // 第二张也是这一位 → 凑齐 2 票，自动切到第二位。
  submitJudgeScore(client, { ...judges[1]!, eventId: event.id, roundId: round.id }, roster[0]!.singer.id, { scores: scoresForAll(9) })
  assert.equal(getCurrentSinger(client, getRoundByKey(client, event.id, 'prelim'))?.singer.id, roster[1]!.singer.id)

  // 叫号台跟着显示「正在唱」，并且第一位是已唱完。
  const board = getCallBoard(client, musicId)
  assert.equal(board.current?.name, '乙二')
  assert.equal(board.rows[0]!.state, 'finished')
  assert.equal(board.next, null)

  closeDatabase(':memory:')
})

test('数据库：去极值可以按轮次单独开关，不受赛事级设置影响', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  checkInEntries(client, musicId)
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'open', judgeCount: 3 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 3)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const singerId = roster[0]!.singer.id
  for (const [index, score] of [4, 6, 10].entries()) {
    submitJudgeScore(client, { ...judges[index]!, eventId: event.id, roundId: roster[0]!.roundId ?? judges[index]!.roundId ?? getRoundByKey(client, event.id, 'prelim').id }, singerId, { scores: scoresForAll(score) })
  }
  const plain = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!
  assert.equal(plain.average, 33.33) // (20+30+50)/3

  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { trimExtremes: true })
  const trimmed = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!
  assert.equal(trimmed.average, 30) // 去掉 20 与 50 只剩 30
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'prelim').trimExtremes, true)

  closeDatabase(':memory:')
})

test('数据库：CSV 导出遵循轮次级去极值开关（含决赛与决赛第二轮），不误读赛事级配置', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)
  try {
    const musicId = randomUUID()
    client.db.insert(contents).values({
      id: musicId,
      kind: 'club',
      slug: 'music-association',
      title: '音乐协会',
      summary: 'test',
      status: 'published'
    }).run()

    let event = ensureCompetitionEventPinned(client, musicId)
    const singer = createSinger(client, event.id, { name: '甲一', song: '晴天' })
    checkInEntries(client, musicId, 'prelim')

    // 快速推进到决赛第一轮、决赛第二轮。
    const prelim = getRoundByKey(client, event.id, 'prelim')
    updateRound(client, prelim, { status: 'open', judgeCount: 1, advanceCount: 1 })
    const [prelimJudge] = await createJudgeAccounts(client, prelim, 1)
    submitJudgeScore(client, { ...prelimJudge!, eventId: event.id, roundId: prelim.id }, singer.id, { scores: scoresForAll(8) })
    updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
    confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
    checkInEntries(client, musicId, 'semi')

    const semi = getRoundByKey(client, event.id, 'semi')
    updateRound(client, semi, { status: 'open', judgeCount: 1, advanceCount: 1 })
    const [semiJudge] = await createJudgeAccounts(client, semi, 1)
    submitJudgeScore(client, { ...semiJudge!, eventId: event.id, roundId: semi.id }, singer.id, { scores: scoresForAll(8) })
    updateRound(client, getRoundByKey(client, event.id, 'semi'), { status: 'closed', advanceCount: 1 })
    confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'semi'))
    checkInEntries(client, musicId, 'final')

    // 方向 A：赛事级关闭去极值，仅决赛第一轮单独开启去极值。
    event = updateCompetitionEvent(client, event, {
      title: event.title,
      edition: event.edition,
      registrationOpen: true,
      dimensions: DEFAULT_COMPETITION_DIMENSIONS,
      trimExtremes: false
    })
    const finalRound = getRoundByKey(client, event.id, 'final')
    updateRound(client, finalRound, { status: 'open', judgeCount: 3, advanceCount: 1, trimExtremes: true })
    const finalJudges = await createJudgeAccounts(client, finalRound, 3)
    for (const [index, score] of [4, 6, 10].entries()) {
      submitJudgeScore(client, { ...finalJudges[index]!, eventId: event.id, roundId: finalRound.id }, singer.id, { scores: scoresForAll(score) })
    }
    updateRound(client, getRoundByKey(client, event.id, 'final'), { status: 'closed', advanceCount: 1 })

    const finalView = roundView(getAdminCompetitionPayload(client, musicId), 'final')
    assert.equal(finalView.trimExtremes, true)
    assert.equal(finalView.entries[0]!.average, 30)

    const readAverageFromCsv = (csv: string) => {
      const [header, ...lines] = csv.split('\r\n')
      const cols = header!.split(',')
      const avgIdx = cols.indexOf('平均分')
      return lines[0]!.split(',')[avgIdx]
    }
    assert.equal(readAverageFromCsv(buildCompetitionExport(client, getRoundByKey(client, event.id, 'final'), 'summary').csv), '30.00')
    assert.equal(readAverageFromCsv(buildCompetitionExport(client, getRoundByKey(client, event.id, 'final'), 'advancing').csv), '30.00')

    // 推进到决赛第二轮，测试方向 B：赛事级开启去极值，仅决赛第二轮单独关闭去极值。
    confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'final'))
    const final2Round = getRoundByKey(client, event.id, 'final2')
    for (const entry of roundView(getAdminCompetitionPayload(client, musicId), 'final2').entries) {
      setEntryCheckIn(client, final2Round, entry.id, true)
    }
    event = updateCompetitionEvent(client, event, {
      title: event.title,
      edition: event.edition,
      registrationOpen: true,
      dimensions: DEFAULT_COMPETITION_DIMENSIONS,
      trimExtremes: true
    })
    updateRound(client, getRoundByKey(client, event.id, 'final2'), { status: 'open', judgeCount: 3, trimExtremes: false })
    const final2Judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'final2'), 3)
    for (const [index, score] of [4, 6, 10].entries()) {
      submitJudgeScore(client, { ...final2Judges[index]!, eventId: event.id, roundId: final2Round.id }, singer.id, { scores: scoresForAll(score) })
    }

    const final2View = roundView(getAdminCompetitionPayload(client, musicId), 'final2')
    assert.equal(final2View.trimExtremes, false)
    assert.equal(final2View.entries[0]!.average, 33.33)
    assert.equal(readAverageFromCsv(buildCompetitionExport(client, getRoundByKey(client, event.id, 'final2'), 'summary').csv), '33.33')
  } finally {
    closeDatabase(':memory:')
  }
})

test('数据库：维度满分要么全填要么都不填，全填后本轮满分按各维相加', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')

  // 只填一半：直接拒绝，避免「总分上限」和「单维折算」两套口径打架
  assert.throws(
    () => updateRound(client, round, {
      dimensions: [
        { key: 'a', label: 'A', weight: 20, max: 20 },
        { key: 'b', label: 'B', weight: 20 }
      ]
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'dimensions'
  )

  // 全填：满分 = 20 + 10，单维按各自满分折算
  updateRound(client, round, {
    dimensions: [
      { key: 'a', label: 'A', weight: 20, max: 20 },
      { key: 'b', label: 'B', weight: 10, max: 10 }
    ]
  })
  const saved = getRoundByKey(client, event.id, 'prelim')
  const savedDimensions = getRoundDimensions(saved)
  const savedMax = getRoundDimensionMax(saved)
  assert.equal(savedDimensions.length, 2)
  assert.equal(competitionMaxTotal(savedDimensions, savedMax), 30)
  assert.equal(calculateCompetitionTotal(savedDimensions, { a: 20, b: 10 }, savedMax), 30)

  closeDatabase(':memory:')
})

test('数据库：清空评分在已确认晋级或下一轮已有名单时拒绝，否则连晋级标记一起清', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  createSinger(client, event.id, { name: '乙二', song: '后来' })
  checkInEntries(client, musicId, 'prelim')
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const prelim = getRoundByKey(client, event.id, 'prelim')
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const singerId = roster[0]!.singer.id
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singerId, { scores: scoresForAll(8) })

  // 正常清：评分归零、晋级标记归零
  const cleared = clearRoundScores(client, getRoundByKey(client, event.id, 'prelim'))
  assert.equal(cleared.cleared, 1)
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'prelim').scores.length, 0)

  // 造一条评分再走确认晋级，之后清分必须被拒
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singerId, { scores: scoresForAll(8) })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  assert.throws(
    () => clearRoundScores(client, getRoundByKey(client, event.id, 'prelim')),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'ROSTER_CONFIRMED'
  )

  // 重新打开并清掉下一轮名单后，才允许清分
  reopenAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const semi = getRoundByKey(client, event.id, 'semi')
  clearRoundRoster(client, semi)
  const clearedAgain = clearRoundScores(client, getRoundByKey(client, event.id, 'prelim'))
  assert.equal(clearedAgain.cleared, 1)

  closeDatabase(':memory:')
})

test('数据库：勾好的晋级名单不会被后来的名次变化顶掉', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  for (const [name, song] of [['甲一', '晴天'], ['乙二', '后来'], ['丙三', '如愿']] as const) {
    createSinger(client, event.id, { name, song })
  }
  checkInEntries(client, musicId, 'prelim')
  const round = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, round, { status: 'open', judgeCount: 1, advanceCount: 2 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const base: Record<string, number> = { 甲一: 10, 乙二: 6, 丙三: 2 }
  for (const entry of roster) {
    submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, entry.singer.id, {
      scores: scoresForAll(base[entry.singer.name] ?? 0)
    })
  }

  const first = listAdvanceRows(client, getRoundByKey(client, event.id, 'prelim'))
  const byName = new Map(first.map(row => [row.singer.name, row]))
  assert.deepEqual(first.map(row => row.singer.name), ['甲一', '乙二', '丙三'])
  assert.equal(byName.get('甲一')!.advanced, true)
  assert.equal(byName.get('丙三')!.advanced, false)

  // 用户微调：甲一不晋级、丙三晋级
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), byName.get('甲一')!.entryId, false)
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), byName.get('丙三')!.entryId, true)

  // 之后乙二被改到 0 分，名次顺序变了，但勾选必须还是原来那批
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, byName.get('乙二')!.singer.id, {
    scores: scoresForAll(0)
  })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed' })

  const after = listAdvanceRows(client, getRoundByKey(client, event.id, 'prelim'))
  assert.deepEqual(after.filter(row => row.advanced).map(row => row.singer.name).sort(), ['丙三', '乙二'])

  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const semi = roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries.map(entry => entry.singer.name).sort()
  assert.deepEqual(semi, ['丙三', '乙二'])

  closeDatabase(':memory:')
})

test('数据库：可以选去掉最高分和最低分再算平均', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  checkInEntries(client, musicId)
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'open', judgeCount: 3 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 3)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const singerId = roster[0]!.singer.id
  for (const [index, score] of [2, 6, 10].entries()) {
    submitJudgeScore(client, { ...judges[index]!, eventId: event.id, roundId: round.id }, singerId, { scores: scoresForAll(score) })
  }

  const plain = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!
  assert.equal(plain.average, 30) // (10+30+50)/3

  updateCompetitionEvent(client, event, {
    title: '新声歌手大赛',
    registrationOpen: true,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS,
    trimExtremes: true
  })
  const trimmed = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!
  assert.equal(trimmed.average, 30) // 去掉 10 与 50，只剩中间 30

  closeDatabase(':memory:')
})

test('数据库：同一个人三场不能唱同一首歌，书名号与括号不影响判定', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  checkInEntries(client, musicId)
  const prelim = getRoundByKey(client, event.id, 'prelim')
  const prelimEntry = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!
  setEntrySong(client, prelim, prelimEntry.id, '晴天')

  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const [judge] = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 1)
  submitJudgeScore(client, { ...judge!, eventId: event.id, roundId: prelim.id }, prelimEntry.singer.id, { scores: scoresForAll(8) })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const semi = getRoundByKey(client, event.id, 'semi')
  const semiEntry = roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries[0]!
  // 同一个歌名、加书名号、加「(伴奏)」都算重复
  for (const variant of ['晴天', '《晴天》', '晴天(伴奏)']) {
    let code = ''
    try {
      setEntrySong(client, semi, semiEntry.id, variant)
    } catch (error) {
      code = String((error as { data?: { code?: string } }).data?.code ?? '')
    }
    assert.equal(code, 'SONG_REPEATED', `${variant} 应该被判重复`)
  }
  setEntrySong(client, semi, semiEntry.id, '后来')
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries[0]!.song, '后来')
  // 初赛那场的记录不受影响
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!.song, '晴天')

  closeDatabase(':memory:')
})

test('数据库：今天排哪一天按赛程日期判断，非初赛日不收，手动切天优先', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')

  const dates = prelimDayDates(event)
  assert.equal(dates.length, 2)
  const at = (dateKey: string, time: string) => Date.parse(`${dateKey}T${time}:00+08:00`)

  assert.deepEqual(resolvePrelimDay(event, round, at(dates[0]!.dateKey, '19:30')), { day: 1, source: 'date' })
  assert.deepEqual(resolvePrelimDay(event, round, at(dates[1]!.dateKey, '20:00')), { day: 2, source: 'date' })
  assert.deepEqual(resolvePrelimDay(event, round, at('2020-01-01', '12:00')), { day: null, source: 'date' })

  // 管理员手动切到第一天后，不管系统日期是哪天，都按第一天收人。
  setRoundDay(client, round, 1)
  assert.deepEqual(resolvePrelimDay(event, getRoundByKey(client, event.id, 'prelim'), at('2020-01-01', '12:00')), {
    day: 1,
    source: 'active'
  })

  closeDatabase(':memory:')
})

test('数据库：现场进度——正在唱/已结束/前方几人，选手自己能查到排队位置', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singers = [['甲', '晴天'], ['乙', '后来'], ['丙', '如愿']] as const
  for (const [name, song] of singers) createSinger(client, event.id, { name, song })
  checkInEntries(client, musicId)

  const reload = () => getRoundByKey(client, event.id, 'prelim')
  updateRound(client, reload(), { status: 'open' })
  const entries = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const byName = (name: string) => entries.find(entry => entry.singer.name === name)!

  // 还没开始顺序评分：只区分已打分/未打分。
  assert.equal(byName('甲').queueState, 'idle')

  // 从第一位开始：甲演唱中，乙前方 1 人，丙前方 2 人。
  moveCurrentEntry(client, reload(), 'start')
  let view = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const nameOf = (id: string) => view.find(entry => entry.id === id)!.singer.name
  const seat = (name: string) => view.find(entry => entry.singer.name === name)!
  assert.equal(seat('甲').queueState, 'singing')
  assert.equal(seat('乙').queueState, 'waiting')
  // ahead 只数「还没轮到我之前还要上场的」，正在唱的那位不算。
  assert.equal(seat('乙').ahead, 0)
  assert.equal(seat('丙').ahead, 1)
  assert.equal(seat('乙').queuePosition, 2)

  const queueFor = (name: string) => getSingerQueuePosition(client, musicId, byName(name).singer.id)
  assert.deepEqual(queueFor('甲'), { state: 'singing', ahead: 0, position: 1, total: 3 })
  assert.deepEqual(queueFor('乙'), { state: 'waiting', ahead: 0, position: 2, total: 3 })

  // 跳到第二位：甲已结束，乙演唱中，丙前面 0 人（下一位）。本轮没有评委，用 skip 强制推进。
  moveCurrentEntry(client, reload(), 'skip')
  view = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  assert.equal(seat('甲').queueState, 'finished')
  assert.equal(seat('乙').queueState, 'singing')
  assert.equal(seat('丙').ahead, 0)
  assert.equal(nameOf(byName('乙').id), '乙')
  assert.equal(queueFor('甲').state, 'finished')
  assert.equal(queueFor('丙').ahead, 0)
  assert.equal(queueFor('丙').state, 'waiting')

  closeDatabase(':memory:')
})

test('数据库：切到第二天后叫号/评委/旧缓存归零，新人出场序从 1 开始', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const reload = () => getRoundByKey(client, event.id, 'prelim')
  setRoundDay(client, reload(), 1)

  const day1First = registerSingerFromForm(client, musicId, {
    name: '第一天甲',
    className: '25电子1班',
    studentNo: '20261001',
    phone: '13800001001',
    email: 'day1a@example.com',
    qq: '30000016',
    song: '晴天'
  })
  const day1Second = registerSingerFromForm(client, musicId, {
    name: '第一天乙',
    className: '25电子1班',
    studentNo: '20261002',
    phone: '13800001002',
    email: 'day1b@example.com',
    qq: '30000017',
    song: '后来'
  })
  assert.equal(day1First.sortOrder, 1)
  assert.equal(day1Second.sortOrder, 2)
  updateRound(client, reload(), { status: 'open' })

  const judges = await createJudgeAccounts(client, reload(), 1)
  const actor = { ...judges[0]!, eventId: event.id, roundId: reload().id }

  // 切到第二天：第二天没人时，叫号端、评委端进度及旧设备排队人数都必须是 0。
  setRoundDay(client, reload(), 2)

  const boardBefore = getCallBoard(client, musicId)
  assert.equal(boardBefore.round.activeDay, 2)
  assert.equal(boardBefore.total, 0)
  assert.deepEqual(boardBefore.rows, [])

  const judgeBefore = getJudgePayload(client, actor)
  assert.deepEqual(judgeBefore.progress, { scored: 0, total: 0 })
  assert.equal(judgeBefore.singers.length, 0)

  const staleQueue = getSingerQueuePosition(client, musicId, day1First.id)
  assert.deepEqual(staleQueue, { state: 'unknown', ahead: null, position: null, total: 0 })

  // 第二天第一位新人现场登记：返回的出场序和评委端看到的出场序都从 1 起算，不是第 3 位。
  const day2First = registerSingerFromForm(client, musicId, {
    name: '第二天甲',
    className: '25电子2班',
    studentNo: '20262001',
    phone: '13800002001',
    email: 'day2a@example.com',
    qq: '30000018',
    song: '如愿'
  })
  assert.equal(day2First.sortOrder, 1)

  const boardAfter = getCallBoard(client, musicId)
  assert.equal(boardAfter.total, 1)
  assert.equal(boardAfter.rows[0]?.position, 1)
  assert.equal(boardAfter.rows[0]?.name, '第二天甲')

  const judgeAfter = getJudgePayload(client, actor)
  assert.deepEqual(judgeAfter.progress, { scored: 0, total: 1 })
  assert.equal(judgeAfter.singers[0]?.sortOrder, 1)

  const day2Queue = getSingerQueuePosition(client, musicId, day2First.id)
  assert.deepEqual(day2Queue, { state: 'idle', ahead: 0, position: 1, total: 1 })

  closeDatabase(':memory:')
})

test('数据库：晋级名单确认后才发邮件，确认后下一轮名单自动生成', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '甲一', song: '晴天', studentNo: '20260001', qq: '12345678', email: 'a@example.com' })
  createSinger(client, event.id, { name: '乙二', song: '后来', studentNo: '20260002', qq: '22345678', email: 'b@example.com' })
  checkInEntries(client, musicId)
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'open', judgeCount: 1, advanceCount: 1 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: getRoundByKey(client, event.id, 'prelim').id }, roster[0]!.singer.id, { scores: scoresForAll(9) })
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: getRoundByKey(client, event.id, 'prelim').id }, roster[1]!.singer.id, { scores: scoresForAll(5) })

  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed' })
  const prelim = getRoundByKey(client, event.id, 'prelim')
  const payload = getAdminCompetitionPayload(client, musicId)
  assert.equal(payload.advance.prelim?.length, 2)
  assert.equal(payload.advance.prelim?.filter(row => row.advanced).length, 1)

  // 没确认之前邮件发不出去
  assert.throws(
    () => buildEmailSendPlan(client, event.id, prelim, 'all'),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'ROSTER_NOT_CONFIRMED'
  )

  const first = payload.advance.prelim![0]!
  setEntryAdvanced(client, prelim, first.entryId, true)
  const confirmed = confirmAdvanceRoster(client, prelim)
  assert.equal(confirmed.advanced, 1)
  const after = getRoundByKey(client, event.id, 'prelim')
  assert.equal(after.rosterConfirmedAt !== null, true)
  const semiView = roundView(getAdminCompetitionPayload(client, musicId), 'semi')
  assert.equal(semiView.entries.length, 1)
  assert.equal(semiView.entries[0]!.singer.name, first.singer.name)

  closeDatabase(':memory:')
})

test('数据库：三要素查询只在发信后开放，回执点一次就记下', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '甲一', song: '晴天', studentNo: '20260001', qq: '12345678', email: 'a@example.com' })
  const prelim = getRoundByKey(client, event.id, 'prelim')

  assert.throws(
    () => lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: '12345678' }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_LOOKUP_CLOSED'
  )
  assert.throws(
    () => lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: '' }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'contact'
  )

  openResultQuery(client, prelim)
  assert.throws(
    () => lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260002', contact: '12345678' }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_LOOKUP_NOT_FOUND'
  )

  // 第三要素既可以是 QQ 号，也可以是邮箱。
  const byEmail = lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: 'A@Example.com' })
  assert.equal(byEmail.singerName, '甲一')
  assert.throws(
    () => lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: 'b@example.com' }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'COMPETITION_LOOKUP_NOT_FOUND'
  )

  const found = lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: '12345678' })
  assert.equal(found.singerName, '甲一')
  assert.match(found.body, /甲一/)
  assert.doesNotMatch(found.body, /平均分|排名/)
  assert.equal(found.receipt.confirmedAt, null)

  const receipt = confirmReceiptByToken(client, found.receiptToken)
  assert.equal(receipt.singerName, '甲一')
  assert.equal(typeof receipt.confirmedAt, 'number')
  const again = lookupCompetitionResult(client, musicId, { name: '甲一', studentNo: '20260001', contact: '12345678' })
  assert.equal(typeof again.receipt.confirmedAt, 'number')

  closeDatabase(':memory:')
})

test('数据库：后台保存选手时 qq 可空可填，不会被 strict 校验挡下', () => {
  for (const qq of [null, '', '3130617182']) {
    const parsed = competitionSingerSchema.safeParse({ name: '甲一', song: '晴天', qq })
    assert.equal(parsed.success, true)
  }
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()
  const event = ensureCompetitionEvent(client, musicId)
  const singer = createSinger(client, event.id, { name: '甲一', song: '晴天' })
  const updated = updateSinger(client, event.id, singer.id, { name: '甲一', song: '晴天', qq: '3130617182' })
  assert.equal(updated.qq, '3130617182')
  // 只传姓名时不把 QQ 清掉
  const keep = updateSinger(client, event.id, singer.id, { name: '甲一', song: '红豆' })
  assert.equal(keep.qq, '3130617182')

  closeDatabase(':memory:')
})

test('数据库：邮件里的「我已收到」渲染成绝对地址按钮', () => {
  const url = 'https://yx.huiliyill.cn/singer/result?token=abc123'
  const html = competitionEmailBodyToHtml(`请点这里确认：${url}\n音乐协会`, [], url)
  assert.match(html, new RegExp(`<a href="${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
  assert.match(html, /我已收到/)
  // 按钮用 table + bgcolor，邮件客户端剥 <a> 样式时也能显示成一个方块，并且居中
  assert.match(html, /<td align="center" bgcolor="#0f766e"/)
  assert.match(html, /align="center"[^>]*style="margin:16px auto;"/)
  // 链接只放在 href 里，正文不再外露 URL
  assert.equal(html.split(url).length - 1, 1)
  // 没有回执链接时保持纯文本，不留空按钮
  const plain = competitionEmailBodyToHtml('正文', [], '')
  assert.doesNotMatch(plain, /我已收到/)
})

test('数据库：公开排行只给名次/姓名/歌曲/出场序和照片，不带联系方式', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  for (const name of ['甲一', '乙二']) {
    createSinger(client, event.id, {
      name,
      song: '晴天',
      className: '26测试1班',
      studentNo: `${name.length}23456789012`,
      phone: '13800000000',
      qq: '3651784006',
      email: '3651784006@qq.com'
    })
  }
  checkInEntries(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  const judges = await createJudgeAccounts(client, round, 1)
  const roster = listRoundEntryRows(client, round.id)
  updateRound(client, round, { status: 'open', judgeCount: 1 })
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, roster[1]!.singerId, { scores: scoresForAll(8) })
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, roster[0]!.singerId, { scores: scoresForAll(6) })

  const board = getRankBoard(client, musicId, 'prelim')
  assert.equal(board.rows.length, 2)
  assert.equal(board.rows[0]!.name, '乙二')
  assert.equal(board.rows[0]!.rank, 1)
  assert.equal(board.rows[1]!.rank, 2)
  assert.equal(board.rows[0]!.position, 1)
  assert.equal(board.rows[0]!.song, '晴天')
  assert.equal('phone' in board.rows[0]!, false)
  assert.equal('email' in board.rows[0]!, false)
  assert.equal(board.maxTotal, 50)

  closeDatabase(':memory:')
})

test('数据库：复赛评分表六个维度各自满分，总分 100，超过该维满分会被拒', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000000',
    qq: '3651784006',
    email: '3651784006@qq.com'
  })
  checkInEntries(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  const judges = await createJudgeAccounts(client, round, 1)

  const semiDimensions = [
    { key: 'rhythm', label: '节奏', weight: 20, max: 20 },
    { key: 'pitch', label: '音准', weight: 20, max: 20 },
    { key: 'skill', label: '技巧', weight: 20, max: 20 },
    { key: 'emotion', label: '情感', weight: 15, max: 15 },
    { key: 'timbre', label: '音色', weight: 15, max: 15 },
    { key: 'stage', label: '舞台', weight: 10, max: 10 }
  ]
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), {
    status: 'open',
    judgeCount: 1,
    dimensions: semiDimensions,
    dimensionMax: 20
  })
  assert.equal(competitionMaxTotal(semiDimensions, 20), 100)

  const singerId = listRoundEntryRows(client, round.id)[0]!.singerId
  const full = { rhythm: 20, pitch: 20, skill: 20, emotion: 15, timbre: 15, stage: 10 }
  const saved = submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, singerId, { scores: full })
  assert.equal(saved.total, 100)

  assert.throws(
    () => submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, singerId, { scores: { ...full, stage: 11 } }),
    (error: unknown) => {
      const data = (error as { data?: { field?: string } })?.data
      return data?.field === 'scores.stage'
    }
  )

  closeDatabase(':memory:')
})

test('数据库：评委面板的名单顺序跟着出场号走', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  const names = ['甲一', '乙二', '丙三']
  for (const name of names) {
    createSinger(client, event.id, {
      name,
      song: '晴天',
      className: '26测试1班',
      studentNo: `${name.length}23456789012`,
      phone: '13800000000',
      qq: '3651784006',
      email: '3651784006@qq.com'
    })
  }
  checkInEntries(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  const judges = await createJudgeAccounts(client, round, 1)
  const roster = listRoundEntryRows(client, round.id)
  // 把丙三排到第一，其余两人按原顺序接在后面。
  applyEntrySortOrders(client, round, [{ entryId: roster[2]!.id, sortOrder: 1 }])

  const payload = getJudgePayload(client, { ...judges[0]!, eventId: event.id, roundId: round.id })
  assert.equal(payload.singers[0]!.name, '丙三')
  assert.equal(payload.singers[1]!.sortOrder, 2)
  assert.equal(payload.singers[2]!.sortOrder, 3)

  closeDatabase(':memory:')
})

test('数据库：名单按姓名排时「曾」不会挤到第一个（按姓氏读音定位）', () => {
  const collator = new Intl.Collator('zh-Hans-CN-u-co-pinyin')
  const names = ['曾晨希', '陈佳瑜', '黄炜霖', '林巧榕'] // 按拼音应为 陈、黄、林、曾
  const sorted = [...names].sort((left, right) => collator.compare(plainSortName(left), plainSortName(right)))
  assert.equal(sorted[0], '陈佳瑜')
  assert.equal(sorted[sorted.length - 1], '曾晨希')
})

test('数据库：传/换伴奏会记下最后更新时间', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000000',
    qq: '3651784006',
    email: '3651784006@qq.com'
  })
  checkInEntries(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  const entry = listRoundEntryRows(client, round.id).find(item => item.singerId === singer.id)!
  assert.equal(roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!.accompanimentUpdatedAt, null)

  const file = { filename: '晴天.mp3', data: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)]) }
  const first = await setEntryAccompaniment(client, round, entry.id, file)
  const stampOne = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!.accompanimentUpdatedAt
  assert.ok(stampOne && stampOne > 0)
  assert.equal(first.name, '甲一《晴天》.mp3')

  await new Promise(resolve => setTimeout(resolve, 20))
  const second = await setEntryAccompaniment(client, round, entry.id, { filename: '晴天2.mp3', data: Buffer.concat([Buffer.from('ID3'), Buffer.alloc(80, 2)]) })
  const stampTwo = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries[0]!.accompanimentUpdatedAt
  assert.ok(stampTwo && stampTwo > stampOne)
  assert.notEqual(second.url, first.url)

  closeDatabase(':memory:')
})

test('数据库：现场手写号一次排序，抽签页选手自己登记号数', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singers = [
    { name: '甲一', song: '晴天', studentNo: '111111111111', qq: '1111111' },
    { name: '乙二', song: '后来', studentNo: '222222222222', qq: '2222222' },
    { name: '丙三', song: '如愿', studentNo: '333333333333', qq: '3333333' }
  ].map(item => createSinger(client, event.id, {
    ...item,
    className: '26测试1班',
    phone: '13800000000',
    email: `${item.qq}@qq.com`
  }))
  checkInEntries(client, musicId)
  const round = getRoundByKey(client, event.id, 'prelim')
  const entries = listRoundEntryRows(client, round.id)
  assert.equal(entries.length, 3)

  // 手写号：丙三 1、甲一 2，乙二没填 → 接在最大号后面。
  applyEntrySortOrders(client, round, [
    { entryId: entries.find(item => item.singerId === singers[2]!.id)!.id, sortOrder: 1 },
    { entryId: entries.find(item => item.singerId === singers[0]!.id)!.id, sortOrder: 2 }
  ])
  const afterApply = listRoundEntryRows(client, round.id)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map(item => singers.find(singer => singer.id === item.singerId)!.name)
  assert.deepEqual(afterApply, ['丙三', '甲一', '乙二'])

  // 重复号要被拦。
  const dup = [
    { entryId: entries[0]!.id, sortOrder: 2 },
    { entryId: entries[1]!.id, sortOrder: 2 }
  ]
  assert.throws(() => applyEntrySortOrders(client, round, dup), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'SORT_ORDER_DUPLICATED')

  // 选手自己在抽签页登记：号被占报 SORT_ORDER_TAKEN，改一个就成功。
  const drawLookup = { name: '乙二', studentNo: '222222222222', contact: '2222222' }
  assert.throws(() => registerDrawNumber(client, musicId, drawLookup, 1), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'SORT_ORDER_TAKEN')
  const drawn = registerDrawNumber(client, musicId, drawLookup, 3)
  assert.equal(drawn.position, 3)
  assert.equal(drawn.singerName, '乙二')
  assert.equal(drawn.roundTitle, '初赛')
  const stored = listRoundEntryRows(client, round.id).find(item => item.singerId === singers[1]!.id)!
  assert.equal(stored.sortOrder, 3)

  // 填号即签到：把丙三的签到撤掉，他重新登记自己的 1 号后应重新算签到。
  const bingEntry = listRoundEntryRows(client, round.id).find(item => item.singerId === singers[2]!.id)!
  setEntryCheckIn(client, round, bingEntry.id, false)
  assert.equal(listRoundEntryRows(client, round.id).find(item => item.id === bingEntry.id)!.checkedInAt, null)
  registerDrawNumber(client, musicId, { name: '丙三', studentNo: '333333333333', contact: '3333333' }, 1)
  const bingAfter = listRoundEntryRows(client, round.id).find(item => item.id === bingEntry.id)!
  assert.ok(bingAfter.checkedInAt && bingAfter.checkedInAt > 0)

  // 后台手动改号也算签到：先全部撤掉签到，只给两个人填号。
  for (const entry of listRoundEntryRows(client, round.id)) setEntryCheckIn(client, round, entry.id, false)
  applyEntrySortOrders(client, round, [
    { entryId: entries[0]!.id, sortOrder: 1 },
    { entryId: entries[1]!.id, sortOrder: 2 }
  ])
  const afterCheckin = listRoundEntryRows(client, round.id)
  assert.ok(afterCheckin.find(item => item.id === entries[0]!.id)!.checkedInAt)
  assert.ok(afterCheckin.find(item => item.id === entries[1]!.id)!.checkedInAt)
  assert.equal(afterCheckin.find(item => item.id === entries[2]!.id)!.checkedInAt, null)

  // 号不能超过本轮人数（3 人 → 只能 1-3）。
  assert.throws(() => registerDrawNumber(client, musicId, drawLookup, 4), (error: unknown) =>
    (error as { data?: { code?: string, message?: string } }).data?.code === 'VALIDATION_ERROR')
  assert.throws(() => applyEntrySortOrders(client, round, [{ entryId: entries[0]!.id, sortOrder: 9 }]), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'VALIDATION_ERROR')

  // 三要素对不上要报找不到。
  assert.throws(() => registerDrawNumber(client, musicId, { name: '丁四', studentNo: '1', contact: '1' }, 3), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'COMPETITION_LOOKUP_NOT_FOUND')

  closeDatabase(':memory:')
})

test('数据库：独立填歌页用三要素定位，晋级确认后才让改曲目', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000000',
    qq: '3651784006',
    email: 'a@example.com'
  })
  checkInEntries(client, musicId)
  const lookup = { name: '甲一', studentNo: '123456789012', contact: '3651784006' }

  // 还没确认晋级：能查到人，但不让改。
  const before = getSongEditor(client, musicId, lookup)
  assert.equal(before.singerName, '甲一')
  assert.equal(before.editable, false)
  assert.throws(() => submitSongByThreeFactors(client, musicId, lookup, '后来'), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'COMPETITION_SONG_LOCKED')

  // 评分结束 → 确认晋级 → 才可以填。
  const prelimRound = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelimRound, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelimRound, 1)
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelimRound.id }, singer.id, {
    scores: scoresForAll(8)
  })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const after = getSongEditor(client, musicId, lookup)
  assert.equal(after.editable, true)
  assert.equal(after.stageTitle, '复赛')

  const saved = submitSongByThreeFactors(client, musicId, lookup, '  后来  ')
  assert.equal(saved.song, '后来')
  assert.equal(listSingers(client, event.id).find(item => item.id === singer.id)?.song, '后来')

  // 复赛填的新歌只落在复赛那一轮，初赛那场的曲目记录保持原样。
  const semiRows = roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries
  assert.equal(semiRows[0]?.song, '后来')
  // 初赛那场的曲目在确认晋级时从选手库落到条目上（三场不许重复唱的判定依据），不会被复赛改歌冲掉
  const prelimRows = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  assert.equal(prelimRows[0]?.song, '晴天')

  // 第三要素可以用邮箱，也能对上。
  assert.equal(getSongEditor(client, musicId, { ...lookup, contact: 'a@example.com' }).song, '后来')
  // 待定/空串挡掉。
  assert.throws(() => submitSongByThreeFactors(client, musicId, lookup, '待定'), (error: unknown) =>
    (error as { data?: { field?: string } }).data?.field === 'song')
  assert.throws(() => submitSongByThreeFactors(client, musicId, { ...lookup, contact: '9999' }, '后来'), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'COMPETITION_LOOKUP_NOT_FOUND')

  closeDatabase(':memory:')
})

test('流式打包：一次只吃一个文件，产物仍是合法 zip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yeu-zip-'))
  const target = join(dir, 'bundle.zip')
  const zip = new StreamingZip(target)
  await zip.add('01-甲一/曲目.txt', new TextEncoder().encode('出场序：1\n'))
  await zip.add('01-甲一/甲一《后来》.mp3', Buffer.alloc(4096, 7))
  const size = await zip.finish()
  const bytes = readFileSync(target)
  assert.equal(size, bytes.length)
  assert.equal(bytes.readUInt32LE(0), 0x04034b50)
  // 末尾 22 字节是 EOCD，条目数放在偏移 8 处
  const eocd = bytes.length - 22
  assert.equal(bytes.readUInt32LE(eocd), 0x06054b50)
  assert.equal(bytes.readUInt16LE(eocd + 8), 2)
  assert.ok(bytes.includes(Buffer.from('01-甲一/甲一《后来》.mp3', 'utf8')))
  rmSync(dir, { recursive: true, force: true })
})

test('数据库：曲目名落库前清掉歌手名和选手自己的名字', () => {
  assert.equal(cleanSongTitle('灰色 - 徐佳莹', '张晨捷'), '灰色')
  assert.equal(cleanSongTitle('自立巷 吴泽嘉', '吴泽嘉'), '自立巷')
  assert.equal(cleanSongTitle('《晴天》', '林晨威'), '晴天')
  assert.equal(cleanSongTitle('永不失联的爱(伴奏)', '林晨威'), '永不失联的爱')
  assert.equal(cleanSongTitle('鹿be free', '游安祺'), '鹿be free')
  assert.equal(cleanSongTitle('阿楚姑娘—徐佳莹', '余孟依'), '阿楚姑娘')
  assert.equal(cleanSongTitle('世界赠予我的 - 周深', '林艳阳'), '世界赠予我的')
})

test('数据库：复赛伴奏可以传可以换，导出按出场顺序一人一个文件夹', async () => {
  const uploadRoot = mkdtempSync(join(tmpdir(), 'yeu-accompaniment-'))
  const previousUploadDir = process.env.NUXT_UPLOAD_DIR
  process.env.NUXT_UPLOAD_DIR = uploadRoot

  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000000',
    qq: '3651784006',
    email: 'a@example.com'
  })
  checkInEntries(client, musicId)
  const lookup = { name: '甲一', studentNo: '123456789012', contact: '3651784006' }

  const prelimRound = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelimRound, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelimRound, 1)
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelimRound.id }, singer.id, {
    scores: scoresForAll(8)
  })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  // 假 mp3：ID3 头就够了，服务端按文件头认格式，不信任扩展名。
  const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)])
  // 这一轮还没填曲目、也没随伴奏一起交曲目时不许传伴奏，否则名单里会出现「有伴奏没歌」
  await assert.rejects(
    submitAccompanimentByThreeFactors(client, musicId, lookup, { filename: '伴奏-v0.mp3', data: mp3 }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'SONG_REQUIRED'
  )

  // 传伴奏时一并交曲目，落库后展示名统一成「姓名《曲目》.扩展名」
  const first = await submitAccompanimentByThreeFactors(client, musicId, lookup, { filename: '伴奏-v1.mp3', data: mp3 }, '后来')
  assert.equal(first.song, '后来')
  assert.equal(first.accompaniment?.name, '甲一《后来》.mp3')
  assert.match(first.accompaniment?.url ?? '', /^\/uploads\/[0-9a-f-]{36}\.mp3$/)

  // 再传一次就换新的，旧的地址不会复用。
  const second = await submitAccompanimentByThreeFactors(client, musicId, lookup, { filename: '伴奏-v2.mp3', data: mp3 })
  assert.notEqual(second.accompaniment?.url, first.accompaniment?.url)

  // 非音频直接挡掉。
  await assert.rejects(
    submitAccompanimentByThreeFactors(client, musicId, lookup, { filename: '假的.mp3', data: Buffer.from('not audio') }),
    (error: unknown) => (error as { data?: { code?: string } }).data?.code === 'UNSUPPORTED_AUDIO'
  )

  const semi = getRoundByKey(client, event.id, 'semi')
  const archive = await buildAccompanimentArchive(client, semi)
  assert.match(archive.filename, /^competition-semi-accompaniment-\d+\.zip$/)
  assert.ok(archive.data.includes(Buffer.from('01-甲一/曲目.txt', 'utf8')))
  // 导出统一用「姓名《曲目》.扩展名」，拷到设备上不用再改名
  assert.ok(archive.data.includes(Buffer.from('01-甲一/甲一《后来》.mp3', 'utf8')))

  closeDatabase(':memory:')
  if (previousUploadDir === undefined) delete process.env.NUXT_UPLOAD_DIR
  else process.env.NUXT_UPLOAD_DIR = previousUploadDir
  rmSync(uploadRoot, { recursive: true, force: true })
})

test('数据库：确认晋级之后才能导出这份名单，导出带联系方式和名次', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const first = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000001',
    qq: '3651784006',
    email: 'a@example.com'
  })
  createSinger(client, event.id, { name: '乙二', song: '后来', studentNo: '123456789013', email: 'b@example.com' })
  checkInEntries(client, musicId)

  const prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelim, 1)
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, first.id, {
    scores: scoresForAll(8)
  })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })

  assert.throws(() => buildCompetitionExport(client, getRoundByKey(client, event.id, 'prelim'), 'confirmed'), (error: unknown) =>
    (error as { data?: { code?: string } }).data?.code === 'ROSTER_NOT_CONFIRMED')

  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const exported = buildCompetitionExport(client, getRoundByKey(client, event.id, 'prelim'), 'confirmed')
  assert.match(exported.csv, /甲一/)
  assert.doesNotMatch(exported.csv, /乙二/)
  assert.match(exported.csv, /123456789012/)
  assert.match(exported.csv, /3651784006/)
  assert.match(exported.filename, /晋级/)

  closeDatabase(':memory:')
})

test('数据库：确认后可以导出一份不带成绩的名单，按姓名首字拼音排', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const made = ['王五', '陈四', '安七'].map((name, index) => createSinger(client, event.id, {
    name,
    song: `歌曲${index}`,
    studentNo: `12345678907${index}`,
    email: `p${index}@example.com`
  }))
  checkInEntries(client, musicId)

  const prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelim, 1)
  for (const singer of made) {
    submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singer.id, {
      scores: scoresForAll(6)
    })
  }
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 3 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const plain = buildCompetitionExport(client, getRoundByKey(client, event.id, 'prelim'), 'confirmed-plain')
  const lines = plain.csv.replace(/^\uFEFF/, '').split('\r\n')
  assert.doesNotMatch(lines[0] ?? '', /平均分|名次|评分人数/)
  const names = lines.slice(1).map(line => line.split(',')[1])
  assert.deepEqual(names, ['安七', '陈四', '王五'])
  assert.match(plain.filename, /不带成绩/)

  closeDatabase(':memory:')
})

test('数据库：曲目名单按姓名拼音排，伴奏一栏分清传没传', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  createSinger(client, event.id, { name: '曾晨希', song: '星辰大海' })
  createSinger(client, event.id, { name: '安琪', song: '光年之外' })
  checkInEntries(client, musicId, 'prelim')
  let round = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, round, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, round, 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const zeng = roster.find(entry => entry.singer.name === '曾晨希')!
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, zeng.singer.id, { scores: scoresForAll(8) })
  const anqi = roster.find(entry => entry.singer.name === '安琪')!
  submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: round.id }, anqi.singer.id, { scores: scoresForAll(6) })
  round = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, round, { status: 'closed', advanceCount: 2 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const semi = getRoundByKey(client, event.id, 'semi')
  const semiEntries = roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries
  const target = semiEntries.find(entry => entry.singer.name === '安琪')!
  await commitAccompanimentKey(client, semi, target.id, {
    key: 'competition/accompaniment/x.mp3',
    name: '鹿 be free.mp3',
    size: 5 * 1024 * 1024
  }, '鹿 be free')

  const exported = buildCompetitionExport(client, semi, 'songs')
  const lines = exported.csv.split('\n')
  assert.match(lines[0]!, /姓名/)
  assert.match(lines[0]!, /伴奏/)
  // 拼音序：安(a) 在 曾(z) 前面，即使「曾」被手动排在前面也要被纠正
  assert.match(lines[1]!, /^1,安琪,/)
  assert.match(lines[1]!, /已传（5\.0 MB）/)
  assert.match(lines[2]!, /^2,曾晨希,/)
  assert.match(lines[2]!, /未传/)
  closeDatabase(':memory:')
})

test('数据库：不带成绩的名单里「曾」按姓氏读音排，不会挤到最前面', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const made = ['曾晨希', '陈四', '安七'].map((name, index) => createSinger(client, event.id, {
    name,
    song: `歌曲${index}`,
    studentNo: `12345678907${index}`,
    email: `q${index}@example.com`
  }))
  checkInEntries(client, musicId)

  const prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelim, 1)
  for (const singer of made) {
    submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singer.id, {
      scores: scoresForAll(6)
    })
  }
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 3 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const plain = buildCompetitionExport(client, getRoundByKey(client, event.id, 'prelim'), 'confirmed-plain')
  const names = plain.csv.replace(/^\uFEFF/, '').split('\r\n').slice(1).map(line => line.split(',')[1])
  assert.deepEqual(names, ['安七', '陈四', '曾晨希'])

  closeDatabase(':memory:')
})

test('数据库：微调后的勾选要生效，下一轮名单跟着勾选变', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singers = ['甲一', '乙二', '丙三'].map((name, index) => createSinger(client, event.id, {
    name,
    song: `曲${index}`,
    studentNo: `12345678908${index}`,
    email: `t${index}@example.com`
  }))
  checkInEntries(client, musicId)

  const prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, prelim, 1)
  for (const [index, singer] of singers.entries()) {
    submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singer.id, {
      scores: scoresForAll(9 - index)
    })
  }
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 2 })

  const before = listAdvanceRows(client, getRoundByKey(client, event.id, 'prelim'))
  assert.deepEqual(before.map(row => row.advanced), [true, true, false])

  // 把第三名换成晋级、把第二名取消：确认后下一轮就应该是这两个人
  const second = before[1]!
  const third = before[2]!
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), second.entryId, false)
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), third.entryId, true)
  const afterToggle = listAdvanceRows(client, getRoundByKey(client, event.id, 'prelim'))
  assert.deepEqual(afterToggle.map(row => row.advanced), [true, false, true])

  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const semi = getRoundByKey(client, event.id, 'semi')
  const semiEntries = listRoundEntryRows(client, semi.id).map(row => row.singerId).sort()
  assert.deepEqual(semiEntries, [singers[0]!.id, singers[2]!.id].sort())
  assert.equal(semiEntries.includes(singers[1]!.id), false)

  // 再改一次并重新确认：下一轮也跟着改
  reopenAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const reopenRows = listAdvanceRows(client, getRoundByKey(client, event.id, 'prelim'))
  assert.deepEqual(reopenRows.map(row => row.advanced), [true, false, true])
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), reopenRows[2]!.entryId, false)
  setEntryAdvanced(client, getRoundByKey(client, event.id, 'prelim'), reopenRows[1]!.entryId, true)
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const semiAgain = listRoundEntryRows(client, getRoundByKey(client, event.id, 'semi').id).map(row => row.singerId).sort()
  assert.deepEqual(semiAgain, [singers[0]!.id, singers[1]!.id].sort())

  closeDatabase(':memory:')
})

test('数据库：模板里的加群按钮按设置的 QQ 群链接渲染，没设就不显示', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const body = '点下面按钮加群：\n\n{{加群按钮}}'
  const without = competitionEmailBodyToHtml(body, [], '', '')
  assert.doesNotMatch(without, /qm\.qq\.com/)
  assert.doesNotMatch(without, /\{\{加群按钮\}\}/)

  const updated = updateCompetitionEvent(client, event, {
    title: '新声歌手大赛',
    registrationOpen: true,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS,
    qqGroupUrl: 'https://qm.qq.com/q/example'
  })
  assert.equal(updated.qqGroupUrl, 'https://qm.qq.com/q/example')
  const withGroup = competitionEmailBodyToHtml(body, [], '', updated.qqGroupUrl)
  assert.match(withGroup, /https:\/\/qm\.qq\.com\/q\/example/)
  assert.match(withGroup, /点我加入 QQ 群/)

  closeDatabase(':memory:')
})

test('数据库：一键提醒只发没签到的预报名，签到的跳过', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  setRoundDay(client, getRoundByKey(client, event.id, 'prelim'), 1)
  preRegisterFromForm(client, musicId, {
    name: '迟到甲',
    className: '26测试1班',
    studentNo: '20260011',
    phone: '13800000011',
    email: 'late@example.com',
    qq: '32345678',
    song: '晴天',
    preferredDay: 1
  })
  preRegisterFromForm(client, musicId, {
    name: '到场乙',
    className: '26测试1班',
    studentNo: '20260012',
    phone: '13800000012',
    email: 'here@example.com',
    qq: '42345678',
    song: '后来',
    preferredDay: 1
  })
  registerSingerFromForm(client, musicId, {
    name: '到场乙',
    className: '26测试1班',
    studentNo: '20260012',
    phone: '13800000012',
    email: 'here@example.com',
    qq: '42345678',
    song: '后来',
    preferredDay: 1
  })

  const plan = buildReminderPlan(client, event.id)
  assert.equal(plan.recipients.length, 1)
  assert.equal(plan.recipients[0]!.name, '迟到甲')
  assert.equal(plan.skippedCheckedIn, 1)

  closeDatabase(':memory:')
})

test('数据库：换届把旧届留档，新届从空白开始', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  updateCompetitionEvent(client, event, {
    title: '新声歌手大赛',
    registrationOpen: true,
    dimensions: DEFAULT_COMPETITION_DIMENSIONS,
    edition: '2026 第六届'
  })
  createSinger(client, event.id, { name: '甲一', song: '晴天' })

  const next = createNextEdition(client, musicId, '2027 第七届')
  assert.notEqual(next.id, event.id)
  assert.equal(next.edition, '2027 第七届')
  assert.equal(listEditions(client, musicId).length, 2)
  assert.equal(listEditions(client, musicId).filter(row => row.isCurrent).length, 1)
  assert.equal(listSingers(client, next.id).length, 0)
  assert.equal(getRoundByKey(client, next.id, 'prelim').status, 'draft')
  assert.equal(getRegistrationState(client, musicId).edition, '2027 第七届')

  closeDatabase(':memory:')
})

test('数据库：初赛 10 分制、复赛 20 分制，各轮维度分开设置', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  let prelim = getRoundByKey(client, event.id, 'prelim')
  const semi = getRoundByKey(client, event.id, 'semi')

  // 默认：初赛沿用赛事级五维、每维 10（满分 50）。
  const defaultView = getAdminCompetitionPayload(client, musicId).rounds.find(round => round.key === 'prelim')!
  assert.equal(defaultView.dimensionMax, 10)
  assert.equal(defaultView.maxTotal, defaultView.dimensions.length * 10)

  // 复赛单独设成每维 20（满分 100）。
  updateRound(client, semi, { dimensionMax: 20 })
  const semiView = getAdminCompetitionPayload(client, musicId).rounds.find(round => round.key === 'semi')!
  assert.equal(semiView.dimensionMax, 20)
  assert.equal(semiView.maxTotal, semiView.dimensions.length * 20)

  // 初赛换成自定义三维，满分 30。
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), {
    dimensionMax: 10,
    dimensions: [
      { key: 'a', label: '音准', weight: 20 },
      { key: 'b', label: '节奏', weight: 20 },
      { key: 'c', label: '表现', weight: 20 }
    ]
  })
  const customView = getAdminCompetitionPayload(client, musicId).rounds.find(round => round.key === 'prelim')!
  assert.equal(customView.dimensions.length, 3)
  assert.equal(customView.maxTotal, 30)

  // 评分按本轮上限校验：初赛 11 分超限，10 分通过。
  createSinger(client, event.id, { name: '甲一', song: '晴天' })
  checkInEntries(client, musicId)
  prelim = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelim, { status: 'open', judgeCount: 1 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 1)
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const singerId = roster[0]!.singer.id
  assert.throws(
    () => submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singerId, {
      scores: { a: 11, b: 8, c: 8 }
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'scores.a'
  )
  const submitted = submitJudgeScore(client, { ...judges[0]!, eventId: event.id, roundId: prelim.id }, singerId, {
    scores: { a: 10, b: 8, c: 8 }
  })
  assert.equal(submitted.total, 26)

  // 复赛 20 分制：先把初赛收尾、确认晋级，生成复赛名单，再验 21 分被拒、20 分通过。
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))
  const semiRound = getRoundByKey(client, event.id, 'semi')
  checkInEntries(client, musicId, 'semi')
  assert.ok(roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries.length > 0)
  updateRound(client, semiRound, {
    status: 'open',
    judgeCount: 1,
    dimensionMax: 20,
    dimensions: [
      { key: 'a', label: '音准', weight: 20 },
      { key: 'b', label: '节奏', weight: 20 },
      { key: 'c', label: '表现', weight: 20 }
    ]
  })
  const semiRoster = roundView(getAdminCompetitionPayload(client, musicId), 'semi').entries
  const semiSingerId = semiRoster[0]!.singer.id
  const semiJudges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'semi'), 1)
  assert.throws(
    () => submitJudgeScore(client, { ...semiJudges[0]!, eventId: event.id, roundId: semiRound.id }, semiSingerId, {
      scores: { a: 21, b: 20, c: 20 }
    }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'scores.a'
  )
  const semiScore = submitJudgeScore(client, { ...semiJudges[0]!, eventId: event.id, roundId: semiRound.id }, semiSingerId, {
    scores: { a: 20, b: 20, c: 20 }
  })
  assert.equal(semiScore.total, 60)

  closeDatabase(':memory:')
})

test('数据库：每一轮可以单独设整数或小数打分', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const prelim = getRoundByKey(client, event.id, 'prelim')
  assert.equal(prelim.scorePrecision, 'integer')
  updateRound(client, prelim, { scorePrecision: 'decimal' })
  assert.equal(getRoundByKey(client, event.id, 'prelim').scorePrecision, 'decimal')
  assert.equal(getRoundByKey(client, event.id, 'semi').scorePrecision, 'integer')
  assert.throws(
    () => updateRound(client, getRoundByKey(client, event.id, 'prelim'), { scorePrecision: 'half' as never }),
    (error: unknown) => (error as { data?: { field?: string } }).data?.field === 'scorePrecision'
  )

  closeDatabase(':memory:')
})

test('数据库：编辑选手只传姓名时不清空学号、QQ、邮箱', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '余雨萱',
    song: 'April encounter',
    className: '26物联网1班',
    studentNo: '286320260008',
    phone: '13800001111',
    email: 'yu@example.com',
    qq: '88889999'
  })

  updateSinger(client, event.id, singer.id, { name: '余雨萱', song: 'April encounter' })

  const after = getAdminCompetitionPayload(client, musicId).singers.find(item => item.id === singer.id)!
  assert.equal(after.studentNo, '286320260008')
  assert.equal(after.phone, '13800001111')
  assert.equal(after.email, 'yu@example.com')
  assert.equal(after.qq, '88889999')
  assert.equal(after.className, '26物联网1班')

  closeDatabase(':memory:')
})

test('数据库：QQ 就是邮箱去掉 @qq.com，没填 QQ 也能自动补上', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  assert.equal(qqFromEmail('13850839985@qq.com'), '13850839985')
  assert.equal(qqFromEmail(' 13850839985@QQ.com '), '13850839985')
  assert.equal(qqFromEmail('someone@163.com'), '')

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEvent(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    studentNo: '20260001',
    email: '13850839985@qq.com',
    qq: null
  })
  assert.equal(singer.qq, '13850839985')

  // 查结果时也能用「邮箱里的 QQ 号」对上，不必单独维护 QQ 字段
  openResultQuery(client, getRoundByKey(client, event.id, 'prelim'))
  const found = lookupCompetitionResult(client, musicId, {
    name: '甲一',
    studentNo: '20260001',
    contact: '13850839985'
  })
  assert.equal(found.singerName, '甲一')

  // 同一人也允许直接用邮箱查
  const byEmail = lookupCompetitionResult(client, musicId, {
    name: '甲一',
    studentNo: '20260001',
    contact: '13850839985@qq.com'
  })
  assert.equal(byEmail.singerName, '甲一')

  closeDatabase(':memory:')
})

test('数据库：赛程年份取届次，钉住后运行当天永不落入初赛日', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  assert.equal(event.edition, PINNED_EDITION)

  // 初赛两天由赛程标签里的月日 + 届次年份拼出，全部落在 2031，与运行当天无关。
  const days = prelimDayDates(event)
  assert.equal(days.length, 2)
  assert.deepEqual(days.map(item => item.dateKey), ['2031-11-14', '2031-11-15'])

  // 兜底逻辑单独验：没有届次时回落当前年，这才是 11-14 当天必红的来源。
  const bare = { ...event, edition: '' }
  const currentYear = new Date().getFullYear()
  assert.equal(prelimDayDates(bare)[0]!.dateKey, `${currentYear}-11-14`)
  closeDatabase(':memory:')
})

test('数据库：导出里的出场顺序按当天重排，第二天从 1 起算', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  for (const [name, song] of [['第一天甲', '晴天'], ['第一天乙', '后来'], ['第二天甲', '如愿'], ['第二天乙', '起风了']] as const) {
    createSinger(client, event.id, { name, song })
  }
  const reload = () => getRoundByKey(client, event.id, 'prelim')
  checkInEntries(client, musicId, 'prelim')
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const byName = (name: string) => roster.find(entry => entry.singer.name === name)!

  // 前两位排第一天、后两位排第二天；第二天的人 sort_order 是全局序号，直接拿去当「第几位」就错了。
  setEntryDay(client, reload(), byName('第一天甲').id, 1)
  setEntryDay(client, reload(), byName('第一天乙').id, 1)
  setEntryDay(client, reload(), byName('第二天甲').id, 2)
  setEntryDay(client, reload(), byName('第二天乙').id, 2)
  assert.equal(byName('第二天甲').sortOrder, 3)
  assert.equal(byName('第二天乙').sortOrder, 4)

  const summary = buildCompetitionExport(client, reload(), 'summary')
  const [header, ...lines] = summary.csv.split('\r\n')
  const columns = header!.split(',')
  const nameAt = columns.indexOf('选手')
  const orderAt = columns.indexOf('出场顺序')
  assert.equal(orderAt, columns.indexOf('参赛天') + 1)
  const orderOf = new Map(lines.map((line) => {
    const cells = line.split(',')
    return [cells[nameAt]!, cells[orderAt]!] as const
  }))
  // 每天各自从 1 数起：第二天第一位是 1，不是第 3。
  assert.equal(orderOf.get('第一天甲'), '1')
  assert.equal(orderOf.get('第一天乙'), '2')
  assert.equal(orderOf.get('第二天甲'), '1')
  assert.equal(orderOf.get('第二天乙'), '2')

  closeDatabase(':memory:')
})

test('数据库：导出里的出场顺序按当天重排，第二天从 1 起算', () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  for (const [name, song] of [['第一天甲', '晴天'], ['第一天乙', '后来'], ['第二天甲', '如愿'], ['第二天乙', '起风了']] as const) {
    createSinger(client, event.id, { name, song })
  }
  const reload = () => getRoundByKey(client, event.id, 'prelim')
  checkInEntries(client, musicId, 'prelim')
  const roster = roundView(getAdminCompetitionPayload(client, musicId), 'prelim').entries
  const byName = (name: string) => roster.find(entry => entry.singer.name === name)!

  // 前两位排第一天、后两位排第二天；第二天的人 sort_order 是全局序号，直接拿去当「第几位」就错了。
  setEntryDay(client, reload(), byName('第一天甲').id, 1)
  setEntryDay(client, reload(), byName('第一天乙').id, 1)
  setEntryDay(client, reload(), byName('第二天甲').id, 2)
  setEntryDay(client, reload(), byName('第二天乙').id, 2)
  assert.equal(byName('第二天甲').sortOrder, 3)
  assert.equal(byName('第二天乙').sortOrder, 4)

  const summary = buildCompetitionExport(client, reload(), 'summary')
  const [header, ...lines] = summary.csv.split('\r\n')
  const columns = header!.split(',')
  const nameAt = columns.indexOf('选手')
  const orderAt = columns.indexOf('出场顺序')
  assert.equal(orderAt, columns.indexOf('参赛天') + 1)
  const orderOf = new Map(lines.map((line) => {
    const cells = line.split(',')
    return [cells[nameAt]!, cells[orderAt]!] as const
  }))
  // 每天各自从 1 数起：第二天第一位是 1，不是第 3。
  assert.equal(orderOf.get('第一天甲'), '1')
  assert.equal(orderOf.get('第一天乙'), '2')
  assert.equal(orderOf.get('第二天甲'), '1')
  assert.equal(orderOf.get('第二天乙'), '2')

  closeDatabase(':memory:')
})

test('数据库：后台「下载全部」把决赛第二首背景视频一起打进 zip', async () => {
  const uploadRoot = mkdtempSync(join(tmpdir(), 'yeu-archive-video-'))
  const previousUploadDir = process.env.NUXT_UPLOAD_DIR
  process.env.NUXT_UPLOAD_DIR = uploadRoot

  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  const singer = createSinger(client, event.id, {
    name: '甲一',
    song: '晴天',
    className: '26测试1班',
    studentNo: '123456789012',
    phone: '13800000000',
    qq: '3651784006',
    email: 'a@example.com'
  })
  checkInEntries(client, musicId)

  // 初赛 → 复赛 → 决赛，一路晋级，决赛名单里才有这位选手。
  const prelimRound = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelimRound, { status: 'open', judgeCount: 1 })
  checkInEntries(client, musicId)
  const prelimJudges = await createJudgeAccounts(client, prelimRound, 1)
  submitJudgeScore(client, { ...prelimJudges[0]!, eventId: event.id, roundId: prelimRound.id }, singer.id, { scores: scoresForAll(8) })
  updateRound(client, getRoundByKey(client, event.id, 'prelim'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'prelim'))

  const semiRound = getRoundByKey(client, event.id, 'semi')
  updateRound(client, semiRound, { status: 'open', judgeCount: 1 })
  checkInEntries(client, musicId)
  const semiJudges = await createJudgeAccounts(client, semiRound, 1)
  submitJudgeScore(client, { ...semiJudges[0]!, eventId: event.id, roundId: semiRound.id }, singer.id, { scores: scoresForAll(8) })
  updateRound(client, getRoundByKey(client, event.id, 'semi'), { status: 'closed', advanceCount: 1 })
  confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'semi'))

  // 第二首的背景视频存在「决赛两首歌」里，不在轮次条目的伴奏字段上。
  const playableFile = `${randomUUID()}.mp4`
  const originalFile = `${randomUUID()}.mov`
  writeFileSync(join(uploadRoot, playableFile), Buffer.from('playable-mp4-bytes'))
  writeFileSync(join(uploadRoot, originalFile), Buffer.from('original-mov-bytes'))
  client.db.insert(competitionFinalSongs).values({
    id: randomUUID(),
    eventId: event.id,
    singerId: singer.id,
    slot: 2,
    song: '后来',
    videoUrl: `/uploads/${playableFile}`,
    videoName: '甲一《后来》.mp4',
    videoSize: 17,
    videoOriginalUrl: `/uploads/${originalFile}`,
    videoOriginalName: '甲一《后来》.mov',
    videoOriginalSize: 17,
    version: 1
  }).run()

  const finalRound = getRoundByKey(client, event.id, 'final')
  const target = join(uploadRoot, 'bundle.zip')
  const archive = await buildAccompanimentArchiveToFile(client, finalRound, { targetPath: target })
  const data = readFileSync(target)
  assert.match(archive.filename, /^competition-final-accompaniment-\d+\.zip$/)
  assert.ok(data.includes(Buffer.from('01-甲一/曲目.txt', 'utf8')))
  // 处理后版本：给能直接放的那份
  assert.ok(data.includes(Buffer.from('01-甲一/后来-背景视频.mp4', 'utf8')), '决赛包缺少第二首背景视频')
  assert.ok(data.includes(Buffer.from('playable-mp4-bytes', 'utf8')))
  assert.equal(data.includes(Buffer.from('original-mov-bytes', 'utf8')), false)

  // 原件包：选手上传的那份 MOV
  const originTarget = join(uploadRoot, 'bundle-original.zip')
  await buildAccompanimentArchiveToFile(client, finalRound, { targetPath: originTarget, useOriginal: true })
  const originalData = readFileSync(originTarget)
  assert.ok(originalData.includes(Buffer.from('01-甲一/后来-背景视频-原件.mov', 'utf8')))
  assert.ok(originalData.includes(Buffer.from('original-mov-bytes', 'utf8')))

  closeDatabase(':memory:')
  if (previousUploadDir === undefined) delete process.env.NUXT_UPLOAD_DIR
  else process.env.NUXT_UPLOAD_DIR = previousUploadDir
  rmSync(uploadRoot, { recursive: true, force: true })
})

test('数据库：一位选手唱完，把几位评委的分一次录进来', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  const singers = ['甲一', '乙二', '丙三'].map((name, index) => createSinger(client, event.id, {
    name,
    song: '晴天',
    className: '26测试1班',
    studentNo: `12345678901${index}`,
    phone: '13800000000',
    qq: '3651784006',
    email: 'a@example.com'
  }))
  checkInEntries(client, musicId)

  const prelimRound = getRoundByKey(client, event.id, 'prelim')
  updateRound(client, prelimRound, { status: 'open', judgeCount: 3 })
  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'prelim'), 3)

  // 现场流程：一位选手唱完，三位评委的条子一起录进去。
  const round = getRoundByKey(client, event.id, 'prelim')
  const saved = adminUpsertRoundScoresBatch(client, round, [
    { singerId: singers[0]!.id, judgeId: judges[0]!.id, scores: scoresForAll(9), comment: '第一位' },
    { singerId: singers[0]!.id, judgeId: judges[1]!.id, scores: scoresForAll(9) },
    { singerId: singers[0]!.id, judgeId: judges[2]!.id, scores: scoresForAll(9) }
  ])
  assert.equal(saved.saved, 3)

  const view = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  assert.equal(view.scores.length, 3)
  assert.deepEqual(
    view.scores.map(score => score.judgeId).sort(),
    judges.map(judge => judge.id).sort()
  )

  const expected = calculateCompetitionTotal(DEFAULT_COMPETITION_DIMENSIONS, scoresForAll(9), view.dimensionMax)
  const firstEntry = view.entries.find(entry => entry.singer.id === singers[0]!.id)!
  assert.equal(firstEntry.average, expected)

  // 第二位选手只有两位评委给了条子：空着的第三位不提交，均分只按两位算。
  adminUpsertRoundScoresBatch(client, round, [
    { singerId: singers[1]!.id, judgeId: judges[0]!.id, scores: scoresForAll(6) },
    { singerId: singers[1]!.id, judgeId: judges[1]!.id, scores: scoresForAll(6) }
  ])
  const withTwo = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  assert.equal(withTwo.scores.length, 5)
  const secondEntry = withTwo.entries.find(entry => entry.singer.id === singers[1]!.id)!
  assert.ok(secondEntry.average !== null && secondEntry.average < expected)
  assert.equal(withTwo.entries.find(entry => entry.singer.id === singers[2]!.id)!.average, null)

  // 幂等：同一位评委对同一位选手再提一次，不会多出记录，只是整份覆盖。
  adminUpsertRoundScoresBatch(client, round, [
    { singerId: singers[0]!.id, judgeId: judges[0]!.id, scores: scoresForAll(5) }
  ])
  const afterRepeat = roundView(getAdminCompetitionPayload(client, musicId), 'prelim')
  assert.equal(afterRepeat.scores.length, 5)
  assert.ok(afterRepeat.entries.find(entry => entry.singer.id === singers[0]!.id)!.average! < expected)

  // 不在本轮名单里的人要当场报错，不能悄悄写进去。
  assert.throws(() => adminUpsertRoundScoresBatch(client, round, [
    { singerId: 'not-in-round', judgeId: judges[0]!.id, scores: scoresForAll(8) }
  ]))

  closeDatabase(':memory:')
})

test('数据库：复活人选可以手动裁定，不再写死成败者均分前 N', async () => {
  const client = getDatabase(':memory:')
  runMigrations(client)

  const musicId = randomUUID()
  client.db.insert(contents).values({
    id: musicId,
    kind: 'club',
    slug: 'music-association',
    title: '音乐协会',
    summary: 'test',
    status: 'published'
  }).run()

  const event = ensureCompetitionEventPinned(client, musicId)
  const singers = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六'].map((name, index) => createSinger(client, event.id, {
    name,
    song: '晴天',
    className: '26测试1班',
    studentNo: `12345678910${index}`,
    phone: '13800000000',
    qq: '3651784006',
    email: 'a@example.com'
  }))

  // 直接铺决赛名单：3 组 1v1，每组两人。
  const round = getRoundByKey(client, event.id, 'final')
  updateRound(client, round, { judgeCount: 2, advanceMode: 'duel' })
  client.db.insert(competitionRoundEntries).values(singers.map((singer, index) => ({
    id: randomUUID(),
    roundId: round.id,
    singerId: singer.id,
    sortOrder: index + 1,
    checkedInAt: Date.now(),
    pairNo: Math.floor(index / 2) + 1,
    pairSlot: (index % 2) + 1
  }))).run()
  updateRound(client, getRoundByKey(client, event.id, 'final'), { status: 'open' })
  client.db.update(competitionEvents).set({ revivalEnabled: true, revivalSlots: 2 }).run()

  const judges = await createJudgeAccounts(client, getRoundByKey(client, event.id, 'final'), 2)
  const scoresBySinger = [9, 8, 7, 6, 5, 4]
  adminUpsertRoundScoresBatch(client, getRoundByKey(client, event.id, 'final'), singers.flatMap((singer, index) => [
    { singerId: singer.id, judgeId: judges[0]!.id, scores: scoresForAll(scoresBySinger[index]!) },
    { singerId: singer.id, judgeId: judges[1]!.id, scores: scoresForAll(scoresBySinger[index]!) }
  ]))
  updateRound(client, getRoundByKey(client, event.id, 'final'), { status: 'closed' })

  let payload = getAdminCompetitionPayload(client, musicId)
  let revival = roundView(payload, 'final').revival
  assert.equal(revival?.slots, 2)
  // 败者是乙二(8)、丁四(6)、己六(4)，默认按均分复活前两名。
  assert.deepEqual(revival?.candidates.map(candidate => candidate.name), ['乙二', '丁四', '己六'])
  assert.deepEqual(revival?.candidates.map(candidate => candidate.revived), [true, true, false])
  assert.deepEqual(revival?.candidates.map(candidate => candidate.pick), ['auto', 'auto', 'auto'])

  // 现场裁定：把均分最低的己六换进来，挤掉乙二。
  const pickedIds = [revival!.candidates[1]!.entryId, revival!.candidates[2]!.entryId]
  const after = setRevivalPicks(client, getRoundByKey(client, event.id, 'final'), pickedIds)
  assert.deepEqual(after?.candidates.map(candidate => candidate.revived), [false, true, true])
  assert.deepEqual(after?.candidates.map(candidate => candidate.pick), ['out', 'in', 'in'])

  // 超额要当场报错，不能悄悄截断。
  assert.throws(
    () => setRevivalPicks(client, getRoundByKey(client, event.id, 'final'), after!.candidates.map(candidate => candidate.entryId)),
    (error: unknown) => (error as { data?: { message?: string } }).data?.message === '最多只能复活 2 位' 
  )
  // 胜者不是复活候选，也不许勾进来占名额。
  const winnerEntry = roundView(payload, 'final').entries.find(entry => entry.singer.name === '甲一')!
  assert.throws(
    () => setRevivalPicks(client, getRoundByKey(client, event.id, 'final'), [winnerEntry.id]),
    (error: unknown) => (error as { data?: { message?: string } }).data?.message === '这位选手不在复活候选里' 
  )

  payload = getAdminCompetitionPayload(client, musicId)
  revival = roundView(payload, 'final').revival
  assert.deepEqual(revival?.candidates.map(candidate => candidate.revived), [false, true, true])

  // 确认晋级：3 个胜者 + 手动挑的 2 位复活，一起进决赛第二轮。
  const confirmed = confirmAdvanceRoster(client, getRoundByKey(client, event.id, 'final'))
  assert.equal(confirmed.advanced, 5)
  const final2View = roundView(getAdminCompetitionPayload(client, musicId), 'final2')
  const final2Names = final2View.entries.map(entry => entry.singer.name).sort()
  assert.deepEqual(final2Names, ['丙三', '丁四', '戊五', '己六', '甲一'].sort())

  closeDatabase(':memory:')
})
