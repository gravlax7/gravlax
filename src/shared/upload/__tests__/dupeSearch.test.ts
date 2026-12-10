import { describe, expect, it } from 'vitest'
import {
  buildAccentFallbackQueries,
  buildDupeSearchStrings,
  buildQueryStrings,
  cleanTrackerQuery,
  groupSearchFingerprint,
  normalizeTitleForMatch,
  parseTorrentPageRef,
  stripLatinAccents
} from '../dupeSearch'

describe('buildQueryStrings', () => {
  it('uses title only for empty, VA, or >3 artists', () => {
    expect(buildQueryStrings([], 'Album')).toEqual(['Album'])
    expect(buildQueryStrings(['A', 'B', 'C', 'D'], 'Album')).toEqual(['Album'])
  })

  it('joins single artist and title', () => {
    expect(buildQueryStrings(['Artist'], 'Album')).toEqual(['Artist Album'])
  })

  it('builds one deduped string per artist for 2–3 mains, ignoring blank entries', () => {
    expect(buildQueryStrings(['A', 'B', 'a', '  '], 'Album')).toEqual(['A Album', 'B Album'])
  })

  it('returns empty array for blank titles', () => {
    expect(buildQueryStrings(['Artist'], '   ')).toEqual([])
  })
})

describe('cleanTrackerQuery', () => {
  it('normalizes to NFC and turns tracker separators into spaces', () => {
    expect(cleanTrackerQuery('Yame\u0302 / Bantu-Mixtape, Vol. 1\\Deluxe')).toBe(
      'Yamê Bantu Mixtape Vol 1 Deluxe'
    )
  })

  it('strips trailing dots on words while keeping acronyms, initials, versions, and ellipses', () => {
    expect(cleanTrackerQuery('Bantu Mixtape, Vol. 1')).toBe('Bantu Mixtape Vol 1')
    expect(cleanTrackerQuery('Dr. Dre')).toBe('Dr Dre')
    expect(cleanTrackerQuery('Wait...')).toBe('Wait')
    expect(cleanTrackerQuery('Album (Vol.)')).toBe('Album (Vol)')
    expect(cleanTrackerQuery('R.E.M. U.S.A. F.K.A.')).toBe('R.E.M. U.S.A. F.K.A.')
    expect(cleanTrackerQuery('J. Cole')).toBe('J. Cole')
    expect(cleanTrackerQuery('Hits Vol.2 2.0 ...')).toBe('Hits Vol.2 2.0 ...')
  })
})

describe('buildDupeSearchStrings', () => {
  it('builds artist title search strings', () => {
    expect(
      buildDupeSearchStrings({
        artists: [{ name: 'Artist', importance: 1 }],
        title: 'Album'
      })
    ).toEqual(['Artist Album'])
  })

  it('preserves words and markers without regex mangling', () => {
    expect(
      buildDupeSearchStrings({
        artists: [{ name: 'Artist', importance: 1 }],
        title: 'Deep Single Ladies (Deluxe Edition) (feat. Guest)'
      })
    ).toEqual(['Artist Deep Single Ladies (Deluxe Edition) (feat Guest)'])

    expect(
      buildDupeSearchStrings({
        artists: [{ name: 'Artist', importance: 1 }],
        title: 'A-Side / B-Side'
      })
    ).toEqual(['Artist A Side B Side'])
  })

  it('preserves NFC accents in primary search strings', () => {
    const strings = buildDupeSearchStrings({
      artists: [{ name: 'Beyoncé', importance: 1 }],
      title: 'Album'
    })
    expect(strings).toEqual(['Beyoncé Album'])
  })

  it('cleans separators, trailing dots, and NFD input while building fallback queries', () => {
    const primary = buildDupeSearchStrings({
      artists: [{ name: 'Yame\u0302', importance: 1 }],
      title: 'Bantu Mixtape, Vol. 1'
    })
    expect(primary).toEqual(['Yamê Bantu Mixtape Vol 1'])
    expect(buildAccentFallbackQueries(primary)).toEqual(['Yame Bantu Mixtape Vol 1'])
  })

  it('returns empty query list for punctuation-only titles with or without artists', () => {
    expect(
      buildDupeSearchStrings({
        artists: [],
        title: '--- / ,,,'
      })
    ).toEqual([])
    expect(
      buildDupeSearchStrings({
        artists: [{ name: 'Artist', importance: 1 }],
        title: '--- / ,,,'
      })
    ).toEqual([])
  })

  it('drops artists for Various Artists or more than 3 main artists', () => {
    expect(
      buildDupeSearchStrings({
        artists: [{ name: 'Various Artists', importance: 1 }],
        title: 'Compilation'
      })
    ).toEqual(['Compilation'])

    expect(
      buildDupeSearchStrings({
        artists: [
          { name: 'A', importance: 1 },
          { name: 'B', importance: 1 },
          { name: 'C', importance: 1 },
          { name: 'D', importance: 1 }
        ],
        title: 'Collab'
      })
    ).toEqual(['Collab'])
  })
})

