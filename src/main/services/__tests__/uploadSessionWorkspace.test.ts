import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '@shared/types/config'
import { defaultConfig } from '@main/core/config/defaults'
import { newState, type State } from '@main/core/uploadflow'
import {
  copyFolderToUploadWorkspace,
  prepareWorkspaceRoot,
  uploadWorkspaceRootForPath,
  workspaceRoot
} from '@main/core/appdata/workspace'
import { UploadSession } from '@main/services/uploadSession'
import { automaticToolResolver } from '@main/core/tools/binaries'

vi.mock('@main/services/healthcheck', () => ({
  assertToolHealth: vi.fn(async () => undefined)
}))

let userDataPath = ''
let sourceRoot = ''
const sessions: UploadSession[] = []
const trashItem = vi.fn(async (_path: string): Promise<void> => undefined)

function newSession(config = defaultConfig()): UploadSession {
  const session = new UploadSession({
    appVersion: 'test',
    userDataPath,
    getConfig: () => config,
    trashItem,
    tools: automaticToolResolver,
    send: () => {}
  })
  sessions.push(session)
  return session
}

function setState(session: UploadSession, state: State): void {
  const runtime = (session as unknown as { runtime: { apply: (next: State) => void } }).runtime
  runtime.apply(state)
}

async function makeSource(name: string): Promise<string> {
  const path = join(sourceRoot, name)
  await mkdir(path, { recursive: true })
  await writeFile(join(path, '01.flac'), 'not really a flac')
  return path
}

async function workspaceDirs(): Promise<string[]> {
  const entries = await readdir(workspaceRoot(userDataPath), { withFileTypes: true })
  return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()
}

beforeEach(async () => {
  trashItem.mockReset()
  trashItem.mockResolvedValue(undefined)
  userDataPath = await mkdtemp(join(tmpdir(), 'gravlax-userdata-'))
  sourceRoot = await mkdtemp(join(tmpdir(), 'gravlax-source-'))
})

