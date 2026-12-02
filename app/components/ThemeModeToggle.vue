<script setup lang="ts">
import type { ThemeMode, ThemePalette } from '~/utils/theme-mode'

const { mode, palette, palettes, setMode, setPalette } = useThemeMode()

const themeOptions: Array<{ label: string, value: ThemeMode, icon: string }> = [
  { label: '跟随系统', value: 'system', icon: 'i-lucide-monitor' },
  { label: '浅色', value: 'light', icon: 'i-lucide-sun' },
  { label: '深色', value: 'dark', icon: 'i-lucide-moon' }
]

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const panelStyle = ref<Record<string, string>>({ top: '0px', left: '0px', visibility: 'hidden' })

function menuItems(): HTMLButtonElement[] {
  if (!panel.value) return []
  return Array.from(panel.value.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
}

function focusItem(index: number): void {
  const items = menuItems()
  if (!items.length) return
  items[(index + items.length) % items.length]?.focus()
}

function focusStep(step: number): void {
  const items = menuItems()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  focusItem(current < 0 ? (step > 0 ? 0 : -1) : current + step)
}

/* 面板挂在 body 上、按触发器矩形定位：procedures 页的 .mpro__barclip 是 overflow:hidden，
   .mpro__bar 又带 transform，绝对定位的子面板会被裁掉，固定定位也会被 transform 祖先收成包含块。 */
function updatePosition(): void {
  const triggerEl = trigger.value
  const panelEl = panel.value
  if (!triggerEl || !panelEl) return
  const rect = triggerEl.getBoundingClientRect()
  const gap = 8
  const width = panelEl.offsetWidth
  const height = panelEl.offsetHeight
  const left = Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8))
  const below = rect.bottom + gap
  const top = below + height > window.innerHeight - 8
    ? Math.max(8, window.innerHeight - 8 - height)
    : below
  panelStyle.value = { top: `${Math.round(top)}px`, left: `${Math.round(left)}px` }
}

function closeMenu(restoreFocus: boolean): void {
  if (!open.value) return
  open.value = false
  if (restoreFocus) trigger.value?.focus()
}

async function openMenu(focusFirst: boolean): Promise<void> {
  if (!open.value) {
    open.value = true
    await nextTick()
    updatePosition()
    // 面板经 Teleport 挂到 body，首帧还在渲染队列里，再等一拍才能取到菜单项。
    await nextTick()
  }
  if (focusFirst) focusItem(0)
}

function onTriggerClick(event: MouseEvent): void {
  if (open.value) {
    closeMenu(false)
    return
  }
  // detail === 0 是键盘（Enter / Space）激活，按菜单惯例把焦点送进第一项。
  void openMenu(event.detail === 0)
}

function onPointerDown(event: PointerEvent): void {
  const target = event.target as Node | null
  if (!target) return
  if (root.value?.contains(target) || panel.value?.contains(target)) return
  closeMenu(false)
}

function onFocusIn(event: FocusEvent): void {
  const target = event.target as Node | null
  if (!target) return
  if (root.value?.contains(target) || panel.value?.contains(target)) return
  closeMenu(false)
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  closeMenu(true)
}

function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    focusStep(1)
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusStep(-1)
  } else if (event.key === 'Home') {
    event.preventDefault()
    focusItem(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    focusItem(-1)
  } else if (event.key === 'Tab') {
    // 不困焦点：Tab 关菜单后让浏览器照常移动焦点，一次就能离开。
    closeMenu(false)
  }
}

function chooseMode(next: ThemeMode): void {
  setMode(next)
  closeMenu(true)
}

function choosePalette(next: ThemePalette): void {
  setPalette(next)
  closeMenu(true)
}

function addListeners(): void {
  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('keydown', onDocumentKeydown)
  window.addEventListener('resize', updatePosition)
  window.addEventListener('scroll', updatePosition, true)
}

function removeListeners(): void {
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('focusin', onFocusIn, true)
  document.removeEventListener('keydown', onDocumentKeydown)
  window.removeEventListener('resize', updatePosition)
  window.removeEventListener('scroll', updatePosition, true)
}

watch(open, (isOpen) => {
  if (isOpen) addListeners()
  else removeListeners()
})

onBeforeUnmount(removeListeners)
</script>

