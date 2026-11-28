export interface NormalizeInsecureRegistryResult {
  value: string
  strippedProtocol?: boolean
  error?: string
}

export interface ValidateDaemonConfigResult {
  valid: boolean
  parsed?: Record<string, unknown>
  formatted?: string
  error?: string
}

export interface SetInsecureRegistriesResult {
  content: string
  error?: string
}

const DEFAULT_INSECURE_CIDRS = new Set(['127.0.0.0/8', '::1/128'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidPort(portStr: string): boolean {
  if (!/^\d{1,5}$/.test(portStr)) return false
  const port = Number.parseInt(portStr, 10)
  return port >= 1 && port <= 65535
}

/**
 * Normalizes and validates an entry for Docker's `insecure-registries` array.
 * Strips leading `http://` / `https://` and trailing slashes, and validates host[:port] or CIDR.
 */
export function normalizeInsecureRegistry(raw: string): NormalizeInsecureRegistryResult {
  let value = raw.trim()
  if (!value) {
    return { value: '', error: 'Registry host or CIDR cannot be empty.' }
  }

  let strippedProtocol = false
  if (/^https?:\/\//i.test(value)) {
    value = value.replace(/^https?:\/\//i, '')
    strippedProtocol = true
  }

  value = value.replace(/\/+$/, '')

  if (!value) {
    return { value: '', strippedProtocol, error: 'Registry host or CIDR cannot be empty.' }
  }

  if (/\s/.test(value)) {
    return { value, strippedProtocol, error: 'Registry host cannot contain whitespace.' }
  }

  // CIDR notation: e.g. 10.0.0.0/8, 192.168.1.0/24, fd00::/8
  if (value.includes('/')) {
    const slashParts = value.split('/')
    if (slashParts.length !== 2) {
      return {
        value,
        strippedProtocol,
        error: 'Use host[:port] or CIDR notation without URL paths (e.g. myreg:5000 or 10.0.0.0/8).'
      }
    }
    const [ipPart, prefixPart] = slashParts
    if (!/^\d{1,3}$/.test(prefixPart)) {
      return {
        value,
        strippedProtocol,
        error: 'URL paths are not supported in insecure-registries; use host[:port] or CIDR.'
      }
    }
    const prefix = Number.parseInt(prefixPart, 10)
    const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(ipPart)
    const isIpv6 = ipPart.includes(':') && /^[0-9a-fA-F:]+$/.test(ipPart)
    if (isIpv4) {
      const octetsValid = ipPart.split('.').every((o) => {
        const n = Number.parseInt(o, 10)
        return n >= 0 && n <= 255
      })
      if (!octetsValid || prefix < 0 || prefix > 32) {
        return { value, strippedProtocol, error: 'Invalid IPv4 CIDR range.' }
      }
      return { value, strippedProtocol }
    }
    if (isIpv6) {
      if (prefix < 0 || prefix > 128) {
        return { value, strippedProtocol, error: 'Invalid IPv6 CIDR prefix length.' }
      }
      return { value, strippedProtocol }
    }
    return {
      value,
      strippedProtocol,
      error: 'URL paths are not supported in insecure-registries; use host[:port] or CIDR.'
    }
  }

  // Bracketed IPv6 host with optional :port, e.g. [::1]:5000
  if (value.startsWith('[')) {
    const match = /^\[([0-9a-fA-F:]+)\](?::(\d+))?$/.exec(value)
    if (!match) {
      return { value, strippedProtocol, error: 'Invalid bracketed IPv6 registry address.' }
    }
    if (match[2] !== undefined && !isValidPort(match[2])) {
      return { value, strippedProtocol, error: 'Port must be between 1 and 65535.' }
    }
    return { value, strippedProtocol }
  }

  // host or host:port
  const colonIdx = value.indexOf(':')
  if (colonIdx !== -1) {
    const lastColonIdx = value.lastIndexOf(':')
    if (colonIdx !== lastColonIdx) {
      return {
        value,
        strippedProtocol,
        error: 'Wrap IPv6 addresses in brackets, e.g. [::1]:5000.'
      }
    }
    const host = value.slice(0, colonIdx)
    const portStr = value.slice(colonIdx + 1)
    if (!host) {
      return { value, strippedProtocol, error: 'Registry hostname cannot be empty.' }
    }
    if (!isValidPort(portStr)) {
      return { value, strippedProtocol, error: 'Port must be an integer between 1 and 65535.' }
    }
    return { value, strippedProtocol }
  }

  return { value, strippedProtocol }
}

/**
 * Validates raw `daemon.json` text and returns formatted JSON if valid.
 */
export function validateDaemonConfigJson(raw: string): ValidateDaemonConfigResult {
  if (!raw || !raw.trim()) {
    return { valid: false, error: 'daemon.json cannot be empty. Use {} for an empty config.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    return {
      valid: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  if (!isPlainObject(parsed)) {
    return {
      valid: false,
      error: 'daemon.json must be a JSON object (for example { "insecure-registries": [] }).'
    }
  }

  if ('insecure-registries' in parsed) {
    const regs = parsed['insecure-registries']
    if (!Array.isArray(regs) || regs.some((r) => typeof r !== 'string' || r.trim().length === 0)) {
      return {
        valid: false,
        error: '"insecure-registries" must be an array of non-empty strings.'
      }
    }
  }

  if ('registry-mirrors' in parsed) {
    const mirrors = parsed['registry-mirrors']
    if (
      !Array.isArray(mirrors) ||
      mirrors.some((m) => typeof m !== 'string' || m.trim().length === 0)
    ) {
      return {
        valid: false,
        error: '"registry-mirrors" must be an array of non-empty strings.'
      }
    }
  }

  return {
    valid: true,
    parsed,
    formatted: `${JSON.stringify(parsed, null, 2)}\n`
  }
}

/**
 * Extracts `insecure-registries` entries from a `daemon.json` string safely.
 */
export function getInsecureRegistriesFromJson(raw: string): string[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!isPlainObject(parsed)) return []
    const regs = parsed['insecure-registries']
    if (!Array.isArray(regs)) return []
    return regs
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  } catch {
    return []
  }
}

/**
 * Updates `insecure-registries` inside a `daemon.json` string while preserving all other keys.
 */
export function setInsecureRegistriesInJson(
  raw: string,
  registries: string[]
): SetInsecureRegistriesResult {
  const source = raw.trim() ? raw : '{}'
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (err) {
    return {
      content: raw,
      error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  if (!isPlainObject(parsed)) {
    return {
      content: raw,
      error: 'daemon.json must be a JSON object.'
    }
  }

  const next: Record<string, unknown> = { ...parsed }
  const unique: string[] = []
  const seen = new Set<string>()
  for (const entry of registries) {
    const trimmed = entry.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    unique.push(trimmed)
  }

  if (unique.length > 0) {
    next['insecure-registries'] = unique
  } else {
    delete next['insecure-registries']
  }

  return {
    content: JSON.stringify(next, null, 2)
  }
}

/**
 * Extracts active insecure registries from `docker.info()` `RegistryConfig`.
 */
export function extractActiveInsecureRegistries(dockerInfo: unknown): string[] {
  if (!isPlainObject(dockerInfo)) return []
  const registryConfig = dockerInfo.RegistryConfig
  if (!isPlainObject(registryConfig)) return []

  const results = new Set<string>()

  const cidrs = registryConfig.InsecureRegistryCIDRs
  if (Array.isArray(cidrs)) {
    for (const cidr of cidrs) {
      if (typeof cidr === 'string') {
        const trimmed = cidr.trim()
        if (trimmed && !DEFAULT_INSECURE_CIDRS.has(trimmed)) {
          results.add(trimmed)
        }
      }
    }
  }

  const indexConfigs = registryConfig.IndexConfigs
  if (isPlainObject(indexConfigs)) {
    for (const [host, cfg] of Object.entries(indexConfigs)) {
      if (isPlainObject(cfg) && cfg.Secure === false) {
        const trimmed = host.trim()
        if (trimmed) {
          results.add(trimmed)
        }
      }
    }
  }

  return Array.from(results).sort((a, b) => a.localeCompare(b))
}
