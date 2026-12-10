import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { resetTrackerClients } from '@main/core/tools/trackers/gazelle'
import type { Config } from '@shared/types/config'
import {
  groupSearchRequest,
  mapBrowseResults,
  mapTorrentGroupDetail,
  resolveGroupSearchTrackerIds,
  searchTrackerGroups,
  suggestionKey
} from '../groupSearch'

afterEach(() => {
  resetTrackerClients()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function trackerSearchConfig(): Config {
  const cfg = defaultConfig()
  cfg.trackers.redacted = {
    enabled: true,
    siteUrl: 'redacted.example',
    announceUrl: 'announce.example',
    apiKey: 'red-api-key',
    sessionCookie: '',
    coverImageHost: ''
  }
  cfg.trackers.orpheus = {
    enabled: true,
    siteUrl: 'orpheus.example',
    announceUrl: 'announce.example',
    apiKey: 'ops-api-key',
    sessionCookie: '',
    coverImageHost: ''
  }
  return cfg
}

interface BrowseCall {
  hostname: string
  searchstr: string
}

function stubTrackerSearchFetch(
  onBrowse: (call: BrowseCall) => unknown[]
): BrowseCall[] {
  const browseCalls: BrowseCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input)
      const action = url.searchParams.get('action')
      let payload: unknown
      if (action === 'endpoint') {
        payload = { status: 'failure', error: 'unknown' }
      } else if (action === 'index') {
        payload = { status: 'success', response: { authkey: 'a', passkey: 'p' } }
      } else if (action === 'browse') {
        const call = {
          hostname: url.hostname,
          searchstr: url.searchParams.get('searchstr') ?? ''
        }
        browseCalls.push(call)
        payload = { status: 'success', response: { results: onBrowse(call) } }
      } else {
        payload = { status: 'failure', error: `unexpected action ${action}` }
      }
      return {
        status: 200,
        ok: true,
        url: input,
        text: async () => JSON.stringify(payload),
        headers: {
          get: (name: string) =>
            name.toLowerCase() === 'content-type' ? 'application/json' : null,
          getSetCookie: () => []
        }
      }
    })
  )
  return browseCalls
}

describe('group search destinations', () => {
  it('never falls back to enabled trackers when selection is empty', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted.enabled = true
    cfg.trackers.orpheus.enabled = true
    expect(resolveGroupSearchTrackerIds({ selectedTrackerIds: [] }, cfg)).toEqual([])
    expect(resolveGroupSearchTrackerIds({ selectedTrackerIds: ['orpheus'] }, cfg)).toEqual(['orpheus'])
  })
})

describe('mapBrowseResults', () => {
  it('maps browse payload into suggestions and skips bad rows', () => {
    const results = mapBrowseResults('redacted', 'https://redacted.example/', {
      results: [
        {
          groupId: 10,
          artist: 'Artist &amp; Co',
          groupName: 'Album',
          groupYear: 2020,
          releaseType: 'Album',
          tags: ['rock', 'indie']
        },
        {
          groupId: 'bad'
        },
        {
          groupId: 11,
          artists: [{ name: 'A' }, { name: 'B' }],
          groupName: 'EP',
          releaseType: 5,
          tags: []
        }
      ]
    })

    expect(results).toEqual([
      {
        trackerId: 'redacted',
        groupId: 10,
        artist: 'Artist & Co',
        groupName: 'Album',
        year: 2020,
        releaseType: 'Album',
        tags: ['rock', 'indie'],
        url: 'https://redacted.example/torrents.php?id=10'
      },
      {
        trackerId: 'redacted',
        groupId: 11,
        artist: 'A & B',
        groupName: 'EP',
        year: undefined,
        releaseType: '5',
        tags: [],
        url: 'https://redacted.example/torrents.php?id=11'
      }
    ])
  })
})

