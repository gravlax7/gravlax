import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '@shared/types/config'
import { ARTIST_ROLE_PRESETS } from '@shared/types/upload'
import type { FilesProgressCallback } from '@main/core/tools/files/apply'

const mocks = vi.hoisted(() => ({
  applyTagsAndRenames: vi.fn(),
  extractAlbumReleaseWithEmbeddedCoverArt: vi.fn(),
  buildFilesRenamePlan: vi.fn(),
  replaceWorkingCopyFromSource: vi.fn(),
  discoverFLACFiles: vi.fn(),
  enumerateReleasePaths: vi.fn()
}))

vi.mock('@main/core/tools/files/apply', () => ({
  applyTagsAndRenames: mocks.applyTagsAndRenames
}))

vi.mock('@main/core/tags/extract', () => ({
  extractAlbumReleaseWithEmbeddedCoverArt: mocks.extractAlbumReleaseWithEmbeddedCoverArt
}))

vi.mock('@shared/upload/naming', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/upload/naming')>()
  return { ...actual, buildFilesRenamePlan: mocks.buildFilesRenamePlan }
})

vi.mock('@main/core/appdata/workspace', () => ({
  replaceWorkingCopyFromSource: mocks.replaceWorkingCopyFromSource
}))

vi.mock('@main/core/tools/flacFiles', () => ({
  discoverFLACFiles: mocks.discoverFLACFiles
}))

vi.mock('@main/core/tools/releaseFiles', () => ({
  enumerateReleasePaths: mocks.enumerateReleasePaths
}))

import { newState, type State } from '@main/core/uploadflow'
import { TaskScope } from '@main/services/taskSlot'
import { UploadSessionFileChanges } from '@main/services/uploadSessionFileChanges'
import { automaticToolResolver } from '@main/core/tools/binaries'
import type { FilesRenamePlan } from '@shared/upload/naming'

const artist = [{ name: 'Artist', role: 'main' }]

function setup() {
  let state: State = {
    ...newState(),
    draft: {
      ...newState().draft,
      sourcePath: '/source/Old Album',
      workspacePath: '/workspace/Old Album',
      sourceMedia: 'WEB'
    },
    tags: {
      current: { title: 'Old Album' },
      proposed: { title: 'New Album', tracks: [{ title: 'Track', artists: artist }] }
    },
    files: {
      original: {
        restoreAvailable: true
      },
      apply: {
        phase: 'idle',
        onDiskModified: false,
        stripEmbeddedCoverArt: true,
        renameReleaseFolder: true,
        renameTrackFiles: true,
        currentFolderName: 'Old Album',
        files: [{ id: 'track-1', currentPath: 'old.flac' }]
      }
    }
  }
  const startTranscodeInspection = vi.fn()
  const runFileChecksAndWait = vi.fn(async () => {})
  const fileChecksNeedAttention = vi.fn(() => false)
  const goToFileChecks = vi.fn()
  const refreshSourceRestoreStatus = vi.fn(async () => {})
  const notify = vi.fn()
  const cancelGeneratedWork = vi.fn()
  const scope = new TaskScope()
  const service = new UploadSessionFileChanges(
    {
      getState: () => state,
      apply: (next) => {
        state = next
      },
      persistNow: async () => {},
      getConfig: () => ({
        workflow: { confirmBeforeWrites: false },
        naming: {
          albumDescriptionTemplateId: 'x',
          releaseFolderTemplate: '{artists} - {title} ({year}) [{source} {format}]',
          trackFileTemplate: '{trackNumber}. {title}',
          useVariousArtistsTrackFileTemplate: true,
          variousArtistsTrackFileTemplate: '{trackNumber}. {artist} - {title}',
          multiDiscFolderTemplate: 'Disc {discNumber}'
        }
      }) as Config,
      tools: automaticToolResolver,
      createWorkspaceGuard: (workspacePath) => () => state.draft.workspacePath === workspacePath,
      cancelGeneratedWork,
      startTranscodeInspection,
      runFileChecksAndWait,
      fileChecksNeedAttention,
      goToFileChecks,
      refreshSourceRestoreStatus,
      notify
    },
    scope.slot('file-changes')
  )
  return {
    service,
    getState: () => state,
    startTranscodeInspection,
    runFileChecksAndWait,
    fileChecksNeedAttention,
    goToFileChecks,
    notify,
    cancelGeneratedWork
  }
}

