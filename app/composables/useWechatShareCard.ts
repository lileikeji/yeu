import { normalizeShareIconUrl, stripEphemeralShareParams } from '~~/shared/config/brand'
import { isWechatUserAgent } from '~/utils/browser-environment'

export type WechatSharePermissionState = 'unknown' | 'granted' | 'denied'

interface WechatShareCardInput {
  title: string
  description: string
  imageUrl: string
  link?: string
}

interface WechatShareSignature {
  appId: string
  nonceStr: string
  timestamp: number
  signature: string
  url: string
  jsApiList: string[]
}

interface WechatSharePayload {
  title: string
  desc?: string
  link: string
  imgUrl: string
  success?: () => void
  fail?: (error: unknown) => void
}

interface WechatJsSdk {
  config(input: {
    debug: boolean
    appId: string
    timestamp: number
    nonceStr: string
    signature: string
    jsApiList: string[]
  }): void
  ready(callback: () => void): void
  error?: (callback: (error: unknown) => void) => void
  updateAppMessageShareData?: (input: WechatSharePayload) => void
  updateTimelineShareData?: (input: WechatSharePayload) => void
  onMenuShareAppMessage?: (input: WechatSharePayload) => void
  onMenuShareTimeline?: (input: WechatSharePayload) => void
}

declare global {
  interface Window {
    wx?: WechatJsSdk
  }
}

let sdkPromise: Promise<WechatJsSdk> | null = null
let sdkConfigurationQueue: Promise<void> = Promise.resolve()
let configuredSignatureUrl: string | null = null
let queuedSignatureUrl: string | null = null
let queuedSignaturePromise: Promise<void> | null = null
let latestShareDataVersion = 0
const appMessagePermitted = ref<WechatSharePermissionState>('unknown')
const timelinePermitted = ref<WechatSharePermissionState>('unknown')
const reportedDiagnostics = new Set<string>()

const SDK_READY_TIMEOUT_MS = 8_000
const SIGNATURE_CACHE_TTL_MS = 10 * 60_000
const cachedSignatures = new Map<string, { value: WechatShareSignature, expiresAt: number }>()
const inflightSignatureRequests = new Map<string, Promise<WechatShareSignature>>()

function fetchWechatShareSignature(signedUrl: string): Promise<WechatShareSignature> {
  const cached = cachedSignatures.get(signedUrl)
  if (cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.value)
  const inflight = inflightSignatureRequests.get(signedUrl)
  if (inflight) return inflight

  const request = plainFetch<WechatShareSignature>('/api/public/wechat-share', {
    query: { url: signedUrl }
  }).then((signature) => {
    cachedSignatures.set(signedUrl, {
      value: signature,
      expiresAt: Date.now() + SIGNATURE_CACHE_TTL_MS
    })
    return signature
  }).finally(() => {
    if (inflightSignatureRequests.get(signedUrl) === request) {
      inflightSignatureRequests.delete(signedUrl)
    }
  })

  inflightSignatureRequests.set(signedUrl, request)
  return request
}

function describeWechatSdkError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string' && error.trim()) return new Error(error)
  if (error && typeof error === 'object') {
    const message = 'errMsg' in error && typeof error.errMsg === 'string'
      ? error.errMsg
      : 'message' in error && typeof error.message === 'string'
        ? error.message
        : ''
    if (message) return new Error(message)
  }
  return new Error('WeChat JS-SDK configuration failed')
}

function safeDiagnosticMessage(error: unknown): string {
  return describeWechatSdkError(error).message
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[a-f0-9]{24,}/gi, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160) || 'unknown error'
}

