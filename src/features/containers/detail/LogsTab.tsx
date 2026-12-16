import React, { useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import AnsiToHtml from 'ansi-to-html'
import {
  ArrowDownToLine,
  Copy,
  Download,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  WrapText
} from 'lucide-react'
import { redactText } from '@/domain/redaction'
import type { LogChunk } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useSettings } from '@/hooks/useDockerQueries'
import { formatBytes } from '@/utils/format'
import { Button } from '@/components/ui'

interface LogLine {
  id: number
  stream: 'stdout' | 'stderr' | 'tty'
  text: string
}

interface LogsTabProps {
  containerId: string
}

const ROW_HEIGHT = 22
const OVERSCAN = 30
const redactedLineCache = new WeakMap<LogLine, string>()

function getRedactedLineText(line: LogLine): string {
  const cached = redactedLineCache.get(line)
  if (cached !== undefined) return cached
  const redacted = redactText(line.text).text
  redactedLineCache.set(line, redacted)
  return redacted
}

interface LogLineRowProps {
  stream: LogLine['stream']
  text: string
  wrapLines: boolean
  ansiConverter: AnsiToHtml
  style?: React.CSSProperties
}

const LogLineRow: React.FC<LogLineRowProps> = React.memo(
  ({ stream, text, wrapLines, ansiConverter, style }) => {
    const html = useMemo(() => ansiConverter.toHtml(text), [ansiConverter, text])
    return (
      <div
        style={style}
        className={`px-2 py-0.5 rounded hover:bg-elevated/40 ${
          wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre truncate'
        } ${stream === 'stderr' ? 'text-danger' : 'text-primary'}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    )
  }
)
LogLineRow.displayName = 'LogLineRow'

export const LogsTab: React.FC<LogsTabProps> = ({ containerId }) => {
  const { resolvedTheme, addToast } = useAppStore()
  const { data: settings } = useSettings()
  const bufferLimit = settings?.logBufferLimit ?? 2000
  const bufferLimitRef = useRef(bufferLimit)
  bufferLimitRef.current = bufferLimit

  const [lines, setLines] = useState<LogLine[]>([])
  const [search, setSearch] = useState('')
  const [streamFilter, setStreamFilter] = useState<'all' | 'stdout' | 'stderr'>('all')
  const [showTimestamps, setShowTimestamps] = useState(true)
  const [wrapLines, setWrapLines] = useState(false)
  const [follow, setFollow] = useState(true)
  const [maskSecrets, setMaskSecrets] = useState(() => settings?.redactSecretsInUi ?? true)
  const userToggledMaskRef = useRef(false)

  useEffect(() => {
    if (!userToggledMaskRef.current && settings?.redactSecretsInUi !== undefined) {
      setMaskSecrets(settings.redactSecretsInUi)
    }
  }, [settings?.redactSecretsInUi])

  const containerRef = useRef<HTMLDivElement>(null)
  const nextIdRef = useRef(1)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(500)

  const ansiConverter = useMemo(
    () =>
      new AnsiToHtml({
        fg: resolvedTheme === 'dark' ? '#DCE6F2' : '#223044',
        bg: 'transparent',
        escapeXML: true,
        newline: false
      }),
    [resolvedTheme]
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const updateSize = (): void => {
      setViewportHeight(el.clientHeight || 500)
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    let activeStreamId: string | null = null
    let cancelled = false
    let unsubData: (() => void) | null = null
    let rafId: number | null = null
    const pendingByStream = new Map<string, LogChunk[]>()
    let queuedChunks: LogChunk[] = []

    setLines([])

    const flushQueued = (): void => {
      rafId = null
      if (cancelled || queuedChunks.length === 0) return
      const batch = queuedChunks
      queuedChunks = []
      const additions: LogLine[] = []
      for (const chunk of batch) {
        const parts = chunk.text.split(/\r?\n/)
        for (const p of parts) {
          if (p.length === 0) continue
          additions.push({
            id: nextIdRef.current++,
            stream: chunk.stream,
            text: p
          })
        }
      }
      if (additions.length === 0) return
      const limit = bufferLimitRef.current
      setLines((prev) => {
        const combined = [...prev, ...additions]
        return combined.length > limit ? combined.slice(combined.length - limit) : combined
      })
    }

    const scheduleFlush = (chunks: LogChunk[]): void => {
      queuedChunks.push(...chunks)
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushQueued)
      }
    }

    const start = async (): Promise<void> => {
      const unlisten = await listen<LogChunk>('logs:data', (event) => {
        if (cancelled) return
        const chunk = event.payload
        if (!activeStreamId) {
          const list = pendingByStream.get(chunk.streamId) ?? []
          list.push(chunk)
          pendingByStream.set(chunk.streamId, list)
          return
        }
        if (chunk.streamId !== activeStreamId) return
        scheduleFlush([chunk])
      })

      if (cancelled) {
        unlisten()
        return
      }
      unsubData = unlisten

      const streamId = await window.harbor.startLogs(containerId, 500, showTimestamps)
      if (cancelled) {
        void window.harbor.stopLogs(streamId)
        return
      }
      activeStreamId = streamId
      const buffered = pendingByStream.get(streamId)
      pendingByStream.clear()
      if (buffered && buffered.length > 0) {
        scheduleFlush(buffered)
      }
    }

    void start()

    return () => {
      cancelled = true
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      if (unsubData) {
        unsubData()
      }
      pendingByStream.clear()
      queuedChunks = []
      if (activeStreamId) {
        void window.harbor.stopLogs(activeStreamId)
      }
    }
  }, [containerId, showTimestamps])

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase()
    const result: Array<{ id: number; stream: LogLine['stream']; text: string }> = []
    for (const l of lines) {
      if (streamFilter !== 'all' && l.stream !== streamFilter) continue
      const text = maskSecrets ? getRedactedLineText(l) : l.text
      if (q && !text.toLowerCase().includes(q)) continue
      result.push({ id: l.id, stream: l.stream, text })
    }
    return result
  }, [lines, search, streamFilter, maskSecrets])

  const lastFilteredId = filteredLines[filteredLines.length - 1]?.id
  useEffect(() => {
    if (follow && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [filteredLines.length, lastFilteredId, follow, wrapLines])

  const handleScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    setScrollTop(el.scrollTop)
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    if (follow && !nearBottom) {
      setFollow(false)
    } else if (!follow && nearBottom) {
      setFollow(true)
    }
  }

  const handleCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(filteredLines.map((l) => l.text).join('\n'))
    addToast({ title: 'Logs copied to clipboard', variant: 'success' })
  }

  const handleDownload = async (): Promise<void> => {
    if (filteredLines.length === 0) {
      addToast({ title: 'No logs to download', variant: 'warning' })
      return
    }
    try {
      const savePath = await window.harbor.pickSavePath(`${containerId.slice(0, 12)}.log`)
      if (!savePath) return
      const content = filteredLines.map((l) => l.text).join('\n')
      const bytes = await window.harbor.saveTextFile(savePath, content)
      addToast({
        title: 'Logs downloaded',
        description: `${formatBytes(bytes)} saved to ${savePath}`,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Failed to download logs',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const totalHeight = filteredLines.length * ROW_HEIGHT
  const startIdx = wrapLines ? 0 : Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const endIdx = wrapLines
    ? filteredLines.length
    : Math.min(filteredLines.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN)
  const visibleSlice = filteredLines.slice(startIdx, endIdx)

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="px-6 py-2.5 bg-surface/70 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search logs..."
              className="pl-8 pr-3 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 w-48"
            />
          </div>

          <div className="flex rounded-lg bg-base border border-border p-0.5 text-xs">
            {(['all', 'stdout', 'stderr'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setStreamFilter(s)}
                className={`px-2 py-0.5 rounded-md ${
                  streamFilter === s
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-xs text-secondary cursor-pointer select-none ml-1">
            <input
              type="checkbox"
              checked={showTimestamps}
              onChange={(e) => setShowTimestamps(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            Timestamps
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={wrapLines ? 'primary' : 'ghost'}
            onClick={() => setWrapLines((w) => !w)}
            title="Toggle line wrap"
          >
            <WrapText className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant={follow ? 'primary' : 'secondary'}
            onClick={() => setFollow((f) => !f)}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            Follow
          </Button>
          <Button
            size="sm"
            variant={maskSecrets ? 'primary' : 'ghost'}
            onClick={() => {
              userToggledMaskRef.current = true
              setMaskSecrets((v) => !v)
            }}
            title={maskSecrets ? 'Secret masking enabled (click to show raw secrets)' : 'Secret masking disabled'}
          >
            {maskSecrets ? <Shield className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleCopy} title="Copy logs">
            <Copy className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void handleDownload()} title="Download .log">
            <Download className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLines([])} title="Clear">
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Log Output */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden p-4 font-mono text-xs leading-relaxed bg-base select-text"
      >
        {filteredLines.length === 0 ? (
          <div className="text-secondary text-center py-10">
            Waiting for log output...
          </div>
        ) : wrapLines ? (
          filteredLines.map((line) => (
            <LogLineRow
              key={line.id}
              stream={line.stream}
              text={line.text}
              wrapLines={true}
              ansiConverter={ansiConverter}
            />
          ))
        ) : (
          <div style={{ height: totalHeight, position: 'relative' }}>
            {visibleSlice.map((line, offset) => {
              const idx = startIdx + offset
              return (
                <LogLineRow
                  key={line.id}
                  stream={line.stream}
                  text={line.text}
                  wrapLines={false}
                  ansiConverter={ansiConverter}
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
        )}
      </div>
    </div>
  )
}
