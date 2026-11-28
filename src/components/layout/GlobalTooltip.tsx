import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  computeTooltipPosition,
  parseTooltipContent,
  type ComputedTooltipPosition,
  type TooltipPlacement
} from '@/utils/tooltipPosition'

interface ActiveTooltipState {
  element: Element
  text: string
  placement: TooltipPlacement
}

const COLD_DELAY_MS = 260
const WARM_DELAY_MS = 40
const WARM_WINDOW_MS = 250

function readTooltipText(el: Element): string {
  const custom = el.getAttribute('data-tooltip')
  if (custom && custom.trim()) return custom
  const nativeTitle = el.getAttribute('title')
  if (nativeTitle && nativeTitle.trim()) return nativeTitle
  const stashed = el.getAttribute('data-native-title')
  if (stashed && stashed.trim()) return stashed
  return ''
}

function readPlacement(el: Element): TooltipPlacement {
  const raw = el.getAttribute('data-tooltip-placement')
  if (raw === 'top' || raw === 'bottom' || raw === 'left' || raw === 'right') {
    return raw
  }
  return 'top'
}

function stashNativeTitle(el: Element): void {
  const title = el.getAttribute('title')
  if (title !== null) {
    el.setAttribute('data-native-title', title)
    el.removeAttribute('title')
  }
}

function restoreNativeTitle(el: Element): void {
  if (!el.isConnected) return
  const stashed = el.getAttribute('data-native-title')
  if (stashed !== null) {
    if (el.getAttribute('title') === null) {
      el.setAttribute('title', stashed)
    }
    el.removeAttribute('data-native-title')
  }
}

