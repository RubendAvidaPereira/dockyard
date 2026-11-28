<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Dockyard Logo" width="96" height="96" />

  <h1>Dockyard</h1>

  <p>
    <strong>A calm, fast, native Docker Desktop alternative for Windows and WSL2.</strong><br />
    Built with Tauri v2, Rust, and WebView2 — with a built-in 78-tool MCP server for AI coding agents.
  </p>

  <p>
    <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20%26%20WSL2-0078D4?style=flat-square&logo=windows" alt="Windows 10/11 & WSL2" />
    <img src="https://img.shields.io/badge/backend-Tauri%20v2%20%2B%20Rust-DEA584?style=flat-square&logo=rust" alt="Tauri v2 + Rust" />
    <img src="https://img.shields.io/badge/frontend-React%2019%20%2B%20TypeScript-3178C6?style=flat-square&logo=react" alt="React 19 + TypeScript" />
    <img src="https://img.shields.io/badge/MCP-78%20Tools%20(HTTP%20%2B%20Stdio)-7C3AED?style=flat-square" alt="MCP Server: 78 Tools" />
    <img src="https://img.shields.io/badge/license-MIT-22C55E?style=flat-square" alt="MIT License" />
  </p>

  <p>
    <a href="#why-dockyard">Why Dockyard?</a> •
    <a href="#features">Features</a> •
    <a href="#installation">Installation</a> •
    <a href="#mcp-server-ai-agent-integration">MCP Server</a> •
    <a href="#architecture">Architecture</a> •
    <a href="#development">Development</a> •
    <a href="#contributing">Contributing</a>
  </p>
</div>

---

## Why Dockyard?

Running Docker on Windows shouldn't cost gigabytes of RAM just to render a container list. **Dockyard** replaces Electron and Node.js with a native Rust backend (`tokio`, `bollard`, `axum`, `rmcp`) and the OS-native WebView2 runtime:

- **Lightweight & Instant** — Low idle memory, fast cold startup, and a tiny installer or zero-install portable ZIP.
- **First-Class WSL2 Support** — Connect directly to Docker Engine running inside any WSL2 distribution over a native Tokio TCP ↔ `/var/run/docker.sock` relay with automatic distro discovery, ranking, and silent cold-boot waking (zero flashing console windows).
- **AI-Native via MCP** — Expose **78 Docker tools** (containers, logs, error grouping, filesystems, volumes, networks, images, Compose stacks, and daemon config) to Claude, Cursor, Windsurf, or any MCP-compatible client over Streamable HTTP or standalone stdio.
- **Built for Everyday Windows Workflows** — Native system tray menu, Windows login autostart, custom toast notifications, dark/light themes, and a clean, distraction-free UI.

---

## Features

### Multi-Target Docker Engine & Daemon Control
- **Smart Auto-Detection** — Probes the Windows named pipe (`//./pipe/docker_engine`) first, then installed WSL2 distributions.
- **Native WSL2 Socket Relay** — Discovers, ranks, and wakes WSL2 distros silently in the background with no console popups.
- **Custom Endpoints** — Connect to any `npipe://`, `tcp://`, `http://`, `https://`, or `unix://` Docker endpoint.
- **Built-in `daemon.json` Editor** — Edit Windows or WSL2 daemon configs with live JSON validation, insecure-registry helpers, automatic `.bak` backups, and one-click daemon restarts.

### Containers, Terminals & Filesystems
- **Full Lifecycle Control** — Create & run, start, stop, restart, pause/unpause, rename, commit, remove, and prune containers.
- **Live Telemetry & Inspection** — Real-time CPU, memory, network, and disk I/O charts, process lists (`top`), mounts, health checks, and full JSON inspection.
- **Interactive PTY Terminal** — Built-in `xterm.js` shell directly attached to running containers.
- **Container Filesystem Browser** — Browse, read, edit, create directories, rename, delete, and import/export files between host and container.

### Logs & Error Triage
- **Single & Multi-Container Tailing** — Stream live logs from one container or multiplex multiple containers side-by-side with ANSI color support.
- **Search & Error Grouping** — Filter with plain text or regular expressions (with context lines) and automatically cluster recurring errors by signature.

### Docker Compose Stacks
- **Inline or File-Linked Stacks** — Manage `compose.yaml` and `.env` directly inside Dockyard or linked to existing project directories.
- **Live Operation Streaming** — Watch real-time output for `up`, `down`, `start`, `stop`, `restart`, and `pull`.
- **Auto-Launch on Connect** — Optionally start selected Compose stacks automatically whenever Dockyard connects to your Docker Engine.

