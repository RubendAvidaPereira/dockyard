<div align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Dockyard Logo" width="96" height="96" />

  <h1>Dockyard</h1>

  <p>
    <strong>A fast, lightweight Docker GUI for Windows, WSL2, Linux, and remote SSH hosts.</strong><br />
    Built natively with Rust and Tauri v2 — with a customizable 2D dashboard, integrated terminal drawer, and an 80-tool MCP server for AI coding tools.
  </p>

  <p>
    <a href="https://github.com/RubendAvidaPereira/dockyard/releases/latest"><img src="https://img.shields.io/github/v/release/RubendAvidaPereira/dockyard?style=flat-square&label=release" alt="Latest Release" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%20%7C%20WSL2%20%7C%20Linux%20%7C%20SSH-0078D4?style=flat-square" alt="Windows, WSL2, Linux & SSH" />
    <img src="https://img.shields.io/badge/built%20with-Rust%20%2B%20Tauri%20v2-DEA584?style=flat-square&logo=rust" alt="Rust + Tauri v2" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-22C55E?style=flat-square" alt="MIT License" /></a>
  </p>

  <p>
    <a href="#why-dockyard">Why Dockyard?</a> •
    <a href="#how-dockyard-compares">Comparison</a> •
    <a href="#features">Features</a> •
    <a href="#installation">Installation</a> •
    <a href="#mcp-server">MCP Server</a> •
    <a href="#cli--environment-options">CLI &amp; Env</a> •
    <a href="#building-from-source">Build from Source</a> •
    <a href="#contributing">Contributing</a>
  </p>
</div>

<p align="center">
  <img src="assets/screenshots/dashboard.png" alt="Dockyard Dashboard" width="840" />
</p>

---

## Why Dockyard?

Managing containers shouldn't require a heavy Electron runtime eating gigabytes of memory in the background. **Dockyard** pairs a native Rust backend with your OS webview to stay fast, responsive, and light on resources.

- **Minimal footprint:** Starts quickly, idles quietly in the system tray, and ships as a compact installer or standalone portable archive.
- **Direct WSL2 support (no Docker Desktop required):** Connects straight to `dockerd` inside any WSL2 Linux distribution, automatically discovering and waking distros in the background without flashing console windows.
- **Local & remote SSH in one place:** Switch effortlessly between Windows, WSL2, Linux Unix sockets, and remote VPS Docker Engines over built-in `ssh://` tunnels with key, passphrase, and password authentication.
- **Built-in MCP server:** Optionally expose **80 Docker tools** over Streamable HTTP or stdio so AI assistants like Claude Desktop, Cursor, and Windsurf can inspect containers, triage logs, and manage stacks safely.

---

## How Dockyard Compares

| Feature | Dockyard | Docker Desktop | Podman Desktop | Portainer |
| --- | --- | --- | --- | --- |
| **Architecture** | Native Rust + Tauri v2 | Electron + Managed VM | Electron | Web UI (Docker container) |
| **Direct WSL2 `dockerd`** | Native auto-discovery & wake | Uses its own WSL2 distro | Podman machine VM | Manual socket mount |
| **Built-in Remote `ssh://`** | Keys, passphrases & passwords | Context CLI | Remote connections | Agent / API |
| **Customizable 2D Dashboard** | Drag-and-drop 60-col grid | Fixed | Fixed | Fixed |
| **Built-in AI / MCP Server** | 80 tools (HTTP & stdio) | — | — | — |
| **Portable Mode** | Yes (`portable.flag`) | — | — | — |
| **Telemetry** | None | Optional / default on | Optional | Optional |
| **License** | MIT (Free for all use) | Proprietary (Paid for larger orgs) | Apache 2.0 | CE / Paid Business |

---

## Features

### 1. Customizable 2D Dashboard & Live Telemetry
- **Freeform 2D widget grid:** Drag, drop, and resize widgets across a responsive 60-column grid with span/height presets, spacer widgets, toggleable KPI cards, and one-click layout reset.
- **Live host telemetry:** Real-time CPU and engine-RAM-scaled memory usage charts, disk breakdown, container health summary, top resource consumers, exposed ports, networks overview, and quick actions.
- **Built-in Host Switcher widget:** Jump between local engines, WSL2 distributions, and saved remote SSH hosts directly from your dashboard.

