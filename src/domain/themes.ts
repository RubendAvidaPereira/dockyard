import type { ThemeColor, ThemeStyle } from './types'

export const DEFAULT_THEME_STYLE: ThemeStyle = 'aesthetic'
export const DEFAULT_THEME_COLOR: ThemeColor = 'pastel-blue'

export interface ThemeStyleOption {
  id: ThemeStyle
  label: string
  badge: string
  description: string
}

export const THEME_STYLES: ThemeStyleOption[] = [
  {
    id: 'aesthetic',
    label: 'Aesthetic',
    badge: 'Modern',
    description: 'Calm mist surfaces, smooth rounded geometry, and clean sans typography.'
  },
  {
    id: 'retro',
    label: 'Retro',
    badge: 'Arcade / Synthwave',
    description: 'Bold outlines, glowing neon accent borders, geometric corners, and synth grid.'
  }
]

export interface ThemeColorPreset {
  id: ThemeColor
  label: string
  isBase?: boolean
  darkHex: string
  lightHex: string
  darkSelectionRgba: string
  lightSelectionRgba: string
}

export const THEME_COLORS: ThemeColorPreset[] = [
  {
    id: 'pastel-blue',
    label: 'Pastel Blue',
    isBase: true,
    darkHex: '#7EB6E8',
    lightHex: '#3F7FBE',
    darkSelectionRgba: 'rgba(126, 182, 232, 0.28)',
    lightSelectionRgba: 'rgba(63, 127, 190, 0.24)'
  },
  {
    id: 'ocean-cyan',
    label: 'Ocean Cyan',
    darkHex: '#5CE1E6',
    lightHex: '#0E8A9E',
    darkSelectionRgba: 'rgba(92, 225, 230, 0.28)',
    lightSelectionRgba: 'rgba(14, 138, 158, 0.24)'
  },
  {
    id: 'synth-violet',
    label: 'Synth Violet',
    darkHex: '#B68CF8',
    lightHex: '#7348C9',
    darkSelectionRgba: 'rgba(182, 140, 248, 0.28)',
    lightSelectionRgba: 'rgba(115, 72, 201, 0.24)'
  },
  {
    id: 'arcade-rose',
    label: 'Arcade Rose',
    darkHex: '#F47EB8',
    lightHex: '#C83E82',
    darkSelectionRgba: 'rgba(244, 126, 184, 0.28)',
    lightSelectionRgba: 'rgba(200, 62, 130, 0.24)'
  },
  {
    id: 'emerald-mint',
    label: 'Emerald Mint',
    darkHex: '#6EE7B7',
    lightHex: '#168A5E',
    darkSelectionRgba: 'rgba(110, 231, 183, 0.28)',
    lightSelectionRgba: 'rgba(22, 138, 94, 0.24)'
  },
  {
    id: 'sunset-amber',
    label: 'Sunset Amber',
    darkHex: '#F6BD60',
    lightHex: '#C2781A',
    darkSelectionRgba: 'rgba(246, 189, 96, 0.28)',
    lightSelectionRgba: 'rgba(194, 120, 26, 0.24)'
  }
]

const VALID_THEME_STYLES = new Set<ThemeStyle>(THEME_STYLES.map((s) => s.id))
const VALID_THEME_COLORS = new Set<ThemeColor>(THEME_COLORS.map((c) => c.id))

export function normalizeThemeStyle(val?: string | null): ThemeStyle {
  if (val && VALID_THEME_STYLES.has(val as ThemeStyle)) {
    return val as ThemeStyle
  }
  return DEFAULT_THEME_STYLE
}

export function normalizeThemeColor(val?: string | null): ThemeColor {
  if (val && VALID_THEME_COLORS.has(val as ThemeColor)) {
    return val as ThemeColor
  }
  return DEFAULT_THEME_COLOR
}

export function getThemeColorPreset(color?: ThemeColor): ThemeColorPreset {
  const normalized = normalizeThemeColor(color)
  return THEME_COLORS.find((c) => c.id === normalized) ?? THEME_COLORS[0]
}
