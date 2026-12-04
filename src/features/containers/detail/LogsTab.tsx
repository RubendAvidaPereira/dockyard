import React, { useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import AnsiToHtml from 'ansi-to-html'
import { ArrowDownToLine, Copy, Download, Search, Shield, ShieldOff, Trash2 } from 'lucide-react'
import { redactText } from '@/domain/redaction'
import type { LogChunk } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useSettings } from '@/hooks/useDockerQueries'
import { Button } from '@/components/ui'

interface LogLine {
  id: number
  stream: 'stdout' | 'stderr' | 'tty'
  text: string
}

interface LogsTabProps {
  containerId: string
}

export const LogsTab: React.FC<LogsTabProps> = ({ containerId }) => {
  const { resolvedTheme, addToast } = useAppStore()
  const { data: settings } = useSettings()
  const bufferLimit = settings?.logBufferLimit ?? 2000

  const [lines, setLines] = useState<LogLine[]>([])
  const [search, setSearch] = useState('')
  const [streamFilter, setStreamFilter] = useState<'all' | 'stdout' | 'stderr'>('all')
  const [showTimestamps, setShowTimestamps] = useState(true)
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
    let activeStreamId: string | null = null
    let cancelled = false
    let unsubData: (() => void) | null = null
    const pendingByStream = new Map<string, LogChunk[]>()

    setLines([])

    const appendChunks = (chunks: LogChunk[]): void => {
      const additions: LogLine[] = []
      for (const chunk of chunks) {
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
      setLines((prev) => {
        const combined = [...prev, ...additions]
        return combined.length > bufferLimit
          ? combined.slice(combined.length - bufferLimit)
          : combined
      })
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
        appendChunks([chunk])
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
        appendChunks(buffered)
      }
    }

    void start()

    return () => {
      cancelled = true
      if (unsubData) {
        unsubData()
      }
      pendingByStream.clear()
      if (activeStreamId) {
        void window.harbor.stopLogs(activeStreamId)
      }
    }
  }, [containerId, showTimestamps, bufferLimit])

  useEffect(() => {
    if (follow && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [lines, follow])

  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lines
      .filter((l) => {
        if (streamFilter !== 'all' && l.stream !== streamFilter) return false
        if (q && !l.text.toLowerCase().includes(q)) return false
        return true
      })
      .map((l) => (maskSecrets ? { ...l, text: redactText(l.text).text } : l))
  }, [lines, search, streamFilter, maskSecrets])

  const handleCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(filteredLines.map((l) => l.text).join('\n'))
    addToast({ title: 'Logs copied to clipboard', variant: 'success' })
  }

  const handleDownload = (): void => {
    const blob = new Blob([filteredLines.map((l) => l.text).join('\n')], {
      type: 'text/plain;charset=utf-8'
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${containerId.slice(0, 12)}.log`
    a.click()
    URL.revokeObjectURL(url)
  }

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
          <Button size="sm" variant="ghost" onClick={handleDownload} title="Download .log">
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
        className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed bg-base select-text"
      >
        {filteredLines.length === 0 ? (
          <div className="text-secondary text-center py-10">
            Waiting for log output...
          </div>
        ) : (
          filteredLines.map((line) => (
            <div
              key={line.id}
              className={`whitespace-pre-wrap break-all px-2 py-0.5 rounded hover:bg-elevated/40 ${
                line.stream === 'stderr' ? 'text-danger' : 'text-primary'
              }`}
              dangerouslySetInnerHTML={{ __html: ansiConverter.toHtml(line.text) }}
            />
          ))
        )}
      </div>
    </div>
  )
}
