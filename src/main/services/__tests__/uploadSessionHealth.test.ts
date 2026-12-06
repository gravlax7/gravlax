import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { newState, stepIndex, type State } from '@main/core/uploadflow'
import { workspaceRoot } from '@main/core/appdata/workspace'
import { UploadSession } from '@main/services/uploadSession'
import { automaticToolResolver, type ToolResolver } from '@main/core/tools/binaries'
import { trackerHealthStore } from '@main/services/trackerHealthStore'

const mocks = vi.hoisted(() => ({ healthcheckTrackers: vi.fn() }))

afterEach(() => {
  trackerHealthStore.reset()
  mocks.healthcheckTrackers.mockReset()
  vi.useRealTimers()
})

vi.mock('@main/core/tools/trackers/health', () => ({
  healthcheckTrackers: mocks.healthcheckTrackers,
  trackerHealthRowsReady: (rows: Array<{ status: string }>) => rows.length > 0 && rows.every((row) => row.status === 'available')
}))

function validState(): State {
  const state = newState()
  state.fileChecks.integrity = {
    status: 'passed',
    checkedCount: 1,
    failures: [],
    repairedPaths: [],
    repairErrors: []
  }
  state.currentStep = stepIndex('upload') ?? 6
  state.draft.workspacePath = '/workspace/Album'
  state.transcode.inspection = {
    encoding: 'Lossless',
    sampleRate: 44100,
    trackCount: 1,
    hybrid: false,
    blockers: [],
    options: []
  }
  state.upload = {
    selectedTrackerIds: ['redacted'],
    title: 'Album',
    artists: [{ name: 'Artist', importance: 1 }],
    year: 2020,
    media: 'WEB',
    tags: 'electronic',
    releaseType: 'Album',
    formats: [
      {
        id: 'source',
        label: 'FLAC',
        folderPath: '/workspace/Album',
        format: 'FLAC',
        bitrate: 'Lossless',
        otherBitrate: '',
        vbr: false,
        releaseDesc: '',
        logfileNames: []
      }
    ]
  }
  return state
}

