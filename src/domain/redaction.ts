export const REDACTED_VALUE = '[REDACTED]'
export const MASK_BULLETS = '••••••••'

export interface TextRedactionResult {
  text: string
  count: number
}

export interface JsonRedactionResult<T = unknown> {
  value: T
  count: number
}

export interface EnvEntryMaskInfo {
  raw: string
  key: string
  value: string
  maskedValue: string
  sensitive: boolean
  redacted: boolean
  formatted: string
}

const NON_SECRET_SUFFIXES = [
  '_ENABLED',
  '_METHOD',
  '_MODE',
  '_TYPE',
  '_PROVIDER',
  '_PORT',
  '_HOST',
  '_USER',
  '_USERNAME',
  '_NAME',
  '_PATH',
  '_FILE',
  '_DIR',
  '_VERSION',
  '_TIMEOUT',
  '_COUNT',
  '_LIMIT',
  '_MAX',
  '_MIN',
  '_TTL',
  '_ALGO',
  '_ALGORITHM',
  '_ISSUER',
  '_AUDIENCE',
  '_SCOPE',
  '_SCOPES',
  '_REGION',
  '_ENDPOINT',
  '_DOMAIN',
  '_PREFIX',
  '_HEADER',
  '_LENGTH',
  '_SIZE',
  '_INTERVAL',
  '_FORMAT'
]

const SENSITIVE_TERMS = [
  'PASSWORD',
  'PASSWD',
  'PASSPHRASE',
  'PGPASSWORD',
  'DB_PASS',
  'REDIS_PASS',
  'MYSQL_PASS',
  'SMTP_PASS',
  'AUTH_PASS',
  'SECRET',
  'SECRETS',
  'TOKEN',
  'TOKENS',
  'JWT',
  'BEARER',
  'OAUTH',
  'API_KEY',
  'APIKEY',
  'APP_KEY',
  'PRIVATE_KEY',
  'ACCESS_KEY',
  'SECRET_KEY',
  'SIGNING_KEY',
  'ENCRYPTION_KEY',
  'MASTER_KEY',
  'SSH_KEY',
  'TLS_KEY',
  'SSL_KEY',
  'LICENSE_KEY',
  'AUTH_KEY',
  'CLIENT_SECRET',
  'WEBHOOK_SECRET',
  'COOKIE_SECRET',
  'SESSION_SECRET',
  'CREDENTIAL',
  'CREDENTIALS',
  'AUTHORIZATION',
  'DSN',
  'CONNECTION_STRING',
  'CONN_STR',
  'DATABASE_URL',
  'DB_URL',
  'REDIS_URL',
  'MONGO_URL',
  'MONGODB_URI',
  'AMQP_URL',
  'PRIVATE',
  'CERT_KEY',
  'NPM_AUTH',
  'DOCKER_AUTH',
  'SLACK_WEBHOOK',
  'DISCORD_WEBHOOK'
]

const SECRET_FILE_BASENAMES = new Set([
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  '.pgpass',
  'credentials',
  'secrets.yml',
  'secrets.yaml',
  'secrets.json',
  'auth.json'
])

const PURE_TEMPLATE_RE = /^(?:\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*)$/
const TEMPLATE_DEFAULT_RE = /^(\$\{[A-Za-z_][A-Za-z0-9_]*:-?)(.+)(\})$/
const URL_CREDS_RE =
  /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s:/"'`<>\x1b]*):([^\s/@"'`<>\x1b]+)@/g
