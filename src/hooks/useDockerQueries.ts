import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { DockerEngineStatus } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'

export const queryKeys = {
  platformInfo: ['system', 'platform-info'] as const,
  engineStatus: ['engine', 'status'] as const,
  systemInfo: ['engine', 'info'] as const,
  diskUsage: ['engine', 'df'] as const,
  wslDistros: ['engine', 'wsl-distros'] as const,
  sshConfigHosts: ['engine', 'ssh-config-hosts'] as const,
  daemonConfig: (wslDistro?: string) =>
    ['engine', 'daemon-config', wslDistro ?? 'active'] as const,
  containers: ['containers'] as const,
  containerInspect: (id: string) => ['containers', 'inspect', id] as const,
  containerMounts: (id: string) => ['containers', 'mounts', id] as const,
  containerTop: (id: string) => ['containers', 'top', id] as const,
  containerHealth: (id: string) => ['containers', 'health', id] as const,
  stacks: ['stacks'] as const,
  images: ['images'] as const,
  volumes: ['volumes'] as const,
  volumeDetail: (name: string) => ['volumes', 'detail', name] as const,
  networks: ['networks'] as const,
  settings: ['settings'] as const,
  mcpStatus: ['mcp', 'status'] as const,
  hostShellProfiles: ['host-terminal', 'profiles'] as const
}

export function usePlatformInfo() {
  return useQuery({
    queryKey: queryKeys.platformInfo,
    queryFn: () => window.harbor.getPlatformInfo(),
    staleTime: Infinity
  })
}

export function useEngineStatus() {
  return useQuery({
    queryKey: queryKeys.engineStatus,
    queryFn: () => window.harbor.getEngineStatus(),
    refetchInterval: 10000
  })
}

export function useWslDistros(enabled = true) {
  return useQuery({
    queryKey: queryKeys.wslDistros,
    queryFn: () => window.harbor.listWslDistros(),
    enabled,
    staleTime: 15000
  })
}

export function useSshConfigHosts(enabled = true) {
  return useQuery({
    queryKey: queryKeys.sshConfigHosts,
    queryFn: () => window.harbor.listSshConfigHosts(),
    enabled,
    staleTime: 30000
  })
}

export function useDaemonConfig(wslDistro?: string) {
  return useQuery({
    queryKey: queryKeys.daemonConfig(wslDistro),
    queryFn: () => window.harbor.getDaemonConfig(wslDistro),
    staleTime: 10000
  })
}

export function useSystemInfo(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.systemInfo,
    queryFn: () => window.harbor.getSystemInfo(),
    enabled
  })
}

export function useDiskUsage(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.diskUsage,
    queryFn: () => window.harbor.getDiskUsage(),
    enabled
  })
}

export function useContainers(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.containers,
    queryFn: () => window.harbor.listContainers(),
    enabled,
    refetchInterval: 15000
  })
}

export function useStacks(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.stacks,
    queryFn: () => window.harbor.listStacks(),
    enabled,
    refetchInterval: 15000
  })
}

export function useImages(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.images,
    queryFn: () => window.harbor.listImages(),
    enabled
  })
}

export function useVolumes(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.volumes,
    queryFn: () => window.harbor.listVolumes(),
    enabled
  })
}

export function useNetworks(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.networks,
    queryFn: () => window.harbor.listNetworks(),
    enabled
  })
}

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => window.harbor.getSettings()
  })
}

export function useMcpStatus() {
  return useQuery({
    queryKey: queryKeys.mcpStatus,
    queryFn: () => window.harbor.getMcpStatus(),
    refetchInterval: 5000
  })
}

export function useHostShellProfiles() {
  return useQuery({
    queryKey: queryKeys.hostShellProfiles,
    queryFn: () => window.harbor.listHostShellProfiles(),
    staleTime: 15000
  })
}

