import React from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  BarChart2,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  WrapText,
  X
} from 'lucide-react'
import type { LogLevel } from '@/domain/types'
import { Button } from '@/components/ui'

export type TimeRangePreset = 'tail-150' | '5m' | '15m' | '1h' | '6h' | '24h' | 'all'
export type TimestampMode = 'local' | 'iso' | 'off'

interface LogsToolbarProps {
  pickerOpen: boolean
  onTogglePicker: () => void
  mode: 'live' | 'search'
  onModeChange: (mode: 'live' | 'search') => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
  search: string
  onSearchChange: (val: string) => void
  caseSensitive: boolean
  onToggleCaseSensitive: () => void
  useRegex: boolean
  onToggleRegex: () => void
  regexError: string | null
  exclude: string
  onExcludeChange: (val: string) => void
  timeRange: TimeRangePreset
  onTimeRangeChange: (preset: TimeRangePreset) => void
  contextLines: number
  onContextLinesChange: (n: number) => void
  isSearching: boolean
  onRunSearch: () => void
  matchCount: number
  activeMatchIdx: number
  onPrevMatch: () => void
  onNextMatch: () => void
  levelFilter: LogLevel | 'all'
  onLevelFilterChange: (lvl: LogLevel | 'all') => void
  levelCounts: Record<LogLevel, number>
  streamFilter: 'all' | 'stdout' | 'stderr'
  onStreamFilterChange: (s: 'all' | 'stdout' | 'stderr') => void
  pinnedCount: number
  pinnedOnly: boolean
  onTogglePinnedOnly: () => void
  sparklineOpen: boolean
  onToggleSparkline: () => void
  insightsOpen: boolean
  onToggleInsights: () => void
  wrapLines: boolean
  onToggleWrapLines: () => void
  timestampMode: TimestampMode
  onCycleTimestampMode: () => void
  follow: boolean
  onToggleFollow: () => void
  paused: boolean
  onTogglePaused: () => void
  maskSecrets: boolean
  onToggleMaskSecrets: () => void
  onCopy: () => void
  onDownload: (format: 'log' | 'jsonl') => void
  onClear: () => void
}

const TIME_OPTIONS: Array<{ value: TimeRangePreset; label: string }> = [
  { value: 'tail-150', label: 'Recent (150/container)' },
  { value: '5m', label: 'Last 5m' },
  { value: '15m', label: 'Last 15m' },
  { value: '1h', label: 'Last 1h' },
  { value: '6h', label: 'Last 6h' },
  { value: '24h', label: 'Last 24h' },
  { value: 'all', label: 'All (up to 1000/c)' }
]

