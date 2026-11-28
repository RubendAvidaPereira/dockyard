import React, { useMemo } from 'react'
import AnsiToHtml from 'ansi-to-html'
import { Bookmark, Braces, ChevronDown, ChevronRight, Copy } from 'lucide-react'
import type { LogEntry, LogLevel } from '@/domain/types'
import { getContainerColor } from './logColors'
import type { TimestampMode } from './LogsToolbar'

export interface HighlightRule {
  query: string
  regex: boolean
  caseSensitive: boolean
}

interface LogRowProps {
  entry: LogEntry
  ansiConverter: AnsiToHtml
  timestampMode: TimestampMode
  wrapLines: boolean
  isPinned: boolean
  onTogglePin: (entry: LogEntry) => void
  isActiveMatch: boolean
  highlightRule: HighlightRule | null
  isJsonExpanded: boolean
  onToggleJson: (id: string) => void
  onFilterByJsonField: (value: string) => void
  onContainerClick: (containerId: string) => void
  onCopyLine: (entry: LogEntry) => void
  beforeContext?: LogEntry[]
  afterContext?: LogEntry[]
  isContextExpanded?: boolean
  onToggleContext?: (id: string) => void
  style?: React.CSSProperties
}

function formatTs(entry: LogEntry, mode: TimestampMode): string | null {
  if (mode === 'off') return null
  if (!entry.timestamp) return '--:--:--.---'
  if (mode === 'iso') return entry.timestamp
  const d = new Date(entry.timestampMs ?? entry.timestamp)
  if (Number.isNaN(d.getTime())) return entry.timestamp
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const ms = String(d.getMilliseconds()).padStart(3, '0')
  return `${hh}:${mm}:${ss}.${ms}`
}

const LEVEL_BADGE: Record<LogLevel, { label: string; cls: string } | null> = {
  error: { label: 'ERR', cls: 'bg-danger-soft text-danger border-danger/30' },
  warn: { label: 'WRN', cls: 'bg-warning-soft text-warning border-warning/30' },
  info: { label: 'INF', cls: 'bg-accent-soft text-accent border-accent/30' },
  debug: { label: 'DBG', cls: 'bg-elevated text-secondary border-border' },
  unknown: null
}

function renderHighlightedText(text: string, rule: HighlightRule): React.ReactNode {
  const q = rule.query.trim()
  if (!q) return text

  try {
    const flags = rule.caseSensitive ? 'g' : 'gi'
    const pattern = rule.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(pattern, flags)
    const parts: React.ReactNode[] = []
    let lastIdx = 0
    let match: RegExpExecArray | null
    let key = 0

    while ((match = re.exec(text)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1
        continue
      }
      if (match.index > lastIdx) {
        parts.push(text.slice(lastIdx, match.index))
      }
      parts.push(
        <mark
          key={key++}
          className="bg-warning/35 text-primary rounded px-0.5 border border-warning/50"
        >
          {match[0]}
        </mark>
      )
      lastIdx = match.index + match[0].length
      if (parts.length > 200) break
    }

    if (lastIdx < text.length) {
      parts.push(text.slice(lastIdx))
    }
    return parts.length > 0 ? parts : text
  } catch {
    return text
  }
}

