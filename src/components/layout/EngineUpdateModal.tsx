import React, { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TerminalSquare
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { Badge, Button, Modal, PulsingDot } from '@/components/ui'
import {
  formatCapabilityLabel,
  formatPackageFlavorLabel,
  formatPackageManagerLabel,
  formatUpdateStageLabel
} from '@/domain/engineUpdater'
import type { EngineUpdateStage } from '@/domain/types'
import { useEngineUpdater } from '@/hooks/useEngineUpdater'

const PROGRESS_STEPS: Array<{ key: string; label: string; stages: EngineUpdateStage[] }> = [
  { key: 'preflight', label: 'Pre-flight', stages: ['preflight'] },
  {
    key: 'packages',
    label: 'Packages',
    stages: ['refreshing-repos', 'migrating-repo', 'upgrading']
  },
  { key: 'restart', label: 'Restart', stages: ['restarting'] },
  { key: 'reconnect', label: 'Reconnect', stages: ['reconnecting'] },
  { key: 'verify', label: 'Verify', stages: ['verifying', 'completed'] }
]

function stepRank(stage: EngineUpdateStage): number {
  switch (stage) {
    case 'preflight':
      return 0
    case 'refreshing-repos':
    case 'migrating-repo':
    case 'upgrading':
      return 1
    case 'restarting':
      return 2
    case 'reconnecting':
      return 3
    case 'verifying':
      return 4
    case 'completed':
      return 5
    default:
      return -1
  }
}

export const EngineUpdateModal: React.FC = () => {
  const { addToast } = useAppStore()
  const {
    status,
    checkResult,
    stage,
    output,
    error,
    modalOpen,
    setModalOpen,
    isBusy,
    shouldShowBadge,
    targetVersion,
    checkForEngineUpdates,
    startEngineUpdate,
    dismissCurrentUpdate,
    openUpgradeInHostTerminal,
    openReleaseNotes
  } = useEngineUpdater()

  const [includeCompanions, setIncludeCompanions] = useState(true)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [notesExpanded, setNotesExpanded] = useState(false)
  const [copiedCmd, setCopiedCmd] = useState(false)
  const [copiedMigrationCmd, setCopiedMigrationCmd] = useState(false)
  const [copiedLog, setCopiedLog] = useState(false)

  const logEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setConfirmRestart(false)
  }, [checkResult?.targetKey, targetVersion, modalOpen])

  useEffect(() => {
    if (output && logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [output])

  if (!modalOpen) return null

  const checking = status === 'checking'
  const needsRestartConfirm =
    Boolean(checkResult?.runningContainers) && !checkResult?.liveRestoreEnabled
  const showConsole =
    isBusy || output.length > 0 || stage === 'completed' || stage === 'failed'
  const currentRank = stepRank(stage)

  const handleCopy = async (
    text: string,
    title: string,
    setFlag: (val: boolean) => void
  ): Promise<void> => {
    await navigator.clipboard.writeText(text)
    setFlag(true)
    addToast({ title, description: text.slice(0, 120), variant: 'success' })
    setTimeout(() => setFlag(false), 2000)
  }

  const handleTriggerUpgrade = async (): Promise<void> => {
    if (!checkResult) return
    if (needsRestartConfirm && !confirmRestart) {
      setConfirmRestart(true)
      return
    }
    setConfirmRestart(false)
    await startEngineUpdate({
      action: 'upgrade',
      includeCompanionPackages: includeCompanions
    })
  }

  const handleTriggerMigration = async (): Promise<void> => {
    if (!checkResult?.canMigrateToDockerCe) return
    if (checkResult.capability === 'automatic') {
      if (needsRestartConfirm && !confirmRestart) {
        setConfirmRestart(true)
        return
      }
      setConfirmRestart(false)
      await startEngineUpdate({
        action: 'migrate-docker-ce',
        includeCompanionPackages: true
      })
    } else if (checkResult.migrationCommand) {
      openUpgradeInHostTerminal(
        checkResult.migrationCommand,
        checkResult.hostTerminalProfileId
      )
    }
  }

  return (
    <Modal
      open={modalOpen}
      onClose={() => {
        if (!isBusy) setModalOpen(false)
      }}
      title="Docker Engine Update"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {!checkResult ? (
          <div className="rounded-xl bg-base/60 border border-border p-5 flex items-center justify-between gap-3">
            <div className="text-xs text-secondary">
              {checking
                ? 'Probing Docker Engine target and checking latest stable Moby release...'
                : 'Run a check to inspect the connected Docker Engine version and available updates.'}
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={checking}
              onClick={() => void checkForEngineUpdates({ silent: false, refreshRepo: true })}
            >
              {checking ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {checking ? 'Checking...' : 'Check Now'}
            </Button>
          </div>
        ) : (
          <>
            {/* Top Summary Card */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-base/60 border border-border">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-accent-soft text-accent shrink-0">
                  <ArrowUpCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-primary flex flex-wrap items-center gap-2">
                    <span>
                      {checkResult.updateAvailable && targetVersion
                        ? `v${checkResult.currentVersion} → v${targetVersion}`
                        : `v${checkResult.currentVersion}`}
                    </span>
                    {checkResult.updateAvailable && checkResult.severity && (
                      <Badge
                        variant={checkResult.severity === 'major' ? 'warning' : 'accent'}
                      >
                        {checkResult.severity}
                      </Badge>
                    )}
                    {!checkResult.updateAvailable && (
                      <Badge variant="success">Up to date</Badge>
                    )}
                  </div>
                  <div className="text-[11px] text-secondary mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-primary">{checkResult.targetLabel}</span>
                    <span>·</span>
                    <span>{formatPackageManagerLabel(checkResult.packageManager)}</span>
                    <span>·</span>
                    <span>{formatPackageFlavorLabel(checkResult.packageFlavor)}</span>
                    {checkResult.publishedAt && (
                      <>
                        <span>·</span>
                        <span>
                          Released {new Date(checkResult.publishedAt).toLocaleDateString()}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Badge variant="muted">{formatCapabilityLabel(checkResult.capability)}</Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={checking || isBusy}
                  onClick={() =>
                    void checkForEngineUpdates({ silent: false, refreshRepo: true })
                  }
                  title="Re-check upstream releases and target packages"
                >
                  {checking ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Re-check
                </Button>
              </div>
            </div>

            {/* Pre-flight Impact & Warnings */}
            <div className="space-y-2">
              {checkResult.runningContainers > 0 && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                    checkResult.liveRestoreEnabled
                      ? 'bg-success-soft/50 border-success/30 text-primary'
                      : 'bg-warning-soft/50 border-warning/30 text-primary'
                  }`}
                >
                  {checkResult.liveRestoreEnabled ? (
                    <ShieldCheck className="w-4 h-4 text-success shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-medium">
                      {checkResult.runningContainers} running container
                      {checkResult.runningContainers === 1 ? '' : 's'}
                    </span>{' '}
                    —{' '}
                    {checkResult.liveRestoreEnabled
                      ? 'live-restore is enabled in daemon.json; containers are configured to remain running across daemon restarts.'
                      : 'upgrading will restart the Docker daemon and briefly interrupt running containers.'}
                  </div>
                </div>
              )}

              {checkResult.severity === 'major' && checkResult.updateAvailable && (
                <div className="rounded-xl bg-warning-soft/50 border border-warning/30 px-3 py-2 text-xs text-primary flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                  <div>
                    This is a <strong className="font-semibold">major</strong> Docker Engine
                    release. Review the release notes for deprecated flags or breaking API
                    changes before upgrading.
                  </div>
                </div>
              )}

              {checkResult.warning && (
                <div className="rounded-xl bg-base/60 border border-border px-3 py-2 text-xs text-secondary leading-relaxed">
                  {checkResult.warning}
                </div>
              )}
            </div>

            {/* Opt-in docker.io -> Official Docker CE Migration */}
            {checkResult.canMigrateToDockerCe && (
              <div className="rounded-xl bg-accent-soft/40 border border-accent/35 p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-xs font-semibold text-primary flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-accent shrink-0" />
                      Switch to Official Docker CE APT Repository
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      Install <code className="font-mono text-primary">docker-ce</code>,{' '}
                      <code className="font-mono text-primary">containerd.io</code>,{' '}
                      <code className="font-mono text-primary">docker-buildx-plugin</code>, and{' '}
                      <code className="font-mono text-primary">docker-compose-plugin</code> from{' '}
                      <code className="font-mono text-primary">download.docker.com</code>. Existing{' '}
                      <code className="font-mono text-primary">/var/lib/docker</code> data and{' '}
                      <code className="font-mono text-primary">daemon.json</code> are preserved.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {checkResult.migrationCommand && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() =>
                          void handleCopy(
                            checkResult.migrationCommand!,
                            'Migration command copied',
                            setCopiedMigrationCmd
                          )
                        }
                      >
                        {copiedMigrationCmd ? (
                          <Check className="w-3.5 h-3.5 text-success" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        Copy
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isBusy}
                      onClick={() => void handleTriggerMigration()}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {checkResult.capability === 'automatic'
                        ? confirmRestart
                          ? 'Confirm Migration'
                          : 'Switch to Docker CE'
                        : 'Run in Host Terminal'}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Detected Companion Packages */}
            {checkResult.installedPackages.length > 0 && (
              <div className="rounded-xl bg-base/50 border border-border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-medium text-primary">
                    Detected Docker Packages ({checkResult.installedPackages.length})
                  </span>
                  {checkResult.capability === 'automatic' && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-secondary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeCompanions}
                        disabled={isBusy}
                        onChange={(e) => setIncludeCompanions(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      Upgrade companion packages together (recommended)
                    </label>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {checkResult.installedPackages.map((pkg) => (
                    <div
                      key={pkg.name}
                      className="flex items-center justify-between gap-2 rounded-lg bg-surface border border-border px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-mono text-primary truncate">{pkg.name}</span>
                      <span className="font-mono text-secondary truncate shrink-0">
                        {pkg.installedVersion}
                        {pkg.candidateVersion && pkg.candidateVersion !== pkg.installedVersion
                          ? ` → ${pkg.candidateVersion}`
                          : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Manual / Terminal Command Box */}
            {checkResult.capability !== 'automatic' && checkResult.recommendedCommand && (
              <div className="rounded-xl bg-base/50 border border-border p-3 space-y-1.5">
                <div className="text-xs font-medium text-primary">Upgrade Command</div>
                <div className="flex items-center justify-between gap-2 rounded-lg bg-base border border-border px-2.5 py-1.5">
                  <code className="font-mono text-[11px] text-primary break-all">
                    {checkResult.recommendedCommand}
                  </code>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="shrink-0"
                    onClick={() =>
                      void handleCopy(
                        checkResult.recommendedCommand!,
                        'Command copied',
                        setCopiedCmd
                      )
                    }
                  >
                    {copiedCmd ? (
                      <Check className="w-3.5 h-3.5 text-success" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Collapsible Release Notes */}
            {checkResult.releaseNotes && (
              <div className="rounded-xl bg-base/50 border border-border overflow-hidden">
                <button
                  type="button"
                  onClick={() => setNotesExpanded((v) => !v)}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-secondary hover:text-primary transition-colors"
                >
                  <span>Upstream Release Notes</span>
                  {notesExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {notesExpanded && (
                  <div className="max-h-44 overflow-y-auto border-t border-border p-3 text-xs text-primary whitespace-pre-wrap font-mono leading-relaxed bg-base/70">
                    {checkResult.releaseNotes}
                  </div>
                )}
              </div>
            )}

            {/* Live Progress Stepper & Streaming Console */}
            {showConsole && (
              <div className="rounded-xl bg-base/70 border border-border p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-primary flex items-center gap-1.5">
                    {isBusy ? (
                      <PulsingDot size="sm" />
                    ) : stage === 'completed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-danger" />
                    )}
                    {formatUpdateStageLabel(stage)}
                  </span>
                  {output.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void handleCopy(output, 'Upgrade log copied', setCopiedLog)
                      }
                    >
                      {copiedLog ? (
                        <Check className="w-3 h-3 text-success" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      Copy Log
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  {PROGRESS_STEPS.map((s, idx) => {
                    const active = s.stages.includes(stage)
                    const done = currentRank > idx || stage === 'completed'
                    return (
                      <div
                        key={s.key}
                        className={`rounded-lg px-2 py-1 text-center text-[10px] font-medium border ${
                          done
                            ? 'bg-success-soft/60 border-success/35 text-success'
                            : active
                              ? 'bg-accent-soft border-accent/45 text-accent'
                              : 'bg-surface border-border text-muted'
                        }`}
                      >
                        {s.label}
                      </div>
                    )
                  })}
                </div>

                {output.length > 0 && (
                  <pre className="max-h-56 overflow-y-auto rounded-lg bg-base border border-border p-2.5 text-[11px] font-mono text-primary whitespace-pre-wrap break-words leading-relaxed">
                    {output}
                    <div ref={logEndRef} />
                  </pre>
                )}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-danger/10 border border-danger/30 px-3 py-2 text-xs text-danger whitespace-pre-wrap break-words">
                {error}
              </div>
            )}

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void openReleaseNotes()}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Release Notes
                </Button>
                {shouldShowBadge && targetVersion && !isBusy && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void dismissCurrentUpdate()}
                  >
                    Dismiss v{targetVersion}
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {stage === 'failed' &&
                  checkResult.capability === 'automatic' &&
                  checkResult.hostTerminalProfileId &&
                  !isBusy && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        openUpgradeInHostTerminal(
                          undefined,
                          checkResult.hostTerminalProfileId
                        )
                      }
                    >
                      <TerminalSquare className="w-3.5 h-3.5" />
                      Open Host Terminal
                    </Button>
                  )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => setModalOpen(false)}
                >
                  {stage === 'completed' ? 'Done' : 'Close'}
                </Button>

                {checkResult.capability === 'automatic' && checkResult.updateAvailable && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => void handleTriggerUpgrade()}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {isBusy
                      ? 'Upgrading...'
                      : confirmRestart
                        ? 'Confirm Restart & Upgrade'
                        : 'Upgrade Docker Engine'}
                  </Button>
                )}

                {checkResult.capability === 'terminal-assisted' &&
                  checkResult.recommendedCommand && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() =>
                        openUpgradeInHostTerminal(
                          checkResult.recommendedCommand!,
                          checkResult.hostTerminalProfileId
                        )
                      }
                    >
                      <TerminalSquare className="w-3.5 h-3.5" />
                      Run in Host Terminal
                    </Button>
                  )}

                {(checkResult.capability === 'managed-externally' ||
                  checkResult.capability === 'manual-only') &&
                  (checkResult.recommendedCommand ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        void handleCopy(
                          checkResult.recommendedCommand!,
                          'Command copied',
                          setCopiedCmd
                        )
                      }
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy Command
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void openReleaseNotes()}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      View Releases
                    </Button>
                  ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
