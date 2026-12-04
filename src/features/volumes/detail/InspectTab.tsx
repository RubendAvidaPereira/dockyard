import React, { useMemo, useState } from 'react'
import { Copy, Eye, EyeOff, Search, Shield } from 'lucide-react'
import type { VolumeDetailInfo } from '@/domain/types'
import { REDACTED_VALUE, redactJsonValue } from '@/domain/redaction'
import { useAppStore } from '@/app/store/appStore'
import { useSettings } from '@/hooks/useDockerQueries'
import { formatBytes, formatIsoDate } from '@/utils/format'
import { Badge, Button } from '@/components/ui'

interface InspectTabProps {
  detail: VolumeDetailInfo
}

export const InspectTab: React.FC<InspectTabProps> = ({ detail }) => {
  const { addToast } = useAppStore()
  const { data: settings } = useSettings()
  const maskSecrets = settings?.redactSecretsInUi ?? true
  const [search, setSearch] = useState('')
  const [revealSecrets, setRevealSecrets] = useState(false)

  const redactedOutcome = useMemo(
    () => redactJsonValue(detail, REDACTED_VALUE),
    [detail]
  )
  const shouldMask = maskSecrets && !revealSecrets && redactedOutcome.count > 0
  const displayedDetail = shouldMask ? redactedOutcome.value : detail

  const jsonText = JSON.stringify(displayedDetail, null, 2)
  const filteredJson = search.trim()
    ? jsonText
        .split('\n')
        .filter((line) => line.toLowerCase().includes(search.trim().toLowerCase()))
        .join('\n')
    : jsonText

  const labels = Object.entries(displayedDetail.labels ?? {})

  return (
    <div className="p-6 space-y-5 overflow-y-auto h-full">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-surface border border-border p-4 space-y-2 text-xs">
          <h3 className="font-semibold text-primary">Volume Metadata</h3>
          <div className="grid grid-cols-3 gap-2 py-1 border-b border-border/40">
            <span className="text-secondary">Driver</span>
            <span className="col-span-2 font-mono text-primary">{detail.driver}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 py-1 border-b border-border/40">
            <span className="text-secondary">Scope</span>
            <span className="col-span-2 font-mono text-primary">{detail.scope}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 py-1 border-b border-border/40">
            <span className="text-secondary">Created</span>
            <span className="col-span-2 text-primary">{formatIsoDate(detail.createdAt)}</span>
          </div>
          <div className="grid grid-cols-3 gap-2 py-1 border-b border-border/40">
            <span className="text-secondary">Size</span>
            <span className="col-span-2 font-mono text-primary">
              {typeof detail.sizeBytes === 'number' ? formatBytes(detail.sizeBytes) : '—'}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 py-1">
            <span className="text-secondary">Mountpoint</span>
            <span className="col-span-2 font-mono text-primary break-all">{detail.mountpoint}</span>
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-border p-4 space-y-2 text-xs">
          <h3 className="font-semibold text-primary">Labels ({labels.length})</h3>
          <div className="max-h-44 overflow-y-auto space-y-1 font-mono">
            {labels.length === 0 ? (
              <div className="text-secondary">None</div>
            ) : (
              labels.map(([k, v]) => (
                <div key={k} className="py-0.5 border-b border-border/40 break-all">
                  <span className="text-accent">{k}</span>
                  <span className="text-secondary">=</span>
                  <span className="text-primary">{v}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded-xl bg-surface border border-border overflow-hidden">
        <div className="px-4 py-2.5 bg-sidebar/60 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter JSON lines..."
                className="pl-8 pr-3 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none w-56"
              />
            </div>
            {shouldMask && (
              <Badge variant="accent">
                <Shield className="w-2.5 h-2.5" />
                Secrets masked
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {maskSecrets && redactedOutcome.count > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRevealSecrets((v) => !v)}
              >
                {revealSecrets ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Mask secrets
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Reveal
                  </>
                )}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await navigator.clipboard.writeText(jsonText)
                addToast({
                  title: shouldMask ? 'Redacted JSON copied' : 'Volume JSON copied',
                  variant: 'success'
                })
              }}
            >
              <Copy className="w-3.5 h-3.5" />
              Copy JSON
            </Button>
          </div>
        </div>
        <pre className="p-4 text-xs font-mono text-primary/90 overflow-x-auto max-h-[420px]">
          {filteredJson}
        </pre>
      </div>
    </div>
  )
}
