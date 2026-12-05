import React, { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import {
  Copy,
  ExternalLink,
  RotateCw,
  Terminal as TerminalIcon,
  Trash2
} from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'
import { Button, EmptyState } from '@/components/ui'
import { FALLBACK_NON_ROOT_USER, validateContainerTerminalUser } from '@/domain/execUser'
import { getXTermTheme } from '@/utils/xtermTheme'

export interface XTermSessionProps {
  mode: 'container' | 'volume'
  targetId: string
  isAvailable: boolean
  unavailableTitle?: string
  unavailableDescription?: string
  initialWorkdir?: string
  onOpenExternalTerminal?: (opts: { workdir?: string; shell?: string; user?: string }) => Promise<void>
  onCopyCliCommand?: (opts: { workdir?: string; shell?: string; user?: string }) => Promise<void>
}

export const XTermSession: React.FC<XTermSessionProps> = ({
  mode,
  targetId,
  isAvailable,
  unavailableTitle = 'Terminal unavailable',
  unavailableDescription = 'Start the target to open an interactive shell.',
  initialWorkdir,
  onOpenExternalTerminal,
  onCopyCliCommand
}) => {
  const { resolvedTheme, themeStyle, themeColor } = useAppStore()
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const themeRef = useRef({ resolvedTheme, themeStyle, themeColor })
  const prevInitialWorkdirRef = useRef(initialWorkdir)
  const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null)
  const fitRafRef = useRef<number | null>(null)

  const [reconnectKey, setReconnectKey] = useState(0)
  const [shell, setShell] = useState('auto')
  const [workdir, setWorkdir] = useState(initialWorkdir || '')
  const [user, setUser] = useState('')
  const userError = mode === 'container' ? validateContainerTerminalUser(user) : null

  useEffect(() => {
    themeRef.current = { resolvedTheme, themeStyle, themeColor }
    if (termRef.current) {
      termRef.current.options.theme = getXTermTheme(resolvedTheme, themeStyle, themeColor)
    }
  }, [resolvedTheme, themeStyle, themeColor])

  useEffect(() => {
    if (prevInitialWorkdirRef.current !== initialWorkdir) {
      prevInitialWorkdirRef.current = initialWorkdir
      setWorkdir(initialWorkdir || '')
      setReconnectKey((k) => k + 1)
    }
  }, [initialWorkdir])

  useEffect(() => {
    const container = hostRef.current
    if (!isAvailable || !container) return

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      fontSize: 13,
      theme: getXTermTheme(
        themeRef.current.resolvedTheme,
        themeRef.current.themeStyle,
        themeRef.current.themeColor
      )
    })

    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(container)
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      fitAddon.fit()
    }
    term.focus()
    termRef.current = term
    lastSentSizeRef.current = null

    let cancelled = false

    const unsubData = window.harbor.onExecData(({ sessionId, data }) => {
      if (sessionId === sessionIdRef.current) {
        term.write(data)
      }
    })

    const unsubExit = window.harbor.onExecExit(({ sessionId, error }) => {
      if (sessionId === sessionIdRef.current) {
        term.writeln(`\r\n\x1b[90m[Session closed${error ? `: ${error}` : ''}]\x1b[0m`)
        sessionIdRef.current = null
      }
    })

    const dataDispose = term.onData((data) => {
      if (sessionIdRef.current) {
        window.harbor.sendExecInput(sessionIdRef.current, data)
      }
    })

    const syncSize = (): void => {
      if (container.clientWidth <= 0 || container.clientHeight <= 0) return
      const proposed = fitAddon.proposeDimensions()
      if (!proposed || proposed.cols < 2 || proposed.rows < 2) return
      if (proposed.cols !== term.cols || proposed.rows !== term.rows) {
        term.resize(proposed.cols, proposed.rows)
      }
      const prev = lastSentSizeRef.current
      if (
        sessionIdRef.current &&
        (!prev || prev.cols !== term.cols || prev.rows !== term.rows)
      ) {
        lastSentSizeRef.current = { cols: term.cols, rows: term.rows }
        window.harbor.resizeExec(sessionIdRef.current, term.cols, term.rows)
      }
    }

    const resizeObserver = new ResizeObserver(() => {
      if (fitRafRef.current !== null) {
        cancelAnimationFrame(fitRafRef.current)
      }
      fitRafRef.current = requestAnimationFrame(() => {
        fitRafRef.current = null
        syncSize()
      })
    })
    resizeObserver.observe(container)

    if (mode === 'container' && userError) {
      term.writeln(
        `\x1b[31m${userError} Leave blank to auto-select a non-root user (container user or ${FALLBACK_NON_ROOT_USER}).\x1b[0m`
      )
      return () => {
        cancelled = true
        resizeObserver.disconnect()
        dataDispose.dispose()
        unsubData()
        unsubExit()
        term.dispose()
        termRef.current = null
      }
    }

    const initialCols = term.cols
    const initialRows = term.rows

    const startPromise =
      mode === 'container'
        ? window.harbor.startExec({
            containerId: targetId,
            cols: initialCols,
            rows: initialRows,
            shell,
            workdir: workdir.trim() || undefined,
            user: user.trim() || undefined
          })
        : window.harbor.startVolumeExec({
            volumeName: targetId,
            cols: initialCols,
            rows: initialRows,
            subpath: workdir.trim() || '/'
          })

    startPromise
      .then((sessionId) => {
        if (cancelled) {
          void window.harbor.stopExec(sessionId)
        } else {
          sessionIdRef.current = sessionId
          lastSentSizeRef.current = { cols: initialCols, rows: initialRows }
          syncSize()
        }
      })
      .catch((err) => {
        term.writeln(
          `\x1b[31mFailed to start shell: ${err instanceof Error ? err.message : String(err)}\x1b[0m`
        )
      })

    return () => {
      cancelled = true
      if (fitRafRef.current !== null) {
        cancelAnimationFrame(fitRafRef.current)
        fitRafRef.current = null
      }
      lastSentSizeRef.current = null
      if (sessionIdRef.current) {
        void window.harbor.stopExec(sessionIdRef.current)
        sessionIdRef.current = null
      }
      resizeObserver.disconnect()
      dataDispose.dispose()
      unsubData()
      unsubExit()
      term.dispose()
      termRef.current = null
    }
  }, [mode, targetId, isAvailable, reconnectKey, shell, workdir, user, userError])

  const sendQuickCommand = (cmd: string): void => {
    if (sessionIdRef.current) {
      window.harbor.sendExecInput(sessionIdRef.current, `${cmd}\n`)
      termRef.current?.focus()
    }
  }

  if (!isAvailable) {
    return (
      <div className="p-8">
        <EmptyState
          icon={<TerminalIcon className="w-6 h-6" />}
          title={unavailableTitle}
          description={unavailableDescription}
        />
      </div>
    )
  }

  const quickSnippets =
    mode === 'container'
      ? ['ls -la', 'pwd', 'env | sort', 'ps aux', 'df -h']
      : ['ls -la', 'du -sh * 2>/dev/null || du -sh .', 'find . -maxdepth 2']

  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-2 bg-sidebar/50 border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'container' && (
            <>
              <select
                value={shell}
                onChange={(e) => setShell(e.target.value)}
                className="px-2 py-1 rounded bg-base border border-border text-primary font-mono"
                title="Shell"
              >
                <option value="auto">auto (bash/sh)</option>
                <option value="/bin/bash">/bin/bash</option>
                <option value="/bin/sh">/bin/sh</option>
                <option value="/bin/ash">/bin/ash</option>
                <option value="/bin/zsh">/bin/zsh</option>
              </select>
              <input
                value={user}
                onChange={(e) => setUser(e.target.value)}
                placeholder="non-root user (auto)"
                title={`Non-root user (blank = container user or ${FALLBACK_NON_ROOT_USER}; root/0 is disallowed)`}
                className={`px-2 py-1 rounded bg-base border font-mono w-36 ${
                  userError ? 'border-danger text-danger' : 'border-border text-primary'
                }`}
              />
              {userError && <span className="text-danger text-[11px]">Root disallowed</span>}
            </>
          )}
          <input
            value={workdir}
            onChange={(e) => setWorkdir(e.target.value)}
            placeholder={mode === 'volume' ? 'subpath (e.g. /)' : 'workdir (e.g. /app)'}
            className="px-2 py-1 rounded bg-base border border-border text-primary font-mono w-40"
          />

          <div className="hidden lg:flex items-center gap-1 ml-1">
            {quickSnippets.map((snippet) => (
              <button
                key={snippet}
                type="button"
                onClick={() => sendQuickCommand(snippet)}
                className="px-2 py-0.5 rounded bg-elevated hover:bg-border/60 text-secondary hover:text-primary font-mono text-[11px]"
              >
                {snippet.split(' ')[0]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {onCopyCliCommand && (
            <Button
              size="sm"
              variant="ghost"
              disabled={Boolean(userError)}
              onClick={() =>
                void onCopyCliCommand({
                  workdir: workdir.trim() || undefined,
                  shell,
                  user: user.trim() || undefined
                })
              }
              title={userError ?? 'Copy Docker CLI command'}
            >
              <Copy className="w-3.5 h-3.5" />
              Copy CLI
            </Button>
          )}
          {onOpenExternalTerminal && (
            <Button
              size="sm"
              variant="secondary"
              disabled={Boolean(userError)}
              onClick={() =>
                void onOpenExternalTerminal({
                  workdir: workdir.trim() || undefined,
                  shell,
                  user: user.trim() || undefined
                })
              }
              title={userError ?? 'Open in External Terminal'}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              External Terminal
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => termRef.current?.clear()}
            title="Clear terminal"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setReconnectKey((k) => k + 1)}
            title="Reconnect"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Reconnect
          </Button>
        </div>
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 p-2 bg-base overflow-hidden" />
    </div>
  )
}
