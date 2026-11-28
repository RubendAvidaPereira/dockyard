import { describe, expect, it } from 'vitest'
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
