import { beforeEach, describe, expect, it } from 'vitest'
import {
  clampTerminalDrawerHeight,
  DEFAULT_TERMINAL_DRAWER_HEIGHT,
  MIN_TERMINAL_DRAWER_HEIGHT,
  TERMINAL_DRAWER_MIN_MAIN_HEIGHT,
  useAppStore
} from '../src/app/store/appStore'

describe('clampTerminalDrawerHeight', () => {
  it('clamps desired height between MIN_TERMINAL_DRAWER_HEIGHT and container minus min main height', () => {
    expect(clampTerminalDrawerHeight(300, 800)).toBe(300)
    expect(clampTerminalDrawerHeight(50, 800)).toBe(MIN_TERMINAL_DRAWER_HEIGHT)
    expect(clampTerminalDrawerHeight(900, 800)).toBe(800 - TERMINAL_DRAWER_MIN_MAIN_HEIGHT)
  })

  it('handles small or unmeasured containers gracefully', () => {
    expect(clampTerminalDrawerHeight(400, 180)).toBe(MIN_TERMINAL_DRAWER_HEIGHT)
    expect(clampTerminalDrawerHeight(50, 0)).toBe(MIN_TERMINAL_DRAWER_HEIGHT)
    expect(clampTerminalDrawerHeight(360, 0)).toBe(360)
    expect(clampTerminalDrawerHeight(Number.NaN, 700)).toBe(DEFAULT_TERMINAL_DRAWER_HEIGHT)
  })
})

describe('terminal drawer store actions', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeNav: 'dashboard',
      terminalDrawerOpen: false,
      terminalDrawerHeight: DEFAULT_TERMINAL_DRAWER_HEIGHT,
      terminalDrawerMaximized: false,
      pendingHostTerminalProfileId: null,
      pendingHostTerminalCommand: null
    })
  })

  it('openHostTerminal opens drawer and queues profile/command without changing activeNav', () => {
    useAppStore.getState().setActiveNav('containers')
    useAppStore.getState().openHostTerminal('wsl:Ubuntu', 'docker ps')

    const state = useAppStore.getState()
    expect(state.activeNav).toBe('containers')
    expect(state.terminalDrawerOpen).toBe(true)
    expect(state.pendingHostTerminalProfileId).toBe('wsl:Ubuntu')
    expect(state.pendingHostTerminalCommand).toBe('docker ps')
  })

  it('toggles drawer visibility, clamps height, and toggles maximize state', () => {
    useAppStore.getState().toggleTerminalDrawer()
    expect(useAppStore.getState().terminalDrawerOpen).toBe(true)

    useAppStore.getState().setTerminalDrawerHeight(80)
    expect(useAppStore.getState().terminalDrawerHeight).toBe(MIN_TERMINAL_DRAWER_HEIGHT)

    useAppStore.getState().setTerminalDrawerHeight(420.6)
    expect(useAppStore.getState().terminalDrawerHeight).toBe(421)

    useAppStore.getState().toggleTerminalDrawerMaximized()
    expect(useAppStore.getState().terminalDrawerMaximized).toBe(true)

    useAppStore.getState().toggleTerminalDrawer()
    expect(useAppStore.getState().terminalDrawerOpen).toBe(false)
  })
})
