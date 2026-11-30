import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { HostShellProfile } from '@/domain/types'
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
  reconnectKey: number
  onStatusChange: (
    status: 'connecting' | 'running' | 'exited',
    exitCode?: number,
    error?: string
  ) => void
}

export const HostTerminalPane = forwardRef<HostTerminalPaneHandle, HostTerminalPaneProps>(
  ({ profile, cwd, isActive, isVisible, resolvedTheme, reconnectKey, onStatusChange }, ref) => {
    const hostRef = useRef<HTMLDivElement>(null)
    const termRef = useRef<XTerm | null>(null)
    const fitAddonRef = useRef<FitAddon | null>(null)
    const sessionIdRef = useRef<string | null>(null)
    const onStatusChangeRef = useRef(onStatusChange)
    const themeRef = useRef(resolvedTheme)
    const activeVisibleRef = useRef(isActive && isVisible)

    onStatusChangeRef.current = onStatusChange
    themeRef.current = resolvedTheme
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
        termRef.current.options.theme = getXTermTheme(resolvedTheme)
      }
    }, [resolvedTheme])

    useEffect(() => {
      if (!isActive || !isVisible) return
      const id = requestAnimationFrame(() => {
        fitAddonRef.current?.fit()
        if (termRef.current && sessionIdRef.current) {
          window.harbor.resizeHostTerminal(
            sessionIdRef.current,
            termRef.current.cols,
            termRef.current.rows
          )
        }
        termRef.current?.focus()
      })
      return () => cancelAnimationFrame(id)
    }, [isActive, isVisible])

    useEffect(() => {
      const container = hostRef.current
      if (!container) return

      const term = new XTerm({
        cursorBlink: true,
        fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
        fontSize: 13,
        scrollback: 5000,
        theme: getXTermTheme(themeRef.current)
      })

      const fitAddon = new FitAddon()
      term.loadAddon(fitAddon)
      term.open(container)
      fitAddon.fit()
      if (activeVisibleRef.current) {
        term.focus()
      }

      termRef.current = term
      fitAddonRef.current = fitAddon

      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== 'keydown') return true
        const key = ev.key.toLowerCase()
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
        fitAddon.fit()
        if (sessionIdRef.current) {
          window.harbor.resizeHostTerminal(sessionIdRef.current, term.cols, term.rows)
        }
      })
      resizeObserver.observe(container)

      void window.harbor
        .startHostTerminal({
          profileId: profile.id,
          cols: term.cols,
          rows: term.rows,
          cwd: cwd?.trim() || undefined
        })
        .then((res) => {
          if (cancelled) {
            void window.harbor.stopHostTerminal(res.sessionId)
            return
          }
          sessionIdRef.current = res.sessionId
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
            fitAddon.fit()
            window.harbor.resizeHostTerminal(res.sessionId, term.cols, term.rows)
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
        className="w-full h-full p-2 bg-base"
      />
    )
  }
)

HostTerminalPane.displayName = 'HostTerminalPane'
