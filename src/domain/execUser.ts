export const FALLBACK_NON_ROOT_USER = '65534:65534'

/**
 * Returns true if the Docker `--user` specification refers to root (UID 0)
 * or omits the user part before `:` (e.g. `:1000`), which Docker treats as UID 0.
 * An empty/whitespace-only string returns false (meaning unspecified / auto).
 */
export function isRootUserSpec(user: string | undefined | null): boolean {
  const trimmed = (user ?? '').trim()
  if (!trimmed) return false
  const colonIdx = trimmed.indexOf(':')
  const userPart = (colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx)).trim()
  if (!userPart) return true
  if (userPart.toLowerCase() === 'root') return true
  return /^[+-]?0+$/.test(userPart)
}

export function validateContainerTerminalUser(user: string | undefined | null): string | null {
  if (isRootUserSpec(user)) {
    return 'Root user (root / UID 0) is not allowed for container terminals.'
  }
  return null
}
