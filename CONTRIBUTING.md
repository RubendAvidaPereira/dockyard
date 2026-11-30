# Contributing to Dockyard

Thank you for your interest in contributing to **Dockyard**! Whether you are fixing a bug, proposing a feature, improving documentation, or refining the Rust/Tauri backend and React UI, contributions are very welcome.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

> **Security Vulnerabilities:** Please **do not** report security issues in public GitHub issues or pull requests. Follow the private disclosure instructions in [SECURITY.md](SECURITY.md) instead.

---

## Ways to Contribute

- **Report bugs:** Open an issue describing your OS version (Windows 10/11, WSL2 distribution, or Linux distro), Dockyard version, Docker Engine setup, reproduction steps, and expected vs. actual behavior.
- **Suggest enhancements:** Open an issue outlining the use case and how it fits Dockyard's goal of remaining calm, fast, and lightweight.
- **Submit pull requests:** Fix bugs, add tests, improve UI/UX, or expand Docker Engine and MCP server capabilities. For large architectural changes, please open an issue first so we can align on the design before you invest significant effort.

---

## Local Development Setup

### Prerequisites

#### Windows (Primary Target)
- **Node.js** 20+ (Node.js 22 LTS recommended) and `npm`
- **Rust** (`rustup` with the `stable-x86_64-pc-windows-msvc` toolchain)
- **Visual Studio 2022 Build Tools** with:
  - **Desktop development with C++** workload (`link.exe`)
  - **Windows 10/11 SDK** (`signtool.exe`)
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 10/11)
- **Docker Engine** running on Windows (`//./pipe/docker_engine`), inside a WSL2 Linux distribution (`/var/run/docker.sock`), or at a reachable remote endpoint

#### Linux (Ubuntu / Debian)
- **Node.js** 20+ (Node.js 22 LTS recommended) and `npm`
- **Rust** (`rustup` with the `stable-x86_64-unknown-linux-gnu` toolchain)
- **Tauri v2 system libraries:**
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    patchelf \
    libssl-dev \
    build-essential \
    pkg-config
  ```
- **Docker Engine** with access to `/var/run/docker.sock` (or Rootless Docker)

### Getting Started

1. **Fork and clone the repository:**
   ```bash
   git clone https://github.com/<your-username>/dockyard.git
   cd dockyard
   ```

2. **Install frontend & CLI dependencies:**
   ```bash
   npm install
   ```

3. **Start Dockyard in development mode (with Vite HMR):**
   ```bash
   npm run dev
   ```
   `npm run dev` automatically compiles and stages the debug `dockyard-mcp-stdio` sidecar binary (`npm run prepare:sidecar:debug`) before launching the Tauri desktop shell.

### Helpful Development Tips

- **Isolated configuration directory:** Set `DOCKYARD_USER_DATA` to test settings and Compose stack changes without touching your personal configuration (`%APPDATA%\dockyard` on Windows or `~/.config/dockyard` on Linux):
  ```powershell
  # PowerShell
  $env:DOCKYARD_USER_DATA = "$env:TEMP\dockyard-dev"
  npm run dev
  ```
  ```bash
  # Bash
  DOCKYARD_USER_DATA=/tmp/dockyard-dev npm run dev
  ```
- **Windows startup registry safety:** In debug/dev builds, toggling **Launch at Startup** is intentionally a no-op so development builds never overwrite your Windows Registry `Run` key.
- **Frontend-only iteration:** Run `npm run dev:web` to launch Vite standalone when working purely on isolated UI styles or components.

---

## Architecture & Coding Conventions

Dockyard uses a clean, layered architecture across a 4-crate Rust workspace (`src-tauri/`) and a React 19 + TypeScript frontend (`src/`):

1. **`dockyard-domain`** (`src-tauri/crates/dockyard-domain`) — Pure shared DTOs, enums, and JSON schemas (`serde` / `schemars` only; no I/O).
2. **`dockyard-core`** (`src-tauri/crates/dockyard-core`) — Docker Engine connections (Windows named pipe, WSL2 socket relay, custom endpoints), Bollard services, Compose management, log indexing, and volume helper pooling.
3. **Adapters & Hosts:**
   - **`dockyard-mcp`** (`src-tauri/crates/dockyard-mcp`) — 78-tool MCP server and Axum Streamable HTTP transport.
   - **`dockyard-mcp-stdio`** (`src-tauri/crates/dockyard-mcp-stdio`) — Standalone stdio MCP server sidecar binary.
   - **Tauri Host** (`src-tauri/src`) — IPC `#[tauri::command]` handlers, system tray, lifecycle, and OS integration.
