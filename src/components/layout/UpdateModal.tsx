import React from 'react'
import { ArrowUpCircle, Check, Copy, Download, ExternalLink, RefreshCw } from 'lucide-react'
import { Badge, Button, Modal } from '@/components/ui'
import { useAppStore } from '@/app/store/appStore'
import { useAppUpdater } from '@/hooks/useAppUpdater'
import { usePlatformInfo } from '@/hooks/useDockerQueries'
import { formatBytes } from '@/utils/format'

export const UpdateModal: React.FC = () => {
  const { addToast } = useAppStore()
  const { data: platform } = usePlatformInfo()
  const { status, updateInfo, progress, error, modalOpen, setModalOpen, installUpdate, openReleasePage } =
    useAppUpdater()
  const [copiedApt, setCopiedApt] = React.useState(false)

  if (!modalOpen || !updateInfo) return null

  const isBusy = status === 'downloading' || status === 'installing'
  const isPortable = updateInfo.installMode === 'portable'
  const isManual = updateInfo.installMode === 'manual'
  const isLinux = platform?.os === 'linux'
  const nextVersion = updateInfo.version ?? 'latest'
  const debInstallCmd = `sudo apt install ./dockyard_${nextVersion}_amd64.deb`

  const percent =
    progress?.percent !== undefined
      ? Math.min(100, Math.max(0, Math.round(progress.percent)))
      : undefined

  const handleCopyApt = async (): Promise<void> => {
    await navigator.clipboard.writeText(debInstallCmd)
    setCopiedApt(true)
    addToast({
      title: 'Command copied',
      description: debInstallCmd,
      variant: 'success'
    })
    setTimeout(() => setCopiedApt(false), 2000)
  }

  return (
    <Modal
      open={modalOpen}
      onClose={() => {
        if (!isBusy) setModalOpen(false)
      }}
      title="Dockyard Update Available"
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-base/60 border border-border">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-accent-soft text-accent shrink-0">
              <ArrowUpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-primary">
                v{updateInfo.currentVersion} &rarr; v{nextVersion}
              </div>
              {updateInfo.pubDate && (
                <div className="text-[11px] text-secondary">
                  Released {new Date(updateInfo.pubDate).toLocaleDateString()}
                </div>
              )}
            </div>
          </div>
          <Badge variant="accent">
            {isPortable ? 'Portable' : isManual ? (isLinux ? 'Linux .deb' : 'Manual') : 'Installer'}
          </Badge>
        </div>

        {updateInfo.notes && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-secondary">Release Notes</div>
            <div className="max-h-48 overflow-y-auto rounded-xl bg-base/70 border border-border p-3 text-xs text-primary whitespace-pre-wrap font-mono leading-relaxed">
              {updateInfo.notes}
            </div>
          </div>
        )}

        {isPortable && (
          <div className="rounded-xl bg-base/50 border border-border p-3 text-xs text-secondary leading-relaxed">
            You are running <strong className="text-primary">Dockyard Portable</strong>. Download
            the latest <code className="font-mono text-primary">Dockyard-Portable-{nextVersion}-x64.zip</code>{' '}
            from GitHub Releases and extract it over your folder — your{' '}
            <code className="font-mono text-primary">portable.flag</code> and{' '}
            <code className="font-mono text-primary">data/</code> directory are preserved.
          </div>
        )}

        {isManual && (
          <div className="rounded-xl bg-base/50 border border-border p-3 space-y-2 text-xs text-secondary leading-relaxed">
            <p>
              {isLinux
                ? 'Download the updated Debian package from GitHub Releases and install it with apt:'
                : 'In-app automatic installation is not enabled for this build. Download the installer from GitHub Releases:'}
            </p>
            {isLinux && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-base border border-border px-2.5 py-1.5">
                <code className="font-mono text-[11px] text-primary truncate">{debInstallCmd}</code>
                <Button size="sm" variant="ghost" onClick={() => void handleCopyApt()}>
                  {copiedApt ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                </Button>
              </div>
            )}
          </div>
        )}

        {isBusy && (
          <div className="space-y-2 rounded-xl bg-base/60 border border-border p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-primary">
                <RefreshCw className="w-3.5 h-3.5 text-accent animate-spin" />
                {status === 'installing'
                  ? progress?.message ?? 'Installing update & restarting...'
                  : 'Downloading update package...'}
              </span>
              <span className="font-mono text-secondary">
                {percent !== undefined ? `${percent}%` : ''}
                {progress?.downloadedBytes
                  ? progress.totalBytes
                    ? ` (${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)})`
                    : ` (${formatBytes(progress.downloadedBytes)})`
                  : ''}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-elevated overflow-hidden">
              <div
                className="h-full bg-accent transition-all duration-200"
                style={{ width: `${status === 'installing' ? 100 : (percent ?? 25)}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-danger/10 border border-danger/30 px-3 py-2 text-xs text-danger break-words">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
          <Button variant="ghost" size="sm" onClick={() => void openReleasePage()} disabled={isBusy}>
            <ExternalLink className="w-3.5 h-3.5" />
            View on GitHub
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setModalOpen(false)} disabled={isBusy}>
              Later
            </Button>
            {updateInfo.installMode === 'in-app' ? (
              <Button variant="primary" size="sm" onClick={() => void installUpdate()} disabled={isBusy}>
                <Download className="w-3.5 h-3.5" />
                {isBusy ? 'Updating...' : 'Download & Install'}
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={() => void openReleasePage()}>
                <ExternalLink className="w-3.5 h-3.5" />
                {isPortable ? 'Download Portable ZIP' : 'Download Update'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
