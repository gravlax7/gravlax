import path from 'node:path'
import type { Config, SectionID, TrackerConfig, ValidationIssue } from '@shared/types/config'
import {
  UPLOAD_TRACKER_IDS,
  trackerName,
  type UploadTrackerId
} from '@shared/trackers'
import { isThemePreference } from '@shared/theme'
import {
  enabledSpectralImageHostOptions,
  isValidCoverImageHost
} from '@shared/config/imageHosts'
import { isSafeQBittorrentURL, isTrackerHost } from '@shared/config/network'
import { albumTemplateErrors } from '@shared/upload/albumDescription'
import { releaseTemplateErrors, transcodeTemplateErrors } from '@shared/upload/releaseDescription'
import { SPECTRAL_SELECTION_OPTIONS } from '@shared/upload/spectralIds'
import { validateMultiDiscFolderTemplate, validateReleaseFolderTemplate, validateTrackFileTemplate } from '@shared/upload/naming'
import { expandPath, normalizePath, pathsOverlap } from './paths'

export function validate(cfg: Config): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const add = (section: SectionID, field: string, message: string): void => {
    issues.push({ section, field, message })
  }

  if (!isThemePreference(cfg.appearance.theme)) {
    add('appearance', 'theme', 'theme is not supported')
  }

  for (const trackerId of UPLOAD_TRACKER_IDS) {
    validateTracker(cfg.trackers[trackerId], trackerId, trackerName(trackerId), add)
  }
  for (const id of UPLOAD_TRACKER_IDS) {
    if (!isValidCoverImageHost(cfg, cfg.trackers[id].coverImageHost)) {
      add(
        'trackers',
        `${id}.coverImageHost`,
        'cover image host must be one of the enabled image hosts'
      )
    }
  }
  for (const [field, value] of Object.entries({
    source: cfg.directories.source,
    torrents: cfg.directories.torrents,
    seeding: cfg.directories.seeding
  })) {
    if (value !== '' && !validCleanPath(value)) {
      add('directories', field, 'directory path must be clean')
    }
  }

  if (cfg.directories.workspace !== '') {
    if (!validAbsoluteCleanPath(cfg.directories.workspace)) {
      add('directories', 'workspace', 'workspace folder must be an absolute, clean path')
    } else {
      const workspace = expandedPath(cfg.directories.workspace)
      const otherDirectories = [
        cfg.directories.source,
        cfg.directories.torrents,
        cfg.directories.seeding,
        cfg.cleanup.archiveDirectory
      ]
      if (
        workspace &&
        otherDirectories.some((value) => {
          const other = expandedPath(value)
          return other !== '' && pathsOverlap(workspace, other)
        })
      ) {
        add(
          'directories',
          'workspace',
          'workspace folder must not contain or be inside another configured folder'
        )
      }
    }
  }

  for (const [field, value] of Object.entries(cfg.tools)) {
    if (value === '') continue
    const normalized = normalizePath(value)
    const { path: expanded, ok } = expandPath(normalized)
    if (!ok || expanded === '' || !path.isAbsolute(expanded) || path.normalize(expanded) !== expanded) {
      add('tools', field, 'executable path must be an absolute, clean path')
    }
  }

  if (cfg.metadataProviders.requestTimeoutSeconds <= 0) {
    add('metadataProviders', 'requestTimeoutSeconds', 'request timeout must be positive')
  }
  if (cfg.metadataProviders.discogs.enabled && cfg.metadataProviders.discogs.token.trim() === '') {
    add(
      'metadataProviders',
      'discogs.token',
      'Discogs token is required when Discogs is enabled'
    )
  }

  if (cfg.imageHosts.thesungod.enabled && cfg.imageHosts.thesungod.apiKey === '') {
    add('imageHosts', 'thesungod.apiKey', 'thesungod API key is required when thesungod is enabled')
  }
  if (cfg.imageHosts.imgbb.enabled && cfg.imageHosts.imgbb.apiKey === '') {
    add('imageHosts', 'imgbb.apiKey', 'imgbb API key is required when imgbb is enabled')
  }
  if (cfg.imageHosts.ptscreens.enabled && cfg.imageHosts.ptscreens.apiKey === '') {
    add('imageHosts', 'ptscreens.apiKey', 'PTScreens API key is required when PTScreens is enabled')
  }

  if (cfg.torrentClient.enabled && cfg.torrentClient.url === '') {
    add('torrentClient', 'url', 'WebUI URL is required when torrent client is enabled')
  }
  if (
    cfg.torrentClient.url !== '' &&
    !isSafeQBittorrentURL(cfg.torrentClient.url, cfg.torrentClient.allowInsecureHTTP)
  ) {
    add(
      'torrentClient',
      'url',
      'WebUI URL must use HTTPS, use HTTP on localhost, or allow HTTP on a private LAN'
    )
  }
  if (cfg.torrentClient.enabled) {
    if (cfg.torrentClient.useApiKey && cfg.torrentClient.apiKey.trim() === '') {
      add(
        'torrentClient',
        'apiKey',
        'API key is required when qBittorrent API key authentication is on'
      )
    }
    if (cfg.torrentClient.useAutoTMM) {
      // Without a category ATM falls back to qBittorrent's global default save
      // path, which silently puts the torrent somewhere the release is not.
      if (cfg.torrentClient.category === '') {
        add(
          'torrentClient',
          'category',
          'category is required when automatic torrent management is on, otherwise qBittorrent uses its default save path'
        )
      }
    } else if (cfg.torrentClient.savePath === '' && !cfg.transfer.enabled) {
      // With a seedbox the save path may be left empty to reuse remotePath.
      add(
        'torrentClient',
        'savePath',
        'save path is required when automatic torrent management is off and no seedbox is configured'
      )
    }
  }
  if (
    !cfg.torrentClient.useAutoTMM &&
    cfg.torrentClient.savePath !== '' &&
    !validCleanPath(cfg.torrentClient.savePath)
  ) {
    add('torrentClient', 'savePath', 'save path must be a clean path')
  }

  if (cfg.transfer.enabled) {
    if (cfg.transfer.host === '') {
      add('transfer', 'host', 'SFTP host is required when seedbox is enabled')
    }
    if (cfg.transfer.port <= 0 || cfg.transfer.port > 65535) {
      add('transfer', 'port', 'SFTP port must be between 1 and 65535')
    }
    if (cfg.transfer.username === '') {
      add('transfer', 'username', 'username is required when seedbox is enabled')
    }
    if (!cfg.transfer.useAgent && cfg.transfer.password === '' && !cfg.transfer.privateKeyPath.trim()) {
      add('transfer', 'password', 'Use an SSH agent, password or private key')
    }
    if (cfg.transfer.remotePath === '') {
      add('transfer', 'remotePath', 'remote path is required when seedbox is enabled')
    }
  }
  if (!cfg.transfer.useAgent && cfg.transfer.privateKeyPath !== '' && !validCleanPath(cfg.transfer.privateKeyPath)) {
    add('transfer', 'privateKeyPath', 'path value must be clean')
  }

  for (const message of albumTemplateErrors(cfg.descriptions.albumTemplate)) {
    add('descriptions', 'albumTemplate', message)
  }
  for (const message of releaseTemplateErrors(cfg.descriptions.releaseTemplate)) {
    add('descriptions', 'releaseTemplate', message)
  }
  for (const message of transcodeTemplateErrors(cfg.descriptions.transcodeTemplate)) {
    add('descriptions', 'transcodeTemplate', message)
  }
  if (cfg.naming.releaseFolderTemplate === '') {
    add('naming', 'releaseFolderTemplate', 'release folder template is required')
  }
  if (cfg.naming.trackFileTemplate === '') {
    add('naming', 'trackFileTemplate', 'track file template is required')
  }
  if (cfg.naming.useVariousArtistsTrackFileTemplate && cfg.naming.variousArtistsTrackFileTemplate === '') {
    add('naming', 'variousArtistsTrackFileTemplate', 'various artists track file template is required')
  }
  if (cfg.naming.multiDiscFolderTemplate === '') {
    add('naming', 'multiDiscFolderTemplate', 'multi-disc folder template is required')
  }
  for (const message of validateReleaseFolderTemplate(cfg.naming.releaseFolderTemplate)) {
    add('naming', 'releaseFolderTemplate', message)
  }
  for (const message of validateTrackFileTemplate(cfg.naming.trackFileTemplate)) {
    add('naming', 'trackFileTemplate', message)
  }
  if (cfg.naming.useVariousArtistsTrackFileTemplate) {
    for (const message of validateTrackFileTemplate(cfg.naming.variousArtistsTrackFileTemplate)) {
      add('naming', 'variousArtistsTrackFileTemplate', message)
    }
  }
  for (const message of validateMultiDiscFolderTemplate(cfg.naming.multiDiscFolderTemplate)) {
    add('naming', 'multiDiscFolderTemplate', message)
  }

  if (
    cfg.spectral.imageHost !== '' &&
    !oneOf(cfg.spectral.imageHost, ...enabledSpectralImageHostOptions(cfg))
  ) {
    add('spectral', 'imageHost', 'image host must be one of the enabled spectral image hosts')
  }
  if (!oneOf(cfg.spectral.defaultSpectralIds, ...SPECTRAL_SELECTION_OPTIONS)) {
    add('spectral', 'defaultSpectralIds', 'default spectral ids must be All, Random, First track, or None')
  }
  if (!oneOf(
    cfg.spectral.defaultSpectralIdsForLossyMasters,
    ...SPECTRAL_SELECTION_OPTIONS
  )) {
    add(
      'spectral',
      'defaultSpectralIdsForLossy',
      'default spectral ids for lossy masters must be All, Random, First track, or None'
    )
  }

  if (
    cfg.cleanup.archiveDirectory !== '' &&
    !validAbsoluteCleanPath(cfg.cleanup.archiveDirectory)
  ) {
    add('cleanup', 'archiveDirectory', 'archive folder must be an absolute, clean path')
  }

  return issues
}

