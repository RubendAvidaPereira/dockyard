import React, { useEffect, useRef, useState } from 'react'
import AnsiToHtml from 'ansi-to-html'
import { ArrowDown } from 'lucide-react'
import type { LogEntry, LogSearchMatch } from '@/domain/types'
import { LogRow, type HighlightRule } from './LogRow'
import type { TimestampMode } from './LogsToolbar'

const ROW_HEIGHT = 24
const OVERSCAN = 25

interface LogViewportProps {
  entries: LogEntry[]
  matchesByEntryId?: Map<string, LogSearchMatch>
  ansiConverter: AnsiToHtml
  timestampMode: TimestampMode
  wrapLines: boolean
  pinnedIds: Set<string>
  onTogglePin: (entry: LogEntry) => void
  activeMatchEntryId?: string
  scrollToIndexRequest: { index: number; nonce: number } | null
  highlightRule: HighlightRule | null
  follow: boolean
  onFollowChange: (follow: boolean) => void
  unseenCount: number
  onJumpToLatest: () => void
  onFilterByJsonField: (value: string) => void
  onContainerClick: (containerId: string) => void
  onCopyLine: (entry: LogEntry) => void
  emptyMessage: string
}

export const LogViewport: React.FC<LogViewportProps> = ({
  entries,
  matchesByEntryId,
  ansiConverter,
  timestampMode,
  wrapLines,
  pinnedIds,
  onTogglePin,
  activeMatchEntryId,
  scrollToIndexRequest,
  highlightRule,
  follow,
  onFollowChange,
  unseenCount,
  onJumpToLatest,
  onFilterByJsonField,
  onContainerClick,
  onCopyLine,
  emptyMessage
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)
  const [expandedJsonIds, setExpandedJsonIds] = useState<Set<string>>(() => new Set())
  const [expandedContextIds, setExpandedContextIds] = useState<Set<string>>(() => new Set())

  const canVirtualize =
    !wrapLines && expandedJsonIds.size === 0 && expandedContextIds.size === 0

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const updateSize = (): void => {
      setViewportHeight(el.clientHeight || 600)
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const lastEntryId = entries[entries.length - 1]?.id
  useEffect(() => {
    if (!follow || !containerRef.current) return
    const el = containerRef.current
    el.scrollTop = el.scrollHeight
  }, [entries.length, lastEntryId, follow])

  useEffect(() => {
    if (!scrollToIndexRequest || !containerRef.current) return
    const el = containerRef.current
    if (canVirtualize) {
      const targetTop = Math.max(
        0,
        scrollToIndexRequest.index * ROW_HEIGHT - viewportHeight / 2 + ROW_HEIGHT / 2
      )
      el.scrollTop = targetTop
    } else {
      const child = el.querySelector(
        `[data-log-index="${scrollToIndexRequest.index}"]`
      ) as HTMLElement | null
      child?.scrollIntoView({ block: 'center' })
    }
  }, [scrollToIndexRequest, canVirtualize, viewportHeight])

  const toggleJson = (id: string): void => {
    setExpandedJsonIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleContext = (id: string): void => {
    setExpandedContextIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    setScrollTop(el.scrollTop)
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    if (follow && !nearBottom) {
      onFollowChange(false)
    } else if (!follow && nearBottom && unseenCount === 0) {
      onFollowChange(true)
    }
  }

  if (entries.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center bg-base text-secondary text-xs p-8">
        {emptyMessage}
      </div>
    )
  }

  const totalHeight = entries.length * ROW_HEIGHT
  const startIdx = canVirtualize
    ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
    : 0
  const endIdx = canVirtualize
    ? Math.min(entries.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN)
    : entries.length

  const visibleSlice = entries.slice(startIdx, endIdx)

  return (
    <div className="relative flex-1 min-h-0 bg-base">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="h-full overflow-y-auto overflow-x-hidden py-2 select-text"
      >
        {canVirtualize ? (
          <div style={{ height: totalHeight, position: 'relative' }}>
            {visibleSlice.map((entry, offset) => {
              const idx = startIdx + offset
              const match = matchesByEntryId?.get(entry.id)
              return (
                <LogRow
                  key={entry.id}
                  entry={entry}
                  ansiConverter={ansiConverter}
                  timestampMode={timestampMode}
                  wrapLines={false}
                  isPinned={pinnedIds.has(entry.id)}
                  onTogglePin={onTogglePin}
                  isActiveMatch={entry.id === activeMatchEntryId}
                  highlightRule={highlightRule}
                  isJsonExpanded={false}
                  onToggleJson={toggleJson}
                  onFilterByJsonField={onFilterByJsonField}
                  onContainerClick={onContainerClick}
                  onCopyLine={onCopyLine}
                  beforeContext={match?.before}
                  afterContext={match?.after}
                  isContextExpanded={false}
                  onToggleContext={matchesByEntryId ? toggleContext : undefined}
                  style={{
                    position: 'absolute',
                    top: idx * ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT
                  }}
                />
              )
            })}
          </div>
        ) : (
          <div>
            {visibleSlice.map((entry, idx) => {
              const match = matchesByEntryId?.get(entry.id)
              return (
                <div key={entry.id} data-log-index={idx}>
                  <LogRow
                    entry={entry}
                    ansiConverter={ansiConverter}
                    timestampMode={timestampMode}
                    wrapLines={wrapLines}
                    isPinned={pinnedIds.has(entry.id)}
                    onTogglePin={onTogglePin}
                    isActiveMatch={entry.id === activeMatchEntryId}
                    highlightRule={highlightRule}
                    isJsonExpanded={expandedJsonIds.has(entry.id)}
                    onToggleJson={toggleJson}
                    onFilterByJsonField={onFilterByJsonField}
                    onContainerClick={onContainerClick}
                    onCopyLine={onCopyLine}
                    beforeContext={match?.before}
                    afterContext={match?.after}
                    isContextExpanded={expandedContextIds.has(entry.id)}
                    onToggleContext={matchesByEntryId ? toggleContext : undefined}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Floating new-lines pill when paused or scrolled up */}
      {unseenCount > 0 && (
        <button
          onClick={onJumpToLatest}
          className="absolute bottom-4 right-6 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-accent text-on-accent text-xs font-medium shadow-lg hover:brightness-110 transition-all"
        >
          <ArrowDown className="w-3.5 h-3.5" />
          +{unseenCount} new {unseenCount === 1 ? 'line' : 'lines'}
        </button>
      )}
    </div>
  )
}