export const LogsToolbar: React.FC<LogsToolbarProps> = ({
  pickerOpen,
  onTogglePicker,
  mode,
  onModeChange,
  searchInputRef,
  search,
  onSearchChange,
  caseSensitive,
  onToggleCaseSensitive,
  useRegex,
  onToggleRegex,
  regexError,
  exclude,
  onExcludeChange,
  timeRange,
  onTimeRangeChange,
  contextLines,
  onContextLinesChange,
  isSearching,
  onRunSearch,
  matchCount,
  activeMatchIdx,
  onPrevMatch,
  onNextMatch,
  levelFilter,
  onLevelFilterChange,
  levelCounts,
  streamFilter,
  onStreamFilterChange,
  pinnedCount,
  pinnedOnly,
  onTogglePinnedOnly,
  sparklineOpen,
  onToggleSparkline,
  insightsOpen,
  onToggleInsights,
  wrapLines,
  onToggleWrapLines,
  timestampMode,
  onCycleTimestampMode,
  follow,
  onToggleFollow,
  paused,
  onTogglePaused,
  maskSecrets,
  onToggleMaskSecrets,
  onCopy,
  onDownload,
  onClear
}) => {
  const levelTabs: Array<{ id: LogLevel | 'all'; label: string; count?: number; tone?: string }> = [
    { id: 'all', label: 'All' },
    { id: 'error', label: 'Error', count: levelCounts.error, tone: 'text-danger' },
    { id: 'warn', label: 'Warn', count: levelCounts.warn, tone: 'text-warning' },
    { id: 'info', label: 'Info', count: levelCounts.info, tone: 'text-accent' },
    { id: 'debug', label: 'Debug', count: levelCounts.debug, tone: 'text-secondary' }
  ]

  return (
    <div className="bg-surface/80 border-b border-border px-4 py-2 space-y-2 shrink-0">
      {/* Row 1: Mode, Search, Exclude, Time, Match Jump */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={onTogglePicker}
          className="p-1.5 rounded-lg border border-border bg-base text-secondary hover:text-primary hover:bg-elevated transition-colors"
          title={pickerOpen ? 'Hide container picker' : 'Show container picker'}
        >
          {pickerOpen ? (
            <PanelLeftClose className="w-3.5 h-3.5" />
          ) : (
            <PanelLeftOpen className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Live vs Search mode toggle */}
        <div className="flex rounded-lg bg-base border border-border p-0.5 text-xs">
          <button
            onClick={() => onModeChange('live')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors ${
              mode === 'live'
                ? 'bg-accent-soft text-accent font-medium'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Activity className="w-3 h-3" />
            Live
          </button>
          <button
            onClick={() => onModeChange('search')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors ${
              mode === 'search'
                ? 'bg-accent-soft text-accent font-medium'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Search className="w-3 h-3" />
            Search
          </button>
        </div>

        {/* Search input with Aa & Regex toggles */}
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 pointer-events-none" />
          <input
            ref={searchInputRef}
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (mode === 'search' && !e.shiftKey) {
                  onRunSearch()
                } else if (e.shiftKey) {
                  onPrevMatch()
                } else {
                  onNextMatch()
                }
              }
            }}
            placeholder={mode === 'search' ? 'Search across all logs... (Enter)' : 'Filter / highlight... (Ctrl+F)'}
            className={`pl-8 pr-20 py-1 text-xs rounded-lg bg-base border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 w-64 ${
              regexError
                ? 'border-danger focus:ring-danger/40'
                : 'border-border focus:ring-accent/40'
            }`}
          />
          <div className="absolute right-1.5 flex items-center gap-0.5">
            {search && (
              <button
                onClick={() => onSearchChange('')}
                className="p-0.5 rounded text-secondary hover:text-primary"
                title="Clear search"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={onToggleCaseSensitive}
              title="Match case (Aa)"
              className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold ${
                caseSensitive
                  ? 'bg-accent-soft text-accent'
                  : 'text-secondary hover:text-primary hover:bg-elevated'
              }`}
            >
              Aa
            </button>
            <button
              onClick={onToggleRegex}
              title="Use regular expression (.*)"
              className={`px-1 py-0.5 rounded text-[10px] font-mono font-semibold ${
                useRegex
                  ? 'bg-accent-soft text-accent'
                  : 'text-secondary hover:text-primary hover:bg-elevated'
              }`}
            >
              .*
            </button>
          </div>
        </div>

        {/* Exclude filter */}
        <div className="relative flex items-center">
          <input
            value={exclude}
            onChange={(e) => onExcludeChange(e.target.value)}
            placeholder="-Exclude..."
            title="Exclude lines matching text (or regex when .* is active)"
            className="px-2.5 pr-6 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 w-36"
          />
          {exclude && (
            <button
              onClick={() => onExcludeChange('')}
              className="absolute right-1.5 text-secondary hover:text-primary"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Time range */}
        <select
          value={timeRange}
          onChange={(e) => onTimeRangeChange(e.target.value as TimeRangePreset)}
          className="px-2 py-1 text-xs rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
          title="Time window"
        >
          {TIME_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {mode === 'search' && (
          <>
            <select
              value={contextLines}
              onChange={(e) => onContextLinesChange(Number(e.target.value))}
              className="px-2 py-1 text-xs rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
              title="Surrounding context lines per match"
            >
              <option value={0}>Context: 0</option>
              <option value={2}>Context: ±2</option>
              <option value={5}>Context: ±5</option>
            </select>
            <Button size="sm" variant="primary" onClick={onRunSearch} disabled={isSearching}>
              {isSearching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              Run Search
            </Button>
          </>
        )}

        {/* Match navigator */}
        {search.trim() && !regexError && (
          <div className="flex items-center gap-1 text-[11px] font-mono text-secondary bg-base border border-border rounded-lg px-2 py-0.5">
            <span>
              {matchCount === 0 ? '0' : `${activeMatchIdx + 1}/${matchCount}`}
            </span>
            <button
              onClick={onPrevMatch}
              disabled={matchCount === 0}
              className="p-0.5 rounded hover:bg-elevated disabled:opacity-30"
              title="Previous match (Shift+Enter)"
            >
              <ChevronUp className="w-3 h-3" />
            </button>
            <button
              onClick={onNextMatch}
              disabled={matchCount === 0}
              className="p-0.5 rounded hover:bg-elevated disabled:opacity-30"
              title="Next match (Enter)"
            >
              <ChevronDown className="w-3 h-3" />
            </button>
          </div>
        )}

        {regexError && (
          <span className="text-[11px] text-danger font-mono truncate max-w-xs" title={regexError}>
            {regexError}
          </span>
        )}
      </div>

      {/* Row 2: Levels, Stream, Insights, Display & Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Level pills */}
          <div className="flex rounded-lg bg-base border border-border p-0.5 text-xs">
            {levelTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => onLevelFilterChange(tab.id)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md transition-colors ${
                  levelFilter === tab.id
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <span className={levelFilter === tab.id ? '' : tab.tone}>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="text-[10px] font-mono opacity-80">{tab.count}</span>
                )}
              </button>
            ))}
          </div>

          {/* Stream toggle */}
          <div className="flex rounded-lg bg-base border border-border p-0.5 text-xs">
            {(['all', 'stdout', 'stderr'] as const).map((s) => (
              <button
                key={s}
                onClick={() => onStreamFilterChange(s)}
                className={`px-2 py-0.5 rounded-md transition-colors ${
                  streamFilter === s
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {pinnedCount > 0 && (
            <button
              onClick={onTogglePinnedOnly}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs transition-colors ${
                pinnedOnly
                  ? 'bg-accent-soft border-accent/40 text-accent font-medium'
                  : 'bg-base border-border text-secondary hover:text-primary'
              }`}
              title="Show only pinned lines"
            >
              <Bookmark className="w-3 h-3" />
              Pinned ({pinnedCount})
            </button>
          )}
        </div>

        {/* Right tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={insightsOpen ? 'primary' : 'secondary'}
            onClick={onToggleInsights}
            title="Error signatures & pinned lines drawer"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Insights
          </Button>
          <Button
            size="sm"
            variant={sparklineOpen ? 'primary' : 'ghost'}
            onClick={onToggleSparkline}
            title="Toggle log volume sparkline"
          >
            <BarChart2 className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant={wrapLines ? 'primary' : 'ghost'}
            onClick={onToggleWrapLines}
            title="Toggle line wrap"
          >
            <WrapText className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onCycleTimestampMode}
            title={`Timestamps: ${timestampMode}`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span className="text-[11px] uppercase">{timestampMode}</span>
          </Button>

          {mode === 'live' && (
            <>
              <Button
                size="sm"
                variant={paused ? 'secondary' : 'ghost'}
                onClick={onTogglePaused}
                title={paused ? 'Resume live stream' : 'Pause live stream'}
              >
                {paused ? <Play className="w-3.5 h-3.5 text-success" /> : <Pause className="w-3.5 h-3.5" />}
                {paused ? 'Resume' : 'Pause'}
              </Button>
              <Button
                size="sm"
                variant={follow ? 'primary' : 'secondary'}
                onClick={onToggleFollow}
                title="Auto-scroll to newest logs"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Follow
              </Button>
            </>
          )}

          <Button
            size="sm"
            variant={maskSecrets ? 'primary' : 'ghost'}
            onClick={onToggleMaskSecrets}
            title={maskSecrets ? 'Secret masking enabled (click to show raw secrets)' : 'Secret masking disabled'}
          >
            {maskSecrets ? <Shield className="w-3.5 h-3.5" /> : <ShieldOff className="w-3.5 h-3.5" />}
          </Button>
          <Button size="sm" variant="ghost" onClick={onCopy} title="Copy visible logs">
            <Copy className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onDownload('log')}
            title="Download visible logs (.log)"
          >
            <Download className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onDownload('jsonl')}
            title="Download visible logs (.jsonl)"
          >
            <span className="text-[10px] font-mono">JSONL</span>
          </Button>
          {mode === 'live' && (
            <Button size="sm" variant="ghost" onClick={onClear} title="Clear live buffer">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