### 2. Multi-Host Connectivity (Windows, WSL2, Linux & Remote SSH)
- **Automatic target detection:** Connects to the Windows Docker pipe (`//./pipe/docker_engine`), installed WSL2 distributions (with background wake), or Linux Unix / Rootless sockets (`/var/run/docker.sock`) out of the box.
- **Built-in `ssh://` remote tunnels:** Connect straight to remote VPS Docker Engines with no manual `ssh -L` tunnels required:
  - **SSH Key & `~/.ssh/config` import:** Scan and import host aliases from `~/.ssh/config`, select an explicit identity key file (automatically using `IdentitiesOnly=yes` and `StrictHostKeyChecking=accept-new`), and quote-normalize pasted Windows paths.
  - **Encrypted passphrase storage & on-demand prompts:** Store SSH key passphrases encrypted in the OS user store (Windows DPAPI) or keep them session-only; when an encrypted key isn't loaded in `ssh-agent`, Dockyard prompts you on demand, verifies authentication before saving, and surfaces clear diagnostics for wrong passphrases, bad key permissions, unsupported `.ppk` formats, or rejected public keys.
  - **Username & password authentication:** Optionally authenticate with saved or session-only passwords via Dockyard's built-in `SSH_ASKPASS` helper.
- **Dedicated Hosts view & quick switchers:** Manage all targets and custom `npipe://`, `unix://`, `tcp://`, `http://`, and `https://` endpoints from the **Hosts** page, titlebar Engine Switcher, or Command Palette (`Ctrl+K` / `Cmd+K`).
- **`daemon.json` editor:** Edit Windows, WSL2, or Linux Docker daemon configurations with live JSON validation, automatic `.bak` backups, and one-click daemon restarts.
- **Docker Engine Updater:** Automatically check for recent Docker Engine releases across WSL2, Linux, SSH, Windows, and custom endpoints; run one-click streamed upgrades (including Buildx, Compose v2, and `containerd.io`), benefit from APT guards against broken third-party repositories, opt in to `docker.io` → official `docker-ce` migration, or hand off to the Host Terminal.

<p align="center">
  <img src="assets/screenshots/hosts_ssh.png" alt="Dockyard Docker Hosts and Remote SSH Targets" width="840" />
</p>

### 3. Containers, Compose Stacks & Live Activity
- **Container lifecycle & inspection:** Create, start, stop, restart, pause, unpause, rename, commit, remove, and prune containers — with live stats, running process lists (`top`), mount tables, health checks, and raw JSON inspection.
- **Container filesystem browser:** Browse, view, edit, upload, download, rename, and delete files inside containers directly in the app.
- **Docker Compose stacks:** Author `compose.yaml` and `.env` inline or link existing project directories on disk with streamed output for `up`, `down`, `start`, `stop`, `restart`, and `pull`, optional **auto-launch** on connect, and immediate modal close when launching stacks.
- **One-click task cancellation:** Cancel running Compose operations, image pulls, and long-running tasks directly from the footer activity bar.
- **Live Activity view:** Dedicated sidebar tab streaming real-time Docker Engine events across containers, images, volumes, and networks.
- **Sortable data tables:** Click column headers across management tables to sort quickly without losing context.

### 4. IDE-Style Bottom Terminal Drawer & Integrated Shells
- **Dockable multi-tab drawer:** Open a collapsible, resizable, and maximizable bottom `xterm.js` terminal drawer from any page.
- **Local, WSL2, SSH & container shells:** Launch PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, WSL2 distros, Linux shells (`/bin/bash`, `zsh`, `fish`, `sh`), saved remote SSH host sessions, and container exec shells side by side.

<p align="center">
  <img src="assets/screenshots/containers_terminal.png" alt="Dockyard Containers View with Bottom Terminal Drawer" width="840" />
</p>

### 5. Logs, Images, Volumes & Networks
- **Fast log streaming & error grouping:** Tail a single container or multiplex multiple containers side by side with ANSI color rendering, regex search, context lines, automatic grouping of recurring errors, and fast log downloads.
- **Images:** Pull images with per-layer progress, inspect layer history, manage tags, and prune all unused images via Docker API filters.
- **Volumes:** Browse, view, edit, upload, download, rename, and delete files inside Docker volumes; export/import `.tar.gz` archives; clone volumes in one click; and prune all unused volumes via Docker API filters.
- **Networks:** Create, inspect, prune, and attach or detach containers dynamically.