function validCleanPath(pathValue: string): boolean {
  const normalized = normalizePath(pathValue)
  const { path: expanded, ok } = expandPath(normalized)
  if (!ok || expanded === '') return false
  return path.normalize(expanded) === expanded
}

function validAbsoluteCleanPath(pathValue: string): boolean {
  const normalized = normalizePath(pathValue)
  const { path: expanded, ok } = expandPath(normalized)
  if (!ok || expanded === '' || !path.isAbsolute(expanded)) return false
  return path.normalize(expanded) === expanded
}

function expandedPath(pathValue: string): string {
  if (pathValue === '') return ''
  const expanded = expandPath(normalizePath(pathValue))
  return expanded.ok ? path.resolve(expanded.path) : ''
}

function oneOf(value: string, ...options: string[]): boolean {
  return options.includes(value)
}

function validateTracker(
  tracker: TrackerConfig,
  prefix: UploadTrackerId,
  label: string,
  add: (section: SectionID, field: string, message: string) => void
): void {
  const siteHost = tracker.siteUrl
  if (tracker.enabled && siteHost === '') {
    add('trackers', `${prefix}.siteUrl`, `${label} site host is required when ${label} is enabled`)
  } else if (siteHost !== '' && !isTrackerHost(siteHost)) {
    add('trackers', `${prefix}.siteUrl`, `${label} site host is invalid`)
  }

  const announceHost = tracker.announceUrl
  if (tracker.enabled && announceHost === '') {
    add(
      'trackers',
      `${prefix}.announceUrl`,
      `${label} announce host is required when ${label} is enabled`
    )
  } else if (announceHost !== '' && !isTrackerHost(announceHost)) {
    add('trackers', `${prefix}.announceUrl`, `${label} announce host is invalid`)
  }

  if (tracker.enabled && tracker.apiKey === '' && tracker.sessionCookie === '') {
    add(
      'trackers',
      `${prefix}.apiKey`,
      `${label} API key or session cookie is required when ${label} is enabled`
    )
  }
}
