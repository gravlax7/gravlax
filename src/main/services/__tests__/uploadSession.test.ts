import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import {
  markBackgroundTaskCompleted,
  markBackgroundTaskRunning,
  newBackgroundWork,
  newState,
  selectSourcePath,
  setSourceMedia,
  stepIndex,
  type State
} from '@main/core/uploadflow'
import {
  transcodeProgressAcrossFormats,
  UploadSession
} from '@main/services/uploadSession'
import { automaticToolResolver } from '@main/core/tools/binaries'
import { validatePreparedUploadFormats } from '@shared/upload/validation'

type SessionRuntime = {
  current: State
  apply: (next: State) => void
}

function newSession(config = defaultConfig()): UploadSession {
  return new UploadSession({
    appVersion: '9.8.7',
    userDataPath: '',
    getConfig: () => config,
    trashItem: async () => undefined,
    tools: automaticToolResolver,
    send: () => undefined
  })
}

function runtimeOf(session: UploadSession): SessionRuntime {
  return (session as unknown as { runtime: SessionRuntime }).runtime
}

function integrityReadyState(): State {
  const state = newState()
  state.fileChecks.integrity = {
    status: 'passed',
    checkedCount: 1,
    failures: [],
    repairedPaths: [],
    repairErrors: []
  }
  return state
}

function completedAlternateFormats(): State['transcode'] {
  return {
    phase: 'done',
    inspection: {
      encoding: '24bit Lossless',
      sampleRate: 48000,
      trackCount: 1,
      hybrid: false,
      blockers: [],
      options: [
        {
          id: 'downconvert-16-48000',
          name: '16bit 48.0 kHz',
          action: 'downconvert',
          targetBitDepth: 16,
          targetSampleRate: 48000,
          outputFolderName: 'Album [FLAC]'
        },
        {
          id: 'transcode-V0',
          name: 'MP3 V0',
          action: 'transcode',
          bitrate: 'V0',
          outputFolderName: 'Album [MP3 V0]'
        }
      ]
    },
    selectedOptionIds: ['downconvert-16-48000', 'transcode-V0'],
    essentialOnly: true,
    jobs: [
      {
        optionId: 'downconvert-16-48000',
        status: 'succeeded',
        outputPath: '/workspace/Album [FLAC]'
      },
      {
        optionId: 'transcode-V0',
        status: 'succeeded',
        outputPath: '/workspace/Album [MP3 V0]'
      }
    ]
  }
}

