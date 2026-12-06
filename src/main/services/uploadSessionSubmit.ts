import { access, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { validateLossyMasterReport } from '@shared/upload/lossyReport'
import type { Config } from '@shared/types/config'
import type { NotifyPayload, SeedSnapshot, UploadSubmission, UploadTrackerId } from '@shared/types'
import {
  beginSubmit,
  failUploadReport,
  finishSubmit,
  hostCoverImagesForSubmit,
  newState,
  patchSubmission,
  setCurrentStep,
  setSeed,
  setSpectralBbcode,
  stepIndex,
  updateUploadReport,
  type State
} from '@main/core/uploadflow'
import { runSeed, seedFormatsFromUpload } from '@main/services/seedService'
import { planSubmissions, runSubmissions } from '@main/services/uploadSubmit'
import { hostSpectralsForUpload } from '@main/core/tools/upload/spectralHosting'
import {
  pendingUploadTrackerIds,
  validateTrackerHealth,
  validatePreparedUploadFormats,
  validateSelectedTranscodes,
  validateUploadReport,
  validateUploadTargets
} from '@shared/upload/validation'
import { healthcheckTrackers } from '@main/core/tools/trackers/health'
import { trackerHealthStore } from '@main/services/trackerHealthStore'
import { trackerName } from '@shared/trackers'
import { publishPreSubmitTrackerHealth } from '@main/services/healthcheck'
import {
  archiveMusicFolders,
  removeUploadWorkspace,
  uploadWorkspaceRootForPath
} from '@main/core/appdata/workspace'
import { expandPath } from '@main/core/config/paths'
import { saveUploadedRelease } from '@main/core/appdata/uploadHistory'
import { assertUploadFormatsReady } from '@main/core/fileChecks'
import { isNamedMainArtist } from '@shared/upload/artists'
import { fileChecksBlocker, validateMqaEditionTitle } from '@shared/upload/fileChecks'
import type { TaskHandle, TaskSlot } from '@main/services/taskSlot'
import type { UploadSessionDeps } from '@main/services/uploadSession'

const PRE_SUBMIT_HEALTH_FRESH_MS = 5 * 60 * 1000

export function sameTrackerAuthSettings(a: Config, b: Config, id: UploadTrackerId): boolean {
  const left = a.trackers[id]
  const right = b.trackers[id]
  return left.enabled === right.enabled && left.siteUrl === right.siteUrl &&
    left.apiKey === right.apiKey && left.sessionCookie === right.sessionCookie
}

function pathIsInside(parent: string, candidate: string): boolean {
  const pathFromParent = relative(parent, candidate)
  return (
    pathFromParent === '' ||
    (!isAbsolute(pathFromParent) &&
      pathFromParent !== '..' &&
      !pathFromParent.startsWith(`..${sep}`))
  )
}

export interface UploadSessionSubmitContext extends Pick<
  UploadSessionDeps,
  'userDataPath' | 'getConfig' | 'send' | 'recordUploadStatistic' | 'trashItem' | 'openExternal'
> {
  getState: () => State
  apply: (next: State, options?: { persist?: boolean }) => void
  persistNow: () => Promise<void>
  notify: (level: NotifyPayload['level'], message: string) => void
  ensureUploadReport: () => Promise<void>
  assertTrackerRequest: (id: UploadTrackerId, expectedConfig?: Config) => void
  cancelAll: () => void
}

/** The last three steps: send to trackers, seed, then archive and clean up. */
export class UploadSessionSubmit {
  constructor(
    private readonly context: UploadSessionSubmitContext,
    private readonly submitTask: TaskSlot,
    private readonly seedTask: TaskSlot
  ) {}

  private get state(): State {
    return this.context.getState()
  }

  async submitUpload(): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.state.fileChecks.integrity.status !== 'passed') {
      const error = 'Repair failed FLAC integrity checks before uploading.'
      this.context.apply(failUploadReport(this.state, error))
      this.context.notify('error', error)
      return { ok: false, error }
    }
    const blocker = fileChecksBlocker(this.state.fileChecks)
    if (blocker) {
      this.context.apply(failUploadReport(this.state, blocker))
      this.context.notify('error', blocker)
      return { ok: false, error: blocker }
    }
    let cfg = this.context.getConfig()
    const transcodeError = validateSelectedTranscodes(this.state.transcode)
    if (transcodeError) {
      this.context.apply(failUploadReport(this.state, transcodeError))
      this.context.notify('error', transcodeError)
      return { ok: false, error: transcodeError }
    }

    // Rebuild from the finished jobs at the last safe moment. This closes the
    // gap where the Upload screen opened before its background transcodes did.
    await this.context.ensureUploadReport()
    cfg = this.context.getConfig()

    const pendingTrackerIds = pendingUploadTrackerIds(this.state.upload)

    const error =
      validatePreparedUploadFormats(this.state) ??
      validateUploadReport(this.state.upload) ??
      validateLossyMasterReport(this.state.draft) ??
      validateMqaEditionTitle(this.state.fileChecks, this.state.upload) ??
      validateUploadTargets(this.state.upload, cfg, pendingTrackerIds)
    if (error) {
      this.context.apply(failUploadReport(this.state, error))
      this.context.notify('error', error)
      return { ok: false, error }
    }

    let outcome: { ok: true } | { ok: false; error: string } = {
      ok: false,
      error: 'Upload was cancelled.'
    }

    await this.submitTask.run(
      async (task) => {
        const freshTrackerIds = pendingTrackerIds.filter((id) =>
          trackerHealthStore.freshReady(cfg, id, PRE_SUBMIT_HEALTH_FRESH_MS)
        )
        const staleTrackerIds = pendingTrackerIds.filter((id) => !freshTrackerIds.includes(id))
        const freshRows = freshTrackerIds.flatMap((id) => trackerHealthStore.rows(cfg, id))
        const checkedRows =
          staleTrackerIds.length > 0
            ? await healthcheckTrackers(cfg, staleTrackerIds, 'upload', (row) => {
                const id = staleTrackerIds.find((candidate) =>
                  row.id.startsWith(`trackers:${candidate}:`)
                )
                if (!id || !sameTrackerAuthSettings(cfg, this.context.getConfig(), id)) return
                this.context.send('health:updated', publishPreSubmitTrackerHealth(cfg, [row]))
              })
            : []
        if (!task.fresh()) return
        const latestCfg = this.context.getConfig()
        const changedTracker = pendingTrackerIds.find((id) => !sameTrackerAuthSettings(cfg, latestCfg, id))
        if (changedTracker) {
          const error = `${trackerName(changedTracker)} settings changed. Wait for its health checks to finish.`
          this.context.apply(failUploadReport(this.state, error))
          outcome = { ok: false, error }
          return
        }
        if (checkedRows.length > 0) {
          for (const id of staleTrackerIds) {
            trackerHealthStore.recordResult(
              cfg,
              id,
              checkedRows.filter((row) => row.id.startsWith(`trackers:${id}:`))
            )
          }
          this.context.send('health:updated', publishPreSubmitTrackerHealth(cfg, checkedRows))
        }
        const trackerRows = [...freshRows, ...checkedRows]
        const trackerHealthError = validateTrackerHealth(trackerRows, pendingTrackerIds)
        if (trackerHealthError) {
          this.context.apply(failUploadReport(this.state, trackerHealthError))
          this.context.notify('error', trackerHealthError)
          outcome = { ok: false, error: trackerHealthError }
          return
        }

        const workspacePath = this.state.draft.workspacePath

        const hostingError = await this.hostImagesForSubmit(cfg, pendingTrackerIds, task)
        if (!task.fresh()) return
        if (hostingError) {
          this.context.apply(failUploadReport(this.state, hostingError))
          this.context.notify('error', hostingError)
          outcome = { ok: false, error: hostingError }
          return
        }

        await assertUploadFormatsReady(
          this.state.upload.formats ?? [],
          this.state.fileChecks.structure.approvedPaths
        )
        if (!task.fresh()) return

        const alreadyDone = new Set(
          (this.state.upload.submissions ?? [])
            .filter((sub) => sub.status === 'done')
            .map((sub) => sub.id)
        )
        this.context.apply(beginSubmit(this.state, planSubmissions(this.state.upload)))
        await this.context.persistNow()

        await runSubmissions({
          cfg,
          upload: this.state.upload,
          submissions: this.state.upload.submissions ?? [],
          workspacePath,
          lossyMaster: this.state.draft.lossyMaster,
          lossyComment: this.state.draft.lossyComment,
          sourceUrl: this.state.metadata.selected?.url?.trim() ?? '',
          spectralBbcode: this.state.upload.spectralBbcode ?? '',
          approvedStructurePaths: this.state.fileChecks.structure.approvedPaths,
          signal: task.signal,
          fresh: () => task.fresh(),
          onPatch: (id, patch) => {
            if (!task.fresh()) return
            this.context.apply(patchSubmission(this.state, id, patch), { persist: false })
          },
          // A torrent that exists on the tracker must survive a crash on the
          // next format, or the retry would upload it a second time.
          onCommit: () => this.context.persistNow(),
          onSuccess: async (submission) => {
            if (!this.context.recordUploadStatistic) return
            try {
              await this.context.recordUploadStatistic({
                workspacePath,
                formatId: submission.formatId,
                trackerId: submission.trackerId
              })
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err)
              this.context.notify('warning', `Could not update upload statistics: ${message}`)
            }
          },
          onGroupId: (trackerId, groupId) => {
            if (!task.fresh()) return
            this.context.apply(
              updateUploadReport(this.state, {
                groupIds: { ...(this.state.upload.groupIds ?? {}), [trackerId]: groupId }
              }),
              { persist: false }
            )
          },
          beforeTrackerRequest: (id) => this.context.assertTrackerRequest(id, cfg)
        })
        if (!task.fresh()) return

        this.context.apply(finishSubmit(this.state))
        await this.context.persistNow()

        const succeeded = (this.state.upload.submissions ?? []).filter(
          (sub) => sub.status === 'done'
        )
        this.reportSubmitOutcome(succeeded.length)
        await this.cleanupAfterSubmit(cfg)

        if (succeeded.length === 0) {
          outcome = { ok: false, error: this.state.upload.error ?? 'No uploads succeeded.' }
          return
        }

        outcome = { ok: true }
        const seedIdx = stepIndex('seed')
        if (seedIdx !== null) this.context.apply(setCurrentStep(this.state, seedIdx))
        void this.startSeed()
        if (cfg.workflow.openGroupsAfterUpload) {
          void this.openGroupPages(succeeded.filter((sub) => !alreadyDone.has(sub.id)))
        }
      },
      {
        onError: (err) => {
          const message = err instanceof Error ? err.message : String(err)
          this.context.apply(failUploadReport(this.state, message))
          this.context.notify('error', `Upload failed: ${message}`)
          outcome = { ok: false, error: message }
        }
      }
    )

    return outcome
  }

  /** Opens each new group page once; a failed open never fails the upload. */
  private async openGroupPages(submissions: readonly UploadSubmission[]): Promise<void> {
    const urls = new Set(submissions.flatMap((sub) => (sub.groupUrl ? [sub.groupUrl] : [])))
    for (const url of urls) {
      try {
        await this.context.openExternal?.(url)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.context.notify('warning', `Could not open ${url}: ${message}`)
      }
    }
  }

  /** Cover and spectrals, hosted before the first tracker call. */
  private async hostImagesForSubmit(
    cfg: Config,
    trackerIds: readonly UploadTrackerId[],
    task: TaskHandle
  ): Promise<string | null> {
    const hosted = await hostCoverImagesForSubmit(this.state, cfg, trackerIds,
      (id) => this.context.assertTrackerRequest(id, cfg))
    if (!task.fresh()) return null
    if (!isDeepStrictEqual(hosted.hostedCoverImages, this.state.upload.hostedCoverImages ?? {})) {
      this.context.apply(
        updateUploadReport(this.state, { hostedCoverImages: hosted.hostedCoverImages }),
        { persist: false }
      )
      await this.context.persistNow()
    }
    if (hosted.error) return hosted.error

    if ((this.state.upload.spectralBbcode ?? '') !== '') return null

    const spectrals = await hostSpectralsForUpload(
      cfg,
      this.state.draft.workspacePath,
      this.state.draft.spectralIds,
      task.signal
    )
    if (!task.fresh()) return null
    if (spectrals.error) return spectrals.error

    this.context.apply(setSpectralBbcode(this.state, spectrals.bbcode))
    return null
  }

  private reportSubmitOutcome(succeeded: number): void {
    const submissions = this.state.upload.submissions ?? []
    if (succeeded === submissions.length && succeeded > 0) {
      this.context.notify('success', `Uploaded ${succeeded} torrent${succeeded === 1 ? '' : 's'}.`)
      return
    }
    if (succeeded > 0) {
      this.context.notify('warning', `${succeeded} of ${submissions.length} uploads succeeded.`)
      return
    }
    this.context.notify('error', this.state.upload.error ?? 'No uploads succeeded.')
  }

  private async cleanupAfterSubmit(cfg: Config): Promise<void> {
    if (!cfg.cleanup.deleteSpectralsAfterUpload) return
    // A retry needs the spectrals if hosting has to be redone, so only clear
    // them once nothing is left to send.
    if (this.state.upload.phase !== 'done') return
    try {
      await rm(join(uploadWorkspaceRootForPath(this.state.draft.workspacePath), 'Spectrals'), {
        recursive: true,
        force: true
      })
    } catch {
      // Disk hygiene; not worth failing a completed upload over.
    }
  }

  async startSeed(): Promise<void> {
    const cfg = this.context.getConfig()
    const formats = seedFormatsFromUpload(this.state.upload)
    const seedingEnabled =
      cfg.transfer.enabled || cfg.directories.seeding.trim() !== '' || cfg.torrentClient.enabled
    if (!seedingEnabled) {
      this.context.apply(setSeed(this.state, { phase: 'done', tasks: [], error: undefined }))
      this.context.notify('info', 'Seedbox, seeding folder and torrent client are all off — nothing to seed.')
      return
    }

    const previousTasks = this.state.seed.tasks
    await this.seedTask.run(
      async (task) => {
        const result = await runSeed({
          cfg,
          formats,
          previousTasks,
          signal: task.signal,
          onProgress: (seed) => {
            if (!task.fresh()) return
            this.context.apply(setSeed(this.state, seed), { persist: false })
          }
        })
        if (!task.fresh()) return
        this.context.apply(setSeed(this.state, result))
        if (result.phase === 'failed') {
          this.context.notify('warning', result.error ?? 'Seeding finished with errors.')
        } else if (result.tasks.length > 0) {
          this.context.notify('success', 'Seeding finished.')
        }
      },
      {
        onError: (err) => {
          const message = err instanceof Error ? err.message : String(err)
          this.context.apply(setSeed(this.state, { ...this.state.seed, phase: 'failed', error: message }))
          this.context.notify('error', `Seeding failed: ${message}`)
        }
      }
    )
  }

  /** Records a completed release before dropping its working copy. */
  async finish(): Promise<{ ok: true } | { ok: false; error: string }> {
    const seed = this.state.seed
    if (seed.phase !== 'done') {
      return { ok: false, error: 'Finish seeding before completing this upload.' }
    }

    const upload = this.state.upload
    const record = {
      kind: 'uploaded' as const,
      name: basename(this.state.draft.sourcePath),
      sourcePath: this.state.draft.sourcePath,
      completedAt: Date.now(),
      sourceExists: true,
      artists: [
        ...new Set((upload.artists ?? []).filter(isNamedMainArtist).map((artist) => artist.name.trim()))
      ],
      title: upload.title,
      year: upload.year,
      submissions: (upload.submissions ?? [])
        .filter((submission) => submission.status === 'done')
        .map((submission) => ({
          trackerId: submission.trackerId,
          label: submission.label,
          url: submission.url,
          torrentId: submission.torrentId,
          groupId: submission.groupId
        }))
    }
    try {
      await this.context.persistNow()
    } catch (err) {
      const error = `Could not save upload history: ${String(err)}`
      this.context.notify('error', error)
      return { ok: false, error }
    }

    const cfg = this.context.getConfig()
    const archive = await this.archiveAfterFinish(cfg)
    if (!archive.ok) {
      this.context.notify('error', archive.error)
      return archive
    }

    try {
      await saveUploadedRelease(this.context.userDataPath, record)
    } catch (err) {
      if (archive.destinations.length > 0) {
        const workspaceRoot = uploadWorkspaceRootForPath(this.state.draft.workspacePath)
        await archiveMusicFolders(workspaceRoot, archive.destinations).catch(() => undefined)
      }
      const error = `Could not save upload history: ${String(err)}`
      this.context.notify('error', error)
      return { ok: false, error }
    }

    if (archive.destinations.length > 0) {
      this.context.notify(
        'success',
        `Archived ${archive.destinations.length} music folder${archive.destinations.length === 1 ? '' : 's'}.`
      )
    }

    await this.trashOriginalAfterFinish(cfg)

    this.context.cancelAll()
    await this.cleanupAfterSeed(cfg, seed)
    this.context.apply(newState())
    return { ok: true }
  }

  private async trashOriginalAfterFinish(cfg: Config): Promise<void> {
    if (!cfg.cleanup.deleteOriginalFolder) return

    const sourcePath = this.state.draft.sourcePath
    const resolved = resolve(sourcePath)
    if (!sourcePath || !isAbsolute(sourcePath) || dirname(resolved) === resolved) {
      this.context.notify('warning', 'Original folder kept — its path is not safe to trash.')
      return
    }

    try {
      await this.context.trashItem(resolved)
      this.context.notify('info', 'Original folder moved to Trash.')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.context.notify('warning', `Original folder kept — could not move it to Trash: ${message}`)
    }
  }

  private async archiveAfterFinish(
    cfg: Config
  ): Promise<{ ok: true; destinations: string[] } | { ok: false; error: string }> {
    const configuredRoot = cfg.cleanup.archiveDirectory.trim()
    if (!configuredRoot) return { ok: true, destinations: [] }

    const workspacePath = this.state.draft.workspacePath
    if (!workspacePath) {
      return {
        ok: false,
        error: 'Could not archive music folders: the workspace path is missing.'
      }
    }
    const expanded = expandPath(configuredRoot)
    if (!expanded.ok || !expanded.path) {
      return { ok: false, error: 'Could not archive music folders: the archive path is invalid.' }
    }

    try {
      const workspaceRoot = resolve(uploadWorkspaceRootForPath(workspacePath))
      const archiveRoot = resolve(expanded.path)
      if (pathIsInside(workspaceRoot, archiveRoot)) {
        return {
          ok: false,
          error: 'Could not archive music folders: choose a folder outside the workspace.'
        }
      }
      const transcodes: string[] = []
      for (const job of this.state.transcode.jobs ?? []) {
        if (job.status !== 'succeeded' || !job.outputPath) continue
        const outputPath = resolve(job.outputPath)
        if (dirname(outputPath) !== workspaceRoot || basename(outputPath) === 'Spectrals') continue
        try {
          await access(outputPath)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw err
        }
        transcodes.push(outputPath)
      }

      const destinations = await archiveMusicFolders(archiveRoot, [workspacePath, ...transcodes])
      return { ok: true, destinations }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          ok: false,
          error: 'Could not archive music folders: the FLAC folder no longer exists.'
        }
      }
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `Could not archive music folders: ${message}` }
    }
  }

  /**
   * Drops the working copy once the release is somewhere else.
   *
   * Guarded hard: the workspace holds the only copy of the transcodes, so this
   * runs only when every transfer or copy actually landed.
   */
  private async cleanupAfterSeed(cfg: Config, seed: SeedSnapshot): Promise<void> {
    if (!cfg.cleanup.deleteTemporaryFiles) return
    if (seed.phase !== 'done') return

    const placements = seed.tasks.filter((t) => t.kind === 'transfer' || t.kind === 'copy')
    if (placements.length === 0) return
    if (!placements.every((t) => t.status === 'done')) return

    const workspacePath = this.state.draft.workspacePath
    if (!workspacePath) return
    const workspaceRoot = uploadWorkspaceRootForPath(workspacePath)
    const manualTorrentInWorkspace =
      !cfg.torrentClient.enabled &&
      (this.state.upload.submissions ?? []).some(
        (submission) =>
          submission.status === 'done' &&
          submission.torrentPath &&
          pathIsInside(workspaceRoot, submission.torrentPath)
      )
    if (manualTorrentInWorkspace) {
      this.context.notify('info', 'Working copy kept — its torrent files still need manual injection.')
      return
    }
    try {
      await removeUploadWorkspace(workspaceRoot)
      this.context.notify(
        'info',
        'Working copy removed — the release now lives at its seeding location.'
      )
    } catch {
      // The release is seeding either way; a stale working copy is not worth
      // reporting as a seeding failure.
    }
  }
}
