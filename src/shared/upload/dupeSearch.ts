import type { UploadArtist } from '@shared/types'
import { uniqueStringsStable } from '@shared/tags/editor'
import { isNamedMainArtist } from './artists'

const trackerSeparatorPattern = /[/\-\\,]+/g

function stripTrailingWordDot(token: string): string {
  const match = /^([^.]+?)\.+([)\]}]*)$/.exec(token)
  if (!match) return token
  const stem = match[1] ?? ''
  const closing = match[2] ?? ''
  const alnumCount = (stem.match(/[\p{L}\p{N}]/gu) ?? []).length
  if (alnumCount < 2) return token
  return `${stem}${closing}`
}

export function cleanTrackerQuery(value: string): string {
  return value
    .normalize('NFC')
    .replace(trackerSeparatorPattern, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(stripTrailingWordDot)
    .join(' ')
}

export function buildQueryStrings(artists: string[], title: string): string[] {
  const trimmedTitle = title.trim()
  if (!trimmedTitle) return []

  const cleanArtists = uniqueStringsStable(artists)
  if (cleanArtists.length === 0 || cleanArtists.length > 3) {
    return [trimmedTitle]
  }
  return cleanArtists.map((artist) => `${artist} ${trimmedTitle}`)
}

export function stripLatinAccents(value: string): string {
  return value
    .normalize('NFC')
    .replace(/\p{Script=Latin}\p{M}*/gu, (segment) =>
      segment.normalize('NFD').replace(/\p{M}/gu, '')
    )
    .normalize('NFC')
}

export function normalizeTitleForMatch(value: string): string {
  return stripLatinAccents(cleanTrackerQuery(value)).toLowerCase()
}

export function mainArtistNames(artists: UploadArtist[] | undefined): string[] {
  const names = (artists ?? []).filter(isNamedMainArtist).map((a) => a.name.trim())
  const various = names.some((a) => /various/i.test(a))
  if (various || names.length > 3) return []
  return names
}

export function buildDupeSearchStrings(input: {
  artists?: UploadArtist[]
  title?: string
}): string[] {
  const title = cleanTrackerQuery(input.title ?? '')
  if (!title) return []

  const artists = mainArtistNames(input.artists)
    .map(cleanTrackerQuery)
    .filter(Boolean)

  return buildQueryStrings(artists, title)
}

export function buildAccentFallbackQueries(queryStrings: string[]): string[] {
  const seen = new Set(queryStrings.map((query) => query.toLowerCase()))
  const fallbacks: string[] = []
  for (const query of queryStrings) {
    const stripped = stripLatinAccents(query).trim()
    if (!stripped) continue
    const key = stripped.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    fallbacks.push(stripped)
  }
  return fallbacks
}

export function groupSearchFingerprint(input: {
  artists?: UploadArtist[]
  title?: string
  trackerIds: string[]
}): string {
  const artists = mainArtistNames(input.artists).join('\0')
  const title = (input.title ?? '').trim()
  const trackers = [...input.trackerIds].sort().join(',')
  return `${artists}\n${title}\n${trackers}`.normalize('NFC')
}

export function parseTorrentPageRef(raw: string): { groupId?: number; torrentId?: number } | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const asNumber = Number.parseInt(trimmed, 10)
  if (Number.isFinite(asNumber) && String(asNumber) === trimmed) {
    return { groupId: asNumber }
  }

  try {
    const url = new URL(trimmed)
    const groupIdRaw = url.searchParams.get('id')
    const torrentIdRaw = url.searchParams.get('torrentid')
    const groupId = groupIdRaw ? Number.parseInt(groupIdRaw, 10) : NaN
    const torrentId = torrentIdRaw ? Number.parseInt(torrentIdRaw, 10) : NaN
    const result: { groupId?: number; torrentId?: number } = {}
    if (Number.isFinite(groupId)) result.groupId = groupId
    if (Number.isFinite(torrentId)) result.torrentId = torrentId
    if (result.groupId === undefined && result.torrentId === undefined) return null
    return result
  } catch {
    return null
  }
}
