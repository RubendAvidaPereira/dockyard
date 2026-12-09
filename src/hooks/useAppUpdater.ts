import { useCallback, useEffect } from 'react'
import type { UpdateCheckResult } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'

export const AUTO_CHECK_DELAY_MS = 4000
export const AUTO_CHECK_INTERVAL_MS = 30 * 60 * 1000
export const AUTO_CHECK_POLL_TICK_MS = 60 * 1000
export const AUTO_CHECK_ERROR_RETRY_MS = 2 * 60 * 1000

let lastSilentAttemptAtMs = 0

export function resetUpdaterCheckAttemptState(): void {
  lastSilentAttemptAtMs = 0
}

export function shouldRunPeriodicUpdateCheck(
  nowMs: number,
  lastCheckedAtMs: number | null,
  intervalMs: number = AUTO_CHECK_INTERVAL_MS
): boolean {
  if (lastCheckedAtMs === null) return true
  return nowMs - lastCheckedAtMs >= intervalMs
}

export async function runUpdateCheck(opts?: { silent?: boolean }): Promise<UpdateCheckResult | null> {
  const store = useAppStore.getState()
  const currentStatus = store.updateStatus
  if (
    currentStatus === 'checking' ||
    currentStatus === 'downloading' ||
    currentStatus === 'installing'
  ) {
    return null
  }

  if (opts?.silent) {
    lastSilentAttemptAtMs = Date.now()
  }

  store.setUpdateState({ updateStatus: 'checking', updateError: null })
  const cmdId = !opts?.silent
    ? store.startCommand('Checking for Dockyard updates...')
    : null

  try {
    const result = await window.harbor.checkForUpdates()
    const latestStore = useAppStore.getState()
    if (cmdId) {
      latestStore.finishCommand(cmdId, {
        ok: true,
        label:
          result.available && result.version
            ? `Update available: v${result.version}`
            : 'Dockyard is up to date'
      })
    }
    latestStore.setUpdateState({
      updateStatus: result.available ? 'available' : 'up-to-date',
      updateInfo: result,
      updateError: result.error ?? null,
      lastUpdateCheckedAt: Date.now()
    })

    if (!opts?.silent) {
      if (result.available && result.version) {
        latestStore.addToast({
          title: `Update available: v${result.version}`,
          description: `Current version is v${result.currentVersion}. Click "Update Available" in the titlebar to view details.`,
          variant: 'info'
        })
      } else {
        latestStore.addToast({
          title: 'Dockyard is up to date',
          description: `Running latest version v${result.currentVersion}`,
          variant: 'success'
        })
      }
    }
    return result
  } catch (err) {
    const latestStore = useAppStore.getState()
    if (cmdId) {
      latestStore.finishCommand(cmdId, {
        ok: false,
        label: 'Update check failed'
      })
    }
    const message = err instanceof Error ? err.message : String(err)
    if (opts?.silent) {
      const keepAvailable = Boolean(latestStore.updateInfo?.available)
      latestStore.setUpdateState({
        updateStatus: keepAvailable ? 'available' : 'error',
        updateError: message
      })
    } else {
      latestStore.setUpdateState({
        updateStatus: 'error',
        updateError: message,
        lastUpdateCheckedAt: Date.now()
      })
      latestStore.addToast({
        title: 'Update check failed',
        description: message,
        variant: 'danger'
      })
    }
    return null
  }
}

