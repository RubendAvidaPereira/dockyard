import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import AnsiToHtml from 'ansi-to-html'
import { ScrollText } from 'lucide-react'
import { redactText } from '@/domain/redaction'
import type {
  LogEntry,
  LogLevel,
  LogSearchMatch,
  LogSummaryResponse,
  MultiLogBatchEvent
} from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useContainers, useEngineStatus, useSettings } from '@/hooks/useDockerQueries'
import { formatBytes } from '@/utils/format'
import { EmptyState } from '@/components/ui'
import { ContainerPickerPanel } from './ContainerPickerPanel'
import { LogsToolbar, type TimeRangePreset, type TimestampMode } from './LogsToolbar'
import { LogTimelineSparkline } from './LogTimelineSparkline'
import { LogViewport } from './LogViewport'
import { LogErrorsDrawer } from './LogErrorsDrawer'

const LOGS_SELECTION_STORAGE_PREFIX = 'dockyard:logs-selection:'
const maskedEntryCache = new WeakMap<LogEntry, LogEntry>()

interface PersistedLogSelection {
  ids: string[]
  names: string[]
  autoAttachRunning: boolean
}

function loadPersistedLogSelection(engineKey: string): PersistedLogSelection | null {
  try {
    const raw = window.localStorage.getItem(`${LOGS_SELECTION_STORAGE_PREFIX}${engineKey}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedLogSelection>
    if (!Array.isArray(parsed.ids) || !Array.isArray(parsed.names)) return null
    return {
      ids: parsed.ids.filter((v): v is string => typeof v === 'string'),
      names: parsed.names.filter((v): v is string => typeof v === 'string'),
      autoAttachRunning:
        typeof parsed.autoAttachRunning === 'boolean' ? parsed.autoAttachRunning : true
    }
  } catch {
    return null
  }
}

function savePersistedLogSelection(engineKey: string, data: PersistedLogSelection): void {
  try {
    window.localStorage.setItem(`${LOGS_SELECTION_STORAGE_PREFIX}${engineKey}`, JSON.stringify(data))
  } catch {
    // Ignore storage quota or serialization errors
  }
}

function mergeLogEntries(prev: LogEntry[], incoming: LogEntry[], cap: number): LogEntry[] {
  if (incoming.length === 0) return prev
  let needsSort = false
  if (prev.length > 0) {
    const lastPrevTs = prev[prev.length - 1].timestampMs ?? 0
    for (let i = 0; i < incoming.length; i++) {
      if ((incoming[i].timestampMs ?? 0) < lastPrevTs) {
        needsSort = true
        break
      }
    }
  }
  const combined = [...prev, ...incoming]
  if (needsSort) {
    combined.sort((a, b) => (a.timestampMs ?? 0) - (b.timestampMs ?? 0))
  }
  return combined.length > cap ? combined.slice(combined.length - cap) : combined
}

function presetToSince(preset: TimeRangePreset): { since?: string; tail?: number } {
  if (preset === 'tail-150') return { tail: 150 }
  if (preset === 'all') return { tail: 1000 }
  return { since: preset }
}

function compileUiMatcher(
  pattern: string,
  isRegex: boolean,
  caseSensitive: boolean
): { fn: ((text: string) => boolean) | null; error: string | null } {
  const trimmed = pattern.trim()
  if (!trimmed) return { fn: null, error: null }
  if (isRegex) {
    try {
      const re = new RegExp(trimmed, caseSensitive ? '' : 'i')
      return { fn: (text: string) => re.test(text), error: null }
    } catch (err) {
      return {
        fn: null,
        error: err instanceof Error ? err.message : 'Invalid regex'
      }
    }
  }
  if (caseSensitive) {
    return { fn: (text: string) => text.includes(trimmed), error: null }
  }
  const needle = trimmed.toLowerCase()
  return { fn: (text: string) => text.toLowerCase().includes(needle), error: null }
}

export const Logs: React.FC = () => {
  const { resolvedTheme, addToast, logsTarget, clearLogsTarget } = useAppStore()
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false
  const { data: containers = [] } = useContainers(connected)
  const { data: settings } = useSettings()

  const liveBufferCap = Math.max(settings?.logBufferLimit ?? 2000, 5000)

  // UI Layout & Mode
  const [pickerOpen, setPickerOpen] = useState(true)
  const [mode, setMode] = useState<'live' | 'search'>('live')
  const [sparklineOpen, setSparklineOpen] = useState(true)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const [wrapLines, setWrapLines] = useState(false)
  const [timestampMode, setTimestampMode] = useState<TimestampMode>('local')
  const [follow, setFollow] = useState(true)
  const [paused, setPaused] = useState(false)
  const [maskSecrets, setMaskSecrets] = useState(() => settings?.redactSecretsInUi ?? true)
  const userToggledMaskRef = useRef(false)

  useEffect(() => {
    if (!userToggledMaskRef.current && settings?.redactSecretsInUi !== undefined) {
      setMaskSecrets(settings.redactSecretsInUi)
    }
  }, [settings?.redactSecretsInUi])

  // Selection state (persisted per engine in localStorage)
  const engineKey = engineStatus?.endpoint || 'default'
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [initializedSelection, setInitializedSelection] = useState(false)
  const [autoAttachRunning, setAutoAttachRunning] = useState(true)
  const [soloId, setSoloId] = useState<string | null>(null)
  const preSoloSelectionRef = useRef<Set<string> | null>(null)
  const prevEngineKeyRef = useRef(engineKey)

  useEffect(() => {
    if (prevEngineKeyRef.current !== engineKey) {
      prevEngineKeyRef.current = engineKey
      setInitializedSelection(false)
    }
  }, [engineKey])

  const persistSelection = useCallback(
    (idsSet: Set<string>, nextAutoAttach: boolean) => {
      const ids = Array.from(idsSet)
      const names = containers.filter((c) => idsSet.has(c.id)).map((c) => c.name)
      savePersistedLogSelection(engineKey, {
        ids,
        names,
        autoAttachRunning: nextAutoAttach
      })
    },
    [containers, engineKey]
  )

  const pruneDeselectedEntries = useCallback((allowedIds: Set<string>) => {
    setLiveEntries((prev) => prev.filter((e) => allowedIds.has(e.containerId)))
    if (pausedQueueRef.current.length > 0) {
      pausedQueueRef.current = pausedQueueRef.current.filter((e) => allowedIds.has(e.containerId))
      setUnseenCount(pausedQueueRef.current.length)
    }
  }, [])

  // Filters
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const [search, setSearch] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [useRegex, setUseRegex] = useState(false)
  const [exclude, setExclude] = useState('')
  const [timeRange, setTimeRange] = useState<TimeRangePreset>('tail-150')
  const [contextLines, setContextLines] = useState(2)
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'all'>('all')
  const [streamFilter, setStreamFilter] = useState<'all' | 'stdout' | 'stderr'>('all')
  const [pinnedOnly, setPinnedOnly] = useState(false)

  // Ephemeral log buffers (cleared on unmount)
  const [liveEntries, setLiveEntries] = useState<LogEntry[]>([])
  const pausedQueueRef = useRef<LogEntry[]>([])
  const [unseenCount, setUnseenCount] = useState(0)
  const [searchMatches, setSearchMatches] = useState<LogSearchMatch[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [pinnedMap, setPinnedMap] = useState<Map<string, LogEntry>>(() => new Map())

  // Insights drawer state (fetched on demand)
  const [summary, setSummary] = useState<LogSummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(false)

  // Match jump state
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const [scrollToIndexRequest, setScrollToIndexRequest] = useState<{
    index: number
    nonce: number
  } | null>(null)

  // Live session ref & async request guards
  const activeSessionIdRef = useRef<string | null>(null)
  const startedSessionIdRef = useRef<string | null>(null)
  const searchReqIdRef = useRef(0)
  const summaryReqIdRef = useRef(0)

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

  // Ctrl+F focuses log search input
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Initialize container selection from deep-link target or running containers
  useEffect(() => {
    if (containers.length === 0) return

    if (logsTarget) {
      if (logsTarget.containerIds && logsTarget.containerIds.length > 0) {
        setSelectedIds(new Set(logsTarget.containerIds))
      } else if (logsTarget.stack) {
        const stackIds = containers
          .filter((c) => c.composeProject === logsTarget.stack)
          .map((c) => c.id)
        setSelectedIds(new Set(stackIds))
      } else {
        setSelectedIds(new Set(containers.filter((c) => c.state === 'running').map((c) => c.id)))
      }
      if (logsTarget.query) setSearch(logsTarget.query)
      if (logsTarget.mode) setMode(logsTarget.mode)
      setInitializedSelection(true)
      clearLogsTarget()
      return
    }

    if (!initializedSelection) {
      const saved = loadPersistedLogSelection(engineKey)
      if (saved) {
        setAutoAttachRunning(saved.autoAttachRunning)
        if (saved.ids.length === 0 && saved.names.length === 0) {
          setSelectedIds(new Set())
        } else {
          const idSet = new Set(saved.ids)
          const nameSet = new Set(saved.names)
          const matched = containers
            .filter((c) => idSet.has(c.id) || nameSet.has(c.name))
            .map((c) => c.id)
          if (matched.length > 0) {
            setSelectedIds(new Set(matched))
          } else {
            const runningIds = containers.filter((c) => c.state === 'running').map((c) => c.id)
            setSelectedIds(new Set(runningIds.length > 0 ? runningIds : containers.map((c) => c.id)))
          }
        }
      } else {
        const runningIds = containers.filter((c) => c.state === 'running').map((c) => c.id)
        setSelectedIds(new Set(runningIds.length > 0 ? runningIds : containers.map((c) => c.id)))
      }
      setInitializedSelection(true)
    }
  }, [containers, logsTarget, initializedSelection, clearLogsTarget, engineKey])

  // Manage ephemeral multi-container live stream
  const selectedIdsArray = useMemo(() => Array.from(selectedIds), [selectedIds])
  const selectedIdsRef = useRef(selectedIdsArray)
  selectedIdsRef.current = selectedIdsArray
  const autoAttachRef = useRef(autoAttachRunning)
  autoAttachRef.current = autoAttachRunning
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    if (!connected || !initializedSelection || mode !== 'live') {
      return
    }

    let cancelled = false
    let unsub: (() => void) | null = null
    const sessionId = crypto.randomUUID()
    activeSessionIdRef.current = sessionId
    setLiveEntries([])
    pausedQueueRef.current = []
    setUnseenCount(0)

    const start = async (): Promise<void> => {
      try {
        const unlisten = await listen<MultiLogBatchEvent>('logs:multi-batch', (event) => {
          const batch = event.payload
          if (cancelled || batch.sessionId !== activeSessionIdRef.current) return
          if (batch.entries.length === 0) return

          if (pausedRef.current) {
            pausedQueueRef.current = mergeLogEntries(
              pausedQueueRef.current,
              batch.entries,
              liveBufferCap
            )
            setUnseenCount(pausedQueueRef.current.length)
            return
          }

          setLiveEntries((prev) => mergeLogEntries(prev, batch.entries, liveBufferCap))
        })

        if (cancelled) {
          unlisten()
          return
        }
        unsub = unlisten

        const { since, tail } = presetToSince(timeRange)
        const initialIds = selectedIdsRef.current
        const initialAutoAttach = autoAttachRef.current
        await window.harbor.startMultiLogs({
          sessionId,
          containerIds: initialIds,
          autoAttachRunning: initialAutoAttach,
          tail: tail ?? 150,
          since
        })

        if (cancelled) {
          void window.harbor.stopMultiLogs(sessionId)
          return
        }
        startedSessionIdRef.current = sessionId
        if (
          selectedIdsRef.current !== initialIds ||
          autoAttachRef.current !== initialAutoAttach
        ) {
          void window.harbor.updateMultiLogs({
            sessionId,
            containerIds: selectedIdsRef.current,
            autoAttachRunning: autoAttachRef.current
          })
        }
      } catch (err) {
        if (!cancelled) {
          addToast({
            title: 'Failed to start log stream',
            description: err instanceof Error ? err.message : String(err),
            variant: 'danger'
          })
        }
      }
    }

    void start()

    return () => {
      cancelled = true
      if (activeSessionIdRef.current === sessionId) {
        activeSessionIdRef.current = null
      }
      if (startedSessionIdRef.current === sessionId) {
        startedSessionIdRef.current = null
      }
      if (unsub) {
        unsub()
      }
      void window.harbor.stopMultiLogs(sessionId)
      setLiveEntries([])
      pausedQueueRef.current = []
    }
    // Intentionally restart session only when mode, connection, init, or timeRange changes;
    // container selection updates use updateMultiLogs below without dropping the buffer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, initializedSelection, mode, timeRange, liveBufferCap])

  // Sync container selection or autoAttach updates to active live session
  useEffect(() => {
    const sid = startedSessionIdRef.current
    if (!sid || sid !== activeSessionIdRef.current || mode !== 'live') return
    void window.harbor.updateMultiLogs({
      sessionId: sid,
      containerIds: selectedIdsArray,
      autoAttachRunning
    })
  }, [selectedIdsArray, autoAttachRunning, mode])

  // On-demand deep search across Docker history
  const runSearch = useCallback(
    async (queryOverride?: string) => {
      const reqId = ++searchReqIdRef.current
      if (!connected || selectedIdsArray.length === 0) {
        setSearchMatches([])
        setIsSearching(false)
        return
      }
      setIsSearching(true)
      try {
        const { since, tail } = presetToSince(timeRange)
        const effectiveQuery = (queryOverride ?? search).trim() || undefined
        const res = await window.harbor.searchLogs({
          containerIds: selectedIdsArray,
          query: effectiveQuery,
          regex: useRegex,
          caseSensitive,
          exclude: exclude.trim() || undefined,
          excludeRegex: useRegex,
          since,
          tailPerContainer: tail ?? (timeRange === 'all' ? 1000 : 2000),
          contextLines,
          maxMatches: 2000
        })
        if (reqId !== searchReqIdRef.current) return
        setSearchMatches(res.matches)
        setActiveMatchIdx(0)
        if (res.errors.length > 0) {
          addToast({
            title: `Scanned with ${res.errors.length} container warning(s)`,
            description: res.errors[0].error,
            variant: 'warning'
          })
        }
      } catch (err) {
        if (reqId !== searchReqIdRef.current) return
        addToast({
          title: 'Log search failed',
          description: err instanceof Error ? err.message : String(err),
          variant: 'danger'
        })
      } finally {
        if (reqId === searchReqIdRef.current) {
          setIsSearching(false)
        }
      }
    },
    [
      connected,
      selectedIdsArray,
      timeRange,
      search,
      useRegex,
      caseSensitive,
      exclude,
      contextLines,
      addToast
    ]
  )

  useEffect(() => {
    if (mode === 'search' && initializedSelection) {
      void runSearch()
    }
    // Trigger automatic search when switching into Search mode or changing timeRange
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, timeRange, initializedSelection])

  // On-demand Insights summary
  const prevInsightsOpenRef = useRef(false)
  const refreshSummary = useCallback(async () => {
    const reqId = ++summaryReqIdRef.current
    if (!connected || selectedIdsArray.length === 0) {
      setSummary(null)
      setSummaryLoading(false)
      return
    }
    setSummaryLoading(true)
    try {
      const { since, tail } = presetToSince(timeRange)
      const res = await window.harbor.getLogsSummary({
        containerIds: selectedIdsArray,
        since,
        tailPerContainer: since ? 2000 : Math.max(tail ?? 500, 500)
      })
      if (reqId !== summaryReqIdRef.current) return
      setSummary(res)
    } catch (err) {
      if (reqId !== summaryReqIdRef.current) return
      addToast({
        title: 'Failed to scan error insights',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      if (reqId === summaryReqIdRef.current) {
        setSummaryLoading(false)
      }
    }
  }, [connected, selectedIdsArray, timeRange, addToast])

  useEffect(() => {
    const justOpened = insightsOpen && !prevInsightsOpenRef.current
    prevInsightsOpenRef.current = insightsOpen
    if (!insightsOpen) return
    if (justOpened) {
      void refreshSummary()
      return
    }
    const timer = setTimeout(() => {
      void refreshSummary()
    }, 200)
    return () => clearTimeout(timer)
  }, [insightsOpen, refreshSummary])

  // Build visible entries & per-container/level counts
  const rawEntries = useMemo(() => {
    if (mode === 'search') {
      return searchMatches.map((m) => m.entry)
    }
    return liveEntries
  }, [mode, searchMatches, liveEntries])

  const matchesByEntryId = useMemo(() => {
    if (mode !== 'search') return undefined
    return new Map(searchMatches.map((m) => [m.entry.id, m]))
  }, [mode, searchMatches])

  const { fn: includeMatcher, error: includeRegexError } = useMemo(
    () => compileUiMatcher(search, useRegex, caseSensitive),
    [search, useRegex, caseSensitive]
  )
  const { fn: excludeMatcher, error: excludeRegexError } = useMemo(
    () => compileUiMatcher(exclude, useRegex, caseSensitive),
    [exclude, useRegex, caseSensitive]
  )
  const regexError = includeRegexError ?? excludeRegexError

  const { lineCountsByContainer, errorCountsByContainer, levelCounts } = useMemo(() => {
    const linesByC: Record<string, number> = {}
    const errsByC: Record<string, number> = {}
    const lvls: Record<LogLevel, number> = {
      error: 0,
      warn: 0,
      info: 0,
      debug: 0,
      unknown: 0
    }
    for (const e of rawEntries) {
      linesByC[e.containerId] = (linesByC[e.containerId] ?? 0) + 1
      lvls[e.level] += 1
      if (e.level === 'error' || (e.stream === 'stderr' && e.level === 'unknown')) {
        errsByC[e.containerId] = (errsByC[e.containerId] ?? 0) + 1
      }
    }
    return { lineCountsByContainer: linesByC, errorCountsByContainer: errsByC, levelCounts: lvls }
  }, [rawEntries])

  const filteredEntries = useMemo(() => {
    return rawEntries.filter((e) => {
      if (!selectedIds.has(e.containerId)) return false
      if (streamFilter !== 'all' && e.stream !== streamFilter) return false
      if (levelFilter !== 'all' && e.level !== levelFilter) return false
      if (pinnedOnly && !pinnedMap.has(e.id)) return false
      if (excludeMatcher && excludeMatcher(e.plainText)) return false
      if (mode === 'live' && includeMatcher && !includeMatcher(e.plainText)) return false
      return true
    })
  }, [
    rawEntries,
    selectedIds,
    streamFilter,
    levelFilter,
    pinnedOnly,
    pinnedMap,
    excludeMatcher,
    mode,
    includeMatcher
  ])

  const matchIndices = useMemo(() => {
    if (!includeMatcher) return []
    const indices: number[] = []
    for (let i = 0; i < filteredEntries.length; i++) {
      if (includeMatcher(filteredEntries[i].plainText)) {
        indices.push(i)
      }
    }
    return indices
  }, [filteredEntries, includeMatcher])

  const activeMatchEntryId =
    matchIndices.length > 0
      ? filteredEntries[matchIndices[Math.min(activeMatchIdx, matchIndices.length - 1)]]?.id
      : undefined

  const jumpToMatch = (nextIdx: number): void => {
    if (matchIndices.length === 0) return
    const wrapped = (nextIdx + matchIndices.length) % matchIndices.length
    setActiveMatchIdx(wrapped)
    setFollow(false)
    setScrollToIndexRequest({ index: matchIndices[wrapped], nonce: Date.now() })
  }

  const handleTogglePaused = (): void => {
    if (paused) {
      setPaused(false)
      if (pausedQueueRef.current.length > 0) {
        const queued = pausedQueueRef.current
        pausedQueueRef.current = []
        setUnseenCount(0)
        setLiveEntries((prev) => {
          const combined = [...prev, ...queued]
          return combined.length > liveBufferCap
            ? combined.slice(combined.length - liveBufferCap)
            : combined
        })
      }
    } else {
      setPaused(true)
    }
  }

  const handleJumpToLatest = (): void => {
    if (paused) {
      handleTogglePaused()
    }
    setFollow(true)
    setUnseenCount(0)
    if (filteredEntries.length > 0) {
      setScrollToIndexRequest({ index: filteredEntries.length - 1, nonce: Date.now() })
    }
  }

  const handleSoloContainer = (id: string): void => {
    if (soloId === id) {
      if (preSoloSelectionRef.current) {
        setSelectedIds(preSoloSelectionRef.current)
      }
      preSoloSelectionRef.current = null
      setSoloId(null)
    } else {
      if (!soloId) {
        preSoloSelectionRef.current = new Set(selectedIds)
      }
      setSoloId(id)
      setSelectedIds(new Set([id]))
    }
  }

  const handleTogglePin = useCallback((entry: LogEntry) => {
    setPinnedMap((prev) => {
      const next = new Map(prev)
      if (next.has(entry.id)) next.delete(entry.id)
      else next.set(entry.id, entry)
      return next
    })
  }, [])

  const maskEntry = useCallback(
    (e: LogEntry): LogEntry => {
      if (!maskSecrets) return e
      const cached = maskedEntryCache.get(e)
      if (cached) return cached
      const msg = redactText(e.message).text
      const plain = redactText(e.plainText).text
      const masked =
        msg === e.message && plain === e.plainText ? e : { ...e, message: msg, plainText: plain }
      maskedEntryCache.set(e, masked)
      return masked
    },
    [maskSecrets]
  )

  const displayEntries = useMemo(
    () => (maskSecrets ? filteredEntries.map(maskEntry) : filteredEntries),
    [maskSecrets, filteredEntries, maskEntry]
  )

  const displayMatchesByEntryId = useMemo(() => {
    if (!matchesByEntryId || !maskSecrets) return matchesByEntryId
    const next = new Map<string, LogSearchMatch>()
    for (const [id, m] of matchesByEntryId.entries()) {
      next.set(id, {
        entry: maskEntry(m.entry),
        before: m.before.map(maskEntry),
        after: m.after.map(maskEntry)
      })
    }
    return next
  }, [matchesByEntryId, maskSecrets, maskEntry])

  const displayPinnedEntries = useMemo(
    () => (maskSecrets ? Array.from(pinnedMap.values()).map(maskEntry) : Array.from(pinnedMap.values())),
    [maskSecrets, pinnedMap, maskEntry]
  )

  const displaySummary = useMemo(() => {
    if (!summary || !maskSecrets) return summary
    return {
      ...summary,
      errorGroups: summary.errorGroups.map((g) => ({
        ...g,
        signature: redactText(g.signature).text,
        sample: maskEntry(g.sample)
      })),
      recentErrors: summary.recentErrors.map(maskEntry)
    }
  }, [summary, maskSecrets, maskEntry])

  const handleCopyVisible = async (): Promise<void> => {
    const text = displayEntries
      .map((e) => `${e.timestamp ?? ''} [${e.containerName}] ${e.plainText}`.trim())
      .join('\n')
    await navigator.clipboard.writeText(text)
    addToast({ title: `Copied ${displayEntries.length} log lines`, variant: 'success' })
  }

  const handleDownload = async (format: 'log' | 'jsonl'): Promise<void> => {
    if (displayEntries.length === 0) {
      addToast({ title: 'No logs to download', variant: 'warning' })
      return
    }
    try {
      const defaultName = `dockyard-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.${format}`
      const savePath = await window.harbor.pickSavePath(defaultName)
      if (!savePath) return
      const content =
        format === 'jsonl'
          ? displayEntries.map((e) => JSON.stringify(e)).join('\n')
          : displayEntries
              .map((e) => `${e.timestamp ?? ''} [${e.containerName}] ${e.plainText}`.trim())
              .join('\n')
      const bytes = await window.harbor.saveTextFile(savePath, content)
      addToast({
        title: 'Logs exported',
        description: `${formatBytes(bytes)} saved to ${savePath}`,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Failed to export logs',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleCopyLine = useCallback(
    (entry: LogEntry) => {
      const text = maskSecrets ? redactText(entry.plainText).text : entry.plainText
      void navigator.clipboard.writeText(text)
      addToast({ title: 'Line copied', variant: 'success' })
    },
    [addToast, maskSecrets]
  )

  if (containers.length === 0) {
    return (
      <div className="p-6">
        <EmptyState
          icon={<ScrollText className="w-6 h-6" />}
          title="No containers available"
          description="Start or create a container to stream and search logs here."
        />
      </div>
    )
  }

  const pinnedEntries = Array.from(pinnedMap.values())

  return (
    <div className="flex flex-col h-full min-h-0">
      <LogsToolbar
        pickerOpen={pickerOpen}
        onTogglePicker={() => setPickerOpen((o) => !o)}
        mode={mode}
        onModeChange={setMode}
        searchInputRef={searchInputRef}
        search={search}
        onSearchChange={setSearch}
        caseSensitive={caseSensitive}
        onToggleCaseSensitive={() => setCaseSensitive((v) => !v)}
        useRegex={useRegex}
        onToggleRegex={() => setUseRegex((v) => !v)}
        regexError={regexError}
        exclude={exclude}
        onExcludeChange={setExclude}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        contextLines={contextLines}
        onContextLinesChange={setContextLines}
        isSearching={isSearching}
        onRunSearch={() => void runSearch()}
        matchCount={matchIndices.length}
        activeMatchIdx={activeMatchIdx}
        onPrevMatch={() => jumpToMatch(activeMatchIdx - 1)}
        onNextMatch={() => jumpToMatch(activeMatchIdx + 1)}
        levelFilter={levelFilter}
        onLevelFilterChange={setLevelFilter}
        levelCounts={levelCounts}
        streamFilter={streamFilter}
        onStreamFilterChange={setStreamFilter}
        pinnedCount={pinnedEntries.length}
        pinnedOnly={pinnedOnly}
        onTogglePinnedOnly={() => setPinnedOnly((v) => !v)}
        sparklineOpen={sparklineOpen}
        onToggleSparkline={() => setSparklineOpen((v) => !v)}
        insightsOpen={insightsOpen}
        onToggleInsights={() => setInsightsOpen((v) => !v)}
        wrapLines={wrapLines}
        onToggleWrapLines={() => setWrapLines((v) => !v)}
        timestampMode={timestampMode}
        onCycleTimestampMode={() =>
          setTimestampMode((m) => (m === 'local' ? 'iso' : m === 'iso' ? 'off' : 'local'))
        }
        follow={follow}
        onToggleFollow={() => setFollow((f) => !f)}
        paused={paused}
        onTogglePaused={handleTogglePaused}
        maskSecrets={maskSecrets}
        onToggleMaskSecrets={() => {
          userToggledMaskRef.current = true
          setMaskSecrets((v) => !v)
        }}
        onCopy={() => void handleCopyVisible()}
        onDownload={(fmt) => void handleDownload(fmt)}
        onClear={() => {
          setLiveEntries([])
          pausedQueueRef.current = []
          setUnseenCount(0)
        }}
      />

      <div className="flex-1 flex min-h-0">
        {pickerOpen && (
          <ContainerPickerPanel
            containers={containers}
            selectedIds={selectedIds}
            onToggleContainer={(id) => {
              setSoloId(null)
              setSelectedIds((prev) => {
                const next = new Set(prev)
                if (next.has(id)) next.delete(id)
                else next.add(id)
                persistSelection(next, autoAttachRunning)
                pruneDeselectedEntries(next)
                return next
              })
            }}
            onToggleGroup={(ids) => {
              setSoloId(null)
              setSelectedIds((prev) => {
                const next = new Set(prev)
                const allSel = ids.length > 0 && ids.every((id) => next.has(id))
                if (allSel) {
                  for (const id of ids) next.delete(id)
                } else {
                  for (const id of ids) next.add(id)
                }
                persistSelection(next, autoAttachRunning)
                pruneDeselectedEntries(next)
                return next
              })
            }}
            onSelectRunning={() => {
              setSoloId(null)
              const next = new Set(containers.filter((c) => c.state === 'running').map((c) => c.id))
              setSelectedIds(next)
              persistSelection(next, autoAttachRunning)
              pruneDeselectedEntries(next)
            }}
            onSelectAll={() => {
              setSoloId(null)
              const next = new Set(containers.map((c) => c.id))
              setSelectedIds(next)
              persistSelection(next, autoAttachRunning)
            }}
            onClearAll={() => {
              setSoloId(null)
              const next = new Set<string>()
              setSelectedIds(next)
              persistSelection(next, autoAttachRunning)
              pruneDeselectedEntries(next)
            }}
            onSoloContainer={handleSoloContainer}
            soloId={soloId}
            autoAttachRunning={autoAttachRunning}
            onToggleAutoAttach={() =>
              setAutoAttachRunning((v) => {
                const next = !v
                persistSelection(selectedIds, next)
                return next
              })
            }
            mode={mode}
            lineCountsByContainer={lineCountsByContainer}
            errorCountsByContainer={errorCountsByContainer}
          />
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {sparklineOpen && (
            <LogTimelineSparkline
              entries={displayEntries}
              onSelectEntryIndex={(idx) => {
                setFollow(false)
                setScrollToIndexRequest({ index: idx, nonce: Date.now() })
              }}
            />
          )}

          <LogViewport
            entries={displayEntries}
            matchesByEntryId={displayMatchesByEntryId}
            ansiConverter={ansiConverter}
            timestampMode={timestampMode}
            wrapLines={wrapLines}
            pinnedIds={new Set(pinnedMap.keys())}
            onTogglePin={handleTogglePin}
            activeMatchEntryId={activeMatchEntryId}
            scrollToIndexRequest={scrollToIndexRequest}
            highlightRule={
              search.trim()
                ? { query: search, regex: useRegex, caseSensitive }
                : null
            }
            follow={mode === 'live' ? follow : false}
            onFollowChange={setFollow}
            unseenCount={unseenCount}
            onJumpToLatest={handleJumpToLatest}
            onFilterByJsonField={(val) => setSearch(val)}
            onContainerClick={handleSoloContainer}
            onCopyLine={handleCopyLine}
            emptyMessage={
              selectedIds.size === 0
                ? 'Select one or more containers from the left panel to view logs.'
                : mode === 'search'
                ? 'No log lines matched your search in the selected time window.'
                : 'Waiting for log output from selected containers...'
            }
          />
        </div>

        {insightsOpen && (
          <LogErrorsDrawer
            summary={displaySummary}
            loading={summaryLoading}
            selectedCount={selectedIds.size}
            onRefresh={() => void refreshSummary()}
            onFilterSignature={(sig) => {
              setUseRegex(false)
              setSearch(sig)
              if (mode === 'search') {
                void runSearch(sig)
              }
            }}
            pinnedEntries={displayPinnedEntries}
            onUnpin={handleTogglePin}
            onClose={() => setInsightsOpen(false)}
          />
        )}
      </div>
    </div>
  )
}
