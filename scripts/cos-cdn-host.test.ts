import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

const ENV_KEYS = [
  'COS_BUCKET',
  'COS_REGION',
  'COS_SECRET_ID',
  'COS_SECRET_KEY',
  'COS_CDN_HOST',
  'COS_CDN_SIGNED',
  'COS_CDN_AUTH_KEY'
] as const

const BASE_ENV: Record<string, string> = {
  COS_BUCKET: 'demo-bucket-1250000000',
  COS_REGION: 'ap-shanghai',
  COS_SECRET_ID: 'secret-id',
  COS_SECRET_KEY: 'secret-key'
}

const OBJECT_KEY = 'competition/accompaniment/final-2/a/b.mp4'
const ENCODED_PATH = '/competition/accompaniment/final-2/a/b.mp4'

async function withCosEnv(extra: Record<string, string>, run: (config: any, api: any) => Promise<void> | void): Promise<void> {
  const saved = new Map<string, string | undefined>()
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  try {
    for (const key of ENV_KEYS) delete process.env[key]
    Object.assign(process.env, BASE_ENV, extra)
    const module = await import('../server/utils/cos-storage')
    const config = module.cosConfig()
    assert.ok(config, 'cosConfig() 应有值')
    await run(config, module)
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('未配 COS_CDN_HOST 时读地址直连 COS 源站并带签名', async () => {
  await withCosEnv({}, (config, api) => {
    assert.equal(config.cdnHost, null)
    assert.equal(config.cdnSignMode, 'cos')
    const url = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(url.host, 'demo-bucket-1250000000.cos.ap-shanghai.myqcloud.com')
    assert.ok(url.searchParams.get('q-signature'), '应带 COS 签名')
    assert.equal(url.searchParams.get('response-content-type'), 'audio/mp4')
  })
})

test('COS_CDN_SIGNED=cos 时换 CDN 域名并保留 COS 签名', async () => {
  await withCosEnv({ COS_CDN_HOST: 'https://cdn.example.com/' }, (config, api) => {
    assert.equal(config.cdnHost, 'cdn.example.com')
    assert.equal(config.cdnSignMode, 'cos')
    const url = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(url.host, 'cdn.example.com')
    assert.equal(url.searchParams.get('q-header-list'), 'host')
    assert.match(url.searchParams.get('q-signature') ?? '', /^[0-9a-f]{40}$/)
  })
})

test('COS_CDN_SIGNED=none 时走 CDN 且不带任何鉴权参数', async () => {
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com', COS_CDN_SIGNED: '0' }, (config, api) => {
    assert.equal(config.cdnSignMode, 'none')
    const url = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(url.host, 'cdn.example.com')
    assert.equal(url.searchParams.get('q-signature'), null)
    assert.equal(url.searchParams.get('t'), null)
    assert.equal(url.searchParams.get('response-content-type'), 'audio/mp4')
    assert.equal(url.pathname, ENCODED_PATH)
  })
})

test('COS_CDN_SIGNED=cdnd 时生成 CDN TypeD 签名', async () => {
  const authKey = 'cdn-typed-fixture-key-not-a-secret'
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com', COS_CDN_SIGNED: 'cdnd', COS_CDN_AUTH_KEY: authKey }, (config, api) => {
    assert.equal(config.cdnSignMode, 'cdnd')
    assert.equal(config.cdnAuthKey, authKey)
    const url = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(url.host, 'cdn.example.com')
    assert.equal(url.pathname, ENCODED_PATH)
    assert.equal(url.searchParams.get('q-signature'), null, 'TypeD 模式不应混入 COS 签名')
    const t = url.searchParams.get('t') ?? ''
    const sign = url.searchParams.get('sign') ?? ''
    assert.match(t, /^\d{10}$/, 't 是十进制秒级时间戳')
    assert.equal(sign, createHash('md5').update(`${authKey}${ENCODED_PATH}${t}`).digest('hex'))
    assert.ok(Number(t) > Math.floor(Date.now() / 1000), '过期时间应在将来')
    // 过期时间对齐到 15 分钟窗口，同一窗口内两次生成必须完全一致，否则 CDN 缓存全 Miss
    assert.equal(api.presignCosGet(config, OBJECT_KEY), api.presignCosGet(config, OBJECT_KEY))
    assert.equal(Number(t) % 900, 0)
  })
})

test('cdnd 模式缺 COS_CDN_AUTH_KEY 时退回不带签名', async () => {
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com', COS_CDN_SIGNED: 'cdnd' }, (config, api) => {
    assert.equal(config.cdnAuthKey, null)
    const url = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(url.searchParams.get('sign'), null)
    assert.equal(url.searchParams.get('q-signature'), null)
  })
})

test('服务端自读地址钉死 COS 源站，即使全站已切 CDN', async () => {
  const authKey = 'cdn-typed-fixture-key-not-a-secret'
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com', COS_CDN_SIGNED: 'cdnd', COS_CDN_AUTH_KEY: authKey }, (config, api) => {
    const browserUrl = new URL(api.presignCosGet(config, OBJECT_KEY))
    assert.equal(browserUrl.host, 'cdn.example.com', '浏览器地址走 CDN')
    const internalUrl = new URL(api.presignCosGetInternal(config, OBJECT_KEY, 600, 'video/mp4'))
    assert.equal(internalUrl.host, 'demo-bucket-1250000000.cos.ap-shanghai.myqcloud.com', '服务端取源必须回源站内网')
    assert.equal(internalUrl.pathname, ENCODED_PATH)
    assert.equal(internalUrl.searchParams.get('response-content-type'), 'video/mp4')
    assert.ok(internalUrl.searchParams.get('q-signature'), '回源站仍要 COS 签名，桶是私有读')
    assert.equal(internalUrl.searchParams.get('sign'), null, '不应混入 CDN TypeD 参数')
  })
})

test('直传 PUT 始终走 COS 源站，不受 CDN 域名影响', async () => {
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com' }, (config, api) => {
    const url = new URL(api.presignCosPut(config, OBJECT_KEY))
    assert.equal(url.host, 'demo-bucket-1250000000.cos.ap-shanghai.myqcloud.com')
    assert.ok(url.searchParams.get('q-signature'))
  })
})
