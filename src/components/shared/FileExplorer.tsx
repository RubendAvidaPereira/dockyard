import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  File,
  FileCode2,
  Folder,
  FolderPlus,
  HardDrive,
  Link2,
  RefreshCw,
  Save,
  Search,
  Shield,
  Terminal,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { isEnvFilePath, redactEnvFileContent, redactText } from '@/domain/redaction'
import type {
  ContainerMount,
  FsEntry,
  FsListResult,
  FsReadFileResult,
  FsWriteFileRequest
} from '@/domain/types'
import { useAppStore } from '@/app/store/appStore'
import { useSettings } from '@/hooks/useDockerQueries'
import { formatBytes } from '@/utils/format'
import {
  compareNumbers,
  compareStrings,
  sortRows,
  toggleSort,
  type SortDirection,
  type SortState
} from '@/utils/tableSort'
import { Badge, Button, Modal, PulsingDot } from '@/components/ui'
import { SortableHeader } from '@/components/ui/SortableHeader'

type FileSortKey = 'name' | 'size' | 'mode'

const FILE_DEFAULT_SORT_DIR: Record<FileSortKey, SortDirection> = {
  name: 'asc',
  size: 'desc',
  mode: 'asc'
}

const FILE_COMPARATORS: Record<FileSortKey, (a: FsEntry, b: FsEntry) => number> = {
  name: (a, b) => compareStrings(a.name, b.name),
  size: (a, b) => compareNumbers(a.size, b.size) || compareStrings(a.name, b.name),
  mode: (a, b) => compareStrings(a.mode, b.mode) || compareStrings(a.name, b.name)
}

export interface FileExplorerProps {
  rootLabel: string
  initialPath?: string
  resetKey?: string
  loadingHint?: string
  onList: (path: string) => Promise<FsListResult>
  onRead: (path: string) => Promise<FsReadFileResult>
  onWrite: (req: FsWriteFileRequest) => Promise<void>
  onDelete: (path: string) => Promise<void>
  onMkdir: (path: string) => Promise<void>
  onRename: (oldPath: string, newPath: string) => Promise<void>
  onDownload: (entry: FsEntry) => Promise<void>
  onUpload: (dirPath: string) => Promise<void>
  onOpenTerminal?: (dirPath: string) => void
  mountBadges?: Map<string, ContainerMount>
  onClickMount?: (mount: ContainerMount) => void
}

function joinPosix(dir: string, name: string): string {
  return dir === '/' ? `/${name}` : `${dir}/${name}`
}

function parentPosix(p: string): string {
  if (p === '/' || !p) return '/'
  const idx = p.lastIndexOf('/')
  return idx <= 0 ? '/' : p.slice(0, idx)
}

function isImagePath(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg)$/i.test(filePath)
}

function mimeFromPath(filePath: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  return 'application/octet-stream'
}

