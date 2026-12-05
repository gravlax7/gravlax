import type { Artist, Release, Track } from '@shared/types'
import type { StandardReleaseType } from '@shared/upload/releaseTypes'
import {
  albumArtistDisplayNames,
  artistNameKey,
  deriveAlbumArtist,
  normalizeArtistRole,
  sortedUniqueStrings,
  uniqueStringsStable
} from '@shared/tags/editor'

const NONE_CATNO = new Set(['none', '[none]', '(none)', 'n/a', '[n/a]', '(n/a)'])

const RELEASE_TYPE_MAP: Record<string, StandardReleaseType> = {
  album: 'Album',
  ep: 'EP',
  single: 'Single',
  compilation: 'Compilation',
  anthology: 'Anthology',
  soundtrack: 'Soundtrack',
  remix: 'Remix',
  'live album': 'Live album',
  live: 'Live album',
  interview: 'Interview',
  'dj-mix': 'DJ Mix',
  'dj mix': 'DJ Mix',
  'mixtape/street': 'Mixtape',
  mixtape: 'Mixtape'
}

export function mapReleaseTypeToken(value: string): StandardReleaseType | '' {
  const normalized = value.trim().toLowerCase()
  if (!normalized) return ''
  return RELEASE_TYPE_MAP[normalized] ?? ''
}

export function normalizeProviderArtistRole(role: string): string {
  const normalized = role.trim().toLowerCase()
  if (!normalized || normalized === 'main' || normalized === 'primary') return 'main'
  if (['featured', 'featuring', 'feat', 'ft', 'ft.'].includes(normalized)) return 'guest'
  if (
    normalized === 'dj/compiler' ||
    normalized === 'djcompiler' ||
    normalized === 'djmixer' ||
    normalized === 'dj mixer' ||
    normalized === 'mix-dj' ||
    normalized === 'mix dj'
  ) {
    return 'dj/compiler'
  }
  return normalizeArtistRole(normalized)
}

export function createProviderArtistList(): {
  artists: Artist[]
  add: (name: string, role: string) => void
} {
  const artists: Artist[] = []
  const seen = new Set<string>()
  return {
    artists,
    add(name, role) {
      const trimmed = name.trim()
      if (!trimmed) return
      const normalizedRole = normalizeProviderArtistRole(role)
      const key = `${artistNameKey(trimmed)}\0${normalizedRole}`
      if (seen.has(key)) return
      seen.add(key)
      artists.push({ name: trimmed, role: normalizedRole })
    }
  }
}

export function finalizeNormalizedRelease(release: Release): Release {
  const next = { ...release }
  if (next.tracks) {
    next.tracks = demoteTrackOnlyArtistsToGuests(next.artists ?? [], next.tracks)
  }
  next.artists = mergeReleaseArtists(next.artists ?? [], next.tracks ?? [])
  if (!next.albumArtist) {
    next.albumArtist = deriveAlbumArtist(next.artists ?? [])
  }
  if (next.genres) next.genres = sortedUniqueStrings(next.genres)
  if (next.urls) next.urls = uniqueStringsStable(next.urls)
  if ((!next.trackCount || next.trackCount <= 0) && next.tracks) {
    next.trackCount = next.tracks.length
  }
  next.label = processLabel(next.label ?? '', next.artists ?? [])
  next.catNo = sanitizeCatNo(next.catNo ?? '', next.upc ?? '')
  const determined = determineReleaseType(next)
  next.title = determined.title
  next.releaseType = determined.releaseType
  return next
}

export function inferReleaseType(
  providerType: string,
  title: string,
  trackCount: number
): StandardReleaseType {
  const mapped = mapReleaseTypeToken(providerType)
  if (mapped) return mapped
  const tracks: Track[] = Array.from({ length: Math.max(0, trackCount) }, (_, index) => ({
    title: `Track ${index + 1}`,
    trackNumber: String(index + 1)
  }))
  return determineReleaseType({
    title,
    releaseType: providerType,
    tracks,
    artists: []
  }).releaseType
}

function sanitizeCatNo(catNo: string, upc: string): string {
  const trimmed = catNo.trim()
  if (!trimmed) return ''
  if (NONE_CATNO.has(trimmed.toLowerCase())) return ''
  if (upc && trimmed.replace(/\s/g, '') === String(upc).replace(/\s/g, '')) return ''
  return trimmed
}

function processLabel(label: string, artists: Artist[]): string {
  const trimmed = label.trim()
  if (!trimmed) return ''
  if (/(not on label|no label|self[- ]?released)/i.test(trimmed)) return 'Self-Released'
  const labelLower = trimmed.toLowerCase()
  for (const artist of artists) {
    if ((artist.role ?? 'main') !== 'main') continue
    const name = (artist.name ?? '').trim().toLowerCase()
    if (!name) continue
    if (labelLower === name || labelLower.startsWith(name)) return 'Self-Released'
  }
  return trimmed
}

