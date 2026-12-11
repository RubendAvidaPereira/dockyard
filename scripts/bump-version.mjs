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

function stripTomlComment(line) {
  let inDoubleQuote = false
  let inSingleQuote = false
  let escaped = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\' && inDoubleQuote) {
      escaped = true
      continue
    }
    if (ch === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote
      continue
    }
    if (ch === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote
      continue
    }
    if (ch === '#' && !inDoubleQuote && !inSingleQuote) {
      return line.slice(0, i)
    }
  }
  return line
}

function extractTomlSection(raw, sectionName) {
  const lines = raw.split(/\r?\n/)
  const collected = []
  let inSection = false

  for (const line of lines) {
    const trimmed = stripTomlComment(line).trim()
    const headerMatch = /^\[([^\]]+)\]$/.exec(trimmed)
    if (headerMatch && !trimmed.startsWith('[[')) {
      if (headerMatch[1].trim() === sectionName) {
        inSection = true
        continue
      }
      if (inSection) {
        break
      }
    } else if (inSection && /^\[\[/.test(trimmed)) {
      break
    } else if (inSection) {
      collected.push(line)
    }
  }

  return inSection ? collected.join('\n') : null
}

function parseWorkspaceMembers(cargoTomlRaw) {
  const section = extractTomlSection(cargoTomlRaw, 'workspace')
  if (section === null) return []

  const lines = section.split(/\r?\n/)
  let collecting = false
  let arrayText = ''

  for (const line of lines) {
    const cleaned = stripTomlComment(line)
    if (!collecting) {
      const match = /^\s*members\s*=\s*(.*)$/.exec(cleaned)
      if (!match) continue
      const rest = match[1].trim()
      if (!rest.startsWith('[')) continue
      collecting = true
      arrayText += rest
      if (rest.includes(']')) break
    } else {
      arrayText += `\n${cleaned}`
      if (cleaned.includes(']')) break
    }
  }

  if (!arrayText) return []
  const closeIdx = arrayText.indexOf(']')
  const inner = closeIdx >= 0 ? arrayText.slice(1, closeIdx) : arrayText.slice(1)
  const members = []
  const strRe = /"([^"]+)"|'([^']+)'/g
  let m
  while ((m = strRe.exec(inner)) !== null) {
    members.push(m[1] ?? m[2])
  }
  return members
}

function readWorkspaceCargoVersion(cargoTomlRaw) {
  const section = extractTomlSection(cargoTomlRaw, 'workspace.package')
  if (section === null) return null

  for (const line of section.split(/\r?\n/)) {
    const cleaned = stripTomlComment(line).trim()
    const match = /^version\s*=\s*"([^"]+)"$/.exec(cleaned)
    if (match) return match[1]
  }
  return null
}

function readCargoPackageInfo(cargoTomlRaw) {
  const section = extractTomlSection(cargoTomlRaw, 'package')
  if (section === null) {
    return { name: null, version: null, usesWorkspaceVersion: false }
  }

  let name = null
  let version = null
  let usesWorkspaceVersion = false

  for (const line of section.split(/\r?\n/)) {
    const cleaned = stripTomlComment(line).trim()
    if (!cleaned) continue

    const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(cleaned)
    if (nameMatch) {
      name = nameMatch[1]
      continue
    }

    if (
      /^version\.workspace\s*=\s*true$/.test(cleaned) ||
      /^version\s*=\s*\{\s*workspace\s*=\s*true\s*\}$/.test(cleaned)
    ) {
      usesWorkspaceVersion = true
      continue
    }

    const versionMatch = /^version\s*=\s*"([^"]+)"$/.exec(cleaned)
    if (versionMatch) {
      version = versionMatch[1]
    }
  }

  return { name, version, usesWorkspaceVersion }
}