function reportWechatShareDiagnostic(
  stage: 'sdk_load' | 'signature' | 'wx_config' | 'share_data',
  status: 'success' | 'error',
  error?: unknown
): void {
  // 正常成功事件不再回源打点，避免开票高并发时产生数千次无意义诊断 POST。
  if (status === 'success') return
  const message = error ? safeDiagnosticMessage(error) : ''
  const key = `${stage}:${status}:${message}`
  if (reportedDiagnostics.has(key)) return
  reportedDiagnostics.add(key)

  void plainFetch<{ ok: boolean }>('/api/public/wechat-share/report', {
    method: 'POST',
    body: {
      stage,
      status,
      message: message || undefined,
      platform: /iP(?:hone|ad|od)/i.test(navigator.userAgent) ? 'ios' : 'android',
      path: window.location.pathname
    }
  }).catch(() => undefined)
}

function loadWechatJsSdk(): Promise<WechatJsSdk> {
  if (window.wx
    && typeof window.wx.config === 'function'
    && typeof window.wx.ready === 'function') {
    return Promise.resolve(window.wx)
  }
  if (sdkPromise) return sdkPromise

  const loading = new Promise<WechatJsSdk>((resolve, reject) => {
    const script = document.createElement('script')
    const timeout = window.setTimeout(() => reject(new Error('WeChat JS-SDK load timeout')), 10_000)
    script.src = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js'
    script.async = true
    script.dataset.yeuWechatSdk = 'true'
    script.addEventListener('load', () => {
      window.clearTimeout(timeout)
      if (window.wx
        && typeof window.wx.config === 'function'
        && typeof window.wx.ready === 'function') {
        resolve(window.wx)
      } else reject(new Error('WeChat JS-SDK unavailable'))
    }, { once: true })
    script.addEventListener('error', () => {
      window.clearTimeout(timeout)
      reject(new Error('WeChat JS-SDK load failed'))
    }, { once: true })
    document.head.append(script)
  }).catch((error) => {
    sdkPromise = null
    throw error
  })
  sdkPromise = loading
  return loading
}

function sdkReady(sdk: WechatJsSdk, signature: WechatShareSignature): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const timeout = window.setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('WeChat JS-SDK ready timeout'))
    }, SDK_READY_TIMEOUT_MS)
    const finish = (error?: unknown) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      if (error) reject(describeWechatSdkError(error))
      else resolve()
    }

    // Register callbacks before config. Older embedded WebViews can dispatch
    // the first ready/error event immediately after config and otherwise drop
    // the share configuration before the page has a chance to subscribe.
    try {
      sdk.ready(() => finish())
      sdk.error?.(error => finish(error))
      sdk.config({
        debug: false,
        appId: signature.appId,
        timestamp: signature.timestamp,
        nonceStr: signature.nonceStr,
        signature: signature.signature,
        jsApiList: signature.jsApiList
      })
    } catch (error) {
      finish(error)
    }
  })
}

function queueSdkConfiguration(sdk: WechatJsSdk, signature: WechatShareSignature): Promise<void> {
  // iOS validates the original WebView URL while Android validates the current
  // SPA URL. Android therefore needs another config call after a route change.
  if (configuredSignatureUrl === signature.url) return Promise.resolve()
  if (queuedSignatureUrl === signature.url && queuedSignaturePromise) return queuedSignaturePromise

  const task = sdkConfigurationQueue.then(async () => {
    if (configuredSignatureUrl === signature.url) return
    await sdkReady(sdk, signature)
    configuredSignatureUrl = signature.url
  })
  const trackedTask = task.finally(() => {
    if (queuedSignatureUrl === signature.url) {
      queuedSignatureUrl = null
      queuedSignaturePromise = null
    }
  })
  queuedSignatureUrl = signature.url
  queuedSignaturePromise = trackedTask
  // Keep the queue alive after an individual page/configuration failure so a
  // later route can retry instead of inheriting a rejected promise forever.
  sdkConfigurationQueue = task.catch(() => undefined)
  return trackedTask
}

/**
 * iOS keeps validating the URL that originally loaded the WebView after an SPA
 * route change. Android validates the current address. Signing the entry URL
 * on both platforms makes Android silently degrade to a plain link.
 */
let entryPageUrl: string | null = null

function entryUrl(): string {
  if (entryPageUrl) return entryPageUrl
  const url = new URL(window.location.href)
  url.hash = ''
  entryPageUrl = url.toString()
  return entryPageUrl
}

