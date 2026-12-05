import React, { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowUpCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { Badge, Button, PulsingDot } from '@/components/ui'
import {
  formatPackageFlavorLabel,
  formatPackageManagerLabel
} from '@/domain/engineUpdater'
import { useAppStore } from '@/app/store/appStore'
import {
  queryKeys,
  useEngineStatus,
  useSettings,
  useSystemInfo
} from '@/hooks/useDockerQueries'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'

export const EngineUpdateSection: React.FC = () => {
  const queryClient = useQueryClient()
  const { addToast } = useAppStore()
  const { data: settings } = useSettings()
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false
  const { data: systemInfo } = useSystemInfo(connected)

  const {
    status,
    checkResult,
    lastCheckedAt,
    isBusy,
    shouldShowBadge,
    targetVersion,
    checkForEngineUpdates,
    setModalOpen
  } = useEngineUpdater()

  const [autoCheck, setAutoCheck] = useState<boolean>(true)
  const [autoUpdate, setAutoUpdate] = useState<boolean>(false)
  const [savingToggle, setSavingToggle] = useState(false)

  useEffect(() => {
    if (settings) {
      setAutoCheck(settings.autoCheckEngineUpdates ?? true)
      setAutoUpdate(settings.autoUpdateEngine ?? false)
    }
  }, [settings])

  const handleToggleSetting = async (patch: {
    autoCheckEngineUpdates?: boolean
    autoUpdateEngine?: boolean
  }): Promise<void> => {
    setSavingToggle(true)
    try {
      await window.harbor.updateSettings(patch)
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings })
    } catch (err) {
      addToast({
        title: 'Failed to update engine update preference',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSavingToggle(false)
    }
  }

  const badgeVariant = !connected
    ? 'muted'
    : isBusy
      ? 'accent'
      : shouldShowBadge
        ? 'accent'
        : status === 'error'
          ? 'danger'
          : status === 'up-to-date'
            ? 'success'
            : 'muted'

  const badgeLabel = !connected
    ? 'Offline'
    : isBusy
      ? 'Updating...'
      : shouldShowBadge && targetVersion
        ? `v${targetVersion} available`
        : status === 'checking'
          ? 'Checking...'
          : status === 'up-to-date'
            ? 'Up to date'
            : status === 'error'
              ? 'Check failed'
              : 'Idle'

  return (
    <div
      id="engine-updates-settings"
      className="rounded-xl bg-surface border border-border p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-primary flex items-center gap-2">
            <ArrowUpCircle className="w-4 h-4 text-accent" />
            Docker Engine Updates
          </h2>
          <p className="text-xs text-secondary">
            {connected ? (
              <>
                Active:{' '}
                <span className="font-mono text-primary">
                  v{systemInfo?.serverVersion ?? checkResult?.currentVersion ?? '—'}
                </span>
                {' · '}
                {engineStatus?.targetLabel}
                {checkResult
                  ? ` · ${formatPackageManagerLabel(checkResult.packageManager)} (${formatPackageFlavorLabel(checkResult.packageFlavor)})`
                  : ''}
                {lastCheckedAt
                  ? ` · Checked ${new Date(lastCheckedAt).toLocaleTimeString()}`
                  : ''}
              </>
            ) : (
              'Connect to a Docker Engine target to inspect and manage engine updates.'
            )}
          </p>
        </div>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>

      <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border gap-3">
        <div>
          <div className="text-xs font-medium text-primary">
            Automatically check for Docker Engine updates
          </div>
          <div className="text-[11px] text-secondary mt-0.5">
            Checks for recent Docker Engine releases on connect and every 6 hours. Only shows
            update badges when a recent update is available.
          </div>
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary shrink-0">
          <input
            type="checkbox"
            checked={autoCheck}
            disabled={savingToggle}
            onChange={(e) => {
              const next = e.target.checked
              setAutoCheck(next)
              void handleToggleSetting({ autoCheckEngineUpdates: next })
            }}
            className="accent-[var(--accent)] w-4 h-4"
          />
          {autoCheck ? 'Enabled' : 'Disabled'}
        </label>
      </div>

      <div className="flex items-center justify-between p-3 rounded-xl bg-base/50 border border-border gap-3">
        <div>
          <div className="text-xs font-medium text-primary flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-accent" />
            Automatically update Docker Engine when safe
          </div>
          <div className="text-[11px] text-secondary mt-0.5">
            Automatically upgrades compatible engines (WSL2, Linux, passwordless SSH) for patch
            and minor updates when no containers are running or live-restore is enabled. Turn off
            to review every update manually.
          </div>
        </div>
        <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-primary shrink-0">
          <input
            type="checkbox"
            checked={autoUpdate}
            disabled={savingToggle}
            onChange={(e) => {
              const next = e.target.checked
              setAutoUpdate(next)
              void handleToggleSetting({ autoUpdateEngine: next })
            }}
            className="accent-[var(--accent)] w-4 h-4"
          />
          {autoUpdate ? 'Enabled' : 'Disabled'}
        </label>
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] text-secondary">
          Supports WSL2, Linux, SSH, Docker Desktop, Windows service, and custom remote targets.
        </span>
        <div className="flex items-center gap-2">
          {connected && (checkResult || shouldShowBadge || isBusy) && (
            <Button
              size="sm"
              variant={shouldShowBadge ? 'primary' : 'ghost'}
              type="button"
              onClick={() => setModalOpen(true)}
            >
              <ArrowUpCircle className="w-3.5 h-3.5" />
              {shouldShowBadge ? 'Review & Update' : 'View Details'}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            type="button"
            disabled={!connected || status === 'checking' || isBusy}
            onClick={() => void checkForEngineUpdates({ silent: false, refreshRepo: true })}
          >
            {status === 'checking' ? (
              <PulsingDot size="sm" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            {status === 'checking' ? 'Checking...' : 'Check for Engine Updates'}
          </Button>
        </div>
      </div>
    </div>
  )
}
