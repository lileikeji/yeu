import assert from 'node:assert/strict'
import { test } from 'node:test'

const ENV_KEYS = ['COS_BUCKET', 'COS_REGION', 'COS_SECRET_ID', 'COS_SECRET_KEY', 'COS_CDN_HOST', 'COS_CDN_SIGNED'] as const

const BASE_ENV: Record<string, string> = {
  COS_BUCKET: 'demo-bucket-1250000000',
  COS_REGION: 'ap-shanghai',
  COS_SECRET_ID: 'secret-id',
  COS_SECRET_KEY: 'secret-key'
}

async function withCosEnv(extra: Record<string, string>, run: () => Promise<void> | void): Promise<void> {
  const saved = new Map<string, string | undefined>()
  for (const key of ENV_KEYS) saved.set(key, process.env[key])
  try {
    for (const key of ENV_KEYS) delete process.env[key]
    Object.assign(process.env, BASE_ENV, extra)
    const { cosConfig, presignCosGet, presignCosPut } = await import('../server/utils/cos-storage')
    const config = cosConfig()
    assert.ok(config, 'cosConfig() 应有值')
    await run(config, presignCosGet, presignCosPut)
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('未配 COS_CDN_HOST 时读地址直连 COS 源站并带签名', async () => {
  await withCosEnv({}, (config, presignCosGet) => {
    assert.equal(config.cdnHost, null)
    const url = new URL(presignCosGet(config, 'competition/accompaniment/final-2/a/b.mp4'))
    assert.equal(url.host, 'demo-bucket-1250000000.cos.ap-shanghai.myqcloud.com')
    assert.ok(url.searchParams.get('q-signature'), '应带 COS 签名')
    assert.equal(url.searchParams.get('response-content-type'), 'audio/mp4')
  })
})

test('配了 COS_CDN_HOST 时读地址换成 CDN 域名且仍带签名', async () => {
  await withCosEnv({ COS_CDN_HOST: 'https://cdn.example.com/' }, (config, presignCosGet) => {
    assert.equal(config.cdnHost, 'cdn.example.com')
    assert.equal(config.cdnSigned, true)
    const url = new URL(presignCosGet(config, 'competition/accompaniment/final-2/a/b.mp4'))
    assert.equal(url.host, 'cdn.example.com')
    assert.ok(url.searchParams.get('q-signature'), '带签名的 CDN 模式仍应保留 COS 签名')
    // 签名里的 host 必须和请求 host 一致，否则 CDN 回源会被 COS 判 SignatureDoesNotMatch
    assert.equal(url.searchParams.get('q-header-list'), 'host')
    assert.match(url.searchParams.get('q-signature') ?? '', /^[0-9a-f]{40}$/)
  })
})

test('COS_CDN_SIGNED=0 时读地址走 CDN 且不带 COS 签名', async () => {
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com', COS_CDN_SIGNED: '0' }, (config, presignCosGet) => {
    assert.equal(config.cdnSigned, false)
    const url = new URL(presignCosGet(config, 'competition/accompaniment/final-2/a/b.mp4'))
    assert.equal(url.host, 'cdn.example.com')
    assert.equal(url.searchParams.get('q-signature'), null)
    assert.equal(url.searchParams.get('q-ak'), null)
    assert.equal(url.searchParams.get('response-content-type'), 'audio/mp4')
    assert.equal(url.pathname, '/competition/accompaniment/final-2/a/b.mp4')
  })
})

test('直传 PUT 始终走 COS 源站，不受 CDN 域名影响', async () => {
  await withCosEnv({ COS_CDN_HOST: 'cdn.example.com' }, (config, _presignCosGet, presignCosPut) => {
    const url = new URL(presignCosPut(config, 'competition/accompaniment/final-2/a/b.mp4'))
    assert.equal(url.host, 'demo-bucket-1250000000.cos.ap-shanghai.myqcloud.com')
    assert.ok(url.searchParams.get('q-signature'))
  })
})
