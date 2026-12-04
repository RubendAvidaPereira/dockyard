import { describe, expect, it } from 'vitest'
import {
  MASK_BULLETS,
  REDACTED_VALUE,
  isEnvFilePath,
  isSecretFilePath,
  isSensitiveKey,
  redactEnvEntry,
  redactEnvFileContent,
  redactJsonValue,
  redactText,
  redactUrlCredentials
} from '../src/domain/redaction'

describe('isSensitiveKey', () => {
  it('detects secret key names across snake_case, camelCase, and kebab-case', () => {
    expect(isSensitiveKey('POSTGRES_PASSWORD')).toBe(true)
    expect(isSensitiveKey('AWS_SECRET_ACCESS_KEY')).toBe(true)
    expect(isSensitiveKey('authToken')).toBe(true)
    expect(isSensitiveKey('clientSecret')).toBe(true)
    expect(isSensitiveKey('api-key')).toBe(true)
    expect(isSensitiveKey('DATABASE_URL')).toBe(true)
  })

  it('ignores non-secret metadata keys and common shell vars', () => {
    expect(isSensitiveKey('PWD')).toBe(false)
    expect(isSensitiveKey('OLDPWD')).toBe(false)
    expect(isSensitiveKey('PATH')).toBe(false)
    expect(isSensitiveKey('HOME')).toBe(false)
    expect(isSensitiveKey('NODE_ENV')).toBe(false)
    expect(isSensitiveKey('AUTH_ENABLED')).toBe(false)
    expect(isSensitiveKey('SSL_KEY_PATH')).toBe(false)
    expect(isSensitiveKey('POSTGRES_PORT')).toBe(false)
    expect(isSensitiveKey('POSTGRES_USER')).toBe(false)
    expect(isSensitiveKey('TOKEN_TTL')).toBe(false)
  })
})

describe('env and secret file path detection', () => {
  it('matches .env files and secret key files', () => {
    expect(isEnvFilePath('/app/.env')).toBe(true)
    expect(isEnvFilePath('/app/.env.local')).toBe(true)
    expect(isEnvFilePath('C:\\repo\\prod.env')).toBe(true)
    expect(isEnvFilePath('/app/env.ts')).toBe(false)

    expect(isSecretFilePath('/etc/certs/priv.pem')).toBe(true)
    expect(isSecretFilePath('/root/.docker/config.json')).toBe(true)
    expect(isSecretFilePath('/home/dev/.ssh/id_ed25519')).toBe(true)
    expect(isSecretFilePath('/app/README.md')).toBe(false)
  })
})

describe('redactEnvFileContent', () => {
  it('masks values while preserving comments, blank lines, quotes, and placeholders', () => {
    const raw = [
      '# Database settings',
      'POSTGRES_USER=app',
      'POSTGRES_PASSWORD="my-secret"',
      "export JWT_SECRET='tok123'",
      'API_KEY=${VAULT_KEY}',
      'FALLBACK=${MY_PASS:-devpass}',
      'EMPTY='
    ].join('\n')

    const res = redactEnvFileContent(raw)
    expect(res.count).toBe(4)
    expect(res.text).toBe(
      [
        '# Database settings',
        'POSTGRES_USER=[REDACTED]',
        'POSTGRES_PASSWORD="[REDACTED]"',
        "export JWT_SECRET='[REDACTED]'",
        'API_KEY=${VAULT_KEY}',
        'FALLBACK=${MY_PASS:-[REDACTED]}',
        'EMPTY='
      ].join('\n')
    )
  })
})

describe('redactEnvEntry and redactJsonValue', () => {
  it('masks sensitive env entries and URL passwords without touching Docker IDs or PATH', () => {
    const pw = redactEnvEntry('POSTGRES_PASSWORD=secret')
    expect(pw.sensitive).toBe(true)
    expect(pw.redacted).toBe(true)
    expect(pw.maskedValue).toBe(MASK_BULLETS)

    const path = redactEnvEntry('PATH=/usr/bin:/bin')
    expect(path.redacted).toBe(false)
    expect(path.formatted).toBe('PATH=/usr/bin:/bin')

    const inspect = {
      Id: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      Image: 'sha256:abcdef0123456789abcdef0123456789',
      Config: {
        Env: [
          'PATH=/usr/bin',
          'PWD=/app',
          'POSTGRES_PASSWORD=supersecret',
          'DATABASE_URL=postgres://admin:pass123@db:5432/app',
          'REDIS_URL=redis://:redispass@cache:6379/0'
        ]
      }
    }

    const out = redactJsonValue(inspect, REDACTED_VALUE)
    expect(out.count).toBe(3)
    expect(out.value.Id).toBe(inspect.Id)
    expect(out.value.Image).toBe(inspect.Image)
    expect(out.value.Config.Env).toEqual([
      'PATH=/usr/bin',
      'PWD=/app',
      'POSTGRES_PASSWORD=[REDACTED]',
      'DATABASE_URL=postgres://admin:[REDACTED]@db:5432/app',
      'REDIS_URL=redis://:[REDACTED]@cache:6379/0'
    ])
  })
})

describe('redactText and redactUrlCredentials', () => {
  it('redacts vendor tokens, JWTs, PEM blocks, Authorization headers, and preserves ANSI escapes', () => {
    const line =
      '\x1b[31mERR\x1b[0m token=ghp_1234567890abcdefghij123456 key=sk-proj-abcdefghijklmnopqrstuvwxyz1234 Authorization: Bearer supersecretbearer123'
    const res = redactText(line)
    expect(res.count).toBeGreaterThanOrEqual(3)
    expect(res.text).toContain('\x1b[31mERR\x1b[0m')
    expect(res.text).not.toContain('ghp_1234567890')
    expect(res.text).not.toContain('sk-proj-')
    expect(res.text).not.toContain('supersecretbearer123')
    expect(res.text).toContain('Authorization: Bearer [REDACTED]')
  })

  it('leaves normal localhost URLs untouched', () => {
    const res = redactUrlCredentials('http://127.0.0.1:47832/mcp')
    expect(res.count).toBe(0)
    expect(res.text).toBe('http://127.0.0.1:47832/mcp')
  })
})
