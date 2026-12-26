<script setup lang="ts">
const route = useRoute()
// 标签在路由提交时交接选中态，不等待新页面的异步数据。
const { currentRoute } = useRouter()
const runtimeConfig = useRuntimeConfig()
const { isAuthenticated, user } = useUserSession()
const { sharePage } = useShareActions()
const { mode: activeHomeMode, setMode: setHomeMode } = useHomeMode()

type NavigationKey = 'home' | 'map' | 'procedures' | 'life' | 'hot' | 'me'

interface NavigationItem {
  key: NavigationKey
  label: string
  to: string
  icon: string
}

const desktopNavigation: NavigationItem[] = [
  { key: 'home', label: '首页', to: '/', icon: 'i-lucide-house' },
  { key: 'map', label: '地图', to: '/map', icon: 'i-lucide-map' },
  { key: 'procedures', label: '办事', to: '/procedures', icon: 'i-lucide-list-checks' },
  { key: 'life', label: '生活', to: '/guides', icon: 'i-lucide-notebook-tabs' },
  { key: 'hot', label: '热点', to: '/hot', icon: 'i-lucide-flame' },
  { key: 'me', label: '我的', to: '/me', icon: 'i-lucide-user-round' }
]
const mobileNavigation: NavigationItem[] = [
  { key: 'home', label: '首页', to: '/', icon: 'i-lucide-house' },
  { key: 'map', label: '地图', to: '/map', icon: 'i-lucide-map' },
  { key: 'procedures', label: '办事', to: '/procedures', icon: 'i-lucide-list-checks' },
  { key: 'life', label: '生活', to: '/guides', icon: 'i-lucide-notebook-tabs' }
]

// 页面族 → 一级项的前缀表。匹配规则：path === prefix 或 path 以 `${prefix}/` 开头，
// 所以 /me 不会吞掉 /mex；`/` 只命中首页。13 个页面族（checklist、clubs、transport、
// campus、dorms、nearby、search、me、panorama、student-rules、sources、feedback、
// guides）全部在此表内：主流程 4 项由移动端底栏承接，账号族由顶栏右上角「我的」承接。
const navigationSections: Array<{ prefix: string, key: NavigationKey }> = [
  { prefix: '/', key: 'home' },
  { prefix: '/checklist', key: 'procedures' },
  { prefix: '/procedures', key: 'procedures' },
  { prefix: '/departments', key: 'procedures' },
  { prefix: '/guides', key: 'life' },
  { prefix: '/clubs', key: 'life' },
  { prefix: '/dorms', key: 'life' },
  { prefix: '/transport', key: 'life' },
  { prefix: '/campus', key: 'life' },
  { prefix: '/hot', key: 'hot' },
  { prefix: '/notices', key: 'hot' },
  { prefix: '/student-rules', key: 'hot' },
  { prefix: '/map', key: 'map' },
  { prefix: '/nearby', key: 'map' },
  { prefix: '/panorama', key: 'map' },
  { prefix: '/search', key: 'map' },
  { prefix: '/me', key: 'me' },
  { prefix: '/feedback', key: 'me' },
  { prefix: '/sources', key: 'me' },
  // /me 未登录会跳 /login，登录页也要让「我的」保持选中。
  { prefix: '/login', key: 'me' }
]

// 窄屏 4 项没有「热点」，热点页族回落到「生活」；「我的」页族由顶栏右上角按钮承接激活态。
const sectionFallbacks: Partial<Record<NavigationKey, NavigationKey>> = {
  hot: 'life'
}

