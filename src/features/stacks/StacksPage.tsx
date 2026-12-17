import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Blocks,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  Pencil,
  Play,
  Plus,
  Power,
  RotateCw,
  ScrollText,
  Search,
  Shield,
  Square,
  Terminal,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import { redactEnvFileContent, redactText } from '@/domain/redaction'
import { isTaskCancelledError } from '@/infrastructure/tauri/harborClient'
import type {
  StackFilesContent,
  StackOutputBuffer,
  StackStatus,
  StackSummary
} from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useEngineStatus, useSettings, useStacks } from '@/hooks/useDockerQueries'
import { Badge, Button, EmptyState, Modal, PulsingDot } from '@/components/ui'
import { BulkActionBar, SelectCheckbox, useMultiSelect } from '@/components/ui/MultiSelect'

type StatusFilter = 'all' | 'running' | 'stopped'

const STACK_TEMPLATES: Record<string, { label: string; name: string; yaml: string; env: string }> = {
  nginx: {
    label: 'Nginx',
    name: 'nginx-web',
    yaml: `services:
  web:
    image: nginx:alpine
    ports:
      - "\${WEB_PORT:-8080}:80"
    restart: unless-stopped
`,
    env: 'WEB_PORT=8080\n'
  },
  postgres: {
    label: 'PostgreSQL + Adminer',
    name: 'postgres-stack',
    yaml: `services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: \${POSTGRES_USER:-postgres}
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:-postgres}
      POSTGRES_DB: \${POSTGRES_DB:-app}
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    restart: unless-stopped

  adminer:
    image: adminer:latest
    ports:
      - "8081:8080"
    depends_on:
      - db
    restart: unless-stopped

volumes:
  pgdata:
`,
    env: 'POSTGRES_USER=postgres\nPOSTGRES_PASSWORD=postgres\nPOSTGRES_DB=app\n'
  },
  redis: {
    label: 'Redis',
    name: 'redis-cache',
    yaml: `services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redisdata:/data
    restart: unless-stopped

volumes:
  redisdata:
`,
    env: ''
  },
  blank: {
    label: 'Blank',
    name: '',
    yaml: `services:
  app:
    image: alpine:latest
    command: ["sleep", "infinity"]
`,
    env: ''
  }
}

function previewProjectName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-_]+$/, '')
}

function statusBadgeVariant(status: StackStatus): 'success' | 'warning' | 'danger' | 'accent' | 'muted' {
  switch (status) {
    case 'running':
      return 'success'
    case 'partial':
      return 'warning'
    case 'deploying':
      return 'accent'
    case 'error':
      return 'danger'
    default:
      return 'muted'
  }
}

function statusLabel(stack: StackSummary): string {
  if (stack.status === 'deploying') {
    return stack.activeAction ? `${stack.activeAction}...` : 'deploying...'
  }
  if (stack.status === 'partial') {
    return `partial (${stack.runningCount}/${stack.totalCount})`
  }
  return stack.status
}

