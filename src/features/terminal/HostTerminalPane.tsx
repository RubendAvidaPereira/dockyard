import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { HostShellProfile, ThemeColor, ThemeStyle } from '@/domain/types'
import { getXTermTheme } from '@/utils/xtermTheme'

export interface HostTerminalPaneHandle {
  clear: () => void
  sendCommand: (cmd: string) => void
  focus: () => void
}

export interface HostTerminalPaneProps {
  profile: HostShellProfile
  cwd?: string
  isActive: boolean
  isVisible: boolean
  resolvedTheme: 'dark' | 'light'
  themeStyle: ThemeStyle
  themeColor: ThemeColor
  reconnectKey: number
  onStatusChange: (
    status: 'connecting' | 'running' | 'exited',
    exitCode?: number,
    error?: string
  ) => void
}

export const HostTerminalPane = forwardRef<HostTerminalPaneHandle, HostTerminalPaneProps>(
  (
    {
      profile,
      cwd,
      isActive,
      isVisible,
      resolvedTheme,
      themeStyle,
      themeColor,
      reconnectKey,
      onStatusChange
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement>(null)
    const termRef = useRef<XTerm | null>(null)
    const fitAddonRef = useRef<FitAddon | null>(null)
    const sessionIdRef = useRef<string | null>(null)
    const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null)
    const fitRafRef = useRef<number | null>(null)
    const syncSizeRef = useRef<((forceNotify?: boolean) => void) | null>(null)
    const onStatusChangeRef = useRef(onStatusChange)
    const themeRef = useRef({ resolvedTheme, themeStyle, themeColor })
    const activeVisibleRef = useRef(isActive && isVisible)

    onStatusChangeRef.current = onStatusChange
    themeRef.current = { resolvedTheme, themeStyle, themeColor }
    activeVisibleRef.current = isActive && isVisible

    useImperativeHandle(ref, () => ({
      clear: () => {
        termRef.current?.clear()
      },
      sendCommand: (cmd: string) => {
        if (sessionIdRef.current) {
          window.harbor.sendHostTerminalInput(sessionIdRef.current, `${cmd}\r`)
          termRef.current?.focus()
        }
      },
      focus: () => {
        termRef.current?.focus()
      }
    }))

    useEffect(() => {
      if (termRef.current) {
        termRef.current.options.theme = getXTermTheme(resolvedTheme, themeStyle, themeColor)
      }
    }, [resolvedTheme, themeStyle, themeColor])

    useEffect(() => {
      if (termRef.current) {
        termRef.current.options.cursorBlink = isActive && isVisible
      }
      if (!isActive || !isVisible) return
      const id = requestAnimationFrame(() => {
        syncSizeRef.current?.(false)
        termRef.current?.focus()
      })
      return () => cancelAnimationFrame(id)
    }, [isActive, isVisible])

    useEffect(() => {
      const container = hostRef.current
      if (!container) return

      const term = new XTerm({
        cursorBlink: activeVisibleRef.current,
        fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
        fontSize: 13,
        scrollback: 5000,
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
      if (activeVisibleRef.current) {
        term.focus()
      }

      termRef.current = term
      fitAddonRef.current = fitAddon
      lastSentSizeRef.current = null

      const syncSize = (forceNotify = false): void => {
        if (!activeVisibleRef.current) return
        if (container.clientWidth <= 0 || container.clientHeight <= 0) return
        const proposed = fitAddon.proposeDimensions()
        if (!proposed || proposed.cols < 2 || proposed.rows < 2) return
        if (proposed.cols !== term.cols || proposed.rows !== term.rows) {
          term.resize(proposed.cols, proposed.rows)
        }
        const prev = lastSentSizeRef.current
        if (
          sessionIdRef.current &&
          (forceNotify || !prev || prev.cols !== term.cols || prev.rows !== term.rows)
        ) {
          lastSentSizeRef.current = { cols: term.cols, rows: term.rows }
          window.harbor.resizeHostTerminal(sessionIdRef.current, term.cols, term.rows)
        }
      }
      syncSizeRef.current = syncSize

      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== 'keydown') return true
        const key = ev.key.toLowerCase()
        if (
          (ev.ctrlKey || ev.metaKey) &&
          !ev.shiftKey &&
          !ev.altKey &&
          (ev.code === 'Backquote' || ev.key === '`')
        ) {
          return false
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && key === 'c') {
          const sel = term.getSelection()
          if (sel) {
            void navigator.clipboard.writeText(sel).catch(() => {})
            term.clearSelection()
          }
          return false
        }
        if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && key === 'c' && term.hasSelection()) {
          const sel = term.getSelection()
          if (sel) {
            void navigator.clipboard.writeText(sel).catch(() => {})
            term.clearSelection()
          }
          return false
        }
        if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && key === 'v') {
          void navigator.clipboard
            .readText()
            .then((text) => {
              if (text && sessionIdRef.current) {
                window.harbor.sendHostTerminalInput(sessionIdRef.current, text)
              }
            })
            .catch(() => {})
          return false
        }
        return true
      })

      let cancelled = false
      const earlyData: Array<{ sessionId: string; data: string }> = []
      const earlyExits: Array<{ sessionId: string; exitCode?: number; error?: string }> = []
      onStatusChangeRef.current('connecting')

      const handleExit = (exitCode?: number, error?: string): void => {
        const details = error
          ? `: ${error}`
          : exitCode !== undefined
            ? ` (code ${exitCode})`
            : ''
        term.writeln(`\r\n\x1b[90m[Shell exited${details}]\x1b[0m`)
        sessionIdRef.current = null
        onStatusChangeRef.current('exited', exitCode, error)
      }

      const unsubData = window.harbor.onHostTerminalData((payload) => {
        if (sessionIdRef.current === null) {
          if (earlyData.length < 250) earlyData.push(payload)
          return
        }
        if (payload.sessionId === sessionIdRef.current) {
          term.write(payload.data)
        }
      })

      const unsubExit = window.harbor.onHostTerminalExit((payload) => {
        if (sessionIdRef.current === null) {
          earlyExits.push(payload)
          return
        }
        if (payload.sessionId === sessionIdRef.current) {
          handleExit(payload.exitCode, payload.error)
        }
      })

      const dataDispose = term.onData((data) => {
        if (sessionIdRef.current) {
          window.harbor.sendHostTerminalInput(sessionIdRef.current, data)
        }
      })

      const resizeObserver = new ResizeObserver(() => {
        if (!activeVisibleRef.current) return
        if (fitRafRef.current !== null) {
          cancelAnimationFrame(fitRafRef.current)
        }
        fitRafRef.current = requestAnimationFrame(() => {
          fitRafRef.current = null
          syncSize(false)
        })
      })
      resizeObserver.observe(container)

      const initialCols = term.cols
      const initialRows = term.rows

      void window.harbor
        .startHostTerminal({
          profileId: profile.id,
          cols: initialCols,
          rows: initialRows,
          cwd: cwd?.trim() || undefined
        })
        .then((res) => {
          if (cancelled) {
            void window.harbor.stopHostTerminal(res.sessionId)
            return
          }
          sessionIdRef.current = res.sessionId
          lastSentSizeRef.current = { cols: initialCols, rows: initialRows }
          onStatusChangeRef.current('running')

          for (const item of earlyData) {
            if (item.sessionId === res.sessionId) {
              term.write(item.data)
            }
          }
          earlyData.length = 0

          const matchedExit = earlyExits.find((e) => e.sessionId === res.sessionId)
          earlyExits.length = 0
          if (matchedExit) {
            handleExit(matchedExit.exitCode, matchedExit.error)
          } else if (activeVisibleRef.current) {
            syncSize(false)
            term.focus()
          }
        })
        .catch((err) => {
          if (cancelled) return
          const msg = err instanceof Error ? err.message : String(err)
          term.writeln(`\x1b[31mFailed to launch ${profile.label}: ${msg}\x1b[0m`)
          onStatusChangeRef.current('exited', undefined, msg)
        })

      return () => {
        cancelled = true
        if (fitRafRef.current !== null) {
          cancelAnimationFrame(fitRafRef.current)
          fitRafRef.current = null
        }
        syncSizeRef.current = null
        lastSentSizeRef.current = null
        if (sessionIdRef.current) {
          void window.harbor.stopHostTerminal(sessionIdRef.current)
          sessionIdRef.current = null
        }
        resizeObserver.disconnect()
        dataDispose.dispose()
        unsubData()
        unsubExit()
        term.dispose()
        termRef.current = null
        fitAddonRef.current = null
      }
    }, [profile.id, profile.label, cwd, reconnectKey])

    const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>): void => {
      e.preventDefault()
      const term = termRef.current
      if (!term) return
      if (term.hasSelection()) {
        const sel = term.getSelection()
        if (sel) {
          void navigator.clipboard.writeText(sel).catch(() => {})
          term.clearSelection()
        }
        return
      }
      void navigator.clipboard
        .readText()
        .then((text) => {
          if (text && sessionIdRef.current) {
            window.harbor.sendHostTerminalInput(sessionIdRef.current, text)
          }
        })
        .catch(() => {})
    }

    return (
      <div
        ref={hostRef}
        onContextMenu={handleContextMenu}
        className="w-full h-full p-2 bg-base overflow-hidden"
      />
    )
  }
)

HostTerminalPane.displayName = 'HostTerminalPane'
