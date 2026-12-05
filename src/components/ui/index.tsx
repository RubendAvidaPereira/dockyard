import React from 'react'
import { X } from 'lucide-react'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...props
}) => {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus:ring-2 focus:ring-accent/40'

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-accent hover:bg-accent/90 active:bg-accent/80 text-on-accent font-semibold shadow-sm',
    secondary: 'bg-elevated hover:bg-border/60 text-primary border border-border',
    ghost: 'hover:bg-elevated text-secondary hover:text-primary',
    danger: 'bg-danger-soft hover:bg-danger/25 text-danger border border-danger/30'
  }

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'text-xs px-2.5 py-1.5',
    md: 'text-sm px-3.5 py-2'
  }

  return (
    <button
      className={`dockyard-btn dockyard-btn-${variant} ${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

interface BadgeProps {
  variant?: 'accent' | 'success' | 'warning' | 'danger' | 'muted'
  children: React.ReactNode
  className?: string
}

export const Badge: React.FC<BadgeProps> = ({
  variant = 'muted',
  children,
  className = ''
}) => {
  const styles: Record<NonNullable<BadgeProps['variant']>, string> = {
    accent: 'bg-accent-soft text-accent border-accent/25',
    success: 'bg-success-soft text-success border-success/25',
    warning: 'bg-warning-soft text-warning border-warning/25',
    danger: 'bg-danger-soft text-danger border-danger/25',
    muted: 'bg-muted-soft text-muted border-border'
  }

  return (
    <span
      className={`dockyard-badge inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded-full border ${styles[variant]} ${className}`}
    >
      {children}
    </span>
  )
}

interface ModalProps {
  open: boolean
  title: string
  onClose: () => void
  maxWidth?: string
  children: React.ReactNode
}

export const Modal: React.FC<ModalProps> = ({
  open,
  title,
  onClose,
  maxWidth = 'max-w-lg',
  children
}) => {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className={`dockyard-modal-panel w-full ${maxWidth} rounded-xl bg-surface border border-border shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border bg-sidebar/60">
          <h3 className="text-sm font-semibold text-primary">{title}</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-secondary hover:text-primary hover:bg-elevated transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[78vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

interface EmptyStateProps {
  icon: React.ReactNode
  title: string
  description: string
  action?: React.ReactNode
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center py-14 px-6 text-center rounded-xl border border-dashed border-border bg-surface/50">
    <div className="p-3 rounded-xl bg-accent-soft text-accent mb-3">{icon}</div>
    <h4 className="text-sm font-semibold text-primary mb-1">{title}</h4>
    <p className="text-xs text-secondary max-w-sm mb-4">{description}</p>
    {action}
  </div>
)

export interface PulsingDotProps {
  size?: 'xs' | 'sm' | 'md' | 'lg'
  className?: string
  label?: string
}

export const PulsingDot: React.FC<PulsingDotProps> = ({
  size = 'sm',
  className = '',
  label
}) => {
  const outerSizes: Record<NonNullable<PulsingDotProps['size']>, string> = {
    xs: 'w-3 h-3',
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
    lg: 'w-6 h-6'
  }

  const dotSizes: Record<NonNullable<PulsingDotProps['size']>, string> = {
    xs: 'w-2 h-2',
    sm: 'w-2.5 h-2.5',
    md: 'w-3 h-3',
    lg: 'w-3.5 h-3.5'
  }

  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`inline-flex items-center justify-center shrink-0 ${outerSizes[size]} ${className}`}
    >
      <span className={`relative inline-flex items-center justify-center ${dotSizes[size]}`}>
        <span className="absolute inset-0 rounded-full dockyard-pulse-ring" />
        <span className="relative w-full h-full rounded-full dockyard-pulse-core" />
      </span>
    </span>
  )
}
