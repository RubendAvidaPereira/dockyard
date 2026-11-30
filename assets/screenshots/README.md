# Screenshots & Demo Media Checklist

Add visual assets here and link them in the root `README.md` (right below the top badges) so first-time visitors can see Dockyard within 5 seconds.

## Recommended Shots

1. **`hero-containers-dark.png`** (1280×800 or 1440×900)
   - Containers or Dashboard view in Dark mode with a few realistic services running (e.g. `postgres`, `redis`, `api`, `worker`) showing live CPU/memory metrics and the WSL2 target indicator.
2. **`stacks-logs-terminal.png`**
   - Compose Stacks or Container Detail view showing multiplexed logs with error grouping / ANSI colors alongside an integrated `xterm.js` shell.
3. **`mcp-in-action.gif`** (15–20 seconds, 1280px wide)
   - Short screen recording showing an AI assistant (Cursor / Claude Desktop / Windsurf) calling Dockyard's MCP server to inspect a failing container and read grouped errors.
4. **`light-mode.png`** (optional)
   - Quick glimpse of Light mode + System Tray / Command Palette (`Ctrl+K`) to highlight desktop polish.

## Embedding in `README.md`

Once the files are added here, place this block right under the header `<div align="center">` in `README.md`:

```markdown
<p align="center">
  <img src="assets/screenshots/hero-containers-dark.png" alt="Dockyard Containers View" width="840" />
</p>
```
