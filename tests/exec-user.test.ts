import { describe, expect, it } from 'vitest'
import { isRootUserSpec, validateContainerTerminalUser } from '../src/domain/execUser'

describe('isRootUserSpec', () => {
  it('detects root and UID 0 variants', () => {
    for (const spec of [
      'root',
      'ROOT',
      'Root',
      ' root ',
      'root:1000',
      'root:root',
      '0',
      '00',
      '+0',
      '-0',
      '0:0',
      '0:1000',
      ':1000',
      ':'
    ]) {
      expect(isRootUserSpec(spec)).toBe(true)
    }
  })

  it('allows empty/unspecified and non-root users', () => {
    for (const spec of [
      undefined,
      null,
      '',
      '   ',
      '1000',
      '1000:0',
      '1000:1000',
      'node',
      'nobody',
      '65534:65534',
      'rooter',
      'nonroot:1000'
    ]) {
      expect(isRootUserSpec(spec)).toBe(false)
    }
  })
})

describe('validateContainerTerminalUser', () => {
  it('returns an error message for root specs and null otherwise', () => {
    expect(validateContainerTerminalUser('root')).toContain('Root user')
    expect(validateContainerTerminalUser('0:0')).toContain('Root user')
    expect(validateContainerTerminalUser('')).toBeNull()
    expect(validateContainerTerminalUser('1000')).toBeNull()
  })
})
