import React from 'react'
import { useAppStore } from '@/app/store/appStore'
import { XTermSession } from '@/components/shared/XTermSession'

interface TerminalTabProps {
  containerId: string
  containerName?: string
  isRunning: boolean
}

export const TerminalTab: React.FC<TerminalTabProps> = ({
  containerId,
  containerName,
  isRunning
}) => {
  const { containerTerminalWorkdir, addToast } = useAppStore()
  const targetRef = containerName || containerId

  return (
    <XTermSession
      mode="container"
      targetId={containerId}
      isAvailable={isRunning}
      unavailableTitle="Container is not running"
      unavailableDescription="Start this container to open an interactive shell session."
      initialWorkdir={containerTerminalWorkdir || '/'}
      onOpenExternalTerminal={async ({ workdir, shell, user }) => {
        try {
          const info = await window.harbor.openExternalTerminal({
            target: 'container',
            idOrName: targetRef,
            workdir,
            shell,
            user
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
      onCopyCliCommand={async ({ workdir, shell, user }) => {
        try {
          const info = await window.harbor.getCliCommand({
            target: 'container',
            idOrName: targetRef,
            workdir,
            shell,
            user
          })
          await navigator.clipboard.writeText(info.command)
          addToast({
            title: 'CLI command copied',
            description: info.command,
            variant: 'success'
          })
        } catch (err) {
          addToast({
            title: 'Failed to copy CLI command',
            description: err instanceof Error ? err.message : String(err),
            variant: 'danger'
          })
        }
      }}
    />
  )
}
