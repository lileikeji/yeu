import { z } from 'zod'
import {
  ensureCompetitionEvent,
  getAdminCompetitionPayload,
  getRoundByKey,
  setRevivalPicks
} from '../../../../../modules/competition/service'
import { writeAudit } from '../../../../../utils/audit'
import {
  requireCompetitionRoundKey,
  resolveCompetitionContentId
} from '../../../../../utils/competition-admin'
import { useAdminRequest } from '../../../../../utils/http'
import { parseBody } from '../../../../../utils/validation'

const revivalPicksSchema = z.object({
  entryIds: z.array(z.string().min(1)).max(20)
}).strict()

/**
 * 复活裁定：现场可能要看评委投票、看观众反应再定谁复活，
 * 所以复活人选不写死成「败者均分前 N」，后台可以自己勾。
 * 传进来的就是这次要复活的人，其余候选一律置为不复活。
 */
export default defineEventHandler(async (event) => {
  const { client, session } = useAdminRequest(event)
  const contentId = resolveCompetitionContentId(client, session)
  const roundKey = requireCompetitionRoundKey(event)
  const input = await parseBody(event, revivalPicksSchema)

  const competition = ensureCompetitionEvent(client, contentId)
  const round = getRoundByKey(client, competition.id, roundKey)
  const revival = setRevivalPicks(client, round, input.entryIds)

  writeAudit(client, event, {
    actorAdminId: session.admin.id,
    action: 'competition.revival_pick',
    entityType: 'competition_round',
    entityId: round.id,
    details: { key: roundKey, entryIds: input.entryIds.slice(0, 20) }
  })

  return {
    payload: getAdminCompetitionPayload(client, contentId),
    revival
  }
})