const PEM_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
const AUTH_HEADER_RE =
  /(Authorization\s*[:=]\s*(?:Bearer|Basic|Token|ApiKey)\s+)([^\s"',;\x1b]+)/gi
const BEARER_TOKEN_RE = /\b(Bearer\s+)([A-Za-z0-9\-._~+/=]{16,})/gi
const KNOWN_TOKENS_RE =
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bglpat-[A-Za-z0-9\-_]{16,}\b|\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9\-_]{20,}\b|\b(?:rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b|\bxox[baprs]-[A-Za-z0-9\-]{10,}\b|\bAIza[0-9A-Za-z\-_]{35}\b|\bhf_[A-Za-z0-9]{20,}\b|\bnpm_[A-Za-z0-9]{20,}\b|\beyJ[A-Za-z0-9\-_]{10,}\.eyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b/g
const JSON_KV_RE = /"([A-Za-z0-9_.-]+)"(\s*:\s*)"([^"\r\n\x1b]*)"/g
const INLINE_KV_RE =
  /(^|[\s,(;{])((?:export\s+|--)?([A-Za-z_][A-Za-z0-9_.-]*))(\s*=\s*|:\s+)(?:"([^"\r\n\x1b]*)"|'([^'\r\n\x1b]*)'|([^\s"',;}\r\n\x1b]+))/gm

function normalizeKey(key: string): string {
  const trimmed = key.trim().replace(/^-+/, '')
  let out = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '-' || ch === '.') {
      out += '_'
      continue
    }
    if (i > 0 && ch >= 'A' && ch <= 'Z') {
      const prev = trimmed[i - 1]
      const next = trimmed[i + 1]
      const prevIsLowerOrDigit =
        (prev >= 'a' && prev <= 'z') || (prev >= '0' && prev <= '9')
      const prevIsUpperAndNextLower =
        prev >= 'A' && prev <= 'Z' && next !== undefined && next >= 'a' && next <= 'z'
      if (prevIsLowerOrDigit || prevIsUpperAndNextLower) {
        out += '_'
      }
    }
    out += ch.toUpperCase()
  }
  return out
}

export function isSensitiveKey(key: string): boolean {
  const norm = normalizeKey(key)
  if (!norm || norm === 'PWD' || norm === 'OLDPWD') return false

  for (const suffix of NON_SECRET_SUFFIXES) {
    if (norm.endsWith(suffix)) return false
  }

  const segments = norm.split('_').filter(Boolean)
  for (const term of SENSITIVE_TERMS) {
    if (norm === term) return true
    if (term.includes('_')) {
      if (norm.includes(term)) return true
    } else if (segments.includes(term)) {
      return true
    }
  }
  return false
}

function getBaseName(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
  return idx >= 0 ? filePath.slice(idx + 1) : filePath
}

export function isEnvFilePath(filePath: string): boolean {
  const base = getBaseName(filePath).trim().toLowerCase()
  return base === '.env' || base.startsWith('.env.') || (base.endsWith('.env') && base.length > 4)
}

export function isSecretFilePath(filePath: string): boolean {
  const normalized = filePath.trim().replace(/\\/g, '/').toLowerCase()
  const base = getBaseName(normalized)
  if (isEnvFilePath(base)) return true
  if (SECRET_FILE_BASENAMES.has(base)) return true
  if (normalized.endsWith('/.docker/config.json') || normalized === '.docker/config.json') {
    return true
  }
  return (
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.endsWith('.p12') ||
    base.endsWith('.pfx')
  )
}

function isAlreadyRedacted(val: string, placeholder = REDACTED_VALUE): boolean {
  const trimmed = val.trim()
  return (
    trimmed === REDACTED_VALUE ||
    trimmed === MASK_BULLETS ||
    trimmed === '[REDACTED PRIVATE KEY]' ||
    trimmed.includes(REDACTED_VALUE) ||
    trimmed.includes(placeholder)
  )
}

function stripMatchingQuotes(val: string): string {
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    return val.slice(1, -1)
  }
  return val
}

function isTemplatePlaceholder(val: string): boolean {
  const trimmed = val.trim()
  if (!trimmed || trimmed === '""' || trimmed === "''") return true
  const unquoted = stripMatchingQuotes(trimmed)
  if (!unquoted) return true
  return PURE_TEMPLATE_RE.test(unquoted)
}

function maskTemplateDefault(
  val: string,
  placeholder = REDACTED_VALUE
): { value: string; count: number } | null {
  const match = TEMPLATE_DEFAULT_RE.exec(val.trim())
  if (!match) return null
  const [, prefix, defaultVal, suffix] = match
  if (isAlreadyRedacted(defaultVal, placeholder) || !defaultVal.trim()) {
    return { value: val, count: 0 }
  }
  return { value: `${prefix}${placeholder}${suffix}`, count: 1 }
}

export function redactUrlCredentials(
  text: string,
  placeholder = REDACTED_VALUE
): TextRedactionResult {
  let count = 0
  const out = text.replace(URL_CREDS_RE, (full, scheme: string, user: string, pass: string) => {
    if (isAlreadyRedacted(pass, placeholder) || isTemplatePlaceholder(pass)) {
      return full
    }
    count += 1
    return `${scheme}${user}:${placeholder}@`
  })
  return { text: out, count }
}

