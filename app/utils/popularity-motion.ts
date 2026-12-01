export type VoteSlotKind = 'base' | 'bonus'
export type VoteSlotState = 'used' | 'available' | 'locked'

export interface VoteSlotItem {
  readonly index: number
  readonly kind: VoteSlotKind
  readonly state: VoteSlotState
}

export interface BuildVoteSlotsInput {
  votesPerVoter: number
  maxVotesPerVoter: number
  votesUsed: number
  bonusVotes: number
  wechatVerified: boolean
}

export interface StaggerDelayOptions {
  groupStepMs?: number
  itemStepMs?: number
  maxDelayMs?: number
}

export const MAX_VISUAL_VOTE_SLOTS = 12

function toNonNegativeInt(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

/**
 * 生成票数进度胶囊槽位列表：
 * - 单票（totalMax <= 1）或超大票数（> MAX_VISUAL_VOTE_SLOTS）返回空数组，避免 UI 拥挤
 * - 混合模式下未核验时的加票区以 locked 态渲染，核验后按已用/可用展开
 */
export function buildVoteSlots(input: BuildVoteSlotsInput): VoteSlotItem[] {
  const votesPerVoter = toNonNegativeInt(input.votesPerVoter)
  const maxVotesPerVoter = toNonNegativeInt(input.maxVotesPerVoter)
  const totalMax = Math.max(1, maxVotesPerVoter, votesPerVoter)
  if (totalMax <= 1 || totalMax > MAX_VISUAL_VOTE_SLOTS) {
    return []
  }

  const unlocked = Math.min(totalMax, votesPerVoter)
  const used = Math.min(unlocked, toNonNegativeInt(input.votesUsed))
  const bonusCount = Math.min(totalMax, toNonNegativeInt(input.bonusVotes))
  const bonusStart = totalMax - bonusCount

  const slots: VoteSlotItem[] = []
  for (let index = 0; index < totalMax; index += 1) {
    const kind: VoteSlotKind = bonusCount > 0 && index >= bonusStart ? 'bonus' : 'base'
    let state: VoteSlotState
    if (index < used) {
      state = 'used'
    } else if (index < unlocked && (kind === 'base' || input.wechatVerified)) {
      state = 'available'
    } else if (index < unlocked) {
      state = 'available'
    } else {
      state = 'locked'
    }
    slots.push({ index, kind, state })
  }
  return slots
}

/**
 * 计算分组与卡片的错峰入场延迟（毫秒），上限封顶避免列表过长时尾部等待太久。
 */
export function computeStaggerDelayMs(
  groupIndex: number,
  itemIndex: number,
  options: StaggerDelayOptions = {}
): number {
  const groupStepMs = Math.max(0, toNonNegativeInt(options.groupStepMs ?? 55))
  const itemStepMs = Math.max(0, toNonNegativeInt(options.itemStepMs ?? 36))
  const maxDelayMs = Math.max(0, toNonNegativeInt(options.maxDelayMs ?? 360))
  const safeGroup = toNonNegativeInt(groupIndex)
  const safeItem = toNonNegativeInt(itemIndex)
  const raw = safeGroup * groupStepMs + safeItem * itemStepMs
  return Math.min(maxDelayMs, raw)
}

/**
 * 计算卡片内相对热度条的 scaleX 比例（[0, 1]）：
 * 零票或无领跑者返回 0；非零票数保底 0.08 以保持视觉可辨识度。
 */
export function computeRankBarScale(count: number, leaderCount: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(leaderCount)) return 0
  if (count <= 0 || leaderCount <= 0) return 0
  return Math.min(1, Math.max(0.08, count / leaderCount))
}