function matchesSectionPath(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

function sectionKeyForPath(rawPath: string): NavigationKey | null {
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath
  const match = navigationSections.find(section => matchesSectionPath(path, section.prefix))
  return match?.key ?? null
}

function resolveActiveKey(items: NavigationItem[]): NavigationKey | null {
  const key = sectionKeyForPath(currentRoute.value.path)
  if (!key) return null
  if (items.some(item => item.key === key)) return key
  const fallback = sectionFallbacks[key]
  return fallback && items.some(item => item.key === fallback) ? fallback : null
}

const activeSectionKey = computed(() => sectionKeyForPath(route.path))
const activeDesktopKey = computed(() => resolveActiveKey(desktopNavigation))
const activeMobileKey = computed(() => resolveActiveKey(mobileNavigation))
const isMeSection = computed(() => activeSectionKey.value === 'me')
const accountInitial = computed(() => (user.value?.displayName || user.value?.username || '').trim().slice(0, 1).toUpperCase())
const icpNumber = computed(() => String(runtimeConfig.public.icpNumber || '').trim())
const isHomePage = computed(() => route.path === '/')
const isMapPage = computed(() => route.path === '/map' || route.path.startsWith('/map/'))
const isSearchPage = computed(() => route.path === '/search' || route.path.startsWith('/search/'))
const useCompactPageDensity = computed(() => !isHomePage.value && !isMapPage.value)
const mapDisplaySettingsOpen = useState<boolean>('map:display-settings-open', () => false)
const GlassMenu = useGlassControl('GlassMenu')
const mobileShell = ref(false)
const menuItems = computed(() => [
  ...(mobileShell.value || !isHomePage.value ? [
    { value: 'mode', label: activeHomeMode.value === 'full' ? '切换到简洁首页' : '切换到完整首页' }
  ] : []),
  ...(mobileShell.value ? [
    { value: '/checklist', label: '新生清单' },
    { value: '/map', label: '校园地图' },
    { value: '/procedures', label: '办事指南' },
    { value: '/guides', label: '生活指南' },
    { value: '/hot', label: '校园热点' },
    { value: '/search', label: '站内搜索' }
  ] : []),
  ...(isMapPage.value ? [{ value: '/search?mode=ai', label: '站内 / AI 搜索' }] : []),
  { value: '/contact', label: '联系我们' },
  { value: 'share', label: '分享当前页面' },
  { value: '/feedback', label: '反馈纠错' },
  { value: '/sources', label: '信息来源' },
  { value: '/about', label: '关于本站' }
])

function selectAction(value: string) {
  if (value === 'share') return void sharePage()
  if (value === 'mode') {
    setHomeMode(activeHomeMode.value === 'full' ? 'compact' : 'full')
    if (!isHomePage.value) void navigateTo('/')
  } else {
    void navigateTo(value)
  }
}

const header = ref<HTMLElement | null>(null)

// 等页面提交、底图显隐和主题样式生效后，只重采静态顶栏。
function observeHeaderBackdrop() {
  let frame = 0
  function refresh() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        header.value?.querySelectorAll('[data-glass-host]').forEach(host => host.dispatchEvent(new Event('glass-refresh')))
      })
    })
  }
  const observer = new MutationObserver(refresh)
  observer.observe(document.documentElement, { attributeFilter: ['class', 'data-palette'] })
  observer.observe(document.body, { subtree: true, attributeFilter: ['data-campus-3d'] })
  watch(() => route.fullPath, refresh, { flush: 'post' })
  onBeforeUnmount(() => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  })
}

// 首帧与服务端共用静态顶栏，宽屏不挂载仅供手机使用的玻璃组件。
onMounted(() => {
  observeHeaderBackdrop()
  const viewport = window.matchMedia('(width < 768px)')
  const syncViewport = () => { mobileShell.value = viewport.matches }
  syncViewport()
  viewport.addEventListener('change', syncViewport)
  onBeforeUnmount(() => viewport.removeEventListener('change', syncViewport))
})

watch(isMapPage, (onMap) => {
  if (!onMap) mapDisplaySettingsOpen.value = false
})
</script>