function redactSensitiveValue(
  raw: string,
  placeholder = REDACTED_VALUE
): { value: string; count: number } {
  const trimmed = raw.trim()
  if (isAlreadyRedacted(trimmed, placeholder) || isTemplatePlaceholder(trimmed)) {
    return { value: raw, count: 0 }
  }

  const tpl = maskTemplateDefault(trimmed, placeholder)
  if (tpl) return tpl

  const urlRes = redactUrlCredentials(raw, placeholder)
  if (urlRes.count > 0) {
    return { value: urlRes.text, count: urlRes.count }
  }

  return { value: placeholder, count: 1 }
}

export function redactText(text: string, placeholder = REDACTED_VALUE): TextRedactionResult {
  if (!text) return { text: '', count: 0 }

  let count = 0
  let out = text.replace(PEM_RE, () => {
    count += 1
    return '[REDACTED PRIVATE KEY]'
  })

  out = out.replace(AUTH_HEADER_RE, (full, prefix: string, tok: string) => {
    if (isAlreadyRedacted(tok, placeholder) || isTemplatePlaceholder(tok)) {
      return full
    }
    count += 1
    return `${prefix}${placeholder}`
  })

  out = out.replace(BEARER_TOKEN_RE, (full, prefix: string, tok: string) => {
    if (isAlreadyRedacted(tok, placeholder) || isTemplatePlaceholder(tok)) {
      return full
    }
    count += 1
    return `${prefix}${placeholder}`
  })

  const urlRes = redactUrlCredentials(out, placeholder)
  out = urlRes.text
  count += urlRes.count

  out = out.replace(KNOWN_TOKENS_RE, () => {
    count += 1
    return placeholder
  })

  out = out.replace(JSON_KV_RE, (full, key: string, sep: string, val: string) => {
    if (!isSensitiveKey(key)) return full
    const res = redactSensitiveValue(val, placeholder)
    count += res.count
    return `"${key}"${sep}"${res.value}"`
  })

  out = out.replace(
    INLINE_KV_RE,
    (
      full,
      lead: string,
      decl: string,
      key: string,
      sep: string,
      dq?: string,
      sq?: string,
      uq?: string
    ) => {
      if (!isSensitiveKey(key)) return full
      if (dq !== undefined) {
        const res = redactSensitiveValue(dq, placeholder)
        count += res.count
        return `${lead}${decl}${sep}"${res.value}"`
      }
      if (sq !== undefined) {
        const res = redactSensitiveValue(sq, placeholder)
        count += res.count
        return `${lead}${decl}${sep}'${res.value}'`
      }
      if (uq !== undefined) {
        if (
          key.toLowerCase() === 'authorization' &&
          ['bearer', 'basic', 'token', 'apikey'].includes(uq.toLowerCase())
        ) {
          return full
        }
        const res = redactSensitiveValue(uq, placeholder)
        count += res.count
        return `${lead}${decl}${sep}${res.value}`
      }
      return full
    }
  )

  return { text: out, count }
}

export function redactEnvEntry(
  entry: string,
  maskPlaceholder = MASK_BULLETS
): EnvEntryMaskInfo {
  const eqIdx = entry.indexOf('=')
  if (eqIdx < 0) {
    const res = redactText(entry, maskPlaceholder)
    return {
      raw: entry,
      key: entry,
      value: '',
      maskedValue: '',
      sensitive: res.count > 0,
      redacted: res.count > 0,
      formatted: res.text
    }
  }

  const key = entry.slice(0, eqIdx)
  const val = entry.slice(eqIdx + 1)

  if (isSensitiveKey(key)) {
    const res = redactSensitiveValue(val, maskPlaceholder)
    return {
      raw: entry,
      key,
      value: val,
      maskedValue: res.value,
      sensitive: true,
      redacted: res.count > 0,
      formatted: `${key}=${res.value}`
    }
  }

  const textRes = redactText(val, maskPlaceholder)
  return {
    raw: entry,
    key,
    value: val,
    maskedValue: textRes.text,
    sensitive: textRes.count > 0,
    redacted: textRes.count > 0,
    formatted: `${key}=${textRes.text}`
  }
}

function splitUnquotedComment(val: string): [string, string] {
  for (let i = 1; i < val.length; i++) {
    if (val[i] === '#' && /\s/.test(val[i - 1])) {
      return [val.slice(0, i), val.slice(i)]
    }
  }
  return [val, '']
}

