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
 * 纸质评分批量录入：一次提交某位评委给本轮所有选手的分数。
 *
 * 现场收纸上来的分数由后台逐个评委录入，这个接口把「一个人一整场」压成一次请求，
 * 事务内逐条走 adminUpsertRoundScore，均分、名次、晋级标记一次性重算。
 */
export default defineEventHandler(async (event) => {
  const { client, session } = useAdminRequest(event)
  const contentId = resolveCompetitionContentId(client, session)
  const roundKey = requireCompetitionRoundKey(event)
  const input = await parseBody(event, adminCompetitionScoresBatchSchema)

  const competition = ensureCompetitionEvent(client, contentId)
  const round = getRoundByKey(client, competition.id, roundKey)
  const { saved } = adminUpsertRoundScoresBatch(client, round, input)

  writeAudit(client, event, {
    actorAdminId: session.admin.id,
    action: 'competition.score_batch_update',
    entityType: 'competition_round',
    entityId: round.id,
    details: {
      key: roundKey,
      judgeId: input.judgeId,
      rows: saved
    }
  })

  return {
    payload: getAdminCompetitionPayload(client, contentId),
    saved
  }
})
