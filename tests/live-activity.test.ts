import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '../src/app/store/appStore'

describe('live activity store state', () => {
  beforeEach(() => {
    useAppStore.setState({
      activeNav: 'dashboard',
      recentEvents: []
    })
  })

  it('switches activeNav to activity', () => {
    useAppStore.getState().setActiveNav('activity')
    expect(useAppStore.getState().activeNav).toBe('activity')
  })

  it('prepends docker events up to 200 and clears them', () => {
    for (let i = 0; i < 205; i++) {
      useAppStore.getState().pushDockerEvent({
        type: 'container',
        action: 'start',
        id: `c-${i}`,
        time: 1000 + i
      })
    }

    const events = useAppStore.getState().recentEvents
    expect(events).toHaveLength(200)
    expect(events[0].id).toBe('c-204')
    expect(events[199].id).toBe('c-5')

    useAppStore.getState().clearDockerEvents()
    expect(useAppStore.getState().recentEvents).toEqual([])
  })
})