describe('mapTorrentGroupDetail', () => {
  it('maps torrentgroup payload torrents', () => {
    const detail = mapTorrentGroupDetail('orpheus', 'https://orpheus.example', 5, {
      group: {
        name: 'Album',
        year: 2019,
        releaseType: 1,
        musicInfo: { artists: [{ name: 'Artist' }] }
      },
      torrents: [
        {
          media: 'WEB',
          format: 'FLAC',
          encoding: 'Lossless',
          remasterYear: 2019,
          remasterTitle: '',
          remasterRecordLabel: 'Label',
          remasterCatalogueNumber: 'CAT',
          size: 1024
        }
      ]
    })

    expect(detail.trackerId).toBe('orpheus')
    expect(detail.groupId).toBe(5)
    expect(detail.artist).toBe('Artist')
    expect(detail.groupName).toBe('Album')
    expect(detail.url).toBe('https://orpheus.example/torrents.php?id=5')
    expect(detail.torrents).toHaveLength(1)
    expect(detail.torrents[0]?.media).toBe('WEB')
    expect(detail.torrents[0]?.remasterRecordLabel).toBe('Label')
  })
})

describe('suggestionKey', () => {
  it('scopes by tracker and group id', () => {
    expect(
      suggestionKey({
        trackerId: 'redacted',
        groupId: 1,
        artist: '',
        groupName: '',
        tags: [],
        url: ''
      })
    ).toBe('redacted:1')
  })
})