<p align="center">
  <img src="assets/screenshots/logs_viewer.png" alt="Dockyard Logs Viewer" width="840" />
</p>

### 6. Themes, Footer Progress & Desktop Experience
- **Aesthetic & Arcade Retro themes:** Switch between the calm, modern **Aesthetic** style and the neon synthwave **Arcade Retro** style, paired with **Dark**, **Light**, or **System** color modes and **6 shared color presets** (*Pastel Blue*, *Ocean Cyan*, *Synth Violet*, *Arcade Rose*, *Emerald Mint*, and *Sunset Amber*).
- **Live Command Activity footer:** Track active operations with pulsing green status indicators, a stable full-window progress bar, and inline cancel controls.
- **Automatic app updates:** Periodic background update checks (every 30 minutes) with an in-app updater modal and release progress tracking.
- **System tray & portable mode:** Monitor engine status and running container counts, switch targets, toggle the MCP server, jump to any view from the tray, configure login autostart / minimize-to-tray, or run completely portably with `portable.flag`.

<p align="center">
  <img src="assets/screenshots/retro_theme.png" alt="Dockyard Arcade Retro Theme (Arcade Rose)" width="840" />
</p>

---

## Installation

> **Prerequisite:** Dockyard is a Docker client and requires a running Docker Engine — for example, `docker-ce` inside WSL2 on Windows, native Docker Engine on Linux, Docker Desktop, or a reachable remote Docker host.