<template>
  <span
    ref="root"
    class="theme-toggle-root"
  >
    <button
      ref="trigger"
      type="button"
      class="theme-toggle"
      aria-label="外观主题：点击切换浅色/深色/跟随系统与配色"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="onTriggerClick"
      @keydown.down.prevent="openMenu(true)"
    >
      <!-- 两枚图标由 CSS 切：SSR 不知道用户存的是暗色，条件 icon 会造成 hydration mismatch。
           用自绘包裹层切换而非 hidden/dark:hidden：@nuxt/icon 的 .iconify 规则在应用样式之后注入，
           会盖掉同名工具类，导致两枚图标同时出现。 -->
      <span class="flex dark:hidden">
        <UIcon
          name="i-lucide-sun"
          class="size-5 text-[20px]"
        />
      </span>
      <span class="hidden dark:flex">
        <UIcon
          name="i-lucide-moon"
          class="size-5 text-[20px]"
        />
      </span>
    </button>
    <Teleport to="body">
      <Transition name="theme-menu">
        <div
          v-if="open"
          ref="panel"
          class="theme-menu"
          role="menu"
          aria-label="外观主题"
          :style="panelStyle"
          @keydown="onPanelKeydown"
        >
          <div
            class="theme-menu__group"
            role="group"
            aria-label="外观"
          >
            <div
              class="theme-menu__label"
              aria-hidden="true"
            >
              外观
            </div>
            <button
              v-for="option in themeOptions"
              :key="option.value"
              type="button"
              role="menuitemradio"
              class="theme-menu__item"
              :aria-checked="mode === option.value"
              @click="chooseMode(option.value)"
            >
              <UIcon
                :name="option.icon"
                class="theme-menu__icon"
                aria-hidden="true"
              />
              <span class="theme-menu__text">{{ option.label }}</span>
              <UIcon
                v-if="mode === option.value"
                name="i-lucide-check"
                class="theme-menu__check"
                aria-hidden="true"
              />
            </button>
          </div>
          <div
            v-if="palettes.length > 1"
            class="theme-menu__group"
            role="group"
            aria-label="主题配色"
          >
            <div
              class="theme-menu__label"
              aria-hidden="true"
            >
              主题配色
            </div>
            <button
              v-for="option in palettes"
              :key="option.id"
              type="button"
              role="menuitemradio"
              class="theme-menu__item"
              :aria-checked="palette === option.id"
              @click="choosePalette(option.id)"
            >
              <UIcon
                name="i-lucide-circle"
                class="theme-menu__icon theme-menu__swatch"
                :class="option.swatchClass"
                aria-hidden="true"
              />
              <span class="theme-menu__text">{{ option.label }}</span>
              <UIcon
                v-if="palette === option.id"
                name="i-lucide-check"
                class="theme-menu__check"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </span>
</template>

<style scoped>
.theme-toggle-root {
  display: inline-flex;
}

.theme-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.5rem;
  min-height: 2.5rem;
  padding: 0;
  border: 0;
  border-radius: 0.375rem;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
  transition: background-color var(--motion-fast, 160ms) var(--ease-standard, ease);
}

@media (min-width: 768px) {
  .theme-toggle {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
}

/* 触屏没有 hover：只给按下态，避免点完一直保持高亮（iOS 会保留 :hover）。 */
@media (hover: hover) and (pointer: fine) {
  .theme-toggle:hover {
    background: var(--press-bg);
  }
}

.theme-toggle:active {
  background: var(--press-bg);
}

.theme-toggle:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: 2px;
}

.theme-menu {
  position: fixed;
  z-index: var(--z-popover, 50);
  min-width: 184px;
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 12px 32px rgb(0 0 0 / 18%);
  transform-origin: top right;
}

@media (prefers-reduced-motion: no-preference) {
  .theme-menu-enter-active { animation: theme-menu-in var(--dur-panel-in) var(--ease-panel-in) both; }
  .theme-menu-leave-active { animation: theme-menu-out var(--dur-panel-out) var(--ease-panel-out) both; }
}

@media (prefers-reduced-motion: reduce) {
  .theme-menu-enter-active { animation: theme-menu-fade-in 120ms linear both; }
  .theme-menu-leave-active { animation: theme-menu-fade-out 120ms linear both; }
}

@keyframes theme-menu-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.96);
  }
}

@keyframes theme-menu-out {
  to {
    opacity: 0;
    transform: translateY(-4px) scale(0.98);
  }
}

@keyframes theme-menu-fade-in {
  from { opacity: 0; }
}

@keyframes theme-menu-fade-out {
  to { opacity: 0; }
}

.theme-menu__group + .theme-menu__group {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--line);
}

.theme-menu__label {
  padding: 6px 8px 4px;
  color: var(--muted-ink);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.theme-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 36px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .theme-menu__item:hover {
    background: var(--press-bg);
  }
}

.theme-menu__item:active {
  background: var(--press-bg);
}

.theme-menu__item:focus-visible {
  outline: 2px solid var(--ink);
  outline-offset: -2px;
}

.theme-menu__item[aria-checked='true'] {
  font-weight: 600;
}

.theme-menu__icon {
  flex: none;
  width: 16px;
  height: 16px;
}

.theme-menu__check {
  flex: none;
  width: 16px;
  height: 16px;
  margin-left: auto;
  color: var(--muted-ink);
}
</style>