function updateWorkspaceCargoVersion(filePath, nextVersion) {
  const raw = readFileSync(filePath, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(/\r?\n/)
  let inSection = false
  let updated = false

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = stripTomlComment(lines[i]).trim()
    const headerMatch = /^\[([^\]]+)\]$/.exec(trimmed)
    if (headerMatch && !trimmed.startsWith('[[')) {
      if (headerMatch[1].trim() === 'workspace.package') {
        inSection = true
        continue
      }
      if (inSection) {
        break
      }
    } else if (inSection && /^\[\[/.test(trimmed)) {
      break
    } else if (inSection) {
      const versionMatch = /^(\s*version\s*=\s*")([^"]+)(".*)$/.exec(lines[i])
      if (versionMatch) {
        lines[i] = `${versionMatch[1]}${nextVersion}${versionMatch[3]}`
        updated = true
        break
      }
    }
  }

  if (!updated) {
    throw new Error(`Could not locate [workspace.package] version in ${filePath}`)
  }
  writeFileSync(filePath, lines.join(eol), 'utf8')
}

function parseCargoLockWorkspacePackages(lockRaw) {
  const packages = new Map()
  const lines = lockRaw.split(/\r?\n/)
  let inPackage = false
  let currentName = null
  let currentVersion = null
  let hasSource = false

  const flush = () => {
    if (inPackage && currentName && !hasSource) {
      packages.set(currentName, currentVersion)
    }
    currentName = null
    currentVersion = null
    hasSource = false
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '[[package]]') {
      flush()
      inPackage = true
      continue
    }
    if (!inPackage) continue

    const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(trimmed)
    if (nameMatch) {
      currentName = nameMatch[1]
      continue
    }
    const versionMatch = /^version\s*=\s*"([^"]+)"$/.exec(trimmed)
    if (versionMatch) {
      currentVersion = versionMatch[1]
      continue
    }
    if (/^source\s*=/.test(trimmed)) {
      hasSource = true
    }
  }
  flush()

  return packages
}

function updateCargoLockWorkspaceVersions(filePath, crateNames, nextVersion) {
  const raw = readFileSync(filePath, 'utf8')
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'
  const lines = raw.split(/\r?\n/)
  const crateSet = new Set(crateNames)

  let blockStart = -1
  const flushBlock = (endIdx) => {
    if (blockStart < 0) return
    let pkgName = null
    let hasSource = false
    let versionLineIdx = -1
    for (let i = blockStart + 1; i < endIdx; i += 1) {
      const trimmed = lines[i].trim()
      const nameMatch = /^name\s*=\s*"([^"]+)"$/.exec(trimmed)
      if (nameMatch) pkgName = nameMatch[1]
      if (/^source\s*=/.test(trimmed)) hasSource = true
      if (/^version\s*=\s*"[^"]+"$/.test(trimmed)) versionLineIdx = i
    }
    if (pkgName && crateSet.has(pkgName) && !hasSource && versionLineIdx >= 0) {
      lines[versionLineIdx] = lines[versionLineIdx].replace(
        /^(\s*version\s*=\s*")([^"]+)(".*)$/,
        `$1${nextVersion}$3`
      )
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === '[[package]]') {
      flushBlock(i)
      blockStart = i
    }
  }
  flushBlock(lines.length)

  writeFileSync(filePath, lines.join(eol), 'utf8')
}

function discoverWorkspaceCrateNames(rootDir) {
  const cargoTomlPath = path.join(rootDir, 'src-tauri', 'Cargo.toml')
  if (!existsSync(cargoTomlPath)) return []
  const raw = readFileSync(cargoTomlPath, 'utf8')
  const members = parseWorkspaceMembers(raw)
  const memberPaths = members.length > 0 ? members : ['.']
  const crateNames = []

  for (const member of memberPaths) {
    const memberCargoPath = path.join(rootDir, 'src-tauri', member, 'Cargo.toml')
    if (!existsSync(memberCargoPath)) continue
    const memberRaw = readFileSync(memberCargoPath, 'utf8')
    const info = readCargoPackageInfo(memberRaw)
    if (info.name) {
      crateNames.push(info.name)
    }
  }
  return crateNames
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

  const cargoLockPath = path.join(rootDir, 'src-tauri', 'Cargo.lock')
  if (existsSync(cargoLockPath)) {
    const crateNames = discoverWorkspaceCrateNames(rootDir)
    if (crateNames.length > 0) {
      updateCargoLockWorkspaceVersions(cargoLockPath, crateNames, validated)
      updatedFiles.push('src-tauri/Cargo.lock')
    }
  }

  return updatedFiles
}

