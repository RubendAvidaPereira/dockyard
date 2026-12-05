import type { ITheme } from '@xterm/xterm'
import { getThemeColorPreset } from '@/domain/themes'
import type { ThemeColor, ThemeStyle } from '@/domain/types'

export function getXTermTheme(
  resolvedTheme: 'dark' | 'light',
  themeStyle: ThemeStyle = 'aesthetic',
  themeColor: ThemeColor = 'pastel-blue'
): ITheme {
  const preset = getThemeColorPreset(themeColor)

  if (resolvedTheme === 'dark') {
    return {
      background: themeStyle === 'retro' ? '#0D1320' : '#121824',
      foreground: '#DCE6F2',
      cursor: preset.darkHex,
      selectionBackground: preset.darkSelectionRgba,
      black: '#1F2A3D',
      red: '#E3949B',
      green: '#86CFA8',
      yellow: '#E6C687',
      blue: preset.darkHex,
      magenta: '#B7A6E3',
      cyan: '#85CFD6',
      white: '#DCE6F2'
    }
  }

  return {
    background: themeStyle === 'retro' ? '#ECF2FA' : '#F1F5FA',
    foreground: '#223044',
    cursor: preset.lightHex,
    selectionBackground: preset.lightSelectionRgba,
    black: '#223044',
    red: '#C26A73',
    green: '#4D9A74',
    yellow: '#B38A42',
    blue: preset.lightHex,
    magenta: '#8874B8',
    cyan: '#4A96A0',
    white: '#E8EFF7'
  }
}
