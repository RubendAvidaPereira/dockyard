#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export function buildUpdaterManifest({
  version,
  notes = '',
  pubDate = new Date().toISOString(),
  repo,
  tag,
  platforms
}) {
  if (!version) throw new Error('Missing required "version"')
  if (!repo) throw new Error('Missing required "repo"')
  if (!tag) throw new Error('Missing required "tag"')

  return {
    version: String(version).replace(/^v/, ''),
    notes: String(notes ?? '').trim(),
    pub_date: pubDate,
    platforms: platforms ?? {}
  }
}

function collectFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath))
    } else if (entry.isFile()) {
      results.push(fullPath)
    }
  }
  return results
}

function buildDownloadUrl(repo, tag, filePath) {
  const fileName = encodeURIComponent(path.basename(filePath))
  return `https://github.com/${repo}/releases/download/${tag}/${fileName}`
}

export function discoverSignedPlatforms(artifactsDir, repo, tag) {
  if (!existsSync(artifactsDir)) {
    return {}
  }

  const files = collectFiles(artifactsDir)
  const fileSet = new Set(files)
  const platforms = {}

  const msiAsset = files.find((f) => f.endsWith('.msi') && fileSet.has(`${f}.sig`))
  if (msiAsset) {
    platforms['windows-x86_64'] = {
      signature: readFileSync(`${msiAsset}.sig`, 'utf8').trim(),
      url: buildDownloadUrl(repo, tag, msiAsset)
    }
  }

  const appImageAsset = files.find((f) => f.endsWith('.AppImage') && fileSet.has(`${f}.sig`))
  const debAsset = files.find((f) => f.endsWith('.deb') && fileSet.has(`${f}.sig`))
  const linuxAsset = appImageAsset ?? debAsset
  if (linuxAsset) {
    platforms['linux-x86_64'] = {
      signature: readFileSync(`${linuxAsset}.sig`, 'utf8').trim(),
      url: buildDownloadUrl(repo, tag, linuxAsset)
    }
  }

  return platforms
}

function parseArgs(argv) {
  const opts = {
    version: '',
    tag: '',
    repo: '',
    artifactsDir: '',
    output: '',
    notesFile: '',
    pubDate: new Date().toISOString()
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--version' && argv[i + 1]) {
      opts.version = argv[++i]
    } else if (arg === '--tag' && argv[i + 1]) {
      opts.tag = argv[++i]
    } else if (arg === '--repo' && argv[i + 1]) {
      opts.repo = argv[++i]
    } else if (arg === '--artifacts-dir' && argv[i + 1]) {
      opts.artifactsDir = path.resolve(argv[++i])
    } else if (arg === '--output' && argv[i + 1]) {
      opts.output = path.resolve(argv[++i])
    } else if (arg === '--notes-file' && argv[i + 1]) {
      opts.notesFile = path.resolve(argv[++i])
    } else if (arg === '--pub-date' && argv[i + 1]) {
      opts.pubDate = argv[++i]
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`)
    }
  }

  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const platforms = discoverSignedPlatforms(opts.artifactsDir, opts.repo, opts.tag)
  if (Object.keys(platforms).length === 0) {
    console.warn(
      `[updater-manifest] No signed updater artifacts (*.sig) found in ${opts.artifactsDir}; skipping latest.json generation.`
    )
    return
  }

  const notes =
    opts.notesFile && existsSync(opts.notesFile) ? readFileSync(opts.notesFile, 'utf8') : ''

  const manifest = buildUpdaterManifest({
    version: opts.version,
    notes,
    pubDate: opts.pubDate,
    repo: opts.repo,
    tag: opts.tag,
    platforms
  })

  mkdirSync(path.dirname(opts.output), { recursive: true })
  writeFileSync(opts.output, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(
    `[updater-manifest] Wrote ${opts.output} with platforms: ${Object.keys(platforms).join(', ')}`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
}
