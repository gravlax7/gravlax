import { copyFile, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { Config, CoverImageHostId } from '@shared/types/config'
import { trackerName } from '@shared/trackers'
import type {
  BitDepth,
  Bitrate,
  HostedCoverImage,
  Release,
  Track,
  UploadFormatPayload,
  UploadSnapshot,
  UploadTrackerId
} from '@shared/types'
import { enabledTrackerOptions } from '@shared/config/trackers'
import { derivedUploadFieldsFromTags } from '@shared/upload/derivedFields'
import { discoverLogFiles } from '@main/core/tools/diagnostics/sourceMedia'
import { discoverFLACFiles } from '@main/core/tools/flacFiles'
import { enumerateReleaseFiles, totalSize } from '@main/core/tools/releaseFiles'
import { readFLACStreamInfo } from '@main/core/tools/flacLayout'
import {
  albumDescMetadataFromRelease,
  generateAlbumDescription,
  type AlbumDescMetadata,
  type TrackDescInput
} from '@shared/upload/albumDescription'
import type { ReleaseTemplateInput } from '@shared/upload/releaseDescription'
import { generateReleaseDescription } from '@main/core/tools/upload/descriptions'
import {
  generateConversionDescription,
  generateTranscodeDescription
} from '@main/core/tools/transcode'
import { downloadCoverIfNonexistent } from '@main/core/tools/upload/cover'
import { uploadImageToHost } from '@main/core/tools/imagehosts/upload'
import { isCoverImageHostId, isValidCoverImageHost } from '@shared/config/imageHosts'
import { trackerEncoding } from '@shared/upload/encodings'
import { emptyGroupIds } from '@shared/upload/groupIds'
import { formatTrackerTags } from '@shared/upload/trackerTags'
import type { State } from './state'
import { emptyGroupSearch } from './groupSearch'

export function genresToTags(genres: string[] | undefined): string {
  return formatTrackerTags(genres ?? [])
}

export function resolveUploadTags(s: State): string {
  const proposed = genresToTags(s.tags.proposed?.genres)
  if (proposed) return proposed
  return genresToTags(s.tags.current?.genres)
}

export function fingerprintUploadInputs(s: State, cfg: Config, version: string): string {
  const trackers = enabledTrackerOptions(cfg).sort().join(',')
  const proposed = s.tags.proposed ?? {}
  const jobs = (s.transcode.jobs ?? [])
    .filter((job) => job.status === 'succeeded')
    .map((job) => `${job.optionId}:${job.outputPath ?? ''}`)
    .sort()
  const selected = [...(s.transcode.selectedOptionIds ?? [])].sort()
  return JSON.stringify({
    version,
    trackers,
    workspace: s.draft.workspacePath,
    filePlan: s.files.apply.appliedHash ?? '',
    media: s.draft.sourceMedia,
    lossy: s.draft.lossyMaster,
    albumTemplate: cfg.descriptions.albumTemplate,
    releaseTemplate: cfg.descriptions.releaseTemplate,
    transcodeTemplate: cfg.descriptions.transcodeTemplate,
    includeFooter: cfg.descriptions.includeFooter,
    useUpcAsCatNo: cfg.workflow.useUpcAsCatNo,
    proposed: {
      artists: proposed.artists,
      albumArtist: proposed.albumArtist,
      title: proposed.title,
      groupYear: proposed.groupYear,
      year: proposed.year,
      editionTitle: proposed.editionTitle,
      label: proposed.label,
      catNo: proposed.catNo,
      upc: proposed.upc,
      genres: proposed.genres,
      releaseType: proposed.releaseType,
      comment: proposed.comment,
      urls: proposed.urls,
      tracks: proposed.tracks
    },
    metaUrl: s.metadata.selected?.url ?? '',
    encoding: s.transcode.inspection?.encoding,
    sampleRate: s.transcode.inspection?.sampleRate,
    hybrid: s.transcode.inspection?.hybrid,
    audio: s.fileChecks.audio.tracks,
    selected,
    jobs
  })
}

/** The open upload as album description input. Settings also previews it as a sample. */
export async function albumDescriptionInput(
  s: State,
  release: Release = s.tags.proposed ?? {}
): Promise<{ tracks: TrackDescInput[]; metadata: AlbumDescMetadata }> {
  const tracks = await collectTrackDescInputs(
    s.draft.workspacePath,
    release.tracks,
    s.files.apply.files.map((file) => file.currentPath)
  )
  const metadata = albumDescMetadataFromRelease(release, {
    sourceUrl: s.metadata.selected?.url?.trim() || undefined,
    formats: s.draft.sourceMedia || undefined
  })
  return { tracks, metadata }
}

/** The open upload as source release description input. Settings also previews it as a sample. */
export function releaseDescriptionInput(
  s: State,
  release: Release = s.tags.proposed ?? {},
  tracks: TrackDescInput[] = [],
  version = ''
): ReleaseTemplateInput {
  const inspection = s.transcode.inspection
  const depths = tracks.map((track) => track.bitDepth ?? 0).filter((depth) => depth > 0)
  const rates = tracks.map((track) => track.sampleRate ?? 0).filter((rate) => rate > 0)
  const hybrid = inspection?.hybrid ?? (new Set(depths).size > 1 || new Set(rates).size > 1)
  const bitDepth = inspection
    ? (inspection.encoding === '24bit Lossless' ? 24 : 16)
    : (depths[0] ?? 16)
  const sampleRate = inspection?.sampleRate ?? (rates[0] ?? 0)
  return {
    bitDepth,
    sampleRate,
    hybrid,
    lossyMaster: s.draft.lossyMaster,
    sourceMedia: s.draft.sourceMedia,
    sourceUrl: s.metadata.selected?.url?.trim() || undefined,
    metadataUrls: release.urls,
    year: release.year || release.groupYear,
    editionTitle: release.editionTitle,
    label: release.label,
    catNo: release.catNo,
    comment: release.comment,
    tracks,
    version
  }
}

export async function buildUploadSnapshot(
  s: State,
  cfg: Config,
  options: { version: string; previousImage?: string }
): Promise<UploadSnapshot> {
  const proposed = s.tags.proposed ?? {}
  const inspection = s.transcode.inspection
  const trackerIds = enabledTrackerOptions(cfg)
  const orderedTrackPaths = s.files.apply.files.map((file) => file.currentPath)
  const { tracks: trackInputs, metadata } = await albumDescriptionInput(s)
  const albumDesc = generateAlbumDescription(cfg.descriptions.albumTemplate, trackInputs, metadata)
  const hybrid = inspection?.hybrid ?? false
  const sourceReleaseDesc = generateReleaseDescription(
    releaseDescriptionInput(s, proposed, trackInputs, options.version),
    cfg.descriptions.releaseTemplate,
    { includeFooter: cfg.descriptions.includeFooter }
  )

  const logfileNames =
    s.draft.sourceMedia === 'CD'
      ? (await discoverLogFiles(s.draft.workspacePath)).map((file) => file.relativePath)
      : []

  const formats: UploadFormatPayload[] = [
    {
      id: 'source',
      label: hybrid
        ? 'FLAC · Mixed audio properties'
        : `FLAC ${inspection?.encoding ?? 'Lossless'}`,
      folderPath: s.draft.workspacePath,
      format: 'FLAC',
      bitrate: inspection?.encoding ?? 'Lossless',
      otherBitrate: '',
      vbr: false,
      releaseDesc: sourceReleaseDesc,
      logfileNames
    }
  ]

  const selectedIds = new Set(s.transcode.selectedOptionIds ?? [])
  const optionsById = new Map((inspection?.options ?? []).map((option) => [option.id, option]))
  for (const job of s.transcode.jobs ?? []) {
    if (!selectedIds.has(job.optionId)) continue
    if (job.status !== 'succeeded') continue
    if (!job.outputPath) continue
    const option = optionsById.get(job.optionId)
    if (!option) continue

    if (option.action === 'transcode' && option.bitrate) {
      formats.push({
        id: option.id,
        label: option.name,
        folderPath: job.outputPath,
        format: 'MP3',
        bitrate: trackerEncoding(option.bitrate),
        otherBitrate: '',
        vbr: option.bitrate === 'V0',
        releaseDesc: generateTranscodeDescription(
          option.bitrate as Bitrate,
          options.version,
          cfg.descriptions.transcodeTemplate,
          { includeFooter: cfg.descriptions.includeFooter }
        ),
        logfileNames: []
      })
      continue
    }

    if (option.action === 'downconvert') {
      const targetDepth = (option.targetBitDepth ?? 16) as BitDepth
      const targetRate = option.targetSampleRate ?? null
      const convertedTracks = await collectTrackDescInputs(
        job.outputPath,
        proposed.tracks,
        orderedTrackPaths
      )
      formats.push({
        id: option.id,
        label: option.name,
        folderPath: job.outputPath,
        format: 'FLAC',
        bitrate: targetDepth === 24 ? '24bit Lossless' : 'Lossless',
        otherBitrate: '',
        vbr: false,
        releaseDesc: generateConversionDescription(
          targetRate,
          targetDepth,
          options.version,
          convertedTracks,
          cfg.descriptions.transcodeTemplate,
          { includeFooter: cfg.descriptions.includeFooter }
        ),
        logfileNames: []
      })
    }
  }

  const cover = await resolveCoverImage({
    workspacePath: s.draft.workspacePath,
    coverUrl: proposed.cover,
    previousImage: options.previousImage
  })
  await syncCoverToAlternateFormats(cover.coverPath, formats)
  const sizedFormats = await sizeFormats(formats)
  const derivedFromTags = derivedUploadFieldsFromTags(proposed, cfg.workflow)

  return {
    phase: 'ready',
    selectedTrackerIds: trackerIds,
    ...derivedFromTags,
    derivedFromTags,
    orpheusSplit: false,
    unknown: false,
    scene: false,
    media: s.draft.sourceMedia || '',
    tags: resolveUploadTags(s),
    image: cover.image,
    coverPath: cover.coverPath,
    hostedCoverImages: {},
    albumDesc,
    groupIds: emptyGroupIds(),
    formats: sizedFormats,
    groupSearch: emptyGroupSearch(),
    seededFrom: fingerprintUploadInputs(s, cfg, options.version),
    error: undefined
  }
}

export async function syncCoverToAlternateFormats(
  coverPath: string | undefined,
  formats: readonly UploadFormatPayload[]
): Promise<boolean> {
  const sourcePath = (coverPath ?? '').trim()
  const alternateFormats = formats.filter((format) => format.id !== 'source')
  if (!sourcePath || alternateFormats.length === 0) return false

  const source = resolve(sourcePath)
  const sourceData = await readFile(source)
  let changed = false

  for (const format of alternateFormats) {
    const destination = resolve(join(format.folderPath, basename(source)))
    if (destination === source) continue
    if (await fileMatches(destination, sourceData)) continue
    await copyFile(source, destination)
    changed = true
  }

  return changed
}

export async function sizeFormats(
  formats: readonly UploadFormatPayload[]
): Promise<UploadFormatPayload[]> {
  return Promise.all(
    formats.map(async (format) => ({
      ...format,
      sizeBytes: totalSize(await enumerateReleaseFiles(format.folderPath))
    }))
  )
}

async function fileMatches(path: string, expected: Buffer): Promise<boolean> {
  try {
    return (await readFile(path)).equals(expected)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw err
  }
}

export async function resolveCoverImage(options: {
  workspacePath: string
  coverUrl?: string
  previousImage?: string
}): Promise<{ image: string; coverPath: string }> {
  if (!options.workspacePath) return { image: '', coverPath: '' }

  const { path: coverPath } = await downloadCoverIfNonexistent(
    options.workspacePath,
    options.coverUrl
  )
  return {
    image: (options.previousImage ?? '').trim(),
    coverPath: coverPath ?? ''
  }
}

export interface HostCoverImagesResult {
  hostedCoverImages: Partial<Record<UploadTrackerId, HostedCoverImage>>
  error?: string
}

export async function hostCoverImagesForSubmit(
  s: State,
  cfg: Config,
  trackerIds: readonly UploadTrackerId[],
  beforeTrackerRequest?: (id: UploadTrackerId) => void
): Promise<HostCoverImagesResult> {
  const upload = s.upload
  const hostedCoverImages = structuredClone(upload.hostedCoverImages ?? {})
  if ((upload.image ?? '').trim()) return { hostedCoverImages }

  const coverPath = (upload.coverPath ?? '').trim()
  if (!coverPath) return { hostedCoverImages }

  const trackersByHost = new Map<CoverImageHostId, UploadTrackerId[]>()
  const savedUrlByHost = new Map<CoverImageHostId, string>()
  for (const image of Object.values(hostedCoverImages)) {
    if (image && isCoverImageHostId(image.host) && image.url.trim()) {
      savedUrlByHost.set(image.host, image.url.trim())
    }
  }
  const errors: string[] = []
  for (const trackerId of trackerIds) {
    const groupId = upload.groupIds?.[trackerId]
    if (typeof groupId === 'number' && Number.isFinite(groupId)) continue

    const host = cfg.trackers[trackerId].coverImageHost.trim()
    if (!host) {
      delete hostedCoverImages[trackerId]
      errors.push(`${trackerName(trackerId)} has no cover image host selected.`)
      continue
    }
    if (!isCoverImageHostId(host) || !isValidCoverImageHost(cfg, host)) {
      delete hostedCoverImages[trackerId]
      errors.push(`${trackerName(trackerId)} has an invalid cover image host: ${host}.`)
      continue
    }

    const existing = hostedCoverImages[trackerId]
    if (existing?.host === host && existing.url.trim()) continue
    const savedUrl = savedUrlByHost.get(host)
    if (savedUrl) {
      hostedCoverImages[trackerId] = { host, url: savedUrl }
      continue
    }
    const trackers = trackersByHost.get(host) ?? []
    trackers.push(trackerId)
    trackersByHost.set(host, trackers)
  }

  for (const [host, trackers] of trackersByHost) {
    try {
      trackers.forEach((id) => beforeTrackerRequest?.(id))
      const url = await uploadImageToHost(
        cfg,
        host,
        coverPath,
        host === 'redacted' ? () => trackers.forEach((id) => beforeTrackerRequest?.(id)) : undefined
      )
      if (!url) {
        errors.push(coverHostError(trackers, host))
        continue
      }
      for (const trackerId of trackers) {
        hostedCoverImages[trackerId] = { host, url }
      }
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : ''
      errors.push(`${coverHostError(trackers, host)}${detail}`)
    }
  }

  return {
    hostedCoverImages,
    ...(errors.length > 0 ? { error: errors.join(' ') } : {})
  }
}

function coverHostError(trackers: readonly UploadTrackerId[], host: CoverImageHostId): string {
  const names = trackers.map(trackerName).join(' and ')
  return `Failed to upload ${names} cover to ${host}.`
}

async function collectTrackDescInputs(
  workspacePath: string,
  tracks: Track[] | undefined,
  orderedPaths: string[] = []
): Promise<TrackDescInput[]> {
  if (!workspacePath) {
    return (tracks ?? []).map((track) => trackToDesc(track, undefined))
  }
  let files
  try {
    files = await discoverFLACFiles(workspacePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return (tracks ?? []).map((track) => trackToDesc(track, undefined))
  }
  const orderedFiles =
    orderedPaths.length > 0
      ? orderedPaths
          .map((path) => files.find((file) => file.relativePath === path))
          .filter((file): file is NonNullable<typeof file> => Boolean(file))
      : files
  const streamInfo: Array<{ durationSeconds: number; bitDepth?: number; sampleRate?: number }> = []
  for (const file of orderedFiles) {
    try {
      const info = await readFLACStreamInfo(file.absolutePath)
      streamInfo.push({
        durationSeconds: info.durationSeconds,
        bitDepth: info.bitsPerSample,
        sampleRate: info.sampleRate
      })
    } catch {
      streamInfo.push({ durationSeconds: 0 })
    }
  }
  if (tracks && tracks.length > 0) {
    return tracks.map((track, index) => trackToDesc(track, streamInfo[index]))
  }
  return orderedFiles.map((file, index) => ({
    discNumber: '1',
    trackNumber: String(index + 1).padStart(2, '0'),
    title: file.relativePath.replace(/\.flac$/i, ''),
    artists: [],
    durationSeconds: streamInfo[index]?.durationSeconds ?? 0,
    bitDepth: streamInfo[index]?.bitDepth,
    sampleRate: streamInfo[index]?.sampleRate
  }))
}

function trackToDesc(
  track: Track,
  stream: { durationSeconds: number; bitDepth?: number; sampleRate?: number } | undefined
): TrackDescInput {
  return {
    discNumber: track.discNumber,
    trackNumber: track.trackNumber,
    title: track.title,
    artists: (track.artists ?? []).map((artist) => ({
      name: artist.name,
      role: artist.role
    })),
    durationSeconds: stream?.durationSeconds ?? 0,
    bitDepth: stream?.bitDepth,
    sampleRate: stream?.sampleRate
  }
}
