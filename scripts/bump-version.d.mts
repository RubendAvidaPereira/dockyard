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
export interface VersionFileCheck {
  file: string
  field: string
  expected: string
  actual: string | null
  ok: boolean
  message?: string
}

export interface VersionVerificationResult {
  ok: boolean
  expectedVersion: string
  checks: VersionFileCheck[]
}

export function syncVersionFiles(rootDir: string, nextVersion: string): string[]
export function verifyVersionFiles(
  rootDir: string,
  expectedVersion: string
): VersionVerificationResult
