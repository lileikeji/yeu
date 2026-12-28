// https://nuxt.com/docs/api/configuration/nuxt-config
import { randomBytes } from 'node:crypto'
import { availableParallelism, totalmem } from 'node:os'
import { clientBundleIcons } from './shared/client-bundle-icons'
import { EDGE_ROUTE_BOOTSTRAP_SCRIPT } from './app/utils/edge-route-bootstrap'
import { THEME_BOOT_SCRIPT } from './app/utils/theme-mode'

const isDevelopment = process.env.NODE_ENV === 'development'

// 构建守卫：pnpm build、改名的 nuxt bin、npx、直接 node nuxt.mjs，最后都会加载
// 这份配置，所以这里是唯一绕不过去的位置。生产机 4 核 / 3.6G，同一份代码本机
// 105 秒、那边 40 分钟起且会 OOM（exit 137），期间同机 50+ 站点一起变慢。
if (process.env.ALLOW_LOW_SPEC_BUILD !== '1') {
  const cpus = availableParallelism()
  const memGiB = totalmem() / 1024 ** 3
  if (cpus < 8 || memGiB < 8) {
    throw new Error(
      `拒绝在这台机器上运行 Nuxt：${cpus} 核 / ${memGiB.toFixed(1)}G 内存（要求 ≥ 8 核 / 8G）。`
      + ' 不要在服务器上构建：本机 bash scripts/build-linux-artifact.sh 出制品，'
      + '服务器 bash /data/yeu-build/deploy-incoming.sh 只做校验与切换（35–90 秒）。'
      + ' 云端 CI 的构建阶段请设 ALLOW_LOW_SPEC_BUILD=1。',
    )
  }
}
// 公共出口坐标混淆 key：每次构建重新生成，经 vite define（client）与 nitro replace
// （server）注入同一常量 __GEO_CIPHER_KEY__（shared/utils/geo-obfuscation 的消费方）。
// 不走 runtimeConfig：请求上下文与 SSR 渲染两条取值路径会出现 key 不一致。
const geoCipherKey = randomBytes(24).toString('hex')
const serviceWorkerBuildId = String(
  process.env.GIT_COMMIT_SHA
  || process.env.NUXT_PUBLIC_BUILD_ID
  || `build-${Date.now().toString(36)}`
).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24)
const pwaBootstrapNoCacheHeaders = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Surrogate-Control': 'no-store',
  'Pragma': 'no-cache',
  'Expires': '0'
}

const devServiceWorkerCleanupScript = isDevelopment
  ? [{
      key: 'yeu-dev-service-worker-cleanup',
      innerHTML: `(() => {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistrations().then(async (registrations) => {
    if (!registrations.length) return;
    const removed = (await Promise.all(registrations.map(registration => registration.unregister()))).some(Boolean);
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(key => caches.delete(key)));
    }
    if (removed && navigator.serviceWorker.controller) location.reload();
  }).catch(() => {});
})();`,
      tagPosition: 'head' as const
    }]
  : []

