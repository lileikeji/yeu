import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_VISUAL_VOTE_SLOTS,
  buildVoteSlots,
  computeRankBarScale,
  computeStaggerDelayMs
} from '../app/utils/popularity-motion'

test('单票模式与超过上限的多票模式返回空票槽数组', () => {
  assert.deepEqual(
    buildVoteSlots({
      votesPerVoter: 1,
      maxVotesPerVoter: 1,
      votesUsed: 0,
      bonusVotes: 0,
      wechatVerified: false
    }),
    []
  )

  assert.deepEqual(
    buildVoteSlots({
      votesPerVoter: MAX_VISUAL_VOTE_SLOTS + 1,
      maxVotesPerVoter: MAX_VISUAL_VOTE_SLOTS + 1,
      votesUsed: 2,
      bonusVotes: 0,
      wechatVerified: false
    }),
    []
  )
})

test('普通多票模式正确区分已投票槽与可用票槽', () => {
  const slots = buildVoteSlots({
    votesPerVoter: 3,
    maxVotesPerVoter: 3,
    votesUsed: 1,
    bonusVotes: 0,
    wechatVerified: false
  })
  assert.deepEqual(slots, [
    { index: 0, kind: 'base', state: 'used' },
    { index: 1, kind: 'base', state: 'available' },
    { index: 2, kind: 'base', state: 'available' }
  ])
})

test('混合模式未微信核验时渲染 locked 加票槽，核验后解锁为可用/已用', () => {
  const unverified = buildVoteSlots({
    votesPerVoter: 2,
    maxVotesPerVoter: 4,
    votesUsed: 2,
    bonusVotes: 2,
    wechatVerified: false
  })
  assert.deepEqual(unverified, [
    { index: 0, kind: 'base', state: 'used' },
    { index: 1, kind: 'base', state: 'used' },
    { index: 2, kind: 'bonus', state: 'locked' },
    { index: 3, kind: 'bonus', state: 'locked' }
  ])

  const verified = buildVoteSlots({
    votesPerVoter: 4,
    maxVotesPerVoter: 4,
    votesUsed: 3,
    bonusVotes: 2,
    wechatVerified: true
  })
  assert.deepEqual(verified, [
    { index: 0, kind: 'base', state: 'used' },
    { index: 1, kind: 'base', state: 'used' },
    { index: 2, kind: 'bonus', state: 'used' },
    { index: 3, kind: 'bonus', state: 'available' }
  ])
})

test('非法数值输入在 buildVoteSlots 中不会溢出或抛错', () => {
  const slots = buildVoteSlots({
    votesPerVoter: 3,
    maxVotesPerVoter: 3,
    votesUsed: 99,
    bonusVotes: -2,
    wechatVerified: false
  })
  assert.equal(slots.length, 3)
  assert.equal(slots.every(slot => slot.state === 'used'), true)
})

test('computeStaggerDelayMs 保持单调递增、负数容错且严格封顶', () => {
  assert.equal(computeStaggerDelayMs(-3, -1), 0)
  assert.equal(computeStaggerDelayMs(0, 0), 0)
  assert.equal(computeStaggerDelayMs(0, 1), 36)
  assert.equal(computeStaggerDelayMs(1, 0), 55)
  assert.equal(computeStaggerDelayMs(1, 2), 127)
  assert.equal(computeStaggerDelayMs(10, 10), 360)
  assert.equal(computeStaggerDelayMs(2, 1, { groupStepMs: 40, itemStepMs: 20, maxDelayMs: 90 }), 90)
})

test('computeRankBarScale 覆盖零票、领跑者、保底值与异常输入', () => {
  assert.equal(computeRankBarScale(0, 100), 0)
  assert.equal(computeRankBarScale(-5, 100), 0)
  assert.equal(computeRankBarScale(10, 0), 0)
  assert.equal(computeRankBarScale(Number.NaN, 100), 0)
  assert.equal(computeRankBarScale(100, Number.POSITIVE_INFINITY), 0)
  assert.equal(computeRankBarScale(100, 100), 1)
  assert.equal(computeRankBarScale(150, 100), 1)
  assert.equal(computeRankBarScale(1, 1000), 0.08)
  assert.equal(computeRankBarScale(50, 100), 0.5)
})
