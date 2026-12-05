import { describe, expect, it } from 'vitest'
import { defaultConfig } from '@main/core/config/defaults'
import { canEnableRedactedImageHost } from '@shared/config/trackers'
import { preflightTracker } from '@shared/upload/validation'
import { keepSecrets, markSecrets, unmarkSecrets } from '@shared/config/secrets'

const saved = () => {
  const cfg = defaultConfig()
  cfg.trackers.redacted.apiKey = 'real-key'
  cfg.trackers.redacted.sessionCookie = 'real-cookie'
  cfg.trackers.redacted.enabled = true
  cfg.trackers.redacted.siteUrl = 'https://site.example'
  return cfg
}

describe('markSecrets', () => {
  it('lets checks see a saved secret the UI got blank', () => {
    const blank = defaultConfig()
    const fields = ['trackers.redacted.apiKey', 'trackers.redacted.sessionCookie']
    expect(preflightTracker(blank, 'redacted')).not.toBeNull()
    expect(preflightTracker(markSecrets(blank, fields), 'redacted')).toBeNull()
  })

  it('is never saved: keepSecrets keeps the real value', () => {
    const marked = markSecrets(defaultConfig(), ['trackers.redacted.apiKey'])
    expect(keepSecrets(marked, saved()).trackers.redacted.apiKey).toBe('real-key')
  })

  it('leaves typed values alone and unmarks back to blank', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted.apiKey = 'typed'
    const marked = markSecrets(cfg, ['trackers.redacted.apiKey', 'trackers.redacted.sessionCookie'])
    expect(marked.trackers.redacted.apiKey).toBe('typed')
    const unmarked = unmarkSecrets(marked)
    expect(unmarked.trackers.redacted.apiKey).toBe('typed')
    expect(unmarked.trackers.redacted.sessionCookie).toBe('')
  })

  it('feeds choices that need a key, such as the RED image host', () => {
    const blank = saved()
    blank.trackers.redacted.apiKey = ''
    blank.trackers.redacted.sessionCookie = ''
    expect(canEnableRedactedImageHost(markSecrets(blank, ['trackers.redacted.apiKey']))).toBe(
      canEnableRedactedImageHost(saved())
    )
  })
})
