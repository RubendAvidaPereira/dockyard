import React from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { useAppStore } from '@/app/store/appStore'

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useAppStore()

  if (toasts.length === 0) return null

  return (
    <div className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 w-80 pointer-events-none">
      {toasts.map((t) => {
        const icon =
          t.variant === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
          ) : t.variant === 'danger' || t.variant === 'warning' ? (
            <AlertCircle
              className={`w-4 h-4 shrink-0 ${
                t.variant === 'danger' ? 'text-danger' : 'text-warning'
              }`}
            />
          ) : (
            <Info className="w-4 h-4 text-accent shrink-0" />
          )

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 p-3 rounded-xl bg-surface border border-border shadow-xl"
          >
            {icon}
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-primary">{t.title}</div>
              {t.description && (
                <div className="text-xs text-secondary mt-0.5 break-words">{t.description}</div>
              )}
            </div>
            <button
              onClick={() => removeToast(t.id)}
              className="text-secondary hover:text-primary"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
