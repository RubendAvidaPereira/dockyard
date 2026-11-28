import React from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowLeft,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  FolderTree,
  HardDrive,
  Play,
  RotateCw,
  Square,
  Terminal
} from 'lucide-react'
import { ContainerDetailTab, useAppStore } from '@/app/store/appStore'
import { queryKeys, useContainers, useEngineStatus } from '@/hooks/useDockerQueries'
import { Badge, Button } from '@/components/ui'
import { LogsTab } from './LogsTab'
import { FilesTab } from './FilesTab'
import { TerminalTab } from './TerminalTab'
import { StatsTab } from './StatsTab'
import { InspectTab } from './InspectTab'

interface ContainerDetailProps {
  containerId: string
}

export const ContainerDetail: React.FC<ContainerDetailProps> = ({ containerId }) => {
  const {
    containerDetailTab,
    containerInitialPath,
    containerTerminalWorkdir,
    setContainerDetailTab,
    closeContainerDetail,
    openVolumeDetail,
    addToast
  } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const { data: containers = [], refetch } = useContainers(engineStatus?.connected ?? false)

  const container = containers.find((c) => c.id === containerId)
  const { data: mounts = [] } = useQuery({
    queryKey: queryKeys.containerMounts(containerId),
    queryFn: () => window.harbor.getContainerMounts(containerId)
  })
  const volumeMounts = mounts.filter((m) => m.type === 'volume' && m.name)

  const handleAction = async (fn: () => Promise<void>, label: string): Promise<void> => {
    try {
      await fn()
      await refetch()
      addToast({ title: label, variant: 'success' })
    } catch (err) {
      addToast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const tabs: Array<{ id: ContainerDetailTab; label: string; icon: React.ReactNode }> = [
    { id: 'logs', label: 'Logs', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'files', label: 'Files', icon: <FolderTree className="w-3.5 h-3.5" /> },
    { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'stats', label: 'Stats', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'inspect', label: 'Inspect', icon: <FileCode2 className="w-3.5 h-3.5" /> }
  ]

  const targetNameOrId = container?.name || containerId

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-6 py-4 bg-surface border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button size="sm" variant="ghost" onClick={closeContainerDetail}>
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-semibold text-primary truncate">
                {container?.name ?? containerId.slice(0, 12)}
              </h1>
              <Badge
                variant={
                  container?.state === 'running'
                    ? 'success'
                    : container?.state === 'paused'
                      ? 'warning'
                      : 'muted'
                }
              >
                {container?.state ?? 'unknown'}
              </Badge>
              {volumeMounts.map((m) => (
                <button
                  key={`${m.name}:${m.destination}`}
                  onClick={() => openVolumeDetail(m.name!, 'data')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-accent-soft text-accent border border-accent/25 hover:bg-accent/20"
                  title={`Open volume ${m.name} (mounted at ${m.destination})`}
                >
                  <HardDrive className="w-3 h-3" />
                  {m.name}
                </button>
              ))}
            </div>
            <p className="text-xs text-secondary font-mono truncate">
              {container?.image ?? ''} · {container?.shortId ?? containerId.slice(0, 12)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {container?.state === 'running' && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  try {
                    const info = await window.harbor.getCliCommand({
                      target: 'container',
                      idOrName: targetNameOrId
                    })
                    await navigator.clipboard.writeText(info.command)
                    addToast({ title: 'CLI command copied', description: info.command, variant: 'success' })
                  } catch (err) {
                    addToast({
                      title: 'Failed to copy CLI command',
                      description: err instanceof Error ? err.message : String(err),
                      variant: 'danger'
                    })
                  }
                }}
                title="Copy docker exec command"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy CLI
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  try {
                    const info = await window.harbor.openExternalTerminal({
                      target: 'container',
                      idOrName: targetNameOrId
                    })
                    addToast({
                      title: 'Opened external terminal',
                      description: info.targetLabel,
                      variant: 'success'
                    })
                  } catch (err) {
                    addToast({
                      title: 'Failed to open terminal',
                      description: err instanceof Error ? err.message : String(err),
                      variant: 'danger'
                    })
                  }
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                External Terminal
              </Button>
            </>
          )}
          {container?.state === 'running' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  handleAction(() => window.harbor.restartContainer(containerId), 'Restarted')
                }
              >
                <RotateCw className="w-3.5 h-3.5" />
                Restart
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() =>
                  handleAction(() => window.harbor.stopContainer(containerId), 'Stopped')
                }
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                handleAction(() => window.harbor.startContainer(containerId), 'Started')
              }
            >
              <Play className="w-3.5 h-3.5" />
              Start
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="px-6 bg-sidebar/50 border-b border-border flex items-center gap-1">
        {tabs.map((t) => {
          const active = containerDetailTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setContainerDetailTab(t.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                active
                  ? 'border-accent text-accent'
                  : 'border-transparent text-secondary hover:text-primary'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          )
        })}
      </div>

      {/* Content */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {containerDetailTab === 'logs' && <LogsTab containerId={containerId} />}
        {containerDetailTab === 'files' && (
          <FilesTab
            containerId={containerId}
            isRunning={container?.state === 'running'}
          />
        )}
        {containerDetailTab === 'terminal' && (
          <TerminalTab
            containerId={containerId}
            containerName={container?.name}
            isRunning={container?.state === 'running'}
          />
        )}
        {containerDetailTab === 'stats' && (
          <StatsTab containerId={containerId} isRunning={container?.state === 'running'} />
        )}
        {containerDetailTab === 'inspect' && (
          <InspectTab containerId={containerId} isRunning={container?.state === 'running'} />
        )}
      </div>
    </div>
  )
}
