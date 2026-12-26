export type ThemeMode = 'light' | 'dark' | 'system'

export type ThemePalette = typeof THEME_PALETTES[number]['id']

export const THEME_MODE_STORAGE_KEY = 'yeu-theme'

export const THEME_PALETTE_STORAGE_KEY = 'yeu-palette'

export const DEFAULT_THEME_PALETTE: ThemePalette = 'paper'

export const THEME_PALETTES = [
  { id: 'paper', label: '白纸', swatchClass: 'text-[#171717] dark:text-[#f5f5f5]' }
] as const

export const THEME_PALETTE_IDS: readonly ThemePalette[] = THEME_PALETTES.map(palette => palette.id)

/** 浏览器 UI（地址栏、PWA 标题栏）跟随纸面色，不跟主色；这是浅色一套。 */
export const THEME_PALETTE_THEME_COLORS: Readonly<Record<ThemePalette, string>> = {
  paper: '#fcfcfc'
}

/** 暗色下同样跟纸面色，否则地址栏会亮成一条白边（取各套 html.dark 的 --page-bg）。 */
export const THEME_PALETTE_THEME_COLORS_DARK: Readonly<Record<ThemePalette, string>> = {
  paper: '#0a0a0a'
}

/** 按当前明暗取浏览器 UI 色；SSR 拿不到明暗时按浅色。 */
export function themeColorFor(palette: ThemePalette, dark: boolean): string {
  return (dark ? THEME_PALETTE_THEME_COLORS_DARK : THEME_PALETTE_THEME_COLORS)[palette]
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function resolveThemeDark(mode: ThemeMode): boolean {
  return mode === 'dark' || (mode === 'system' && systemPrefersDark())
}

export function storedThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  const stored = window.localStorage.getItem(THEME_MODE_STORAGE_KEY)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
}

/** 把解析后的暗色状态落到 <html>（类 + color-scheme）。 */
export function applyThemeClass(dark: boolean, palette?: ThemePalette): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.classList.toggle('light', !dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  if (palette) applyThemeColorMeta(palette, dark)
}

export function isThemePalette(value: unknown): value is ThemePalette {
  return typeof value === 'string' && (THEME_PALETTE_IDS as readonly string[]).includes(value)
}

/** 未知值、大小写不符或空值一律回落默认 palette。 */
export function resolveThemePalette(raw: string | null | undefined): ThemePalette {
  return isThemePalette(raw) ? raw : DEFAULT_THEME_PALETTE
}

/** SSR 返回默认；localStorage 不可用（隐私模式等）时同样回落默认。 */
export function storedThemePalette(): ThemePalette {
  if (typeof window === 'undefined') return DEFAULT_THEME_PALETTE
  try {
    return resolveThemePalette(window.localStorage.getItem(THEME_PALETTE_STORAGE_KEY))
  } catch {
    return DEFAULT_THEME_PALETTE
  }
}

/** 同步 <meta name="theme-color">；标签缺失时补一个，避免换肤后地址栏仍留旧绿。 */
function applyThemeColorMeta(palette: ThemePalette, dark: boolean): void {
  let meta = document.querySelector('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    document.head.append(meta)
  }
  meta.setAttribute('content', themeColorFor(palette, dark))
}

/** 把 palette 落到 <html data-palette> 与浏览器 UI 色；SSR 早退。 */
export function applyThemePalette(palette: ThemePalette): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.dataset.palette = palette
  applyThemeColorMeta(palette, root.classList.contains('dark'))
}

/** 早于 hydration 的内联启动脚本（避免暗色用户首帧闪白、换色用户地址栏留旧绿）。 */
const PALETTE_WHITELIST = THEME_PALETTE_IDS.map(id => `'${id}'`).join(',')
const PALETTE_THEME_COLOR_MAP = THEME_PALETTE_IDS
  .map(id => `'${id}':'${THEME_PALETTE_THEME_COLORS[id]}'`)
  .join(',')
const PALETTE_THEME_COLOR_MAP_DARK = THEME_PALETTE_IDS
  .map(id => `'${id}':'${THEME_PALETTE_THEME_COLORS_DARK[id]}'`)
  .join(',')

export const THEME_BOOT_SCRIPT = `(function(){try{var m=localStorage.getItem('${THEME_MODE_STORAGE_KEY}')||'system';var d=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',d);r.classList.toggle('light',!d);r.style.colorScheme=d?'dark':'light';var p=localStorage.getItem('${THEME_PALETTE_STORAGE_KEY}');if([${PALETTE_WHITELIST}].indexOf(p)<0)p='${DEFAULT_THEME_PALETTE}';r.setAttribute('data-palette',p);var mc=document.querySelector('meta[name="theme-color"]');if(mc)mc.setAttribute('content',(d?{${PALETTE_THEME_COLOR_MAP_DARK}}:{${PALETTE_THEME_COLOR_MAP}})[p]||(d?'${THEME_PALETTE_THEME_COLORS_DARK[DEFAULT_THEME_PALETTE]}':'${THEME_PALETTE_THEME_COLORS[DEFAULT_THEME_PALETTE]}'));}catch(e){}})();`
