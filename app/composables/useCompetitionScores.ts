import type {
  CompetitionDimension,
  CompetitionRoundKey,
  CompetitionRoundView,
  CompetitionSingerPublic
} from '~~/shared/types'
import { calculateCompetitionTotal, dimensionMaxOf } from '~~/shared/utils/competition'
import { adminFetch } from '~~/app/utils/admin-request'
import { apiErrorMessage } from './useCompetitionRoster'

export type CompetitionExportKind = 'detail' | 'summary' | 'advancing' | 'confirmed' | 'confirmed-plain' | 'songs'

/** 批量录分区里的一行：一位评委给当前选手各维度填的分。 */
export interface CompetitionBatchJudgeRow {
  judgeId: string
  judgeName: string
  /** 维度 key → 输入框里的字符串（空串表示没填）。 */
  cells: Record<string, string>
  comment: string
  /** 库里已经有这位评委给这位选手的评分（预填自数据库）。 */
  existing: boolean
}

export interface UseCompetitionScoresOptions {
  /** 当前轮次的维度定义（初赛 10 分制、复赛/决赛 20 分制）。 */
  dimensions: Ref<CompetitionDimension[]>
  /** 当前轮次每维满分。 */
  dimensionMax: Ref<number>
  load: () => Promise<void>
  toast: ReturnType<typeof useToast>
}

/**
 * 后台改分簇：把某位评委给某位选手的评分整份覆盖（不存在就补录），
 * 外加三种 CSV 导出（成绩明细 / 排名汇总 / 晋级名单）。
 *
 * 改完不需要手工刷新：接口直接回整份 payload，这里再拉一次，
 * 平均分、名次、晋级标记一起变。
 */