function toPosixRepoPath(rootDir, absPath) {
  return path.relative(rootDir, absPath).split(path.sep).join('/')
}

export function verifyVersionFiles(rootDir, expectedVersion) {
  const expected = formatSemver(parseSemver(expectedVersion))
  const checks = []

  const pushCheck = (file, field, actual, ok, message) => {
    const entry = { file, field, expected, actual, ok }
    if (message !== undefined) entry.message = message
    checks.push(entry)
  }

  // 1. package.json
  const packageJsonRel = 'package.json'
  const packageJsonPath = path.join(rootDir, packageJsonRel)
  if (!existsSync(packageJsonPath)) {
    pushCheck(packageJsonRel, 'version', null, false, 'File not found')
  } else {
    try {
      const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
      const actual = typeof pkg?.version === 'string' ? pkg.version : null
      pushCheck(
        packageJsonRel,
        'version',
        actual,
        actual === expected,
        actual === null ? 'Missing string version field' : undefined
      )
    } catch (err) {
      pushCheck(packageJsonRel, 'version', null, false, `Invalid JSON: ${err.message}`)
    }
  }

  // 2. package-lock.json
  const lockJsonRel = 'package-lock.json'
  const lockJsonPath = path.join(rootDir, lockJsonRel)
  if (!existsSync(lockJsonPath)) {
    pushCheck(lockJsonRel, 'version', null, false, 'File not found')
  } else {
    try {
      const lock = JSON.parse(readFileSync(lockJsonPath, 'utf8'))
      const topVersion = typeof lock?.version === 'string' ? lock.version : null
      pushCheck(
        lockJsonRel,
        'version',
        topVersion,
        topVersion === expected,
        topVersion === null ? 'Missing string version field' : undefined
      )
      const rootPkgVersion =
        typeof lock?.packages?.['']?.version === 'string' ? lock.packages[''].version : null
      pushCheck(
        lockJsonRel,
        'packages[""].version',
        rootPkgVersion,
        rootPkgVersion === expected,
        rootPkgVersion === null ? 'Missing packages[""].version field' : undefined
      )
    } catch (err) {
      pushCheck(lockJsonRel, 'version', null, false, `Invalid JSON: ${err.message}`)
    }
  }

  // 3. src-tauri/tauri.conf.json
  const tauriConfRel = 'src-tauri/tauri.conf.json'
  const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json')
  if (!existsSync(tauriConfPath)) {
    pushCheck(tauriConfRel, 'version', null, false, 'File not found')
  } else {
    try {
      const conf = JSON.parse(readFileSync(tauriConfPath, 'utf8'))
      const actual = typeof conf?.version === 'string' ? conf.version : null
      pushCheck(
        tauriConfRel,
        'version',
        actual,
        actual === expected,
        actual === null ? 'Missing string version field' : undefined
      )
    } catch (err) {
      pushCheck(tauriConfRel, 'version', null, false, `Invalid JSON: ${err.message}`)
    }
  }

  // 4. src-tauri/Cargo.toml & workspace members
  const cargoTomlRel = 'src-tauri/Cargo.toml'
  const cargoTomlPath = path.join(rootDir, 'src-tauri', 'Cargo.toml')
  const discoveredCrateNames = []

  if (!existsSync(cargoTomlPath)) {
    pushCheck(cargoTomlRel, '[workspace.package].version', null, false, 'File not found')
  } else {
    const cargoRaw = readFileSync(cargoTomlPath, 'utf8')
    const workspaceVersion = readWorkspaceCargoVersion(cargoRaw)
    pushCheck(
      cargoTomlRel,
      '[workspace.package].version',
      workspaceVersion,
      workspaceVersion === expected,
      workspaceVersion === null ? 'Missing [workspace.package].version' : undefined
    )

    const members = parseWorkspaceMembers(cargoRaw)
    const memberPaths = members.length > 0 ? members : ['.']

    for (const member of memberPaths) {
      const memberCargoPath = path.join(rootDir, 'src-tauri', member, 'Cargo.toml')
      const memberRel = toPosixRepoPath(rootDir, memberCargoPath)
      if (!existsSync(memberCargoPath)) {
        pushCheck(memberRel, '[package].version', null, false, 'File not found')
        continue
      }
      const memberRaw = readFileSync(memberCargoPath, 'utf8')
      const info = readCargoPackageInfo(memberRaw)
      if (info.name) {
        discoveredCrateNames.push(info.name)
      }
      if (info.usesWorkspaceVersion) {
        pushCheck(
          memberRel,
          '[package].version.workspace',
          workspaceVersion,
          workspaceVersion === expected,
          workspaceVersion === null ? 'Inherits missing [workspace.package].version' : undefined
        )
      } else if (info.version !== null) {
        pushCheck(memberRel, '[package].version', info.version, info.version === expected)
      } else {
        pushCheck(memberRel, '[package].version', null, false, 'Missing version in [package]')
      }
    }
  }

  // 5. src-tauri/Cargo.lock
  const cargoLockRel = 'src-tauri/Cargo.lock'
  const cargoLockPath = path.join(rootDir, 'src-tauri', 'Cargo.lock')
  if (!existsSync(cargoLockPath)) {
    pushCheck(cargoLockRel, 'workspace packages', null, false, 'File not found')
  } else {
    const lockRaw = readFileSync(cargoLockPath, 'utf8')
    const lockPackages = parseCargoLockWorkspacePackages(lockRaw)
    if (discoveredCrateNames.length === 0) {
      pushCheck(
        cargoLockRel,
        'workspace packages',
        null,
        false,
        'No workspace crate names discovered from src-tauri/Cargo.toml'
      )
    } else {
      for (const crateName of discoveredCrateNames) {
        const lockVersion = lockPackages.get(crateName) ?? null
        pushCheck(
          cargoLockRel,
          `package "${crateName}".version`,
          lockVersion,
          lockVersion === expected,
          lockVersion === null ? `Workspace package "${crateName}" not found in Cargo.lock` : undefined
        )
      }
    }
  }

  return {
    ok: checks.every((c) => c.ok),
    expectedVersion: expected,
    checks
  }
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
    check: false,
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
    } else if (arg === '--check') {
      opts.check = true
    } else if (arg === '--github-output') {
      opts.githubOutput = true
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`)
    }
  }
  return opts
}

function runCheckMode(opts) {
  let expectedVersion = String(opts.version ?? '').trim()
  if (!expectedVersion) {
    const pkg = JSON.parse(readFileSync(path.join(opts.rootDir, 'package.json'), 'utf8'))
    expectedVersion = pkg.version
  }

  const result = verifyVersionFiles(opts.rootDir, expectedVersion)
  for (const check of result.checks) {
    if (check.ok) {
      console.log(`[PASS] ${check.file} (${check.field}): ${check.actual}`)
    } else {
      const detail =
        check.actual !== null
          ? `expected ${check.expected}, found ${check.actual}`
          : check.message ?? 'missing'
      console.log(`[FAIL] ${check.file} (${check.field}): ${detail}`)
      if (process.env.GITHUB_ACTIONS === 'true') {
        const found = check.actual ?? check.message ?? 'missing'
        console.log(
          `::error file=${check.file}::Version mismatch in ${check.file} (${check.field}): expected ${check.expected}, found ${found}`
        )
      }
    }
  }

  if (!result.ok) {
    const failedCount = result.checks.filter((c) => !c.ok).length
    console.error(
      `Version check failed: ${failedCount} of ${result.checks.length} checks do not match ${result.expectedVersion}. Run "npm run version:bump -- --version ${result.expectedVersion}" to update all version files.`
    )
    process.exit(1)
  }

  console.log(
    `Version check passed: all ${result.checks.length} checks match ${result.expectedVersion}.`
  )
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.check) {
    runCheckMode(opts)
    return
  }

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
