import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAppStore } from '@/app/store/appStore'
import {
  canAutoUpdateEngine,
  getTargetUpdateVersion,
  isEngineUpdateBusy,
  shouldShowEngineUpdateBadge
} from '@/domain/engineUpdater'
import type { EngineUpdateAction } from '@/domain/types'
import { queryKeys, useEngineStatus, useSettings } from '@/hooks/useDockerQueries'

const AUTO_ENGINE_CHECK_DELAY_MS = 6000
const AUTO_ENGINE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

export function useEngineUpdater() {
  const queryClient = useQueryClient()
  const { data: settings } = useSettings()
  const { data: engineStatus } = useEngineStatus()
  const {
    engineUpdateStatus,
    engineUpdateInfo,
    engineUpdateStage,
    engineUpdateAction,
    engineUpdateOutput,
    engineUpdateError,
    engineUpdateModalOpen,
    lastEngineUpdateCheckedAt,
    setEngineUpdateState,
    setEngineUpdateModalOpen,
    openHostTerminal,
    addToast
  } = useAppStore()

  const isBusy = isEngineUpdateBusy(engineUpdateStage)
  const shouldShowBadge = shouldShowEngineUpdateBadge(
    engineUpdateInfo,
    settings?.dismissedEngineVersions
  )
  const targetVersion = getTargetUpdateVersion(engineUpdateInfo)

  const checkForEngineUpdates = useCallback(
    async (opts?: { silent?: boolean; refreshRepo?: boolean }) => {
      const state = useAppStore.getState()
      if (state.engineUpdateStatus === 'checking' || isEngineUpdateBusy(state.engineUpdateStage)) {
        return null
      }
      if (!engineStatus?.connected) {
        if (!opts?.silent) {
          addToast({
            title: 'Docker Engine offline',
            description: 'Connect to a Docker Engine target before checking for engine updates.',
            variant: 'warning'
          })
        }
        return null
      }

      setEngineUpdateState({ engineUpdateStatus: 'checking', engineUpdateError: null })
      try {
        const result = await window.harbor.checkEngineUpdate(opts?.refreshRepo ?? false)
        setEngineUpdateState({
          engineUpdateStatus: result.updateAvailable ? 'available' : 'up-to-date',
          engineUpdateInfo: result,
          engineUpdateError: result.error ?? null,
          lastEngineUpdateCheckedAt: Date.now()
        })

        if (!opts?.silent) {
          const nextVer = getTargetUpdateVersion(result)
          if (result.updateAvailable && nextVer && result.isRecentRelease) {
            addToast({
              title: `Docker Engine v${nextVer} available`,
              description: `${result.targetLabel} is running v${result.currentVersion}.`,
              variant: 'info'
            })
          } else if (result.error && !result.latestVersion && !result.repoCandidateVersion) {
            addToast({
              title: 'Engine update check warning',
              description: result.error,
              variant: 'warning'
            })
          } else {
            addToast({
              title: 'Docker Engine is up to date',
              description: `${result.targetLabel} is on v${result.currentVersion}`,
              variant: 'success'
            })
          }
        }

        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setEngineUpdateState({
          engineUpdateStatus: 'error',
          engineUpdateError: message,
          lastEngineUpdateCheckedAt: Date.now()
        })
        if (!opts?.silent) {
          addToast({
            title: 'Engine update check failed',
            description: message,
            variant: 'danger'
          })
        }
        return null
      }
    },
    [addToast, engineStatus?.connected, setEngineUpdateState]
  )

  const startEngineUpdate = useCallback(
    async (opts?: { action?: EngineUpdateAction; includeCompanionPackages?: boolean }) => {
      const info = useAppStore.getState().engineUpdateInfo
      if (!info?.targetKey) {
        addToast({
          title: 'Check engine first',
          description: 'Run an engine update check before starting an upgrade.',
          variant: 'warning'
        })
        return null
      }

      const action: EngineUpdateAction = opts?.action ?? 'upgrade'
      setEngineUpdateState({
        engineUpdateStage: 'preflight',
        engineUpdateAction: action,
        engineUpdateOutput: '',
        engineUpdateError: null
      })

      try {
        const opId = await window.harbor.startEngineUpdate({
          expectedTargetKey: info.targetKey,
          action,
          includeCompanionPackages: opts?.includeCompanionPackages ?? true
        })
        return opId
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setEngineUpdateState({
          engineUpdateStage: 'failed',
          engineUpdateError: message
        })
        addToast({
          title: 'Docker Engine update failed to start',
          description: message,
          variant: 'danger'
        })
        return null
      }
    },
    [addToast, setEngineUpdateState]
  )

  const dismissCurrentUpdate = useCallback(async () => {
    const info = useAppStore.getState().engineUpdateInfo
    const version = getTargetUpdateVersion(info)
    if (!info?.targetKey || !version) return
    try {
      await window.harbor.dismissEngineUpdateVersion(info.targetKey, version)
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings })
      addToast({
        title: `Dismissed Docker v${version}`,
        description: `You won't be notified about v${version} on ${info.targetLabel}.`,
        variant: 'info'
      })
    } catch (err) {
      addToast({
        title: 'Failed to dismiss version',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }, [addToast, queryClient])

  const openUpgradeInHostTerminal = useCallback(
    (command?: string, profileId?: string) => {
      setEngineUpdateModalOpen(false)
      openHostTerminal(profileId, command)
    },
    [openHostTerminal, setEngineUpdateModalOpen]
  )

  const openReleaseNotes = useCallback(async () => {
    const url =
      useAppStore.getState().engineUpdateInfo?.releaseUrl ??
      'https://github.com/moby/moby/releases'
    await window.harbor.openExternal(url)
  }, [])

  return {
    status: engineUpdateStatus,
    checkResult: engineUpdateInfo,
    stage: engineUpdateStage,
    action: engineUpdateAction,
    output: engineUpdateOutput,
    error: engineUpdateError,
    lastCheckedAt: lastEngineUpdateCheckedAt,
    modalOpen: engineUpdateModalOpen,
    setModalOpen: setEngineUpdateModalOpen,
    isBusy,
    shouldShowBadge,
    targetVersion,
    checkForEngineUpdates,
    startEngineUpdate,
    dismissCurrentUpdate,
    openUpgradeInHostTerminal,
    openReleaseNotes
  }
}

export function useAutoEngineUpdateCheck(
  autoCheckEnabled: boolean,
  autoUpdateEnabled: boolean,
  connected: boolean,
  targetKey: string | null
): void {
  const queryClient = useQueryClient()
  const { data: settings } = useSettings()
  const { checkForEngineUpdates, startEngineUpdate } = useEngineUpdater()
  const prevTargetKeyRef = useRef<string | null>(null)
  const autoUpdatedAttemptedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    let disposed = false
    const unlisteners: Array<() => void> = []

    try {
      unlisteners.push(
        window.harbor.onEngineUpdateOutput((chunk) => {
          if (!disposed) {
            useAppStore.getState().appendEngineUpdateOutput(chunk.text)
          }
        })
      )

      unlisteners.push(
        window.harbor.onEngineUpdateStatus((evt) => {
          if (disposed) return
          const store = useAppStore.getState()
          store.setEngineUpdateState({
            engineUpdateStage: evt.stage,
            engineUpdateAction: evt.action,
            engineUpdateError: evt.error ?? null
          })

          if (evt.stage === 'completed') {
            store.addToast({
              title: 'Docker Engine updated',
              description:
                evt.previousVersion && evt.newVersion
                  ? `Upgraded v${evt.previousVersion} → v${evt.newVersion}`
                  : evt.message ?? 'Docker Engine updated successfully.',
              variant: 'success'
            })
            void Promise.all([
              queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
              queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo }),
              queryClient.invalidateQueries({ queryKey: queryKeys.containers }),
              queryClient.invalidateQueries({ queryKey: queryKeys.stacks })
            ])
            void checkForEngineUpdates({ silent: true, refreshRepo: false })
          } else if (evt.stage === 'failed') {
            store.addToast({
              title: 'Docker Engine update failed',
              description: evt.error ?? evt.message ?? 'See output logs for details.',
              variant: 'danger'
            })
          }
        })
      )

      void window.harbor
        .getEngineUpdateState()
        .then((snap) => {
          if (disposed) return
          if (snap.running || snap.output.length > 0 || snap.stage !== 'idle') {
            useAppStore.getState().setEngineUpdateState({
              engineUpdateStage: snap.stage,
              engineUpdateAction: snap.action,
              engineUpdateOutput: snap.output,
              engineUpdateError: snap.error ?? null
            })
          }
        })
        .catch(() => {})
    } catch {
      // Ignore outside Tauri webview
    }

    return () => {
      disposed = true
      for (const fn of unlisteners) fn()
    }
  }, [checkForEngineUpdates, queryClient])

  useEffect(() => {
    if (prevTargetKeyRef.current === targetKey) return
    prevTargetKeyRef.current = targetKey
    const state = useAppStore.getState()
    if (!isEngineUpdateBusy(state.engineUpdateStage)) {
      state.resetEngineUpdateForTarget()
    }
  }, [targetKey])

  useEffect(() => {
    if (!connected || !autoCheckEnabled || !targetKey) return

    const runCheckAndMaybeAutoUpdate = async (): Promise<void> => {
      const result = await checkForEngineUpdates({ silent: true, refreshRepo: false })
      if (!result) return
      const nextVersion = getTargetUpdateVersion(result)
      const attemptKey = nextVersion ? `${result.targetKey}:${nextVersion}` : null
      if (
        attemptKey &&
        !autoUpdatedAttemptedRef.current.has(attemptKey) &&
        canAutoUpdateEngine(result, autoUpdateEnabled, settings?.dismissedEngineVersions)
      ) {
        autoUpdatedAttemptedRef.current.add(attemptKey)
        useAppStore.getState().addToast({
          title: 'Auto-updating Docker Engine',
          description: `Upgrading ${result.targetLabel} to v${nextVersion}...`,
          variant: 'info'
        })
        await startEngineUpdate({ action: 'upgrade', includeCompanionPackages: true })
      }
    }

    const startupTimer = setTimeout(() => {
      void runCheckAndMaybeAutoUpdate()
    }, AUTO_ENGINE_CHECK_DELAY_MS)

    const intervalTimer = setInterval(() => {
      void runCheckAndMaybeAutoUpdate()
    }, AUTO_ENGINE_CHECK_INTERVAL_MS)

    return () => {
      clearTimeout(startupTimer)
      clearInterval(intervalTimer)
    }
  }, [
    autoCheckEnabled,
    autoUpdateEnabled,
    checkForEngineUpdates,
    connected,
    settings?.dismissedEngineVersions,
    startEngineUpdate,
    targetKey
  ])
}
