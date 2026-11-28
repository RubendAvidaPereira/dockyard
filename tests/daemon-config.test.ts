import { describe, expect, it } from 'vitest'
import {
  extractActiveInsecureRegistries,
  getInsecureRegistriesFromJson,
  normalizeInsecureRegistry,
  setInsecureRegistriesInJson,
  validateDaemonConfigJson
} from '../src/domain/daemonConfig'

describe('normalizeInsecureRegistry', () => {
  it('accepts valid host:port, bare hostname, IPv4 CIDR, and bracketed IPv6', () => {
    expect(normalizeInsecureRegistry('myregistry.local:5000')).toEqual({
      value: 'myregistry.local:5000',
      strippedProtocol: false
    })
    expect(normalizeInsecureRegistry('registry.internal')).toEqual({
      value: 'registry.internal',
      strippedProtocol: false
    })
    expect(normalizeInsecureRegistry('10.0.0.0/8')).toEqual({
      value: '10.0.0.0/8',
      strippedProtocol: false
    })
    expect(normalizeInsecureRegistry('[::1]:5000')).toEqual({
      value: '[::1]:5000',
      strippedProtocol: false
    })
  })

  it('strips http:// or https:// and trailing slashes', () => {
    expect(normalizeInsecureRegistry('http://192.168.1.50:5000/')).toEqual({
      value: '192.168.1.50:5000',
      strippedProtocol: true
    })
    expect(normalizeInsecureRegistry('https://reg.example.com:8443///')).toEqual({
      value: 'reg.example.com:8443',
      strippedProtocol: true
    })
  })

  it('rejects empty input, internal whitespace, URL paths, and invalid ports', () => {
    expect(normalizeInsecureRegistry('   ').error).toBeDefined()
    expect(normalizeInsecureRegistry('my reg:5000').error).toBeDefined()
    expect(normalizeInsecureRegistry('myreg:5000/v2/repo').error).toBeDefined()
    expect(normalizeInsecureRegistry('myreg:99999').error).toBeDefined()
    expect(normalizeInsecureRegistry('myreg:abc').error).toBeDefined()
  })
})

describe('validateDaemonConfigJson', () => {
  it('validates and formats valid JSON objects', () => {
    const emptyRes = validateDaemonConfigJson('{}')
    expect(emptyRes.valid).toBe(true)
    expect(emptyRes.formatted).toBe('{}\n')

    const validRes = validateDaemonConfigJson('{"insecure-registries":["reg:5000"],"dns":["1.1.1.1"]}')
    expect(validRes.valid).toBe(true)
    expect(validRes.parsed).toEqual({
      'insecure-registries': ['reg:5000'],
      dns: ['1.1.1.1']
    })
  })

  it('rejects empty string, malformed JSON, non-objects, and invalid registry arrays', () => {
    expect(validateDaemonConfigJson('').valid).toBe(false)
    expect(validateDaemonConfigJson('{bad').valid).toBe(false)
    expect(validateDaemonConfigJson('[]').valid).toBe(false)
    expect(validateDaemonConfigJson('"hello"').valid).toBe(false)
    expect(validateDaemonConfigJson('null').valid).toBe(false)
    expect(validateDaemonConfigJson('{"insecure-registries": "reg:5000"}').valid).toBe(false)
    expect(validateDaemonConfigJson('{"insecure-registries": [""]}').valid).toBe(false)
    expect(validateDaemonConfigJson('{"registry-mirrors": [123]}').valid).toBe(false)
  })
})

describe('getInsecureRegistriesFromJson & setInsecureRegistriesInJson', () => {
  it('adds registries to empty config and preserves other keys', () => {
    const initial = JSON.stringify({
      dns: ['8.8.8.8'],
      'log-driver': 'json-file',
      'storage-driver': 'overlay2'
    })

    const added = setInsecureRegistriesInJson(initial, [
      'myreg:5000',
      'myreg:5000',
      '10.0.0.0/8'
    ])
    expect(added.error).toBeUndefined()
    expect(getInsecureRegistriesFromJson(added.content)).toEqual(['myreg:5000', '10.0.0.0/8'])

    const parsed = JSON.parse(added.content) as Record<string, unknown>
    expect(parsed.dns).toEqual(['8.8.8.8'])
    expect(parsed['log-driver']).toBe('json-file')
    expect(parsed['storage-driver']).toBe('overlay2')

    const cleared = setInsecureRegistriesInJson(added.content, [])
    expect(cleared.error).toBeUndefined()
    expect(getInsecureRegistriesFromJson(cleared.content)).toEqual([])
    expect(JSON.parse(cleared.content)).not.toHaveProperty('insecure-registries')
  })
})

describe('extractActiveInsecureRegistries', () => {
  it('extracts insecure registries from IndexConfigs and InsecureRegistryCIDRs while filtering defaults', () => {
    const info = {
      RegistryConfig: {
        InsecureRegistryCIDRs: ['127.0.0.0/8', '::1/128', '10.10.0.0/16'],
        IndexConfigs: {
          'docker.io': { Secure: true },
          'myreg.local:5000': { Secure: false },
          '10.10.0.0/16': { Secure: false }
        }
      }
    }

    expect(extractActiveInsecureRegistries(info)).toEqual(['10.10.0.0/16', 'myreg.local:5000'])
  })
})