export function useDockerEventsSubscription(): void {
  const queryClient = useQueryClient()
  const lastPromptedRef = useRef<string | null>(null)

  useEffect(() => {
    const unsubEvent = window.harbor.onDockerEvent((evt) => {
      useAppStore.getState().pushDockerEvent(evt)
      if (evt.type === 'container') {
        queryClient.invalidateQueries({ queryKey: queryKeys.containers })
        queryClient.invalidateQueries({ queryKey: queryKeys.stacks })
        queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
        if (evt.id) {
          queryClient.invalidateQueries({ queryKey: queryKeys.containerInspect(evt.id) })
        }
      } else if (evt.type === 'image') {
        queryClient.invalidateQueries({ queryKey: queryKeys.images })
        queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
      } else if (evt.type === 'volume') {
        queryClient.invalidateQueries({ queryKey: queryKeys.volumes })
        queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
      } else if (evt.type === 'network') {
        queryClient.invalidateQueries({ queryKey: queryKeys.networks })
        queryClient.invalidateQueries({ queryKey: queryKeys.stacks })
      }
    })

    const unsubStatus = window.harbor.onEngineStatusChanged((status: DockerEngineStatus) => {
      queryClient.setQueryData(queryKeys.engineStatus, status)
      queryClient.invalidateQueries({ queryKey: ['engine', 'daemon-config'] })
      queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo })
      queryClient.invalidateQueries({ queryKey: queryKeys.diskUsage })
      queryClient.invalidateQueries({ queryKey: queryKeys.containers })
      queryClient.invalidateQueries({ queryKey: queryKeys.stacks })
      queryClient.invalidateQueries({ queryKey: queryKeys.images })
      queryClient.invalidateQueries({ queryKey: queryKeys.volumes })
      queryClient.invalidateQueries({ queryKey: queryKeys.networks })

      if (status.connected || status.connecting) {
        lastPromptedRef.current = null
        return
      }
      if (status.sshPassphraseRequired) {
        const promptKey = `${status.sshTargetId ?? ''}|${status.endpoint}|${status.sshKeyPath ?? ''}`
        const store = useAppStore.getState()
        if (!store.sshPassphrasePrompt && lastPromptedRef.current !== promptKey) {
          lastPromptedRef.current = promptKey
          void window.harbor
            .getSettings()
            .then((settings) => {
              const latestStore = useAppStore.getState()
              if (latestStore.sshPassphrasePrompt) return
              const saved = status.sshTargetId
                ? settings.sshTargets?.find((t) => t.id === status.sshTargetId)
                : undefined
              latestStore.openSshPassphrasePrompt({
                mode: 'connect',
                targetId: saved?.id ?? status.sshTargetId,
                targetLabel: saved?.name ?? status.targetLabel.replace(/\s*\(Offline\)$/, ''),
                url: saved?.url ?? (status.endpoint || settings.connection.sshHost || settings.connection.customHost || ''),
                keyPath: status.sshKeyPath,
                connectionConfig: saved
                  ? {
                      mode: 'ssh',
                      sshTargetId: saved.id,
                      sshHost: saved.url,
                      sshAuthMethod: saved.authMethod ?? 'key',
                      sshIdentityFile: saved.identityFile,
                      sshRemoteSocket: saved.remoteSocket
                    }
                  : { ...settings.connection, sshPassphrase: undefined }
              })
            })
            .catch(() => {})
        }
      }
    })

    const unsubStackOp = window.harbor.onStackOpStatus((evt) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.stacks })
      queryClient.invalidateQueries({ queryKey: queryKeys.containers })
      if (evt.autoLaunch && evt.status === 'success') {
        useAppStore.getState().addToast({
          title: 'Auto-launched stack',
          description: evt.stackName,
          variant: 'success'
        })
      } else if (evt.autoLaunch && evt.status === 'error') {
        useAppStore.getState().addToast({
          title: `Auto-launch failed: ${evt.stackName}`,
          description: evt.error,
          variant: 'danger'
        })
      }
    })

    return () => {
      unsubEvent()
      unsubStatus()
      unsubStackOp()
    }
  }, [queryClient])
}
