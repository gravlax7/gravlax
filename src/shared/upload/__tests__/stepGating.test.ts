import { describe, expect, it } from 'vitest'
import type { UploadFlowStateJSON } from '../../types/upload'
import {
  activeBackgroundTasks,
  adjacentStepIndex,
  canNavigateToStep,
  highestReachableStep,
  stepHasError,
  stepIndexOf,
  stepNodeStatus,
  transcodeStepHidden,
  UPLOAD_STEPS
} from '../stepGating'
import { UPCONVERT_BLOCKED } from '../fileChecks'
import { lossySpectralRequired } from '../lossyReport'
import { evaluateStepNavigation } from '../workflow'

function baseState(overrides: Partial<UploadFlowStateJSON> = {}): UploadFlowStateJSON {
  return {
    currentStep: 0,
    draft: {
      sourcePath: '',
      workspacePath: '',
      sourceMedia: '',
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    },
    background: { sourcePath: '', sourceMedia: '', tasks: [] },
    metadata: {},
    tags: {},
    files: {
      original: {},
      apply: { phase: 'idle', onDiskModified: false, stripEmbeddedCoverArt: true, renameReleaseFolder: true, renameTrackFiles: true, currentFolderName: '', files: [] }
    },
    transcode: {},
    fileChecks: {
      status: 'idle',
      structure: { ready: true, issues: [], approvedPaths: [], emptyDirectories: [], quarantined: [] },
      audio: { tracks: [], highestBitDepth: 0, highestSampleRate: 0, mixedBitDepth: false, mixedSampleRate: false },
      integrity: { status: 'passed', checkedCount: 1, failures: [], repairedPaths: [], repairErrors: [] },
      mqa: { checkedCount: 0, mqaPaths: [], errors: [] },
      upconvert: { checkedCount: 0, results: [], errors: [] },
      logs: { logFiles: [], checks: [] }
    },
    upload: {},
    seed: { phase: 'idle', tasks: [] },
    ...overrides
  }
}