describe('searchTrackerGroups accent fallback', () => {
  it('builds primary NFC queries and Latin-stripped fallback queries', () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['orpheus'],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Bantu Mixtape, Vol. 1'
      },
      cfg
    )

    expect(request.trackerIds).toEqual(['orpheus'])
    expect(request.queryStrings).toEqual(['Yamê Bantu Mixtape Vol 1'])
    expect(request.fallbackQueryStrings).toEqual(['Yame Bantu Mixtape Vol 1'])
    expect(request.normalizedTitle).toBe('bantu mixtape vol 1')
  })

  it('skips fallback queries when primary queries return an exact title match', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['orpheus'],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Bantu Mixtape, Vol. 1'
      },
      cfg
    )
    const calls = stubTrackerSearchFetch(({ searchstr }) =>
      searchstr === 'Yamê Bantu Mixtape Vol 1'
        ? [
            {
              groupId: 101,
              artist: 'Yamê',
              groupName: 'Bantu Mixtape, Vol. 1',
              groupYear: 2020,
              releaseType: 'Mixtape',
              tags: ['hip.hop']
            }
          ]
        : []
    )

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([{ hostname: 'orpheus.example', searchstr: 'Yamê Bantu Mixtape Vol 1' }])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual(['Yamê Bantu Mixtape Vol 1'])
    expect(snapshot.queriesByTracker).toEqual({
      orpheus: ['Yamê Bantu Mixtape Vol 1']
    })
    expect(snapshot.results.map((result) => result.groupId)).toEqual([101])
  })

  it('runs fallback queries when primary returns only an unrelated group and merges results', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['orpheus'],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Bantu Mixtape, Vol. 1'
      },
      cfg
    )
    const calls = stubTrackerSearchFetch(({ searchstr }) => {
      if (searchstr === 'Yamê Bantu Mixtape Vol 1') {
        return [
          {
            groupId: 1222125,
            artist: 'Yamê',
            groupName: 'Bantu Mixtape, Vol. 2',
            groupYear: 2020,
            releaseType: 'Mixtape',
            tags: ['hip.hop']
          }
        ]
      }
      if (searchstr === 'Yame Bantu Mixtape Vol 1') {
        return [
          {
            groupId: 202,
            artist: 'Yame',
            groupName: 'Bantu Mixtape, Vol. 1',
            groupYear: 2020,
            releaseType: 'Mixtape',
            tags: ['hip.hop']
          }
        ]
      }
      return []
    })

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([
      { hostname: 'orpheus.example', searchstr: 'Yamê Bantu Mixtape Vol 1' },
      { hostname: 'orpheus.example', searchstr: 'Yame Bantu Mixtape Vol 1' }
    ])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual([
      'Yamê Bantu Mixtape Vol 1',
      'Yame Bantu Mixtape Vol 1'
    ])
    expect(snapshot.queriesByTracker).toEqual({
      orpheus: ['Yamê Bantu Mixtape Vol 1', 'Yame Bantu Mixtape Vol 1']
    })
    expect(snapshot.results.map((result) => result.groupId)).toEqual([1222125, 202])
  })

  it('runs fallback queries when primary queries return zero results', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['orpheus'],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Bantu Mixtape, Vol. 1'
      },
      cfg
    )
    const calls = stubTrackerSearchFetch(({ searchstr }) =>
      searchstr === 'Yame Bantu Mixtape Vol 1'
        ? [
            {
              groupId: 202,
              artist: 'Yame',
              groupName: 'Bantu Mixtape, Vol. 1',
              groupYear: 2020,
              releaseType: 'Mixtape',
              tags: ['hip.hop']
            }
          ]
        : []
    )

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([
      { hostname: 'orpheus.example', searchstr: 'Yamê Bantu Mixtape Vol 1' },
      { hostname: 'orpheus.example', searchstr: 'Yame Bantu Mixtape Vol 1' }
    ])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual([
      'Yamê Bantu Mixtape Vol 1',
      'Yame Bantu Mixtape Vol 1'
    ])
    expect(snapshot.queriesByTracker).toEqual({
      orpheus: ['Yamê Bantu Mixtape Vol 1', 'Yame Bantu Mixtape Vol 1']
    })
    expect(snapshot.results.map((result) => result.groupId)).toEqual([202])
  })

  it('decides fallback per tracker independently', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['redacted', 'orpheus'],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Album'
      },
      cfg
    )
    const calls = stubTrackerSearchFetch(({ hostname, searchstr }) => {
      if (hostname === 'redacted.example' && searchstr === 'Yamê Album') {
        return [
          {
            groupId: 301,
            artist: 'Yamê',
            groupName: 'Album',
            groupYear: 2020,
            releaseType: 'Album',
            tags: []
          }
        ]
      }
      if (hostname === 'orpheus.example' && searchstr === 'Yame Album') {
        return [
          {
            groupId: 302,
            artist: 'Yame',
            groupName: 'Album',
            groupYear: 2020,
            releaseType: 'Album',
            tags: []
          }
        ]
      }
      return []
    })

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([
      { hostname: 'redacted.example', searchstr: 'Yamê Album' },
      { hostname: 'orpheus.example', searchstr: 'Yamê Album' },
      { hostname: 'orpheus.example', searchstr: 'Yame Album' }
    ])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual(['Yamê Album', 'Yame Album'])
    expect(snapshot.queriesByTracker).toEqual({
      redacted: ['Yamê Album'],
      orpheus: ['Yamê Album', 'Yame Album']
    })
    expect(snapshot.results.map((result) => `${result.trackerId}:${result.groupId}`)).toEqual([
      'redacted:301',
      'orpheus:302'
    ])
  })

  it('returns empty queryStrings when trackerIds is empty', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: [],
        artists: [{ name: 'Yamê', importance: 1 }],
        title: 'Album'
      },
      cfg
    )
    const calls = stubTrackerSearchFetch(() => [])

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual([])
    expect(snapshot.results).toEqual([])
  })

  it('sends no extra requests when fallbackQueryStrings is empty', async () => {
    const cfg = trackerSearchConfig()
    const request = groupSearchRequest(
      {
        selectedTrackerIds: ['orpheus'],
        artists: [{ name: 'Artist', importance: 1 }],
        title: 'ガばパ'
      },
      cfg
    )
    expect(request.fallbackQueryStrings).toEqual([])
    const calls = stubTrackerSearchFetch(() => [])

    const snapshot = await searchTrackerGroups(cfg, request)

    expect(calls).toEqual([{ hostname: 'orpheus.example', searchstr: 'Artist ガばパ' }])
    expect(snapshot.status).toBe('done')
    expect(snapshot.queryStrings).toEqual(['Artist ガばパ'])
    expect(snapshot.queriesByTracker).toEqual({
      orpheus: ['Artist ガばパ']
    })
    expect(snapshot.results).toEqual([])
  })
})
