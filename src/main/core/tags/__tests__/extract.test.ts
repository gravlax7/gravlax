import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { extractAlbumReleaseWithEmbeddedCoverArt, readFLACTags } from '../extract'

const temporaryPaths: string[] = []

afterEach(async () => {
  await Promise.all(temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('extractAlbumReleaseWithEmbeddedCoverArt', () => {
  it('reports no embedded cover art when the FLAC has none', async () => {
    const path = await writeTestFlac(['ALBUM=No Art'], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.title).toBe('No Art')
    expect(result.embeddedCoverArtCount).toBe(0)
  })

  it('counts picture blocks and legacy COVERART values', async () => {
    const path = await writeTestFlac(['ALBUM=With Art', 'COVERART=base64-value'], 2)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.title).toBe('With Art')
    expect(result.embeddedCoverArtCount).toBe(3)
    expect(result.oversizeArtCount).toBe(0)
  })

  it('counts files whose art and padding exceed 1024 KiB', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gravlax-tags-'))
    temporaryPaths.push(directory)
    const padded = join(directory, 'padded.flac')
    await writeFile(padded, Buffer.concat([
      Buffer.from('fLaC'),
      streamInfoBlock(),
      metadataBlock(4, vorbisComments(['TRACKNUMBER=1', 'COVERART=abcd']), false),
      metadataBlock(6, Buffer.alloc(1000), false),
      metadataBlock(1, Buffer.alloc(1024 * 1024 - 1004), true)
    ]))
    await writeFlac(join(directory, 'plain.flac'), ['TRACKNUMBER=2'])

    expect((await readFLACTags(padded)).artAndPaddingBytes).toBe(1024 * 1024)
    expect((await extractAlbumReleaseWithEmbeddedCoverArt(directory)).oversizeArtCount).toBe(0)

    await writeFile(padded, Buffer.concat([
      Buffer.from('fLaC'),
      streamInfoBlock(),
      metadataBlock(4, vorbisComments(['TRACKNUMBER=1']), false),
      metadataBlock(1, Buffer.alloc(1024 * 1024 + 1), true)
    ]))
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(directory)
    expect(result.embeddedCoverArtCount).toBe(0)
    expect(result.oversizeArtCount).toBe(1)
  })

  it('unions mixed genres across a multi-disc album', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'gravlax-tags-'))
    temporaryPaths.push(directory)
    await writeFlac(join(directory, 'cd1.flac'), ['ALBUM=Box', 'DISCNUMBER=1', 'GENRE=Electronic'])
    await writeFlac(join(directory, 'cd2.flac'), ['ALBUM=Box', 'DISCNUMBER=2', 'GENRE=Ambient'])

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(directory)

    expect(result.release.genres).toEqual(['Electronic', 'Ambient'])
    expect(result.release.mixed?.genres).toBe(true)
  })

  it('reads composer and conductor comments without splitting names on separators', async () => {
    const path = await writeTestFlac([
      'ALBUM=Classics',
      'ALBUMARTIST=Orchestra',
      'ARTIST=Orchestra',
      'COMPOSER=Bach, Johann Sebastian',
      'COMPOSER=Earth, Wind & Fire',
      'COMPOSER=Writer One; Writer Two / Writer Three',
      'CONDUCTOR=Maestro'
    ], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Orchestra', role: 'main' },
      { name: 'Bach, Johann Sebastian', role: 'composer' },
      { name: 'Earth, Wind & Fire', role: 'composer' },
      { name: 'Writer One; Writer Two / Writer Three', role: 'composer' },
      { name: 'Maestro', role: 'conductor' }
    ])
    expect(result.release.artists).toContainEqual({
      name: 'Bach, Johann Sebastian',
      role: 'composer'
    })
    expect(result.release.artists).toContainEqual({ name: 'Maestro', role: 'conductor' })
  })

  it.each(['ARTIST', 'ALBUMARTIST'])(
    'preserves names containing ft while reading %s feature credits',
    async (tag) => {
      const path = await writeTestFlac([`${tag}=Soft Collusion ft. Daft Punk`], 0)

      const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

      const artists = [
        { name: 'Soft Collusion', role: 'main' },
        { name: 'Daft Punk', role: 'guest' }
      ]
      expect(result.release.tracks?.[0]?.artists).toEqual(artists)
      expect(result.release.artists).toEqual(artists)
    }
  )

  it('drops a conductor main duplicate when another main remains', async () => {
    const path = await writeTestFlac([
      'ARTIST=Orchestra',
      'ARTIST=Maestro',
      'CONDUCTOR=Maestro'
    ], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Orchestra', role: 'main' },
      { name: 'Maestro', role: 'conductor' }
    ])
  })

  it('keeps main and composer roles for a songwriter collision', async () => {
    const path = await writeTestFlac(['ARTIST=Adele', 'COMPOSER=Adele'], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Adele', role: 'main' },
      { name: 'Adele', role: 'composer' }
    ])
  })

  it('keeps the last main when it is also the conductor', async () => {
    const path = await writeTestFlac(['ARTIST=Maestro', 'CONDUCTOR=Maestro'], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Maestro', role: 'main' },
      { name: 'Maestro', role: 'conductor' }
    ])
  })

  it('keeps album main and matching track composer as separate release credits', async () => {
    const path = await writeTestFlac([
      'ALBUMARTIST=Mozart',
      'ARTIST=Mozart',
      'COMPOSER=Mozart'
    ], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.artists).toEqual([
      { name: 'Mozart', role: 'main' },
      { name: 'Mozart', role: 'composer' }
    ])
  })

  it('marks track-only main artists as release guests when an album artist exists', async () => {
    const path = await writeTestFlac([
      'ALBUMARTIST=Various Artists',
      'ARTIST=Track Artist'
    ], 0)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(path)

    expect(result.release.artists).toEqual([
      { name: 'Various Artists', role: 'main' },
      { name: 'Track Artist', role: 'guest' }
    ])
  })

  it('keeps original and edition dates and falls back to DATE', async () => {
    const withBoth = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['ORIGINALDATE=2018-09-21', 'DATE=2020-05'], 0)
    )
    expect(withBoth.release.groupYear).toBe('2018-09-21')
    expect(withBoth.release.year).toBe('2020-05')

    const dateOnly = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['DATE=2019-01-02'], 0)
    )
    expect(dateOnly.release.groupYear).toBe('2019-01-02')
    expect(dateOnly.release.year).toBe('2019-01-02')

    const yearAlias = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['YEAR=2011'], 0)
    )
    expect(yearAlias.release.year).toBe('2011')
    expect(yearAlias.release.groupYear).toBe('2011')
  })

  it('prefers ALBUMARTISTS over the joined ALBUMARTIST tag', async () => {
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['ALBUMARTISTS=Named', 'ALBUMARTIST=Named, Extra'], 0)
    )
    expect(result.release.artists).toEqual([{ name: 'Named', role: 'main' }])
  })

  it('keeps parentheticals in ALBUM and reads EDITIONTITLE when present', async () => {
    const fromAlbum = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['ALBUM=Rounds (Deluxe Edition)'], 0)
    )
    expect(fromAlbum.release.title).toBe('Rounds (Deluxe Edition)')
    expect(fromAlbum.release.editionTitle).toBe('')

    const tagged = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac(['ALBUM=Rounds', 'EDITIONTITLE=Reissue'], 0)
    )
    expect(tagged.release.title).toBe('Rounds')
    expect(tagged.release.editionTitle).toBe('Reissue')
  })

  it('reads companion artists, extra roles, barcodes, and release type', async () => {
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac([
        'ALBUM=Album',
        'ARTISTS=Main',
        'ARTIST=Main, Maestro (feat. Guest)',
        'COMPOSER=Writer',
        'CONDUCTOR=Maestro',
        'REMIXER=Remixer',
        'DJMIXER=DJ',
        'PRODUCER=Producer',
        'ARRANGER=Arranger',
        'BARCODE=012345678901',
        'RELEASETYPE=Album',
        'URL=https://example.invalid/release'
      ], 0)
    )

    expect(result.release.upc).toBe('012345678901')
    expect(result.release.releaseType).toBe('Album')
    expect(result.release.urls).toEqual(['https://example.invalid/release'])
    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Main', role: 'main' },
      { name: 'Guest', role: 'guest' },
      { name: 'Writer', role: 'composer' },
      { name: 'Maestro', role: 'conductor' },
      { name: 'Remixer', role: 'remixer' },
      { name: 'DJ', role: 'dj/compiler' },
      { name: 'Producer', role: 'producer' },
      { name: 'Arranger', role: 'arranger' }
    ])
  })

  it('extracts guest credits from ARTIST when ARTISTS lists main artists', async () => {
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(
      await writeTestFlac([
        "ALBUM=No Man's Land",
        'ALBUMARTIST=Arma Jackson',
        'ALBUMARTISTS=Arma Jackson',
        'TITLE=Guess What',
        'ARTISTS=Arma Jackson',
        "ARTIST=Arma Jackson, Extra Main (feat. Jok'air)"
      ], 0)
    )

    expect(result.release.tracks?.[0]?.artists).toEqual([
      { name: 'Arma Jackson', role: 'main' },
      { name: "Jok'air", role: 'guest' }
    ])
    expect(result.release.artists).toEqual([
      { name: 'Arma Jackson', role: 'main' },
      { name: "Jok'air", role: 'guest' }
    ])
  })
})

