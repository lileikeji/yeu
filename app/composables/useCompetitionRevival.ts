import type { Ref } from 'vue'
import type { CompetitionRoundView } from '~~/shared/types'
import { adminFetch } from '~~/app/utils/admin-request'
import { apiErrorMessage } from './useCompetitionRoster'

export interface UseCompetitionRevivalOptions {
  activeRound: Readonly<Ref<CompetitionRoundView | null>>
  load: () => Promise<void>
  toast: ReturnType<typeof useToast>
}

/**
 * 复活裁定：默认按败者均分自动补位，但现场可能要看完加赛、听评委意见再定人，
 * 所以这里维护一份「本次要复活谁」的草稿，勾完点保存才写库。
 */
export function useCompetitionRevival(options: UseCompetitionRevivalOptions) {
  const { activeRound, load, toast } = options

  const revivalDraft = ref<string[]>([])
  const revivalSaving = ref(false)

  const revivalDirty = computed(() => {
    const candidates = activeRound.value?.revival?.candidates ?? []
    const saved = candidates.filter(candidate => candidate.revived).map(candidate => candidate.entryId)
    if (saved.length !== revivalDraft.value.length) return true
    return saved.some(entryId => !revivalDraft.value.includes(entryId))
  })

  /** 用服务端当前结果刷新草稿（切轮次、保存成功之后都要调）。 */
  function syncRevivalDraft(): void {
    const candidates = activeRound.value?.revival?.candidates ?? []
    revivalDraft.value = candidates.filter(candidate => candidate.revived).map(candidate => candidate.entryId)
  }

  function toggleRevivalPick(entryId: string): void {
    const slots = activeRound.value?.revival?.slots ?? 0
    if (revivalDraft.value.includes(entryId)) {
      revivalDraft.value = revivalDraft.value.filter(id => id !== entryId)
      return
    }
    if (revivalDraft.value.length >= slots) {
      toast.add({
        title: `只有 ${slots} 个复活名额`,
        description: '先取消一位，再勾选新的。',
        color: 'warning'
      })
      return
    }
    revivalDraft.value = [...revivalDraft.value, entryId]
  }

  async function saveRevivalPicks(): Promise<void> {
    const round = activeRound.value
    if (!round || revivalSaving.value) return
    revivalSaving.value = true
    try {
      await adminFetch(`/api/admin/competition/rounds/${round.key}/revival`, {
        method: 'PUT',
        body: { entryIds: revivalDraft.value }
      })
      await load()
      syncRevivalDraft()
      toast.add({
        title: '复活人选已保存',
        description: revivalDraft.value.length > 0
          ? `本轮复活 ${revivalDraft.value.length} 位，跟着各组胜者一起进下一轮`
          : '本轮没有复活选手',
        color: 'success'
      })
    } catch (error) {
      toast.add({ title: '保存失败', description: apiErrorMessage(error, '保存失败，请重试'), color: 'error' })
    } finally {
      revivalSaving.value = false
    }
  }

  return { revivalDraft, revivalSaving, revivalDirty, syncRevivalDraft, toggleRevivalPick, saveRevivalPicks }
}
