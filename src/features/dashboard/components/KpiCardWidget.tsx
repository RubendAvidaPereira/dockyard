import React from 'react'
import { Blocks, Box, HardDrive, Layers, Network } from 'lucide-react'
import type { NavSection } from '@/app/store/appStore'
import type {
  ContainerSummary,
  ImageSummary,
  NetworkSummary,
  StackSummary,
  SystemDiskUsage,
  VolumeSummary
} from '@/domain/types'
import { formatBytes } from '@/utils/format'
import type { KpiCardId } from '@/features/dashboard/dashboardLayout'

export interface KpiCardWidgetProps {
  kpiId: KpiCardId
  customizeMode: boolean
  compact?: boolean
  containers: ContainerSummary[]
  stacks: StackSummary[]
  images: ImageSummary[]
  volumes: VolumeSummary[]
  networks: NetworkSummary[]
  df?: SystemDiskUsage
  onNavigate: (nav: NavSection) => void
}

export const KpiCardWidget: React.FC<KpiCardWidgetProps> = ({
  kpiId,
  customizeMode,
  compact = false,
  containers,
  stacks,
  images,
  volumes,
  networks,
  df,
  onNavigate
}) => {
  const runningContainers = containers.filter((c) => c.state === 'running')
  const pausedContainers = containers.filter((c) => c.state === 'paused')
  const stoppedContainers = Math.max(
    0,
    containers.length - runningContainers.length - pausedContainers.length
  )
  const runningStacks = stacks.filter((s) => s.status === 'running' || s.status === 'partial')
  const unusedImages = images.filter((i) => !i.inUse).length
  const unusedVolumes = volumes.filter((v) => !v.inUse).length
  const connectedEndpoints = networks.reduce((sum, n) => sum + n.containers.length, 0)

  const totalContainers = Math.max(1, containers.length)
  const runPct = (runningContainers.length / totalContainers) * 100
  const pausePct = (pausedContainers.length / totalContainers) * 100

  let nav: NavSection = 'containers'
  let content: React.ReactNode = null

  const headerMb = compact ? 'mb-1' : 'mb-1.5'
  const valueClass = compact ? 'text-xl leading-6 font-semibold text-primary' : 'text-2xl font-semibold text-primary'
  const subtitleClass = compact ? 'text-[11px] leading-4 text-secondary mt-0.5 truncate' : 'text-xs text-secondary mt-1 truncate'
  const barWrapClass = compact ? 'mt-1.5 h-1' : 'mt-2 h-1.5'
  const sizeClass = compact ? 'p-2.5 min-h-[92px]' : 'p-3.5 min-h-[120px]'

  switch (kpiId) {
    case 'containers':
      nav = 'containers'
      content = (
        <>
          <div className={`flex items-center justify-between ${headerMb}`}>
            <span className="text-xs font-medium text-secondary">Containers</span>
            <Box className="w-4 h-4 text-accent shrink-0" />
          </div>
          <div className={valueClass}>{containers.length}</div>
          <div className={subtitleClass}>
            <span className="text-success font-medium">{runningContainers.length} running</span> ·{' '}
            {stoppedContainers} stopped
          </div>
          <div className={`${barWrapClass} rounded-full bg-elevated overflow-hidden flex`}>
            {containers.length > 0 && (
              <>
                <div className="bg-success h-full" style={{ width: `${runPct}%` }} />
                <div className="bg-warning h-full" style={{ width: `${pausePct}%` }} />
              </>
            )}
          </div>
        </>
      )
      break
    case 'stacks':
      nav = 'stacks'
      content = (
        <>
          <div className={`flex items-center justify-between ${headerMb}`}>
            <span className="text-xs font-medium text-secondary">Stacks</span>
            <Blocks className="w-4 h-4 text-accent shrink-0" />
          </div>
          <div className={valueClass}>{stacks.length}</div>
          <div className={subtitleClass}>
            <span className="text-success font-medium">{runningStacks.length} active</span> ·{' '}
            {stacks.filter((s) => s.autoStart).length} auto-launch
          </div>
          <div className={barWrapClass} aria-hidden="true" />
        </>
      )
      break
    case 'images':
      nav = 'images'
      content = (
        <>
          <div className={`flex items-center justify-between ${headerMb}`}>
            <span className="text-xs font-medium text-secondary">Images</span>
            <Layers className="w-4 h-4 text-accent shrink-0" />
          </div>
          <div className={valueClass}>{images.length}</div>
          <div className={subtitleClass}>
            {formatBytes(df?.imagesSize ?? 0)} ·{' '}
            <span className={unusedImages > 0 ? 'text-warning font-medium' : ''}>
              {unusedImages} unused
            </span>
          </div>
          <div className={barWrapClass} aria-hidden="true" />
        </>
      )
      break
    case 'volumes':
      nav = 'volumes'
      content = (
        <>
          <div className={`flex items-center justify-between ${headerMb}`}>
            <span className="text-xs font-medium text-secondary">Volumes</span>
            <HardDrive className="w-4 h-4 text-accent shrink-0" />
          </div>
          <div className={valueClass}>{volumes.length}</div>
          <div className={subtitleClass}>
            {formatBytes(df?.volumesSize ?? 0)} ·{' '}
            <span className={unusedVolumes > 0 ? 'text-warning font-medium' : ''}>
              {unusedVolumes} unused
            </span>
          </div>
          <div className={barWrapClass} aria-hidden="true" />
        </>
      )
      break
    case 'networks':
      nav = 'networks'
      content = (
        <>
          <div className={`flex items-center justify-between ${headerMb}`}>
            <span className="text-xs font-medium text-secondary">Networks</span>
            <Network className="w-4 h-4 text-accent shrink-0" />
          </div>
          <div className={valueClass}>{networks.length}</div>
          <div className={subtitleClass}>
            {connectedEndpoints} connected endpoint{connectedEndpoints === 1 ? '' : 's'}
          </div>
          <div className={barWrapClass} aria-hidden="true" />
        </>
      )
      break
  }

  if (customizeMode) {
    return (
      <div
        className={`w-full text-left rounded-xl bg-surface border border-border ${sizeClass} h-full flex flex-col justify-between`}
      >
        {content}
      </div>
    )
  }

  return (
    <button
      type="button"
      data-allow-drag="true"
      onClick={() => onNavigate(nav)}
      className={`w-full text-left rounded-xl bg-surface hover:bg-elevated/50 border border-border ${sizeClass} h-full flex flex-col justify-between transition-colors cursor-grab active:cursor-grabbing`}
    >
      {content}
    </button>
  )
}
