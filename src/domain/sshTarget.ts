import type { SshConfigHostInfo } from './types'

export interface SshUrlValidationResult {
  valid: boolean
  normalized?: string
  displayLabel?: string
  error?: string
}

const CONTROL_OR_WHITESPACE_RE = /[\s\u0000-\u001f\u007f]/

export function validateSshTargetUrl(raw: string): SshUrlValidationResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { valid: false, error: 'SSH URL is required (e.g. ssh://user@vps.example.com).' }
  }
  if (!/^ssh:\/\//i.test(trimmed)) {
    return { valid: false, error: 'SSH URL must start with ssh:// (e.g. ssh://user@host).' }
  }
  if (CONTROL_OR_WHITESPACE_RE.test(trimmed)) {
    return { valid: false, error: 'SSH URL cannot contain whitespace or control characters.' }
  }

  const afterScheme = trimmed.slice(6)
  if (!afterScheme) {
    return { valid: false, error: 'SSH URL is missing a hostname or ~/.ssh/config alias.' }
  }

  const slashIdx = afterScheme.indexOf('/')
  const authority = slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx)
  const urlPath = slashIdx === -1 ? undefined : afterScheme.slice(slashIdx)

  if (!authority) {
    return { valid: false, error: 'SSH URL is missing a hostname or ~/.ssh/config alias.' }
  }

  let user: string | undefined
  let hostPort = authority
  const atIdx = authority.indexOf('@')
  if (atIdx !== -1) {
    user = authority.slice(0, atIdx)
    hostPort = authority.slice(atIdx + 1)
    if (hostPort.includes('@')) {
      return { valid: false, error: "SSH URL contains multiple '@' characters." }
    }
    if (!user) {
      return { valid: false, error: "SSH username before '@' cannot be empty." }
    }
    if (user.startsWith('-')) {
      return { valid: false, error: "SSH username cannot start with '-'." }
    }
  }

  if (!hostPort) {
    return { valid: false, error: 'SSH URL is missing a hostname.' }
  }

  let host: string
  let port: number | undefined

  if (hostPort.startsWith('[')) {
    const closeIdx = hostPort.indexOf(']')
    if (closeIdx === -1) {
      return { valid: false, error: "Unclosed '[' in IPv6 SSH hostname." }
    }
    host = hostPort.slice(1, closeIdx)
    const rest = hostPort.slice(closeIdx + 1)
    if (!host) {
      return { valid: false, error: "IPv6 SSH hostname inside '[]' cannot be empty." }
    }
    if (host.startsWith('-')) {
      return { valid: false, error: "SSH hostname cannot start with '-'." }
    }
    if (rest) {
      if (!rest.startsWith(':')) {
        return { valid: false, error: "Unexpected characters after IPv6 ']' in SSH URL." }
      }
      const portStr = rest.slice(1)
      if (!/^\d+$/.test(portStr)) {
        return { valid: false, error: `Invalid SSH port '${portStr}'.` }
      }
      const parsedPort = Number(portStr)
      if (parsedPort < 1 || parsedPort > 65535) {
        return { valid: false, error: `Invalid SSH port '${portStr}' (must be 1..65535).` }
      }
      port = parsedPort
    }
  } else {
    const colonIdx = hostPort.indexOf(':')
    if (colonIdx !== -1) {
      host = hostPort.slice(0, colonIdx)
      const portStr = hostPort.slice(colonIdx + 1)
      if (portStr.includes(':')) {
        return {
          valid: false,
          error: 'IPv6 addresses must be wrapped in square brackets, e.g. ssh://[::1].'
        }
      }
      if (!host) {
        return { valid: false, error: 'SSH hostname cannot be empty.' }
      }
      if (host.startsWith('-')) {
        return { valid: false, error: "SSH hostname cannot start with '-'." }
      }
      if (!/^\d+$/.test(portStr)) {
        return { valid: false, error: `Invalid SSH port '${portStr}'.` }
      }
      const parsedPort = Number(portStr)
      if (parsedPort < 1 || parsedPort > 65535) {
        return { valid: false, error: `Invalid SSH port '${portStr}' (must be 1..65535).` }
      }
      port = parsedPort
    } else {
      host = hostPort
      if (host.startsWith('-')) {
        return { valid: false, error: "SSH hostname cannot start with '-'." }
      }
    }
  }

  let socketSuffix = ''
  if (urlPath !== undefined && urlPath !== '/') {
    if (!urlPath.startsWith('/') || urlPath.includes(':')) {
      return { valid: false, error: 'Remote Docker socket path must be a valid Unix path.' }
    }
    if (urlPath !== '/var/run/docker.sock') {
      socketSuffix = urlPath
    }
  }

  const formattedHost = host.includes(':') ? `[${host}]` : host
  const userPrefix = user ? `${user}@` : ''
  const portSuffix = port !== undefined ? `:${port}` : ''
  const displayLabel = `${userPrefix}${formattedHost}${portSuffix}`
  const normalized = `ssh://${displayLabel}${socketSuffix}`

  return {
    valid: true,
    normalized,
    displayLabel
  }
}