<template>
  <div class="min-h-dvh bg-[var(--surface)] dark:bg-zinc-900">
    <a
      href="#main-content"
      class="fixed left-3 top-3 z-50 inline-flex min-h-11 -translate-y-20 items-center rounded-md bg-[var(--surface)] dark:bg-zinc-900 px-4 text-sm font-semibold text-green-800 dark:text-green-300 shadow-lg focus:translate-y-0"
    >跳至主要内容</a>
    <a
      href="/__yeu_crawl_trap__"
      aria-hidden="true"
      tabindex="-1"
      rel="nofollow noindex"
      class="pointer-events-none fixed -left-[9999px] -top-[9999px] size-px overflow-hidden opacity-0"
    >site index</a>
    <header
      ref="header"
      class="site-header pointer-events-none fixed inset-x-0 top-0 z-40 bg-transparent"
    >
      <div
        class="page-shell app-header-shell relative flex items-center justify-between gap-1 max-md:pointer-events-auto"
      >
        <ClientOnly>
          <LiquidSurface v-if="mobileShell" :live="isMapPage" class="overflow-clip" />
        </ClientOnly>
        <NuxtLink
          to="/"
          class="brand-island flex min-h-11 min-w-0 shrink items-center gap-2"
          aria-label="迎新指南首页"
        >
          <LiquidSurface v-if="!mobileShell" class="hidden md:block" />
          <span class="flex min-w-0 items-center gap-2">
            <span class="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md bg-transparent p-0">
              <!-- 两枚 logo 由 CSS 切：SSR 不知道用户存的是暗色，条件 src 会造成 hydration mismatch -->
              <img
                src="/images/brand/system-logo-mark-light.png?v=20261126r2"
                alt=""
                aria-hidden="true"
                class="size-full object-contain dark:hidden"
                decoding="async"
              >
              <img
                src="/images/brand/system-logo-mark.png?v=20261126r2"
                alt=""
                aria-hidden="true"
                class="hidden size-full object-contain dark:block"
                decoding="async"
              >
            </span>
            <span class="truncate text-[13px] font-bold text-zinc-950 dark:text-zinc-100 sm:text-base">迎新指南</span>
            <span class="hidden shrink-0 whitespace-nowrap text-[11px] font-medium text-zinc-500 dark:text-zinc-400 xl:inline">学生整理 · 非官方</span>
          </span>
        </NuxtLink>

        <div v-if="!mobileShell" class="desktop-navigation hidden md:block">
          <ShellTabBar
            compact
            label="主导航"
            :items="desktopNavigation"
            :active-key="activeDesktopKey"
          />
        </div>

        <div
          class="header-tools relative z-20 flex shrink-0 items-center lg:gap-0.5 [&_.iconify]:size-5"
          :data-map-header-actions="isMapPage ? 'compact' : undefined"
        >
          <LiquidSurface v-if="!mobileShell" class="hidden md:block" />
          <ThemeModeToggle />
          <button
            v-if="mobileShell && isMapPage"
            type="button"
            class="header-action-btn header-action-btn--mobile-only md:hidden"
            :class="mapDisplaySettingsOpen ? 'header-action-btn--active' : ''"
            data-sheet-opener="settings"
            aria-label="打开地图显示设置"
            aria-controls="map-display-settings-panel"
            :aria-expanded="mapDisplaySettingsOpen"
            @click="mapDisplaySettingsOpen = !mapDisplaySettingsOpen"
          >
            <UIcon
              name="i-lucide-sliders-horizontal"
              class="size-5"
              aria-hidden="true"
            />
          </button>
          <span :class="isMapPage || isHomePage ? 'hidden md:inline-flex' : 'inline-flex'">
            <PublicNoticeCenter :mobile="mobileShell" />
          </span>
          <UButton
            v-if="!isMapPage"
            to="/search?mode=ai"
            icon="i-lucide-search"
            color="neutral"
            variant="ghost"
            aria-label="搜索"
            class="justify-center min-h-10 min-w-10 md:min-h-11 md:min-w-11"
            :class="isHomePage ? 'hidden md:inline-flex' : 'inline-flex'"
          />
          <div v-if="!mobileShell || isHomePage" class="header-menu" :class="{ 'max-md:hidden': !mobileShell }">
            <GlassMenu v-if="GlassMenu" mode="dropdown" :items="menuItems" align="end" @select="selectAction">
              <template #trigger>
                <UIcon :name="mobileShell ? 'i-lucide-menu' : 'i-lucide-ellipsis'" />
                <span class="sr-only">{{ mobileShell ? '打开菜单' : '更多操作' }}</span>
              </template>
            </GlassMenu>
            <UDropdownMenu v-else :items="menuItems.map(item => ({ label: item.label, onSelect: () => selectAction(item.value) }))">
              <button class="header-action-btn" type="button" :aria-label="mobileShell ? '打开菜单' : '更多操作'">
                <UIcon :name="mobileShell ? 'i-lucide-menu' : 'i-lucide-ellipsis'" />
              </button>
            </UDropdownMenu>
          </div>

          <NuxtLink
            :to="isAuthenticated ? '/me' : '/login'"
            class="header-account-btn"
            :class="isAuthenticated ? 'header-account-btn--authed' : ''"
            :aria-label="isAuthenticated ? '我的（个人中心）' : '我的（登录）'"
            :aria-current="isMeSection ? 'page' : undefined"
          >
            <span
              v-if="isAuthenticated"
              class="header-account-avatar"
              aria-hidden="true"
            >
              <span
                v-if="accountInitial"
                class="header-account-initial"
              >{{ accountInitial }}</span>
              <UIcon
                v-else
                name="i-lucide-user-round"
                class="size-4"
              />
              <span class="header-account-dot" />
            </span>
            <UIcon
              v-else
              name="i-lucide-user-round"
              class="size-5"
              aria-hidden="true"
            />
            <span
              v-if="!isAuthenticated"
              class="hidden text-sm font-medium lg:inline"
            >登录</span>
          </NuxtLink>
        </div>
      </div>
    </header>

    <main
      id="main-content"
      :class="[
        isMapPage
          ? 'map-page h-dvh min-h-0 overflow-hidden overscroll-none'
          : 'safe-bottom shell-fade-bottom min-h-dvh pt-[var(--header-height)]',
        useCompactPageDensity ? 'compact-page-density' : ''
      ]"
      tabindex="-1"
    >
      <slot />
    </main>

    <PublicPageViewStats v-if="!isMapPage && !isSearchPage" />

    <PwaUpdatePrompt />

    <footer
      v-if="!isMapPage"
      class="border-t border-[var(--line)] bg-[var(--surface)] dark:bg-zinc-900 pb-[calc(var(--mobile-nav-height)+var(--mobile-dock-inset)+env(safe-area-inset-bottom)+1rem)] md:pb-0"
    >
      <div class="page-shell flex flex-col gap-4 py-6 text-xs text-zinc-500 dark:text-zinc-400 md:flex-row md:items-center md:justify-between md:gap-6">
        <div class="space-y-2">
          <p>本网站为个人整理，非学校官方发布；重要事项以学校最新通知为准。</p>
          <a
            v-if="icpNumber"
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-7 items-center font-medium hover:text-green-700 dark:hover:text-green-400"
          >{{ icpNumber }}</a>
          <a
            v-else
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex min-h-7 items-center hover:text-green-700 dark:hover:text-green-400"
          >工信部备案查询</a>
        </div>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <NuxtLink
            to="/about"
            class="hover:text-green-700 dark:hover:text-green-400"
          >关于本站</NuxtLink>
          <NuxtLink
            to="/feedback"
            class="hover:text-green-700 dark:hover:text-green-400"
          >反馈纠错</NuxtLink>
          <NuxtLink
            to="/contact"
            class="font-semibold text-green-700 dark:text-green-400 hover:text-green-800 dark:hover:text-green-300"
          >联系我们</NuxtLink>
          <NuxtLink
            to="/privacy"
            class="hover:text-green-700 dark:hover:text-green-400"
          >隐私说明</NuxtLink>
          <NuxtLink
            to="/sources"
            class="hover:text-green-700 dark:hover:text-green-400"
          >信息来源</NuxtLink>
          <a
            href="https://yeuca.huiliyill.cn/"
            target="_blank"
            rel="noopener noreferrer"
            class="font-medium text-sky-700 dark:text-sky-400 hover:underline"
          >计算机协会主站 ↗</a>
        </div>
      </div>
    </footer>

    <ShellDock
      v-if="mobileShell"
      :items="mobileNavigation"
      :active-key="activeMobileKey"
      label="移动端主导航"
    />
  </div>
