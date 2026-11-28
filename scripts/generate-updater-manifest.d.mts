export interface UpdaterPlatformEntry {
  signature: string
  url: string
}

export interface UpdaterManifest {
  version: string
  notes: string
  pub_date: string
  platforms: Record<string, UpdaterPlatformEntry>
}

export function buildUpdaterManifest(opts: {
  version: string
  notes?: string
  pubDate?: string
  repo: string
  tag: string
  platforms?: Record<string, UpdaterPlatformEntry>
}): UpdaterManifest

export function discoverSignedPlatforms(
  artifactsDir: string,
  repo: string,
  tag: string
): Record<string, UpdaterPlatformEntry>