### Windows Installer (`.msi`) — Recommended
1. Download `Dockyard_<version>_x64_en-US.msi` from [**GitHub Releases**](https://github.com/RubendAvidaPereira/dockyard/releases/latest).
2. Run the installer. Settings and Compose stack definitions are stored in `%APPDATA%\dockyard` and preserved across updates.

### Windows Portable (`.zip`)
1. Download `Dockyard-Portable-<version>-x64.zip` from [**GitHub Releases**](https://github.com/RubendAvidaPereira/dockyard/releases/latest) and extract it anywhere.
2. Launch `Dockyard.exe`.
3. *(Optional)* Create an empty file named `portable.flag` next to `Dockyard.exe` to store all configuration and stack data in a local `.\data\` folder instead of `%APPDATA%\dockyard`.

### Linux (`.deb` for Ubuntu & Debian `amd64`)
1. Download `dockyard_<version>_amd64.deb` from [**GitHub Releases**](https://github.com/RubendAvidaPereira/dockyard/releases/latest).
2. Install with `apt` so system dependencies are resolved automatically:
   ```bash
   sudo apt update
   sudo apt install ./dockyard_<version>_amd64.deb
   ```
3. Ensure your user has permission to access `/var/run/docker.sock` (or use Rootless Docker):
   ```bash
   sudo usermod -aG docker $USER
   # Log out and back in for group membership to update
   ```
   - **GNOME system tray:** Vanilla Debian GNOME requires `gnome-shell-extension-appindicator` to render tray icons (Dockyard still runs normally without it).
   - **Wayland + NVIDIA:** If the window renders blank on certain NVIDIA/Wayland drivers, launch with `WEBKIT_DISABLE_DMABUF_RENDERER=1 dockyard`.

### Code Signing & Verification
Official Windows release artifacts (`.msi` installer and Portable `.exe` binaries) are Authenticode-signed via [SignPath.io](https://signpath.io/) from automated GitHub Actions builds (see [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)). Every release also includes `SHA256SUMS` files so you can verify downloads locally.

---

## MCP Server

Dockyard ships with a built-in [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server exposing **80 Docker tools**, allowing AI coding assistants to inspect containers, read logs, browse volume files, and manage Compose stacks.

- **MCP Safe Mode (on by default):** Destructive operations (`container_remove`, `container_exec`, `volume_remove`, `stack_down`, `stack_delete`, `daemon.json` edits, prunes, file writes/deletes, etc.) pause and display an interactive **Approve / Deny** prompt in Dockyard with severity, target environment, impact summary, and auto-redacted arguments. Each tool also declares MCP `readOnlyHint` / `destructiveHint` annotations.
- **Automatic Secret Redaction (on by default):** `.env` files, sensitive environment variables, tokens (`ghp_`, `sk-`, `AKIA...`, JWTs), private keys, and URL credentials are automatically masked in MCP responses as well as in Dockyard's Inspect, Stack `.env`, File Explorer, and Log views (with click-to-reveal in the UI).

### Option 1: Streamable HTTP Server
Enable the server in **Settings → MCP Server** (or from the system tray menu). By default, it listens locally on `127.0.0.1:47832` with optional Bearer token authentication:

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

### Option 2: Standalone Stdio Binary
For clients that spawn stdio servers directly (such as Claude Desktop, Cursor, or Windsurf), point the client to `dockyard-mcp-stdio` installed alongside the main executable:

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
<summary><strong>View all 80 MCP tools</strong></summary>

| Category | Count | Tools |
| --- | :---: | --- |
| **Engine & Daemon** | 12 | `engine_status`, `engine_info`, `engine_disk_usage`, `engine_stats_snapshot`, `engine_update_check`, `engine_list_wsl_distros`, `engine_list_ssh_targets`, `engine_switch_connection`, `engine_events_recent`, `engine_daemon_config_get`, `engine_daemon_config_save`, `engine_daemon_restart` |
| **Containers & Filesystem** | 24 | `containers_list`, `container_inspect`, `container_create_and_start`, `container_start`, `container_stop`, `container_restart`, `container_pause`, `container_unpause`, `container_remove`, `container_rename`, `containers_prune`, `container_exec`, `container_logs`, `container_stats`, `container_commit`, `container_files_list`, `container_file_read`, `container_file_write`, `container_file_delete`, `container_copy_from_host`, `container_copy_to_host`, `container_changes`, `container_top`, `container_mounts` |
| **Logs & Error Analysis** | 4 | `logs_query`, `logs_search`, `logs_errors`, `logs_summary` |
| **Images** | 7 | `images_list`, `image_inspect`, `image_history`, `image_tag`, `image_pull`, `image_remove`, `images_prune` |
| **Networks** | 7 | `networks_list`, `network_inspect`, `network_create`, `network_connect`, `network_disconnect`, `network_remove`, `networks_prune` |
| **Volumes & Filesystem** | 14 | `volumes_list`, `volume_inspect`, `volume_create`, `volume_remove`, `volumes_prune`, `volume_containers`, `volume_files_list`, `volume_file_read`, `volume_file_write`, `volume_file_delete`, `volume_exec`, `volume_export`, `volume_import`, `volume_clone` |
| **Docker Compose Stacks** | 12 | `stacks_list`, `stack_get_files`, `stack_create`, `stack_update`, `stack_up`, `stack_down`, `stack_start`, `stack_stop`, `stack_restart`, `stack_pull`, `stack_get_output`, `stack_delete` |

</details>

---

## CLI & Environment Options

| Option | Example | Description |
| --- | --- | --- |
| `--minimized` | `Dockyard.exe --minimized` | Starts Dockyard directly in the system tray without opening the main window. |
| `--autostart` | `Dockyard.exe --autostart` | Used by OS login autostart; respects the *Start Minimized* preference. |
| `DOCKYARD_USER_DATA` | `DOCKYARD_USER_DATA=/custom/path` | Overrides the configuration directory (`%APPDATA%\dockyard` on Windows, `~/.config/dockyard` on Linux). |
| `portable.flag` | Empty file next to `Dockyard.exe` | Stores `settings.json`, `ssh_secrets.json`, and `stacks.json` in `.\data\` beside the executable. |

---

## Building from Source

Requires **Node.js 20+** (22 LTS recommended), **Rust (`stable`)**, and platform build dependencies (Visual Studio C++ Build Tools + WebView2 on Windows, or WebKitGTK/AppIndicator dev packages on Ubuntu/Debian).

```bash
# Install dependencies
npm install

# Run in development mode with hot reload
npm run dev

# Build production packages
npm run package:win     # Windows .msi installer + Portable .zip
npm run package:linux   # Linux .deb package
```

For full setup prerequisites, architecture details, and test commands, see **[CONTRIBUTING.md](CONTRIBUTING.md)**.

---

## Contributing

Contributions, bug reports, and feature requests are welcome!

- Read **[CONTRIBUTING.md](CONTRIBUTING.md)** to set up your development environment, run tests, and submit pull requests.
- Please review our **[Code of Conduct](CODE_OF_CONDUCT.md)** before participating.
- Found a security issue? Please report it privately following **[SECURITY.md](SECURITY.md)** rather than opening a public issue.

## Privacy

Dockyard runs locally on your machine and collects **no telemetry, analytics, or usage data**.

## License

Licensed under the **[MIT License](LICENSE)**.
