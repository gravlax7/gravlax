import { describe, expect, it } from 'vitest'
import {
  defaultConfig,
  fieldBoolValue,
  fieldValue,
  resetSection,
  setFieldBool,
  setFieldString,
  validate
} from '@main/core/config'
import { mergeLoadedConfig } from '@main/core/config/store'
import { DEFAULT_ALBUM_TEMPLATE } from '@shared/upload/albumDescription'
import { DEFAULT_RELEASE_TEMPLATE, DEFAULT_TRANSCODE_TEMPLATE } from '@shared/upload/releaseDescription'

describe('config', () => {
  it('default includes every section with expected values', () => {
    const cfg = defaultConfig()
    expect(cfg.naming.releaseFolderTemplate).not.toBe('')
    expect(cfg.naming.trackFileTemplate).not.toBe('')
    expect(cfg.naming.useVariousArtistsTrackFileTemplate).toBe(true)
    expect(cfg.naming.variousArtistsTrackFileTemplate).toBe('{trackNumber}. {artist} - {title}')
    expect(cfg.descriptions.albumTemplate).toBe(DEFAULT_ALBUM_TEMPLATE)
    expect(cfg.descriptions.releaseTemplate).toBe(DEFAULT_RELEASE_TEMPLATE)
    expect(cfg.descriptions.transcodeTemplate).toBe(DEFAULT_TRANSCODE_TEMPLATE)
    expect(cfg.tools).toEqual({
      sox: '',
      flac: '',
      metaflac: '',
      lame: ''
    })
    expect(cfg.appearance.theme).toBe('system')
    expect(cfg.directories.workspace).toBe('')
    expect(cfg.workflow.confirmBeforeWrites).toBe(true)
    expect(cfg.workflow.useUpcAsCatNo).toBe(true)
    expect(cfg.workflow.autoRepairFlacIntegrity).toBe(false)
    expect(cfg.workflow.keepExistingTagsByDefault).toBe(false)
    expect(cfg.workflow.openGroupsAfterUpload).toBe(false)
    expect(cfg.workflow.skipTranscode).toBe(false)
    expect(cfg.workflow.torrentPieceSize).toBe('Auto')
    expect(cfg.metadataProviders.requestTimeoutSeconds).toBe(10)
    expect(cfg.metadataProviders.musicBrainz.enabled).toBe(true)
    expect(cfg.metadataProviders.deezer.enabled).toBe(true)
    expect(cfg.metadataProviders.bandcamp.enabled).toBe(true)
    expect(cfg.metadataProviders.discogs).toEqual({ enabled: false, token: '' })
    expect(cfg.imageHosts.catbox).toEqual({ enabled: true })
    expect(cfg.torrentClient.allowInsecureHTTP).toBe(false)
    expect(cfg.torrentClient.useApiKey).toBe(false)
    expect(cfg.torrentClient.apiKey).toBe('')
    expect(cfg.spectral.defaultSpectralIds).toBe('Random')
    expect(cfg.spectral.defaultSpectralIdsForLossyMasters).toBe('All')
    expect(cfg.cleanup.deleteOriginalFolder).toBe(false)
    expect(cfg.cleanup.deleteTemporaryFiles).toBe(false)
    expect(cfg.cleanup.deleteSpectralsAfterUpload).toBe(false)
    expect(cfg.cleanup.archiveDirectory).toBe('')
  })

  it('resetSection restores defaults for one section', () => {
    let cfg = defaultConfig()
    cfg = {
      ...cfg,
      directories: { ...cfg.directories, source: '/tmp', workspace: '/tmp/workspace' }
    }
    cfg = resetSection(cfg, 'directories')
    expect(cfg.directories.source).toBe('')
    expect(cfg.directories.workspace).toBe('/tmp/workspace')
  })

  it('loads, normalizes, and resets tool overrides without breaking old configs', () => {
    const old = mergeLoadedConfig({ directories: { source: '/music' } })
    expect(old.tools).toEqual(defaultConfig().tools)
    expect(old.directories.workspace).toBe('')

    const loaded = mergeLoadedConfig({
      tools: { sox: '  /opt/tools/sox  ', mp3val: '/old/mp3val', unknown: '/bad' }
    })
    expect(loaded.tools.sox).toBe('/opt/tools/sox')
    expect(loaded.tools).not.toHaveProperty('mp3val')
    expect(loaded.tools).not.toHaveProperty('unknown')

    loaded.tools.sox = '/custom/sox'
    expect(resetSection(loaded, 'tools').tools).toEqual(defaultConfig().tools)
  })

  it('loads and updates automatic FLAC repair without enabling it for old configs', () => {
    expect(mergeLoadedConfig({ workflow: {} }).workflow.autoRepairFlacIntegrity).toBe(false)
    const loaded = mergeLoadedConfig({ workflow: { autoRepairFlacIntegrity: true } })
    expect(loaded.workflow.autoRepairFlacIntegrity).toBe(true)
    const changed = setFieldBool(defaultConfig(), 'workflow', 'autoRepairFlacIntegrity', true)
    expect(fieldBoolValue(changed, 'workflow', 'autoRepairFlacIntegrity')).toBe(true)
  })

  it('loads, updates, and resets the existing-tag default without enabling it for old configs', () => {
    expect(mergeLoadedConfig({ workflow: {} }).workflow.keepExistingTagsByDefault).toBe(false)
    const loaded = mergeLoadedConfig({ workflow: { keepExistingTagsByDefault: true } })
    expect(loaded.workflow.keepExistingTagsByDefault).toBe(true)
    const changed = setFieldBool(defaultConfig(), 'workflow', 'keepExistingTagsByDefault', true)
    expect(fieldBoolValue(changed, 'workflow', 'keepExistingTagsByDefault')).toBe(true)
    expect(
      mergeLoadedConfig({ workflow: { openGroupsAfterUpload: true } }).workflow.openGroupsAfterUpload
    ).toBe(true)
    expect(
      fieldBoolValue(
        setFieldBool(defaultConfig(), 'workflow', 'openGroupsAfterUpload', true),
        'workflow',
        'openGroupsAfterUpload'
      )
    ).toBe(true)
    expect(mergeLoadedConfig({ workflow: { skipTranscode: true } }).workflow.skipTranscode).toBe(true)
    expect(
      fieldBoolValue(
        setFieldBool(defaultConfig(), 'workflow', 'skipTranscode', true),
        'workflow',
        'skipTranscode'
      )
    ).toBe(true)
    expect(mergeLoadedConfig({ workflow: { torrentPieceSize: '4 MiB' } }).workflow.torrentPieceSize).toBe('4 MiB')
    expect(mergeLoadedConfig({ workflow: { torrentPieceSize: '32 MiB' } }).workflow.torrentPieceSize).toBe('Auto')
    expect(
      fieldValue(
        setFieldString(defaultConfig(), 'workflow', 'torrentPieceSize', '1 MiB'),
        'workflow',
        'torrentPieceSize'
      )
    ).toBe('1 MiB')
    expect(resetSection(changed, 'workflow').workflow.keepExistingTagsByDefault).toBe(false)
  })

  it.each(['aurora', 'plum'])('replaces retired %s theme settings', (theme) => {
    const cfg = mergeLoadedConfig({ appearance: { theme } })
    expect(cfg.appearance.theme).toBe('system')
  })

  it('adds the enabled catbox default when loading an older config', () => {
    const cfg = mergeLoadedConfig({
      imageHosts: { imgbb: { enabled: true, apiKey: 'key' } }
    })
    expect(cfg.imageHosts.imgbb).toEqual({ enabled: true, apiKey: 'key' })
    expect(cfg.imageHosts.catbox).toEqual({ enabled: true })
  })

  it('keeps catbox disabled when a saved config turns it off', () => {
    const cfg = mergeLoadedConfig({ imageHosts: { catbox: { enabled: false } } })
    expect(cfg.imageHosts.catbox).toEqual({ enabled: false })
  })

  it('reads and updates the catbox settings toggle', () => {
    const cfg = setFieldBool(defaultConfig(), 'imageHosts', 'catbox.enabled', false)
    expect(fieldBoolValue(cfg, 'imageHosts', 'catbox.enabled')).toBe(false)
  })

  it('requires configured tool overrides to be absolute clean paths', () => {
    const cfg = defaultConfig()
    cfg.tools.sox = 'relative/sox'
    expect(validate(cfg)).toContainEqual({
      section: 'tools',
      field: 'sox',
      message: 'executable path must be an absolute, clean path'
    })

    cfg.tools.sox = '~/bin/sox'
    expect(validate(cfg).some((issue) => issue.section === 'tools')).toBe(false)
  })

  it('drops retired naming settings when loading config', () => {
    const cfg = mergeLoadedConfig({
      naming: {
        releaseFolderTemplate: '{title}',
        replaceSpacesWith: '_'
      }
    })
    expect(cfg.naming.releaseFolderTemplate).toBe('{title}')
    expect(cfg.naming.variousArtistsTrackFileTemplate).toBe('{trackNumber}. {artist} - {title}')
    expect(cfg.naming.useVariousArtistsTrackFileTemplate).toBe(true)
    expect(cfg.naming).not.toHaveProperty('replaceSpacesWith')
  })

  it('loads, updates, and resets the various-artists filename toggle', () => {
    expect(mergeLoadedConfig({ naming: {} }).naming.useVariousArtistsTrackFileTemplate).toBe(true)
    const loaded = mergeLoadedConfig({ naming: { useVariousArtistsTrackFileTemplate: false } })
    expect(loaded.naming.useVariousArtistsTrackFileTemplate).toBe(false)
    const changed = setFieldBool(defaultConfig(), 'naming', 'useVariousArtistsTrackFileTemplate', false)
    expect(fieldBoolValue(changed, 'naming', 'useVariousArtistsTrackFileTemplate')).toBe(false)
    expect(resetSection(changed, 'naming').naming.useVariousArtistsTrackFileTemplate).toBe(true)
  })

  it('carries a chosen built-in description template over to the editable one', () => {
    const ops = mergeLoadedConfig({ naming: { albumDescriptionTemplateId: 'ops' } })
    expect(ops.descriptions.albumTemplate).toContain('[b]Label / Cat#:[/b]')
    expect(ops.descriptions.albumTemplate).not.toContain('country')
    expect(ops.naming).not.toHaveProperty('albumDescriptionTemplateId')

    const peachfuzz = mergeLoadedConfig({ naming: { albumDescriptionTemplateId: 'peachfuzz' } })
    expect(peachfuzz.descriptions.albumTemplate).toBe(DEFAULT_ALBUM_TEMPLATE)

    const custom = mergeLoadedConfig({
      naming: { albumDescriptionTemplateId: 'ops' },
      descriptions: { albumTemplate: 'mine' }
    })
    expect(custom.descriptions).toEqual({
      albumTemplate: 'mine',
      releaseTemplate: DEFAULT_RELEASE_TEMPLATE,
      transcodeTemplate: DEFAULT_TRANSCODE_TEMPLATE,
      includeFooter: true
    })

    const partial = mergeLoadedConfig({ descriptions: { releaseTemplate: 'rel', includeFooter: false } })
    expect(partial.descriptions).toEqual({
      albumTemplate: DEFAULT_ALBUM_TEMPLATE,
      releaseTemplate: 'rel',
      transcodeTemplate: DEFAULT_TRANSCODE_TEMPLATE,
      includeFooter: false
    })
  })

  it('keeps every former built-in description template valid', () => {
    for (const id of ['bbcode', 'plain', 'minimal', 'ops']) {
      const cfg = mergeLoadedConfig({ naming: { albumDescriptionTemplateId: id } })
      expect(validate(cfg).filter((issue) => issue.section === 'descriptions')).toEqual([])
    }
  })

  it('blocks saving broken album, release, or transcode templates', () => {
    const cfg = defaultConfig()
    cfg.descriptions.albumTemplate = '{{ artist }} - {{ album }}{% if year %}'
    cfg.descriptions.releaseTemplate = '[b]{{ spectrals }}'
    cfg.descriptions.transcodeTemplate = '{{ source_torrent }}{% if format %}'
    const issues = validate(cfg).filter((issue) => issue.section === 'descriptions')
    const messages = issues.map((issue) => issue.message)
    expect(messages).toContain('{% if %} is never closed with {% endif %}.')
    expect(messages.some((m) => m.startsWith('The tracklist is missing'))).toBe(true)
    expect(issues).toContainEqual({
      section: 'descriptions',
      field: 'releaseTemplate',
      message: '[b] is never closed with [/b].'
    })
    expect(issues).toContainEqual({
      section: 'descriptions',
      field: 'transcodeTemplate',
      message: '{% if %} is never closed with {% endif %}.'
    })
    expect(resetSection(cfg, 'descriptions').descriptions).toEqual({
      albumTemplate: DEFAULT_ALBUM_TEMPLATE,
      releaseTemplate: DEFAULT_RELEASE_TEMPLATE,
      transcodeTemplate: DEFAULT_TRANSCODE_TEMPLATE,
      includeFooter: true
    })
  })

  it('does not require the various-artists template when the toggle is off', () => {
    const cfg = defaultConfig()
    cfg.naming.useVariousArtistsTrackFileTemplate = false
    cfg.naming.variousArtistsTrackFileTemplate = ''
    expect(validate(cfg).some((issue) => issue.field === 'variousArtistsTrackFileTemplate')).toBe(false)
  })

  it('drops the retired temporary directory setting when loading config', () => {
    const cfg = mergeLoadedConfig({
      cleanup: {
        deleteTemporaryFiles: false,
        temporaryDirectory: '/tmp/gravlax'
      }
    })
    expect(cfg.cleanup.deleteTemporaryFiles).toBe(false)
    expect(cfg.cleanup).not.toHaveProperty('temporaryDirectory')
  })

  it('keeps an existing workspace cleanup choice after the default changes', () => {
    const cfg = mergeLoadedConfig({ cleanup: { deleteTemporaryFiles: true } })
    expect(cfg.cleanup.deleteTemporaryFiles).toBe(true)
    expect(cfg.cleanup.deleteOriginalFolder).toBe(false)
  })

  it('reads and updates the original-folder delete toggle', () => {
    const cfg = setFieldBool(defaultConfig(), 'cleanup', 'deleteOriginalFolder', true)
    expect(fieldBoolValue(cfg, 'cleanup', 'deleteOriginalFolder')).toBe(true)
  })

  it('loads and updates the archive folder as a local path', () => {
    const loaded = mergeLoadedConfig({ cleanup: { archiveDirectory: '  /Music/Archive/  ' } })
    expect(loaded.cleanup.archiveDirectory).toBe('/Music/Archive')

    const next = setFieldString(defaultConfig(), 'cleanup', 'archiveDirectory', '/Other/Archive/')
    expect(fieldValue(next, 'cleanup', 'archiveDirectory')).toBe('/Other/Archive')
  })

  it('requires the archive folder to be an absolute clean path', () => {
    const cfg = defaultConfig()
    cfg.cleanup.archiveDirectory = 'relative/archive'
    expect(validate(cfg)).toContainEqual({
      section: 'cleanup',
      field: 'archiveDirectory',
      message: 'archive folder must be an absolute, clean path'
    })
  })

  it('requires a clean workspace path that does not overlap saved folders', () => {
    const cfg = defaultConfig()
    cfg.directories.workspace = 'relative/workspace'
    expect(validate(cfg)).toContainEqual({
      section: 'directories',
      field: 'workspace',
      message: 'workspace folder must be an absolute, clean path'
    })

    cfg.directories.workspace = '/Music/Workspace'
    cfg.directories.source = '/Music'
    expect(validate(cfg)).toContainEqual({
      section: 'directories',
      field: 'workspace',
      message: 'workspace folder must not contain or be inside another configured folder'
    })
  })

  it('drops the retired spectral compression setting when loading config', () => {
    const cfg = mergeLoadedConfig({ spectral: { compress: true } })
    expect(cfg.spectral).not.toHaveProperty('compress')
  })

  it('drops retired workflow settings when loading config', () => {
    const cfg = mergeLoadedConfig({
      workflow: {
        confirmBeforeWrites: false,
        confirmBeforeNetworkActions: false,
        autoSaveMetadata: true,
        showAdvancedSettings: true,
        startInLastDirectory: true
      }
    })
    expect(cfg.workflow.confirmBeforeWrites).toBe(false)
    expect(cfg.workflow).not.toHaveProperty('confirmBeforeNetworkActions')
    expect(cfg.workflow).not.toHaveProperty('autoSaveMetadata')
    expect(cfg.workflow).not.toHaveProperty('showAdvancedSettings')
    expect(cfg.workflow).not.toHaveProperty('startInLastDirectory')
  })

  it('validate catches required fields', () => {
    let cfg = defaultConfig()
    cfg = {
      ...cfg,
      trackers: {
        ...cfg.trackers,
        redacted: { ...cfg.trackers.redacted, enabled: true, siteUrl: '', announceUrl: '' }
      },
      naming: { ...cfg.naming, releaseFolderTemplate: '' }
    }
    const issues = validate(cfg)
    expect(issues.some((i) => i.field === 'redacted.siteUrl')).toBe(true)
    expect(issues.some((i) => i.field === 'redacted.announceUrl')).toBe(true)
    expect(issues.some((i) => i.field === 'redacted.apiKey')).toBe(true)
    expect(issues.some((i) => i.field === 'releaseFolderTemplate')).toBe(true)
  })

  it('validate requires a category under automatic torrent management', () => {
    const cfg = defaultConfig()
    cfg.torrentClient.enabled = true
    cfg.torrentClient.url = 'http://127.0.0.1:8080'
    cfg.torrentClient.useAutoTMM = true

    // Without a category, ATM silently falls back to qBittorrent's default.
    expect(validate(cfg).some((i) => i.field === 'category')).toBe(true)

    cfg.torrentClient.category = 'music'
    cfg.torrentClient.savePath = 'dirty/../unused'
    expect(validate(cfg).some((i) => i.field === 'category')).toBe(false)
    // savePath is unused under ATM, so it is neither required nor validated there.
    expect(validate(cfg).some((i) => i.field === 'savePath')).toBe(false)
  })

  it('allows qBittorrent HTTP on a private LAN only after opt-in', () => {
    const cfg = defaultConfig()
    cfg.torrentClient.url = 'http://192.168.1.20:8080'
    expect(validate(cfg)).toContainEqual({
      section: 'torrentClient',
      field: 'url',
      message: 'WebUI URL must use HTTPS, use HTTP on localhost, or allow HTTP on a private LAN'
    })

    cfg.torrentClient.allowInsecureHTTP = true
    expect(validate(cfg).some((issue) => issue.field === 'url')).toBe(false)

    cfg.torrentClient.url = 'http://203.0.113.2:8080'
    expect(validate(cfg).some((issue) => issue.field === 'url')).toBe(true)

    cfg.torrentClient.url = 'https://192.168.1.20:8080'
    expect(validate(cfg).some((issue) => issue.field === 'url')).toBe(false)

    cfg.torrentClient.url = 'http://[::1]:8080'
    expect(validate(cfg).some((issue) => issue.field === 'url')).toBe(false)
  })

  it('loads and updates the trusted LAN HTTP setting', () => {
    expect(mergeLoadedConfig({ torrentClient: {} }).torrentClient.allowInsecureHTTP).toBe(false)
    const loaded = mergeLoadedConfig({ torrentClient: { allowInsecureHTTP: true } })
    expect(loaded.torrentClient.allowInsecureHTTP).toBe(true)
    const changed = setFieldBool(defaultConfig(), 'torrentClient', 'allowInsecureHTTP', true)
    expect(fieldBoolValue(changed, 'torrentClient', 'allowInsecureHTTP')).toBe(true)
  })

  it('loads, updates, validates, and resets qBittorrent API key settings', () => {
    const old = mergeLoadedConfig({ torrentClient: { username: 'admin' } })
    expect(old.torrentClient.useApiKey).toBe(false)
    expect(old.torrentClient.apiKey).toBe('')

    const loaded = mergeLoadedConfig({
      torrentClient: { useApiKey: true, apiKey: 'qbt_saved' }
    })
    expect(loaded.torrentClient.useApiKey).toBe(true)
    expect(loaded.torrentClient.apiKey).toBe('qbt_saved')

    let cfg = setFieldBool(defaultConfig(), 'torrentClient', 'useApiKey', true)
    cfg = setFieldString(cfg, 'torrentClient', 'apiKey', 'qbt_updated')
    expect(fieldBoolValue(cfg, 'torrentClient', 'useApiKey')).toBe(true)
    expect(fieldValue(cfg, 'torrentClient', 'apiKey')).toBe('qbt_updated')

    cfg.torrentClient.enabled = true
    cfg.torrentClient.url = 'http://127.0.0.1:8080'
    cfg.transfer.enabled = true
    cfg.torrentClient.apiKey = '  '
    expect(validate(cfg)).toContainEqual({
      section: 'torrentClient',
      field: 'apiKey',
      message: 'API key is required when qBittorrent API key authentication is on'
    })

    cfg.torrentClient.apiKey = 'not-format-checked'
    expect(validate(cfg).some((issue) => issue.field === 'apiKey')).toBe(false)
    expect(resetSection(cfg, 'torrentClient').torrentClient).toEqual(defaultConfig().torrentClient)
  })

  it('loads, updates, and validates qBittorrent basic auth', () => {
    const loaded = mergeLoadedConfig({
      torrentClient: { basicAuthUsername: 'box', basicAuthPassword: 'pw' }
    })
    expect(loaded.torrentClient.basicAuthUsername).toBe('box')
    expect(loaded.torrentClient.basicAuthPassword).toBe('pw')

    let cfg = setFieldString(defaultConfig(), 'torrentClient', 'basicAuthUsername', 'box')
    cfg = setFieldString(cfg, 'torrentClient', 'basicAuthPassword', 'pw')
    expect(fieldValue(cfg, 'torrentClient', 'basicAuthUsername')).toBe('box')
    expect(fieldValue(cfg, 'torrentClient', 'basicAuthPassword')).toBe('pw')

    cfg.torrentClient.enabled = true
    cfg.torrentClient.url = 'http://127.0.0.1:8080'
    cfg.transfer.enabled = true
    expect(validate(cfg).some((issue) => issue.field === 'useApiKey')).toBe(false)

    // Stored basic auth is ignored when API key authentication is enabled.
    cfg.torrentClient.useApiKey = true
    cfg.torrentClient.apiKey = 'qbt_key'
    expect(validate(cfg).some((issue) => issue.section === 'torrentClient')).toBe(false)
  })

  it('validate requires a save path only when there is no seedbox to fall back to', () => {
    const cfg = defaultConfig()
    cfg.torrentClient.enabled = true
    cfg.torrentClient.url = 'http://127.0.0.1:8080'
    cfg.torrentClient.useAutoTMM = false

    expect(validate(cfg).some((i) => i.field === 'savePath')).toBe(true)

    // A seedbox remote path is a valid fallback, so an empty savePath is fine.
    cfg.transfer.enabled = true
    expect(validate(cfg).some((i) => i.field === 'savePath')).toBe(false)

    cfg.transfer.enabled = false
    cfg.torrentClient.savePath = '/seed/music'
    expect(validate(cfg).some((i) => i.field === 'savePath')).toBe(false)
  })

  it('keeps SSH agent authentication opt-in for existing seedboxes', () => {
    const cfg = mergeLoadedConfig({ transfer: { username: 'test' } })
    expect(cfg.transfer.useAgent).toBe(false)
    const changed = setFieldBool(cfg, 'transfer', 'useAgent', true)
    expect(fieldBoolValue(changed, 'transfer', 'useAgent')).toBe(true)
    expect(mergeLoadedConfig(changed).transfer.useAgent).toBe(true)
  })

  it('requires saved seedbox credentials only when the SSH agent is disabled', () => {
    const cfg = defaultConfig()
    cfg.transfer.enabled = true
    expect(validate(cfg).some((i) => i.section === 'transfer' && i.field === 'password')).toBe(true)
    cfg.transfer.useAgent = true
    expect(validate(cfg).some((i) => i.section === 'transfer' && i.field === 'password')).toBe(false)
  })

  it('does not apply local path rules to the seedbox remote path', () => {
    const cfg = defaultConfig()
    cfg.transfer.enabled = true
    cfg.transfer.host = 'seedbox.example.com'
    cfg.transfer.username = 'uploader'
    cfg.transfer.password = 'secret'
    cfg.transfer.remotePath = '/home/uploader/../seed'

    expect(validate(cfg).some((i) => i.field === 'remotePath')).toBe(false)
  })

  it('validate accepts enabled tracker with defaults and credentials', () => {
    let cfg = defaultConfig()
    cfg = {
      ...cfg,
      trackers: {
        ...cfg.trackers,
        redacted: {
          ...cfg.trackers.redacted,
          enabled: true,
          apiKey: 'key',
          siteUrl: 'redacted.example',
          announceUrl: 'announce.example'
        }
      }
    }
    const issues = validate(cfg)
    expect(issues.some((i) => i.section === 'trackers')).toBe(false)
  })

  it('requires canonical hosts for enabled trackers', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      apiKey: 'key',
      siteUrl: 'http://example.test',
      announceUrl: 'announce.example'
    }

    expect(validate(cfg)).toContainEqual({
      section: 'trackers',
      field: 'redacted.siteUrl',
      message: 'Redacted site host is invalid'
    })
  })

  it('rejects an invalid host even while its tracker is disabled', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted.siteUrl = 'ftp://example.test'
    expect(validate(cfg)).toContainEqual({
      section: 'trackers',
      field: 'redacted.siteUrl',
      message: 'Redacted site host is invalid'
    })
  })

  it('normalizes pasted tracker URLs when a host field is updated', () => {
    const cfg = setFieldString(
      defaultConfig(),
      'trackers',
      'redacted.announceUrl',
      '  https://Announce.Example/private-passkey/announce  '
    )
    expect(cfg.trackers.redacted.announceUrl).toBe('announce.example')
  })

  it('loads legacy metadata provider keys and restores Discogs settings', () => {
    const cfg = mergeLoadedConfig({
      metadataProviders: {
        musicBrainzEnabled: true,
        deezer: { enabled: true },
        discogsEnabled: true,
        discogsToken: 'secret',
        discogs: { enabled: true, token: 'secret' }
      }
    })
    expect(cfg.metadataProviders.musicBrainz.enabled).toBe(true)
    expect(cfg.metadataProviders.deezer.enabled).toBe(true)
    expect(cfg.metadataProviders.discogs).toEqual({ enabled: true, token: 'secret' })
  })

  it('reads, updates, and validates Discogs settings', () => {
    let cfg = setFieldString(defaultConfig(), 'metadataProviders', 'discogs.token', 'secret')
    cfg = setFieldBool(cfg, 'metadataProviders', 'discogs.enabled', true)
    expect(fieldValue(cfg, 'metadataProviders', 'discogs.token')).toBe('secret')
    expect(fieldBoolValue(cfg, 'metadataProviders', 'discogs.enabled')).toBe(true)
    expect(validate(cfg).some((issue) => issue.field === 'discogs.token')).toBe(false)

    cfg.metadataProviders.discogs.token = '  '
    expect(validate(cfg)).toContainEqual({
      section: 'metadataProviders',
      field: 'discogs.token',
      message: 'Discogs token is required when Discogs is enabled'
    })
  })

  it('loads legacy flat trackers into nested shape', () => {
    const cfg = mergeLoadedConfig({
      trackers: {
        enabled: true,
        defaultTracker: 'ops',
        apiKey: 'ops-key',
        sessionCookie: 'ops-session'
      }
    })
    expect(cfg.trackers.orpheus.enabled).toBe(true)
    expect(cfg.trackers.orpheus.apiKey).toBe('ops-key')
    expect(cfg.trackers.orpheus.sessionCookie).toBe('ops-session')
    expect(cfg.trackers.redacted.enabled).toBe(false)
  })

  it('drops passkeys from saved tracker settings', () => {
    const cfg = mergeLoadedConfig({
      trackers: {
        redacted: { apiKey: 'red-key', passkey: 'old-red-passkey' },
        orpheus: { apiKey: 'ops-key', passkey: 'old-ops-passkey' }
      }
    })

    expect(cfg.trackers.redacted.apiKey).toBe('red-key')
    expect(cfg.trackers.orpheus.apiKey).toBe('ops-key')
    expect(cfg.trackers.redacted).not.toHaveProperty('passkey')
    expect(cfg.trackers.orpheus).not.toHaveProperty('passkey')
  })

  it('loads legacy torrentClients into torrentClient shape', () => {
    const cfg = mergeLoadedConfig({
      torrentClients: {
        enabled: true,
        apiURL: 'http://127.0.0.1:8080',
        username: 'admin',
        password: 'secret',
        startPaused: true
      }
    })
    expect(cfg.torrentClient.enabled).toBe(true)
    expect(cfg.torrentClient.url).toBe('http://127.0.0.1:8080')
    expect(cfg.torrentClient.username).toBe('admin')
    expect(cfg.torrentClient.password).toBe('secret')
    expect(cfg.torrentClient.startPaused).toBe(true)
    expect(cfg).not.toHaveProperty('torrentClients')
  })

  it('clears spectral image hosts that do not support spectral upload', () => {
    const cfg = mergeLoadedConfig({
      spectral: { imageHost: 'thesungod' }
    })
    expect(cfg.spectral.imageHost).toBe('')
  })

  it('rejects thesungod as spectral image host even when enabled', () => {
    let cfg = defaultConfig()
    cfg = {
      ...cfg,
      imageHosts: {
        thesungod: { enabled: true, apiKey: 'key' },
        imgbb: { enabled: true, apiKey: 'key' },
        catbox: { enabled: false },
        ptscreens: { enabled: false, apiKey: '' }
      },
      spectral: { ...cfg.spectral, imageHost: 'thesungod' }
    }
    const issues = validate(cfg)
    expect(issues.some((i) => i.section === 'spectral' && i.field === 'imageHost')).toBe(true)
  })

  it('accepts catbox as a spectral image host when enabled', () => {
    const cfg = defaultConfig()
    cfg.imageHosts.catbox.enabled = true
    cfg.spectral.imageHost = 'catbox'
    const issues = validate(cfg)
    expect(issues.some((i) => i.section === 'spectral' && i.field === 'imageHost')).toBe(false)
  })

  it('rejects a redacted cover host when the tracker is not configured', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted.coverImageHost = 'redacted'
    const issues = validate(cfg)
    expect(
      issues.some((i) => i.section === 'trackers' && i.field === 'redacted.coverImageHost')
    ).toBe(true)
  })

  it('accepts a redacted cover host when the tracker has an API key', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'key',
      coverImageHost: 'redacted'
    }
    const issues = validate(cfg)
    expect(
      issues.some((i) => i.section === 'trackers' && i.field === 'redacted.coverImageHost')
    ).toBe(false)
  })

  it('rejects a redacted cover host when the tracker only has a session cookie', () => {
    const cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      sessionCookie: 'cookie',
      coverImageHost: 'redacted'
    }

    const issues = validate(cfg)
    expect(
      issues.some((issue) => issue.section === 'trackers' && issue.field === 'redacted.coverImageHost')
    ).toBe(true)
  })

  it('accepts redacted cover image host for orpheus', () => {
    let cfg = defaultConfig()
    cfg = {
      ...cfg,
      trackers: {
        ...cfg.trackers,
        redacted: {
          ...cfg.trackers.redacted,
          enabled: true,
          siteUrl: 'redacted.example',
          announceUrl: 'announce.redacted.example',
          apiKey: 'key'
        },
        orpheus: {
          ...cfg.trackers.orpheus,
          enabled: true,
          siteUrl: 'orpheus.example',
          announceUrl: 'announce.orpheus.example',
          apiKey: 'key',
          coverImageHost: 'redacted'
        }
      },
      imageHosts: {
        thesungod: { enabled: true, apiKey: 'key' },
        imgbb: { enabled: false, apiKey: '' },
        catbox: { enabled: false },
        ptscreens: { enabled: false, apiKey: '' }
      }
    }
    const issues = validate(cfg)
    expect(
      issues.some((i) => i.section === 'trackers' && i.field === 'orpheus.coverImageHost')
    ).toBe(false)
  })

  it('clears the redacted cover host when the tracker is turned off', () => {
    let cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'key',
      coverImageHost: 'redacted'
    }
    cfg = setFieldBool(cfg, 'trackers', 'redacted.enabled', false)
    expect(cfg.trackers.redacted.enabled).toBe(false)
    expect(cfg.trackers.redacted.coverImageHost).toBe('')
  })

  it('clears the redacted cover host when the API key is removed', () => {
    let cfg = defaultConfig()
    cfg.trackers.redacted = {
      ...cfg.trackers.redacted,
      enabled: true,
      siteUrl: 'redacted.example',
      announceUrl: 'announce.redacted.example',
      apiKey: 'key',
      coverImageHost: 'redacted'
    }
    cfg = setFieldString(cfg, 'trackers', 'redacted.apiKey', '')
    expect(cfg.trackers.redacted.coverImageHost).toBe('')
  })

  it('keeps the redacted cover host while old tracker URLs await migration', () => {
    const cfg = mergeLoadedConfig({
      trackers: {
        redacted: {
          enabled: true,
          siteUrl: 'https://site.example/torrents.php',
          announceUrl: 'https://announce.example/private-key/announce',
          apiKey: 'key',
          coverImageHost: 'redacted'
        }
      }
    })

    expect(cfg.trackers.redacted.coverImageHost).toBe('redacted')
    expect(cfg.imageHosts).not.toHaveProperty('redacted')
  })

  it('clears invalid cover image hosts when loading config', () => {
    const cfg = mergeLoadedConfig({
      trackers: {
        orpheus: { coverImageHost: 'redacted' }
      },
      imageHosts: {
        thesungod: { enabled: true, apiKey: 'key' },
        imgbb: { enabled: false, apiKey: '' },
        catbox: { enabled: false },
        ptscreens: { enabled: false, apiKey: '' }
      }
    })
    expect(cfg.trackers.orpheus.coverImageHost).toBe('')
  })

  it('drops a stored redacted image host toggle from old configs', () => {
    const cfg = mergeLoadedConfig({
      imageHosts: { redacted: { enabled: true }, catbox: { enabled: false } }
    })
    expect(cfg.imageHosts).toEqual({
      thesungod: { enabled: false, apiKey: '' },
      imgbb: { enabled: false, apiKey: '' },
      catbox: { enabled: false },
      ptscreens: { enabled: false, apiKey: '' }
    })
  })
})