describe('track ordering', () => {
  async function releaseFolder(): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'gravlax-order-'))
    temporaryPaths.push(directory)
    return directory
  }

  it('orders artist-first filenames numerically while keeping credits with each file', async () => {
    const directory = await releaseFolder()
    await writeFlac(join(directory, 'Alice - Ten.flac'), [
      'TRACKNUMBER=10/12', 'TITLE=Ten', 'ARTISTS=Alice', 'ARTISTS=Bob', 'COMPOSER=Writer'
    ], 1)
    await writeFlac(join(directory, 'Zoe - Two.flac'), ['TRACKNUMBER=02/12', 'TITLE=Two', 'ARTIST=Zoe'], 2)

    const result = await extractAlbumReleaseWithEmbeddedCoverArt(directory)

    expect(result.relativePaths).toEqual(['Zoe - Two.flac', 'Alice - Ten.flac'])
    expect(result.release.tracks?.map((track) => track.title)).toEqual(['Two', 'Ten'])
    expect(result.release.tracks?.[1]?.artists).toEqual([
      { name: 'Alice', role: 'main' }, { name: 'Bob', role: 'main' }, { name: 'Writer', role: 'composer' }
    ])
    expect(result.embeddedCoverArtCount).toBe(3)
    expect(result.orderingNotice).toBeUndefined()
    expect((await readFLACTags(join(directory, 'Zoe - Two.flac'))).values.TRACKNUMBER).toEqual(['02/12'])
  })

  it('orders by disc tags before track tags, regardless of folder names', async () => {
    const directory = await releaseFolder()
    await mkdir(join(directory, 'A'), { recursive: true })
    await mkdir(join(directory, 'Z'), { recursive: true })
    await writeFlac(join(directory, 'A', '01.flac'), ['DISCNUMBER=02/2', 'TRACKNUMBER=01'])
    await writeFlac(join(directory, 'Z', '10.flac'), ['DISCNUMBER=01', 'TRACKNUMBER=10'])
    await writeFlac(join(directory, 'Z', '02.flac'), ['DISCNUMBER=1', 'TRACKNUMBER=2'])
    expect((await extractAlbumReleaseWithEmbeddedCoverArt(directory)).relativePaths)
      .toEqual(['Z/02.flac', 'Z/10.flac', 'A/01.flac'])
  })

  it.each([
    ['TRACKNUMBER='], ['TRACKNUMBER=0'], ['TRACKNUMBER=-1'], ['TRACKNUMBER=A1'],
    ['TRACKNUMBER=02'], ['TRACKNUMBER=1', 'DISCNUMBER=0'],
    ['TRACKNUMBER=1', 'DISCNUMBER=2']
  ])('falls back for the whole release when the second file has %j', async (...comments) => {
    const directory = await releaseFolder()
    await writeFlac(join(directory, '2.flac'), ['TRACKNUMBER=2'])
    await writeFlac(join(directory, '10.flac'), comments)
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(directory)
    expect(result.relativePaths).toEqual(['2.flac', '10.flac'])
    expect(result.orderingNotice).toContain('Using filename order')
  })

  it('reads the track total from TOTALTRACKS on a first read only', async () => {
    const directory = await releaseFolder()
    await writeFlac(join(directory, 'A.flac'), ['TRACKNUMBER=1', 'TOTALTRACKS=13'])
    await writeFlac(join(directory, 'B.flac'), ['TRACKNUMBER=2', 'TOTALTRACKS=13'])
    expect((await extractAlbumReleaseWithEmbeddedCoverArt(directory)).completenessNotices)
      .toEqual(['Tags say 13 tracks; the folder has 2.'])
    expect((await extractAlbumReleaseWithEmbeddedCoverArt(directory, ['A.flac', 'B.flac'])).completenessNotices)
      .toBeUndefined()
  })

  it('honors saved paths even when tags suggest a different order', async () => {
    const directory = await releaseFolder()
    await writeFlac(join(directory, 'A.flac'), ['TRACKNUMBER=1', 'TITLE=First'])
    await writeFlac(join(directory, 'Z.flac'), ['TRACKNUMBER=2', 'TITLE=Second'])
    const result = await extractAlbumReleaseWithEmbeddedCoverArt(directory, ['Z.flac', 'A.flac'])
    expect(result.relativePaths).toEqual(['Z.flac', 'A.flac'])
    expect(result.release.tracks?.map((track) => track.title)).toEqual(['Second', 'First'])
    expect(result.orderingNotice).toBeUndefined()
  })

  it.each([['A.flac'], ['A.flac', 'A.flac'], ['A.flac', 'missing.flac'], ['A.flac', 'Z.flac', 'extra.flac']])(
    'rejects an incomplete or invalid saved path list %j', async (...paths) => {
      const directory = await releaseFolder()
      await writeFlac(join(directory, 'A.flac'), ['TRACKNUMBER=1'])
      await writeFlac(join(directory, 'Z.flac'), ['TRACKNUMBER=2'])
      await expect(extractAlbumReleaseWithEmbeddedCoverArt(directory, paths))
        .rejects.toThrow('Saved track paths do not match')
    }
  )
})

