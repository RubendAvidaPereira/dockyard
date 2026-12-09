import React, { useEffect, useRef, useState } from 'react'
import {
  clampTerminalDrawerHeight,
  TERMINAL_DRAWER_COLLAPSE_THRESHOLD,
  useAppStore
} from '@/app/store/appStore'
import { HostTerminalPage } from '@/features/terminal/HostTerminalPage'

export interface TerminalDrawerProps {
  containerRef: React.RefObject<HTMLDivElement | null>
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({ containerRef }) => {
  const {
    terminalDrawerOpen,
    terminalDrawerHeight,
    terminalDrawerMaximized,
    setTerminalDrawerOpen,
    setTerminalDrawerHeight,
    setTerminalDrawerMaximized,
    toggleTerminalDrawerMaximized
  } = useAppStore()

  const drawerRef = useRef<HTMLDivElement>(null)
  const containerHeightRef = useRef<number>(0)
  const [containerHeight, setContainerHeight] = useState<number>(0)
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const syncHeight = (): void => {
      const nextHeight = el.clientHeight
      containerHeightRef.current = nextHeight
      setContainerHeight(nextHeight)
    }

    syncHeight()
    const observer = new ResizeObserver(syncHeight)
    observer.observe(el)
    return () => observer.disconnect()
  }, [containerRef])

  useEffect(() => {
    return () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [])

  const effectiveHeight = clampTerminalDrawerHeight(terminalDrawerHeight, containerHeight)

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()

    const startY = e.clientY
    const measuredHeight = drawerRef.current?.getBoundingClientRect().height
    const startHeight =
      measuredHeight && measuredHeight > 0 ? measuredHeight : effectiveHeight

    if (terminalDrawerMaximized) {
      setTerminalDrawerMaximized(false)
    }

    setIsDragging(true)
    document.body.style.cursor = 'ns-resize'
    document.body.style.userSelect = 'none'

    const cleanup = (): void => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setIsDragging(false)
    }

    const onPointerMove = (ev: PointerEvent): void => {
      const rawHeight = startHeight + (startY - ev.clientY)
      if (rawHeight < TERMINAL_DRAWER_COLLAPSE_THRESHOLD) {
        setTerminalDrawerOpen(false)
        cleanup()
        return
      }
      const currentContainerHeight =
        containerRef.current?.clientHeight ?? containerHeightRef.current
      const clamped = clampTerminalDrawerHeight(rawHeight, currentContainerHeight)
      setTerminalDrawerHeight(clamped)
    }

    const onPointerUp = (): void => {
      cleanup()
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
  }

  const rootClassName = !terminalDrawerOpen
    ? 'hidden'
    : terminalDrawerMaximized
      ? 'flex-1 min-h-0 flex flex-col bg-base relative z-20'
      : 'shrink-0 flex flex-col bg-base border-t border-border relative z-20 shadow-[0_-6px_24px_-10px_rgba(0,0,0,0.4)]'

  return (
    <section
      ref={drawerRef}
      aria-label="Terminal panel"
      aria-hidden={!terminalDrawerOpen}
      className={rootClassName}
      style={terminalDrawerOpen && !terminalDrawerMaximized ? { height: effectiveHeight } : undefined}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal panel"
        title="Drag up or down to resize (double-click to maximize)"
        onPointerDown={handleResizePointerDown}
        onDoubleClick={() => toggleTerminalDrawerMaximized()}
        className="h-2 -mt-px shrink-0 cursor-ns-resize group flex items-center justify-center bg-sidebar border-b border-border/60 hover:bg-elevated/70 transition-colors"
      >
        <span
          className={`w-10 h-1 rounded-full transition-colors ${
            isDragging ? 'bg-accent' : 'bg-border group-hover:bg-accent'
          }`}
        />
      </div>

      <div className="flex-1 min-h-0 flex flex-col">
        <HostTerminalPage
          isVisible={terminalDrawerOpen}
          isDrawer
          isMaximized={terminalDrawerMaximized}
          onToggleMaximize={toggleTerminalDrawerMaximized}
          onClose={() => setTerminalDrawerOpen(false)}
        />
      </div>
    </section>
  )
}
