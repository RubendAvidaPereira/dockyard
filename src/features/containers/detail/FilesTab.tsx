import React, { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ContainerMount, FsEntry } from '@/domain/types'
import { queryKeys } from '@/hooks/useDockerQueries'
import { useAppStore } from '@/app/store/appStore'
import { formatBytes } from '@/utils/format'
import { FileExplorer } from '@/components/shared/FileExplorer'

interface FilesTabProps {
  containerId: string
  isRunning: boolean
}

export const FilesTab: React.FC<FilesTabProps> = ({ containerId, isRunning }) => {
  const {
    containerInitialPath,
    openContainerTerminal,
    openVolumeDetail,
    addToast
  } = useAppStore()

  const { data: mounts = [] } = useQuery({
    queryKey: queryKeys.containerMounts(containerId),
    queryFn: () => window.harbor.getContainerMounts(containerId)
  })

  const mountBadges = useMemo(() => {
    const map = new Map<string, ContainerMount>()
    for (const m of mounts) {
      if (m.destination) map.set(m.destination, m)
    }
    return map
  }, [mounts])

  const handleClickMount = async (mount: ContainerMount): Promise<void> => {
    if (mount.type === 'volume' && mount.name) {
      openVolumeDetail(mount.name, 'data')
      return
    }
    if (mount.type === 'bind' && mount.source) {
      try {
        await window.harbor.revealHostPath(mount.source)
      } catch (err) {
        addToast({
          title: 'Cannot open host path',
          description: err instanceof Error ? err.message : String(err),
          variant: 'warning'
        })
      }
    }
  }

  const handleDownload = async (entry: FsEntry): Promise<void> => {
    const savePath = await window.harbor.pickSavePath(entry.name)
    if (!savePath) return
    const res = await window.harbor.exportContainerPath(containerId, entry.path, savePath)
    addToast({
      title: 'Downloaded',
      description: `${formatBytes(res.bytesWritten)} saved to ${res.destination}`,
      variant: 'success'
    })
  }

  const handleUpload = async (dirPath: string): Promise<void> => {
    const srcPath = await window.harbor.pickUploadFile(true)
    if (!srcPath) return
    await window.harbor.importHostPathToContainer(containerId, srcPath, dirPath)
    addToast({ title: 'Uploaded', description: srcPath, variant: 'success' })
  }

  return (
    <FileExplorer
      rootLabel="/"
      initialPath={containerInitialPath || '/'}
      resetKey={containerId}
      onList={(dirPath) => window.harbor.listContainerFiles(containerId, dirPath)}
      onRead={(filePath) => window.harbor.readContainerFile(containerId, filePath)}
      onWrite={(req) => window.harbor.writeContainerFile(containerId, req)}
      onDelete={(targetPath) => window.harbor.deleteContainerFile(containerId, targetPath)}
      onMkdir={(dirPath) => window.harbor.mkdirContainer(containerId, dirPath)}
      onRename={(oldPath, newPath) =>
        window.harbor.renameContainerFile(containerId, oldPath, newPath)
      }
      onDownload={handleDownload}
      onUpload={handleUpload}
      onOpenTerminal={
        isRunning ? (dirPath) => openContainerTerminal(containerId, dirPath) : undefined
      }
      mountBadges={mountBadges}
      onClickMount={(m) => void handleClickMount(m)}
    />
  )
}