4. **Frontend UI** (`src/`) — `domain/` types → `infrastructure/tauri/` IPC client → `hooks/` (TanStack Query + Zustand) → `components/` & `features/`.

### Formatting & Style
- Follow the repository's [`.editorconfig`](.editorconfig):
  - **UTF-8** encoding, trailing whitespace trimmed, final newline inserted.
  - **2 spaces** for TypeScript, TSX, JavaScript, JSON, YAML, CSS, HTML, Markdown, WiX (`.wxs`), and PowerShell (`.ps1`).
  - **4 spaces** for Rust (`.rs`), TOML, and Python.
  - **LF** line endings everywhere except `.ps1` and `.wxs` (**CRLF**).
- Keep Rust code formatted with `cargo fmt` and free of compiler warnings.
- Keep business logic in `dockyard-core` rather than duplicating behavior separately between Tauri commands and MCP tools.

---

## Running Tests & Verification

Before opening a pull request, run the full verification suite from the repository root:

```bash
# 1. TypeScript static type checking
npm run typecheck

# 2. Frontend & shared TypeScript unit tests (Vitest)
npm test

# 3. Verify production frontend bundle builds cleanly
npm run build:web

# 4. Full Rust workspace test suite (builds web assets, stages debug sidecar, and runs cargo test)
npm run test:rust
```

> **Tip for fast Rust iteration:** Once `dist/web/index.html` and the staged sidecar binary exist in `src-tauri/binaries/` (for example, after running `npm run test:rust` or `npm run dev` once), you can run Cargo tests directly for faster feedback:
> ```bash
> cargo test --manifest-path src-tauri/Cargo.toml --workspace
> ```

---

## Submitting a Pull Request

### 1. Branching Strategy
- **`develop`** is the active integration branch where feature and bugfix pull requests are merged and verified by CI.
- **`main`** tracks production releases (merging into `main` triggers automated SemVer tagging and release builds once CI passes).
- Base your branch on `develop` using a descriptive prefix:
  ```bash
  git checkout develop
  git pull origin develop
  git checkout -b feat/your-feature-name
  ```
  Common branch prefixes: `feat/`, `fix/`, `docs/`, `refactor/`, `test/`, `chore/`.

### 2. Commit Messages (Conventional Commits)
Automated releases compute the next semantic version from commit messages, so please use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: ...` — New user-facing feature or MCP capability (triggers a **minor** version bump)
- `fix: ...` — Bug fix (triggers a **patch** version bump)
- `docs: ...`, `refactor: ...`, `test: ...`, `chore: ...`, `perf: ...` — Non-breaking maintenance and improvements
- `feat!: ...` or `BREAKING CHANGE:` in the commit footer — Breaking change (triggers a **major** version bump)

### 3. Pull Request Checklist
- [ ] Code adheres to the layered architecture and [`.editorconfig`](.editorconfig) rules.
- [ ] `npm run typecheck`, `npm test`, `npm run build:web`, and `npm run test:rust` all pass locally.
- [ ] Unit tests in `tests/` or Rust crate tests are added or updated for behavioral changes.
- [ ] Documentation (`README.md`, comments, or tool descriptions) is updated if user-facing behavior, configuration, or MCP tools changed.
- [ ] No secrets, tokens, certificates, or machine-specific absolute paths are committed.

### 4. CI & Code Review
When you open a pull request targeting `develop`:
1. Clearly explain **what** changed, **why** it changed, and how you tested it (include screenshots or GIFs for UI changes).
2. GitHub Actions CI (`.github/workflows/ci.yml`) will automatically verify TypeScript types, Vitest tests, the Vite bundle, and the Rust workspace across both **Windows** and **Ubuntu 22.04**.
3. Address review feedback with follow-up commits on your branch so reviewers can easily see incremental updates.

---

## License

By contributing to Dockyard, you agree that your contributions will be licensed under the project's [MIT License](LICENSE).
