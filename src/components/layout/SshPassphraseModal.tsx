import React, { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, KeyRound, X } from 'lucide-react'
import { consumeSshPassphraseTestResultHandler, useAppStore } from '@/app/store/appStore'
import { queryKeys } from '@/hooks/useDockerQueries'
import { Button, PulsingDot } from '@/components/ui'

export const SshPassphraseModal: React.FC = () => {
  const queryClient = useQueryClient()
  const { sshPassphrasePrompt, closeSshPassphrasePrompt, addToast } = useAppStore()

  const [passphrase, setPassphrase] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [remember, setRemember] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!sshPassphrasePrompt) return
    setPassphrase('')
    setShowPassphrase(false)
    setRemember(false)
    setSubmitting(false)
    setError(sshPassphrasePrompt.error ?? null)
    const timer = setTimeout(() => {
      inputRef.current?.focus()
    }, 20)
    return () => clearTimeout(timer)
  }, [sshPassphrasePrompt])

  useEffect(() => {
    if (!sshPassphrasePrompt) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !submitting) {
        closeSshPassphrasePrompt()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sshPassphrasePrompt, submitting, closeSshPassphrasePrompt])

  if (!sshPassphrasePrompt) return null

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!passphrase || submitting) return

    setSubmitting(true)
    setError(null)
    try {
      if (sshPassphrasePrompt.mode === 'connect' && sshPassphrasePrompt.connectionConfig) {
        const next = await window.harbor.switchEngine(
          { ...sshPassphrasePrompt.connectionConfig, sshPassphrase: passphrase },
          { suppressPassphrasePrompt: true }
        )

        if (!next.connected) {
          await queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus })
          if (next.sshPassphraseRequired) {
            setError(next.error || 'Incorrect SSH key passphrase.')
            setPassphrase('')
            setTimeout(() => inputRef.current?.focus(), 20)
            return
          }
          const detail = [next.error || 'Could not reach remote Docker Engine.', next.hint]
            .filter(Boolean)
            .join(' ')
          setError(detail)
          return
        }

        if (sshPassphrasePrompt.targetId) {
          await window.harbor.setSshTargetPassphrase(
            sshPassphrasePrompt.targetId,
            passphrase,
            remember
          )
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.engineStatus }),
          queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
          queryClient.invalidateQueries({ queryKey: queryKeys.systemInfo }),
          queryClient.invalidateQueries({ queryKey: queryKeys.hostShellProfiles })
        ])

        closeSshPassphrasePrompt()
        addToast({
          title: 'Connected to remote VPS',
          description: next.targetLabel,
          variant: 'success'
        })
      } else if (sshPassphrasePrompt.mode === 'test' && sshPassphrasePrompt.testRequest) {
        const res = await window.harbor.testSshTarget({
          ...sshPassphrasePrompt.testRequest,
          passphrase
        })

        if (!res.ok && res.passphraseRequired) {
          setError(res.error || 'Incorrect SSH key passphrase.')
          setPassphrase('')
          setTimeout(() => inputRef.current?.focus(), 20)
          return
        }

        if (res.ok && sshPassphrasePrompt.targetId) {
          await window.harbor.setSshTargetPassphrase(
            sshPassphrasePrompt.targetId,
            passphrase,
            remember
          )
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
            queryClient.invalidateQueries({ queryKey: queryKeys.hostShellProfiles })
          ])
        }

        const handler = consumeSshPassphraseTestResultHandler()
        closeSshPassphrasePrompt()
        handler?.(res)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Unlock SSH Private Key"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-xl bg-surface border border-border shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border bg-sidebar/75">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-lg bg-accent-soft text-accent shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-primary truncate">
                Unlock SSH Private Key
              </h3>
              <p className="text-[11px] text-secondary truncate">
                {sshPassphrasePrompt.targetLabel}
                {sshPassphrasePrompt.url ? ` · ${sshPassphrasePrompt.url}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={closeSshPassphrasePrompt}
            className="p-1 rounded-md text-secondary hover:text-primary hover:bg-elevated transition-colors"
            title="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs">
          {sshPassphrasePrompt.keyPath && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-base border border-border">
              <span className="text-secondary shrink-0">Key file:</span>
              <span className="font-mono text-[11px] text-primary truncate">
                {sshPassphrasePrompt.keyPath}
              </span>
            </div>
          )}

          {error && (
            <div className="px-3 py-2 rounded-lg bg-danger-soft border border-danger/30 text-danger break-words">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs text-secondary mb-1">Passphrase</label>
            <div className="flex items-center gap-1.5">
              <input
                ref={inputRef}
                type={showPassphrase ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value)
                  if (error) setError(null)
                }}
                disabled={submitting}
                placeholder="Enter private key passphrase"
                className="flex-1 px-3 py-2 text-xs rounded-lg bg-base border border-border text-primary font-mono focus:outline-none focus:ring-2 focus:ring-accent/40"
              />
              <Button
                size="sm"
                variant="ghost"
                type="button"
                disabled={submitting}
                onClick={() => setShowPassphrase((v) => !v)}
                title={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
              >
                {showPassphrase ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
              </Button>
            </div>
          </div>

          {sshPassphrasePrompt.targetId ? (
            <label className="inline-flex items-center gap-2 text-xs text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                disabled={submitting}
                className="accent-[var(--accent)] w-3.5 h-3.5"
              />
              <span>Remember passphrase securely (encrypted in OS user store)</span>
            </label>
          ) : (
            <p className="text-[11px] text-secondary">
              This passphrase will be used for this connection attempt only.
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-border bg-sidebar/40">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={submitting}
            onClick={closeSshPassphrasePrompt}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            disabled={!passphrase || submitting}
          >
            {submitting ? <PulsingDot size="sm" /> : <KeyRound className="w-3.5 h-3.5" />}
            {submitting
              ? 'Unlocking...'
              : sshPassphrasePrompt.mode === 'test'
                ? 'Unlock & Test'
                : 'Unlock & Connect'}
          </Button>
        </div>
      </form>
    </div>
  )
}