export const Stacks: React.FC = () => {
  const { openContainerDetail, openLogs, addToast } = useAppStore()
  const { data: settings } = useSettings()
  const maskSecrets = settings?.redactSecretsInUi ?? true
  const { data: engineStatus } = useEngineStatus()
  const connected = engineStatus?.connected ?? false
  const { data: stacks = [], refetch } = useStacks(connected)

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [collapsedStacks, setCollapsedStacks] = useState<Record<string, boolean>>({})
  const [openOutputs, setOpenOutputs] = useState<Record<string, boolean>>({})
  const [outputBuffers, setOutputBuffers] = useState<Record<string, StackOutputBuffer>>({})
  const outputRefs = useRef<Record<string, HTMLPreElement | null>>({})
  const [bulkBusy, setBulkBusy] = useState(false)
  const {
    selected,
    count: selectedCount,
    toggle,
    toggleMany,
    clear,
    isSelected,
    isAllSelected,
    isIndeterminate
  } = useMultiSelect()

  // Add Stack modal state
  const [addOpen, setAddOpen] = useState(false)
  const [sourceType, setSourceType] = useState<'inline' | 'file'>('inline')
  const [stackName, setStackName] = useState('nginx-web')
  const [composeYaml, setComposeYaml] = useState(STACK_TEMPLATES.nginx.yaml)
  const [envContent, setEnvContent] = useState(STACK_TEMPLATES.nginx.env)
  const [showEnvEditor, setShowEnvEditor] = useState(false)
  const [composeFilePath, setComposeFilePath] = useState('')
  const [envFilePath, setEnvFilePath] = useState('')
  const [launchNow, setLaunchNow] = useState(true)
  const [autoStart, setAutoStart] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Edit Stack modal state
  const [editStack, setEditStack] = useState<StackSummary | null>(null)
  const [editFiles, setEditFiles] = useState<StackFilesContent | null>(null)
  const [editYaml, setEditYaml] = useState('')
  const [editEnv, setEditEnv] = useState('')
  const [editFilePath, setEditFilePath] = useState('')
  const [editEnvFilePath, setEditEnvFilePath] = useState('')
  const [editAutoStart, setEditAutoStart] = useState(false)
  const [envRevealed, setEnvRevealed] = useState(false)
  const [composeRevealed, setComposeRevealed] = useState(false)

  // Confirm Down / Delete modals
  const [downTarget, setDownTarget] = useState<StackSummary | null>(null)
  const [downRemoveVolumes, setDownRemoveVolumes] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<StackSummary | null>(null)
  const [deleteDownFirst, setDeleteDownFirst] = useState(true)
  const [deleteRemoveVolumes, setDeleteRemoveVolumes] = useState(false)

  // Subscribe to live output & op status
  useEffect(() => {
    const unsubOutput = window.harbor.onStackOutput((chunk) => {
      setOutputBuffers((prev) => {
        const existing = prev[chunk.stackId]
        const nextText = ((existing?.text ?? '') + chunk.text).slice(-64 * 1024)
        return {
          ...prev,
          [chunk.stackId]: {
            stackId: chunk.stackId,
            opId: chunk.opId,
            action: existing?.action,
            running: true,
            text: nextText
          }
        }
      })
    })

    const unsubOp = window.harbor.onStackOpStatus((evt) => {
      if (evt.status === 'running') {
        setOpenOutputs((prev) => ({ ...prev, [evt.stackId]: true }))
        setOutputBuffers((prev) => ({
          ...prev,
          [evt.stackId]: {
            stackId: evt.stackId,
            opId: evt.opId,
            action: evt.action,
            running: true,
            text: prev[evt.stackId]?.opId === evt.opId ? prev[evt.stackId].text : ''
          }
        }))
      } else {
        setOutputBuffers((prev) => {
          const existing = prev[evt.stackId]
          if (!existing) return prev
          return {
            ...prev,
            [evt.stackId]: {
              ...existing,
              running: false,
              error: evt.error
            }
          }
        })
        void refetch()
      }
    })

    return () => {
      unsubOutput()
      unsubOp()
    }
  }, [refetch])

  // Auto-scroll open output panels
  useEffect(() => {
    for (const [stackId, isOpen] of Object.entries(openOutputs)) {
      if (isOpen) {
        const el = outputRefs.current[stackId]
        if (el) {
          el.scrollTop = el.scrollHeight
        }
      }
    }
  }, [outputBuffers, openOutputs])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return stacks.filter((s) => {
      const isRunning = s.status === 'running' || s.status === 'partial'
      if (filter === 'running' && !isRunning) return false
      if (filter === 'stopped' && isRunning) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        (s.composeFilePath?.toLowerCase().includes(q) ?? false) ||
        s.services.some(
          (svc) => svc.serviceName.toLowerCase().includes(q) || svc.image.toLowerCase().includes(q)
        )
      )
    })
  }, [stacks, search, filter])

  const toggleOutput = async (stackId: string): Promise<void> => {
    const nextOpen = !openOutputs[stackId]
    setOpenOutputs((prev) => ({ ...prev, [stackId]: nextOpen }))
    if (nextOpen && !outputBuffers[stackId]) {
      try {
        const buf = await window.harbor.getStackOutput(stackId)
        setOutputBuffers((prev) => ({ ...prev, [stackId]: buf }))
      } catch {
        // ignore
      }
    }
  }

  const runAction = async (
    stack: StackSummary,
    label: string,
    fn: () => Promise<void>
  ): Promise<void> => {
    setOpenOutputs((prev) => ({ ...prev, [stack.id]: true }))
    try {
      await fn()
      await refetch()
      addToast({ title: `${stack.name}: ${label}`, variant: 'success' })
    } catch (err) {
      await refetch()
      if (isTaskCancelledError(err)) {
        addToast({
          title: `${stack.name}: Cancelled`,
          variant: 'info'
        })
        return
      }
      addToast({
        title: `${stack.name}: ${label} failed`,
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleToggleAutoStart = async (stack: StackSummary): Promise<void> => {
    try {
      await window.harbor.updateStack(stack.id, { autoStart: !stack.autoStart })
      await refetch()
      addToast({
        title: !stack.autoStart ? 'Auto-launch enabled' : 'Auto-launch disabled',
        description: stack.name,
        variant: 'info'
      })
    } catch (err) {
      addToast({
        title: 'Failed to update auto-launch',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handlePickFile = async (kind: 'compose' | 'env'): Promise<void> => {
    const picked = await window.harbor.pickStackFile(kind)
    if (!picked) return
    if (kind === 'compose') {
      setComposeFilePath(picked.filePath)
      if (!stackName.trim() || stackName === STACK_TEMPLATES.nginx.name) {
        setStackName(picked.suggestedName)
      }
    } else {
      setEnvFilePath(picked.filePath)
    }
  }

  const handleCreate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const shouldLaunch = launchNow
    setSubmitting(true)
    try {
      const created = await window.harbor.createStack({
        name: stackName,
        sourceType,
        composeYaml: sourceType === 'inline' ? composeYaml : undefined,
        envContent: sourceType === 'inline' ? envContent : undefined,
        composeFilePath: sourceType === 'file' ? composeFilePath : undefined,
        envFilePath: sourceType === 'file' && envFilePath.trim() ? envFilePath.trim() : undefined,
        autoStart,
        launchNow: false
      })
      setAddOpen(false)
      if (shouldLaunch) {
        setOpenOutputs((prev) => ({ ...prev, [created.id]: true }))
      }
      await refetch()
      addToast({
        title: shouldLaunch ? 'Stack added & launching' : 'Stack saved',
        description: created.name,
        variant: 'success'
      })
      if (shouldLaunch) {
        void runAction(created, 'Launched', () => window.harbor.upStack(created.id))
      }
    } catch (err) {
      addToast({
        title: 'Could not create stack',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSubmitting(false)
    }
  }

  const openEditModal = async (stack: StackSummary): Promise<void> => {
    try {
      const files = await window.harbor.getStackFiles(stack.id)
      setEditStack(stack)
      setEditFiles(files)
      setEditYaml(files.composeYaml)
      setEditEnv(files.envContent)
      setEditFilePath(files.composeFilePath ?? '')
      setEditEnvFilePath(files.envFilePath ?? '')
      setEditAutoStart(stack.autoStart)
      setEnvRevealed(false)
      setComposeRevealed(false)
    } catch (err) {
      addToast({
        title: 'Could not load stack files',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleSaveEdit = async (redeploy: boolean): Promise<void> => {
    if (!editStack) return
    setSubmitting(true)
    try {
      await window.harbor.updateStack(editStack.id, {
        composeYaml: editFiles?.editable ? editYaml : undefined,
        envContent: editStack.sourceType === 'inline' ? editEnv : undefined,
        composeFilePath: editStack.sourceType === 'file' ? editFilePath : undefined,
        envFilePath: editStack.sourceType === 'file' ? editEnvFilePath || undefined : undefined,
        autoStart: editAutoStart,
        redeploy
      })
      if (redeploy) {
        setOpenOutputs((prev) => ({ ...prev, [editStack.id]: true }))
      }
      setEditStack(null)
      await refetch()
      addToast({
        title: redeploy ? 'Stack updated & redeploying' : 'Stack updated',
        description: editStack.name,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleAdopt = async (stack: StackSummary): Promise<void> => {
    if (!stack.composeFilePath) return
    try {
      await window.harbor.createStack({
        name: stack.name,
        sourceType: 'file',
        composeFilePath: stack.composeFilePath,
        autoStart: false,
        launchNow: false
      })
      await refetch()
      addToast({
        title: 'Stack adopted',
        description: `${stack.name} is now managed by Dockyard`,
        variant: 'success'
      })
    } catch (err) {
      addToast({
        title: 'Adopt failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const sanitizedPreview = previewProjectName(stackName)
  const filteredIds = useMemo(() => filtered.map((s) => s.id), [filtered])
  const selectedManagedCount = useMemo(
    () => stacks.filter((s) => selected.has(s.id) && s.managed).length,
    [stacks, selected]
  )

  const handleBulkStackAction = async (
    action: 'start' | 'stop' | 'restart' | 'up' | 'down' | 'delete'
  ): Promise<void> => {
    const targets = stacks.filter((s) => selected.has(s.id))
    if (targets.length === 0) return
    setBulkBusy(true)
    let succeeded = 0
    let failed = 0
    try {
      await Promise.all(
        targets.map(async (stack) => {
          try {
            if (action === 'start') {
              await window.harbor.startStack(stack.id)
            } else if (action === 'stop') {
              await window.harbor.stopStack(stack.id)
            } else if (action === 'restart') {
              await window.harbor.restartStack(stack.id)
            } else if (action === 'up') {
              await window.harbor.upStack(stack.id)
            } else if (action === 'down') {
              await window.harbor.downStack(stack.id, { removeVolumes: false })
            } else if (action === 'delete') {
              if (!stack.managed) return
              await window.harbor.deleteStack({ id: stack.id, downFirst: true, removeVolumes: false })
            }
            succeeded++
          } catch {
            failed++
          }
        })
      )
      await refetch()
      clear()
      addToast({
        title: `Bulk stack ${action} complete`,
        description:
          failed > 0 ? `${succeeded} succeeded, ${failed} failed` : `${succeeded} stack(s) updated`,
        variant: failed > 0 ? 'warning' : 'success'
      })
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <div className="p-6 space-y-5 dockyard-page-container">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-primary">Stacks</h1>
          <p className="text-xs text-secondary">
            Add, launch, and auto-start Docker Compose stacks across Windows and WSL2.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter stacks..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-surface border border-border text-primary placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-accent/40 w-48"
            />
          </div>

          <div className="flex rounded-lg bg-surface border border-border p-0.5 text-xs">
            {(['all', 'running', 'stopped'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                  filter === f
                    ? 'bg-accent-soft text-accent font-medium'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-surface border border-border text-secondary hover:text-primary cursor-pointer select-none">
              <SelectCheckbox
                checked={isAllSelected(filteredIds)}
                indeterminate={isIndeterminate(filteredIds)}
                onChange={() => toggleMany(filteredIds)}
                ariaLabel="Select all stacks"
              />
              Select all
            </label>
          )}

          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setSourceType('inline')
              setStackName(STACK_TEMPLATES.nginx.name)
              setComposeYaml(STACK_TEMPLATES.nginx.yaml)
              setEnvContent(STACK_TEMPLATES.nginx.env)
              setComposeFilePath('')
              setEnvFilePath('')
              setLaunchNow(true)
              setAutoStart(false)
              setAddOpen(true)
            }}
          >
            <Plus className="w-3.5 h-3.5" />
            Add Stack
          </Button>
        </div>
      </div>

      <BulkActionBar count={selectedCount} itemLabel="stack" onClear={clear}>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkStackAction('up')}>
          <Play className="w-3.5 h-3.5 text-accent" />
          Up
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkStackAction('start')}>
          <Play className="w-3.5 h-3.5 text-success" />
          Start
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkStackAction('stop')}>
          <Square className="w-3.5 h-3.5 text-warning" />
          Stop
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkStackAction('restart')}>
          <RotateCw className="w-3.5 h-3.5" />
          Restart
        </Button>
        <Button size="sm" variant="secondary" disabled={bulkBusy} onClick={() => handleBulkStackAction('down')}>
          <Power className="w-3.5 h-3.5 text-danger" />
          Down
        </Button>
        {selectedManagedCount > 0 && (
          <Button size="sm" variant="danger" disabled={bulkBusy} onClick={() => handleBulkStackAction('delete')}>
            <Trash2 className="w-3.5 h-3.5" />
            Delete ({selectedManagedCount})
          </Button>
        )}
      </BulkActionBar>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Blocks className="w-6 h-6" />}
          title="No stacks found"
          description={
            stacks.length === 0
              ? 'Add a Docker Compose stack from YAML or link an existing compose file to launch and manage it here.'
              : 'No stacks match your current search or filter.'
          }
          action={
            stacks.length === 0 ? (
              <Button variant="primary" onClick={() => setAddOpen(true)}>
                <Plus className="w-4 h-4" />
                Add Stack
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((stack) => {
            const isCollapsed = collapsedStacks[stack.id] ?? false
            const isDeploying = stack.status === 'deploying'
            const isOutputOpen = openOutputs[stack.id] ?? false
            const outputBuf = outputBuffers[stack.id]

            return (
              <div
                key={stack.id}
                className={`rounded-xl bg-surface border overflow-hidden ${
                  isSelected(stack.id) ? 'border-accent/60' : 'border-border'
                }`}
              >
                {/* Stack Header */}
                <div className="px-4 py-3 bg-sidebar/40 border-b border-border flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SelectCheckbox
                        checked={isSelected(stack.id)}
                        onChange={() => toggle(stack.id)}
                        ariaLabel={`Select ${stack.name}`}
                      />
                      <button
                        onClick={() =>
                          setCollapsedStacks((s) => ({ ...s, [stack.id]: !isCollapsed }))
                        }
                        className="p-0.5 rounded hover:bg-elevated text-secondary hover:text-primary"
                        aria-label="Toggle services"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                      <Blocks className="w-4 h-4 text-accent shrink-0" />
                      <span className="text-sm font-semibold text-primary truncate">
                        {stack.name}
                      </span>
                      <Badge variant={statusBadgeVariant(stack.status)}>
                        {isDeploying && <PulsingDot size="xs" />}
                        {statusLabel(stack)}
                      </Badge>
                      <Badge variant={stack.managed ? 'accent' : 'muted'}>
                        {stack.managed
                          ? stack.sourceType === 'inline'
                            ? 'Inline YAML'
                            : 'Linked File'
                          : 'Discovered'}
                      </Badge>
                      <span className="text-xs text-secondary font-mono">
                        {stack.runningCount}/{stack.totalCount} services
                      </span>

                      {stack.managed && (
                        <button
                          onClick={() => handleToggleAutoStart(stack)}
                          title="Auto-launch when Dockyard connects"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-full border transition-colors ${
                            stack.autoStart
                              ? 'bg-accent-soft text-accent border-accent/30 font-medium'
                              : 'bg-elevated/60 text-secondary border-border hover:text-primary'
                          }`}
                        >
                          <Zap className="w-3 h-3" />
                          Auto-launch {stack.autoStart ? 'On' : 'Off'}
                        </button>
                      )}
                    </div>

                    {stack.composeFilePath && (
                      <div className="text-[11px] text-secondary font-mono truncate mt-1 pl-6">
                        {stack.composeFilePath}
                      </div>
                    )}
                  </div>

                  {/* Stack Action Toolbar */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isDeploying && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void window.harbor.cancelStackOp(stack.id)}
                        title="Cancel running stack operation"
                      >
                        <X className="w-3 h-3" />
                        Cancel
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openLogs({ stack: stack.name })}
                      title="View merged logs for this stack"
                    >
                      <ScrollText className="w-3 h-3 text-accent" />
                      Logs
                    </Button>
                    {(stack.managed || stack.composeFilePath) && (
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={isDeploying}
                        onClick={() =>
                          runAction(stack, 'Launched', () => window.harbor.upStack(stack.id))
                        }
                        title="docker compose up -d"
                      >
                        <Play className="w-3 h-3" />
                        Up
                      </Button>
                    )}

                    {stack.runningCount > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isDeploying}
                        onClick={() =>
                          runAction(stack, 'Stopped', () => window.harbor.stopStack(stack.id))
                        }
                        title="Stop services"
                      >
                        <Square className="w-3 h-3" />
                        Stop
                      </Button>
                    )}

                    {stack.totalCount > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isDeploying}
                        onClick={() =>
                          runAction(stack, 'Restarted', () => window.harbor.restartStack(stack.id))
                        }
                        title="Restart services"
                      >
                        <RotateCw className="w-3 h-3" />
                      </Button>
                    )}

                    {(stack.managed || stack.composeFilePath) && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isDeploying}
                          onClick={() =>
                            runAction(stack, 'Pulled images', () => window.harbor.pullStack(stack.id))
                          }
                          title="Pull latest images"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isDeploying}
                          onClick={() => {
                            setDownRemoveVolumes(false)
                            setDownTarget(stack)
                          }}
                          title="docker compose down"
                        >
                          <Power className="w-3.5 h-3.5 text-warning" />
                        </Button>
                      </>
                    )}

                    <Button
                      size="sm"
                      variant={isOutputOpen ? 'secondary' : 'ghost'}
                      onClick={() => toggleOutput(stack.id)}
                      title="Toggle Compose output"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                    </Button>

                    {stack.managed ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isDeploying}
                          onClick={() => openEditModal(stack)}
                          title="Edit stack"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={isDeploying}
                          onClick={() => {
                            setDeleteDownFirst(stack.totalCount > 0)
                            setDeleteRemoveVolumes(false)
                            setDeleteTarget(stack)
                          }}
                          title="Delete stack"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-danger" />
                        </Button>
                      </>
                    ) : (
                      stack.composeFilePath && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleAdopt(stack)}
                          title="Adopt into Dockyard managed stacks"
                        >
                          <Plus className="w-3 h-3" />
                          Adopt
                        </Button>
                      )
                    )}
                  </div>
                </div>

                {/* Error Banner */}
                {stack.lastError && !isDeploying && (
                  <div className="px-4 py-2 bg-danger-soft/60 border-b border-danger/20 text-xs text-danger flex items-center justify-between gap-2">
                    <span className="truncate">{stack.lastError}</span>
                    {!isOutputOpen && (
                      <button
                        onClick={() => toggleOutput(stack.id)}
                        className="underline shrink-0 font-medium"
                      >
                        View output
                      </button>
                    )}
                  </div>
                )}

                {/* Collapsible Compose Output */}
                {isOutputOpen && (
                  <div className="border-b border-border bg-base/80">
                    <div className="px-4 py-1.5 flex items-center justify-between border-b border-border/60 text-[11px] text-secondary">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Terminal className="w-3 h-3 text-accent" />
                        Compose Output
                        {outputBuf?.running && <PulsingDot size="xs" />}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            setOutputBuffers((prev) => ({
                              ...prev,
                              [stack.id]: {
                                stackId: stack.id,
                                running: Boolean(prev[stack.id]?.running),
                                text: ''
                              }
                            }))
                          }
                          className="hover:text-primary"
                        >
                          Clear
                        </button>
                        <button
                          onClick={() => setOpenOutputs((prev) => ({ ...prev, [stack.id]: false }))}
                          className="hover:text-primary"
                        >
                          Hide
                        </button>
                      </div>
                    </div>
                    <pre
                      ref={(el) => {
                        outputRefs.current[stack.id] = el
                      }}
                      className="p-3 text-[11px] font-mono text-primary/90 whitespace-pre-wrap break-all max-h-56 overflow-y-auto"
                    >
                      {outputBuf?.text || 'No output yet for this session.'}
                    </pre>
                  </div>
                )}

                {/* Services List */}
                {!isCollapsed && (
                  <div className="divide-y divide-border">
                    {stack.services.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-secondary">
                        No containers deployed yet. Click <span className="text-primary font-medium">Up</span> to launch this stack.
                      </div>
                    ) : (
                      stack.services.map((svc) => {
                        const isRunning = svc.state === 'running'
                        const publicPorts = svc.ports.filter((p) => p.publicPort)

                        return (
                          <div
                            key={svc.containerId}
                            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 hover:bg-elevated/35 transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    isRunning ? 'bg-success' : 'bg-muted'
                                  }`}
                                />
                                <button
                                  onClick={() => openContainerDetail(svc.containerId, 'logs')}
                                  className="text-sm font-medium text-primary hover:text-accent truncate transition-colors"
                                >
                                  {svc.serviceName}
                                </button>
                                <span className="text-[11px] font-mono text-secondary truncate">
                                  ({svc.name})
                                </span>
                                <Badge variant={isRunning ? 'success' : 'muted'}>
                                  {svc.state}
                                </Badge>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 mt-1 pl-4 text-xs text-secondary">
                                <span className="font-mono truncate max-w-xs">{svc.image}</span>
                                <span>{svc.status}</span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {publicPorts.slice(0, 3).map((p, idx) => (
                                <button
                                  key={`${p.publicPort}-${p.privatePort}-${idx}`}
                                  onClick={() =>
                                    window.harbor.openExternal(`http://localhost:${p.publicPort}`)
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated border border-border text-[11px] font-mono text-accent hover:border-accent/50"
                                  title="Open in browser"
                                >
                                  {p.publicPort}:{p.privatePort}
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </button>
                              ))}

                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => openContainerDetail(svc.containerId, 'logs')}
                                title="View container logs"
                              >
                                Logs
                              </Button>
                              {isRunning && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openContainerDetail(svc.containerId, 'terminal')}
                                  title="Open shell"
                                >
                                  <Terminal className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Add Stack Modal */}
      <Modal
        open={addOpen}
        title="Add Docker Compose Stack"
        onClose={() => !submitting && setAddOpen(false)}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="flex rounded-lg bg-elevated border border-border p-1 text-xs w-fit">
            <button
              type="button"
              onClick={() => setSourceType('inline')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                sourceType === 'inline'
                  ? 'bg-accent-soft text-accent font-medium'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Compose YAML
            </button>
            <button
              type="button"
              onClick={() => setSourceType('file')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md transition-colors ${
                sourceType === 'file'
                  ? 'bg-accent-soft text-accent font-medium'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              From Compose File
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Stack Name</label>
            <input
              value={stackName}
              onChange={(e) => setStackName(e.target.value)}
              placeholder="my-stack"
              required
              className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
            />
            {stackName.trim() && sanitizedPreview && sanitizedPreview !== stackName && (
              <p className="text-[11px] text-secondary mt-1">
                Docker Compose project name: <span className="font-mono text-primary">{sanitizedPreview}</span>
              </p>
            )}
          </div>

          {sourceType === 'inline' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-secondary">compose.yaml</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-secondary">Templates:</span>
                  {Object.entries(STACK_TEMPLATES).map(([key, tpl]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (tpl.name) setStackName(tpl.name)
                        setComposeYaml(tpl.yaml)
                        setEnvContent(tpl.env)
                      }}
                      className="px-2 py-0.5 text-[11px] rounded-md bg-elevated hover:bg-border/60 text-secondary hover:text-primary border border-border"
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                value={composeYaml}
                onChange={(e) => setComposeYaml(e.target.value)}
                rows={12}
                spellCheck={false}
                required
                className="w-full p-3 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
              />

              <div>
                <button
                  type="button"
                  onClick={() => setShowEnvEditor((v) => !v)}
                  className="text-xs text-accent hover:underline font-medium"
                >
                  {showEnvEditor ? 'Hide .env variables' : '+ Add .env variables (optional)'}
                </button>
                {showEnvEditor && (
                  <textarea
                    value={envContent}
                    onChange={(e) => setEnvContent(e.target.value)}
                    rows={4}
                    spellCheck={false}
                    placeholder="KEY=VALUE"
                    className="mt-2 w-full p-3 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-secondary mb-1">
                  Compose File Path (docker-compose.yml / compose.yaml)
                </label>
                <div className="flex gap-2">
                  <input
                    value={composeFilePath}
                    onChange={(e) => setComposeFilePath(e.target.value)}
                    placeholder="C:\Projects\app\docker-compose.yml or /home/user/app/compose.yaml"
                    required
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
                  />
                  <Button type="button" variant="secondary" size="sm" onClick={() => handlePickFile('compose')}>
                    Browse...
                  </Button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-secondary mb-1">
                  Optional .env File Path
                </label>
                <div className="flex gap-2">
                  <input
                    value={envFilePath}
                    onChange={(e) => setEnvFilePath(e.target.value)}
                    placeholder="Leave empty to use .env in compose directory"
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
                  />
                  <Button type="button" variant="secondary" size="sm" onClick={() => handlePickFile('env')}>
                    Browse...
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={launchNow}
                onChange={(e) => setLaunchNow(e.target.checked)}
                className="rounded border-border"
              />
              Launch stack immediately (<span className="font-mono text-secondary">docker compose up -d</span>)
            </label>
            <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
                className="rounded border-border"
              />
              Auto-launch when Dockyard connects to Docker Engine
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => setAddOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting && <PulsingDot size="sm" />}
              {launchNow ? 'Add & Launch Stack' : 'Save Stack'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Stack Modal */}
      <Modal
        open={Boolean(editStack)}
        title={`Edit Stack: ${editStack?.name ?? ''}`}
        onClose={() => !submitting && setEditStack(null)}
        maxWidth="max-w-3xl"
      >
        {editStack && (
          <div className="space-y-4">
            {editStack.sourceType === 'file' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium text-secondary">Compose File Path</label>
                <input
                  value={editFilePath}
                  onChange={(e) => setEditFilePath(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-base border border-border text-primary"
                />
                <label className="block text-xs font-medium text-secondary">Env File Path (optional)</label>
                <input
                  value={editEnvFilePath}
                  onChange={(e) => setEditEnvFilePath(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-base border border-border text-primary"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-medium text-secondary">compose.yaml</span>
                {!editFiles?.editable && (
                  <div className="flex items-center gap-2">
                    {maskSecrets && redactText(editYaml).count > 0 && (
                      <button
                        type="button"
                        onClick={() => setComposeRevealed((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
                      >
                        {composeRevealed ? (
                          <>
                            <EyeOff className="w-3 h-3" />
                            Mask secrets
                          </>
                        ) : (
                          <>
                            <Eye className="w-3 h-3" />
                            Reveal secrets
                          </>
                        )}
                      </button>
                    )}
                    <span className="text-[11px] text-warning">Read-only preview (WSL-native path)</span>
                  </div>
                )}
              </div>
              <textarea
                value={
                  !editFiles?.editable && maskSecrets && !composeRevealed
                    ? redactText(editYaml).text
                    : editYaml
                }
                onChange={(e) => setEditYaml(e.target.value)}
                readOnly={!editFiles?.editable}
                rows={12}
                spellCheck={false}
                className="w-full p-3 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
              />
            </div>

            {editStack.sourceType === 'inline' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2">
                    <label className="block text-xs font-medium text-secondary">.env</label>
                    {maskSecrets && editEnv.trim().length > 0 && !envRevealed && (
                      <Badge variant="accent">
                        <Shield className="w-2.5 h-2.5" />
                        Secrets masked
                      </Badge>
                    )}
                  </div>
                  {maskSecrets && editEnv.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEnvRevealed((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-accent hover:underline font-medium"
                    >
                      {envRevealed ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          Hide .env
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          Reveal &amp; Edit .env
                        </>
                      )}
                    </button>
                  )}
                </div>
                {maskSecrets && editEnv.trim().length > 0 && !envRevealed ? (
                  <pre className="w-full p-3 text-xs font-mono rounded-lg bg-base border border-border text-primary/90 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                    {redactEnvFileContent(editEnv).text}
                  </pre>
                ) : (
                  <textarea
                    value={editEnv}
                    onChange={(e) => setEditEnv(e.target.value)}
                    rows={4}
                    spellCheck={false}
                    placeholder="KEY=VALUE"
                    className="w-full p-3 text-xs font-mono rounded-lg bg-base border border-border text-primary focus:outline-none focus:ring-2 focus:ring-accent/40"
                  />
                )}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={editAutoStart}
                onChange={(e) => setEditAutoStart(e.target.checked)}
              />
              Auto-launch when Dockyard connects
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <Button variant="secondary" disabled={submitting} onClick={() => setEditStack(null)}>
                Cancel
              </Button>
              <Button variant="secondary" disabled={submitting} onClick={() => handleSaveEdit(false)}>
                Save
              </Button>
              <Button variant="primary" disabled={submitting} onClick={() => handleSaveEdit(true)}>
                {submitting && <PulsingDot size="sm" />}
                Save & Redeploy
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Down Confirmation Modal */}
      <Modal
        open={Boolean(downTarget)}
        title={`Tear down "${downTarget?.name ?? ''}"?`}
        onClose={() => setDownTarget(null)}
        maxWidth="max-w-md"
      >
        {downTarget && (
          <div className="space-y-4">
            <p className="text-xs text-secondary">
              This will stop and remove all containers and networks created by{' '}
              <span className="font-mono text-primary">{downTarget.name}</span>.
            </p>
            <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={downRemoveVolumes}
                onChange={(e) => setDownRemoveVolumes(e.target.checked)}
              />
              Also remove named volumes (<span className="font-mono text-danger">-v</span>)
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setDownTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const target = downTarget
                  const removeVols = downRemoveVolumes
                  setDownTarget(null)
                  void runAction(target, 'Torn down', () =>
                    window.harbor.downStack(target.id, { removeVolumes: removeVols })
                  )
                }}
              >
                Run Down
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title={`Delete stack "${deleteTarget?.name ?? ''}"?`}
        onClose={() => setDeleteTarget(null)}
        maxWidth="max-w-md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-xs text-secondary">
              {deleteTarget.sourceType === 'inline'
                ? 'This removes the stack and its Dockyard-managed compose.yaml / .env files.'
                : 'This unregisters the stack from Dockyard. Your external compose file on disk will not be deleted.'}
            </p>
            <label className="flex items-center gap-2 text-xs text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={deleteDownFirst}
                onChange={(e) => setDeleteDownFirst(e.target.checked)}
              />
              Tear down running stack first (<span className="font-mono">docker compose down</span>)
            </label>
            {deleteDownFirst && (
              <label className="flex items-center gap-2 text-xs text-primary cursor-pointer pl-5">
                <input
                  type="checkbox"
                  checked={deleteRemoveVolumes}
                  onChange={(e) => setDeleteRemoveVolumes(e.target.checked)}
                />
                Remove named volumes (<span className="font-mono text-danger">-v</span>)
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  const target = deleteTarget
                  const downFirst = deleteDownFirst
                  const removeVolumes = deleteRemoveVolumes
                  setDeleteTarget(null)
                  try {
                    await window.harbor.deleteStack({
                      id: target.id,
                      downFirst,
                      removeVolumes
                    })
                    await refetch()
                    addToast({
                      title: 'Stack deleted',
                      description: target.name,
                      variant: 'success'
                    })
                  } catch (err) {
                    addToast({
                      title: 'Delete failed',
                      description: err instanceof Error ? err.message : String(err),
                      variant: 'danger'
                    })
                  }
                }}
              >
                Delete Stack
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