export const GlobalTooltip: React.FC = () => {
  const [active, setActive] = useState<ActiveTooltipState | null>(null)
  const [position, setPosition] = useState<ComputedTooltipPosition | null>(null)

  const tooltipRef = useRef<HTMLDivElement>(null)
  const hoveredElRef = useRef<Element | null>(null)
  const showTimerRef = useRef<number | null>(null)
  const lastHiddenAtRef = useRef<number>(0)
  const visibleRef = useRef<boolean>(false)
  const observerRef = useRef<MutationObserver | null>(null)

  useEffect(() => {
    const clearShowTimer = (): void => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current)
        showTimerRef.current = null
      }
    }

    const detachObserver = (): void => {
      if (observerRef.current) {
        observerRef.current.disconnect()
        observerRef.current = null
      }
    }

    const hideTooltip = (): void => {
      clearShowTimer()
      detachObserver()
      if (hoveredElRef.current) {
        restoreNativeTitle(hoveredElRef.current)
        hoveredElRef.current = null
      }
      if (visibleRef.current) {
        lastHiddenAtRef.current = Date.now()
        visibleRef.current = false
      }
      setActive(null)
      setPosition(null)
    }

    const showForElement = (el: Element): void => {
      if (hoveredElRef.current && hoveredElRef.current !== el) {
        restoreNativeTitle(hoveredElRef.current)
      }
      clearShowTimer()
      detachObserver()

      stashNativeTitle(el)
      const text = readTooltipText(el)
      if (!text) {
        restoreNativeTitle(el)
        hoveredElRef.current = null
        setActive(null)
        return
      }

      hoveredElRef.current = el
      const placement = readPlacement(el)

      const observer = new MutationObserver(() => {
        if (!el.isConnected) {
          hideTooltip()
          return
        }
        if (el.getAttribute('title') !== null) {
          stashNativeTitle(el)
        }
        const updatedText = readTooltipText(el)
        if (!updatedText) {
          hideTooltip()
          return
        }
        setActive((prev) =>
          prev && prev.element === el
            ? { element: el, text: updatedText, placement: readPlacement(el) }
            : prev
        )
      })
      observer.observe(el, {
        attributes: true,
        attributeFilter: ['title', 'data-tooltip', 'data-tooltip-placement']
      })
      observerRef.current = observer

      const isWarm =
        visibleRef.current || Date.now() - lastHiddenAtRef.current <= WARM_WINDOW_MS
      const delay = isWarm ? WARM_DELAY_MS : COLD_DELAY_MS

      showTimerRef.current = window.setTimeout(() => {
        if (!el.isConnected || hoveredElRef.current !== el) return
        const latestText = readTooltipText(el)
        if (!latestText) return
        visibleRef.current = true
        setPosition(null)
        setActive({ element: el, text: latestText, placement })
      }, delay)
    }

    const findTarget = (raw: EventTarget | null): Element | null => {
      if (!(raw instanceof Element)) return null
      return raw.closest('[title], [data-tooltip], [data-native-title]')
    }

    const onPointerOver = (e: PointerEvent): void => {
      const target = findTarget(e.target)
      if (!target) {
        if (hoveredElRef.current) hideTooltip()
        return
      }
      if (hoveredElRef.current === target) return
      showForElement(target)
    }

    const onPointerOut = (e: PointerEvent): void => {
      const current = hoveredElRef.current
      if (!current) return
      const related = e.relatedTarget
      if (related instanceof Node && current.contains(related)) {
        return
      }
      const nextTarget = findTarget(related)
      if (nextTarget === current) return
      if (!nextTarget) {
        hideTooltip()
      }
    }

    const onFocusIn = (e: FocusEvent): void => {
      const target = findTarget(e.target)
      if (!target) return
      if (target instanceof HTMLElement && !target.matches(':focus-visible')) return
      showForElement(target)
    }

    const onFocusOut = (e: FocusEvent): void => {
      const current = hoveredElRef.current
      if (!current) return
      const related = e.relatedTarget
      if (related instanceof Node && current.contains(related)) return
      hideTooltip()
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        hideTooltip()
      }
    }

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', hideTooltip, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('scroll', hideTooltip, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', hideTooltip)

    return () => {
      hideTooltip()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', hideTooltip, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('scroll', hideTooltip, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', hideTooltip)
    }
  }, [])

  useLayoutEffect(() => {
    if (!active || !tooltipRef.current) return
    if (!active.element.isConnected) {
      setActive(null)
      setPosition(null)
      return
    }
    const anchorRect = active.element.getBoundingClientRect()
    const tipRect = tooltipRef.current.getBoundingClientRect()
    const next = computeTooltipPosition(
      anchorRect,
      { width: tipRect.width, height: tipRect.height },
      { width: window.innerWidth, height: window.innerHeight },
      active.placement
    )
    setPosition(next)
  }, [active])

  if (!active) return null

  const parsed = parseTooltipContent(active.text)
  const placement = position?.placement ?? active.placement
  const arrowOffset = position?.arrowOffset ?? 12

  const arrowPositionStyle: React.CSSProperties =
    placement === 'top'
      ? { left: arrowOffset - 4, bottom: -4 }
      : placement === 'bottom'
        ? { left: arrowOffset - 4, top: -4 }
        : placement === 'right'
          ? { top: arrowOffset - 4, left: -4 }
          : { top: arrowOffset - 4, right: -4 }

  const arrowBorderClass =
    placement === 'top'
      ? 'border-r border-b'
      : placement === 'bottom'
        ? 'border-l border-t'
        : placement === 'right'
          ? 'border-l border-b'
          : 'border-r border-t'

  return (
    <div
      ref={tooltipRef}
      role="tooltip"
      className={`fixed z-[9999] pointer-events-none max-w-[300px] px-2.5 py-1.5 rounded-lg bg-surface/95 backdrop-blur-md border border-border/90 text-[11px] leading-snug text-primary ${
        position ? 'dockyard-tooltip-enter' : ''
      }`}
      style={{
        top: position ? position.top : 0,
        left: position ? position.left : 0,
        visibility: position ? 'visible' : 'hidden',
        boxShadow: 'var(--tooltip-shadow)'
      }}
    >
      <span
        aria-hidden="true"
        className={`absolute w-2 h-2 rotate-45 bg-surface/95 border-border/90 ${arrowBorderClass}`}
        style={arrowPositionStyle}
      />
      {parsed.kind === 'kv' ? (
        <div className="space-y-0.5">
          {parsed.rows.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-4">
              <span className="text-secondary shrink-0">{row.key}</span>
              <span className="font-mono font-medium text-primary text-right break-all">
                {row.value}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-0.5 font-medium">
          {parsed.lines.map((line, idx) => (
            <div key={idx} className="break-words">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
