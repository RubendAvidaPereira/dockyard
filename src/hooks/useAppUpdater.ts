import { useCallback, useEffect } from 'react'
import { useAppStore } from '@/app/store/appStore'

const AUTO_CHECK_DELAY_MS = 4000
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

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
    async (opts?: { silent?: boolean }) => {
      const currentStatus = useAppStore.getState().updateStatus
      if (
        currentStatus === 'checking' ||
        currentStatus === 'downloading' ||
        currentStatus === 'installing'
      ) {
        return null
      }

      setUpdateState({ updateStatus: 'checking', updateError: null })
      const cmdId = !opts?.silent
        ? useAppStore.getState().startCommand('Checking for Dockyard updates...')
        : null
      try {
        const result = await window.harbor.checkForUpdates()
        if (cmdId) {
          useAppStore.getState().finishCommand(cmdId, {
            ok: true,
            label: result.available && result.version
              ? `Update available: v${result.version}`
              : 'Dockyard is up to date'
          })
        }
        setUpdateState({
          updateStatus: result.available ? 'available' : 'up-to-date',
          updateInfo: result,
          updateError: result.error ?? null,
          lastUpdateCheckedAt: Date.now()
        })

        if (!opts?.silent) {
          if (result.available && result.version) {
            addToast({
              title: `Update available: v${result.version}`,
              description: `Current version is v${result.currentVersion}. Click "Update Available" in the titlebar to view details.`,
              variant: 'info'
            })
          } else {
            addToast({
              title: 'Dockyard is up to date',
              description: `Running latest version v${result.currentVersion}`,
              variant: 'success'
            })
          }
        }
        return result
      } catch (err) {
        if (cmdId) {
          useAppStore.getState().finishCommand(cmdId, {
            ok: false,
            label: 'Update check failed'
          })
        }
        const message = err instanceof Error ? err.message : String(err)
        setUpdateState({
          updateStatus: 'error',
          updateError: message,
          lastUpdateCheckedAt: Date.now()
        })
        if (!opts?.silent) {
          addToast({
            title: 'Update check failed',
            description: message,
            variant: 'danger'
          })
        }
        return null
      }
    },
    [addToast, setUpdateState]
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
  const { checkForUpdates } = useAppUpdater()

  useEffect(() => {
    let unlisten: (() => void) | undefined
    try {
      unlisten = window.harbor.onUpdateProgress((evt) => {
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
    } catch {
      // Ignore outside Tauri webview
    }
    return () => {
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    const startupTimer = setTimeout(() => {
      void checkForUpdates({ silent: true })
    }, AUTO_CHECK_DELAY_MS)

    const intervalTimer = setInterval(() => {
      void checkForUpdates({ silent: true })
    }, AUTO_CHECK_INTERVAL_MS)

    return () => {
      clearTimeout(startupTimer)
      clearInterval(intervalTimer)
    }
  }, [enabled, checkForUpdates])
}