### Images, Volumes & Networks
- **Images** — Pull with per-layer progress, view layer history, tag, inspect, remove, and prune unused images.
- **Volumes** — Inspect, create, remove, prune, and use pooled helper containers for **volume file browsing**, `.tar.gz` **export/import**, and **volume cloning**.
- **Networks** — Create, inspect, prune, and connect or disconnect containers on the fly.

### Native Windows Integration
- **System Tray Control Center** — View live engine status and running container counts, jump to any page, switch Docker targets (including live WSL2 distros), reconnect, toggle the MCP server or copy its URL, and toggle startup preferences.
- **Windows Login Autostart** — Registers `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Dockyard` with `--autostart` and optional `--minimized`, automatically cleaned up on uninstall while preserving your user data.
- **Toast Notifications** — Subtle alerts for background startup, engine connect/disconnect, auto-launch stack summaries, and MCP port conflicts (`com.dockyard.app`).

---

## Installation

### Option 1: Windows Installer (`.msi`) — Recommended
1. Download `Dockyard_<version>_x64_en-US.msi` from the repository's **Releases** page.
2. Run the installer. Dockyard installs with its companion `dockyard-mcp-stdio.exe` sidecar and supports background tray mode and Windows login autostart.
3. User settings and stacks are stored in `%APPDATA%\dockyard` and are preserved across upgrades and uninstalls.

### Option 2: Portable Edition (`.zip`)
1. Download `Dockyard-Portable-<version>-x64.zip` from **Releases** and extract it anywhere.
2. Run `Dockyard.exe`.
3. *(Optional)* Create an empty `portable.flag` file next to `Dockyard.exe` to enable **Portable Data Mode**, which stores `settings.json` and `stacks.json` in a local `data\` folder beside the executable instead of `%APPDATA%\dockyard`.

### Option 3: Linux Desktop (Ubuntu & Debian `.deb`, `amd64`)
1. Download `dockyard_<version>_amd64.deb` from the repository's **Releases** page.
2. Install via `apt` (so system dependencies like `libwebkit2gtk-4.1-0` and `libayatana-appindicator3-1` are resolved automatically):
   ```bash
   sudo apt update
   sudo apt install ./dockyard_<version>_amd64.deb
   ```
3. Ensure your user can access `/var/run/docker.sock` (or use Rootless Docker):
   ```bash
   sudo usermod -aG docker $USER
   # Log out and log back in for the group change to take effect
   ```
4. User settings and stacks are stored in `~/.config/dockyard`.
   - **Debian GNOME tray note:** Vanilla Debian GNOME requires the AppIndicator extension (`gnome-shell-extension-appindicator`) to display system tray icons; Dockyard still starts normally without it.
   - **Wayland / NVIDIA note:** If you see a blank window on certain NVIDIA/Wayland setups, launch with `WEBKIT_DISABLE_DMABUF_RENDERER=1 dockyard`.

### Option 4: Build from Source
See the [Development](#development) and [Windows Packaging](#windows-packaging--code-signing) sections below.

> **Note:** Dockyard requires a running Docker Engine on Windows (Docker Desktop / Docker Engine Windows service), inside a WSL2 Linux distribution (e.g., Ubuntu with `docker-ce`), or at a reachable remote endpoint.

---

## MCP Server (AI Agent Integration)

Dockyard includes a full [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server built with `rmcp`, letting AI coding assistants inspect containers, search logs, manage Compose stacks, read/write volume files, and diagnose issues safely.

### 1. Embedded Streamable HTTP Server

Enable the server in **Settings → MCP Server** (or from the system tray menu). By default, Dockyard listens locally on `127.0.0.1:47832`:

- **MCP Endpoint:** `http://127.0.0.1:47832/mcp`
- **Health Check:** `GET http://127.0.0.1:47832/health`
- **Authentication:** Optional constant-time Bearer token authentication.

```json
{
  "mcpServers": {
    "dockyard": {
      "type": "http",
      "url": "http://127.0.0.1:47832/mcp",
      "headers": {
        "Authorization": "Bearer <optional-token>"
      }
    }
  }
}
```

### 2. Standalone Stdio Sidecar (`dockyard-mcp-stdio.exe`)

For MCP clients that spawn local stdio servers (Claude Desktop, Cursor, Windsurf, etc.), point your client directly to `dockyard-mcp-stdio.exe` located beside `Dockyard.exe` in your install folder or portable ZIP:

