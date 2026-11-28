import React, { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Box,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderTree,
  Terminal,
  Trash2,
  Upload
} from 'lucide-react'
import { VolumeDetailTab, useAppStore } from '@/app/store/appStore'
import { queryKeys } from '@/hooks/useDockerQueries'
import { formatBytes } from '@/utils/format'
import { Badge, Button, Modal } from '@/components/ui'
import { DataTab } from './DataTab'
import { ContainersTab } from './ContainersTab'
import { TerminalTab } from './TerminalTab'
import { InspectTab } from './InspectTab'

interface VolumeDetailProps {
  volumeName: string
}

export const VolumeDetail: React.FC<VolumeDetailProps> = ({ volumeName }) => {
  const {
    volumeDetailTab,
    setVolumeDetailTab,
    closeVolumeDetail,
    openVolumeDetail,
    addToast
  } = useAppStore()
  const queryClient = useQueryClient()

  const [cloneOpen, setCloneOpen] = useState(false)
  const [cloneName, setCloneName] = useState(`${volumeName}-clone`)
  const [cloning, setCloning] = useState(false)

  const { data: detail, isLoading, refetch } = useQuery({
    queryKey: queryKeys.volumeDetail(volumeName),
    queryFn: () => window.harbor.getVolumeDetail(volumeName)
  })

  const handleOpenExternal = async (): Promise<void> => {
    try {
      const info = await window.harbor.openExternalTerminal({
        target: 'volume',
        idOrName: volumeName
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
  }

  const handleExportArchive = async (): Promise<void> => {
    try {
      const savePath = await window.harbor.pickSavePath(`${volumeName}.tar.gz`)
      if (!savePath) return
      const res = await window.harbor.exportVolumeArchive(volumeName, savePath, '/')
      addToast({
        title: 'Volume exported',
        description: `${formatBytes(res.bytesWritten)} written to ${res.destination}`,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleImportArchive = async (): Promise<void> => {
    try {
      const srcPath = await window.harbor.pickUploadFile(true)
      if (!srcPath) return
      await window.harbor.importVolumeArchive(volumeName, srcPath, '/')
      addToast({ title: 'Imported into volume', description: srcPath, variant: 'success' })
      await refetch()
    } catch (err) {
      addToast({
        title: 'Import failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleClone = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!cloneName.trim()) return
    setCloning(true)
    try {
      const created = await window.harbor.cloneVolume(volumeName, cloneName.trim())
      await queryClient.invalidateQueries({ queryKey: queryKeys.volumes })
      addToast({ title: 'Volume cloned', description: created.name, variant: 'success' })
      setCloneOpen(false)
      openVolumeDetail(created.name, 'data')
    } catch (err) {
      addToast({
        title: 'Clone failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setCloning(false)
    }
  }

  const handleDelete = async (): Promise<void> => {
    try {
      await window.harbor.removeVolume(volumeName)
      await queryClient.invalidateQueries({ queryKey: queryKeys.volumes })
      addToast({ title: 'Volume removed', description: volumeName, variant: 'success' })
      closeVolumeDetail()
    } catch (err) {
      addToast({
        title: 'Cannot remove volume',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const tabs: Array<{ id: VolumeDetailTab; label: string; icon: React.ReactNode }> = [
    { id: 'data', label: 'Data', icon: <FolderTree className="w-3.5 h-3.5" /> },
    {
      id: 'containers',
      label: `Containers (${detail?.containers.length ?? 0})`,
      icon: <Box className="w-3.5 h-3.5" />
    },
    { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'inspect', label: 'Inspect', icon: <FileCode2 className="w-3.5 h-3.5" /> }
  ]

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-6 py-4 bg-surface border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button size="sm" variant="ghost" onClick={closeVolumeDetail}>
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-semibold text-primary font-mono truncate">
                {volumeName}
              </h1>
              <Badge variant={detail?.inUse ? 'success' : 'muted'}>
                {detail?.inUse ? 'In Use' : 'Unused'}
              </Badge>
              {detail?.driver && <Badge variant="accent">{detail.driver}</Badge>}
              {typeof detail?.sizeBytes === 'number' && (
                <span className="text-xs font-mono text-secondary">
                  {formatBytes(detail.sizeBytes)}
                </span>
              )}
            </div>
            <p className="text-xs text-secondary font-mono truncate">
              {detail?.mountpoint ?? 'Loading...'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant="secondary" onClick={() => void handleOpenExternal()}>
            <ExternalLink className="w-3.5 h-3.5" />
            External Terminal
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleExportArchive()}>
            <Download className="w-3.5 h-3.5" />
            Export .tar.gz
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleImportArchive()}>
            <Upload className="w-3.5 h-3.5" />
            Import
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setCloneName(`${volumeName}-clone`)
              setCloneOpen(true)
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            Clone
          </Button>
          <Button size="sm" variant="danger" onClick={() => void handleDelete()}>
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-6 bg-sidebar/50 border-b border-border flex items-center gap-1">
        {tabs.map((t) => {
          const active = volumeDetailTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setVolumeDetailTab(t.id)}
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
        {volumeDetailTab === 'data' && <DataTab volumeName={volumeName} />}
        {volumeDetailTab === 'containers' && (
          <ContainersTab containers={detail?.containers ?? []} />
        )}
        {volumeDetailTab === 'terminal' && <TerminalTab volumeName={volumeName} />}
        {volumeDetailTab === 'inspect' &&
          (isLoading || !detail ? (
            <div className="p-6 text-xs text-secondary">Loading volume details...</div>
          ) : (
            <InspectTab detail={detail} />
          ))}
      </div>

      <Modal open={cloneOpen} title={`Clone "${volumeName}"`} onClose={() => setCloneOpen(false)}>
        <form onSubmit={handleClone} className="space-y-4 text-xs">
          <div>
            <label className="block text-secondary mb-1">New Volume Name</label>
            <input
              autoFocus
              value={cloneName}
              onChange={(e) => setCloneName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCloneOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={cloning || !cloneName.trim()}>
              {cloning ? 'Cloning...' : 'Clone Volume'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