function demoteTrackOnlyArtistsToGuests(releaseArtists: Artist[], tracks: Track[]): Track[] {
  const releaseMains = albumArtistDisplayNames(releaseArtists)
  if (releaseMains.length === 0 || releaseMains[0]?.trim().toLowerCase() === 'various artists') {
    return tracks
  }

  const mainKeys = new Set(releaseMains.map(artistNameKey).filter(Boolean))
  return tracks.map((track) => {
    const artists = track.artists ?? []
    const hasReleaseMain = artists.some(
      (artist) => normalizeArtistRole(artist.role ?? '') === 'main' && mainKeys.has(artistNameKey(artist.name ?? ''))
    )
    if (!hasReleaseMain) return track

    const next: Artist[] = []
    const seen = new Set<string>()
    for (const artist of artists) {
      const name = (artist.name ?? '').trim()
      const nameKey = artistNameKey(name)
      if (!nameKey) continue
      const rawRole = normalizeArtistRole(artist.role ?? '')
      const role = rawRole === 'main' && !mainKeys.has(nameKey) ? 'guest' : rawRole
      const key = `${nameKey}\0${role}`
      if (seen.has(key)) continue
      seen.add(key)
      next.push({ ...artist, name, role })
    }
    return { ...track, artists: next }
  })
}

function mergeReleaseArtists(existing: Artist[], tracks: Track[]): Artist[] {
  const hasReleaseMain = existing.some(
    (artist) =>
      artistNameKey(artist.name ?? '') && normalizeArtistRole(artist.role ?? '') === 'main'
  )
  const artists: Artist[] = []
  const seen = new Set<string>()
  const push = (artist: Artist, fromTrack: boolean): void => {
    const name = (artist.name ?? '').trim()
    if (!name) return
    const sourceRole = normalizeArtistRole(artist.role ?? '')
    const nameKey = artistNameKey(name)
    if (fromTrack && sourceRole === 'main' && seen.has(`${nameKey}\0main`)) return
    const role = fromTrack && hasReleaseMain && sourceRole === 'main' ? 'guest' : sourceRole
    const key = `${nameKey}\0${role}`
    if (seen.has(key)) return
    seen.add(key)
    artists.push({ name, role })
  }
  for (const artist of existing) push(artist, false)
  for (const track of tracks) {
    for (const artist of track.artists ?? []) push(artist, true)
  }
  return artists
}

function determineReleaseType(release: Release): {
  title: string
  releaseType: StandardReleaseType
} {
  let title = release.title ?? ''
  const tracks = release.tracks ?? []
  const numTracks = tracks.length
  const baseTitles = new Set(
    tracks
      .map((track) => (track.title ?? '').replace(/\s*\(.*?\)/g, '').trim().toLowerCase())
      .filter(Boolean)
  )
  const mainArtists = (release.artists ?? []).filter((artist) => (artist.role ?? 'main') === 'main')
  const providerType = mapReleaseTypeToken(release.releaseType ?? '')
  const releaseType = (release.releaseType ?? '').toLowerCase()

  if (/\bE\.?P\.?\b/i.test(title)) {
    return {
      title: title.replace(/\bE\.?P\.?\b/gi, '').replace(/\s{2,}/g, ' ').trim(),
      releaseType: 'EP'
    }
  }
  if (/-?\s*Single$/i.test(title)) {
    return { title: title.replace(/-?\s*Single$/i, '').trim(), releaseType: 'Single' }
  }
  if (/original.*soundtrack/i.test(title)) {
    return { title, releaseType: 'Soundtrack' }
  }
  if (providerType === 'Soundtrack' || releaseType === 'soundtrack') {
    return { title, releaseType: 'Soundtrack' }
  }
  if (
    (providerType === 'Compilation' || releaseType === 'compilation') &&
    mainArtists.length <= 2
  ) {
    return { title, releaseType: 'Anthology' }
  }
  if (numTracks > 0 && (numTracks <= 3 || baseTitles.size <= 2)) {
    return { title, releaseType: 'Single' }
  }
  if (numTracks > 0 && numTracks <= 7 && (!providerType || providerType === 'EP')) {
    return { title, releaseType: 'EP' }
  }

  const remixCount = tracks.filter((track) => /(mix|remix)/i.test(track.title ?? '')).length
  if (numTracks > 0 && remixCount / numTracks >= 0.5) {
    return { title, releaseType: 'Remix' }
  }
  if (providerType && providerType !== 'Album') {
    return { title, releaseType: providerType }
  }
  if (mainArtists.length >= 6) {
    return { title, releaseType: 'Compilation' }
  }
  if (/\blive\b/i.test(title)) {
    return { title, releaseType: 'Live album' }
  }
  return { title, releaseType: providerType || 'Album' }
}
