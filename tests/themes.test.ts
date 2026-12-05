import { describe, expect, it } from 'vitest'
import { useAppStore } from '../src/app/store/appStore'
import {
  DEFAULT_THEME_COLOR,
  DEFAULT_THEME_STYLE,
  THEME_COLORS,
  THEME_STYLES,
  getThemeColorPreset,
  normalizeThemeColor,
  normalizeThemeStyle
} from '../src/domain/themes'
import { getXTermTheme } from '../src/utils/xtermTheme'

describe('theme catalog and normalization', () => {
  it('defines Aesthetic and Retro theme styles with Aesthetic as default', () => {
    expect(DEFAULT_THEME_STYLE).toBe('aesthetic')
    expect(THEME_STYLES.map((s) => s.id)).toEqual(['aesthetic', 'retro'])
  })

  it('keeps Pastel Blue as the first base color preset followed by shared colors', () => {
    expect(DEFAULT_THEME_COLOR).toBe('pastel-blue')
    expect(THEME_COLORS[0]).toMatchObject({
      id: 'pastel-blue',
      isBase: true
    })
    expect(THEME_COLORS.map((c) => c.id)).toEqual([
      'pastel-blue',
      'ocean-cyan',
      'synth-violet',
      'arcade-rose',
      'emerald-mint',
      'sunset-amber'
    ])
  })

  it('falls back safely when given unknown theme style or color values', () => {
    expect(normalizeThemeStyle('retro')).toBe('retro')
    expect(normalizeThemeStyle('aesthetic')).toBe('aesthetic')
    expect(normalizeThemeStyle('unknown')).toBe('aesthetic')
    expect(normalizeThemeStyle(undefined)).toBe('aesthetic')

    expect(normalizeThemeColor('arcade-rose')).toBe('arcade-rose')
    expect(normalizeThemeColor('invalid')).toBe('pastel-blue')
    expect(normalizeThemeColor(null)).toBe('pastel-blue')
  })
})

describe('xterm theme synchronization', () => {
  it('applies theme style background and shared color preset cursor across modes', () => {
    const arcadeRose = getThemeColorPreset('arcade-rose')

    const darkRetro = getXTermTheme('dark', 'retro', 'arcade-rose')
    expect(darkRetro.background).toBe('#0D1320')
    expect(darkRetro.cursor).toBe(arcadeRose.darkHex)
    expect(darkRetro.blue).toBe(arcadeRose.darkHex)

    const lightAesthetic = getXTermTheme('light', 'aesthetic', 'emerald-mint')
    const emerald = getThemeColorPreset('emerald-mint')
    expect(lightAesthetic.background).toBe('#F1F5FA')
    expect(lightAesthetic.cursor).toBe(emerald.lightHex)
    expect(lightAesthetic.selectionBackground).toBe(emerald.lightSelectionRgba)
  })
})

describe('appStore theme state', () => {
  it('defaults to aesthetic + pastel-blue and updates cleanly', () => {
    const initial = useAppStore.getState()
    expect(initial.themeStyle).toBe('aesthetic')
    expect(initial.themeColor).toBe('pastel-blue')

    initial.setThemeStyle('retro')
    initial.setThemeColor('synth-violet')

    expect(useAppStore.getState().themeStyle).toBe('retro')
    expect(useAppStore.getState().themeColor).toBe('synth-violet')

    // Restore defaults for subsequent tests
    useAppStore.getState().setThemeStyle('aesthetic')
    useAppStore.getState().setThemeColor('pastel-blue')
  })
})