describe('highestReachableStep', () => {
  it('stays at 0 without source', () => {
    expect(highestReachableStep(baseState())).toBe(0)
  })

  it('starts at file-checks once a source folder is picked', () => {
    expect(
      highestReachableStep(
        baseState({
          draft: {
            sourcePath: '/a',
            workspacePath: '/w',
            sourceMedia: '',
            lossyMaster: false,
            lossyComment: '',
            spectralIds: [],
            spectralIdsAuto: true
          }
        })
      )
    ).toBe(0)
  })

  it('advances after file-checks succeeds', () => {
    expect(
      highestReachableStep(
        baseState({
          draft: {
            sourcePath: '/a',
            workspacePath: '/w',
            sourceMedia: 'WEB',
            lossyMaster: false,
            lossyComment: '',
            spectralIds: [],
            spectralIdsAuto: true
          },
          background: {
            sourcePath: '/a',
            sourceMedia: 'WEB',
            tasks: [
              {
                id: 'file-checks',
                step: 'file-checks',
                title: 'Files',
                status: 'succeeded',
                detail: 'ok',
                progressCurrent: 1,
                progressTotal: 1,
                progressLabel: ''
              }
            ]
          }
        })
      )
    ).toBe(1)
  })

  it('blocks every later step while FLAC integrity has not passed', () => {
    const state = baseState({
      currentStep: 0,
      draft: {
        sourcePath: '/a',
        workspacePath: '/w',
        sourceMedia: 'WEB',
        lossyMaster: false,
        lossyComment: '',
        spectralIds: [],
        spectralIdsAuto: true
      },
      fileChecks: {
        ...baseState().fileChecks,
        integrity: {
          status: 'failed',
          checkedCount: 1,
          failures: [{ relativePath: '01.flac', message: 'unset MD5' }],
          repairedPaths: [],
          repairErrors: []
        }
      }
    })
    expect(highestReachableStep(state)).toBe(0)
    expect(canNavigateToStep(1, state)).toBe(false)
    expect(stepHasError(0, state)).toBe(true)
  })

  it('blocks every later step while a file is upconverted', () => {
    const state = baseState({
      draft: { ...baseState().draft, sourcePath: '/a', workspacePath: '/w', sourceMedia: 'WEB' },
      fileChecks: {
        ...baseState().fileChecks,
        upconvert: {
          checkedCount: 1,
          results: [{ relativePath: '01.flac', bitDepth: 24, wastedBits: 8, isUpconverted: true }],
          errors: []
        }
      }
    })
    expect(highestReachableStep(state)).toBe(0)
    expect(evaluateStepNavigation(state, 1)).toEqual({ ok: false, error: UPCONVERT_BLOCKED })
    expect(stepHasError(0, state)).toBe(true)
  })

  it('blocks every later step while a file is above 24-bit', () => {
    const state = baseState({
      draft: { ...baseState().draft, sourcePath: '/a', workspacePath: '/w', sourceMedia: 'WEB' },
      fileChecks: {
        ...baseState().fileChecks,
        audio: {
          ...baseState().fileChecks.audio,
          tracks: [{
            relativePath: '01.flac',
            bitDepth: 32,
            sampleRate: 96_000,
            channels: 2,
            durationSeconds: 0,
            audioBytes: 0,
            vendor: ''
          }]
        }
      }
    })
    expect(highestReachableStep(state)).toBe(0)
    expect(evaluateStepNavigation(state, 1)).toEqual({
      ok: false,
      error: expect.stringMatching(/^FLAC files may be at most 24-bit/)
    })
    expect(stepHasError(0, state)).toBe(true)
  })

  it('does not gate on a failed file-checks', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const state = baseState({
      draft,
      background: {
        sourcePath: '/a',
        sourceMedia: 'WEB',
        tasks: [
          {
            id: 'file-checks',
            step: 'file-checks',
            title: 'Files',
            status: 'failed',
            detail: 'logchecker unreachable',
            progressCurrent: 0,
            progressTotal: 0,
            progressLabel: ''
          },
          {
            id: 'spectrals',
            step: 'spectrals',
            title: 'Spectrals',
            status: 'succeeded',
            detail: 'ok',
            progressCurrent: 1,
            progressTotal: 1,
            progressLabel: ''
          }
        ]
      }
    })
    // Spectrals succeeded, so metadata is reachable despite the file-checks error.
    expect(highestReachableStep(state)).toBe(2)
    expect(stepHasError(0, state)).toBe(true)
  })

  it('does not gate later steps on failed spectrals when not reporting a lossy master', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const state = baseState({
      currentStep: 2,
      draft,
      metadata: { selected: { provider: 'manual' } },
      background: {
        sourcePath: '/a',
        sourceMedia: 'WEB',
        tasks: [
          {
            id: 'spectrals',
            step: 'spectrals',
            title: 'Spectrals',
            status: 'failed',
            detail: 'sox failed: Invalid argument',
            progressCurrent: 0,
            progressTotal: 0,
            progressLabel: ''
          }
        ]
      }
    })
    expect(stepHasError(1, state)).toBe(true)
    expect(highestReachableStep(state)).toBe(3)
    expect(canNavigateToStep(3, state)).toBe(true)
  })

  it('still blocks leaving spectrals when spectrals failed and lossy master is selected', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: true,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const state = baseState({
      currentStep: 1,
      draft,
      background: {
        sourcePath: '/a',
        sourceMedia: 'WEB',
        tasks: [
          {
            id: 'spectrals',
            step: 'spectrals',
            title: 'Spectrals',
            status: 'failed',
            detail: 'sox failed',
            progressCurrent: 0,
            progressTotal: 0,
            progressLabel: ''
          }
        ]
      }
    })
    expect(highestReachableStep(state)).toBe(1)
    expect(canNavigateToStep(2, state)).toBe(false)
    expect(evaluateStepNavigation(state, 2)).toEqual({
      ok: false,
      error: lossySpectralRequired('WEB')
    })
  })

  it('unlocks seed only after upload is done', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const withTranscodeDone = baseState({
      draft,
      tags: { proposed: { title: 'A' } },
      transcode: { phase: 'done' },
      upload: { phase: 'ready' }
    })
    expect(highestReachableStep(withTranscodeDone)).toBe(5)
    expect(
      highestReachableStep(
        baseState({
          draft,
          tags: { proposed: { title: 'A' } },
          transcode: { phase: 'done' },
          upload: { phase: 'done' }
        })
      )
    ).toBe(6)
  })

  // setTagsReleaseLoading parks `proposed: {}` in state, and `{}` is truthy.
  it('does not unlock transcode for an empty proposed release', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const metadata = { selected: { url: 'https://example.test/release' } }
    expect(
      highestReachableStep(
        baseState({ draft, metadata, tags: { proposed: {}, releaseStatus: 'loading' } })
      )
    ).toBe(3)
    expect(
      highestReachableStep(
        baseState({ draft, metadata, tags: { proposed: { title: 'A' }, releaseStatus: 'loading' } })
      )
    ).toBe(4)
  })
})

describe('stepIndexOf', () => {
  it('resolves ids against UPLOAD_STEPS', () => {
    expect(UPLOAD_STEPS).toHaveLength(7)
    expect(stepIndexOf('file-checks')).toBe(0)
    expect(stepIndexOf('upload')).toBe(5)
    expect(stepIndexOf('seed')).toBe(UPLOAD_STEPS.length - 1)
  })
})