export default defineNuxtConfig({
  // Nuxt 默认给服务端产物生成 sourcemap（@nuxt/schema 的 sourcemap.server 默认 true）。
  // 代价是本机冷构建多约 7 秒、.nuxt/dist/server 从 6MB 涨到 31MB，而线上排错
  // 用 .output 里的行号加 release 对应 commit 已足够。构建速度与发布包体积优先。
  sourcemap: {
    server: false
  },
  modules: [
    '@nuxt/eslint',
    '@nuxt/ui',
    ...(!isDevelopment ? ['@vite-pwa/nuxt'] : [])
  ],
  devtools: {
    enabled: false
  },
  app: {
    head: {
      // Tailwind 的 @layer 顺序由样式表里第一条 @layer 语句决定。开发态下 map 页的非 scoped <style>
      // 会带一个 @layer utilities 块先被 Vite 注入，把 utilities 提前到 base/properties 之前，
      // 于是 base 里的 h1{font-size:inherit} 与 preflight 反压所有工具类（/login 标题 16px、输入框无圆角）。
      // 打包产物按源顺序输出没有这个问题。这里在 head 最前面先声明规范层序，让两种模式一致。
      style: [
        {
          key: 'yeu-layer-order',
          innerHTML: '@layer theme, properties, base, components, utilities;',
          tagPosition: 'head'
        }
      ],
      script: [
        {
          key: 'yeu-edge-route-bootstrap',
          innerHTML: EDGE_ROUTE_BOOTSTRAP_SCRIPT,
          tagPosition: 'head'
        },
        {
          key: 'yeu-theme-boot',
          innerHTML: THEME_BOOT_SCRIPT,
          tagPosition: 'head'
        },
        ...devServiceWorkerCleanupScript
      ]
    }
  },

  css: [
    '~/assets/css/main.css'
  ],
  // @nuxt/color-mode 默认按系统偏好改写 <html> 的 dark 类，与本项目自己的 yeu-theme 存储打架：
  // 系统深色 + 网页选浅色时，首帧先被它刷成深色再被 useThemeMode 刷回来，表现为黑→白闪一下。
  // 让它读同一份存储、同一个类名，两边结论一致；过渡动画关掉，避免切色时整页淡变。
  colorMode: {
    storageKey: 'yeu-theme',
    preference: 'system',
    fallback: 'light',
    classSuffix: '',
    disableTransition: true
  },

  runtimeConfig: {
    databasePath: './data/yeu.sqlite',
    treasurePilotLongitude: '',
    treasurePilotLatitude: '',
    treasurePilotAnswer: '',
    baiduMapsServerAk: '',
    adminSessionSecret: '',
    aiGatewayBaseUrl: '',
    aiGatewayApiKey: '',
    aiGatewayModel: 'gpt-5.4',
    aiGatewayTimeoutMs: 60_000,
    aiMcpSearchUrl: '',
    aiMcpSearchBearerToken: '',
    aiMcpAllowedHosts: 'mcp.firecrawl.dev',
    aiMcpToolName: 'firecrawl_search',
    aiMcpTimeoutMs: 25_000,
    aiEmbeddingBaseUrl: '',
    aiEmbeddingApiKey: '',
    aiEmbeddingModel: 'text-embedding-v3',
    aiEmbeddingTimeoutMs: 15_000,
    aiRerankBaseUrl: '',
    aiRerankApiKey: '',
    aiRerankModel: 'BAAI/bge-reranker-v2-m3',
    aiRerankTimeoutMs: 15_000,
    aiRewriteEnabled: false,
    aiRewriteModel: '',
    aiRewriteMaxVariants: 2,
    aiRewriteTimeoutMs: 12_000,
    aiRerankLocalEnabled: false,
    aiRerankLocalModel: '',
    amapWebServiceKey: '',
    // 云一卡通 YKTPreview open_ticket（校车定位，NUXT_YKT_OPEN_TICKET 覆盖）
    yktOpenTicket: '',
    // 云一卡通凭据（NUXT_YKT_* 覆盖）；任一缺失时公交实时接口 503 降级
    yktAesKey: '',
    yktAesIv: '',
    yktApiId: '',
    yktAccessToken: '',
    botSiteUrl: 'https://yx.huiliyill.cn/',
    botMaxReplyChars: 1800,
    qqBotWebhookToken: '',
    qqBotApiUrl: '',
    qqBotApiToken: '',
    qqBotSelfId: '',
    qqBotAllowedGroupIds: '',
    wechatBotWebhookSecret: '',
    wechatBotSendUrl: '',
    wechatBotId: '',
    wechatBotName: '',
    wechatBotAllowedRoomIds: '',
    wechatMpAppId: '',
    wechatMpAppSecret: '',
    wechatMpToken: '',
    wechatMpEncodingAesKey: '',
    wechatMpAltAppId: '',
    wechatMpAltAppSecret: '',
    wechatMpAltToken: '',
    wechatMpAltEncodingAesKey: '',
    wechatMiniappAppId: '',
    wechatMiniappAppSecret: '',
    wechatShareAllowedHosts: 'yx.huiliyill.cn',
    // 金数据第三方投票接入（NUXT_JINSHUJU_* 覆盖）；三项任一缺失时相关路由返回 503
    jinshujuApiToken: '',
    jinshujuFormToken: '',
    jinshujuOptionField: '',
    jinshujuWebhookSecret: '',
    jinshujuSyncSecret: '',
    jinshujuIpHashSecret: '',
    public: {
      siteUrl: 'http://localhost:3000',
      mapProvider: 'maplibre-dev',
      amapKey: '',
      amapSecurityCode: '',
      baiduMapsBrowserAk: '',
      icpNumber: '',
      // Public map/search overlay of authorized amap owner draft points.
      // Set NUXT_PUBLIC_ENABLE_AMAP_OWNER_DRAFTS=false to disable without code change.
      enableAmapOwnerDrafts: true
    }
  },

  // 与 Nuxt 共用 Vue 运行时，避免服务端渲染插槽时丢失组件实例。
  build: { transpile: ['@thegw/liquidglass-vue'] },
  vite: {
    define: {
      __GEO_CIPHER_KEY__: JSON.stringify(geoCipherKey)
    },
    // maplibre 6 的 worker 地址由 import.meta.url 推出来（dist/maplibre-gl-worker.mjs 同目录）。
    // 预打包后 import.meta.url 指向 .cache/vite/client/deps，worker 脚本不在那儿，
    // 手机上表现为黄色错误条 TypeError: e.endsWith is not a function，地图 worker 池起不来。
    // 排除预打包，dev 直接吃 node_modules/maplibre-gl/dist/maplibre-gl.mjs，worker 路径成立。
    optimizeDeps: {
      exclude: ['maplibre-gl']
    }
  },

  hooks: {
    'build:manifest'(manifest) {
      // 异步玻璃库仅由使用它的组件请求，避免桌面页面提前下载移动导航。
      for (const [id, chunk] of Object.entries(manifest)) {
        if (id.includes('/@thegw/liquidglass-vue/') && chunk.isDynamicEntry) chunk.prefetch = false
      }
    },
    'nitro:config'(nitroConfig) {
      nitroConfig.replace = { ...nitroConfig.replace, __GEO_CIPHER_KEY__: JSON.stringify(geoCipherKey) }
    }
  },

  // Default .nuxt matches root tsconfig references. Set NUXT_BUILD_DIR=.nuxt-build
  // only when a concurrent nuxt dev would otherwise clobber the same folder.
  buildDir: process.env.NUXT_BUILD_DIR || '.nuxt',

  routeRules: {
    [`/sw-${serviceWorkerBuildId}.js`]: {
      headers: pwaBootstrapNoCacheHeaders
    },
    '/registerSW.js': {
      headers: pwaBootstrapNoCacheHeaders
    },
    '/site.webmanifest': {
      headers: pwaBootstrapNoCacheHeaders
    },
    '/showcase': {
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/map': {
      headers: {
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/campus-3d/**': {
      headers: {
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Frame-Options': 'SAMEORIGIN'
      }
    },
    '/campus-3d/models/**': {
      headers: {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/singer/popularity': {
      headers: {
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/singer/popularity-display': {
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    // Admin UI and APIs must never be cached or indexed.
    '/admin/**': {
      headers: {
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/api/admin/**': {
      headers: {
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/api/public/assistant': {
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    '/api/public/assistant/stream': {
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Accel-Buffering': 'no'
      }
    },
    '/api/integrations/bots/**': {
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    },
    // Icon payloads vary by ?icons=; never let CDN share one partial body.
    '/api/_nuxt_icon/**': {
      headers: {
        'Cache-Control': 'private, no-store'
      }
    }
  },

  // 链接预取改为 hover/focus 触发。默认的 visibility 策略会在首屏把侧栏和卡片上
  // 所有链接的页面 chunk 一起拉下来（后台实测 89 个 chunk / 526KB，其中约 50 个
  // 是预取），首屏白等 2 秒多。interaction 仍然保证鼠标移上去就开始加载。
  experimental: {
    appManifest: !isDevelopment,
    defaults: {
      nuxtLink: { prefetchOn: { visibility: false, interaction: true } }
    }
  },

  compatibilityDate: '2026-06-30',

  // Allow an isolated output directory for release builds while a local
  // preview server still owns .output. Production defaults remain unchanged.
  nitro: {
    output: {
      dir: process.env.NUXT_OUTPUT_DIR || '.output'
    }
  },

  eslint: {
    config: {
      stylistic: {
        commaDangle: 'never',
        braceStyle: '1tbs'
      }
    }
  },

  // Production builds use the declared system-font fallbacks and must not
  // depend on remote font metadata providers being reachable.
  fonts: {
    providers: {
      adobe: false,
      bunny: false,
      fontshare: false,
      fontsource: false,
      google: false,
      googleicons: false,
      npm: false
    }
  },

  // SSR needs provider=server so serverBundle is built (CSS-mode --svg).
  // clientBundle covers client hydration; fallbackToApi=false avoids CDN
  // poisoning partial /api/_nuxt_icon collection responses.
  icon: {
    provider: 'server',
    fallbackToApi: false,
    clientBundle: {
      scan: true,
      icons: [...clientBundleIcons],
      sizeLimitKb: 512
    },
    serverBundle: {
      collections: ['lucide', 'simple-icons']
    }
  },

  pwa: {
    // 'prompt' (not 'autoUpdate'): autoUpdate + skipWaiting + clientsClaim forces an
    // automatic location.reload() on every returning user whenever a new release
    // changes sw-<buildId>.js, and the reload can race the new worker's activation
    // (navigation served from /offline.html or a not-yet-ready precache), leaving
    // ordinary users stuck in a reload loop / unable to enter. 'prompt' instead makes
    // the update opt-in via PwaUpdatePrompt.vue (which is written for this mode), so
    // returning users are never force-reloaded and choose when to refresh.
    registerType: 'prompt',
    // Some CDN providers cache /sw.js even when it is marked no-store. A
    // commit-scoped filename lets mobile clients always discover the current
    // worker and replace an older registration for the same scope.
    filename: `sw-${serviceWorkerBuildId}.js`,
    manifestFilename: 'site.webmanifest',
    manifest: {
      id: '/',
      name: '迎新指南',
      short_name: '迎新指南',
      description: '本科与专升本新生的校园地图和入学指南',
      lang: 'zh-CN',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait-primary',
      background_color: '#f4f4f5',
      // PWA manifest 只能写静态值，无法跟随 [data-palette]：取 paper 的纸面色，
      // 避免「选了奶油/莓红，桌面图标外框却还是品牌绿」。
      theme_color: '#f4f4f5',
      categories: ['education', 'navigation', 'utilities'],
      icons: [
        {
          src: '/icons/app-icon-192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any'
        },
        {
          src: '/icons/app-icon-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any'
        },
        {
          src: '/icons/app-icon-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable'
        }
      ],
      shortcuts: [
        {
          name: '校园地图',
          short_name: '地图',
          url: '/map',
          icons: [{ src: '/icons/app-icon-192.png', sizes: '192x192' }]
        },
        {
          name: '新生办事',
          short_name: '办事',
          url: '/procedures',
          icons: [{ src: '/icons/app-icon-192.png', sizes: '192x192' }]
        }
      ]
    },
    workbox: {
      skipWaiting: true,
      clientsClaim: true,
      globPatterns: ['**/*.{css,html,ico,png,svg,webp,woff2}'],
      // Large promotional artwork is fetched on demand; keeping it out of
      // the offline precache avoids exceeding Workbox's per-file limit.
      globIgnores: ['**/images/posters/freshman-guide-campus-map.png', '**/campus-3d/**'],
      navigateFallback: null,
      manifestTransforms: [async entries => ({ manifest: entries, warnings: [] })],
      cleanupOutdatedCaches: true,
      runtimeCaching: [
        {
          urlPattern: ({ request, url }) => request.mode === 'navigate'
            && !url.pathname.startsWith('/admin'),
          handler: 'NetworkOnly',
          options: {
            precacheFallback: {
              fallbackURL: '/offline.html'
            }
          }
        },
        {
          urlPattern: /\/api\//,
          handler: 'NetworkOnly'
        },
        {
          urlPattern: /^https:\/\/(?:[a-z0-9-]+\.)?(?:tile\.openstreetmap\.org|basemaps\.cartocdn\.com)\//,
          handler: 'NetworkOnly'
        }
      ]
    },
    devOptions: {
      // Development rebuilds replace .nuxt atomically. Keeping a dev worker
      // registered makes open tabs request sw.js during that short gap and
      // leaves Vite's error overlay stuck even after the rebuild recovers.
      enabled: false,
      type: 'module'
    }
  }
})
