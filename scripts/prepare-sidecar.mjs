import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const root = path.resolve(__dirname, '..')

const args = process.argv.slice(2)
let profile = 'release'
let targetTriple = process.env.TAURI_TARGET_TRIPLE || ''
let requireSignature = false

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i]
  if (arg === '--profile' && args[i + 1]) {
    profile = args[i + 1]
    i += 1
  } else if (arg === '--target' && args[i + 1]) {
    targetTriple = args[i + 1]
    i += 1
  } else if (arg === '--require-signature') {
    requireSignature = true
  }
}

if (profile !== 'debug' && profile !== 'release') {
  console.error(`[sidecar] Invalid --profile "${profile}". Expected "debug" or "release".`)
  process.exit(1)
}

function resolveRustBinary(name) {
  if (process.platform === 'win32' && process.env.USERPROFILE) {
    const userBin = path.join(process.env.USERPROFILE, '.cargo', 'bin', `${name}.exe`)
    if (fs.existsSync(userBin)) return userBin
  }
  return name
}

function resolveTargetTriple() {
  if (targetTriple.trim()) return targetTriple.trim()
  const rustcBin = resolveRustBinary('rustc')
  let rustc
  try {
    rustc = execFileSync(rustcBin, ['-vV'], { encoding: 'utf8' })
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      console.error(
        '[sidecar] Error: `rustc` was not found. Install Rust via https://rustup.rs/ (plus Microsoft C++ Build Tools on Windows) and restart your terminal.'
      )
      process.exit(1)
    }
    throw err
  }
  const match = rustc.match(/^host:\s*(.+)$/m)
  if (!match) {
    throw new Error('Could not determine host target triple from `rustc -vV`.')
  }
  return match[1].trim()
}

const triple = resolveTargetTriple()
const isWindowsTarget = triple.includes('windows')
const ext = isWindowsTarget ? '.exe' : ''
const cargo = resolveRustBinary('cargo')
const manifestPath = path.join(root, 'src-tauri', 'Cargo.toml')

const cargoArgs = ['build', '--manifest-path', manifestPath, '-p', 'dockyard-mcp-stdio']
if (profile === 'release') {
  cargoArgs.push('--release')
}
if (targetTriple.trim()) {
  cargoArgs.push('--target', triple)
}

console.log(`[sidecar] Building dockyard-mcp-stdio (${profile}, ${triple})...`)
execFileSync(cargo, cargoArgs, { cwd: root, stdio: 'inherit' })

const srcExe = targetTriple.trim()
  ? path.join(root, 'src-tauri', 'target', triple, profile, `dockyard-mcp-stdio${ext}`)
  : path.join(root, 'src-tauri', 'target', profile, `dockyard-mcp-stdio${ext}`)

if (!fs.existsSync(srcExe)) {
  throw new Error(`Missing built sidecar binary: ${srcExe}`)
}

const binDir = path.join(root, 'src-tauri', 'binaries')
fs.mkdirSync(binDir, { recursive: true })
const destExe = path.join(binDir, `dockyard-mcp-stdio-${triple}${ext}`)
fs.copyFileSync(srcExe, destExe)

if (!isWindowsTarget) {
  fs.chmodSync(destExe, 0o755)
}

if (profile === 'release' && process.platform === 'win32' && isWindowsTarget) {
  const signScript = path.join(__dirname, 'sign-windows.ps1')
  const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', signScript, destExe]
  if (requireSignature) {
    psArgs.push('-RequireSignature')
  }
  execFileSync('powershell', psArgs, { cwd: root, stdio: 'inherit' })
}

console.log(`[sidecar] Prepared ${destExe}`)