describe('stepHasError', () => {
  it('marks the upload step when a submit was rejected', () => {
    expect(stepHasError(5, baseState({ upload: { phase: 'failed', error: 'boom' } }))).toBe(true)
    expect(stepHasError(5, baseState({ upload: { phase: 'ready' } }))).toBe(false)
    expect(stepNodeStatus(5, baseState({ currentStep: 6, upload: { phase: 'failed' } }))).toBe(
      'error'
    )
  })

  it('marks tags when an artist name still needs a separator choice', () => {
    const state = baseState({
      currentStep: 2,
      tags: { proposed: { artists: [{ name: 'Bach, Jean Sebastian', role: 'composer' }] } }
    })
    expect(stepHasError(3, state)).toBe(true)
    expect(
      stepHasError(3, baseState({
        tags: {
          proposed: {
            artists: [{ name: 'Bach, Jean Sebastian', role: 'composer', separatorKept: true }]
          }
        }
      }))
    ).toBe(false)
  })

  it('marks spectrals when a lossy master has none selected', () => {
    const succeeded = {
      id: 'spectrals' as const,
      step: 'spectrals' as const,
      title: 'Spectrals',
      status: 'succeeded' as const,
      detail: 'ok',
      progressCurrent: 1,
      progressTotal: 1,
      progressLabel: ''
    }
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: true,
      lossyComment: '',
      spectralIds: [] as number[],
      spectralIdsAuto: false
    }
    const blocked = baseState({
      currentStep: 1,
      draft,
      background: { sourcePath: '/a', sourceMedia: 'WEB', tasks: [succeeded] }
    })
    expect(stepHasError(1, blocked)).toBe(true)
    expect(highestReachableStep(blocked)).toBe(1)
    expect(canNavigateToStep(2, blocked)).toBe(false)
    expect(evaluateStepNavigation(blocked, 2)).toEqual({
      ok: false,
      error: lossySpectralRequired('WEB')
    })
    expect(canNavigateToStep(0, blocked)).toBe(true)
    expect(
      stepHasError(
        1,
        baseState({
          currentStep: 1,
          draft: { ...draft, spectralIds: [1] },
          background: { sourcePath: '/a', sourceMedia: 'WEB', tasks: [succeeded] }
        })
      )
    ).toBe(false)
  })
})

describe('canNavigateToStep', () => {
  it('allows backward always', () => {
    const state = baseState({ currentStep: 3 })
    expect(canNavigateToStep(0, state)).toBe(true)
    expect(canNavigateToStep(2, state)).toBe(true)
  })

  it('blocks spectrals until source media is chosen', () => {
    const state = baseState({
      currentStep: 0,
      draft: {
        sourcePath: '/a',
        workspacePath: '/w',
        sourceMedia: '',
        lossyMaster: false,
        lossyComment: '',
        spectralIds: [],
        spectralIdsAuto: true
      }
    })
    expect(canNavigateToStep(0, state)).toBe(true)
    expect(canNavigateToStep(1, state)).toBe(false)
  })

  it('limits forward to highest + 1', () => {
    const state = baseState({
      currentStep: 0,
      draft: {
        sourcePath: '/a',
        workspacePath: '/w',
        sourceMedia: 'WEB',
        lossyMaster: false,
        lossyComment: '',
        spectralIds: [],
        spectralIdsAuto: true
      }
    })
    expect(canNavigateToStep(1, state)).toBe(true)
    expect(canNavigateToStep(2, state)).toBe(false)
  })

  it('blocks seed until the upload succeeds', () => {
    const state = baseState({
      currentStep: 5,
      draft: {
        sourcePath: '/a',
        workspacePath: '/w',
        sourceMedia: 'WEB',
        lossyMaster: false,
        lossyComment: '',
        spectralIds: [],
        spectralIdsAuto: true
      },
      transcode: { phase: 'done' },
      upload: { phase: 'ready' }
    })

    expect(canNavigateToStep(6, state)).toBe(false)
    expect(canNavigateToStep(6, { ...state, upload: { phase: 'done' } })).toBe(true)
  })

  it('blocks tags and later steps until a metadata source is selected', () => {
    const state = baseState({
      currentStep: 2,
      draft: {
        sourcePath: '/a',
        workspacePath: '/w',
        sourceMedia: 'WEB',
        lossyMaster: false,
        lossyComment: '',
        spectralIds: [],
        spectralIdsAuto: true
      }
    })

    expect(canNavigateToStep(3, state)).toBe(false)
    expect(canNavigateToStep(4, state)).toBe(false)
    expect(
      canNavigateToStep(3, {
        ...state,
        metadata: { selected: { provider: 'manual' } }
      })
    ).toBe(true)
  })

  it('blocks transcode while an artist name still needs a separator choice', () => {
    const draft = {
      sourcePath: '/a',
      workspacePath: '/w',
      sourceMedia: 'WEB' as const,
      lossyMaster: false,
      lossyComment: '',
      spectralIds: [],
      spectralIdsAuto: true
    }
    const state = baseState({
      currentStep: 3,
      draft,
      metadata: { selected: { provider: 'manual' } },
      tags: {
        releaseStatus: 'ready',
        proposed: { artists: [{ name: 'AC/DC', role: 'main' }], title: 'Powerage' }
      }
    })
    expect(highestReachableStep(state)).toBe(3)
    expect(canNavigateToStep(4, state)).toBe(false)
    expect(
      canNavigateToStep(4, {
        ...state,
        tags: {
          releaseStatus: 'ready',
          proposed: {
            artists: [{ name: 'AC/DC', role: 'main', separatorKept: true }],
            title: 'Powerage'
          }
        }
      })
    ).toBe(true)
  })
})

