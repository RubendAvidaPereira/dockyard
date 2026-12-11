import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  computeNextVersion,
  determineBumpFromCommits,
  formatSemver,
  parseSemver,
  syncVersionFiles,
  verifyVersionFiles
} from '../scripts/bump-version.mjs'
import {
  buildUpdaterManifest,
  discoverSignedPlatforms
} from '../scripts/generate-updater-manifest.mjs'

describe('parseSemver & formatSemver', () => {
  it('parses X.Y.Z and vX.Y.Z strings', () => {
    expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 })
    expect(parseSemver('v2.10.0')).toEqual({ major: 2, minor: 10, patch: 0 })
    expect(formatSemver({ major: 2, minor: 10, patch: 0 })).toBe('2.10.0')
  })

  it('rejects invalid semantic versions', () => {
    expect(() => parseSemver('1.2')).toThrow()
    expect(() => parseSemver('latest')).toThrow()
  })
})

describe('determineBumpFromCommits', () => {
  it('detects major bumps from ! and BREAKING CHANGE footers', () => {
    expect(determineBumpFromCommits(['feat!: drop legacy relay', 'fix: typo'])).toBe('major')
    expect(
      determineBumpFromCommits(['refactor(api): change schema\n\nBREAKING CHANGE: renamed field'])
    ).toBe('major')
  })

  it('detects minor bumps from feat commits', () => {
    expect(determineBumpFromCommits(['fix: tray icon', 'feat(ui): add update button'])).toBe(
      'minor'
    )
  })

  it('defaults to patch for fixes, chores, or plain commit messages', () => {
    expect(determineBumpFromCommits(['fix: handle offline socket'])).toBe('patch')
    expect(determineBumpFromCommits(['Update README and tweak styling'])).toBe('patch')
    expect(determineBumpFromCommits([])).toBe('patch')
  })
})

describe('computeNextVersion', () => {
  it('uses currentVersion on the initial release when no v* tag exists', () => {
    expect(
      computeNextVersion({
        currentVersion: '1.0.0',
        latestTag: null,
        commits: ['feat: initial app']
      })
    ).toEqual({ version: '1.0.0', bump: 'initial' })
  })

  it('increments based on commits when previous tag exists', () => {
    expect(
      computeNextVersion({
        currentVersion: '1.0.0',
        latestTag: 'v1.0.0',
        commits: ['feat: add updater modal']
      })
    ).toEqual({ version: '1.1.0', bump: 'minor' })

    expect(
      computeNextVersion({
        currentVersion: '1.1.0',
        latestTag: 'v1.1.0',
        commits: ['fix: close tray race']
      })
    ).toEqual({ version: '1.1.1', bump: 'patch' })
  })

  it('honors manual bump override and explicit version', () => {
    expect(
      computeNextVersion({
        currentVersion: '1.1.1',
        latestTag: 'v1.1.1',
        commits: ['fix: tiny tweak'],
        overrideBump: 'major'
      })
    ).toEqual({ version: '2.0.0', bump: 'major' })

    expect(
      computeNextVersion({
        currentVersion: '1.1.1',
        latestTag: 'v1.1.1',
        commits: [],
        explicitVersion: 'v3.4.5'
      })
    ).toEqual({ version: '3.4.5', bump: 'explicit' })
  })
})

