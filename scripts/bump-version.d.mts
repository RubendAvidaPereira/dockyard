export interface ParsedSemver {
  major: number
  minor: number
  patch: number
}

export type BumpKind = 'auto' | 'patch' | 'minor' | 'major' | 'initial' | 'explicit'

export function parseSemver(version: string): ParsedSemver
export function formatSemver(parsed: ParsedSemver): string
export function determineBumpFromCommits(commits: string[]): 'patch' | 'minor' | 'major'
export function computeNextVersion(opts: {
  currentVersion: string
  latestTag?: string | null
  commits?: string[]
  overrideBump?: string
  explicitVersion?: string
}): { version: string; bump: BumpKind }
export function syncVersionFiles(rootDir: string, nextVersion: string): string[]
