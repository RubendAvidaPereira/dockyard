import React, { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Clock, Globe, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import type { McpApprovalRequest, McpRiskSeverity } from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { queryKeys } from '@/hooks/useDockerQueries'
import { Badge, Button } from '@/components/ui'

const SEVERITY_BADGE: Record<
  McpRiskSeverity,
  { label: string; variant: 'danger' | 'warning' | 'accent' }
> = {
  critical: { label: 'Critical', variant: 'danger' },
  high: { label: 'High', variant: 'warning' },
  medium: { label: 'Medium', variant: 'accent' }
}

export const McpApprovalModal: React.FC = () => {
  const queryClient = useQueryClient()
  const { addToast } = useAppStore()
  const [queue, setQueue] = useState<McpApprovalRequest[]>([])
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const [busyId, setBusyId] = useState<string | null>(null)
  const [denyReason, setDenyReason] = useState<string>('')

  useEffect(() => {
    let active = true

    const loadInitial = async (): Promise<void> => {
      try {
        const pending = await window.harbor.listMcpApprovals()
        if (active && Array.isArray(pending)) {
          setQueue(pending)
        }
      } catch {
        // Ignore when running outside Tauri webview
      }
    }

    void loadInitial()

    let unsubRequested: (() => void) | undefined
    let unsubResolved: (() => void) | undefined
    try {
      unsubRequested = window.harbor.onMcpApprovalRequested((req) => {
        setQueue((prev) => {
          if (prev.some((item) => item.id === req.id)) return prev
          return [...prev, req]
        })
        void queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
      })

      unsubResolved = window.harbor.onMcpApprovalResolved((res) => {
        setQueue((prev) => prev.filter((item) => item.id !== res.id))
        setDenyReason('')
        void queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
      })
    } catch {
      // Ignore outside Tauri
    }

    return () => {
      active = false
      unsubRequested?.()
      unsubResolved?.()
    }
  }, [queryClient])

  useEffect(() => {
    if (queue.length === 0) return
    setNowMs(Date.now())
    const timer = setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [queue.length])

  const current = queue[0] ?? null

  const formattedArgs = useMemo(() => {
    if (!current) return ''
    try {
      return JSON.stringify(current.arguments ?? {}, null, 2)
    } catch {
      return String(current.arguments ?? '')
    }
  }, [current])

  if (!current) return null

  const remainingSecs = Math.max(0, Math.ceil((current.expiresAtMs - nowMs) / 1000))
  const sev = SEVERITY_BADGE[current.severity] ?? SEVERITY_BADGE.high
  const isBusy = busyId === current.id

  const handleRespond = async (approved: boolean): Promise<void> => {
    setBusyId(current.id)
    try {
      await window.harbor.respondMcpApproval(
        current.id,
        approved,
        !approved && denyReason.trim() ? denyReason.trim() : undefined
      )
      setQueue((prev) => prev.filter((item) => item.id !== current.id))
      setDenyReason('')
      void queryClient.invalidateQueries({ queryKey: queryKeys.mcpStatus })
      addToast({
        title: approved ? `Approved ${current.toolName}` : `Denied ${current.toolName}`,
        description: current.summary,
        variant: approved ? 'success' : 'info'
      })
    } catch (err) {
      setQueue((prev) => prev.filter((item) => item.id !== current.id))
      addToast({
        title: 'Approval request expired or unavailable',
        description: err instanceof Error ? err.message : String(err),
        variant: 'warning'
      })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="MCP Safe Mode Approval Required"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-xl rounded-xl bg-surface border border-border shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border bg-sidebar/75">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-warning-soft text-warning shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-primary truncate">
                MCP Safe Mode — Approval Required
              </h3>
              <p className="text-[11px] text-secondary truncate">
                An AI agent requested a destructive Docker operation
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {queue.length > 1 && (
              <Badge variant="accent">1 of {queue.length}</Badge>
            )}
            <Badge variant={sev.variant}>{sev.label}</Badge>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {/* Tool + Target + Timer */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-md bg-base border border-border font-mono font-semibold text-primary">
                {current.toolName}
              </span>
              <Badge variant="muted">{current.category}</Badge>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                  current.isRemoteTarget
                    ? 'bg-danger-soft text-danger border-danger/30'
                    : 'bg-base text-secondary border-border'
                }`}
              >
                {current.isRemoteTarget && <Globe className="w-3 h-3" />}
                {current.targetLabel}
              </span>
            </div>

            <span
              className={`inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded-md border ${
                remainingSecs <= 15
                  ? 'bg-danger-soft text-danger border-danger/30'
                  : 'bg-base text-secondary border-border'
              }`}
            >
              <Clock className="w-3 h-3" />
              {remainingSecs}s
            </span>
          </div>

          {/* Summary & Impact */}
          <div className="rounded-xl bg-base/70 border border-border p-3.5 space-y-2">
            <div className="text-sm font-medium text-primary break-words">{current.summary}</div>
            <div className="flex items-start gap-2 text-xs text-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{current.impact}</span>
            </div>
          </div>

          {/* Arguments */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-secondary">
              <span className="font-medium">Tool Arguments (secrets auto-redacted)</span>
            </div>
            <pre className="p-3 rounded-xl bg-base border border-border font-mono text-[11px] text-primary/90 overflow-x-auto max-h-48 whitespace-pre-wrap break-all">
              {formattedArgs}
            </pre>
          </div>

          {/* Optional denial reason */}
          <div>
            <label className="block text-[11px] text-secondary mb-1">
              Optional note if denying (returned to the AI agent)
            </label>
            <input
              value={denyReason}
              onChange={(e) => setDenyReason(e.target.value)}
              placeholder="e.g. Use a staging container instead"
              disabled={isBusy}
              className="w-full px-3 py-1.5 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40"
            />
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-border bg-sidebar/40">
          <span className="text-[11px] text-secondary">
            Denying returns a Safe Mode block message to the agent.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={() => void handleRespond(false)}
            >
              <X className="w-3.5 h-3.5 text-danger" />
              Deny
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={isBusy}
              onClick={() => void handleRespond(true)}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {isBusy ? 'Processing...' : 'Approve & Run'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
