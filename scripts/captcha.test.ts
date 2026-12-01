import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createCaptchaChallenge,
  createCaptchaChallengeForTests,
  verifyCaptcha
} from '../server/utils/captcha'

test('captcha: 生成的光栅化 PNG SVG 不暴露明文字符，且包含合法 PNG 魔数', () => {
  const { captchaId, svg } = createCaptchaChallenge()
  assert.match(svg, /^<svg[^>]+><image[^>]+href="data:image\/png;base64,[A-Za-z0-9+/=]+"\/><\/svg>$/)
  assert.equal(svg.includes('<text'), false, 'SVG 中绝不能包含明文 <text> 元素')

  const match = /href="data:image\/png;base64,([^"]+)"/.exec(svg)
  assert.ok(match && match[1])
  const pngBytes = Buffer.from(match[1], 'base64')
  assert.deepEqual(pngBytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  assert.equal(pngBytes.readUInt32BE(16), 150)
  assert.equal(pngBytes.readUInt32BE(20), 44)
  assert.equal(verifyCaptcha(captchaId, '随便填'), false)
})

test('captcha: 正确答案一次性通过，重复使用失败，且 SVG 不含明文答案', () => {
  const answer = 'K7M9P'
  const { captchaId, svg } = createCaptchaChallengeForTests(answer)
  assert.equal(svg.includes(answer), false)
  assert.equal(svg.includes('<text'), false)
  assert.equal(verifyCaptcha(captchaId, answer), true)
  assert.equal(verifyCaptcha(captchaId, answer), false, 'one-shot: second use fails')
})

test('captcha: 未知 id、大小写不敏感与 scope 绑定防跨出口复用', () => {
  assert.equal(verifyCaptcha('nonexistent-id', 'AAAAA'), false)
  const { captchaId } = createCaptchaChallengeForTests('Q4X8N', { scope: 'ip-hash-a' })
  assert.equal(verifyCaptcha(captchaId, 'Q4X8N', { scope: 'ip-hash-b' }), false, '跨 scope 必须被拒')
  assert.equal(verifyCaptcha(captchaId, 'Q4X8N'), false, '缺少 scope 必须被拒')
  // 小写答案且同 scope 应通过
  assert.equal(verifyCaptcha(captchaId, 'q4x8n', { scope: 'ip-hash-a' }), true)
})
