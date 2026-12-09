import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../src/app/store/appStore'
import type { UpdateCheckResult } from '../src/domain/types'
import {
  AUTO_CHECK_INTERVAL_MS,
  resetUpdaterCheckAttemptState,
  runUpdateCheck,
  shouldRunPeriodicUpdateCheck
} from '../src/hooks/useAppUpdater'

function makeUpdateResult(overrides: Partial<UpdateCheckResult> = {}): UpdateCheckResult {
  return {
    available: true,
    currentVersion: '1.2.0',
    version: '1.3.0',
    installMode: 'in-app',
    releaseUrl: 'https://github.com/RubendAvidaPereira/dockyard/releases/tag/v1.3.0',
    configured: true,
    ...overrides
  }
}

describe('shouldRunPeriodicUpdateCheck', () => {
  it('uses a 30-minute interval and triggers accurately across boundaries', () => {
    expect(AUTO_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000)

    const base = 1_760_000_000_000
    expect(shouldRunPeriodicUpdateCheck(base, null)).toBe(true)
    expect(shouldRunPeriodicUpdateCheck(base + AUTO_CHECK_INTERVAL_MS - 1, base)).toBe(false)
    expect(shouldRunPeriodicUpdateCheck(base + AUTO_CHECK_INTERVAL_MS, base)).toBe(true)
    expect(shouldRunPeriodicUpdateCheck(base + AUTO_CHECK_INTERVAL_MS * 4, base)).toBe(true)
  })
})

describe('runUpdateCheck', () => {
  beforeEach(() => {
    resetUpdaterCheckAttemptState()
    useAppStore.setState({
      updateStatus: 'idle',
      updateInfo: null,
      updateProgress: null,
      updateError: null,
      updateModalOpen: false,
      lastUpdateCheckedAt: null
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('preserves an already-available update and leaves lastUpdateCheckedAt untouched on silent failure', async () => {
    const existingInfo = makeUpdateResult()
    const checkedAt = 1_760_000_123_000
    useAppStore.setState({
      updateStatus: 'available',
      updateInfo: existingInfo,
      lastUpdateCheckedAt: checkedAt
    })

    const checkForUpdates = vi.fn().mockRejectedValue(new Error('Network offline'))
    vi.stubGlobal('window', {
      harbor: { checkForUpdates }
    })

    const res = await runUpdateCheck({ silent: true })
    expect(res).toBeNull()
    expect(checkForUpdates).toHaveBeenCalledTimes(1)

    const state = useAppStore.getState()
    expect(state.updateStatus).toBe('available')
    expect(state.updateInfo).toEqual(existingInfo)
    expect(state.updateError).toBe('Network offline')
    expect(state.lastUpdateCheckedAt).toBe(checkedAt)
  })

  it('updates store state and timestamp on successful silent check', async () => {
    const nextInfo = makeUpdateResult({ version: '1.3.1' })
    const checkForUpdates = vi.fn().mockResolvedValue(nextInfo)
    vi.stubGlobal('window', {
      harbor: { checkForUpdates }
    })

    const res = await runUpdateCheck({ silent: true })
    expect(res).toEqual(nextInfo)

    const state = useAppStore.getState()
    expect(state.updateStatus).toBe('available')
    expect(state.updateInfo).toEqual(nextInfo)
    expect(state.updateError).toBeNull()
    expect(state.lastUpdateCheckedAt).toBeTypeOf('number')
  })
})