```json
{
  "mcpServers": {
    "dockyard": {
      "command": "C:\\Program Files\\Dockyard\\dockyard-mcp-stdio.exe"
    }
  }
}
```

<details>
<summary><strong>Explore all 78 available MCP tools</strong></summary>

| Category | Count | Tools |
| --- | :---: | --- |
| **Engine & Daemon** | 10 | `engine_status`, `engine_info`, `engine_disk_usage`, `engine_stats_snapshot`, `engine_list_wsl_distros`, `engine_switch_connection`, `engine_events_recent`, `engine_daemon_config_get`, `engine_daemon_config_save`, `engine_daemon_restart` |
| **Containers & Filesystem** | 24 | `containers_list`, `container_inspect`, `container_create_and_start`, `container_start`, `container_stop`, `container_restart`, `container_pause`, `container_unpause`, `container_remove`, `container_rename`, `containers_prune`, `container_exec`, `container_logs`, `container_stats`, `container_commit`, `container_files_list`, `container_file_read`, `container_file_write`, `container_file_delete`, `container_copy_from_host`, `container_copy_to_host`, `container_changes`, `container_top`, `container_mounts` |
| **Logs & Error Analysis** | 4 | `logs_query`, `logs_search`, `logs_errors`, `logs_summary` |
| **Images** | 7 | `images_list`, `image_inspect`, `image_history`, `image_tag`, `image_pull`, `image_remove`, `images_prune` |
| **Networks** | 7 | `networks_list`, `network_inspect`, `network_create`, `network_connect`, `network_disconnect`, `network_remove`, `networks_prune` |
| **Volumes & Filesystem** | 14 | `volumes_list`, `volume_inspect`, `volume_create`, `volume_remove`, `volumes_prune`, `volume_containers`, `volume_files_list`, `volume_file_read`, `volume_file_write`, `volume_file_delete`, `volume_exec`, `volume_export`, `volume_import`, `volume_clone` |
| **Docker Compose Stacks** | 12 | `stacks_list`, `stack_get_files`, `stack_create`, `stack_update`, `stack_up`, `stack_down`, `stack_start`, `stack_stop`, `stack_restart`, `stack_pull`, `stack_get_output`, `stack_delete` |

</details>

---

## Configuration & CLI Options

| Mechanism | Value / Usage | Description |
| --- | --- | --- |
| `--autostart` | `Dockyard.exe --autostart` | Used by Windows login autostart; honors the *Start Minimized* setting. |
| `--minimized` | `Dockyard.exe --minimized` | Launches Dockyard directly to the system tray without showing the main window. |
| `DOCKYARD_USER_DATA` | `$env:DOCKYARD_USER_DATA = "C:\path"` | Overrides the configuration directory (default: `%APPDATA%\dockyard`). |
| `portable.flag` | Empty file next to `Dockyard.exe` | Enables Portable Data Mode, storing `settings.json` and `stacks.json` in `.\data\`. |

---

## Architecture

Dockyard separates pure domain models, Docker engine services, MCP adapters, and the Tauri desktop shell into a modular 4-crate Rust workspace paired with a clean React 19 frontend.

```mermaid
flowchart LR
    ui["React 19 + TypeScript UI (WebView2)"] <-->|"Tauri v2 IPC & Events"| host["Dockyard Tauri Host (Tray, Startup, Commands)"]
    agents["AI Coding Agents (Claude, Cursor, etc.)"] <-->|"Streamable HTTP :47832"| mcp["dockyard-mcp (Axum + rmcp)"]
    agents <-->|"Stdio Transport"| stdio["dockyard-mcp-stdio.exe"]

    host --> core["dockyard-core (Bollard, Compose, Logs, Volume Pool)"]
    mcp --> core
    stdio --> core
    core --> domain["dockyard-domain (Shared DTOs & Schemas)"]

    core <--> npipe["Windows Named Pipe"]
    core <--> wsl["WSL2 Socket Relay (TCP <-> docker.sock)"]
    core <--> remote["Custom Endpoint (TCP / HTTP / Unix)"]
