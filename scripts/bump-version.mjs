#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)$/
const BUMP_VALUES = new Set(['auto', 'patch', 'minor', 'major'])

export function parseSemver(version) {
  const trimmed = String(version ?? '').trim()
  const match = SEMVER_RE.exec(trimmed)
  if (!match) {
    throw new Error(`Invalid semantic version "${version}". Expected X.Y.Z or vX.Y.Z.`)
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3])
  }
}

export function formatSemver(parsed) {
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

export function determineBumpFromCommits(commits) {
  let bump = 'patch'
  for (const rawCommit of commits ?? []) {
    const commit = String(rawCommit ?? '').trim()
    if (!commit) continue

    const firstLine = commit.split(/\r?\n/, 1)[0].trim()
    if (
      /BREAKING[ -]CHANGE:/i.test(commit) ||
      /^[a-zA-Z0-9_-]+(?:\([^)]+\))?!:/.test(firstLine)
    ) {
      return 'major'
    }
    if (/^feat(?:\([^)]+\))?:/i.test(firstLine)) {
      bump = 'minor'
    }
  }
  return bump
}

export function computeNextVersion({
  currentVersion,
  latestTag = null,
  commits = [],
  overrideBump = 'auto',
  explicitVersion = ''
}) {
  const normalizedExplicit = String(explicitVersion ?? '').trim()
  if (normalizedExplicit) {
    return {
      version: formatSemver(parseSemver(normalizedExplicit)),
      bump: 'explicit'
    }
  }

  const normalizedOverride = String(overrideBump ?? 'auto').trim().toLowerCase() || 'auto'
  if (!BUMP_VALUES.has(normalizedOverride)) {
    throw new Error(`Invalid bump type "${overrideBump}". Expected auto, patch, minor, or major.`)
  }

  const parsedCurrent = parseSemver(currentVersion)
  if (!latestTag && normalizedOverride === 'auto') {
    return {
      version: formatSemver(parsedCurrent),
      bump: 'initial'
    }
  }

  const base =
    latestTag && compareSemver(parseSemver(latestTag), parsedCurrent) > 0
      ? parseSemver(latestTag)
      : parsedCurrent

  const bump =
    normalizedOverride !== 'auto' ? normalizedOverride : determineBumpFromCommits(commits)

  if (bump === 'major') {
    return { version: formatSemver({ major: base.major + 1, minor: 0, patch: 0 }), bump }
  }
  if (bump === 'minor') {
    return {
      version: formatSemver({ major: base.major, minor: base.minor + 1, patch: 0 }),
      bump
    }
  }
  return {
    version: formatSemver({ major: base.major, minor: base.minor, patch: base.patch + 1 }),
    bump
  }
}

function updateJsonVersion(filePath, mutator) {
  const raw = readFileSync(filePath, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const data = JSON.parse(raw)
  mutator(data)
  const serialized = `${JSON.stringify(data, null, 2).replace(/\n/g, eol)}${eol}`
  writeFileSync(filePath, serialized, 'utf8')
}

function updateWorkspaceCargoVersion(filePath, nextVersion) {
  const raw = readFileSync(filePath, 'utf8')
  const sectionPattern = /(\[workspace\.package\][\s\S]*?\r?\nversion\s*=\s*")([^"]+)(")/
  if (!sectionPattern.test(raw)) {
    throw new Error(`Could not locate [workspace.package] version in ${filePath}`)
  }
  const updated = raw.replace(sectionPattern, `$1${nextVersion}$3`)
  writeFileSync(filePath, updated, 'utf8')
}

export function syncVersionFiles(rootDir, nextVersion) {
  const validated = formatSemver(parseSemver(nextVersion))
  const updatedFiles = []

  const packageJsonPath = path.join(rootDir, 'package.json')
  updateJsonVersion(packageJsonPath, (pkg) => {
    pkg.version = validated
  })
  updatedFiles.push('package.json')

  const lockJsonPath = path.join(rootDir, 'package-lock.json')
  if (existsSync(lockJsonPath)) {
    updateJsonVersion(lockJsonPath, (lock) => {
      lock.version = validated
      if (lock.packages && lock.packages['']) {
        lock.packages[''].version = validated
      }
    })
    updatedFiles.push('package-lock.json')
  }

  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json')
  if (existsSync(tauriConfPath)) {
    updateJsonVersion(tauriConfPath, (conf) => {
      conf.version = validated
    })
    updatedFiles.push('src-tauri/tauri.conf.json')
  }

  const cargoTomlPath = path.join(rootDir, 'src-tauri', 'Cargo.toml')
  if (existsSync(cargoTomlPath)) {
    updateWorkspaceCargoVersion(cargoTomlPath, validated)
    updatedFiles.push('src-tauri/Cargo.toml')
  }

  return updatedFiles
}

function runGit(rootDir, args) {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).trim()
}

function getLatestVersionTag(rootDir) {
  const out = runGit(rootDir, ['tag', '--list', 'v*.*.*', '--sort=-v:refname'])
  if (!out) return null
  const tags = out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((tag) => SEMVER_RE.test(tag))
  return tags[0] ?? null
}

function getCommitsSinceTag(rootDir, latestTag) {
  const range = latestTag ? `${latestTag}..HEAD` : 'HEAD'
  try {
    const raw = runGit(rootDir, ['log', range, '--format=%s%n%b%x1e'])
    if (!raw) return []
    return raw
      .split('\x1e')
      .map((entry) => entry.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

function parseArgs(argv) {
  const opts = {
    bump: 'auto',
    version: '',
    dryRun: false,
    githubOutput: false,
    rootDir: process.cwd()
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--bump' && argv[i + 1]) {
      opts.bump = argv[++i]
    } else if (arg === '--version' && argv[i + 1]) {
      opts.version = argv[++i]
    } else if (arg === '--root' && argv[i + 1]) {
      opts.rootDir = path.resolve(argv[++i])
    } else if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--github-output') {
      opts.githubOutput = true
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`)
    }
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const pkg = JSON.parse(readFileSync(path.join(opts.rootDir, 'package.json'), 'utf8'))
  const latestTag = getLatestVersionTag(opts.rootDir)
  const commits = getCommitsSinceTag(opts.rootDir, latestTag)

  const result = computeNextVersion({
    currentVersion: pkg.version,
    latestTag,
    commits,
    overrideBump: opts.bump,
    explicitVersion: opts.version
  })

  const tag = `v${result.version}`
  const updatedFiles = opts.dryRun ? [] : syncVersionFiles(opts.rootDir, result.version)

  const summary = {
    previousVersion: pkg.version,
    previousTag: latestTag ?? '',
    version: result.version,
    tag,
    bump: result.bump,
    commitsAnalyzed: commits.length,
    dryRun: opts.dryRun,
    updatedFiles
  }

  if (opts.githubOutput && process.env.GITHUB_OUTPUT) {
    const lines = [
      `version=${result.version}`,
      `tag=${tag}`,
      `bump=${result.bump}`,
      `previous_tag=${latestTag ?? ''}`
    ].join('\n')
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`, 'utf8')
  }

  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
}
