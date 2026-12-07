import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  clearWechatFansCacheForTests,
  getWechatFansTotal,
  parseWechatFansTotal
} from '../server/modules/wechat/account-stats'
import { clearWechatShareCachesForTests } from '../server/modules/wechat/share'

const originalFetch = globalThis.fetch

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function stubFetch(handler: (url: string) => Response) {
  const calls: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    calls.push(url)
    return handler(url)
  }) as typeof fetch
  return calls
}

test.afterEach(() => {
  globalThis.fetch = originalFetch
  clearWechatShareCachesForTests()
  clearWechatFansCacheForTests()
})

test('parseWechatFansTotal reads total (not the 10000-capped count) and rejects upstream errors', () => {
  assert.equal(parseWechatFansTotal({ total: 4321, count: 4321 }), 4321)
  assert.equal(parseWechatFansTotal({ total: 65000, count: 10000 }), 65000)
  assert.throws(() => parseWechatFansTotal({ errcode: 48001, errmsg: 'api unauthorized' }), /公众号粉丝数暂时不可用/)
  assert.throws(() => parseWechatFansTotal({ total: -1 }), /公众号粉丝数暂时不可用/)
  assert.throws(() => parseWechatFansTotal({}), /公众号粉丝数暂时不可用/)
})

test('getWechatFansTotal reuses the shared access token and caches the fans total for 5 minutes', async () => {
  const calls = stubFetch((url) => {
    if (url.includes('/cgi-bin/token')) {
      return jsonResponse({ access_token: 'token-a', expires_in: 7200 })
    }
    if (url.includes('/cgi-bin/user/get')) {
      assert.match(url, /access_token=token-a/)
      return jsonResponse({ total: 2150, count: 2150 })
    }
    throw new Error(`unexpected url ${url}`)
  })

  const first = await getWechatFansTotal({ appId: 'wx-primary', appSecret: 'secret-a', now: 1_000_000 })
  assert.equal(first.total, 2150)
  assert.equal(first.fetchedAt, 1_000_000)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/token')).length, 1)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/user/get')).length, 1)

  const second = await getWechatFansTotal({ appId: 'wx-primary', appSecret: 'secret-a', now: 1_000_000 + 60_000 })
  assert.equal(second.total, 2150)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/user/get')).length, 1, '5 分钟内不得重复请求微信')

  const afterTtl = await getWechatFansTotal({ appId: 'wx-primary', appSecret: 'secret-a', now: 1_000_000 + 6 * 60_000 })
  assert.equal(afterTtl.total, 2150)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/user/get')).length, 2)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/token')).length, 1, 'token 仍有效，不能重取')
})

test('getWechatFansTotal retries once with a fresh token when WeChat reports it invalid', async () => {
  let tokenRound = 0
  const calls = stubFetch((url) => {
    if (url.includes('/cgi-bin/token')) {
      tokenRound += 1
      return jsonResponse({ access_token: `token-${tokenRound}`, expires_in: 7200 })
    }
    if (url.includes('/cgi-bin/user/get')) {
      if (url.includes('access_token=token-1')) {
        return jsonResponse({ errcode: 40001, errmsg: 'invalid credential' })
      }
      assert.match(url, /access_token=token-2/)
      return jsonResponse({ total: 88, count: 88 })
    }
    throw new Error(`unexpected url ${url}`)
  })

  const summary = await getWechatFansTotal({ appId: 'wx-alt', appSecret: 'secret-b' })
  assert.equal(summary.total, 88)
  assert.equal(calls.filter(url => url.includes('/cgi-bin/token')).length, 2)
})

test('admin fans endpoint stays behind the admin session and never leaks the app secret', () => {
  const endpoint = readFileSync(
    resolve('server/api/admin/competition/popularity/wechat-fans.get.ts'),
    'utf8'
  )
  const stats = readFileSync(resolve('server/modules/wechat/account-stats.ts'), 'utf8')
  const share = readFileSync(resolve('server/modules/wechat/share.ts'), 'utf8')
  const panel = readFileSync(
    resolve('app/components/admin/CompetitionPopularityVisitsPanel.vue'),
    'utf8'
  )

  assert.match(endpoint, /useAdminRequest\(event\)/)
  assert.doesNotMatch(endpoint, /(?:appId|appSecret):\s*(?:appId|appSecret)\b/)
  assert.match(endpoint, /appIdHint: appId \? maskAppId\(appId\)/)
  assert.match(endpoint, /configured: false|configured\)/)
  assert.match(stats, /export async function getWechatFansTotal/)
  assert.match(stats, /TOKEN_INVALID_CODES/)
  assert.match(stats, /invalidateWechatAccessToken/)
  assert.match(share, /export async function getWechatAccessToken/)
  assert.match(share, /const tokenCache = new Map<string, CachedCredential>\(\)/)
  assert.match(share, /export function invalidateWechatAccessToken/)
  assert.match(panel, /\/api\/admin\/competition\/popularity\/wechat-fans/)
  assert.match(panel, /公众号粉丝总数/)
})