</template>

<style scoped>
@media (width < 768px) {
  .site-header {
    height: var(--header-height);
    padding-top: calc(env(safe-area-inset-top) + 8px);
  }

  .app-header-shell {
    width: calc(100% - 1.25rem);
    height: 52px;
    padding-inline: 10px 6px;
    border-radius: 26px;
    color: var(--ink);
  }
  .header-menu { order: -1 }
  .app-header-shell:not(:has(> .liquid-surface)) {
    background: var(--surface);
  }
}

.header-tools :deep(button.glass-native) {
  width: 40px;
  height: 40px;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ink);
}

.app-header-shell :deep(:focus-visible) {
    outline: 2px solid var(--ink);
    outline-offset: -2px;
  }

.header-action-btn,
.header-account-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.5rem;
  min-height: 2.5rem;
  padding: 0;
  border: 0;
  border-radius: 0.5rem;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
  transition:
    background-color var(--motion-fast, 160ms) var(--ease-standard, ease),
    color var(--motion-fast, 160ms) var(--ease-standard, ease),
    transform var(--motion-quick, 120ms) var(--ease-standard, ease);
}

@media (min-width: 768px) {
  .site-header {
    padding: 10px 16px;
  }

  .app-header-shell {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    width: 100%;
    max-width: none;
    height: 52px;
  }

  .app-header-shell > * {
    pointer-events: auto;
  }

  .brand-island,
  .header-tools {
    height: 48px;
    border-radius: 999px;
    position: relative;
  }

  .brand-island {
    justify-self: start;
    padding-inline: 7px 16px;
  }

  .desktop-navigation {
    justify-self: center;
    width: clamp(17rem, 34vw, 26rem);
    height: 48px;
  }

  .header-tools {
    justify-self: end;
    padding-inline: 5px;
  }

  .header-tools :deep(:is(button, a)) {
    border-radius: 999px;
    color: var(--ink);
  }

  .header-tools :deep(:is(button, a):hover) {
    background: var(--map-highlight);
  }

  .header-account-btn:not(.header-account-btn--authed) {
    gap: 0.375rem;
    padding-inline: 0.625rem;
  }
}