export function redactEnvFileContent(
  content: string,
  maskPlaceholder = REDACTED_VALUE
): TextRedactionResult {
  if (!content) return { text: '', count: 0 }

  let count = 0
  const chunks = content.match(/[^\n]*\n|[^\n]+/g) ?? []
  const out = chunks
    .map((chunk) => {
      const eol = chunk.endsWith('\r\n') ? '\r\n' : chunk.endsWith('\n') ? '\n' : ''
      const line = eol ? chunk.slice(0, chunk.length - eol.length) : chunk
      const trimmed = line.trimStart()
      if (!trimmed || trimmed.startsWith('#')) {
        return chunk
      }

      const leadingWs = line.slice(0, line.length - trimmed.length)
      let exportPrefix = ''
      let rest = trimmed
      if (trimmed.startsWith('export ')) {
        exportPrefix = 'export '
        rest = trimmed.slice(7).trimStart()
      }

      const eqIdx = rest.indexOf('=')
      if (eqIdx < 0) {
        const res = redactText(line, maskPlaceholder)
        count += res.count
        return `${res.text}${eol}`
      }

      const keyRaw = rest.slice(0, eqIdx)
      const valRaw = rest.slice(eqIdx + 1)
      if (!keyRaw.trim()) return chunk

      const valTrimmed = valRaw.trim()
      if (
        !valTrimmed ||
        isAlreadyRedacted(valTrimmed, maskPlaceholder) ||
        isTemplatePlaceholder(valTrimmed)
      ) {
        return chunk
      }

      let maskedVal: string
      const quote =
        valTrimmed.length >= 2 &&
        ((valTrimmed.startsWith('"') && valTrimmed.endsWith('"')) ||
          (valTrimmed.startsWith("'") && valTrimmed.endsWith("'")))
          ? valTrimmed[0]
          : null

      if (quote) {
        const inner = valTrimmed.slice(1, -1)
        if (isAlreadyRedacted(inner, maskPlaceholder) || isTemplatePlaceholder(inner)) {
          return chunk
        }
        const tpl = maskTemplateDefault(inner, maskPlaceholder)
        if (tpl) {
          count += tpl.count
          maskedVal = `${quote}${tpl.value}${quote}`
        } else {
          count += 1
          maskedVal = `${quote}${maskPlaceholder}${quote}`
        }
      } else {
        const [rawBody, comment] = splitUnquotedComment(valRaw)
        const bodyTrimmed = rawBody.trim()
        if (
          !bodyTrimmed ||
          isAlreadyRedacted(bodyTrimmed, maskPlaceholder) ||
          isTemplatePlaceholder(bodyTrimmed)
        ) {
          return chunk
        }
        const tpl = maskTemplateDefault(bodyTrimmed, maskPlaceholder)
        if (tpl) {
          count += tpl.count
          maskedVal = comment ? `${tpl.value} ${comment}` : tpl.value
        } else {
          count += 1
          maskedVal = comment ? `${maskPlaceholder} ${comment}` : maskPlaceholder
        }
      }

      return `${leadingWs}${exportPrefix}${keyRaw}=${maskedVal}${eol}`
    })
    .join('')

  return { text: out, count }
}

function redactJsonInner(
  value: unknown,
  parentKey: string | null,
  placeholder: string,
  counter: { count: number }
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactJsonInner(item, null, placeholder, counter))
  }
  if (value !== null && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.toLowerCase() === 'env' && Array.isArray(v)) {
        next[k] = v.map((item) => {
          if (typeof item === 'string') {
            const info = redactEnvEntry(item, placeholder)
            if (info.redacted) counter.count += 1
            return info.formatted
          }
          return redactJsonInner(item, null, placeholder, counter)
        })
      } else if (k === 'envContent' && typeof v === 'string') {
        const res = redactEnvFileContent(v, placeholder)
        counter.count += res.count
        next[k] = res.text
      } else {
        next[k] = redactJsonInner(v, k, placeholder, counter)
      }
    }
    return next
  }
  if (typeof value === 'string') {
    if (parentKey && isSensitiveKey(parentKey)) {
      const res = redactSensitiveValue(value, placeholder)
      counter.count += res.count
      return res.value
    }
    const res = redactText(value, placeholder)
    counter.count += res.count
    return res.text
  }
  return value
}

export function redactJsonValue<T = unknown>(
  value: T,
  placeholder = REDACTED_VALUE
): JsonRedactionResult<T> {
  const counter = { count: 0 }
  const redacted = redactJsonInner(value, null, placeholder, counter) as T
  return { value: redacted, count: counter.count }
}
