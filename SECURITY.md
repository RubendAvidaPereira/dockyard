# Security Policy

Dockyard interacts directly with local and remote Docker Engines, WSL2 Linux distributions, host filesystems, and AI coding agents via the Model Context Protocol (MCP). Taking security seriously is critical to protecting users and their development machines.

## Supported Versions

Security fixes are shipped in the latest release line published from `main`. Please ensure you are running the latest version before reporting an issue.

| Version | Supported |
| --- | :---: |
| `1.0.x` (latest release) | Yes |
| `< 1.0.0` / pre-release builds | No |

---

## Reporting a Vulnerability

**Please DO NOT report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

Instead, please report suspected vulnerabilities privately using **GitHub Private Vulnerability Reporting**:

1. Navigate to the [**Security Advisories**](https://github.com/RubendAvidaPereira/dockyard/security/advisories/new) page for `RubendAvidaPereira/dockyard` (or go to the repository's **Security** tab and click **Report a vulnerability**).
2. Fill out the private advisory draft with as much detail as possible.

### What to Include in Your Report

To help us triage and reproduce the issue quickly, please include:

- **Affected version(s)** of Dockyard and install format (`.msi`, Portable `.zip`, `.deb`, or commit SHA).
- **Operating system & environment** (e.g., Windows 10/11 build, WSL2 distribution, or Ubuntu/Debian version).
- **Affected component** (e.g., Tauri IPC commands, WebView2 frontend, WSL2 socket relay, `dockyard-mcp` HTTP server, `dockyard-mcp-stdio` sidecar, `daemon.json` editor, Compose runner, or installer/updater).
- **Step-by-step reproduction instructions** or a minimal proof-of-concept (PoC).
- **Impact assessment** — What an attacker can achieve and under what preconditions (e.g., local network, untrusted web page, malicious container log/label payload, or unauthenticated MCP request).

---

## Response & Coordinated Disclosure Process

When you submit a private vulnerability report, you can expect:

1. **Acknowledgment:** Initial confirmation of receipt within **72 hours**.
2. **Triage & Assessment:** Validation of the report, severity assessment, and follow-up questions within **7 days**.
3. **Remediation:** Development and verification of a patch inside a private security fork associated with the GitHub Security Advisory.
4. **Release & Advisory Publication:** Once a patched release is built, signed, and published, we will publish the security advisory and credit the reporter (unless you prefer to remain anonymous).

We kindly ask that you give maintainers a reasonable window to remediate and release a fix before publicly disclosing details of the vulnerability.

---

## Security Model & Scope Notes

When evaluating potential security issues in Dockyard, please keep the following architectural boundaries in mind:

- **Docker Engine Privilege Boundary:** By design, any user or local process with access to a Docker Engine socket (`//./pipe/docker_engine` on Windows or `/var/run/docker.sock` on Linux/WSL2) effectively holds host-equivalent privileges through container mounts and capabilities. Dockyard relies on OS-level permissions on those sockets and pipes rather than attempting to sandbox a trusted local user from their own Docker daemon.
- **MCP Server (`dockyard-mcp` & `dockyard-mcp-stdio`):**
  - The embedded Streamable HTTP MCP server is **disabled or locally bound (`127.0.0.1:47832`)** by default and supports constant-time Bearer token authentication. Issues involving auth bypass, cross-origin/DNS-rebinding exposure on localhost, or unintended network binding are **in scope**.
  - Enabling MCP intentionally grants the connected AI client access to Dockyard's 78 Docker management tools.
- **Untrusted Container Metadata & Logs:** Cross-site scripting (XSS), command injection, or path traversal triggered by untrusted image names, container labels, environment variables, log output, or archive exports/imports (`.tar.gz`) are **strictly in scope**.
- **Code Signing & Updates:** Official Windows binaries and installers are built exclusively in GitHub Actions and signed via SignPath Foundation, and in-app updates verify cryptographic Tauri updater signatures. See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) for full build provenance details.