```

### Tech Stack

| Layer | Technologies |
| --- | --- |
| **Desktop Shell** | Tauri v2, Microsoft Edge WebView2, WiX Toolset (`.msi`) |
| **Rust Backend** | `tokio`, `bollard`, `axum`, `rmcp`, `serde`, `tar` / `flate2`, `winreg`, `windows-sys` |
| **Frontend UI** | React 19, TypeScript, Vite 6, Tailwind CSS, TanStack Query, Zustand, Recharts, `xterm.js`, Lucide |
| **Testing** | Vitest (TypeScript/UI) & Cargo Workspace Tests (Rust) |

<details>
<summary><strong>Repository layout</strong></summary>

```text
index.html                    # Vite SPA entry point
src/
├── main.tsx                  # React root & Harbor API bootstrap
├── app/                      # Shell, QueryClient, Zustand appStore
├── domain/                   # Shared TypeScript domain types & daemon-config validation
├── infrastructure/tauri/     # Tauri invoke/listen adapter (harborClient, events, subscribe)
├── hooks/                    # TanStack Query hooks & event subscriptions
├── components/               # Reusable UI primitives, layout chrome & shared widgets
└── features/                 # Feature pages (dashboard, containers, stacks, logs, images, volumes, networks, settings)

src-tauri/
├── Cargo.toml                # Rust workspace root (4 crates + desktop host)
├── tauri.conf.json           # App config, WiX .msi bundling, signing hook
├── capabilities/default.json # Tauri v2 permissions
├── wix/dockyard-fragment.wxs # Uninstall Run-key cleanup (preserves %APPDATA%\dockyard)
├── crates/
│   ├── dockyard-domain/      # Pure domain DTOs & enums (serde/schemars only)
│   ├── dockyard-core/        # Config, infrastructure adapters & Docker application services
│   ├── dockyard-mcp/         # MCP server (78 tools) & Axum Streamable HTTP adapter
│   └── dockyard-mcp-stdio/   # Standalone stdio MCP server binary
└── src/                      # Tauri GUI host
    ├── commands/             # Domain-grouped #[tauri::command] handlers
    ├── platform/             # Windows startup registry, tray menu & window helpers
    ├── events.rs             # Tauri event channel constants
    ├── lifecycle.rs          # App setup, event forwarding & close-to-tray lifecycle
    └── state.rs              # Shared AppState & graceful shutdown

assets/branding/              # Master icon artwork (icon-source.jpg)
scripts/                      # Sidecar staging, icon generation, signing & portable packaging
tests/                        # Vitest unit tests
.github/workflows/            # CI checks & Windows MSI/Portable release workflows
```

</details>

---

## Development

### Prerequisites (Windows)

- **Node.js** 20+ (22 recommended) and `npm`
- **Rust** (`rustup`, `stable-x86_64-pc-windows-msvc` toolchain)
- **Visual Studio 2022 Build Tools** with the **Desktop development with C++** workload and **Windows 10/11 SDK** (`link.exe` + `signtool.exe`)
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 10/11)

### Run Locally (Hot Reload)

`npm run dev` automatically compiles and stages the debug `dockyard-mcp-stdio` sidecar before launching Tauri with Vite HMR:

```powershell
npm install
npm run dev
```

> **Note:** In debug/dev builds, toggling **Launch at Startup** is intentionally a no-op so it never writes a debug binary path into your Windows Registry.

### Run the Release Binary Directly

After building, you can test the compiled binary without installing the `.msi`:

```powershell
# Standard launch
.\src-tauri\target\release\Dockyard.exe

# Simulate Windows login autostart minimized to the system tray
.\src-tauri\target\release\Dockyard.exe --autostart --minimized

# Launch with an isolated data directory
$env:DOCKYARD_USER_DATA = "$env:TEMP\dockyard-test"
.\src-tauri\target\release\Dockyard.exe
```

### Verification & Tests

```powershell
# TypeScript type checking
npm run typecheck

# Frontend / shared unit tests (Vitest)
npm test

# Production frontend bundle
npm run build:web

# Full Rust workspace tests (builds frontend + stages debug sidecar + cargo test)
npm run test:rust
```

---

## Windows Packaging & Code Signing

### Local Build Commands

```powershell
# Build Windows .msi installer (includes dockyard-mcp-stdio.exe sidecar)
npm run package:win:msi

# Build Portable ZIP (Dockyard.exe + dockyard-mcp-stdio.exe)
npm run package:win:portable

