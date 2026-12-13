import { describe, expect, it } from 'vitest'
import {
  buildFilesRenamePlan,
  effectiveSourceEncoding,
  effectiveTranscodeFolderName,
  isMultiDisc,
  nextRenameFlagsForPathLimits,
  previewReleaseFolderTemplate,
  projectDownconvertFolderName,
  projectMp3FolderName,
  releaseFolderTemplateWarnings,
  validateReleaseFolderTemplate,
  validateTrackFileTemplate,
  validateTranscodeFolderNames
} from '../naming'
import type { Release, TranscodeOption } from '../../types/upload'

const naming = {
  releaseFolderTemplate: '{artists} - {title} ({year}) [{source} {format}]',
  trackFileTemplate: '{trackNumber}. {title}',
  useVariousArtistsTrackFileTemplate: true,
  variousArtistsTrackFileTemplate: '{trackNumber}. {artist} - {title}',
  multiDiscFolderTemplate: 'Disc {discNumber}'
}

function buildTrackPlan(release: Release, extra?: Partial<typeof naming>) {
  const tracks = release.tracks ?? []
  return buildFilesRenamePlan({
    release,
    files: {
      original: {},
      apply: {
        phase: 'idle',
        onDiskModified: false,
        stripEmbeddedCoverArt: true,
        renameReleaseFolder: false,
        renameTrackFiles: true,
        currentFolderName: 'old',
        files: tracks.map((_, index) => ({ id: String(index), currentPath: `${index}.flac` }))
      }
    },
    naming: { ...naming, ...extra },
    sourceMedia: 'WEB',
    encoding: 'Lossless'
  })
}

function buildFolderPlan(
  release: Parameters<typeof buildFilesRenamePlan>[0]['release'],
  releaseFolderTemplate: string
) {
  return buildFilesRenamePlan({
    release,
    files: {
      original: {},
      apply: {
        phase: 'idle',
        onDiskModified: false,
        stripEmbeddedCoverArt: true,
        renameReleaseFolder: true,
        renameTrackFiles: true,
        currentFolderName: 'old',
        files: []
      }
    },
    naming: { ...naming, releaseFolderTemplate },
    sourceMedia: 'WEB',
    encoding: 'Lossless'
  })
}

describe('naming template validation', () => {
  it('accepts escaped literal braces around known fields', () => {
    expect(validateReleaseFolderTemplate('{{{label}, {catNoOrUpc}}}')).toEqual([])
    expect(validateTrackFileTemplate('{{{trackNumber}}}. {title}')).toEqual([])
  })

  it('reports unknown fields inside escaped braces', () => {
    expect(validateReleaseFolderTemplate('{{{missing}}}')).toEqual([
      'Unknown template field {missing}.'
    ])
  })

  it('suggests canonical casing when a known folder field is mistyped', () => {
    expect(validateReleaseFolderTemplate('{CatNo}')).toEqual([
      'Unknown template field {CatNo}. Use {catNo}.'
    ])
  })

  it('warns when known folder fields are wrapped in double braces', () => {
    expect(releaseFolderTemplateWarnings('{title} {{catNo}}')).toEqual([
      '{catNo} is inside double braces and will print literally. Use {{{catNo}}} to put the field inside literal braces.'
    ])
    expect(releaseFolderTemplateWarnings('{title} {{CatNo}} {{catNoOrUpc}}')).toEqual([
      '{CatNo} is inside double braces and will print literally. Use {{{catNo}}} to put the field inside literal braces.',
      '{catNoOrUpc} is inside double braces and will print literally. Use {{{catNoOrUpc}}} to put the field inside literal braces.'
    ])
    expect(releaseFolderTemplateWarnings('{{{catNo}}}')).toEqual([])
    expect(releaseFolderTemplateWarnings('{{{label}, {catNoOrUpc}}}')).toEqual([])
    expect(releaseFolderTemplateWarnings('{title} {{catNo}')).toEqual([])
  })

  it.each(['{label', 'label}', '{}', '{{label}'])(
    'reports unmatched braces in %s',
    (template) => {
      expect(validateReleaseFolderTemplate(template)).toContain(
        'Template contains an unmatched brace.'
      )
    }
  )
})

