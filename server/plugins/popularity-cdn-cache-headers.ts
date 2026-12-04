import { getQuery } from 'h3'

function applyPublicCdnHeaders(
  event: Parameters<typeof setResponseHeader>[0],
  cacheControl: string,
  cdnCacheControl: string
): void {
  setResponseHeader(event, 'Cache-Control', cacheControl)
  setResponseHeader(event, 'CDN-Cache-Control', cdnCacheControl)
  removeResponseHeader(event, 'Cloudflare-CDN-Cache-Control')
  removeResponseHeader(event, 'Surrogate-Control')
  removeResponseHeader(event, 'Edge-Control')
  removeResponseHeader(event, 'Pragma')
  removeResponseHeader(event, 'Expires')
}

function applyStrictNoStoreHeaders(event: Parameters<typeof setResponseHeader>[0]): void {
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  setResponseHeader(event, 'CDN-Cache-Control', 'no-store')
  setResponseHeader(event, 'Edge-Control', 'no-store')
  setResponseHeader(event, 'Pragma', 'no-cache')
}

export default defineNitroPlugin((nitroApp) => {
  // request-context 与 document-no-cache 中间件会默认给 HTML 与 /api/* 追加 no-store；
  // 在 beforeResponse 收口覆盖：无私人参数且未下发 Set-Cookie 的公共壳页面与 seed=1 接口放行公共短缓存；
  // 带私人票据的投票页强制收严为 no-store，严禁任何私人链接进入共享边缘缓存。
  nitroApp.hooks.hook('beforeResponse', (event) => {
    const method = (event.method || '').toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') return

    const pathname = getRequestURL(event).pathname.replace(/\/+$/, '') || '/'
    const query = getQuery(event)
    const hasPersonalParam = Boolean(query.vt || query.t)

    if (pathname === '/singer/popularity') {
      if (hasPersonalParam || event.node?.res?.statusCode !== 200 || getResponseHeader(event, 'set-cookie')) {
        applyStrictNoStoreHeaders(event)
        return
      }
      applyPublicCdnHeaders(
        event,
        'public, max-age=0, s-maxage=60, must-revalidate',
        'public, max-age=60, stale-while-revalidate=300'
      )
      return
    }

    if (event.node?.res?.statusCode !== 200) return
    if (getResponseHeader(event, 'set-cookie')) return

    if (pathname === '/api/public/competition/popularity/state' && query.seed === '1' && !hasPersonalParam && !query.d) {
      applyPublicCdnHeaders(
        event,
        'public, max-age=15, s-maxage=30',
        'public, max-age=30, stale-while-revalidate=120'
      )
    }
  })
})
