import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COMMAND_RESULT_HOLD_MS, useAppStore } from '../src/app/store/appStore'
import type { ContainerSummary } from '../src/domain/types'
import {
  buildMcpConfigSnippet,
  buildMcpEndpointUrl,
  formatDockerEventSummary,
  summarizeContainerHealth
} from '../src/utils/mcpConfig'

function makeContainer(overrides: Partial<ContainerSummary>): ContainerSummary {
  return {
    id: 'abcdef1234567890',
    shortId: 'abcdef123456',
    name: 'web',
    image: 'nginx:latest',
    imageId: 'sha256:123',
    command: 'nginx',
    created: 1700000000,
    state: 'running',
    status: 'Up 5 minutes',
    ports: [],
    labels: {},
    networks: ['bridge'],
    mountsCount: 0,
    ...overrides
  }
}

describe('buildMcpEndpointUrl', () => {
  it('formats the local Streamable HTTP MCP URL', () => {
    expect(buildMcpEndpointUrl(47832)).toBe('http://127.0.0.1:47832/mcp')
  })
})

describe('buildMcpConfigSnippet', () => {
  it('omits Authorization header when no token or whitespace-only token is given', () => {
    const noToken = JSON.parse(buildMcpConfigSnippet(47832))
    expect(noToken).toEqual({
      mcpServers: {
        dockyard: {
          type: 'http',
          url: 'http://127.0.0.1:47832/mcp'
        }
      }
    })

    const blankToken = JSON.parse(buildMcpConfigSnippet(47832, '   '))
    expect(blankToken.mcpServers.dockyard.headers).toBeUndefined()
  })

  it('includes trimmed Bearer Authorization header when token is provided', () => {
    const withToken = JSON.parse(buildMcpConfigSnippet(48000, '  secret-tok  '))
    expect(withToken).toEqual({
      mcpServers: {
        dockyard: {
          type: 'http',
          url: 'http://127.0.0.1:48000/mcp',
          headers: {
            Authorization: 'Bearer secret-tok'
          }
        }
      }
    })
  })
})

describe('summarizeContainerHealth', () => {
  it('counts running, unhealthy, restarting, and deduplicates attentionCount', () => {
    const containers: ContainerSummary[] = [
      makeContainer({ id: '1', state: 'running', status: 'Up 10m (healthy)' }),
      makeContainer({ id: '2', state: 'exited', status: 'Exited (0) 2m ago' }),
      makeContainer({ id: '3', state: 'running', status: 'Up 5m (unhealthy)' }),
      makeContainer({ id: '4', state: 'restarting', status: 'Restarting (1) 3s ago' }),
      makeContainer({ id: '5', state: 'dead', status: 'Dead' }),
      makeContainer({ id: '6', state: 'restarting', status: 'Restarting (unhealthy)' })
    ]

    expect(summarizeContainerHealth(containers)).toEqual({
      running: 2,
      total: 6,
      unhealthy: 2,
      restarting: 3,
      attentionCount: 4
    })
  })
})

describe('formatDockerEventSummary', () => {
  it('formats event type, action, and truncated 8-char id when present', () => {
    expect(
      formatDockerEventSummary({
        type: 'container',
        action: 'start',
        id: 'a1b2c3d4e5f67890',
        time: 1700000000
      })
    ).toBe('container start · a1b2c3d4')
  })

  it('omits id separator when id is absent', () => {
    expect(
      formatDockerEventSummary({
        type: 'system',
        action: 'reload',
        time: 1700000000
      })
    ).toBe('system reload')
  })
})

describe('footer command activity lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAppStore.getState().resetCommandActivity()
  })

  afterEach(() => {
    useAppStore.getState().resetCommandActivity()
    vi.useRealTimers()
  })

  it('tracks running commands, clamps progress, and auto-clears completion result', () => {
    const id = useAppStore.getState().startCommand('Pruning unused images...')
    expect(useAppStore.getState().activeCommands).toHaveLength(1)
    expect(useAppStore.getState().activeCommands[0]).toMatchObject({
      id,
      label: 'Pruning unused images...',
      status: 'running'
    })
    expect(useAppStore.getState().lastCommandResult).toBeNull()

    useAppStore.getState().updateCommandProgress(id, { progress: 140, label: 'Pulling (100%)...' })
    expect(useAppStore.getState().activeCommands[0].progress).toBe(100)
    expect(useAppStore.getState().activeCommands[0].label).toBe('Pulling (100%)...')

    useAppStore.getState().updateCommandProgress(id, { progress: -12 })
    expect(useAppStore.getState().activeCommands[0].progress).toBe(0)

    useAppStore.getState().finishCommand(id, { ok: true, label: 'Unused images pruned' })
    expect(useAppStore.getState().activeCommands).toHaveLength(0)
    expect(useAppStore.getState().lastCommandResult).toMatchObject({
      id,
      label: 'Unused images pruned',
      progress: 100,
      status: 'completed'
    })

    vi.advanceTimersByTime(COMMAND_RESULT_HOLD_MS)
    expect(useAppStore.getState().lastCommandResult).toBeNull()
  })

  it('keeps progress active across concurrent commands and handles failures', () => {
    const id1 = useAppStore.getState().startCommand('Pruning unused images...')
    const id2 = useAppStore.getState().startCommand('Stopping web...')
    expect(useAppStore.getState().activeCommands).toHaveLength(2)

    useAppStore.getState().finishCommand(id1, { ok: true, label: 'Unused images pruned' })
    expect(useAppStore.getState().activeCommands).toHaveLength(1)
    expect(useAppStore.getState().lastCommandResult).toBeNull()

    useAppStore.getState().finishCommand(id2, { ok: false, label: 'Failed to stop web' })
    expect(useAppStore.getState().activeCommands).toHaveLength(0)
    expect(useAppStore.getState().lastCommandResult).toMatchObject({
      id: id2,
      label: 'Failed to stop web',
      status: 'failed'
    })

    // Starting a new command cancels the previous hold timer immediately
    const id3 = useAppStore.getState().startCommand('Pruning unused networks...')
    expect(useAppStore.getState().lastCommandResult).toBeNull()
    vi.advanceTimersByTime(COMMAND_RESULT_HOLD_MS)
    expect(useAppStore.getState().activeCommands).toHaveLength(1)
    expect(useAppStore.getState().activeCommands[0].id).toBe(id3)
  })
})