afterEach(async () => {
  // Background tasks keep writing into the workspace after a test ends.
  await Promise.all(sessions.splice(0).map((session) => session.stop()))
  await rm(userDataPath, { recursive: true, force: true })
  await rm(sourceRoot, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('source selection', () => {
  it('moves to file checks and reads the media off the folder', async () => {
    const session = newSession()
    await session.startNew(await makeSource('album'))

    const state = session.getState()
    expect(state.currentStep).toBe(0)
    expect(state.draft.sourceMedia).toBe('WEB')
    expect(state.background.tasks.map((t) => t.id).sort()).toEqual([
      'file-checks',
      'metadata',
      'spectrals',
      'transcode'
    ])
  })

  it('reads a folder carrying a rip log as CD', async () => {
    const album = await makeSource('cd-album')
    await writeFile(join(album, 'rip.log'), 'Exact Audio Copy')

    const session = newSession()
    await session.startNew(album)

    expect(session.getState().draft.sourceMedia).toBe('CD')
  })
})

describe('workspace lifecycle', () => {
  it('creates, lists, and clears uploads in the configured workspace', async () => {
    const custom = join(userDataPath, 'custom-workspace')
    await mkdir(custom)
    await prepareWorkspaceRoot(userDataPath, custom)
    const config = defaultConfig()
    config.directories.workspace = custom
    const session = newSession(config)

    await session.startNew(await makeSource('custom-album'))

    expect(session.getState().draft.workspacePath.startsWith(custom)).toBe(true)
    expect((await session.listStartEntries()).resumeEntries).toHaveLength(1)
    await session.clearCache()
    expect(await readdir(custom)).toEqual(['.gravlax-workspace'])
  })

  it('keeps each workspace when switching uploads and resumes the selected one', async () => {
    const album = await makeSource('album')
    const other = await makeSource('other')

    // Session A stages `album` and leaves a resumable workspace behind.
    const firstSession = newSession()
    await firstSession.startNew(album)
    await firstSession.flushPersist()
    const firstEntries = await firstSession.listStartEntries()
    const albumEntry = firstEntries.resumeEntries.find((entry) => entry.sourcePath === album)!
    const albumWorkspaces = await workspaceDirs()
    expect(albumWorkspaces).toHaveLength(1)

    const session = newSession()
    await session.startNew(other)
    expect(await workspaceDirs()).toHaveLength(2)

    await session.resume(albumEntry.workspacePath)
    expect(session.getState().draft.sourcePath).toBe(album)
    expect(await workspaceDirs()).toHaveLength(2)
    expect(await workspaceDirs()).toEqual(expect.arrayContaining(albumWorkspaces))
  })

  it('starting again replaces the previous workspace for that source', async () => {
    const album = await makeSource('album')
    const other = await makeSource('other')

    await newSession().startNew(album)
    const albumWorkspaces = await workspaceDirs()

    const session = newSession()
    await session.startNew(other)
    expect(await workspaceDirs()).toHaveLength(2)

    await session.startNew(album)

    const after = await workspaceDirs()
    expect(after).toHaveLength(2)
    expect(after).not.toEqual(expect.arrayContaining(albumWorkspaces))
    const entries = await session.listStartEntries()
    expect(entries.resumeEntries.some((entry) => entry.sourcePath === album)).toBe(true)
    expect(entries.resumeEntries.some((entry) => entry.sourcePath === other)).toBe(true)
  })

  it('starting the same source again removes the previous working copy', async () => {
    const album = await makeSource('album')
    const session = newSession()
    await session.startNew(album)
    const first = await workspaceDirs()
    expect(first).toHaveLength(1)

    await session.startNew(album)
    const after = await workspaceDirs()
    expect(after).toHaveLength(1)
    expect(after).not.toEqual(first)
  })

  it('clears leftover workspaces for the same source on a fresh start', async () => {
    const album = await makeSource('album')
    await copyFolderToUploadWorkspace(userDataPath, album)
    await copyFolderToUploadWorkspace(userDataPath, album)
    expect(await workspaceDirs()).toHaveLength(2)

    await newSession().startNew(album)
    expect(await workspaceDirs()).toHaveLength(1)
  })

  it('keeps the current workspace when copying a new source fails', async () => {
    const album = await makeSource('album')
    const session = newSession()

    await session.startNew(album)
    const before = await workspaceDirs()
    expect(before).toHaveLength(1)

    await session.startNew(join(sourceRoot, 'does-not-exist'))

    // The copy failed, so the staged copy the user already had is still here.
    expect(await workspaceDirs()).toEqual(before)
    const entries = await session.listStartEntries()
    expect(entries.resumeEntries.some((entry) => entry.sourcePath === album)).toBe(true)
  })
})

describe('finishing an upload', () => {
  async function settledSession(config: Config, phase: 'done' | 'failed'): Promise<{
    session: UploadSession
    workspacePath: string
  }> {
    const session = newSession(config)
    await session.startNew(await makeSource('finished-album'))
    const state = session.getState() as State
    state.currentStep = 6
    state.upload = {
      phase: 'done',
      artists: [
        { name: 'Main Artist', importance: 1 },
        { name: 'Guest Artist', importance: 2 }
      ]
    }
    state.seed = {
      phase,
      tasks: [
        {
          id: 'copy:flac',
          kind: 'copy',
          label: 'FLAC',
          status: phase === 'done' ? 'done' : 'failed'
        }
      ]
    }
    setState(session, state)
    await session.flushPersist()
    return { session, workspacePath: state.draft.workspacePath }
  }

  it('records the upload, removes an eligible workspace, and resets', async () => {
    const config = defaultConfig()
    config.cleanup.deleteTemporaryFiles = true
    const { session, workspacePath } = await settledSession(config, 'done')

    await expect(session.finish()).resolves.toEqual({ ok: true })

    expect(session.getState()).toEqual(newState())
    await expect(readdir(uploadWorkspaceRootForPath(workspacePath))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    const entries = await session.listStartEntries()
    expect(entries.uploadedEntries).toHaveLength(1)
    expect(entries.uploadedEntries[0]?.artists).toEqual(['Main Artist'])
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('keeps a resumable workspace when cleanup is disabled', async () => {
    const config = defaultConfig()
    config.cleanup.deleteTemporaryFiles = false
    const { session, workspacePath } = await settledSession(config, 'done')

    await expect(session.finish()).resolves.toEqual({ ok: true })

    expect(session.getState()).toEqual(newState())
    const saved = JSON.parse(
      await readFile(join(uploadWorkspaceRootForPath(workspacePath), 'upload-flow.json'), 'utf8')
    )
    expect(saved.currentStepID).toBe('seed')
    const entries = await session.listStartEntries()
    expect(entries.resumeEntries).toHaveLength(0)
    expect(entries.uploadedEntries).toHaveLength(1)
  })

  it('moves the original source folder to Trash when enabled', async () => {
    const config = defaultConfig()
    config.cleanup.deleteOriginalFolder = true
    const { session } = await settledSession(config, 'done')
    const sourcePath = session.getState().draft.sourcePath

    await expect(session.finish()).resolves.toEqual({ ok: true })

    expect(trashItem).toHaveBeenCalledOnce()
    expect(trashItem).toHaveBeenCalledWith(sourcePath)
  })

  it('still finishes when the original folder cannot be moved to Trash', async () => {
    const config = defaultConfig()
    config.cleanup.deleteOriginalFolder = true
    trashItem.mockRejectedValueOnce(new Error('Trash is unavailable'))
    const { session } = await settledSession(config, 'done')

    await expect(session.finish()).resolves.toEqual({ ok: true })

    expect(session.getState()).toEqual(newState())
    expect(trashItem).toHaveBeenCalledOnce()
  })

  it('archives the FLAC folder and transcodes but leaves spectrals in the workspace', async () => {
    const config = defaultConfig()
    const archiveRoot = join(sourceRoot, 'archive')
    config.cleanup.archiveDirectory = archiveRoot
    const { session, workspacePath } = await settledSession(config, 'done')
    const workspaceRootPath = uploadWorkspaceRootForPath(workspacePath)
    const transcodePath = join(workspaceRootPath, 'Finished Album [MP3 V0]')
    const spectralsPath = join(workspaceRootPath, 'Spectrals')
    await mkdir(transcodePath)
    await writeFile(join(transcodePath, '01.mp3'), 'not really an mp3')
    await mkdir(spectralsPath, { recursive: true })
    await writeFile(join(spectralsPath, '01.png'), 'spectral image')

    const state = session.getState() as State
    state.transcode.jobs = [
      { optionId: 'transcode-V0', status: 'succeeded', outputPath: transcodePath },
      {
        optionId: 'transcode-320',
        status: 'succeeded',
        outputPath: join(workspaceRootPath, 'Missing MP3 320')
      }
    ]
    setState(session, state)

    await expect(session.finish()).resolves.toEqual({ ok: true })

    await expect(readFile(join(archiveRoot, 'finished-album', '01.flac'), 'utf8')).resolves.toBe(
      'not really a flac'
    )
    await expect(
      readFile(join(archiveRoot, 'Finished Album [MP3 V0]', '01.mp3'), 'utf8')
    ).resolves.toBe('not really an mp3')
    await expect(readFile(join(spectralsPath, '01.png'), 'utf8')).resolves.toBe('spectral image')
    expect((await readdir(archiveRoot)).sort()).toEqual([
      'Finished Album [MP3 V0]',
      'finished-album'
    ])
    await expect(readdir(workspacePath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps the upload open when an archive folder name already exists', async () => {
    const config = defaultConfig()
    const archiveRoot = join(sourceRoot, 'archive')
    config.cleanup.archiveDirectory = archiveRoot
    await mkdir(join(archiveRoot, 'finished-album'), { recursive: true })
    await writeFile(join(archiveRoot, 'finished-album', 'keep.txt'), 'existing archive')
    const { session, workspacePath } = await settledSession(config, 'done')

    const result = await session.finish()

    expect(result).toEqual({
      ok: false,
      error:
        'Could not archive music folders: A folder named "finished-album" already exists in the archive.'
    })
    expect(session.getState().draft.workspacePath).toBe(workspacePath)
    await expect(readFile(join(workspacePath, '01.flac'), 'utf8')).resolves.toBe(
      'not really a flac'
    )
    await expect(
      readFile(join(archiveRoot, 'finished-album', 'keep.txt'), 'utf8')
    ).resolves.toBe('existing archive')
  })

  it('keeps manual torrent files that exist only in the workspace', async () => {
    const config = defaultConfig()
    config.cleanup.deleteTemporaryFiles = true
    config.torrentClient.enabled = false
    const { session, workspacePath } = await settledSession(config, 'done')
    const torrentPath = join(uploadWorkspaceRootForPath(workspacePath), 'manual.torrent')
    await writeFile(torrentPath, 'torrent data')
    const state = session.getState() as State
    state.upload.submissions = [
      {
        id: 'redacted:flac',
        trackerId: 'redacted',
        formatId: 'flac',
        label: 'Redacted · FLAC',
        status: 'done',
        torrentPath
      }
    ]
    setState(session, state)

    await expect(session.finish()).resolves.toEqual({ ok: true })

    await expect(readFile(torrentPath, 'utf8')).resolves.toBe('torrent data')
  })

  it('cleans the workspace when manual torrent files use the configured folder', async () => {
    const config = defaultConfig()
    config.cleanup.deleteTemporaryFiles = true
    config.torrentClient.enabled = false
    config.directories.torrents = sourceRoot
    const { session, workspacePath } = await settledSession(config, 'done')
    const torrentPath = join(sourceRoot, 'manual.torrent')
    await writeFile(torrentPath, 'torrent data')
    const state = session.getState() as State
    state.upload.submissions = [
      {
        id: 'redacted:flac',
        trackerId: 'redacted',
        formatId: 'flac',
        label: 'Redacted · FLAC',
        status: 'done',
        torrentPath
      }
    ]
    setState(session, state)

    await expect(session.finish()).resolves.toEqual({ ok: true })

    await expect(readdir(uploadWorkspaceRootForPath(workspacePath))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await expect(readFile(torrentPath, 'utf8')).resolves.toBe('torrent data')
  })

  it('keeps the workspace after failed seeding', async () => {
    const { session, workspacePath } = await settledSession(defaultConfig(), 'failed')

    await expect(session.finish()).resolves.toEqual({
      ok: false,
      error: 'Finish seeding before completing this upload.'
    })

    expect(session.getState().seed.phase).toBe('failed')
    await expect(readFile(join(uploadWorkspaceRootForPath(workspacePath), 'upload-flow.json'))).resolves.toBeTruthy()
  })

  it('does not finish while seeding is still running', async () => {
    const session = newSession()
    await session.startNew(await makeSource('running-album'))
    const state = session.getState() as State
    state.currentStep = 6
    state.upload = { phase: 'done' }
    state.seed = { phase: 'running', tasks: [] }
    setState(session, state)

    await expect(session.finish()).resolves.toEqual({
      ok: false,
      error: 'Finish seeding before completing this upload.'
    })

    expect(session.getState().currentStep).toBe(6)
    expect(session.getState().seed.phase).toBe('running')
  })

  it('keeps the session open when history cannot be written', async () => {
    const config = defaultConfig()
    config.cleanup.archiveDirectory = join(sourceRoot, 'archive')
    const { session, workspacePath } = await settledSession(config, 'done')
    await mkdir(join(userDataPath, 'upload-history.json'))

    const result = await session.finish()

    expect(result.ok).toBe(false)
    expect(session.getState().draft.workspacePath).toBe(workspacePath)
    await expect(readFile(join(workspacePath, '01.flac'), 'utf8')).resolves.toBe(
      'not really a flac'
    )
    await expect(readFile(join(uploadWorkspaceRootForPath(workspacePath), 'upload-flow.json'))).resolves.toBeTruthy()
  })

  it('keeps Uploaded history when the workspace cache is cleared', async () => {
    const config = defaultConfig()
    config.cleanup.deleteTemporaryFiles = false
    const { session } = await settledSession(config, 'done')
    await session.finish()

    await session.clearCache()

    const entries = await session.listStartEntries()
    expect(entries.resumeEntries).toHaveLength(0)
    expect(entries.uploadedEntries).toHaveLength(1)
  })
})

describe('removing a saved upload', () => {
  it('removes an inactive saved upload, preserves the active session and original folder, and returns a source folder to New', async () => {
    const config = defaultConfig()
    config.directories.source = sourceRoot
    const album = await makeSource('album')
    const other = await makeSource('other')

    const session = newSession(config)
    await session.startNew(album)
    await session.flushPersist()
    const firstEntries = await session.listStartEntries()
    const albumEntry = firstEntries.resumeEntries.find((entry) => entry.sourcePath === album)!

    await session.startNew(other)
    await session.flushPersist()
    const activeWorkspacePath = session.getState().draft.workspacePath

    await session.removeResume(albumEntry.workspacePath)

    expect(session.getState().draft.workspacePath).toBe(activeWorkspacePath)
    expect(session.getState().draft.sourcePath).toBe(other)
    await expect(readdir(uploadWorkspaceRootForPath(albumEntry.workspacePath))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    await expect(readFile(join(album, '01.flac'), 'utf8')).resolves.toBe('not really a flac')

    const entries = await session.listStartEntries()
    expect(entries.resumeEntries.map((entry) => entry.sourcePath)).toEqual([other])
    expect(entries.newEntries.map((entry) => entry.sourcePath)).toEqual([album])
  })

  it('cancels and resets state when removing the active saved upload', async () => {
    const album = await makeSource('active-album')
    const session = newSession()
    await session.startNew(album)
    const workspacePath = session.getState().draft.workspacePath

    await session.removeResume(workspacePath)

    expect(session.getState()).toEqual(newState())
    await expect(readdir(uploadWorkspaceRootForPath(workspacePath))).rejects.toMatchObject({
      code: 'ENOENT'
    })
    expect((await session.listStartEntries()).resumeEntries).toHaveLength(0)
  })

  it('removes duplicate unfinished workspaces for the same source', async () => {
    const album = await makeSource('dup-album')
    const first = await copyFolderToUploadWorkspace(userDataPath, album)
    const second = await copyFolderToUploadWorkspace(userDataPath, album)
    expect(await workspaceDirs()).toHaveLength(2)

    const session = newSession()
    await session.removeResume(second)

    expect(await workspaceDirs()).toHaveLength(0)
    await expect(readdir(uploadWorkspaceRootForPath(first))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await session.listStartEntries()).resumeEntries).toHaveLength(0)
  })

  it('removes a saved upload in a custom workspace and when the original source folder is gone', async () => {
    const custom = join(userDataPath, 'custom-workspace')
    await mkdir(custom)
    await prepareWorkspaceRoot(userDataPath, custom)
    const config = defaultConfig()
    config.directories.workspace = custom

    const album = await makeSource('gone-album')
    const workspacePath = await copyFolderToUploadWorkspace(userDataPath, album, custom)
    await rm(album, { recursive: true, force: true })

    const session = newSession(config)
    await session.removeResume(workspacePath)

    expect(await readdir(custom)).toEqual(['.gravlax-workspace'])
    expect((await session.listStartEntries()).resumeEntries).toHaveLength(0)
  })
})