@media (hover: hover) and (pointer: fine) {
  .header-action-btn:not(.header-action-btn--active):hover,
  .header-account-btn:not([aria-current='page']):hover {
    background: var(--press-bg);
  }
}

.header-action-btn:active,
.header-account-btn:active {
  transform: scale(0.95);
}

.header-action-btn:not(.header-action-btn--active):active,
.header-account-btn:not([aria-current='page']):active {
  background: var(--press-bg);
}

.header-action-btn:focus-visible,
.header-account-btn:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.header-action-btn--active,
.header-account-btn[aria-current='page'] {
  color: var(--map-accent);
  background: var(--map-highlight);
  box-shadow: var(--map-shine);
  border-radius: 999px;
}

.header-account-avatar {
  position: relative;
  display: inline-grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 12%, var(--surface));
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
}

.header-account-btn[aria-current='page'] .header-account-avatar {
  background: color-mix(in srgb, var(--surface) 18%, transparent);
  color: var(--surface);
}

.header-account-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 999px;
  background: var(--color-success-500);
  box-shadow: 0 0 0 2px var(--surface);
}

.header-account-btn[aria-current='page'] .header-account-dot {
  box-shadow: 0 0 0 2px var(--ink);
}

@media (prefers-reduced-motion: reduce) {
  .header-action-btn,
  .header-account-btn {
    transition-duration: 0ms;
  }

  .header-action-btn:active,
  .header-account-btn:active {
    transform: none;
  }
}
</style>