export function buildSshUrlFromConfigHost(host: SshConfigHostInfo): string {
  return `ssh://${host.alias}`
}

export function formatSshConfigHostDetail(host: SshConfigHostInfo): string {
  const destHost = host.hostName || host.alias
  const userPart = host.user ? `${host.user}@` : ''
  const portPart = host.port ? `:${host.port}` : ''
  return `${userPart}${destHost}${portPart}`
}

export interface SshUrlParts {
  host: string
  username: string
  port: string
  remoteSocket: string
}

export function parseSshUrlParts(raw: string): SshUrlParts {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { host: '', username: '', port: '', remoteSocket: '' }
  }
  const withoutScheme = /^ssh:\/\//i.test(trimmed) ? trimmed.slice(6) : trimmed
  const slashIdx = withoutScheme.indexOf('/')
  const authority = slashIdx === -1 ? withoutScheme : withoutScheme.slice(0, slashIdx)
  const urlPath = slashIdx === -1 ? '' : withoutScheme.slice(slashIdx)

  let username = ''
  let hostPort = authority
  const atIdx = authority.indexOf('@')
  if (atIdx !== -1) {
    username = authority.slice(0, atIdx)
    hostPort = authority.slice(atIdx + 1)
  }

  let host = hostPort
  let port = ''
  if (hostPort.startsWith('[')) {
    const closeIdx = hostPort.indexOf(']')
    if (closeIdx !== -1) {
      host = hostPort.slice(0, closeIdx + 1)
      const rest = hostPort.slice(closeIdx + 1)
      if (rest.startsWith(':')) {
        port = rest.slice(1)
      }
    }
  } else {
    const colonIdx = hostPort.indexOf(':')
    if (colonIdx !== -1) {
      host = hostPort.slice(0, colonIdx)
      port = hostPort.slice(colonIdx + 1)
    }
  }

  const remoteSocket =
    urlPath && urlPath !== '/' && urlPath !== '/var/run/docker.sock' ? urlPath : ''

  return {
    host,
    username,
    port,
    remoteSocket
  }
}

export interface BuildSshUrlFieldsInput {
  host: string
  username?: string
  port?: string
  remoteSocket?: string
}

export interface BuildSshUrlFieldsResult {
  valid: boolean
  url?: string
  displayLabel?: string
  error?: string
}

export function buildSshUrlFromFields(input: BuildSshUrlFieldsInput): BuildSshUrlFieldsResult {
  const rawHost = input.host.trim()
  const rawUser = (input.username ?? '').trim()
  const rawPort = (input.port ?? '').trim()
  const rawSocket = (input.remoteSocket ?? '').trim()

  if (!rawHost) {
    return { valid: false, error: 'Host or IP address is required.' }
  }
  if (/^ssh:\/\//i.test(rawHost)) {
    const validated = validateSshTargetUrl(rawHost)
    return {
      valid: validated.valid,
      url: validated.normalized,
      displayLabel: validated.displayLabel,
      error: validated.error
    }
  }
  if (CONTROL_OR_WHITESPACE_RE.test(rawHost) || rawHost.includes('@') || rawHost.includes('/')) {
    return { valid: false, error: 'Enter only the hostname or IP address in the Host field.' }
  }
  if (rawHost.startsWith('-')) {
    return { valid: false, error: "Host cannot start with '-'." }
  }
  if (rawUser && (CONTROL_OR_WHITESPACE_RE.test(rawUser) || rawUser.includes('@') || rawUser.startsWith('-'))) {
    return { valid: false, error: 'SSH username is invalid.' }
  }

  let portPart = ''
  if (rawPort && rawPort !== '22') {
    if (!/^\d+$/.test(rawPort)) {
      return { valid: false, error: `Invalid SSH port '${rawPort}'.` }
    }
    const p = Number(rawPort)
    if (p < 1 || p > 65535) {
      return { valid: false, error: `Invalid SSH port '${rawPort}' (must be 1..65535).` }
    }
    portPart = `:${p}`
  } else if (rawPort === '22') {
    portPart = ''
  }

  const formattedHost =
    rawHost.includes(':') && !rawHost.startsWith('[') ? `[${rawHost}]` : rawHost
  const userPart = rawUser ? `${rawUser}@` : ''

  let socketPart = ''
  if (rawSocket && rawSocket !== '/var/run/docker.sock') {
    if (!rawSocket.startsWith('/') || CONTROL_OR_WHITESPACE_RE.test(rawSocket) || rawSocket.includes(':')) {
      return { valid: false, error: 'Remote Docker socket must be a valid Unix path starting with /.' }
    }
    socketPart = rawSocket
  }

  const candidate = `ssh://${userPart}${formattedHost}${portPart}${socketPart}`
  const validated = validateSshTargetUrl(candidate)
  return {
    valid: validated.valid,
    url: validated.normalized,
    displayLabel: validated.displayLabel,
    error: validated.error
  }
}
