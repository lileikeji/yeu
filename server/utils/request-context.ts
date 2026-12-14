import { randomUUID } from 'node:crypto'

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const NON_DOCUMENT_PREFIXES = [
  '/_nuxt/',
  '/__nuxt/',
  '/api/',
  '/uploads/'
] as const

export const BASE_SECURITY_HEADERS = {
  'Content-Security-Policy': [
    'default-src \'self\'',
    'base-uri \'self\'',
    'object-src \'none\'',
    'frame-ancestors \'none\'',
    'form-action \'self\'',
    // 'unsafe-eval' is required by the AMap WebGL renderer, which compiles
    // shader programs from strings. It must be present site-wide, not only on
    // /map: CSP is fixed by the document response, and a client-side
    // navigation to /map issues no document request, so the map would inherit
    // the previous page's policy and fail with
    // "Module.WebGLRender is not a constructor" and a 0x0 canvas.
    'script-src \'self\' \'unsafe-inline\' \'unsafe-eval\' https://res.wx.qq.com https://*.amap.com https://*.autonavi.com https://*.map.baidu.com',
    'style-src \'self\' \'unsafe-inline\' https://*.amap.com https://*.autonavi.com https://*.map.baidu.com',
    'img-src \'self\' data: blob: https:',
    // 伴奏存在对象存储（COS）上，<audio> 直接播跨站地址；没有 media-src 时
    // 会回落到 default-src 'self'，Chrome 报「Media load rejected by URL safety check」。
    'media-src \'self\' blob: https:',
    'font-src \'self\' data:',
    'connect-src \'self\' https: wss:',
    'worker-src \'self\' blob:',
    'manifest-src \'self\'',
    'frame-src \'self\' https://map.baidu.com https://www.720yun.com'
  ].join('; '),
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-site'
} as const

export function isCampus3dPath(pathname?: string): boolean {
  return pathname === '/campus-3d' || Boolean(pathname?.startsWith('/campus-3d/'))
}

/**
 * Production HTTPS sites get upgrade-insecure-requests so mixed-content subresource
 * loads are upgraded. Dev/HTTP stays on the base policy to avoid breaking localhost.
 *
 * The policy is intentionally identical for every path. A route-specific CSP
 * cannot work in a single-page app: the browser applies the policy from the
 * document response, and client-side navigation issues no new document request.
 * Only the isolated static /campus-3d/ iframe document allows same-origin framing.
 */
export function resolveSecurityHeaders(options: {
  nodeEnv?: string
  siteUrl?: string
  /** Accepted for call-site compatibility; only /campus-3d/ relaxes framing to same-origin. */
  pathname?: string
} = {}): Record<string, string> {
  const headers: Record<string, string> = { ...BASE_SECURITY_HEADERS }
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV
  const siteUrl = options.siteUrl ?? process.env.NUXT_PUBLIC_SITE_URL ?? ''
  let contentSecurityPolicy = BASE_SECURITY_HEADERS['Content-Security-Policy']
  if (isCampus3dPath(options.pathname)) {
    headers['X-Frame-Options'] = 'SAMEORIGIN'
    contentSecurityPolicy = contentSecurityPolicy.replace(
      'frame-ancestors \'none\'',
      'frame-ancestors \'self\''
    )
  }
  const productionHttps = nodeEnv === 'production' && /^https:\/\//i.test(siteUrl.trim())
  if (productionHttps) {
    contentSecurityPolicy += '; upgrade-insecure-requests'
    // HSTS only when the public site URL is HTTPS (opt-in via env / deploy).
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
  }
  headers['Content-Security-Policy'] = contentSecurityPolicy
  return headers
}

export interface RequestLogEntry {
  event: 'http_request'
  timestamp: string
  requestId: string
  method: string
  route: string
  statusCode: number
  durationMs: number
  errorCode: string | null
  aborted: boolean
}

export function normalizeIncomingRequestId(value: string | undefined | null): string | null {
  if (!value || !REQUEST_ID_PATTERN.test(value)) return null
  return value
}

export function resolveRequestId(
  value: string | undefined | null,
  create: () => string = randomUUID
): string {
  return normalizeIncomingRequestId(value) ?? create()
}

// Keep no-store for removed legacy /api/auth/* probes and all admin/auth paths.
export function shouldDisableCache(method: string, pathname: string): boolean {
  const normalizedMethod = method.toUpperCase()
  if (!SAFE_METHODS.has(normalizedMethod)) return true
  if (pathname === '/api' || pathname.startsWith('/api/')) return true
  return pathname === '/api/admin'
    || pathname.startsWith('/api/admin/')
    || pathname === '/api/auth'
    || pathname.startsWith('/api/auth/')
    || pathname === '/api/me'
    || pathname.startsWith('/api/me/')
    || pathname === '/api/chat'
    || pathname.startsWith('/api/chat/')
    || pathname === '/api/public/track'
    || pathname.startsWith('/api/public/track/')
    || pathname === '/api/public/feedback'
    || pathname.startsWith('/api/public/feedback/')
}

export function shouldDisableDocumentCache(
  method: string,
  pathname: string,
  accept = '',
  fetchDestination = ''
): boolean {
  const normalizedMethod = method.toUpperCase()
  if (normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD') return false
  if (NON_DOCUMENT_PREFIXES.some(prefix => pathname.startsWith(prefix))) return false
  if (fetchDestination.toLowerCase() === 'document') return true
  return accept.toLowerCase().includes('text/html')
}

export function requestLoggingEnabled(
  nodeEnv = process.env.NODE_ENV,
  configured = process.env.NUXT_REQUEST_LOGGING
): boolean {
  if (configured === 'true') return true
  if (configured === 'false') return false
  return nodeEnv === 'production'
}

export function createRequestLogEntry(input: {
  requestId: string
  method: string
  pathname: string
  statusCode: number
  durationMs: number
  aborted?: boolean
  now?: number
}): RequestLogEntry {
  const statusCode = Number.isInteger(input.statusCode) && input.statusCode >= 100
    ? input.statusCode
    : 500
  return {
    event: 'http_request',
    timestamp: new Date(input.now ?? Date.now()).toISOString(),
    requestId: input.requestId,
    method: input.method.toUpperCase(),
    route: input.pathname,
    statusCode,
    durationMs: Math.max(0, Math.round(input.durationMs * 10) / 10),
    errorCode: statusCode >= 400 ? ('HTTP_' + statusCode) : null,
    aborted: input.aborted === true
  }
}