describe('UploadSession tracker health gate', () => {
  it('stops before image hosting when a destination auth path is not ready', async () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'api-key',
      sessionCookie: 'session-cookie',
      coverImageHost: 'catbox'
    }
    mocks.healthcheckTrackers.mockResolvedValue([
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
      {
        id: 'trackers:redacted:session',
        name: 'Redacted Session',
        status: 'failing',
        detail: 'expired session'
      }
    ])

    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: () => cfg,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    vi.spyOn(session, 'ensureUploadReport').mockResolvedValue()
    const hostImages = vi.fn()
    ;(session as unknown as { submitService: { hostImagesForSubmit: typeof hostImages } }).submitService.hostImagesForSubmit = hostImages

    await expect(session.submitUpload()).resolves.toEqual({
      ok: false,
      error: 'Tracker health checks must pass before uploading: Redacted Session: expired session.'
    })
    expect(mocks.healthcheckTrackers).toHaveBeenCalledWith(cfg, ['redacted'], 'upload', expect.any(Function))
    expect(hostImages).not.toHaveBeenCalled()
    expect(session.getState().upload.phase).toBe('failed')
    expect(session.getState().upload.selectedTrackerIds).toEqual([])
    expect(session.getState().upload.healthDeselectedTrackerIds).toEqual(['redacted'])
  })

  it('blocks requests until selected tracker credentials pass the current checks', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted.enabled = true
    const session = new UploadSession({
      appVersion: 'test', userDataPath: '', getConfig: () => cfg,
      trashItem: async () => undefined, tools: automaticToolResolver, send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    expect(() => session.assertTrackerRequest('redacted')).toThrow()
    trackerHealthStore.recordResult(cfg, 'redacted', [
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
      { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available' }
    ])
    expect(() => session.assertTrackerRequest('redacted')).not.toThrow()
    session.updateUploadReport({ selectedTrackerIds: [] })
    expect(() => session.assertTrackerRequest('redacted')).toThrow('not selected')
    session.updateUploadReport({ selectedTrackerIds: ['redacted'] })
    const oldCfg = structuredClone(cfg)
    cfg.trackers.redacted.apiKey = 'new key'
    expect(() => session.assertTrackerRequest('redacted', oldCfg)).toThrow('settings changed')
    trackerHealthStore.reset()
  })

  it('stops before tracker submission when cover hosting fails', async () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'api-key',
      sessionCookie: 'session-cookie',
      coverImageHost: 'imgbb'
    }
    cfg.imageHosts.imgbb = { enabled: true, apiKey: 'image-key' }
    mocks.healthcheckTrackers.mockResolvedValue([
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
      { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available' }
    ])

    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: () => cfg,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    vi.spyOn(session, 'ensureUploadReport').mockResolvedValue()
    const hostImages = vi
      .fn()
      .mockResolvedValue('Failed to upload Redacted cover to imgbb.')
    ;(session as unknown as { submitService: { hostImagesForSubmit: typeof hostImages } }).submitService.hostImagesForSubmit = hostImages

    await expect(session.submitUpload()).resolves.toEqual({
      ok: false,
      error: 'Failed to upload Redacted cover to imgbb.'
    })
    expect(hostImages).toHaveBeenCalledWith(cfg, ['redacted'], expect.any(Object))
    expect(session.getState().upload.phase).toBe('failed')
    expect(session.getState().upload.submissions).toBeUndefined()
  })

  it('skips pre-submit healthcheck when credentials passed within 5 minutes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'))
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'api-key',
      sessionCookie: 'session-cookie',
      coverImageHost: 'imgbb'
    }
    cfg.imageHosts.imgbb = { enabled: true, apiKey: 'image-key' }
    trackerHealthStore.recordResult(cfg, 'redacted', [
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available', detail: 'Available' },
      { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available', detail: 'Available' }
    ])

    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: () => cfg,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    vi.spyOn(session, 'ensureUploadReport').mockResolvedValue()
    const hostImages = vi.fn().mockResolvedValue('Stopped after image host')
    ;(session as unknown as { submitService: { hostImagesForSubmit: typeof hostImages } }).submitService.hostImagesForSubmit = hostImages

    await vi.advanceTimersByTimeAsync(4 * 60 * 1000)
    await expect(session.submitUpload()).resolves.toEqual({
      ok: false,
      error: 'Stopped after image host'
    })
    expect(mocks.healthcheckTrackers).not.toHaveBeenCalled()
    expect(hostImages).toHaveBeenCalledTimes(1)
  })

  it('re-runs pre-submit healthcheck after 5 minutes or credential change', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'))
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'api-key',
      sessionCookie: 'session-cookie',
      coverImageHost: 'imgbb'
    }
    cfg.imageHosts.imgbb = { enabled: true, apiKey: 'image-key' }
    trackerHealthStore.recordResult(cfg, 'redacted', [
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available', detail: 'Available' },
      { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available', detail: 'Available' }
    ])
    mocks.healthcheckTrackers.mockResolvedValue([
      { id: 'trackers:redacted:api', name: 'Redacted API', status: 'available' },
      { id: 'trackers:redacted:session', name: 'Redacted Session', status: 'available' }
    ])

    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: () => cfg,
      trashItem: async () => undefined,
      tools: automaticToolResolver,
      send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    vi.spyOn(session, 'ensureUploadReport').mockResolvedValue()
    const hostImages = vi.fn().mockResolvedValue('Stopped after image host')
    ;(session as unknown as { submitService: { hostImagesForSubmit: typeof hostImages } }).submitService.hostImagesForSubmit = hostImages

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 1)
    await session.submitUpload()
    expect(mocks.healthcheckTrackers).toHaveBeenCalledTimes(1)

    // Subsequent submit within 5 min skips again until credential changes.
    await session.submitUpload()
    expect(mocks.healthcheckTrackers).toHaveBeenCalledTimes(1)

    cfg.trackers.redacted.apiKey = 'new-key'
    await session.submitUpload()
    expect(mocks.healthcheckTrackers).toHaveBeenCalledTimes(2)
  })
})

function missingTools(): ToolResolver {
  return {
    resolve: async () => ({ status: 'missing', reason: 'Missing' }),
    require: async () => {
      throw new Error('Missing')
    }
  }
}

describe('UploadSession tool health gate', () => {
  it('does not start a new upload when a required binary is missing', async () => {
    const session = new UploadSession({
      appVersion: 'test',
      userDataPath: '',
      getConfig: () => defaultConfig(),
      trashItem: async () => undefined,
      tools: missingTools(),
      send: () => undefined
    })
    const before = session.getState()

    await expect(session.startNew('/tmp/album')).rejects.toThrow(
      'Tool health checks must pass before uploading: SoX: Missing; FLAC: Missing; metaflac: Missing; LAME: Missing.'
    )
    expect(session.getState()).toEqual(before)
  })

  it('does not resume an upload when a required binary is missing', async () => {
    const userDataPath = '/tmp/gravlax-user'
    const workspacePath = join(workspaceRoot(userDataPath), 'ws', 'Album')
    const session = new UploadSession({
      appVersion: 'test',
      userDataPath,
      getConfig: () => defaultConfig(),
      trashItem: async () => undefined,
      tools: missingTools(),
      send: () => undefined
    })
    const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
    runtime.apply(validState())
    const before = session.getState()

    await expect(session.resume(workspacePath)).rejects.toThrow(
      'Tool health checks must pass before uploading: SoX: Missing; FLAC: Missing; metaflac: Missing; LAME: Missing.'
    )
    expect(session.getState()).toEqual(before)
  })
})