describe('normalizeTitleForMatch', () => {
  it('normalizes accents, separators, and trailing word dots for title comparison', () => {
    expect(normalizeTitleForMatch('Bantu Mixtape, Vol. 1')).toBe('bantu mixtape vol 1')
    expect(normalizeTitleForMatch('Bantu Mixtape Vol 1')).toBe('bantu mixtape vol 1')
    expect(normalizeTitleForMatch('Café, Vol. 1')).toBe('cafe vol 1')
    expect(normalizeTitleForMatch('Bantu Mixtape, Vol. 2')).not.toBe(
      normalizeTitleForMatch('Bantu Mixtape, Vol. 1')
    )
  })
})

describe('stripLatinAccents', () => {
  it('strips Latin diacritics including stacked marks and NFD input', () => {
    expect(stripLatinAccents('café')).toBe('cafe')
    expect(stripLatinAccents('Yame\u0302')).toBe('Yame')
    expect(stripLatinAccents('Việt Nam')).toBe('Viet Nam')
    expect(stripLatinAccents('Tôkyô ガール')).toBe('Tokyo ガール')
  })

  it('preserves non-Latin scripts as NFC without corrupting combining characters', () => {
    expect(stripLatinAccents('ガばパ')).toBe('ガばパ')
    expect(stripLatinAccents('한글')).toBe('한글')
    expect(stripLatinAccents('Чайковский ёжик')).toBe('Чайковский ёжик')
    expect(stripLatinAccents('אביב גפן')).toBe('אביב גפן')
  })
})

describe('buildAccentFallbackQueries', () => {
  it('returns empty array for ASCII or non-Latin queries', () => {
    expect(buildAccentFallbackQueries(['Artist Album'])).toEqual([])
    expect(buildAccentFallbackQueries(['ガばパ 한글 Чайковский ёжик'])).toEqual([])
  })

  it('skips variants already present in primary queries and keeps only changed entries', () => {
    expect(buildAccentFallbackQueries(['Yamê Album', 'Yame Album'])).toEqual([])
    expect(buildAccentFallbackQueries(['Yamê Album', 'Stromae Album'])).toEqual(['Yame Album'])
  })
})

describe('groupSearchFingerprint', () => {
  it('changes when trackers or title change', () => {
    const base = groupSearchFingerprint({
      artists: [{ name: 'A', importance: 1 }],
      title: 'T',
      trackerIds: ['redacted']
    })
    expect(
      groupSearchFingerprint({
        artists: [{ name: 'A', importance: 1 }],
        title: 'T2',
        trackerIds: ['redacted']
      })
    ).not.toBe(base)
    expect(
      groupSearchFingerprint({
        artists: [{ name: 'A', importance: 1 }],
        title: 'T',
        trackerIds: ['orpheus']
      })
    ).not.toBe(base)
  })

  it('normalizes NFD and NFC forms to the same fingerprint', () => {
    expect(
      groupSearchFingerprint({
        artists: [{ name: 'Yame\u0302', importance: 1 }],
        title: 'Cafe\u0301',
        trackerIds: ['orpheus']
      })
    ).toBe(
      groupSearchFingerprint({
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Café',
        trackerIds: ['orpheus']
      })
    )
  })
})

describe('parseTorrentPageRef', () => {
  it('parses bare group ids', () => {
    expect(parseTorrentPageRef('42')).toEqual({ groupId: 42 })
  })

  it('parses group and torrent urls', () => {
    expect(parseTorrentPageRef('https://tracker.example/torrents.php?id=99')).toEqual({
      groupId: 99
    })
    expect(parseTorrentPageRef('https://tracker.example/torrents.php?torrentid=7')).toEqual({
      torrentId: 7
    })
  })

  it('returns null for junk', () => {
    expect(parseTorrentPageRef('not-a-url')).toBeNull()
  })
})