# Build both .msi and Portable ZIP
npm run package:win
```

Output artifacts:
- **Installer:** `src-tauri/target/release/bundle/msi/Dockyard_1.0.0_x64_en-US.msi`
- **Portable:** `dist/Dockyard-Portable-1.0.0-x64.zip`

<details>
<summary><strong>Authenticode Code Signing & GitHub Actions Workflows</strong></summary>

#### Local Code Signing (`scripts/sign-windows.ps1`)
Both `tauri build` and `package-portable.ps1` invoke `scripts/sign-windows.ps1` to Authenticode-sign `Dockyard.exe`, `dockyard-mcp-stdio.exe`, and the `.msi` using SHA-256 + RFC 3161 timestamping:

- **Windows Certificate Store (Thumbprint):**
  ```powershell
  $env:DOCKYARD_SIGN_THUMBPRINT = "<YOUR_CERT_SHA1_THUMBPRINT>"
  npm run package:win
  ```
- **PFX File:**
  ```powershell
  $env:DOCKYARD_SIGN_PFX = "C:\path\to\cert.pfx"
  $env:DOCKYARD_SIGN_PASSWORD = "<PASSWORD>"
  npm run package:win
  ```
- **Local Self-Signed Dev Certificate (for testing):**
  ```powershell
  .\scripts\sign-windows.ps1 -CreateDevCert
  ```

If neither environment variable is set, local builds skip signing with a warning unless `-RequireSignature` is passed.

#### GitHub Actions CI & Releases
- **CI (`.github/workflows/ci.yml`):** Runs on `push` (`main`, `develop`), `pull_request`, and `workflow_dispatch` on both Windows and Ubuntu 22.04. Executes `npm run typecheck`, `npm test`, `npm run build:web`, debug sidecar staging, `cargo test --workspace`, and `cargo check --workspace --all-targets`.
- **Automated Versioning & Release (`.github/workflows/release.yml`):** Runs automatically on `main` only after `CI` succeeds (never on `develop`), and via `workflow_dispatch` on `main` with optional `bump` / `explicit_version` overrides.
  1. Computes the next SemVer version from commits since the previous `v*.*.*` tag (`feat:` → `minor`, `BREAKING CHANGE:` / `!:` → `major`, `fix:` / other → `patch`; initial release tags `v1.0.0`).
  2. Synchronizes `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, and `src-tauri/Cargo.toml`, commits `chore(release): vX.Y.Z [skip ci]`, tags `vX.Y.Z`, and fast-forwards `develop` if possible.
  3. Compiles Windows (`.msi` + `.msi.sig` + Portable `.zip`) and Linux (`.deb` + `.deb.sig`), generates `latest.json` + SHA-256 checksums, and publishes one GitHub Release.

#### Branching & One-Time Auto-Updater Setup
1. **Create the `develop` integration branch:**
   ```powershell
   git checkout -b develop
   git push -u origin develop
   ```
   Merge feature branches into `develop` (tested by CI), and merge `develop` into `main` to ship a versioned release.
2. **Enable GitHub Actions write permissions:**
   In GitHub **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**.
   *(If `main` has strict branch protection enabled, add a PAT in secret `RELEASE_BOT_TOKEN` or allow GitHub Actions bypass in your ruleset.)*
3. **Generate Tauri updater signing keys (for Windows in-app auto-updates):**
   ```powershell
   npx tauri signer generate -w "$env:USERPROFILE\.tauri\dockyard.key"
   ```
   - Paste the generated `.key.pub` public key string into `src-tauri/tauri.conf.json` under `plugins.updater.pubkey` (or set repository variable `TAURI_SIGNING_PUBLIC_KEY`).
   - Add the private key contents to GitHub Actions secret `TAURI_SIGNING_PRIVATE_KEY` (and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if password-protected).
4. **Windows Authenticode signing (Free via SignPath Foundation):**
   - Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/) — see [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).
   - Once approved by SignPath Foundation, add secret `SIGNPATH_API_TOKEN` and repository variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, and `SIGNPATH_SIGNING_POLICY_SLUG` (defaults to `release-signing`).
   - *(Alternative)* For local/PFX signing, set `WINDOWS_SIGN_PFX_BASE64` and `WINDOWS_SIGN_PASSWORD`.

</details>

---

## Contributing

Contributions, bug reports, and feature ideas are welcome!

1. Fork the repository and create a feature branch (`git checkout -b feat/your-feature`).
2. Make your changes following the clean layered architecture (`dockyard-domain` → `dockyard-core` → `dockyard-mcp` / Tauri host → React `features/`).
3. Run all verification checks before opening a pull request:
   ```powershell
   npm run typecheck
   npm test
   npm run test:rust
   ```
4. Open a pull request describing what changed and why.

---

## License

Dockyard is open-source software licensed under the **MIT License**.