export function captureWechatEntryUrl(): string | null {
  if (!import.meta.client || typeof window === 'undefined') return null
  return entryUrl()
}

if (import.meta.client && typeof window !== 'undefined') {
  captureWechatEntryUrl()
}

function currentPageUrl(): string {
  const url = new URL(window.location.href)
  url.hash = ''
  return url.toString()
}

function signingPageUrl(userAgent: string): string {
  return /iP(?:hone|ad|od)/i.test(userAgent) ? entryUrl() : currentPageUrl()
}

function shareUrl(rawUrl: string): string {
  return stripEphemeralShareParams(rawUrl, window.location.origin)
}

function dispatchWechatShareHook(
  register: ((input: WechatSharePayload) => void) | undefined,
  payload: WechatSharePayload,
  permissionRef: Ref<WechatSharePermissionState>
): Promise<void> {
  if (typeof register !== 'function') return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(finish, 400)
    try {
      register({
        ...payload,
        success: () => {
          permissionRef.value = 'granted'
          reportWechatShareDiagnostic('share_data', 'success')
          finish()
        },
        fail: (error) => {
          permissionRef.value = 'denied'
          reportWechatShareDiagnostic('share_data', 'error', error)
          finish()
        }
      })
    } catch (error) {
      permissionRef.value = 'denied'
      reportWechatShareDiagnostic('share_data', 'error', error)
      finish()
    }
  })
}

export function useWechatShareCard() {
  async function configureWechatShare(input: WechatShareCardInput): Promise<boolean> {
    if (!import.meta.client || !isWechatUserAgent(navigator.userAgent)) return false
    if (appMessagePermitted.value === 'denied' && timelinePermitted.value === 'denied') return false

    const shareVersion = ++latestShareDataVersion
    const signedUrl = signingPageUrl(navigator.userAgent)
    const shareLink = shareUrl(input.link || signedUrl)
    const imageUrl = normalizeShareIconUrl(input.imageUrl, window.location.origin)

    try {
      const signaturePromise = fetchWechatShareSignature(signedUrl).catch((error) => {
        reportWechatShareDiagnostic('signature', 'error', error)
        throw error
      })
      const sdkPromise = loadWechatJsSdk().catch((error) => {
        reportWechatShareDiagnostic('sdk_load', 'error', error)
        throw error
      })
      const [signature, sdk] = await Promise.all([signaturePromise, sdkPromise])
      // The server signs a normalized URL. A CDN may canonicalize the current
      // browser URL differently (for example, an explicit default port), so
      // do not reject a valid signature solely because the strings differ.
      const normalizedSignature = {
        ...signature,
        url: typeof signature.url === 'string' && signature.url
          ? signature.url
          : signedUrl
      }
      try {
        await queueSdkConfiguration(sdk, normalizedSignature)
        if (shareVersion !== latestShareDataVersion) return true
        reportWechatShareDiagnostic('wx_config', 'success')
      } catch (error) {
        reportWechatShareDiagnostic('wx_config', 'error', error)
        throw error
      }
      const payload: WechatSharePayload = {
        title: input.title.slice(0, 100),
        desc: input.description.slice(0, 160),
        link: shareLink,
        imgUrl: imageUrl
      }
      const appMsgTask = dispatchWechatShareHook(sdk.updateAppMessageShareData, payload, appMessagePermitted)
      const timelineTask = dispatchWechatShareHook(sdk.updateTimelineShareData, payload, timelinePermitted)
      // Older WeChat WebViews still expose only the legacy share hooks.
      sdk.onMenuShareAppMessage?.(payload)
      sdk.onMenuShareTimeline?.(payload)
      await Promise.all([appMsgTask, timelineTask])
      if (shareVersion !== latestShareDataVersion) return true
      return true
    } catch {
      return false
    }
  }

  return {
    configureWechatShare,
    appMessagePermitted: readonly(appMessagePermitted),
    timelinePermitted: readonly(timelinePermitted)
  }
}