describe('stepNodeStatus', () => {
  it('marks current step', () => {
    expect(stepNodeStatus(2, baseState({ currentStep: 2 }))).toBe('current')
  })

  it('marks past steps done', () => {
    expect(stepNodeStatus(0, baseState({ currentStep: 2 }))).toBe('done')
  })

  it('marks future steps upcoming', () => {
    expect(stepNodeStatus(5, baseState({ currentStep: 1 }))).toBe('upcoming')
  })

  it('marks failed prerequisite as error', () => {
    const state = baseState({
      currentStep: 0,
      background: {
        sourcePath: '',
        sourceMedia: '',
        tasks: [
          {
            id: 'file-checks',
            step: 'file-checks',
            title: 'Files',
            status: 'failed',
            detail: 'boom',
            progressCurrent: 0,
            progressTotal: 0,
            progressLabel: ''
          }
        ]
      }
    })
    expect(stepNodeStatus(0, state)).toBe('current')
    expect(stepNodeStatus(0, { ...state, currentStep: 1 })).toBe('error')
  })
})

describe('activeBackgroundTasks', () => {
  it('filters to queued and running', () => {
    const tasks = activeBackgroundTasks([
      {
        id: 'file-checks',
        step: 'file-checks',
        title: 'A',
        status: 'running',
        detail: '',
        progressCurrent: 0,
        progressTotal: 0,
        progressLabel: ''
      },
      {
        id: 'spectrals',
        step: 'spectrals',
        title: 'B',
        status: 'succeeded',
        detail: '',
        progressCurrent: 1,
        progressTotal: 1,
        progressLabel: ''
      },
      {
        id: 'metadata',
        step: 'metadata',
        title: 'C',
        status: 'queued',
        detail: '',
        progressCurrent: 0,
        progressTotal: 0,
        progressLabel: ''
      }
    ])
    expect(tasks.map((t) => t.id)).toEqual(['file-checks', 'metadata'])
  })
})

describe('skipped transcode step', () => {
  const tags = stepIndexOf('tags')
  const transcode = stepIndexOf('transcode')
  const upload = stepIndexOf('upload')

  it('passes over Transcode in both directions when skipped', () => {
    expect(adjacentStepIndex(baseState({ currentStep: tags }), 1, true)).toBe(upload)
    expect(adjacentStepIndex(baseState({ currentStep: upload }), -1, true)).toBe(tags)
    expect(adjacentStepIndex(baseState({ currentStep: tags }), 1, false)).toBe(transcode)
    expect(adjacentStepIndex(baseState({ currentStep: upload }), -1, false)).toBe(transcode)
  })

  it('stays within the step range', () => {
    expect(adjacentStepIndex(baseState({ currentStep: 0 }), -1, true)).toBe(0)
    const last = UPLOAD_STEPS.length - 1
    expect(adjacentStepIndex(baseState({ currentStep: last }), 1, true)).toBe(last)
  })

  it('shows Transcode while the user is on it or its inspection failed', () => {
    expect(transcodeStepHidden(baseState({ currentStep: tags }), true)).toBe(true)
    expect(transcodeStepHidden(baseState({ currentStep: tags }), false)).toBe(false)
    expect(transcodeStepHidden(baseState({ currentStep: transcode }), true)).toBe(false)
    const failed = baseState({ currentStep: tags, transcode: { phase: 'failed', error: 'boom' } })
    expect(transcodeStepHidden(failed, true)).toBe(false)
    expect(adjacentStepIndex(failed, 1, true)).toBe(transcode)
  })
})
