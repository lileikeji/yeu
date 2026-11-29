import { insightConfigFromValues } from '../modules/competition/insight'
import {
  POPULARITY_TAIL_IDLE_MS,
  sweepPopularityInspectionBacklog
} from '../modules/competition/popularity-inspector'
import { useAppDatabase } from '../utils/database'

/**
 * 人气奖巡检补扫：把「自动微批」够不着的尾巴清掉。
 *
 * 自动巡检原本只挂在投票请求里（每满 20 条一批）。脚本刷票时 1 秒能进 3 条，模型一批要 3-6 秒，
 * 积压只会越滚越大；脚本一停，最后不足 20 条的尾巴就再没有任何人触发巡检 —— 2026-11-28 线上
 * 327 票里就有 80 票（seq 248-327）从未进入任何批次，风控页上自然一票也没扣。
 *
 * 这里在进程内每 60 秒看一次：哪个赛事还有水位之后的日志、且最后一条已经静止超过
 * POPULARITY_TAIL_IDLE_MS（2 分钟），就串行补扫，单次最多 2 批，AI 返回失败立刻停手等下一轮。
 *
 * 轮询与静止阈值都不能太小：15 秒轮询 × 10 秒静止时，40–60 秒一票的慢速脚本会让补扫
 * 每轮都抓到 1 条新尾巴去问模型（2026-11-29 线上连续 106 次 `inspected=1`，把 Nuxt 事件循环
 * 压到假死）。现在投票进行中的慢速单票由投票请求里的票龄兜底负责，补扫只负责「投完了、
 * 尾巴还烂在库里」这一种情况。默认开启，NUXT_POPULARITY_INSPECTION_SWEEP=0 可关。
 */
const STARTUP_DELAY_MS = 30 * 1000
const INTERVAL_MS = 60 * 1000
const MAX_EVENTS_PER_TICK = 2
const MAX_BATCHES_PER_TICK = 2

const BACKLOG_SQL = `SELECT l.event_id AS eventId
  FROM competition_popularity_vote_logs l
  LEFT JOIN (
    SELECT event_id, MAX(to_seq) AS lastToSeq
    FROM competition_popularity_inspections
    WHERE mode = 'auto-batch'
    GROUP BY event_id
  ) i ON i.event_id = l.event_id
  GROUP BY l.event_id
  HAVING MAX(l.seq) > COALESCE(i.lastToSeq, 0)
     AND MAX(l.created_at) <= ?
  ORDER BY MAX(l.created_at) DESC
  LIMIT ${MAX_EVENTS_PER_TICK}`

function sweepEnabled(): boolean {
  const value = (process.env.NUXT_POPULARITY_INSPECTION_SWEEP ?? '').trim().toLowerCase()
  return value !== '0' && value !== 'false' && value !== 'off'
}

export default defineNitroPlugin((nitroApp) => {
  if (!sweepEnabled()) {
    // 关掉补扫不再等于「没有巡检」：投票请求里的票龄兜底（POPULARITY_MAX_PENDING_AGE_MS）
    // 仍会把超过 2 分钟没进过巡检的日志推上去。这里必须留一条明确告警，避免静默关停没人发现。
    console.warn(
      '[popularity-inspection-sweeper] 已按 NUXT_POPULARITY_INSPECTION_SWEEP 关闭：尾巴改由投票请求的票龄兜底接管，AI 巡检频率会显著下降'
    )
    return
  }

  let running = false
  const tick = () => {
    if (running) return
    running = true
    void (async () => {
      try {
        const config = insightConfigFromValues(useRuntimeConfig() as Record<string, unknown>)
        if (!config) return
        const client = useAppDatabase()
        const idleBefore = Date.now() - POPULARITY_TAIL_IDLE_MS
        const rows = client.sqlite.prepare(BACKLOG_SQL).all(idleBefore) as Array<{ eventId: string }>
        for (const row of rows) {
          const result = await sweepPopularityInspectionBacklog(client, row.eventId, config, {
            maxBatches: MAX_BATCHES_PER_TICK
          })
          if (result.batches > 0) {
            console.log(`[popularity-inspection-sweeper] event=${row.eventId} batches=${result.batches} inspected=${result.inspected} voided=${result.voided}`)
          }
        }
      } catch (error) {
        // 补扫失败不影响线上请求：下一轮重试。
        const message = error instanceof Error ? error.message : String(error)
        console.warn(`[popularity-inspection-sweeper] failed: ${message}`)
      } finally {
        running = false
      }
    })()
  }

  const bootTimer = setTimeout(tick, STARTUP_DELAY_MS)
  const intervalTimer = setInterval(tick, INTERVAL_MS)
  // 定时器不能拖住进程退出。
  bootTimer.unref?.()
  intervalTimer.unref?.()
  nitroApp.hooks.hook('close', () => {
    clearTimeout(bootTimer)
    clearInterval(intervalTimer)
  })
})
