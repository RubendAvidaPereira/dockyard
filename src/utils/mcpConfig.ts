import type { ContainerSummary, DockerEventMessage } from '@/domain/types'

export function buildMcpEndpointUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`
}

export function buildMcpConfigSnippet(port: number, authToken?: string): string {
  const url = buildMcpEndpointUrl(port)
  const trimmedToken = authToken?.trim()
  const serverConfig: Record<string, unknown> = {
    type: 'http',
    url
  }
  if (trimmedToken) {
    serverConfig.headers = {
      Authorization: `Bearer ${trimmedToken}`
    }
  }
  return JSON.stringify({ mcpServers: { dockyard: serverConfig } }, null, 2)
}

export interface ContainerHealthSummary {
  running: number
  total: number
  unhealthy: number
  restarting: number
  attentionCount: number
}

export function summarizeContainerHealth(containers: ContainerSummary[]): ContainerHealthSummary {
  let running = 0
  let unhealthy = 0
  let restarting = 0
  let attentionCount = 0

  for (const c of containers) {
    if (c.state === 'running') {
      running += 1
    }
    const isUnhealthy = /\(unhealthy\)/i.test(c.status)
    const isRestartingOrDead = c.state === 'restarting' || c.state === 'dead'
    if (isUnhealthy) {
      unhealthy += 1
    }
    if (isRestartingOrDead) {
      restarting += 1
    }
    if (isUnhealthy || isRestartingOrDead) {
      attentionCount += 1
    }
  }

  return {
    running,
    total: containers.length,
    unhealthy,
    restarting,
    attentionCount
  }
}

export function formatDockerEventSummary(event: DockerEventMessage): string {
  const base = `${event.type} ${event.action}`
  return event.id ? `${base} · ${event.id.slice(0, 8)}` : base
}
