import React, { useState } from 'react'
import { Copy, Search } from 'lucide-react'
import type { VolumeDetailInfo } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { formatBytes, formatIsoDate } from '@/utils/format'
import { Button } from '@/components/ui'

interface InspectTabProps {
  detail: VolumeDetailInfo
}

export const InspectTab: React.FC<InspectTabProps> = ({ detail }) => {
  const { addToast } = useAppStore()
  const [search, setSearch] = useState('')

  const jsonText = JSON.stringify(detail, null, 2)
  const filteredJson = search.trim()
    ? jsonText
        .split('\n')
        .filter((line) => line.toLowerCase().includes(search.trim().toLowerCase()))
        .join('\n')
    : jsonText

  const labels = Object.entries(detail.labels ?? {})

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
        <div className="px-4 py-2.5 bg-sidebar/60 border-b border-border flex items-center justify-between gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter JSON lines..."
              className="pl-8 pr-3 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none w-56"
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(jsonText)
              addToast({ title: 'Volume JSON copied', variant: 'success' })
            }}
          >
            <Copy className="w-3.5 h-3.5" />
            Copy JSON
          </Button>
        </div>
        <pre className="p-4 text-xs font-mono text-primary/90 overflow-x-auto max-h-[420px]">
          {filteredJson}
        </pre>
      </div>
    </div>
  )
}