describe('UploadSession', () => {
  it('tracks each format as one part of multi-format transcode progress', () => {
    expect(transcodeProgressAcrossFormats(1, 3, { completed: 0, total: 10 })).toEqual({
      current: 1000,
      total: 3000
    })
    expect(transcodeProgressAcrossFormats(1, 3, { completed: 5, total: 10 })).toEqual({
      current: 1500,
      total: 3000
    })
    expect(transcodeProgressAcrossFormats(2, 3, { completed: 10, total: 10 })).toEqual({
      current: 3000,
      total: 3000
    })
  })

  it('preselects manual metadata when the metadata step opens', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    let state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
    state.fileChecks.structure.ready = true
    state.fileChecks.integrity = {
      status: 'passed',
      checkedCount: 1,
      failures: [],
      repairedPaths: [],
      repairErrors: []
    }
    state = markBackgroundTaskCompleted(state, 'file-checks', 'done')
    state.currentStep = stepIndex('spectrals') ?? 1
    runtime.apply(state)

    await expect(session.setCurrentStep(stepIndex('metadata') ?? 2)).resolves.toEqual({ ok: true })

    expect(session.getState().metadata.selected).toEqual({ provider: 'manual' })
  })

  it('preselects existing tags and turns file changes off when configured', async () => {
    const config = defaultConfig()
    config.workflow.keepExistingTagsByDefault = true
    const session = newSession(config)
    const runtime = runtimeOf(session)
    let state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
    state.fileChecks.structure.ready = true
    state.fileChecks.integrity.status = 'passed'
    state = markBackgroundTaskCompleted(state, 'file-checks', 'done')
    state.currentStep = stepIndex('spectrals') ?? 1
    runtime.apply(state)

    await expect(session.setCurrentStep(stepIndex('metadata') ?? 2)).resolves.toEqual({ ok: true })

    expect(session.getState().metadata.selected).toEqual({ provider: 'keep-existing-tags' })
    expect(session.getState().files.apply).toMatchObject({
      renameReleaseFolder: false,
      renameTrackFiles: false,
      stripEmbeddedCoverArt: false
    })
  })

  it('keeps a user metadata choice when the configured default differs', async () => {
    const config = defaultConfig()
    config.workflow.keepExistingTagsByDefault = true
    const session = newSession(config)
    const runtime = runtimeOf(session)
    let state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
    state.fileChecks.structure.ready = true
    state.fileChecks.integrity.status = 'passed'
    state = markBackgroundTaskCompleted(state, 'file-checks', 'done')
    state.currentStep = stepIndex('spectrals') ?? 1
    state.metadata.selected = { provider: 'manual' }
    runtime.apply(state)

    await expect(session.setCurrentStep(stepIndex('metadata') ?? 2)).resolves.toEqual({ ok: true })

    expect(session.getState().metadata.selected).toEqual({ provider: 'manual' })
  })

  it('turns existing-tag file choices off without turning them back on for Manual', () => {
    const session = newSession()

    session.selectMetadataMatch({ provider: 'keep-existing-tags' })
    expect(session.getState().files.apply).toMatchObject({
      renameReleaseFolder: false,
      renameTrackFiles: false,
      stripEmbeddedCoverArt: false
    })

    session.selectMetadataMatch({ provider: 'manual' })
    expect(session.getState().files.apply).toMatchObject({
      renameReleaseFolder: false,
      renameTrackFiles: false,
      stripEmbeddedCoverArt: false
    })
  })

  it('copies the release read from disk into existing-tag upload data', () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    runtime.apply({
      ...runtime.current,
      draft: { ...runtime.current.draft, workspacePath: '/workspace/Album' },
      tags: {
        current: {
          title: 'Album',
          artists: [{ name: 'Artist', role: 'main' }],
          tracks: [{ title: 'Track' }]
        },
        currentStatus: 'ready'
      }
    })

    session.selectMetadataMatch({ provider: 'keep-existing-tags' })

    expect(session.getState().tags.selected).toEqual(session.getState().tags.current)
    expect(session.getState().tags.proposed).toEqual(session.getState().tags.current)
    expect(session.getState().tags.proposed).not.toBe(session.getState().tags.current)
  })

  it('starts read-only preflight work before FLAC integrity passes', () => {
    const session = newSession()
    const internal = session as unknown as {
      scheduleReadyTasks: () => void
      startFileChecksIfReady: () => void
      startSpectralsIfReady: () => void
      startMetadataIfReady: () => void
      startTranscodeInspectIfReady: () => void
      startTagsCurrentIfReady: () => Promise<void>
      startTagsReleaseIfNeeded: () => Promise<void>
    }
    const files = vi.spyOn(internal, 'startFileChecksIfReady').mockImplementation(() => undefined)
    const spectrals = vi.spyOn(internal, 'startSpectralsIfReady').mockImplementation(() => undefined)
    const metadata = vi.spyOn(internal, 'startMetadataIfReady').mockImplementation(() => undefined)
    const transcode = vi.spyOn(internal, 'startTranscodeInspectIfReady').mockImplementation(() => undefined)
    const tagsCurrent = vi.spyOn(internal, 'startTagsCurrentIfReady').mockResolvedValue()
    const tagsRelease = vi.spyOn(internal, 'startTagsReleaseIfNeeded').mockResolvedValue()

    internal.scheduleReadyTasks()
    expect(files).toHaveBeenCalledOnce()
    expect(spectrals).toHaveBeenCalledOnce()
    expect(metadata).toHaveBeenCalledOnce()
    expect(transcode).toHaveBeenCalledOnce()
    expect(tagsCurrent).toHaveBeenCalledOnce()
    expect(tagsRelease).toHaveBeenCalledOnce()
  })

  it('refuses to encode before FLAC integrity passes', async () => {
    const send = vi.fn()
    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: defaultConfig,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send
    })

    await session.runTranscode()

    expect(send).toHaveBeenCalledWith('upload:notify', {
      level: 'warning',
      message: 'Wait for FLAC integrity checks before transcoding.'
    })
  })

  it('queues spectrals again after waiting for a repair stop', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = markBackgroundTaskRunning({
      ...runtime.current,
      background: newBackgroundWork('/source'),
      metadata: { selected: { provider: 'manual' } },
      tags: { proposed: { title: 'Edited title' }, proposedDirty: true },
      transcode: completedAlternateFormats()
    }, 'spectrals')
    runtime.apply(state)
    const metadata = structuredClone(state.metadata)
    const tags = structuredClone(state.tags)
    const transcode = structuredClone(state.transcode)

    let finishStop!: () => void
    const stopped = new Promise<void>((resolve) => { finishStop = resolve })
    const cancelAndWait = vi.fn(() => stopped)
    const internal = session as unknown as {
      spectrals: { cancelAndWait: () => Promise<void> }
      stopSpectralsForRepair: (task: { signal: AbortSignal; fresh: () => boolean }) => Promise<void>
    }
    internal.spectrals = { cancelAndWait }
    const controller = new AbortController()
    const stopping = internal.stopSpectralsForRepair({
      signal: controller.signal,
      fresh: () => !controller.signal.aborted
    })

    expect(cancelAndWait).toHaveBeenCalledOnce()
    expect(runtime.current.background.tasks.find((task) => task.id === 'spectrals')?.status)
      .toBe('running')
    finishStop()
    await stopping

    expect(runtime.current.background.tasks.find((task) => task.id === 'spectrals')?.status)
      .toBe('queued')
    expect(runtime.current.metadata).toEqual(metadata)
    expect(runtime.current.tags).toEqual(tags)
    expect(runtime.current.transcode).toEqual(transcode)
  })

  it('refuses integrity repair after an upload has completed', async () => {
    const send = vi.fn()
    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: defaultConfig,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send
    })
    const runtime = runtimeOf(session)
    runtime.apply({
      ...runtime.current,
      upload: { ...runtime.current.upload, phase: 'done' }
    })

    await session.repairFlacIntegrity()

    expect(send).toHaveBeenCalledWith('upload:notify', {
      level: 'error',
      message: 'FLACs cannot be repaired after upload or seeding has started.'
    })
  })

  it('opens each group page once and survives a failed open', async () => {
    const send = vi.fn()
    const openExternal = vi.fn(async (url: string) => {
      if (url.endsWith('id=2')) throw new Error('no browser')
    })
    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: defaultConfig,
      trashItem: async () => undefined,
      openExternal,
      tools: automaticToolResolver,
      send
    })
    const submission = (id: string, groupUrl?: string) => ({
      id,
      trackerId: 'redacted' as const,
      formatId: id,
      label: id,
      status: 'done' as const,
      groupUrl
    })

    await (session as unknown as {
      submitService: { openGroupPages: (submissions: ReturnType<typeof submission>[]) => Promise<void> }
    }).submitService.openGroupPages([
      submission('a', 'https://tracker.test/g?id=1'),
      submission('b', 'https://tracker.test/g?id=1'),
      submission('c', 'https://tracker.test/g?id=2'),
      submission('d')
    ])

    expect(openExternal.mock.calls.map(([url]) => url)).toEqual([
      'https://tracker.test/g?id=1',
      'https://tracker.test/g?id=2'
    ])
    expect(send).toHaveBeenCalledWith('upload:notify', {
      level: 'warning',
      message: 'Could not open https://tracker.test/g?id=2: no browser'
    })
  })

  it('refuses tracker submission until FLAC integrity passes', async () => {
    const session = newSession()
    const state = newState()
    state.upload.phase = 'ready'
    runtimeOf(session).apply(state)

    await expect(session.submitUpload()).resolves.toEqual({
      ok: false,
      error: 'Repair failed FLAC integrity checks before uploading.'
    })
    expect(session.getState().upload.phase).toBe('failed')
  })

  it('commits the report while keeping a description edit made during the build', async () => {
    const session = newSession()
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Album' }

    const runtime = runtimeOf(session)
    runtime.apply(state)

    const building = session.ensureUploadReport()
    session.updateUploadReport({ albumDesc: 'My edited description' })
    await building
    await session.flushPersist()

    expect(session.getState().upload.albumDesc).toBe('My edited description')
    expect(session.getState().upload.formats?.map((format) => format.id)).toEqual(['source'])
    expect(session.getState().upload.seededFrom).toBeTruthy()
  })

  it('refuses to open a skipped Transcode step', async () => {
    const config = defaultConfig()
    config.workflow.skipTranscode = true
    const session = newSession(config)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 5
    runtimeOf(session).apply(state)

    await expect(session.setCurrentStep(stepIndex('transcode') ?? 4)).resolves.toEqual({
      ok: false,
      error: 'The Transcode step is turned off in Settings.'
    })
  })

  it('uploads only the 24-bit source when moving past a skipped Transcode step', async () => {
    const config = defaultConfig()
    config.workflow.skipTranscode = true
    const session = newSession(config)
    let state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
    state.fileChecks = integrityReadyState().fileChecks
    state.fileChecks.structure.ready = true
    state = markBackgroundTaskCompleted(state, 'file-checks', 'done')
    state = markBackgroundTaskCompleted(state, 'spectrals', 'done')
    state.metadata.selected = { provider: 'manual' }
    state.tags.proposed = { title: 'Album' }
    state.transcode = completedAlternateFormats()
    state.currentStep = stepIndex('transcode') ?? 4
    runtimeOf(session).apply(state)

    await expect(session.setCurrentStep(stepIndex('upload') ?? 5)).resolves.toEqual({ ok: true })
    await session.ensureUploadReport()

    const result = session.getState()
    expect(result.transcode.selectedOptionIds).toEqual([])
    expect(result.upload.formats?.map((format) => format.id)).toEqual(['source'])
    expect(result.upload.formats?.[0]?.bitrate).toBe('24bit Lossless')
    expect(result.upload.formats?.[0]?.releaseDesc).toContain('48.0')
  })

  it('uses the running app version in the upload report', async () => {
    const session = newSession()
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Album' }

    const runtime = runtimeOf(session)
    runtime.apply(state)

    await session.ensureUploadReport()

    expect(session.getState().upload.formats?.[0]?.releaseDesc).toContain(
      '[hr]Uploaded with [b]gravlax[/b] v9.8.7'
    )
  })

  it('keeps completed FLAC and MP3 formats when group search changes during the build', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Album' }
    state.transcode = completedAlternateFormats()
    runtime.apply(state)

    const building = session.ensureUploadReport()
    runtime.apply({
      ...runtime.current,
      upload: {
        ...runtime.current.upload,
        groupSearch: {
          status: 'done',
          queryStrings: ['Album'],
          trackerIds: [],
          fingerprint: 'search-result',
          results: []
        }
      }
    })
    await building

    const result = session.getState()
    expect(result.upload.formats?.map((format) => format.id)).toEqual([
      'source',
      'downconvert-16-48000',
      'transcode-V0'
    ])
    expect(result.upload.groupSearch?.fingerprint).toBe('search-result')
    expect(validatePreparedUploadFormats(result)).toBeNull()
  })

  it('keeps format edits while adding formats completed during the build', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Album' }
    runtime.apply(state)
    await session.ensureUploadReport()

    runtime.apply({ ...runtime.current, transcode: completedAlternateFormats() })
    const building = session.ensureUploadReport()
    session.updateUploadReport({
      formats: (runtime.current.upload.formats ?? []).map((format) => ({
        ...format,
        releaseDesc: 'My source description'
      }))
    })
    await building

    const formats = session.getState().upload.formats ?? []
    expect(formats.map((format) => format.id)).toEqual([
      'source',
      'downconvert-16-48000',
      'transcode-V0'
    ])
    expect(formats[0]?.releaseDesc).toBe('My source description')
    expect(session.getState().upload.seededFrom).toBeTruthy()
  })

  it('rebuilds with the latest inputs when they change during the build', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Old title' }
    runtime.apply(state)

    const building = session.ensureUploadReport()
    runtime.apply({
      ...runtime.current,
      tags: {
        ...runtime.current.tags,
        proposed: { ...runtime.current.tags.proposed, title: 'New title' }
      }
    })
    await building

    expect(session.getState().upload.title).toBe('New title')
    expect(session.getState().upload.seededFrom).toBeTruthy()
  })

  it('does not replace a payload that starts submitting during the build', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Album' }
    runtime.apply(state)

    const building = session.ensureUploadReport()
    runtime.apply({
      ...runtime.current,
      upload: {
        ...runtime.current.upload,
        phase: 'submitting',
        formats: [
          {
            id: 'fixed',
            label: 'Fixed payload',
            folderPath: '/workspace/fixed',
            format: 'FLAC',
            bitrate: 'Lossless',
            otherBitrate: '',
            vbr: false,
            releaseDesc: 'Do not replace',
            logfileNames: []
          }
        ]
      }
    })
    await building

    expect(session.getState().upload.phase).toBe('submitting')
    expect(session.getState().upload.formats?.map((format) => format.id)).toEqual(['fixed'])
  })

  it('does not commit a report after the workspace changes', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = integrityReadyState()
    state.currentStep = stepIndex('upload') ?? 6
    state.tags.proposed = { title: 'Old workspace' }
    runtime.apply(state)

    const building = session.ensureUploadReport()
    runtime.apply({
      ...runtime.current,
      draft: { ...runtime.current.draft, workspacePath: '/workspace/new' },
      tags: { ...runtime.current.tags, proposed: { title: 'New workspace' } }
    })
    await building

    expect(session.getState().upload.formats).toEqual([])
    expect(session.getState().upload.seededFrom).toBe('')
  })

  it('sets, resets, and validates transcode folder name overrides before advancing', async () => {
    const session = newSession()
    const runtime = runtimeOf(session)
    const state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
    state.fileChecks.structure.ready = true
    state.fileChecks.integrity = {
      status: 'passed',
      checkedCount: 1,
      failures: [],
      repairedPaths: [],
      repairErrors: []
    }
    state.draft.workspacePath = '/workspace/Album [24-96 FLAC]'
    state.files.apply.currentFolderName = 'Album [24-96 FLAC]'
    state.files.apply.files = [{ id: 'track-1', currentPath: '01. Track.flac' }]
    state.metadata.selected = { provider: 'manual' }
    state.tags.proposed = { title: 'Album', artists: [{ name: 'Artist', role: 'main' }] }
    state.transcode = {
      ...completedAlternateFormats(),
      phase: 'ready',
      jobs: []
    }
    state.currentStep = stepIndex('transcode') ?? 4
    runtime.apply(state)

    session.setTranscodeFolderNameOverride('transcode-V0', 'Album [Custom V0]')
    expect(session.getState().transcode.folderNameOverrides).toEqual({
      'transcode-V0': 'Album [Custom V0]'
    })

    // Resetting to default clears the override.
    session.setTranscodeFolderNameOverride('transcode-V0')
    expect(session.getState().transcode.folderNameOverrides).toBeUndefined()

    // Invalid override blocks advancing to Upload.
    session.setTranscodeFolderNameOverride('transcode-V0', 'Album [24-96 FLAC]')
    const blocked = await session.setCurrentStep(stepIndex('upload') ?? 5)
    expect(blocked).toEqual({
      ok: false,
      error: 'Folder name matches the source release folder.'
    })
  })

  it('flags mismatched transcode job outputPath in validatePreparedUploadFormats', () => {
    const state = integrityReadyState()
    state.transcode = {
      ...completedAlternateFormats(),
      folderNameOverrides: { 'transcode-V0': 'Album [Custom V0]' }
    }
    state.upload.formats = [
      {
        id: 'source',
        label: 'FLAC 24bit Lossless',
        folderPath: '/workspace/Album',
        format: 'FLAC',
        bitrate: '24bit Lossless',
        otherBitrate: '',
        vbr: false,
        releaseDesc: '',
        logfileNames: []
      },
      {
        id: 'downconvert-16-48000',
        label: '16bit 48.0 kHz',
        folderPath: '/workspace/Album [FLAC]',
        format: 'FLAC',
        bitrate: 'Lossless',
        otherBitrate: '',
        vbr: false,
        releaseDesc: '',
        logfileNames: []
      },
      {
        id: 'transcode-V0',
        label: 'MP3 V0',
        folderPath: '/workspace/Album [MP3 V0]',
        format: 'MP3',
        bitrate: 'V0 (VBR)',
        otherBitrate: '',
        vbr: true,
        releaseDesc: '',
        logfileNames: []
      }
    ]
    expect(validatePreparedUploadFormats(state)).toBe(
      'Prepare every selected format before uploading: MP3 V0.'
    )
  })

  it('renames already-prepared transcode folders in place when edited', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gravlax-transcode-rename-'))
    try {
      const workspacePath = join(root, 'Album [24-96 FLAC]')
      const flacOut = join(root, 'Album [FLAC]')
      const v0Out = join(root, 'Album [MP3 V0]')
      await mkdir(workspacePath, { recursive: true })
      await mkdir(flacOut, { recursive: true })
      await mkdir(v0Out, { recursive: true })
      await writeFile(join(flacOut, '01.flac'), 'flac-data')
      await writeFile(join(v0Out, '01.mp3'), 'mp3-data')

      const session = newSession()
      const runtime = runtimeOf(session)
      const state = setSourceMedia(selectSourcePath(newState(), '/source'), 'WEB')
      state.fileChecks.integrity = {
        status: 'passed',
        checkedCount: 1,
        failures: [],
        repairedPaths: [],
        repairErrors: []
      }
      state.draft.workspacePath = workspacePath
      state.files.apply.currentFolderName = 'Album [24-96 FLAC]'
      state.files.apply.files = [{ id: 'track-1', currentPath: '01.flac' }]
      state.transcode = {
        ...completedAlternateFormats(),
        jobs: [
          { optionId: 'downconvert-16-48000', status: 'succeeded', outputPath: flacOut },
          { optionId: 'transcode-V0', status: 'succeeded', outputPath: v0Out }
        ]
      }
      state.currentStep = stepIndex('transcode') ?? 4
      runtime.apply(state)

      // Swap the two prepared folder names to verify two-phase staging avoids collisions.
      session.setTranscodeFolderNameOverride('downconvert-16-48000', 'Album [MP3 V0]')
      session.setTranscodeFolderNameOverride('transcode-V0', 'Album [FLAC]')

      await session.runTranscode({ quiet: true })

      expect(session.getState().transcode.phase).toBe('done')
      expect(session.getState().transcode.jobs).toEqual([
        { optionId: 'downconvert-16-48000', status: 'succeeded', outputPath: v0Out },
        { optionId: 'transcode-V0', status: 'succeeded', outputPath: flacOut }
      ])
      expect(await readdir(v0Out)).toEqual(['01.flac'])
      expect(await readdir(flacOut)).toEqual(['01.mp3'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