describe('syncVersionFiles', () => {
  it('updates package.json, package-lock.json, tauri.conf.json, and Cargo.toml workspace version only', () => {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'dockyard-ver-'))
    try {
      mkdirSync(path.join(tmpRoot, 'src-tauri'), { recursive: true })
      writeFileSync(
        path.join(tmpRoot, 'package.json'),
        JSON.stringify({ name: 'dockyard', version: '1.0.0' }, null, 2)
      )
      writeFileSync(
        path.join(tmpRoot, 'package-lock.json'),
        JSON.stringify(
          {
            name: 'dockyard',
            version: '1.0.0',
            packages: { '': { name: 'dockyard', version: '1.0.0' } }
          },
          null,
          2
        )
      )
      writeFileSync(
        path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'),
        JSON.stringify({ productName: 'Dockyard', version: '1.0.0' }, null, 2)
      )
      writeFileSync(
        path.join(tmpRoot, 'src-tauri', 'Cargo.toml'),
        [
          '[workspace]',
          'members = ["."]',
          '',
          '[workspace.package]',
          'version = "1.0.0"',
          'edition = "2021"',
          '',
          '[dependencies]',
          'serde = { version = "1.0.0", features = ["derive"] }'
        ].join('\n')
      )

      const updated = syncVersionFiles(tmpRoot, '1.2.3')
      expect(updated).toEqual([
        'package.json',
        'package-lock.json',
        'src-tauri/tauri.conf.json',
        'src-tauri/Cargo.toml'
      ])

      expect(JSON.parse(readFileSync(path.join(tmpRoot, 'package.json'), 'utf8')).version).toBe(
        '1.2.3'
      )
      const lock = JSON.parse(readFileSync(path.join(tmpRoot, 'package-lock.json'), 'utf8'))
      expect(lock.version).toBe('1.2.3')
      expect(lock.packages[''].version).toBe('1.2.3')
      expect(
        JSON.parse(readFileSync(path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'), 'utf8')).version
      ).toBe('1.2.3')

      const cargo = readFileSync(path.join(tmpRoot, 'src-tauri', 'Cargo.toml'), 'utf8')
      expect(cargo).toContain('[workspace.package]\nversion = "1.2.3"')
      expect(cargo).toContain('serde = { version = "1.0.0", features = ["derive"] }')
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('also updates workspace packages in Cargo.lock without touching registry dependencies', () => {
    const tmpRoot = createVersionFixture('1.0.0')
    try {
      const updated = syncVersionFiles(tmpRoot, '2.3.4')
      expect(updated).toEqual([
        'package.json',
        'package-lock.json',
        'src-tauri/tauri.conf.json',
        'src-tauri/Cargo.toml',
        'src-tauri/Cargo.lock'
      ])

      const lockRaw = readFileSync(path.join(tmpRoot, 'src-tauri', 'Cargo.lock'), 'utf8')
      expect(lockRaw).toContain('name = "dockyard"\nversion = "2.3.4"')
      expect(lockRaw).toContain('name = "dockyard-core"\nversion = "2.3.4"')
      expect(lockRaw).toContain(
        'name = "serde"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"'
      )

      const verified = verifyVersionFiles(tmpRoot, '2.3.4')
      expect(verified.ok).toBe(true)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})

function createVersionFixture(version = '1.2.0') {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'dockyard-verify-'))
  mkdirSync(path.join(tmpRoot, 'src-tauri', 'crates', 'dockyard-core'), { recursive: true })

  writeFileSync(
    path.join(tmpRoot, 'package.json'),
    JSON.stringify({ name: 'dockyard', version }, null, 2)
  )
  writeFileSync(
    path.join(tmpRoot, 'package-lock.json'),
    JSON.stringify(
      {
        name: 'dockyard',
        version,
        packages: { '': { name: 'dockyard', version } }
      },
      null,
      2
    )
  )
  writeFileSync(
    path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'),
    JSON.stringify({ productName: 'Dockyard', version }, null, 2)
  )
  writeFileSync(
    path.join(tmpRoot, 'src-tauri', 'Cargo.toml'),
    [
      '[workspace]',
      'members = [',
      '  "crates/dockyard-core",',
      '  "."',
      ']',
      '',
      '[workspace.package]',
      `version = "${version}"`,
      'edition = "2021"',
      '',
      '[package]',
      'name = "dockyard"',
      'version.workspace = true',
      '',
      '[dependencies]',
      'serde = { version = "1.0.0", features = ["derive"] }'
    ].join('\n')
  )
  writeFileSync(
    path.join(tmpRoot, 'src-tauri', 'crates', 'dockyard-core', 'Cargo.toml'),
    ['[package]', 'name = "dockyard-core"', 'version.workspace = true'].join('\n')
  )
  writeFileSync(
    path.join(tmpRoot, 'src-tauri', 'Cargo.lock'),
    [
      '[[package]]',
      'name = "dockyard"',
      `version = "${version}"`,
      '',
      '[[package]]',
      'name = "dockyard-core"',
      `version = "${version}"`,
      '',
      '[[package]]',
      'name = "serde"',
      'version = "1.0.0"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"'
    ].join('\n')
  )

  return tmpRoot
}

describe('verifyVersionFiles', () => {
  it('passes when all manifest and lockfiles match expected version (with or without v prefix)', () => {
    const tmpRoot = createVersionFixture('1.2.0')
    try {
      const plain = verifyVersionFiles(tmpRoot, '1.2.0')
      expect(plain.ok).toBe(true)
      expect(plain.expectedVersion).toBe('1.2.0')
      expect(plain.checks.length).toBe(9)
      expect(plain.checks.every((c) => c.ok)).toBe(true)

      const withPrefix = verifyVersionFiles(tmpRoot, 'v1.2.0')
      expect(withPrefix.ok).toBe(true)
      expect(withPrefix.expectedVersion).toBe('1.2.0')
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('reports every failing file and field without stopping on the first mismatch', () => {
    const tmpRoot = createVersionFixture('1.2.0')
    try {
      writeFileSync(
        path.join(tmpRoot, 'package-lock.json'),
        JSON.stringify(
          {
            name: 'dockyard',
            version: '1.2.0',
            packages: { '': { name: 'dockyard', version: '1.1.0' } }
          },
          null,
          2
        )
      )
      writeFileSync(
        path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'),
        JSON.stringify({ productName: 'Dockyard', version: '1.0.0' }, null, 2)
      )
      writeFileSync(
        path.join(tmpRoot, 'src-tauri', 'crates', 'dockyard-core', 'Cargo.toml'),
        ['[package]', 'name = "dockyard-core"', 'version = "1.0.5"'].join('\n')
      )
      writeFileSync(
        path.join(tmpRoot, 'src-tauri', 'Cargo.lock'),
        [
          '[[package]]',
          'name = "dockyard"',
          'version = "1.2.0"',
          '',
          '[[package]]',
          'name = "dockyard-core"',
          'version = "1.0.5"'
        ].join('\n')
      )

      const result = verifyVersionFiles(tmpRoot, '1.2.0')
      expect(result.ok).toBe(false)
      const failures = result.checks.filter((c) => !c.ok)
      expect(failures).toEqual([
        {
          file: 'package-lock.json',
          field: 'packages[""].version',
          expected: '1.2.0',
          actual: '1.1.0',
          ok: false
        },
        {
          file: 'src-tauri/tauri.conf.json',
          field: 'version',
          expected: '1.2.0',
          actual: '1.0.0',
          ok: false
        },
        {
          file: 'src-tauri/crates/dockyard-core/Cargo.toml',
          field: '[package].version',
          expected: '1.2.0',
          actual: '1.0.5',
          ok: false
        },
        {
          file: 'src-tauri/Cargo.lock',
          field: 'package "dockyard-core".version',
          expected: '1.2.0',
          actual: '1.0.5',
          ok: false
        }
      ])
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('reports missing required files cleanly', () => {
    const tmpRoot = createVersionFixture('1.2.0')
    try {
      rmSync(path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'))
      rmSync(path.join(tmpRoot, 'src-tauri', 'Cargo.lock'))

      const result = verifyVersionFiles(tmpRoot, '1.2.0')
      expect(result.ok).toBe(false)
      const failures = result.checks.filter((c) => !c.ok)
      expect(failures).toEqual([
        {
          file: 'src-tauri/tauri.conf.json',
          field: 'version',
          expected: '1.2.0',
          actual: null,
          ok: false,
          message: 'File not found'
        },
        {
          file: 'src-tauri/Cargo.lock',
          field: 'workspace packages',
          expected: '1.2.0',
          actual: null,
          ok: false,
          message: 'File not found'
        }
      ])
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('passes against the actual repository version files', () => {
    const repoRoot = process.cwd()
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    const result = verifyVersionFiles(repoRoot, pkg.version)
    expect(result.ok).toBe(true)
    expect(result.checks.length).toBeGreaterThanOrEqual(10)
  })

  it('supports CLI --check mode exiting 0 on match and 1 on mismatch', () => {
    const tmpRoot = createVersionFixture('1.2.0')
    const scriptPath = path.resolve('scripts/bump-version.mjs')
    try {
      const passOut = execFileSync(
        process.execPath,
        [scriptPath, '--check', '--version', 'v1.2.0', '--root', tmpRoot],
        { encoding: 'utf8' }
      )
      expect(passOut).toContain('[PASS] package.json (version): 1.2.0')
      expect(passOut).toContain('Version check passed:')

      let exitStatus = 0
      let stdout = ''
      let stderr = ''
      try {
        execFileSync(
          process.execPath,
          [scriptPath, '--check', '--version', '9.9.9', '--root', tmpRoot],
          { encoding: 'utf8', stdio: 'pipe' }
        )
      } catch (err) {
        const execErr = err as { status?: number; stdout?: string; stderr?: string }
        exitStatus = execErr.status ?? -1
        stdout = String(execErr.stdout ?? '')
        stderr = String(execErr.stderr ?? '')
      }
      expect(exitStatus).toBe(1)
      expect(stdout).toContain('[FAIL] package.json (version): expected 9.9.9, found 1.2.0')
      expect(stdout).toContain('[FAIL] src-tauri/Cargo.lock (package "dockyard".version): expected 9.9.9, found 1.2.0')
      expect(stderr).toContain('Version check failed:')
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })
})

describe('updater manifest generation', () => {
  it('builds latest.json manifest and discovers signed Windows/Linux bundles', () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'dockyard-manifest-'))
    try {
      writeFileSync(path.join(tmpDir, 'Dockyard_1.1.0_x64_en-US.msi'), 'msi-bin')
      writeFileSync(path.join(tmpDir, 'Dockyard_1.1.0_x64_en-US.msi.sig'), 'win-sig\n')
      writeFileSync(path.join(tmpDir, 'dockyard_1.1.0_amd64.deb'), 'deb-bin')
      writeFileSync(path.join(tmpDir, 'dockyard_1.1.0_amd64.deb.sig'), 'lin-sig\n')

      const platforms = discoverSignedPlatforms(tmpDir, 'RubendAvidaPereira/dockyard', 'v1.1.0')
      expect(platforms).toEqual({
        'windows-x86_64': {
          signature: 'win-sig',
          url: 'https://github.com/RubendAvidaPereira/dockyard/releases/download/v1.1.0/Dockyard_1.1.0_x64_en-US.msi'
        },
        'linux-x86_64': {
          signature: 'lin-sig',
          url: 'https://github.com/RubendAvidaPereira/dockyard/releases/download/v1.1.0/dockyard_1.1.0_amd64.deb'
        }
      })

      const manifest = buildUpdaterManifest({
        version: 'v1.1.0',
        notes: '- feat: auto updater',
        pubDate: '2026-11-28T22:00:00Z',
        repo: 'RubendAvidaPereira/dockyard',
        tag: 'v1.1.0',
        platforms
      })
      expect(manifest).toEqual({
        version: '1.1.0',
        notes: '- feat: auto updater',
        pub_date: '2026-11-28T22:00:00Z',
        platforms
      })
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