export const LogRow: React.FC<LogRowProps> = React.memo(
  ({
    entry,
    ansiConverter,
    timestampMode,
    wrapLines,
    isPinned,
    onTogglePin,
    isActiveMatch,
    highlightRule,
    isJsonExpanded,
    onToggleJson,
    onFilterByJsonField,
    onContainerClick,
    onCopyLine,
    beforeContext,
    afterContext,
    isContextExpanded,
    onToggleContext,
    style
  }) => {
    const color = getContainerColor(entry.containerId)
    const ts = formatTs(entry, timestampMode)
    const levelBadge = LEVEL_BADGE[entry.level]
    const hasContext = Boolean((beforeContext && beforeContext.length > 0) || (afterContext && afterContext.length > 0))

    const parsedJson = useMemo(() => {
      if (!isJsonExpanded || !entry.isJson) return null
      try {
        return JSON.parse(entry.plainText.trim()) as Record<string, unknown>
      } catch {
        return null
      }
    }, [isJsonExpanded, entry.isJson, entry.plainText])

    const htmlMessage = useMemo(() => {
      if (highlightRule && highlightRule.query.trim()) return null
      return ansiConverter.toHtml(entry.message)
    }, [ansiConverter, entry.message, highlightRule])

    const renderContextSubrow = (ctx: LogEntry, keyPrefix: string): React.ReactNode => {
      const ctxTs = formatTs(ctx, timestampMode)
      return (
        <div
          key={`${keyPrefix}-${ctx.id}`}
          className="flex items-start gap-2 px-6 py-0.5 text-[11px] font-mono text-secondary/75 bg-base/60 border-l-2 border-border ml-4"
        >
          {ctxTs && <span className="shrink-0 opacity-70">{ctxTs}</span>}
          <span className="truncate">{ctx.plainText}</span>
        </div>
      )
    }

    return (
      <div style={style} className="font-mono text-xs leading-5">
        {isContextExpanded && beforeContext?.map((b) => renderContextSubrow(b, 'before'))}

        <div
          className={`group flex items-start gap-2 px-3 py-0.5 rounded transition-colors ${
            isActiveMatch
              ? 'bg-warning/20 ring-1 ring-warning/60'
              : isPinned
              ? 'bg-accent-soft/40'
              : 'hover:bg-elevated/45'
          }`}
        >
          {/* Pin toggle */}
          <button
            onClick={() => onTogglePin(entry)}
            title={isPinned ? 'Unpin line' : 'Pin line'}
            className={`mt-0.5 shrink-0 transition-opacity ${
              isPinned
                ? 'opacity-100 text-accent'
                : 'opacity-0 group-hover:opacity-100 text-secondary hover:text-primary'
            }`}
          >
            <Bookmark className="w-3 h-3" fill={isPinned ? 'currentColor' : 'none'} />
          </button>

          {/* Timestamp */}
          {ts && (
            <span className="text-[11px] text-secondary/80 shrink-0 select-none tabular-nums">
              {ts}
            </span>
          )}

          {/* Container Badge */}
          <button
            onClick={() => onContainerClick(entry.containerId)}
            title={`Solo ${entry.containerName}`}
            className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border text-[10px] shrink-0 max-w-[140px] truncate hover:brightness-110 ${color.badgeClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${color.dotClass}`} />
            <span className="truncate">{entry.containerName}</span>
          </button>

          {/* Level Badge */}
          {levelBadge && (
            <span
              className={`px-1 py-0 rounded border text-[10px] font-semibold shrink-0 ${levelBadge.cls}`}
            >
              {levelBadge.label}
            </span>
          )}

          {/* Message */}
          {highlightRule && highlightRule.query.trim() ? (
            <span
              className={`flex-1 min-w-0 ${
                wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre truncate'
              } ${entry.stream === 'stderr' && entry.level === 'unknown' ? 'text-danger/90' : 'text-primary'}`}
            >
              {renderHighlightedText(entry.plainText, highlightRule)}
            </span>
          ) : (
            <span
              className={`flex-1 min-w-0 ${
                wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre truncate'
              } ${entry.stream === 'stderr' && entry.level === 'unknown' ? 'text-danger/90' : 'text-primary'}`}
              dangerouslySetInnerHTML={{ __html: htmlMessage ?? '' }}
            />
          )}

          {/* Row inline actions */}
          <div className="flex items-center gap-1 shrink-0">
            {hasContext && onToggleContext && (
              <button
                onClick={() => onToggleContext(entry.id)}
                className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-elevated text-[10px] text-secondary hover:text-primary"
                title="Toggle surrounding context lines"
              >
                {isContextExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                ±ctx
              </button>
            )}
            {entry.isJson && (
              <button
                onClick={() => onToggleJson(entry.id)}
                className={`p-0.5 rounded transition-colors ${
                  isJsonExpanded
                    ? 'bg-accent-soft text-accent'
                    : 'opacity-70 group-hover:opacity-100 text-secondary hover:text-primary'
                }`}
                title="Inspect JSON payload"
              >
                <Braces className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={() => onCopyLine(entry)}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-secondary hover:text-primary"
              title="Copy line"
            >
              <Copy className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Expanded JSON inspector */}
        {isJsonExpanded && parsedJson && (
          <div className="mx-8 my-1 p-2.5 rounded-lg bg-surface border border-border text-[11px] font-mono space-y-1">
            {Object.entries(parsedJson).map(([k, v]) => {
              const strVal =
                v === null || typeof v !== 'object' ? String(v) : JSON.stringify(v)
              return (
                <div key={k} className="flex items-start gap-2">
                  <span className="text-accent shrink-0">{k}:</span>
                  <button
                    onClick={() => onFilterByJsonField(strVal)}
                    title="Click to filter logs by this value"
                    className="text-left text-primary hover:underline break-all"
                  >
                    {strVal}
                  </button>
                </div>
              )
            })}
          </div>
        )}

        {isContextExpanded && afterContext?.map((a) => renderContextSubrow(a, 'after'))}
      </div>
    )
  }
)
LogRow.displayName = 'LogRow'
