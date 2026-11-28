import { listen } from '@tauri-apps/api/event'

export function subscribe<T>(eventName: string, cb: (payload: T) => void): () => void {
  let disposed = false
  let unlistenFn: (() => void) | null = null

  void listen<T>(eventName, (event) => {
    if (!disposed) {
      cb(event.payload)
    }
  }).then((unlisten) => {
    if (disposed) {
      unlisten()
    } else {
      unlistenFn = unlisten
    }
  })

  return () => {
    disposed = true
    if (unlistenFn) {
      unlistenFn()
      unlistenFn = null
    }
  }
}
