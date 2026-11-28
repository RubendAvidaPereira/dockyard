export interface ContainerColorStyle {
  dotClass: string
  badgeClass: string
}

const PALETTE: ContainerColorStyle[] = [
  {
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30'
  },
  {
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
  },
  {
    dotClass: 'bg-violet-400',
    badgeClass: 'bg-violet-500/15 text-violet-400 border-violet-500/30'
  },
  {
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30'
  },
  {
    dotClass: 'bg-cyan-400',
    badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
  },
  {
    dotClass: 'bg-pink-400',
    badgeClass: 'bg-pink-500/15 text-pink-400 border-pink-500/30'
  },
  {
    dotClass: 'bg-indigo-400',
    badgeClass: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
  },
  {
    dotClass: 'bg-lime-400',
    badgeClass: 'bg-lime-500/15 text-lime-400 border-lime-500/30'
  },
  {
    dotClass: 'bg-orange-400',
    badgeClass: 'bg-orange-500/15 text-orange-400 border-orange-500/30'
  },
  {
    dotClass: 'bg-teal-400',
    badgeClass: 'bg-teal-500/15 text-teal-400 border-teal-500/30'
  }
]

/**
 * Deterministic color style for a container ID/name so each container
 * has a consistent visual identity in the picker and log stream.
 */
export function getContainerColor(key: string): ContainerColorStyle {
  let hash = 0
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  return PALETTE[hash % PALETTE.length]
}