describe('buildFilesRenamePlan', () => {
  it('pads tracks and creates disc and release folders', () => {
    const plan = buildFilesRenamePlan({
      release: { artists: [{ name: 'A' }], title: 'Album', groupYear: '2001', tracks: [{ trackNumber: '1', discNumber: '2', title: 'A/B' }, { trackNumber: '2', discNumber: '1', title: 'Song' }] },
      files: { original: {}, apply: { phase: 'idle', onDiskModified: false, stripEmbeddedCoverArt: true, renameReleaseFolder: true, renameTrackFiles: true, currentFolderName: 'old', files: [{ id: 'a', currentPath: 'x.flac' }, { id: 'b', currentPath: 'y.flac' }] } },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })
    expect(plan.folderName).toBe('A - Album (2001) [WEB FLAC]')
    expect(plan.files[0]?.targetPath).toBe('Disc 02/01. A_B.flac')
    expect(plan.errors).toEqual([])
  })

  it('requires the strip while art and padding are over the limit', () => {
    const plan = (stripEmbeddedCoverArt: boolean) => buildFilesRenamePlan({
      release: { title: 'Album', tracks: [{ title: 'Song' }, { title: 'Other' }] },
      files: {
        original: { oversizeArtCount: 2 },
        apply: { phase: 'idle', onDiskModified: false, stripEmbeddedCoverArt, renameReleaseFolder: false, renameTrackFiles: false, currentFolderName: 'Album', files: [{ id: 'a', currentPath: 'a.flac' }, { id: 'b', currentPath: 'b.flac' }] }
      },
      naming,
      sourceMedia: 'WEB',
      writeTags: false
    })
    expect(plan(false).errors).toEqual([
      '2 FLAC files carry more than 1024 KiB of embedded art and padding. Turn on Strip embedded cover art.'
    ])
    expect(plan(true).errors).toEqual([])
  })

  it('uses four-digit years in folder tokens', () => {
    const plan = buildFilesRenamePlan({
      release: {
        artists: [{ name: 'A' }],
        title: 'Album',
        year: '2020-05-17',
        groupYear: '2018-09-21',
        tracks: [{ trackNumber: '1', title: 'Song' }]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: [{ id: 'a', currentPath: 'x.flac' }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })
    expect(plan.folderName).toBe('A - Album (2020) [WEB FLAC]')
    expect(
      buildFolderPlan(
        { artists: [{ name: 'A' }], title: 'Album', groupYear: '2018-09-21', tracks: [{ title: 'Song' }] },
        '{artists} - {title} ({year})'
      ).folderName
    ).toBe('A - Album (2018)')
  })

  it('removes invisible Unicode formatting characters from generated names', () => {
    const plan = buildFilesRenamePlan({
      release: {
        artists: [{ name: 'A\u2060rtist' }],
        title: 'Alb\u200bum',
        groupYear: '2001',
        tracks: [{ trackNumber: '2', title: '\u03a9 \u2060\u2060Cosmos' }]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: [{ id: 'a', currentPath: 'source.flac' }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.folderName).toBe('Artist - Album (2001) [WEB FLAC]')
    expect(plan.files[0]?.targetPath).toBe('02. \u03a9 Cosmos.flac')
    expect(plan.errors).toEqual([])
  })

  it('treats equivalent Unicode forms as the same filename', () => {
    const plan = buildFilesRenamePlan({
      release: {
        title: 'Album',
        tracks: [{ trackNumber: '9', title: 'Phe\u0301nix' }]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: '09. Ph\u00e9nix.flac' }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.files[0]).toMatchObject({
      targetPath: '09. Ph\u00e9nix.flac',
      changed: false
    })
    expect(plan.errors).toEqual([])
  })

  it('removes invisible Unicode formatting characters from manual names', () => {
    const plan = buildFilesRenamePlan({
      release: {
        artists: [{ name: 'Artist' }],
        title: 'Album',
        groupYear: '2001',
        tracks: [{ trackNumber: '2', title: 'Cosmos' }]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          folderNameOverride: 'Clean\ufeff Folder',
          files: [{
            id: 'a',
            currentPath: 'source.flac',
            filenameOverride: '02. \u2060\u2060Cosmos.flac'
          }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.folderName).toBe('Clean Folder')
    expect(plan.files[0]?.targetPath).toBe('02. Cosmos.flac')
    expect(plan.errors).toEqual([])
  })

  it('keeps the FLAC extension when a manual name omits it', () => {
    const plan = buildFilesRenamePlan({
      release: { title: 'Album', tracks: [{ trackNumber: '2', title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: 'source.flac', filenameOverride: '02. Song' }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.files[0]?.targetFilename).toBe('02. Song.flac')
    expect(plan.errors).toEqual([])
  })

  it('keeps each other file extension when a manual name omits or changes it', () => {
    const plan = buildFilesRenamePlan({
      release: { title: 'Album', tracks: [{ trackNumber: '1', title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'Album',
          files: [{ id: 'track', currentPath: 'source.flac' }],
          payloadPaths: [
            { id: 'track', kind: 'file', currentPath: 'source.flac', originalPath: 'source.flac' },
            { id: 'cover', kind: 'file', currentPath: 'cover.jpg', originalPath: 'cover.jpg', nameOverride: 'sleeve.png' },
            { id: 'log', kind: 'file', currentPath: 'rip.log', originalPath: 'rip.log', nameOverride: 'proof' },
            { id: 'readme', kind: 'file', currentPath: 'README', originalPath: 'README', nameOverride: 'INFO.md' }
          ]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.payloadFiles?.map((file) => file.targetName)).toEqual([
      '01. Song.flac',
      'sleeve.jpg',
      'proof.log',
      'INFO.md'
    ])
    expect(plan.errors).toEqual([])
  })

  it('prefers CatNo and falls back to UPC in catNoOrUpc', () => {
    const release = { title: 'Album', label: 'Label', catNo: 'CAT-001', upc: '123456789' }

    expect(
      buildFolderPlan(release, '{title} {{{label}, {catNoOrUpc}}}').folderName
    ).toBe('Album {Label, CAT-001}')
    expect(
      buildFolderPlan({ title: 'Album', upc: '123456789' }, '{title} [{catNoOrUpc}]').folderName
    ).toBe('Album [123456789]')
  })

  it('plans sidecars and one editable folder path with their tracks', () => {
    const plan = buildFilesRenamePlan({
      release: {
        title: 'Album',
        tracks: [
          { trackNumber: '1', discNumber: '1', title: 'One' },
          { trackNumber: '1', discNumber: '2', title: 'Two' }
        ]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: [
            { id: 'a', currentPath: 'CD1/a.flac' },
            { id: 'b', currentPath: 'CD2/b.flac' }
          ],
          payloadPaths: [
            { id: 'd1', kind: 'directory', currentPath: 'CD1', originalPath: 'CD1', nameOverride: 'First Disc' },
            { id: 'd2', kind: 'directory', currentPath: 'CD2', originalPath: 'CD2' },
            { id: 'a', kind: 'file', currentPath: 'CD1/a.flac', originalPath: 'CD1/a.flac' },
            { id: 'b', kind: 'file', currentPath: 'CD2/b.flac', originalPath: 'CD2/b.flac' },
            { id: 'log', kind: 'file', currentPath: 'CD1/rip.log', originalPath: 'CD1/rip.log' }
          ]
        }
      },
      naming,
      sourceMedia: 'CD',
      encoding: 'Lossless'
    })

    expect(plan.folders?.map((folder) => folder.targetPath)).toEqual(['First Disc', 'Disc 02'])
    expect(plan.files.map((file) => file.targetPath)).toEqual([
      'First Disc/01. One.flac',
      'Disc 02/01. Two.flac'
    ])
    expect(plan.payloadFiles?.find((file) => file.id === 'log')?.targetPath).toBe('First Disc/rip.log')
  })

  it('keeps tracks, nested folders, sidecars, and other files when track renaming is off', () => {
    const plan = buildFilesRenamePlan({
      release: {
        title: 'Album',
        tracks: [
          { trackNumber: '1', discNumber: '1', title: 'One' },
          { trackNumber: '1', discNumber: '2', title: 'Two' }
        ]
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: false,
          currentFolderName: 'Album',
          files: [
            { id: 'a', currentPath: 'CD1/a.flac', filenameOverride: 'ignored.flac' },
            { id: 'b', currentPath: 'CD2/b.flac' }
          ],
          payloadPaths: [
            { id: 'd1', kind: 'directory', currentPath: 'CD1', originalPath: 'CD1', nameOverride: 'Ignored' },
            { id: 'd2', kind: 'directory', currentPath: 'CD2', originalPath: 'CD2' },
            { id: 'a', kind: 'file', currentPath: 'CD1/a.flac', originalPath: 'CD1/a.flac' },
            { id: 'b', kind: 'file', currentPath: 'CD2/b.flac', originalPath: 'CD2/b.flac' },
            { id: 'log', kind: 'file', currentPath: 'CD1/rip.log', originalPath: 'CD1/rip.log', nameOverride: 'ignored.log' },
            { id: 'cover', kind: 'file', currentPath: 'cover.jpg', originalPath: 'cover.jpg' }
          ]
        }
      },
      naming,
      sourceMedia: 'CD',
      encoding: 'Lossless',
      writeTags: false
    })

    expect(plan.files.map((file) => file.targetPath)).toEqual(['CD1/a.flac', 'CD2/b.flac'])
    expect(plan.folders).toEqual([])
    expect(plan.payloadFiles?.map((file) => file.targetPath)).toEqual([
      'CD1/a.flac',
      'CD2/b.flac',
      'CD1/rip.log',
      'cover.jpg'
    ])
    expect(plan.payloadFiles?.every((file) => !file.changed)).toBe(true)
    expect(plan.errors).toEqual([])
  })

  it('validates paths which stay unchanged when track renaming is off', () => {
    const longName = `${'x'.repeat(180)}.flac`
    const plan = buildFilesRenamePlan({
      release: { title: 'Album', tracks: [{ title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: false,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: longName }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless',
      writeTags: false
    })

    expect(plan.files[0]?.targetPath).toBe(longName)
    expect(plan.errors).toContain(
      `${longName}: Path would be 201 characters; the limit is 180.`
    )
  })

  it('turns both renames on when current names are over the upload path limit', () => {
    const longName = `${'x'.repeat(180)}.flac`
    const input = {
      release: { title: 'Album', tracks: [{ title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle' as const,
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: false,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: longName }]
        }
      },
      naming,
      sourceMedia: 'WEB' as const,
      encoding: 'Lossless' as const,
      writeTags: false
    }

    expect(nextRenameFlagsForPathLimits(input)).toEqual({
      renameReleaseFolder: true,
      renameTrackFiles: true
    })
  })

  it('leaves rename choices alone when current paths already fit', () => {
    const input = {
      release: { title: 'Album', tracks: [{ title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle' as const,
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: false,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: 'a.flac' }]
        }
      },
      naming,
      sourceMedia: 'WEB' as const,
      encoding: 'Lossless' as const,
      writeTags: false
    }

    expect(nextRenameFlagsForPathLimits(input)).toEqual({
      renameReleaseFolder: false,
      renameTrackFiles: false
    })
  })

  it('includes tag-write and track-rename choices in the plan hash', () => {
    const base = {
      release: { title: 'Album', tracks: [{ title: 'One' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle' as const,
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'Album',
          files: [{ id: 'a', currentPath: 'a.flac' }]
        }
      },
      naming,
      sourceMedia: 'WEB' as const,
      encoding: 'Lossless' as const
    }

    const writing = buildFilesRenamePlan({ ...base, writeTags: true })
    const keeping = buildFilesRenamePlan({ ...base, writeTags: false })
    const noRename = buildFilesRenamePlan({
      ...base,
      files: { ...base.files, apply: { ...base.files.apply, renameTrackFiles: false } },
      writeTags: false
    })

    expect(writing.hash).not.toBe(keeping.hash)
    expect(keeping.hash).not.toBe(noRename.hash)
  })

  it('blocks a path over 180 Unicode characters after reserving output folder space', () => {
    const plan = buildFilesRenamePlan({
      release: { title: 'é'.repeat(165), tracks: [{ trackNumber: '1', title: 'Song' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: [{ id: 'a', currentPath: 'a.flac' }]
        }
      },
      naming: { ...naming, releaseFolderTemplate: '{title}' },
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })

    expect(plan.errors).toContain('01. Song.flac: Path would be 189 characters; the limit is 180.')
  })

  it.each([
    [{ label: 'Label', upc: '123456789' }, 'Album {Label, 123456789}'],
    [{ label: 'Label' }, 'Album {Label}'],
    [{ upc: '123456789' }, 'Album {123456789}'],
    [{}, 'Album']
  ])('cleans missing values from a literal brace group', (fields, expected) => {
    const plan = buildFolderPlan(
      { title: 'Album', ...fields },
      '{title} {{{label}, {catNoOrUpc}}}'
    )

    expect(plan.folderName).toBe(expected)
    expect(plan.errors).toEqual([])
  })

  it('renders all standard folder template fields', () => {
    const plan = buildFilesRenamePlan({
      release: {
        artists: [{ name: 'Boards of Canada', role: 'main' }],
        albumArtist: 'BoC',
        title: 'Geogaddi',
        year: '2013-10-21',
        editionTitle: 'Reissue',
        label: 'Warp',
        catNo: 'WARPLP101R'
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: []
        }
      },
      naming: {
        ...naming,
        releaseFolderTemplate:
          '{artists}, {albumArtist}, {title}, {year}, {editionTitle}, {label}, {catNo}, {catNoOrUpc}, {source}, {format}'
      },
      sourceMedia: 'WEB',
      encoding: '24bit Lossless'
    })

    expect(plan.folderName).toBe(
      'Boards of Canada, BoC, Geogaddi, 2013, Reissue, Warp, WARPLP101R, WARPLP101R, WEB, 24bit FLAC'
    )
    expect(plan.errors).toEqual([])
  })

  it('trims stray spaces and separators inside parentheses and square brackets', () => {
    expect(
      buildFolderPlan(
        { title: 'Album', year: '2024' },
        '{title} ({editionTitle} - {year}) [{source} {editionTitle}]'
      ).folderName
    ).toBe('Album (2024) [WEB]')

    expect(
      buildFolderPlan(
        { title: 'Album' },
        '{title} ({editionTitle} - ) [{editionTitle} / ]'
      ).folderName
    ).toBe('Album')
  })
  it('keeps legacy folder template fields supported', () => {
    const template = '{groupYear} {upc} {encoding} {releaseType}'
    expect(validateReleaseFolderTemplate(template)).toEqual([])
    const plan = buildFilesRenamePlan({
      release: {
        title: 'Geogaddi',
        groupYear: '2002',
        upc: '0801061010126',
        releaseType: 'Album'
      },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: []
        }
      },
      naming: { ...naming, releaseFolderTemplate: template },
      sourceMedia: 'WEB',
      encoding: '24bit Lossless'
    })
    expect(plan.errors).toEqual([])
    expect(plan.folderName).toBe('2002 0801061010126 24bit Lossless Album')
  })
})

describe('effectiveSourceEncoding', () => {
  it('prefers transcode inspection encoding and falls back to fileChecks bit depth', () => {
    expect(effectiveSourceEncoding('Lossless', 24)).toBe('Lossless')
    expect(effectiveSourceEncoding('24bit Lossless', 16)).toBe('24bit Lossless')
    expect(effectiveSourceEncoding(undefined, 24)).toBe('24bit Lossless')
    expect(effectiveSourceEncoding(undefined, 16)).toBe('Lossless')
    expect(effectiveSourceEncoding(undefined, 0)).toBeUndefined()
    expect(effectiveSourceEncoding(undefined, undefined)).toBeUndefined()
  })
})

describe('previewReleaseFolderTemplate', () => {
  it('renders 16-bit, 24-bit, and MP3 V0 previews for valid templates', () => {
    expect(previewReleaseFolderTemplate('{artists} - {title} ({year}) [{source} {format}]')).toEqual({
      flac16: 'Boards of Canada - Geogaddi (2013) [WEB FLAC]',
      flac24: 'Boards of Canada - Geogaddi (2013) [WEB 24bit FLAC]',
      mp3V0: 'Boards of Canada - Geogaddi (2013) [WEB MP3 V0]',
      errors: [],
      warnings: []
    })
  })

  it('renders {hiRes} on 24-bit only and keeps {format} as FLAC when {hiRes} is used', () => {
    expect(
      previewReleaseFolderTemplate('{artists} - {title} ({year}) [{source}-{format}] [{hiRes}]')
    ).toEqual({
      flac16: 'Boards of Canada - Geogaddi (2013) [WEB-FLAC]',
      flac24: 'Boards of Canada - Geogaddi (2013) [WEB-FLAC] [24-96]',
      mp3V0: 'Boards of Canada - Geogaddi (2013) [WEB-MP3 V0]',
      errors: [],
      warnings: []
    })

    const base = {
      release: { artists: [{ name: 'Artist' }], title: 'Album', year: '2024' },
      files: {
        original: {},
        apply: {
          phase: 'idle' as const,
          onDiskModified: false,
          stripEmbeddedCoverArt: true,
          renameReleaseFolder: true,
          renameTrackFiles: true,
          currentFolderName: 'old',
          files: []
        }
      },
      naming: {
        ...naming,
        releaseFolderTemplate: '{artists} - {title} ({year}) [{source}-{format}] [{hiRes}]'
      },
      sourceMedia: 'WEB' as const,
      encoding: '24bit Lossless' as const
    }

    expect(
      buildFilesRenamePlan({
        ...base,
        audio: { highestBitDepth: 24, highestSampleRate: 44100, mixedSampleRate: false }
      }).folderName
    ).toBe('Artist - Album (2024) [WEB-FLAC] [24-44.1]')

    const mixed = buildFilesRenamePlan({
      ...base,
      audio: { highestBitDepth: 24, highestSampleRate: 96000, mixedSampleRate: true }
    }).folderName
    expect(mixed).toBe('Artist - Album (2024) [WEB-FLAC] [24bit]')
    expect(projectDownconvertFolderName(mixed, 16, null)).toBe('Artist - Album (2024) [WEB-FLAC]')
    expect(projectDownconvertFolderName(mixed, 24, 48)).toBe('Artist - Album (2024) [WEB-FLAC] [24-48]')
    expect(projectMp3FolderName(mixed, 'V0')).toBe('Artist - Album (2024) [WEB-MP3 V0]')
  })

  it('includes double-brace warnings alongside rendered previews', () => {
    const preview = previewReleaseFolderTemplate('{artists} - {title} {{catNoOrUpc}}')
    expect(preview.flac16).toBe('Boards of Canada - Geogaddi {catNoOrUpc}')
    expect(preview.warnings).toEqual([
      '{catNoOrUpc} is inside double braces and will print literally. Use {{{catNoOrUpc}}} to put the field inside literal braces.'
    ])
    expect(preview.errors).toEqual([])
  })

  it('returns blank previews when the template is invalid or empty', () => {
    expect(previewReleaseFolderTemplate('')).toEqual({
      flac16: '',
      flac24: '',
      mp3V0: '',
      errors: [],
      warnings: []
    })
    expect(previewReleaseFolderTemplate('{artists} - {CatNo}')).toEqual({
      flac16: '',
      flac24: '',
      mp3V0: '',
      errors: ['Unknown template field {CatNo}. Use {catNo}.'],
      warnings: []
    })
  })
})

describe('names gravlax keeps', () => {
  function keptPlan(
    paths: string[],
    tracks: Release['tracks'],
    options: { folder?: string; others?: string[]; renameTrackFiles?: boolean } = {}
  ) {
    const files = paths.map((path, index) => ({ id: String(index), currentPath: path }))
    return buildFilesRenamePlan({
      release: { title: 'Album', tracks },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: options.renameTrackFiles ?? false,
          currentFolderName: options.folder ?? 'Artist - Album (2024)',
          files,
          payloadPaths: [
            ...files.map((file) => ({ ...file, kind: 'file' as const, originalPath: file.currentPath })),
            ...(options.others ?? []).map((path) => ({ id: path, kind: 'file' as const, currentPath: path, originalPath: path }))
          ]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless',
      writeTags: false
    })
  }
  const two = [{ trackNumber: '1', title: 'One' }, { trackNumber: '2', title: 'Two' }]
  const hint = ' Turn on Rename FLAC tracks to edit it.'

  it('passes names that follow the rules', () => {
    const plan = keptPlan(['01 - One.flac', '02 - Two.flac'], two, { others: ['cover.jpg'] })
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toEqual([])
  })

  it.each([
    ['Art: Front.jpg', 'Art: Front.jpg: Name contains a character which is not allowed.'],
    ['Art `Front`.jpg', 'Art `Front`.jpg: Name contains a character which is not allowed.'],
    [' cover.jpg', ' cover.jpg: Name cannot start with a space.'],
    ['Scans Back/back.jpg', 'Scans Back: Name contains a space other than a plain space.']
  ])('blocks the kept name %j', (other, error) => {
    expect(keptPlan(['01 - One.flac', '02 - Two.flac'], two, { others: [other] }).errors)
      .toEqual([`${error}${hint}`])
  })

  it('blocks a kept name while track renaming is on, without the hint', () => {
    const plan = keptPlan(['a.flac'], [{ trackNumber: '1', title: 'One' }], {
      others: ['Art: Front.jpg'],
      renameTrackFiles: true
    })
    expect(plan.errors).toEqual(['Art: Front.jpg: Name contains a character which is not allowed.'])
  })

  it('blocks a kept release folder name', () => {
    expect(keptPlan(['01 - One.flac', '02 - Two.flac'], two, { folder: ' Album' }).errors).toEqual([
      'Release folder: Name cannot start with a space. Turn on Rename release folder to edit it.'
    ])
  })

  it('replaces a backtick in generated names and blocks one in a typed name', () => {
    const generated = buildTrackPlan({ title: 'Album', tracks: [{ trackNumber: '1', title: 'Don`t' }] })
    expect(generated.files[0]?.targetFilename).toBe('01. Don_t.flac')
    expect(generated.errors).toEqual([])
    const typed = buildFilesRenamePlan({
      release: { title: 'Album', tracks: [{ trackNumber: '1', title: 'One' }] },
      files: {
        original: {},
        apply: {
          phase: 'idle',
          onDiskModified: false,
          stripEmbeddedCoverArt: false,
          renameReleaseFolder: false,
          renameTrackFiles: true,
          currentFolderName: 'Album',
          files: [{ id: '0', currentPath: '0.flac', filenameOverride: 'Don`t' }]
        }
      },
      naming,
      sourceMedia: 'WEB',
      encoding: 'Lossless'
    })
    expect(typed.errors).toEqual(['Don`t.flac: Name contains a character which is not allowed.'])
  })

  it.each([
    [['01track.flac', '02track.flac'], two, ['01track.flac: The name lacks the title.', '02track.flac: The name lacks the title.']],
    [['One.flac', 'Two.flac'], two, ['One.flac: The name lacks the track number.', 'Two.flac: The name lacks the track number.']],
    [['01 - One.FLAC', '02 - Two.flac'], two, ['01 - One.FLAC: Use a lowercase .flac extension.']],
    [['1 - One.flac', '103 - Two.flac'], [{ trackNumber: '1', title: 'One' }, { trackNumber: '3', title: 'Two' }], []],
    [
      ['01 - A Very Long Title Cut Sh.flac', '02 - Two.flac'],
      [{ trackNumber: '1', title: 'A Very Long Title Cut Short' }, { trackNumber: '2', title: 'Two (feat. Guest)' }],
      []
    ],
    [
      Array.from({ length: 10 }, (_, index) => `${index + 1} - x.flac`),
      Array.from({ length: 10 }, (_, index) => ({ trackNumber: String(index + 1), title: 'x' })),
      ['Names do not sort in play order: 10 - x.flac comes before 2 - x.flac.']
    ],
    [
      ['CD1/01 - One.flac', 'CD1/01 - Two.flac'],
      [{ discNumber: '1', trackNumber: '1', title: 'One' }, { discNumber: '2', trackNumber: '1', title: 'Two' }],
      ['CD1: Tracks from different discs share a number. Number them on, or give each disc its own folder.']
    ],
    [
      ['1 01 - One.flac', '2 01 - Two.flac'],
      [{ discNumber: '1', trackNumber: '1', title: 'One' }, { discNumber: '2', trackNumber: '1', title: 'Two' }],
      []
    ],
    [
      ['CD1/01 - One.flac', 'CD2/01 - Two.flac'],
      [{ discNumber: '1', trackNumber: '1', title: 'One' }, { discNumber: '2', trackNumber: '1', title: 'Two' }],
      []
    ]
  ])('warns about the kept track names %j', (paths, tracks, warnings) => {
    expect(keptPlan(paths, tracks).warnings).toEqual(warnings)
  })

  it('warns when the kept folder name lacks the album title', () => {
    expect(keptPlan(['01 - One.flac', '02 - Two.flac'], two, { folder: 'Artist (2024)' }).warnings)
      .toEqual(['The release folder name lacks the album title.'])
  })
})

describe('various artists track file template', () => {
  it('includes the track artist when the album has no single main artist', () => {
    const plan = buildTrackPlan({
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'A' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'B' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. A - One.flac',
      '02. B - Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('includes the track artist when the album is credited to Various Artists', () => {
    const plan = buildTrackPlan({
      artists: [{ name: 'Various Artists', role: 'main' }],
      albumArtist: 'Various Artists',
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'A' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'B' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. A - One.flac',
      '02. B - Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('includes the track artist when the album has four main artists', () => {
    const plan = buildTrackPlan({
      artists: [
        { name: 'A', role: 'main' },
        { name: 'B', role: 'main' },
        { name: 'C', role: 'main' },
        { name: 'D', role: 'main' }
      ],
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'A' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'B' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. A - One.flac',
      '02. B - Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('keeps the track file template when the album has one main artist', () => {
    const plan = buildTrackPlan({
      artists: [{ name: 'Arno', role: 'main' }, { name: 'Jane Birkin', role: 'guest' }],
      albumArtist: 'Arno',
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'Arno' }, { name: 'Jane Birkin' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'Arno' }, { name: 'Stephan Eicher' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. One.flac',
      '02. Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('keeps the single-artist template when every track has the same main artists', () => {
    const plan = buildTrackPlan({
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'A' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'A' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. One.flac',
      '02. Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('does not switch when only guest artists differ', () => {
    const plan = buildTrackPlan({
      tracks: [
        { trackNumber: '1', title: 'One', artists: [{ name: 'A' }, { name: 'X', role: 'guest' }] },
        { trackNumber: '2', title: 'Two', artists: [{ name: 'A' }, { name: 'Y', role: 'guest' }] }
      ]
    })
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. One.flac',
      '02. Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })

  it('uses the track file template when the various-artists template is off', () => {
    const plan = buildTrackPlan(
      {
        tracks: [
          { trackNumber: '1', title: 'One', artists: [{ name: 'A' }] },
          { trackNumber: '2', title: 'Two', artists: [{ name: 'B' }] }
        ]
      },
      { useVariousArtistsTrackFileTemplate: false }
    )
    expect(plan.files.map((file) => file.targetFilename)).toEqual([
      '01. One.flac',
      '02. Two.flac'
    ])
    expect(plan.errors).toEqual([])
  })
})

describe('isMultiDisc', () => {
  it('is true only when a track carries a disc above one', () => {
    expect(isMultiDisc(['1', '1'])).toBe(false)
    expect(isMultiDisc(['1', '2'])).toBe(true)
    // Reads the leading integer, so these all resolve to disc one.
    expect(isMultiDisc(['1/1'])).toBe(false)
    expect(isMultiDisc(['01', ''])).toBe(false)
    expect(isMultiDisc([undefined, ''])).toBe(false)
  })
})

describe('transcode folder naming', () => {
  const options: TranscodeOption[] = [
    {
      id: 'downconvert-16-44100',
      name: '16bit 44.1 kHz',
      action: 'downconvert',
      targetBitDepth: 16,
      targetSampleRate: 44100,
      outputFolderName: 'Artist - Album [FLAC]'
    },
    {
      id: 'transcode-V0',
      name: 'MP3 V0',
      action: 'transcode',
      bitrate: 'V0',
      outputFolderName: 'Artist - Album [MP3 V0]'
    },
    {
      id: 'transcode-320',
      name: 'MP3 320',
      action: 'transcode',
      bitrate: '320',
      outputFolderName: 'Artist - Album [MP3 320]'
    }
  ]

  it('uses the default folder name unless overridden and trims manual overrides', () => {
    expect(effectiveTranscodeFolderName(options[1]!)).toBe('Artist - Album [MP3 V0]')
    expect(
      effectiveTranscodeFolderName(options[1]!, { 'transcode-V0': '  Custom V0  ' })
    ).toBe('Custom V0')
  })

  it('validates characters, source collisions, cross-option collisions, and path limits', () => {
    expect(
      validateTranscodeFolderNames({
        sourceFolderName: 'Artist - Album [24-96 FLAC]',
        options,
        selectedOptionIds: ['transcode-V0'],
        overrides: { 'transcode-V0': 'Bad:Name' },
        payloadRelativePaths: ['01. Track.flac']
      })
    ).toEqual({
      'transcode-V0': ['Name contains a character which is not allowed.']
    })

    expect(
      validateTranscodeFolderNames({
        sourceFolderName: 'Artist - Album [24-96 FLAC]',
        options,
        selectedOptionIds: ['transcode-V0'],
        overrides: { 'transcode-V0': 'artist - album [24-96 flac]' },
        payloadRelativePaths: ['01. Track.flac']
      })
    ).toEqual({
      'transcode-V0': ['Folder name matches the source release folder.']
    })

    expect(
      validateTranscodeFolderNames({
        sourceFolderName: 'Artist - Album [24-96 FLAC]',
        options,
        selectedOptionIds: ['transcode-V0', 'transcode-320'],
        overrides: {
          'transcode-V0': 'Artist - Album [MP3]',
          'transcode-320': 'artist - album [mp3]'
        },
        payloadRelativePaths: ['01. Track.flac']
      })
    ).toEqual({
      'transcode-V0': ['Two selected transcodes would use the same folder name.'],
      'transcode-320': ['Two selected transcodes would use the same folder name.']
    })

    const longName = 'A'.repeat(165)
    expect(
      validateTranscodeFolderNames({
        sourceFolderName: 'Artist - Album [24-96 FLAC]',
        options,
        selectedOptionIds: ['downconvert-16-44100', 'transcode-V0'],
        overrides: {
          'downconvert-16-44100': longName,
          'transcode-V0': `${longName}X`
        },
        // 165 + 1 + 15 = 181 for .flac, 166 + 1 + 14 = 181 for .mp3
        payloadRelativePaths: ['01. 123456.flac']
      })
    ).toEqual({
      'downconvert-16-44100': ['01. 123456.flac: Path would be 181 characters; the limit is 180.'],
      'transcode-V0': ['01. 123456.mp3: Path would be 181 characters; the limit is 180.']
    })
  })

  it('ignores overrides on unselected options', () => {
    expect(
      validateTranscodeFolderNames({
        sourceFolderName: 'Artist - Album [24-96 FLAC]',
        options,
        selectedOptionIds: ['transcode-V0'],
        overrides: { 'transcode-320': 'Bad:Name' },
        payloadRelativePaths: ['01. Track.flac']
      })
    ).toEqual({})
  })
})