async function writeTestFlac(comments: string[], pictureCount: number): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'gravlax-tags-'))
  temporaryPaths.push(directory)
  const path = join(directory, 'track.flac')
  await writeFlac(path, comments, pictureCount)
  return path
}

async function writeFlac(
  path: string,
  comments: string[],
  pictureCount = 0
): Promise<void> {
  const blocks = [streamInfoBlock(), metadataBlock(4, vorbisComments(comments), pictureCount === 0)]
  for (let index = 0; index < pictureCount; index++) {
    blocks.push(metadataBlock(6, Buffer.from([index]), index === pictureCount - 1))
  }
  await writeFile(path, Buffer.concat([Buffer.from('fLaC'), ...blocks]))
}

/** 16-bit stereo at 44.1 kHz. */
function streamInfoBlock(): Buffer {
  const data = Buffer.alloc(34)
  data.set([0x0a, 0xc4, 0x42, 0xf0], 10)
  return metadataBlock(0, data, false)
}

function metadataBlock(type: number, payload: Buffer, last: boolean): Buffer {
  const header = Buffer.alloc(4)
  header[0] = type | (last ? 0x80 : 0)
  header.writeUIntBE(payload.length, 1, 3)
  return Buffer.concat([header, payload])
}

function vorbisComments(comments: string[]): Buffer {
  const vendor = Buffer.from('test')
  const parts = [littleEndian(vendor.length), vendor, littleEndian(comments.length)]
  for (const comment of comments) {
    const bytes = Buffer.from(comment)
    parts.push(littleEndian(bytes.length), bytes)
  }
  return Buffer.concat(parts)
}

function littleEndian(value: number): Buffer {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value)
  return bytes
}
