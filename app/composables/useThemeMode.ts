import {
  THEME_MODE_STORAGE_KEY,
  THEME_PALETTE_STORAGE_KEY,
  THEME_PALETTES,
  applyThemeClass,
  applyThemePalette,
  resolveThemeDark,
  storedThemeMode,
  storedThemePalette
} from '~/utils/theme-mode'
import type { ThemeMode, ThemePalette } from '~/utils/theme-mode'

export function useThemeMode() {
  // @nuxt/color-mode 只在 preference === 'system' 时跟随系统媒体查询。不同步这一份状态，
  // 用户选了浅色后系统一黑，插件仍会给 <html> 补 .dark（F6）。
  const colorMode = useColorMode()
  // 主题状态必须是全应用共享的一份：布局与页面各挂一枚 ThemeModeToggle，各自 ref 会让隐藏那枚
  // 停留在旧 mode 上，系统配色一变它照旧加 .dark，把用户刚选的浅色覆盖掉（F6）。
  const mode = useState<ThemeMode>('theme-mode', () => storedThemeMode())
  const isDark = useState<boolean>('theme-is-dark', () => resolveThemeDark(mode.value))
  const palette = useState<ThemePalette>('theme-palette', () => storedThemePalette())
  let mediaQuery: MediaQueryList | null = null
  let mediaListener: ((event: MediaQueryListEvent) => void) | null = null

  function syncFromMode(next: ThemeMode): void {
    isDark.value = resolveThemeDark(next)
    applyThemeClass(isDark.value, palette.value)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_MODE_STORAGE_KEY, next)
      } catch {
        // localStorage 不可用时只影响本次会话
      }
    }
  }

  function syncPalette(next: ThemePalette): void {
    palette.value = next
    applyThemePalette(next)
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(THEME_PALETTE_STORAGE_KEY, next)
      } catch {
        // localStorage 不可用时只影响本次会话
      }
    }
  }

  function setPalette(next: ThemePalette): void {
    syncPalette(next)
  }

  function syncColorModePreference(next: ThemeMode): void {
    if (colorMode && colorMode.preference !== next) colorMode.preference = next
  }

  function refreshSystemPreference(): void {
    if (mode.value !== 'system') return
    isDark.value = resolveThemeDark('system')
    applyThemeClass(isDark.value, palette.value)
  }

  function watchSystemPreference(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return
    if (mediaQuery) mediaQuery.removeEventListener('change', mediaListener!)
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    mediaListener = () => refreshSystemPreference()
    mediaQuery.addEventListener('change', mediaListener)
  }

  function setMode(next: ThemeMode): void {
    mode.value = next
    syncFromMode(next)
    syncColorModePreference(next)
    watchSystemPreference()
  }

  onMounted(() => {
    mode.value = storedThemeMode()
    isDark.value = resolveThemeDark(mode.value)
    palette.value = storedThemePalette()
    applyThemeClass(isDark.value)
    applyThemePalette(palette.value)
    syncColorModePreference(mode.value)
    watchSystemPreference()
  })

  onBeforeUnmount(() => {
    if (mediaQuery && mediaListener) mediaQuery.removeEventListener('change', mediaListener)
  })

  return {
    mode,
    isDark,
    palette,
    palettes: THEME_PALETTES,
    setMode,
    setPalette
  }
}