export function useCompetitionScores(options: UseCompetitionScoresOptions) {
  const { dimensions, dimensionMax, load, toast } = options

  const scoreEditorOpen = ref(false)
  const scoreEditorSinger = ref<CompetitionSingerPublic | null>(null)
  const scoreEditorJudgeId = ref('')
  const scoreEditorJudgeName = ref('')
  const scoreEditorRoundKey = ref<CompetitionRoundKey | ''>('')
  const scoreEditorIsNew = ref(true)
  const scoreDraft = ref<Record<string, string>>({})
  const scoreCommentDraft = ref('')
  const savingScore = ref(false)

  const scoreDraftNumbers = computed<Record<string, number>>(() => {
    const result: Record<string, number> = {}
    for (const dimension of dimensions.value) {
      const raw = Number(scoreDraft.value[dimension.key])
      result[dimension.key] = Number.isFinite(raw) ? raw : 0
    }
    return result
  })

  const scoreDraftTotal = computed(() =>
    calculateCompetitionTotal(dimensions.value, scoreDraftNumbers.value, dimensionMax.value)
  )

  const scoreDraftComplete = computed(() =>
    dimensions.value.every((dimension) => {
      const raw = Number(scoreDraft.value[dimension.key])
      const max = dimensionMaxOf(dimension, dimensionMax.value)
      return Number.isFinite(raw) && raw >= 0 && raw <= max && String(scoreDraft.value[dimension.key] ?? '') !== ''
    })
  )

  function openScoreEditor(
    round: CompetitionRoundView,
    singer: CompetitionSingerPublic,
    judgeId: string,
    judgeName: string
  ): void {
    const existing = round.scores.find(score => score.singerId === singer.id && score.judgeId === judgeId) ?? null
    const draft: Record<string, string> = {}
    for (const dimension of dimensions.value) {
      const saved = existing?.dimensions.find(item => item.key === dimension.key)?.score
      draft[dimension.key] = saved === undefined || saved === null ? '0' : String(saved)
    }
    scoreDraft.value = draft
    scoreCommentDraft.value = existing?.comment ?? ''
    scoreEditorSinger.value = singer
    scoreEditorJudgeId.value = judgeId
    scoreEditorJudgeName.value = judgeName
    scoreEditorRoundKey.value = round.key
    scoreEditorIsNew.value = existing === null
    scoreEditorOpen.value = true
  }

  function closeScoreEditor(): void {
    scoreEditorOpen.value = false
  }

  /**
   * 现场纸质评分录入：一位选手唱完，评委的条子收上来，一次把他整场的分录完。
   *
   * 行 = 本轮评委，列 = 各维度；空着的评委行不会提交（表示还没收到他的条）。
   */
  const batchEditorOpen = ref(false)
  const batchEditorRoundKey = ref<CompetitionRoundKey | ''>('')
  const batchRound = shallowRef<CompetitionRoundView | null>(null)
  const batchSingerId = ref('')
  const batchJudgeRows = ref<CompetitionBatchJudgeRow[]>([])
  const batchSaving = ref(false)

  function fillBatchJudgeRows(round: CompetitionRoundView, singerId: string): void {
    batchJudgeRows.value = round.judges.map((judge) => {
      const existing = round.scores.find(
        score => score.singerId === singerId && score.judgeId === judge.id
      ) ?? null
      const cells: Record<string, string> = {}
      for (const dimension of dimensions.value) {
        const saved = existing?.dimensions.find(item => item.key === dimension.key)?.score
        cells[dimension.key] = saved === undefined || saved === null ? '' : String(saved)
      }
      return {
        judgeId: judge.id,
        judgeName: judge.displayName,
        cells,
        comment: existing?.comment ?? '',
        existing: existing !== null
      }
    })
  }

  const batchEntries = computed(() =>
    (batchRound.value?.entries ?? []).slice().sort((left, right) => left.sortOrder - right.sortOrder)
  )

  const batchSingerIndex = computed(() =>
    batchEntries.value.findIndex(entry => entry.singer.id === batchSingerId.value)
  )

  function openBatchEditor(round: CompetitionRoundView, singerId?: string): void {
    const entries = round.entries.slice().sort((left, right) => left.sortOrder - right.sortOrder)
    const target = entries.find(entry => entry.singer.id === (singerId ?? batchSingerId.value)) ?? entries[0]
    batchEditorRoundKey.value = round.key
    batchRound.value = round
    batchSingerId.value = target?.singer.id ?? ''
    if (batchSingerId.value) fillBatchJudgeRows(round, batchSingerId.value)
    batchEditorOpen.value = true
  }

  /** 页面重新拉到 payload 后同步进来，保证预填值与刚存的分数一致。 */
  function syncBatchRound(round: CompetitionRoundView | null): void {
    if (!batchEditorOpen.value || !round || round.key !== batchEditorRoundKey.value) return
    batchRound.value = round
  }

  function switchBatchSinger(singerId: string): void {
    batchSingerId.value = singerId
    if (batchRound.value) fillBatchJudgeRows(batchRound.value, singerId)
  }

  /** 现场按出场顺序走：-1 回头重录，+1 录下一位。 */
  function stepBatchSinger(delta: number): void {
    const next = batchEntries.value[batchSingerIndex.value + delta]
    if (next) switchBatchSinger(next.singer.id)
  }

  function closeBatchEditor(): void {
    batchEditorOpen.value = false
  }

  function batchCellNumber(row: CompetitionBatchJudgeRow, key: string): number | null {
    const raw = String(row.cells[key] ?? '').trim()
    if (raw === '') return null
    const value = Number(raw)
    return Number.isFinite(value) ? value : null
  }

  function batchRowTotal(row: CompetitionBatchJudgeRow): number | null {
    const numbers: Record<string, number> = {}
    for (const dimension of dimensions.value) {
      const value = batchCellNumber(row, dimension.key)
      if (value === null) return null
      numbers[dimension.key] = value
    }
    return calculateCompetitionTotal(dimensions.value, numbers, dimensionMax.value)
  }

  function batchRowTotalText(row: CompetitionBatchJudgeRow): string {
    const total = batchRowTotal(row)
    return total === null ? '—' : total.toFixed(2)
  }

  /** 填了至少一个维度的评委行才算收到了他的条。 */
  const batchFilledRows = computed(() =>
    batchJudgeRows.value.filter(row =>
      dimensions.value.some(dimension => String(row.cells[dimension.key] ?? '').trim() !== '')
    )
  )

  const batchRowIssues = computed<string[]>(() => {
    const issues: string[] = []
    for (const row of batchFilledRows.value) {
      for (const dimension of dimensions.value) {
        const value = batchCellNumber(row, dimension.key)
        if (value === null) {
          issues.push(`「${row.judgeName}」的「${dimension.label}」还没填`)
          continue
        }
        const max = dimensionMaxOf(dimension, dimensionMax.value)
        if (value < 0 || value > max) {
          issues.push(`「${row.judgeName}」的「${dimension.label}」超出 0-${max}`)
        }
      }
    }
    return issues
  })

  /** 已填评委的均分预览，现场可以直接和纸上核对。 */
  const batchSingerPreview = computed(() => {
    const totals = batchFilledRows.value
      .map(row => batchRowTotal(row))
      .filter((total): total is number => total !== null)
    if (totals.length === 0) return null
    return {
      count: totals.length,
      average: totals.reduce((sum, value) => sum + value, 0) / totals.length
    }
  })

  async function saveBatchScores(advance = false): Promise<void> {
    if (!batchEditorRoundKey.value || !batchSingerId.value || batchSaving.value) return
    if (batchFilledRows.value.length === 0) {
      toast.add({ title: '还没有填任何评委的分数', color: 'warning', icon: 'i-lucide-triangle-alert' })
      return
    }
    if (batchRowIssues.value.length > 0) {
      toast.add({
        title: batchRowIssues.value[0]!,
        description: batchRowIssues.value.length > 1 ? `还有 ${batchRowIssues.value.length - 1} 处要补` : undefined,
        color: 'warning',
        icon: 'i-lucide-triangle-alert'
      })
      return
    }

    const singerName = batchEntries.value[batchSingerIndex.value]?.singer.name ?? ''
    const savedCount = batchFilledRows.value.length
    const nextEntry = advance ? batchEntries.value[batchSingerIndex.value + 1] : undefined

    batchSaving.value = true
    try {
      await adminFetch(`/api/admin/competition/rounds/${batchEditorRoundKey.value}/scores-batch`, {
        method: 'PUT',
        body: {
          rows: batchFilledRows.value.map(row => ({
            singerId: batchSingerId.value,
            judgeId: row.judgeId,
            scores: Object.fromEntries(
              dimensions.value.map(dimension => [dimension.key, batchCellNumber(row, dimension.key) ?? 0])
            ),
            comment: row.comment.trim()
          }))
        }
      })
      toast.add({
        title: `已录入 ${savedCount} 位评委的分`,
        description: singerName,
        color: 'success',
        icon: 'i-lucide-check'
      })
      await load()
      if (advance) {
        if (nextEntry) switchBatchSinger(nextEntry.singer.id)
        else closeBatchEditor()
      }
    } catch (error) {
      toast.add({
        title: apiErrorMessage(error, '批量录入失败，请重试'),
        color: 'error',
        icon: 'i-lucide-circle-alert'
      })
    } finally {
      batchSaving.value = false
    }
  }

  async function saveScoreEdit(): Promise<void> {
    if (!scoreEditorSinger.value || !scoreEditorRoundKey.value || savingScore.value) return
    if (!scoreDraftComplete.value) {
      toast.add({ title: '每个维度都要填 0-10 的分数', color: 'warning', icon: 'i-lucide-triangle-alert' })
      return
    }
    savingScore.value = true
    try {
      await adminFetch(`/api/admin/competition/rounds/${scoreEditorRoundKey.value}/scores`, {
        method: 'PUT',
        body: {
          singerId: scoreEditorSinger.value.id,
          judgeId: scoreEditorJudgeId.value,
          scores: scoreDraftNumbers.value,
          comment: scoreCommentDraft.value
        }
      })
      toast.add({
        title: `${scoreEditorIsNew.value ? '已补录' : '已修改'} ${scoreEditorSinger.value.name} · ${scoreEditorJudgeName.value}`,
        color: 'success',
        icon: 'i-lucide-check'
      })
      scoreEditorOpen.value = false
      await load()
    } catch (error) {
      toast.add({
        title: apiErrorMessage(error, '改分失败，请重试'),
        color: 'error',
        icon: 'i-lucide-circle-alert'
      })
    } finally {
      savingScore.value = false
    }
  }

  const exportingKind = ref<CompetitionExportKind | 'accompaniment' | 'accompaniment-original' | ''>('')

  /** 导出走浏览器原生下载：服务端带 content-disposition，cookie 会自动带上。 */
  function exportRound(round: CompetitionRoundView, kind: CompetitionExportKind): void {
    exportingKind.value = kind
    const link = document.createElement('a')
    link.href = `/api/admin/competition/rounds/${round.key}/export?kind=${kind}`
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => {
      exportingKind.value = ''
    }, 1200)
  }

  /** 导出复赛伴奏：一人一个文件夹的 zip，按出场顺序。 */
  /**
   * 伴奏包走对象存储直链下载：zip 先传到 COS，浏览器再从腾讯云边缘拉，
   * 不再受源站 3Mbps 出口限制。取不到直链时回落到原来的直连流式下载。
   */
  /* 打包进度：服务端在后台读 COS、拼 zip、再传回 COS，原件包要三十秒以上。 */
  const exportProgress = ref<{ done: number, total: number } | null>(null)

  function triggerDownload(url: string): void {
    const link = document.createElement('a')
    link.href = url
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  async function downloadAccompanimentZip(round: CompetitionRoundView, original: boolean): Promise<void> {
    exportingKind.value = original ? 'accompaniment-original' : 'accompaniment'
    exportProgress.value = null
    try {
      // 用原生 fetch：$fetch 的模板字面量路由推导在这里会触发 TS2321（路由联合类型过深）
      // adminFetch 会自动带上 CSRF 头（__Host-yeu_admin_csrf），裸 fetch 会被判 401/403
      const started = await adminFetch<{ jobId?: string, total?: number }>(
        `/api/admin/competition/rounds/${round.key}/accompaniment-job`,
        { method: 'POST', body: { original } }
      )
      if (!started.jobId) throw new Error('no jobId')
      exportProgress.value = { done: 0, total: started.total ?? 0 }

      // 决赛包要连视频一起打包（几百 MB），给它 15 分钟
      for (let attempt = 0; attempt < 900; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 1000))
        const job = await adminFetch<{ status: string, done: number, total: number, url?: string | null, message?: string | null }>(
          `/api/admin/competition/rounds/${round.key}/accompaniment-job`,
          { query: { jobId: started.jobId } }
        )
        exportProgress.value = { done: job.done, total: job.total }
        if (job.status === 'error') throw new Error(job.message || '打包失败')
        if (job.status === 'done') {
          if (!job.url) throw new Error('no url')
          triggerDownload(job.url)
          toast.add({
            title: original ? '原件包已开始下载' : '伴奏包已开始下载',
            description: '决赛包会把第二首背景视频一起打进去，体积可能几百 MB；走对象存储直链，速度取决于你的网络。',
            color: 'success'
          })
          return
        }
      }
      throw new Error('timeout')
    } catch (error) {
      toast.add({
        title: '打包没成功',
        description: error instanceof Error && error.message !== 'timeout'
          ? `再点一次试试：${error.message}`
          : '打包超过 15 分钟，再点一次；已经打好的那部分会直接复用。',
        color: 'warning'
      })
    } finally {
      exportProgress.value = null
      window.setTimeout(() => {
        exportingKind.value = ''
      }, 1500)
    }
  }

  async function exportAccompaniment(round: CompetitionRoundView): Promise<void> {
    if (exportingKind.value) return
    await downloadAccompanimentZip(round, false)
  }

  /** 导出选手当初上传的原件（m4a/wav 等），现场调音用 */
  async function exportOriginalAccompaniment(round: CompetitionRoundView): Promise<void> {
    if (exportingKind.value) return
    await downloadAccompanimentZip(round, true)
  }

  return {
    scoreEditorOpen,
    scoreEditorSinger,
    scoreEditorJudgeName,
    scoreDraft,
    scoreCommentDraft,
    savingScore,
    scoreDraftTotal,
    scoreDraftComplete,
    openScoreEditor,
    closeScoreEditor,
    saveScoreEdit,
    batchEditorOpen,
    batchSingerId,
    batchJudgeRows,
    batchEntries,
    batchSingerIndex,
    batchSaving,
    batchFilledRows,
    batchRowIssues,
    batchSingerPreview,
    openBatchEditor,
    syncBatchRound,
    switchBatchSinger,
    stepBatchSinger,
    closeBatchEditor,
    batchRowTotalText,
    saveBatchScores,
    exportingKind,
    exportProgress,
    exportRound,
    exportAccompaniment,
    exportOriginalAccompaniment
  }
}
