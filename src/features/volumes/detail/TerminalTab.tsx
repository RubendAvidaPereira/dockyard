import React from 'react'
import { useAppStore } from '@/app/store/appStore'
import { XTermSession } from '@/components/shared/XTermSession'

interface TerminalTabProps {
  volumeName: string
}

export const TerminalTab: React.FC<TerminalTabProps> = ({ volumeName }) => {
  const { volumeTerminalSubpath, addToast } = useAppStore()

  return (
    <XTermSession
      mode="volume"
      targetId={volumeName}
      isAvailable={true}
      initialWorkdir={volumeTerminalSubpath || '/'}
      onOpenExternalTerminal={async ({ workdir }) => {
        const info = await window.harbor.openExternalTerminal({
          target: 'volume',
          idOrName: volumeName,
          workdir
        })
        addToast({
          title: 'Opened external terminal',
          description: info.targetLabel,
          variant: 'success'
        })
      }}
      onCopyCliCommand={async ({ workdir }) => {
        const info = await window.harbor.getCliCommand({
          target: 'volume',
          idOrName: volumeName,
          workdir
        })
        await navigator.clipboard.writeText(info.command)
        addToast({
          title: 'CLI command copied',
          description: info.command,
          variant: 'success'
        })
      }}
    />
  )
}
