import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PulsingDot } from '../src/components/ui'

describe('PulsingDot', () => {
  it('renders both pulsing ring and core green layers for each size', () => {
    const expectedFootprints: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
      xs: 'w-3 h-3',
      sm: 'w-3.5 h-3.5',
      md: 'w-4 h-4',
      lg: 'w-6 h-6'
    }

    for (const [size, footprint] of Object.entries(expectedFootprints) as Array<
      ['xs' | 'sm' | 'md' | 'lg', string]
    >) {
      const html = renderToStaticMarkup(React.createElement(PulsingDot, { size }))
      expect(html).toContain(footprint)
      expect(html).toContain('dockyard-pulse-ring')
      expect(html).toContain('dockyard-pulse-core')
    }
  })

  it('sets aria-hidden when label is omitted and role=status when label is provided', () => {
    const decorativeHtml = renderToStaticMarkup(React.createElement(PulsingDot))
    expect(decorativeHtml).toContain('aria-hidden="true"')
    expect(decorativeHtml).not.toContain('role="status"')

    const labeledHtml = renderToStaticMarkup(
      React.createElement(PulsingDot, { label: 'Connecting to Docker Engine' })
    )
    expect(labeledHtml).toContain('role="status"')
    expect(labeledHtml).toContain('aria-label="Connecting to Docker Engine"')
    expect(labeledHtml).not.toContain('aria-hidden="true"')
  })
})