export const FileExplorer: React.FC<FileExplorerProps> = ({
  rootLabel,
  initialPath = '/',
  resetKey,
  loadingHint,
  onList,
  onRead,
  onWrite,
  onDelete,
  onMkdir,
  onRename,
  onDownload,
  onUpload,
  onOpenTerminal,
  mountBadges,
  onClickMount
}) => {
  const { addToast } = useAppStore()
  const { data: settings } = useSettings()
  const maskSecrets = settings?.redactSecretsInUi ?? true

  const [currentPath, setCurrentPath] = useState(initialPath || '/')
  const [pathInput, setPathInput] = useState(initialPath || '/')
  const [listResult, setListResult] = useState<FsListResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<SortState<FileSortKey> | null>(null)

  const [selectedEntry, setSelectedEntry] = useState<FsEntry | null>(null)
  const [fileData, setFileData] = useState<FsReadFileResult | null>(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [editing, setEditing] = useState(false)
  const [revealSecrets, setRevealSecrets] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [renameTarget, setRenameTarget] = useState<FsEntry | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<FsEntry | null>(null)

  const onListRef = useRef(onList)
  onListRef.current = onList
  const loadReqIdRef = useRef(0)

  const loadDirectory = useCallback(async (targetPath: string) => {
    const reqId = ++loadReqIdRef.current
    const normalized = targetPath.trim() || '/'
    setLoading(true)
    setError(null)
    try {
      const res = await onListRef.current(normalized)
      if (reqId !== loadReqIdRef.current) return
      setCurrentPath(res.path)
      setPathInput(res.path)
      setListResult(res)
    } catch (err) {
      if (reqId !== loadReqIdRef.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (reqId === loadReqIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    setSelectedEntry(null)
    setFileData(null)
    setEditing(false)
    setListResult(null)
    void loadDirectory(initialPath || '/')
  }, [initialPath, resetKey, loadDirectory])

  const openFilePreview = useCallback(
    async (entry: FsEntry) => {
      setSelectedEntry(entry)
      setEditing(false)
      setRevealSecrets(false)
      setFileLoading(true)
      setFileData(null)
      try {
        const res = await onRead(entry.path)
        setFileData(res)
        setDraft(res.isBinary ? '' : res.content)
      } catch (err) {
        addToast({
          title: 'Cannot read file',
          description: err instanceof Error ? err.message : String(err),
          variant: 'danger'
        })
      } finally {
        setFileLoading(false)
      }
    },
    [onRead, addToast]
  )

  const handleEntryClick = (entry: FsEntry): void => {
    if (entry.type === 'dir') {
      setSelectedEntry(null)
      setFileData(null)
      setEditing(false)
      void loadDirectory(entry.path)
      return
    }
    void openFilePreview(entry)
  }

  const handleSaveFile = useCallback(async () => {
    if (!selectedEntry) return
    setSaving(true)
    try {
      await onWrite({ path: selectedEntry.path, content: draft, encoding: 'utf8' })
      addToast({ title: 'File saved', description: selectedEntry.path, variant: 'success' })
      setEditing(false)
      await openFilePreview(selectedEntry)
      await loadDirectory(currentPath)
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    } finally {
      setSaving(false)
    }
  }, [selectedEntry, draft, onWrite, addToast, openFilePreview, loadDirectory, currentPath])

  useEffect(() => {
    if (!editing) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void handleSaveFile()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editing, handleSaveFile])

  const handleCreateFolder = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const clean = newFolderName.trim().replace(/^\/+|\/+$/g, '')
    if (!clean) return
    try {
      await onMkdir(joinPosix(currentPath, clean))
      setMkdirOpen(false)
      setNewFolderName('')
      await loadDirectory(currentPath)
      addToast({ title: 'Folder created', description: clean, variant: 'success' })
    } catch (err) {
      addToast({
        title: 'Create folder failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleRenameSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!renameTarget) return
    const clean = renameValue.trim().replace(/^\/+|\/+$/g, '')
    if (!clean || clean === renameTarget.name) {
      setRenameTarget(null)
      return
    }
    const nextPath = joinPosix(parentPosix(renameTarget.path), clean)
    try {
      await onRename(renameTarget.path, nextPath)
      setRenameTarget(null)
      if (selectedEntry?.path === renameTarget.path) {
        setSelectedEntry(null)
        setFileData(null)
      }
      await loadDirectory(currentPath)
      addToast({ title: 'Renamed', description: clean, variant: 'success' })
    } catch (err) {
      addToast({
        title: 'Rename failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const handleDeleteConfirm = async (): Promise<void> => {
    if (!deleteTarget) return
    try {
      await onDelete(deleteTarget.path)
      if (selectedEntry?.path === deleteTarget.path) {
        setSelectedEntry(null)
        setFileData(null)
      }
      setDeleteTarget(null)
      await loadDirectory(currentPath)
      addToast({ title: 'Deleted', description: deleteTarget.name, variant: 'success' })
    } catch (err) {
      addToast({
        title: 'Delete failed',
        description: err instanceof Error ? err.message : String(err),
        variant: 'danger'
      })
    }
  }

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean)
    return parts.map((part, idx) => ({
      label: part,
      path: '/' + parts.slice(0, idx + 1).join('/')
    }))
  }, [currentPath])

  const filteredEntries = useMemo(() => {
    const entries = listResult?.entries ?? []
    const q = filter.trim().toLowerCase()
    const base = !q ? entries : entries.filter((e) => e.name.toLowerCase().includes(q))
    return sortRows(base, sort, FILE_COMPARATORS)
  }, [listResult, filter, sort])

  const handleSort = (key: FileSortKey): void => {
    setSort((prev) => toggleSort(prev, key, FILE_DEFAULT_SORT_DIR[key]))
  }

  const redactedPreview = useMemo(() => {
    if (!fileData || fileData.isBinary) {
      return { text: '', count: 0 }
    }
    return isEnvFilePath(fileData.path)
      ? redactEnvFileContent(fileData.content)
      : redactText(fileData.content)
  }, [fileData])

  const isPreviewMasked = Boolean(
    fileData && !fileData.isBinary && !editing && maskSecrets && !revealSecrets && redactedPreview.count > 0
  )
  const previewText = fileData ? (isPreviewMasked ? redactedPreview.text : fileData.content) : ''

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="px-4 py-2.5 bg-sidebar/40 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={currentPath === '/'}
            onClick={() => void loadDirectory(parentPosix(currentPath))}
            title="Up one level"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </Button>
          <div className="flex items-center gap-1 text-xs font-mono overflow-x-auto max-w-md px-2 py-1 rounded-lg bg-base border border-border">
            <button
              onClick={() => void loadDirectory('/')}
              className="text-accent hover:underline shrink-0"
            >
              {rootLabel}
            </button>
            {breadcrumbs.map((b) => (
              <React.Fragment key={b.path}>
                <ChevronRight className="w-3 h-3 text-secondary shrink-0" />
                <button
                  onClick={() => void loadDirectory(b.path)}
                  className="text-primary hover:text-accent truncate max-w-[140px]"
                >
                  {b.label}
                </button>
              </React.Fragment>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              void loadDirectory(pathInput)
            }}
            className="hidden xl:flex items-center"
          >
            <input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/path/to/dir"
              className="px-2.5 py-1 text-xs font-mono rounded-lg bg-base border border-border text-primary w-48 focus:outline-none focus:ring-1 focus:ring-accent"
            />
          </form>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter..."
              className="pl-7 pr-2.5 py-1 text-xs rounded-lg bg-base border border-border text-primary placeholder:text-secondary focus:outline-none w-36"
            />
          </div>
          <Button size="sm" variant="ghost" onClick={() => void loadDirectory(currentPath)} title="Refresh">
            {loading ? <PulsingDot size="sm" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setMkdirOpen(true)}>
            <FolderPlus className="w-3.5 h-3.5" />
            New Folder
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              await onUpload(currentPath)
              await loadDirectory(currentPath)
            }}
          >
            <Upload className="w-3.5 h-3.5" />
            Upload
          </Button>
          {onOpenTerminal && (
            <Button size="sm" variant="primary" onClick={() => onOpenTerminal(currentPath)}>
              <Terminal className="w-3.5 h-3.5" />
              Terminal Here
            </Button>
          )}
        </div>
      </div>

      {listResult?.note && (
        <div className="px-4 py-2 bg-warning-soft/50 border-b border-warning/25 text-xs text-warning flex items-center justify-between">
          <span>{listResult.note}</span>
        </div>
      )}

      {/* Split View */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Directory Listing */}
        <div
          className={`${
            selectedEntry ? 'w-1/2 border-r border-border' : 'w-full'
          } overflow-y-auto bg-base`}
        >
          {loading && !listResult ? (
            <div className="p-6 text-xs text-secondary">
              {loadingHint || `Loading ${currentPath}...`}
            </div>
          ) : error ? (
            <div className="p-6 text-xs text-danger space-y-2">
              <div>{error}</div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => void loadDirectory(currentPath)}>
                  Retry
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void loadDirectory('/')}>
                  Back to /
                </Button>
              </div>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-secondary">
              Directory is empty.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-sidebar/90 backdrop-blur border-b border-border text-secondary z-10">
                <tr>
                  <SortableHeader
                    label="Name"
                    sortKey="name"
                    sort={sort}
                    onSort={handleSort}
                    className="py-2 px-3"
                  />
                  <SortableHeader
                    label="Size"
                    sortKey="size"
                    sort={sort}
                    onSort={handleSort}
                    className="py-2 px-3 w-24"
                  />
                  <SortableHeader
                    label="Mode"
                    sortKey="mode"
                    sort={sort}
                    onSort={handleSort}
                    className="py-2 px-3 w-28 hidden md:table-cell"
                  />
                  <th className="py-2 px-3 font-medium text-right w-28">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredEntries.map((entry) => {
                  const mount = mountBadges?.get(entry.path)
                  const isSel = selectedEntry?.path === entry.path
                  return (
                    <tr
                      key={entry.path}
                      onClick={() => handleEntryClick(entry)}
                      className={`cursor-pointer hover:bg-elevated/45 transition-colors ${
                        isSel ? 'bg-accent-soft/35' : ''
                      }`}
                    >
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-2 min-w-0">
                          {entry.type === 'dir' ? (
                            <Folder className="w-3.5 h-3.5 text-accent shrink-0" />
                          ) : entry.type === 'symlink' ? (
                            <Link2 className="w-3.5 h-3.5 text-warning shrink-0" />
                          ) : (
                            <File className="w-3.5 h-3.5 text-secondary shrink-0" />
                          )}
                          <span className="font-mono text-primary truncate">{entry.name}</span>
                          {entry.linkTarget && (
                            <span className="text-[11px] text-secondary truncate">
                              → {entry.linkTarget}
                            </span>
                          )}
                          {entry.changeKind && (
                            <Badge
                              variant={
                                entry.changeKind === 'added'
                                  ? 'success'
                                  : entry.changeKind === 'deleted'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {entry.changeKind === 'added'
                                ? 'A'
                                : entry.changeKind === 'deleted'
                                  ? 'D'
                                  : 'M'}
                            </Badge>
                          )}
                          {mount && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onClickMount?.(mount)
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-accent-soft text-accent border border-accent/25 hover:bg-accent/20 shrink-0"
                              title={`Mount: ${mount.source}`}
                            >
                              <HardDrive className="w-2.5 h-2.5" />
                              {mount.type === 'volume' ? mount.name || 'vol' : mount.type}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-secondary">
                        {entry.type === 'dir' ? '—' : formatBytes(entry.size)}
                      </td>
                      <td className="py-2 px-3 font-mono text-secondary hidden md:table-cell">
                        {entry.mode}
                      </td>
                      <td
                        className="py-2 px-3 text-right space-x-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => void onDownload(entry)}
                          className="p-1 rounded hover:bg-elevated text-secondary hover:text-primary"
                          title="Download"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            setRenameTarget(entry)
                            setRenameValue(entry.name)
                          }}
                          className="p-1 rounded hover:bg-elevated text-secondary hover:text-primary"
                          title="Rename"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(entry)}
                          className="p-1 rounded hover:bg-elevated text-secondary hover:text-danger"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* File Preview / Editor */}
        {selectedEntry && (
          <div className="w-1/2 flex flex-col bg-surface min-w-0">
            <div className="px-4 py-2.5 bg-sidebar/60 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileCode2 className="w-3.5 h-3.5 text-accent shrink-0" />
                <span className="text-xs font-mono text-primary truncate">{selectedEntry.path}</span>
                {fileData?.truncated && <Badge variant="warning">Truncated</Badge>}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {fileData && !fileData.isBinary && !fileData.truncated && (
                  <>
                    {editing ? (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={saving}
                          onClick={() => void handleSaveFile()}
                        >
                          <Save className="w-3.5 h-3.5" />
                          {saving ? 'Saving...' : 'Save'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditing(false)
                            setDraft(fileData.content)
                          }}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </Button>
                    )}
                  </>
                )}
                {fileData && !fileData.isBinary && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await navigator.clipboard.writeText(previewText)
                      addToast({
                        title: isPreviewMasked ? 'Redacted content copied' : 'File content copied',
                        variant: 'success'
                      })
                    }}
                    title="Copy content"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void onDownload(selectedEntry)}
                  title="Download file"
                >
                  <Download className="w-3.5 h-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSelectedEntry(null)
                    setFileData(null)
                    setEditing(false)
                  }}
                >
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {fileData && !fileData.isBinary && !editing && maskSecrets && redactedPreview.count > 0 && (
              <div className="px-4 py-1.5 bg-accent-soft/50 border-b border-accent/25 text-[11px] text-primary flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-accent shrink-0" />
                  {revealSecrets
                    ? `Showing ${redactedPreview.count} unmasked secret value(s)`
                    : `${redactedPreview.count} secret value(s) auto-masked`}
                </span>
                <button
                  type="button"
                  onClick={() => setRevealSecrets((v) => !v)}
                  className="inline-flex items-center gap-1 text-accent hover:underline font-medium shrink-0"
                >
                  {revealSecrets ? (
                    <>
                      <EyeOff className="w-3 h-3" />
                      Mask
                    </>
                  ) : (
                    <>
                      <Eye className="w-3 h-3" />
                      Reveal
                    </>
                  )}
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-auto p-4">
              {fileLoading ? (
                <div className="text-xs text-secondary">Reading {selectedEntry.name}...</div>
              ) : !fileData ? null : fileData.isBinary && isImagePath(fileData.path) ? (
                <div className="flex flex-col items-center justify-center h-full gap-3">
                  <img
                    src={`data:${mimeFromPath(fileData.path)};base64,${fileData.content}`}
                    alt={selectedEntry.name}
                    className="max-w-full max-h-[70vh] rounded-lg border border-border object-contain"
                  />
                  <div className="text-xs text-secondary">{formatBytes(fileData.size)}</div>
                </div>
              ) : fileData.isBinary ? (
                <div className="p-6 text-center space-y-3">
                  <div className="text-sm font-medium text-primary">Binary File</div>
                  <div className="text-xs text-secondary">
                    Size: {formatBytes(fileData.size)}. Preview is disabled for binary files.
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void onDownload(selectedEntry)}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download File
                  </Button>
                </div>
              ) : editing ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                  className="w-full h-full min-h-[300px] p-3 rounded-lg bg-base border border-border text-xs font-mono text-primary focus:outline-none focus:ring-1 focus:ring-accent resize-none"
                />
              ) : (
                <pre className="text-xs font-mono text-primary whitespace-pre-wrap break-words leading-relaxed">
                  {previewText || '(empty file)'}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>

      {/* New Folder Modal */}
      <Modal open={mkdirOpen} title="Create Folder" onClose={() => setMkdirOpen(false)}>
        <form onSubmit={handleCreateFolder} className="space-y-4 text-xs">
          <div>
            <label className="block text-secondary mb-1">
              Folder Name in <span className="font-mono text-primary">{currentPath}</span>
            </label>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="e.g. config"
              className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setMkdirOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!newFolderName.trim()}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename Modal */}
      <Modal
        open={Boolean(renameTarget)}
        title={`Rename ${renameTarget?.name ?? ''}`}
        onClose={() => setRenameTarget(null)}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4 text-xs">
          <div>
            <label className="block text-secondary mb-1">New Name</label>
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-base border border-border text-primary font-mono"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!renameValue.trim()}>
              Rename
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title="Confirm Delete"
        onClose={() => setDeleteTarget(null)}
      >
        <div className="space-y-4 text-xs">
          <p className="text-secondary">
            Delete <span className="font-mono text-primary">{deleteTarget?.path}</span>? This cannot
            be undone.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void handleDeleteConfirm()}>
              Delete
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