describe('UploadSessionFileChanges folder renames', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.buildFilesRenamePlan.mockReturnValue({
      folderName: 'New Album',
      files: [
        {
          id: 'track-1',
          currentPath: 'old.flac',
          targetPath: '01. Track.flac',
          targetFilename: '01. Track.flac',
          changed: true
        }
      ],
      errors: [],
      warnings: [],
      hash: 'plan'
    })
    mocks.applyTagsAndRenames.mockResolvedValue({
      workspacePath: '/workspace/New Album',
      folderName: 'New Album',
      currentPaths: [{ id: 'track-1', currentPath: '01. Track.flac' }],
      changedFileCount: 1,
      strippedPictureCount: 0
    })
    mocks.replaceWorkingCopyFromSource.mockResolvedValue('/workspace/Old Album')
    mocks.discoverFLACFiles.mockResolvedValue([{ relativePath: 'old.flac' }])
    mocks.enumerateReleasePaths.mockResolvedValue({ files: ['old.flac'], directories: [] })
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValue({
      release: { title: 'Old Album' },
      embeddedCoverArtCount: 0
    })
  })

  it('keeps a successful apply current after it renames the release folder', async () => {
    const { service, getState, startTranscodeInspection } = setup()

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(getState().draft.workspacePath).toBe('/workspace/New Album')
    expect(startTranscodeInspection).toHaveBeenCalledOnce()
  })

  it('passes 24bit Lossless encoding from fileChecks before transcode inspection runs', async () => {
    const { service, getState } = setup()
    getState().fileChecks.audio.highestBitDepth = 24
    getState().transcode.inspection = undefined

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(mocks.buildFilesRenamePlan).toHaveBeenCalledWith(
      expect.objectContaining({ encoding: '24bit Lossless' })
    )
  })

  it('shows the applying phase while tags are written', async () => {
    const { service, getState } = setup()
    let finishApply: ((value: unknown) => void) | undefined
    mocks.applyTagsAndRenames.mockReturnValueOnce(new Promise((resolve) => {
      finishApply = resolve
    }))

    const applying = service.applyTagsAndNames(true)

    expect(getState().files.apply.phase).toBe('applying')
    expect(getState().files.apply.progressCurrent).toBe(0)
    expect(getState().files.apply.progressTotal).toBe(2)
    expect(getState().files.apply.progressLabel).toBe('Applying tags and filenames…')
    finishApply?.({
      workspacePath: '/workspace/New Album',
      folderName: 'New Album',
      currentPaths: [{ id: 'track-1', currentPath: '01. Track.flac' }],
      changedFileCount: 1,
      strippedPictureCount: 0
    })
    await expect(applying).resolves.toEqual({ ok: true })
  })

  it('reports write progress as the file-change total', async () => {
    const { service, getState } = setup()
    const progress: Array<{ current?: number; total?: number; label?: string }> = []
    mocks.applyTagsAndRenames.mockImplementationOnce(async (input: {
      onProgress?: FilesProgressCallback
    }) => {
      input.onProgress?.(1, 2, 'Applied tags: old.flac')
      progress.push({
        current: getState().files.apply.progressCurrent,
        total: getState().files.apply.progressTotal,
        label: getState().files.apply.progressLabel
      })
      input.onProgress?.(2, 2, 'Finishing…')
      progress.push({
        current: getState().files.apply.progressCurrent,
        total: getState().files.apply.progressTotal,
        label: getState().files.apply.progressLabel
      })
      return {
        workspacePath: '/workspace/New Album',
        folderName: 'New Album',
        currentPaths: [{ id: 'track-1', currentPath: '01. Track.flac' }],
        changedFileCount: 1,
        strippedPictureCount: 0
      }
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(progress).toEqual([
      { current: 1, total: 2, label: 'Applied tags: old.flac' },
      { current: 2, total: 2, label: 'Finishing…' }
    ])
    expect(getState().files.apply.progressTotal).toBeUndefined()
  })

  it('starts a pending inspection when the applied files already match', async () => {
    const { service, startTranscodeInspection } = setup()
    await service.applyTagsAndNames(true)
    startTranscodeInspection.mockClear()

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(startTranscodeInspection).toHaveBeenCalledOnce()
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
  })

  it.each([true, false])('skips unchanged tags after reading applied files back (rename: %s)', async (rename) => {
    const naming = await vi.importActual<typeof import('@shared/upload/naming')>('@shared/upload/naming')
    mocks.buildFilesRenamePlan.mockImplementation(naming.buildFilesRenamePlan)
    const { service, getState, cancelGeneratedWork, notify } = setup()
    getState().files.apply.renameReleaseFolder = rename
    getState().files.apply.renameTrackFiles = rename
    getState().metadata.selected = { provider: 'manual' }
    const artists = [
      { name: 'Lead', role: 'main' },
      { name: 'Producer', role: 'producer' }
    ]
    service.updateTagsProposed({ ...getState().tags.proposed, artists })
    mocks.applyTagsAndRenames.mockImplementation(async ({ plan }: { plan: FilesRenamePlan }) => ({
      workspacePath: `/workspace/${plan.folderName}`,
      folderName: plan.folderName,
      currentPaths: plan.files.map((file) => ({ id: file.id, currentPath: file.targetPath })),
      payloadPaths: (plan.payloadFiles ?? []).map((file) => ({ id: file.id, currentPath: file.targetPath })),
      changedFileCount: plan.files.filter((file) => file.changed).length,
      strippedPictureCount: 0
    }))
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValue({
      release: {
        title: 'New Album',
        trackCount: 1,
        tracks: [{ title: 'Track', trackNumber: '1', discNumber: '1', artists: artist }]
      },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames()).resolves.toEqual({ ok: true })
    expect(getState().tags.proposed?.artists).toEqual(artists)
    const transcode = getState().transcode
    transcode.phase = 'done'
    const upload = getState().upload
    cancelGeneratedWork.mockClear()
    notify.mockClear()

    // Crossing Tags again after revisiting Metadata must preserve prepared work.
    await expect(service.applyTagsAndNames()).resolves.toEqual({ ok: true })
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
    expect(cancelGeneratedWork).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(getState().transcode).toBe(transcode)
    expect(getState().upload).toBe(upload)

    service.updateTagsProposed({ ...getState().tags.proposed, comment: 'Edited' })
    await expect(service.applyTagsAndNames()).resolves.toEqual({ ok: true })
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledTimes(2)
  })

  it('marks a keep-existing no-op complete without a worker or confirmation', async () => {
    const { service, getState, startTranscodeInspection, cancelGeneratedWork } = setup()
    getState().metadata.selected = { provider: 'keep-existing-tags' }
    getState().files.apply.renameReleaseFolder = false
    getState().files.apply.renameTrackFiles = false
    getState().files.apply.stripEmbeddedCoverArt = false
    mocks.buildFilesRenamePlan.mockReturnValueOnce({
      folderName: 'Old Album',
      files: [{
        id: 'track-1',
        currentPath: 'old.flac',
        targetPath: 'old.flac',
        targetFilename: 'old.flac',
        changed: false
      }],
      payloadFiles: [{
        id: 'track-1',
        kind: 'file',
        currentPath: 'old.flac',
        targetPath: 'old.flac',
        targetName: 'old.flac',
        changed: false,
        track: true
      }],
      folders: [],
      errors: [],
      warnings: [],
      hash: 'keep-noop'
    })

    await expect(service.applyTagsAndNames()).resolves.toEqual({ ok: true })

    expect(mocks.applyTagsAndRenames).not.toHaveBeenCalled()
    expect(cancelGeneratedWork).not.toHaveBeenCalled()
    expect(startTranscodeInspection).toHaveBeenCalledOnce()
    expect(getState().files.apply).toMatchObject({
      phase: 'applied',
      appliedHash: 'keep-noop',
      onDiskModified: false
    })
  })

  it('turns both renames on when current names are over the upload path limit', async () => {
    const { service, getState } = setup()
    getState().metadata.selected = { provider: 'keep-existing-tags' }
    getState().files.apply.renameReleaseFolder = false
    getState().files.apply.renameTrackFiles = false
    getState().files.apply.stripEmbeddedCoverArt = false
    getState().files.apply.currentFolderName = 'Album'
    getState().files.apply.files = [{ id: 'track-1', currentPath: `${'x'.repeat(180)}.flac` }]
    getState().tags.proposed = { title: 'Album', tracks: [{ title: 'Song', artists: artist }] }

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(getState().files.apply.renameTrackFiles).toBe(true)
    expect(getState().files.apply.renameReleaseFolder).toBe(true)
  })

  it('passes rename-only work to the worker with tag writing off', async () => {
    const { service, getState } = setup()
    getState().metadata.selected = { provider: 'keep-existing-tags' }
    getState().files.apply.stripEmbeddedCoverArt = false
    mocks.applyTagsAndRenames.mockResolvedValueOnce({
      workspacePath: '/workspace/New Album',
      folderName: 'New Album',
      currentPaths: [{ id: 'track-1', currentPath: '01. Track.flac' }],
      payloadPaths: [],
      changedFileCount: 1,
      strippedPictureCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(mocks.applyTagsAndRenames).toHaveBeenCalledWith(
      expect.objectContaining({ writeTags: false, stripEmbeddedCoverArt: false })
    )
  })

  it('keeps parsed upload metadata after cover-only work', async () => {
    const { service, getState } = setup()
    getState().metadata.selected = { provider: 'keep-existing-tags' }
    getState().files.apply.renameReleaseFolder = false
    getState().files.apply.renameTrackFiles = false
    getState().files.original.embeddedCoverArtCount = 1
    getState().tags.proposed = {
      title: 'Old Album',
      artists: [{ name: 'Bach, Johann Sebastian', role: 'composer', separatorKept: true }],
      tracks: [{ title: 'Track', artists: artist }]
    }
    mocks.buildFilesRenamePlan.mockReturnValueOnce({
      folderName: 'Old Album',
      files: [{
        id: 'track-1',
        currentPath: 'old.flac',
        targetPath: 'old.flac',
        targetFilename: 'old.flac',
        changed: false
      }],
      payloadFiles: [],
      folders: [],
      errors: [],
      warnings: [],
      hash: 'cover-only'
    })
    mocks.applyTagsAndRenames.mockResolvedValueOnce({
      workspacePath: '/workspace/Old Album',
      folderName: 'Old Album',
      currentPaths: [{ id: 'track-1', currentPath: 'old.flac' }],
      payloadPaths: [],
      changedFileCount: 0,
      strippedPictureCount: 1
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(mocks.applyTagsAndRenames).toHaveBeenCalledWith(
      expect.objectContaining({ writeTags: false, stripEmbeddedCoverArt: true })
    )
    expect(getState().tags.proposed?.artists).toEqual([
      { name: 'Bach, Johann Sebastian', role: 'composer', separatorKept: true }
    ])
    expect(getState().tags.current?.artists).toBeUndefined()
  })

  it('allows navigation past unchanged tags after seeding', async () => {
    const { service, getState, startTranscodeInspection } = setup()
    await service.applyTagsAndNames(true)
    startTranscodeInspection.mockClear()
    getState().seed.phase = 'done'
    getState().files.apply.phase = 'failed'
    getState().files.apply.error = 'Files cannot change after upload or seeding has started.'

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(getState().files.apply.phase).toBe('applied')
    expect(getState().files.apply.error).toBeUndefined()
    expect(startTranscodeInspection).toHaveBeenCalledOnce()
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
  })

  it('still blocks file changes after seeding', async () => {
    const { service, getState } = setup()
    await service.applyTagsAndNames(true)
    getState().seed.phase = 'done'
    mocks.buildFilesRenamePlan.mockReturnValueOnce({
      folderName: 'Changed Album',
      files: [],
      errors: [],
      warnings: [],
      hash: 'changed-plan'
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({
      ok: false,
      error: 'Files cannot change after upload or seeding has started.'
    })
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
  })

  it('does not apply the empty proposal while metadata is loading', async () => {
    const { service, getState } = setup()
    getState().tags = { proposed: {}, releaseStatus: 'loading' }

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({
      ok: false,
      error: 'Metadata is still loading.'
    })
    expect(mocks.applyTagsAndRenames).not.toHaveBeenCalled()
  })

  it('does not apply tags while an artist name still needs a separator choice', async () => {
    const { service, getState } = setup()
    getState().tags.proposed = {
      title: 'New Album',
      artists: [{ name: 'Bach, Jean Sebastian', role: 'composer' }],
      tracks: [{ title: 'Track', artists: artist }]
    }

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({
      ok: false,
      error: 'Choose how to read artist names that contain separators.'
    })
    expect(mocks.applyTagsAndRenames).not.toHaveBeenCalled()
  })

  it('does not apply tags when a date is not YYYY, YYYY-MM, or YYYY-MM-DD', async () => {
    const { service, getState } = setup()
    getState().tags.proposed = {
      title: 'New Album',
      year: 'May 2020',
      tracks: [{ title: 'Track', artists: artist }]
    }

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({
      ok: false,
      error: 'Dates must be YYYY, YYYY-MM, or YYYY-MM-DD.'
    })
    expect(mocks.applyTagsAndRenames).not.toHaveBeenCalled()
  })

  it('keeps source URLs and cover art URL after Apply rereads the files', async () => {
    const { service, getState } = setup()
    getState().tags.proposed = {
      title: 'New Album',
      cover: 'https://example.invalid/cover.jpg',
      urls: ['https://example.invalid/release'],
      tracks: [{ title: 'Track', artists: artist }]
    }

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(getState().tags.current?.cover).toBe('https://example.invalid/cover.jpg')
    expect(getState().tags.current?.urls).toEqual(['https://example.invalid/release'])
    expect(getState().tags.proposed?.cover).toBe('https://example.invalid/cover.jpg')
    expect(getState().tags.proposed?.urls).toEqual(['https://example.invalid/release'])
  })

  it.each(ARTIST_ROLE_PRESETS)('keeps an added release-level %s after reading files back', async (role) => {
    const { service, getState } = setup()
    const lead = { name: 'Lead', role: 'main' }
    const added = { name: 'Added', role }
    const artists = [lead, added]
    const tracks = [{ title: 'Track', artists: [lead] }]
    service.updateTagsProposed({ title: 'New Album', artists, tracks })
    const readBackTracks = [{ ...tracks[0], trackNumber: '1', discNumber: '1' }]
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: {
        title: 'New Album',
        artists: role === 'main' ? artists : [lead],
        tracks: readBackTracks
      },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(mocks.applyTagsAndRenames).toHaveBeenCalledWith(
      expect.objectContaining({ release: { title: 'New Album', artists, tracks } })
    )
    expect(getState().tags.current?.artists).toEqual(artists)
    expect(getState().tags.proposed?.artists).toEqual(artists)
    expect(getState().tags.current?.tracks).toEqual(readBackTracks)
    expect(getState().tags.proposed?.tracks).toEqual(readBackTracks)
    expect(getState().tags.proposedDirty).toBe(false)
  })

  it('keeps separator choices when track credits differ after reading files back', async () => {
    const { service, getState, startTranscodeInspection } = setup()
    const lead = { name: 'Lead', role: 'main' }
    const trackArtists = [
      lead,
      { name: 'Removed', role: 'guest' },
      { name: 'Bach, Johann Sebastian', role: 'composer' }
    ]
    const artists = [
      lead,
      { name: 'Bach, Johann Sebastian', role: 'arranger', separatorKept: true }
    ]
    const tracks = [{
      title: 'Track',
      artists: [
        lead,
        { name: 'Removed', role: 'guest' },
        { name: 'Bach, Johann Sebastian', role: 'composer', separatorKept: true }
      ]
    }]
    service.updateTagsProposed({ title: 'New Album', artists, tracks })
    const readBackTracks = [{ title: 'Track', artists: trackArtists }]
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: { title: 'New Album', artists: trackArtists, tracks: readBackTracks },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })

    expect(getState().tags.current?.artists).toEqual(artists)
    expect(getState().tags.proposed?.artists).toEqual(artists)
    expect(getState().tags.proposed?.tracks).toEqual([{
      title: 'Track',
      artists: [
        lead,
        { name: 'Removed', role: 'guest' },
        { name: 'Bach, Johann Sebastian', role: 'composer', separatorKept: true }
      ]
    }])
    expect(startTranscodeInspection).toHaveBeenCalledOnce()
  })

  it('preserves multiple track guests without triggering separator prompts or rewrites', async () => {
    const naming = await vi.importActual<typeof import('@shared/upload/naming')>('@shared/upload/naming')
    mocks.buildFilesRenamePlan.mockImplementation(naming.buildFilesRenamePlan)

    const { service, getState, notify } = setup()
    const lead = { name: 'Lead', role: 'main' }
    const guestA = { name: 'Guest A', role: 'guest' }
    const guestB = { name: 'Guest B', role: 'guest' }
    const producer = { name: 'Producer', role: 'producer' }
    const tracks = [{
      title: 'Track',
      trackNumber: '1',
      discNumber: '1',
      artists: [lead, guestA, guestB, producer]
    }]

    service.updateTagsProposed({
      title: 'New Album',
      artists: [lead, guestA, guestB],
      tracks
    })

    mocks.applyTagsAndRenames.mockImplementation(async ({ plan }: { plan: FilesRenamePlan }) => ({
      workspacePath: `/workspace/${plan.folderName}`,
      folderName: plan.folderName,
      currentPaths: plan.files.map((file) => ({ id: file.id, currentPath: file.targetPath })),
      payloadPaths: (plan.payloadFiles ?? []).map((file) => ({ id: file.id, currentPath: file.targetPath })),
      changedFileCount: plan.files.filter((file) => file.changed).length,
      strippedPictureCount: 0
    }))
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: {
        title: 'New Album',
        artists: [lead, { name: 'Guest A & Guest B', role: 'guest' }, producer],
        tracks: [{
          title: 'Track',
          trackNumber: '1',
          discNumber: '1',
          artists: [lead, { name: 'Guest A & Guest B', role: 'guest' }, producer]
        }]
      },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(getState().tags.current?.tracks?.[0]?.artists).toEqual([lead, guestA, guestB, producer])
    expect(getState().tags.proposed?.tracks?.[0]?.artists).toEqual([lead, guestA, guestB, producer])

    notify.mockClear()
    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
  })

  it('preserves four or more track guests when rereading returns feat. Various', async () => {
    const { service, getState } = setup()
    const lead = { name: 'Lead', role: 'main' }
    const guests = [
      { name: 'Guest 1', role: 'guest' },
      { name: 'Guest 2', role: 'guest' },
      { name: 'Guest 3', role: 'guest' },
      { name: 'Guest 4', role: 'guest' }
    ]

    service.updateTagsProposed({
      title: 'New Album',
      artists: [lead, ...guests],
      tracks: [{
        title: 'Posse Cut',
        trackNumber: '1',
        discNumber: '1',
        artists: [lead, ...guests]
      }]
    })

    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: {
        title: 'New Album',
        artists: [lead, { name: 'Various', role: 'guest' }],
        tracks: [{
          title: 'Posse Cut',
          trackNumber: '1',
          discNumber: '1',
          artists: [lead, { name: 'Various', role: 'guest' }]
        }]
      },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(getState().tags.current?.tracks?.[0]?.artists).toEqual([lead, ...guests])
    expect(getState().tags.proposed?.tracks?.[0]?.artists).toEqual([lead, ...guests])
  })

  it('stays on tags when rereading finds a new unresolved separator artist', async () => {
    const { service, getState, startTranscodeInspection, notify } = setup()
    service.updateTagsProposed({
      title: 'New Album',
      tracks: [{ title: 'Track', artists: [{ name: 'Lead', role: 'main' }] }]
    })
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: {
        title: 'New Album',
        tracks: [{ title: 'Track', artists: [{ name: 'New & Unresolved', role: 'main' }] }]
      },
      embeddedCoverArtCount: 0
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({
      ok: false,
      error: 'Choose how to read artist names that contain separators.'
    })

    expect(getState().files.apply.phase).toBe('applied')
    expect(getState().files.apply.error).toBeUndefined()
    expect(getState().tags.proposed?.tracks?.[0]?.artists).toEqual([
      { name: 'New & Unresolved', role: 'main' }
    ])
    expect(startTranscodeInspection).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      'warning',
      'Files were applied. Choose how to read artist names that contain separators before continuing.'
    )
  })

  it('keeps a successful restore current after it restores the folder name', async () => {
    const test = setup()
    await test.service.applyTagsAndNames(true)
    test.getState().tags.proposed = { title: 'New Album', tracks: [{ title: 'Track', artists: artist }] }

    await expect(test.service.revertFiles()).resolves.toEqual({ ok: true })
    expect(test.getState().draft.workspacePath).toBe('/workspace/Old Album')
    expect(test.getState().tags.proposed?.title).toBe('New Album')
    expect(test.getState().tags.current?.title).toBe('Old Album')
    expect(test.startTranscodeInspection).toHaveBeenCalledTimes(2)
    expect(test.goToFileChecks).not.toHaveBeenCalled()
  })

  it.each([true, false])('reads applied tracks back by stable IDs with renaming %s', async (rename) => {
    const { service, getState } = setup()
    getState().files.apply.files = [
      { id: 'track-2', currentPath: 'Zoe.flac' },
      { id: 'track-1', currentPath: 'Alice.flac' }
    ]
    getState().files.apply.renameTrackFiles = rename
    getState().tags.orderingNotice = 'Saved ordering notice'
    const tracks = [
      { title: 'First', trackNumber: '1', artists: [{ name: 'Zoe', role: 'main' }] },
      { title: 'Second', trackNumber: '2', artists: [{ name: 'Alice', role: 'main' }, { name: 'Bob', role: 'main' }] }
    ]
    service.updateTagsProposed({ title: 'Album', tracks })
    const paths = rename ? ['Z-first.flac', 'A-second.flac'] : ['Zoe.flac', 'Alice.flac']
    mocks.buildFilesRenamePlan.mockReturnValue({
      folderName: 'Old Album',
      files: getState().files.apply.files.map((file, index) => ({
        ...file, targetPath: paths[index], targetFilename: paths[index], changed: rename
      })),
      errors: [], warnings: [], hash: 'ordered-plan'
    })
    mocks.applyTagsAndRenames.mockResolvedValueOnce({
      workspacePath: '/workspace/Old Album', folderName: 'Old Album',
      currentPaths: [
        { id: 'track-1', currentPath: paths[1] }, { id: 'track-2', currentPath: paths[0] }
      ],
      payloadPaths: [], changedFileCount: rename ? 2 : 0, strippedPictureCount: 0
    })
    mocks.extractAlbumReleaseWithEmbeddedCoverArt.mockResolvedValueOnce({
      release: { title: 'Album', tracks }, embeddedCoverArtCount: 0, relativePaths: paths
    })

    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(mocks.extractAlbumReleaseWithEmbeddedCoverArt)
      .toHaveBeenCalledWith('/workspace/Old Album', paths)
    expect(getState().files.apply.files.map((file) => file.currentPath)).toEqual(paths)
    expect(getState().tags.proposed?.tracks).toEqual(tracks)
    expect(getState().tags.orderingNotice).toBe('Saved ordering notice')
    await expect(service.applyTagsAndNames(true)).resolves.toEqual({ ok: true })
    expect(mocks.applyTagsAndRenames).toHaveBeenCalledOnce()
  })

  it('restores source paths in saved order and keeps IDs and edited proposals', async () => {
    const { service, getState } = setup()
    getState().files.apply.onDiskModified = true
    getState().files.apply.files = [
      { id: 'track-2', currentPath: 'Z-first.flac' },
      { id: 'track-1', currentPath: 'A-second.flac' }
    ]
    getState().files.apply.payloadPaths = [
      { id: 'track-1', kind: 'file', currentPath: 'A-second.flac', originalPath: 'Alice.flac' },
      { id: 'track-2', kind: 'file', currentPath: 'Z-first.flac', originalPath: 'Zoe.flac' }
    ]
    getState().tags.orderingNotice = 'Saved notice'
    const proposed = { tracks: [{ title: 'Edited First' }, { title: 'Edited Second' }] }
    getState().tags.proposed = proposed
    mocks.discoverFLACFiles.mockResolvedValueOnce([{ relativePath: 'Alice.flac' }, { relativePath: 'Zoe.flac' }])
    mocks.enumerateReleasePaths.mockResolvedValueOnce({ files: ['Alice.flac', 'Zoe.flac'], directories: [] })

    await expect(service.revertFiles()).resolves.toEqual({ ok: true })
    expect(mocks.extractAlbumReleaseWithEmbeddedCoverArt)
      .toHaveBeenCalledWith('/workspace/Old Album', ['Zoe.flac', 'Alice.flac'])
    expect(getState().files.apply.files).toEqual([
      { id: 'track-2', currentPath: 'Zoe.flac' }, { id: 'track-1', currentPath: 'Alice.flac' }
    ])
    expect(getState().files.apply.payloadPaths?.find((file) => file.currentPath === 'Alice.flac')?.id)
      .toBe('track-1')
    expect(getState().tags.proposed).toBe(proposed)
    expect(getState().tags.orderingNotice).toBe('Saved notice')
  })

  it('uses historical filename order to restore a legacy session without original paths', async () => {
    const { service, getState } = setup()
    getState().files.apply.onDiskModified = true
    getState().files.apply.files = [
      { id: 'old-first', currentPath: 'renamed-a.flac' }, { id: 'old-second', currentPath: 'renamed-b.flac' }
    ]
    mocks.discoverFLACFiles.mockResolvedValueOnce([{ relativePath: 'Alice.flac' }, { relativePath: 'Zoe.flac' }])
    await expect(service.revertFiles()).resolves.toEqual({ ok: true })
    expect(mocks.extractAlbumReleaseWithEmbeddedCoverArt)
      .toHaveBeenCalledWith('/workspace/Old Album', ['Alice.flac', 'Zoe.flac'])
    expect(getState().files.apply.files.map((file) => file.id)).toEqual(['old-first', 'old-second'])
  })

  it('jumps to file checks when restore brings back problems', async () => {
    const test = setup()
    await test.service.applyTagsAndNames(true)
    test.fileChecksNeedAttention.mockReturnValue(true)

    await expect(test.service.revertFiles()).resolves.toEqual({ ok: true })
    expect(test.goToFileChecks).toHaveBeenCalledOnce()
    expect(test.notify).toHaveBeenCalledWith(
      'warning',
      'The working copy was restored from the source folder. File checks need attention.'
    )
  })
})
