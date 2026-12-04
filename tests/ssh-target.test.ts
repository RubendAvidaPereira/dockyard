import { describe, expect, it } from 'vitest'
import {
  buildSshUrlFromConfigHost,
  buildSshUrlFromFields,
  formatSshConfigHostDetail,
  parseSshUrlParts,
  validateSshTargetUrl
} from '../src/domain/sshTarget'

describe('validateSshTargetUrl', () => {
  it('accepts valid host, user, port, IPv6, and socket path URLs', () => {
    expect(validateSshTargetUrl('ssh://prod-vps')).toEqual({
      valid: true,
      normalized: 'ssh://prod-vps',
      displayLabel: 'prod-vps'
    })

    expect(validateSshTargetUrl('  ssh://deploy@203.0.113.10:2222/var/run/docker.sock  ')).toEqual({
      valid: true,
      normalized: 'ssh://deploy@203.0.113.10:2222',
      displayLabel: 'deploy@203.0.113.10:2222'
    })

    expect(validateSshTargetUrl('ssh://ops@[2001:db8::1]:2200/run/user/1000/docker.sock')).toEqual({
      valid: true,
      normalized: 'ssh://ops@[2001:db8::1]:2200/run/user/1000/docker.sock',
      displayLabel: 'ops@[2001:db8::1]:2200'
    })
  })

  it('rejects empty, non-ssh, whitespace, invalid ports, and option injection', () => {
    for (const bad of [
      '',
      'tcp://127.0.0.1:2375',
      'ssh://',
      'ssh://@host',
      'ssh://a@b@host',
      'ssh://-oProxyCommand=calc@host',
      'ssh://-oProxyCommand=calc',
      'ssh://user@host name',
      'ssh://user@host:0',
      'ssh://user@host:70000',
      'ssh://user@host:abc',
      'ssh://[::1',
      'ssh://[]',
      'ssh://user@host/bad:sock'
    ]) {
      const res = validateSshTargetUrl(bad)
      expect(res.valid, `expected '${bad}' to be invalid`).toBe(false)
      expect(res.error).toBeDefined()
    }
  })
})

describe('SSH config host helpers', () => {
  it('builds ssh:// alias URL and formats host detail', () => {
    const info = {
      alias: 'prod-eu',
      hostName: '198.51.100.42',
      user: 'deploy',
      port: 2222,
      identityFile: '~/.ssh/id_ed25519'
    }
    expect(buildSshUrlFromConfigHost(info)).toBe('ssh://prod-eu')
    expect(formatSshConfigHostDetail(info)).toBe('deploy@198.51.100.42:2222')
    expect(formatSshConfigHostDetail({ alias: 'bastion' })).toBe('bastion')
  })
})

describe('structured SSH field helpers', () => {
  it('parses ssh URLs into host, username, port, and socket parts', () => {
    expect(parseSshUrlParts('ssh://deploy@203.0.113.10:2222/run/user/1000/docker.sock')).toEqual({
      host: '203.0.113.10',
      username: 'deploy',
      port: '2222',
      remoteSocket: '/run/user/1000/docker.sock'
    })
    expect(parseSshUrlParts('ssh://[::1]:2200')).toEqual({
      host: '[::1]',
      username: '',
      port: '2200',
      remoteSocket: ''
    })
  })

  it('builds valid ssh:// URLs from separate host, user, and port fields', () => {
    expect(
      buildSshUrlFromFields({
        host: '203.0.113.10',
        username: 'root',
        port: '22'
      })
    ).toEqual({
      valid: true,
      url: 'ssh://root@203.0.113.10',
      displayLabel: 'root@203.0.113.10'
    })

    expect(
      buildSshUrlFromFields({
        host: '2001:db8::1',
        username: 'ops',
        port: '2222',
        remoteSocket: '/var/run/docker.sock'
      })
    ).toEqual({
      valid: true,
      url: 'ssh://ops@[2001:db8::1]:2222',
      displayLabel: 'ops@[2001:db8::1]:2222'
    })

    expect(buildSshUrlFromFields({ host: '', username: 'root' }).valid).toBe(false)
    expect(buildSshUrlFromFields({ host: '1.2.3.4', port: '99999' }).valid).toBe(false)
  })
})