export function useAppUpdater() {
  const {
    updateStatus,
    updateInfo,
    updateProgress,
    updateError,
    updateModalOpen,
    lastUpdateCheckedAt,
    setUpdateState,
    setUpdateModalOpen,
    addToast
  } = useAppStore()

  const checkForUpdates = useCallback(
    async (opts?: { silent?: boolean }) => runUpdateCheck(opts),
    []
  )

  const installUpdate = useCallback(async () => {
    const info = useAppStore.getState().updateInfo
    if (!info?.available) return

    if (info.installMode !== 'in-app') {
      await window.harbor.openExternal(info.releaseUrl)
      return
    }

    setUpdateState({
      updateStatus: 'downloading',
      updateProgress: {
        stage: 'downloading',
        downloadedBytes: 0,
        percent: 0
      },
      updateError: null
    })

    try {
      await window.harbor.installUpdate()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setUpdateState({
        updateStatus: 'available',
        updateProgress: null,
        updateError: message
      })
      addToast({
        title: 'Update installation failed',
        description: message,
        variant: 'danger'
      })
    }
  }, [addToast, setUpdateState])

  const openReleasePage = useCallback(async () => {
    const url =
      useAppStore.getState().updateInfo?.releaseUrl ??
      'https://github.com/RubendAvidaPereira/dockyard/releases/latest'
    await window.harbor.openExternal(url)
  }, [])

  return {
    status: updateStatus,
    updateInfo,
    progress: updateProgress,
    error: updateError,
    lastCheckedAt: lastUpdateCheckedAt,
    modalOpen: updateModalOpen,
    setModalOpen: setUpdateModalOpen,
    checkForUpdates,
    installUpdate,
    openReleasePage
  }
}

export function useAutoUpdateCheck(enabled: boolean): void {
  useEffect(() => {
    let unlistenProgress: (() => void) | undefined
    let unlistenCheckResult: (() => void) | undefined
    try {
      unlistenProgress = window.harbor.onUpdateProgress((evt) => {
        const store = useAppStore.getState()
        if (evt.stage === 'downloading') {
          store.setUpdateState({ updateStatus: 'downloading', updateProgress: evt })
        } else if (evt.stage === 'installing' || evt.stage === 'restarting') {
          store.setUpdateState({ updateStatus: 'installing', updateProgress: evt })
        } else if (evt.stage === 'error') {
          store.setUpdateState({
            updateStatus: store.updateInfo?.available ? 'available' : 'error',
            updateProgress: null,
            updateError: evt.message ?? 'Update failed'
          })
        }
      })

      unlistenCheckResult = window.harbor.onUpdateCheckResult((result) => {
        const store = useAppStore.getState()
        if (store.updateStatus === 'downloading' || store.updateStatus === 'installing') {
          return
        }
        store.setUpdateState({
          updateStatus: result.available ? 'available' : 'up-to-date',
          updateInfo: result,
          updateError: result.error ?? null,
          lastUpdateCheckedAt: Date.now()
        })
      })
    } catch {
      // Ignore outside Tauri webview
    }
    return () => {
      unlistenProgress?.()
      unlistenCheckResult?.()
    }
  }, [])

  useEffect(() => {
    if (!enabled) return

    const maybeRunSilentCheck = (forceErrorRetry = false): void => {
      const state = useAppStore.getState()
      const now = Date.now()

      if (forceErrorRetry && state.updateStatus === 'error') {
        void runUpdateCheck({ silent: true })
        return
      }

      if (!shouldRunPeriodicUpdateCheck(now, state.lastUpdateCheckedAt, AUTO_CHECK_INTERVAL_MS)) {
        return
      }

      if (
        !forceErrorRetry &&
        lastSilentAttemptAtMs > 0 &&
        now - lastSilentAttemptAtMs < AUTO_CHECK_ERROR_RETRY_MS
      ) {
        return
      }

      void runUpdateCheck({ silent: true })
    }

    const startupTimer = setTimeout(() => {
      maybeRunSilentCheck(false)
    }, AUTO_CHECK_DELAY_MS)

    const intervalTimer = setInterval(() => {
      maybeRunSilentCheck(false)
    }, AUTO_CHECK_POLL_TICK_MS)

    const onFocus = (): void => {
      maybeRunSilentCheck(false)
    }

    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        maybeRunSilentCheck(false)
      }
    }

    const onOnline = (): void => {
      maybeRunSilentCheck(true)
    }

    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnline)

    return () => {
      clearTimeout(startupTimer)
      clearInterval(intervalTimer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', onOnline)
    }
  }, [enabled])
}
