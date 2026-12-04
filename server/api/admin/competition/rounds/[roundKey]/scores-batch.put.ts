import { adminCompetitionScoresBatchSchema } from '../../../../../../shared/schemas/server'
import {
  adminUpsertRoundScoresBatch,
  ensureCompetitionEvent,
  getAdminCompetitionPayload,
  getRoundByKey
} from '../../../../../modules/competition/service'
import { writeAudit } from '../../../../../utils/audit'
import {
  requireCompetitionRoundKey,
  resolveCompetitionContentId
} from '../../../../../utils/competition-admin'
import { useAdminRequest } from '../../../../../utils/http'
import { parseBody } from '../../../../../utils/validation'

/**
 * 纸质评分批量录入：一位选手唱完，评委的纸条收上来，一次写完整场。
 *
 * 现场是「每评完一位选手就统计一次」，所以这个接口按选手组织：
 * 请求里可以带上这位选手的全部评委分，也可以带上任意几份。
 * 事务内逐条走 adminUpsertRoundScore，均分、名次、晋级标记一次性重算。
 */
export default defineEventHandler(async (event) => {
  const { client, session } = useAdminRequest(event)
  const contentId = resolveCompetitionContentId(client, session)
  const roundKey = requireCompetitionRoundKey(event)
  const input = await parseBody(event, adminCompetitionScoresBatchSchema)

  const competition = ensureCompetitionEvent(client, contentId)
  const round = getRoundByKey(client, competition.id, roundKey)
  const { saved } = adminUpsertRoundScoresBatch(client, round, input.rows)

  writeAudit(client, event, {
    actorAdminId: session.admin.id,
    action: 'competition.score_batch_update',
    entityType: 'competition_round',
    entityId: round.id,
    details: {
      key: roundKey,
      singerIds: [...new Set(input.rows.map(row => row.singerId))].slice(0, 20),
      rows: saved
    }
  })

  return {
    payload: getAdminCompetitionPayload(client, contentId),
    saved
  }
})
