export const THEME_PREFERENCES = [
  'system',
  'dark',
  'midnight',
  'fjord',
  'ember',
  'phosphor',
  'light',
  'inkwell'
] as const

export type ThemePreference = (typeof THEME_PREFERENCES)[number]
export type ResolvedTheme = Exclude<ThemePreference, 'system'>

export const THEME_BACKGROUNDS: Record<ResolvedTheme, string> = {
  dark: '#0d0d0f',
  light: '#f4f2ef',
  midnight: '#0c0e15',
  fjord: '#11181c',
  ember: '#14100e',
  phosphor: '#070a07',
  inkwell: '#f4f5f8'
}

export function resolveTheme(
  preference: ThemePreference | string | undefined,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (isThemePreference(preference) && preference !== 'system') return preference
  return systemPrefersDark ? 'dark' : 'light'
}

export function themeBackground(
  preference: ThemePreference | string | undefined,
  systemPrefersDark: boolean
): string {
  return THEME_BACKGROUNDS[resolveTheme(preference, systemPrefersDark)]
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some((theme) => theme === value)
}

export function isLightTheme(theme: ResolvedTheme): boolean {
  return theme === 'light' || theme === 'inkwell'
}
