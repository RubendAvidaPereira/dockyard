import React from 'react'
import type { FsEntry } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { formatBytes } from '@/utils/format'
import { FileExplorer } from '@/components/shared/FileExplorer'

interface DataTabProps {
  volumeName: string
}

export const DataTab: React.FC<DataTabProps> = ({ volumeName }) => {
  const { openVolumeDetail, addToast } = useAppStore()

  const handleDownload = async (entry: FsEntry): Promise<void> => {
    const savePath = await window.harbor.pickSavePath(entry.name)
    if (!savePath) return
    const res = await window.harbor.exportVolumeFile(volumeName, entry.path, savePath)
    addToast({
      title: 'Downloaded',
      description: `${formatBytes(res.bytesWritten)} saved to ${res.destination}`,
      variant: 'success'
    })
  }

  const handleUpload = async (dirPath: string): Promise<void> => {
    const srcPath = await window.harbor.pickUploadFile(true)
    if (!srcPath) return
    await window.harbor.importHostToVolume(volumeName, srcPath, dirPath)
    addToast({ title: 'Uploaded', description: srcPath, variant: 'success' })
  }

  return (
    <FileExplorer
      rootLabel={volumeName}
      initialPath="/"
      resetKey={volumeName}
      loadingHint="Starting lightweight volume helper container (first open may pull busybox:musl)..."
      onList={(subPath) => window.harbor.listVolumeFiles(volumeName, subPath)}
      onRead={(subPath) => window.harbor.readVolumeFile(volumeName, subPath)}
      onWrite={(req) => window.harbor.writeVolumeFile(volumeName, req)}
      onDelete={(subPath) => window.harbor.deleteVolumeFile(volumeName, subPath)}
      onMkdir={(subPath) => window.harbor.mkdirVolume(volumeName, subPath)}
      onRename={(oldSubPath, newSubPath) =>
        window.harbor.renameVolumeFile(volumeName, oldSubPath, newSubPath)
      }
      onDownload={handleDownload}
      onUpload={handleUpload}
      onOpenTerminal={(dirPath) => openVolumeDetail(volumeName, 'terminal', dirPath)}
    />
  )
}
