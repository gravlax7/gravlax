import type { FieldMetadata, SectionMetadata } from '@shared/types/config'
import { THEME_PREFERENCES } from '@shared/theme'
import { UPLOAD_TRACKER_IDS, trackerName } from '@shared/trackers'
import { SPECTRAL_SELECTION_OPTIONS } from '@shared/upload/spectralIds'
import { TORRENT_PIECE_SIZES } from '@shared/upload/pieceSize'

function trackerFields(): FieldMetadata[] {
  return UPLOAD_TRACKER_IDS.flatMap((id, index) => [
    ...(index > 0 ? [{ name: 'separator', label: '', type: 'separator' as const }] : []),
    { name: `${id}.enabled`, label: `${trackerName(id)} enabled`, type: 'bool' as const },
    {
      name: `${id}.siteUrl`,
      label: `${trackerName(id)} site host`,
      description: 'Gravlax always connects over HTTPS.',
      placeholder: 'tracker.example',
      type: 'host' as const
    },
    {
      name: `${id}.announceUrl`,
      label: `${trackerName(id)} announce host`,
      description: 'Enter only the host. Gravlax adds HTTPS, your passkey and the announce path.',
      placeholder: 'announce.example',
      type: 'host' as const
    },
    {
      name: `${id}.apiKey`,
      label: `${trackerName(id)} API key`,
      type: 'string' as const,
      sensitive: true
    },
    {
      name: `${id}.sessionCookie`,
      label: `${trackerName(id)} session cookie`,
      help:
        'Log in to the tracker in your browser and open its developer tools (Cmd+Option+I or F12). ' +
        'Go to Application → Cookies (Chrome) or Storage → Cookies (Firefox), select the tracker site ' +
        'and copy the value of the cookie named "session".',
      type: 'string' as const,
      sensitive: true
    },
    { name: `${id}.coverImageHost`, label: 'Cover Image Host', type: 'enum' as const }
  ])
}

export function sections(): SectionMetadata[] {
  return [
    {
      id: 'appearance',
      title: 'Appearance',
      description: 'Theme and visual preferences.',
      fields: [
        {
          name: 'theme',
          label: 'Theme',
          description: 'Follow the system or choose a color theme.',
          type: 'enum',
          options: [...THEME_PREFERENCES]
        }
      ]
    },
    {
      id: 'directories',
      title: 'Directories',
      description:
        'Select the directories Gravlax will use.',
      fields: [
        { name: 'source', label: 'Source', description: 'Folder where you place releases before uploading. Acts as a source for new uploads so you don\'t have to import folders manually.', type: 'path' },
        { name: 'torrents', label: 'Torrents', description: 'Optional folder to store torrent files after uploading.', type: 'path' },
        {
          name: 'seeding',
          label: 'Seeding',
          description:
            'Where releases are placed for a local torrent client when the seedbox is off. Hardlinked when it shares a volume with the workspace. Also used as the torrent save path unless Torrent Client → Save path overrides it.',
          type: 'path'
        }
      ]
    },
    {
      id: 'tools',
      title: 'Tools',
      description:
        'Optional executable paths. Leave a field empty to search the system and common install locations.',
      fields: [
        { name: 'sox', label: 'SoX', description: 'Version 14.4.2 or newer. Used for spectrals and FLAC downconversion.', type: 'file' },
        { name: 'flac', label: 'FLAC', description: 'Version 1.5.0 or newer. Used to verify and decode FLAC files.', type: 'file' },
        { name: 'metaflac', label: 'metaflac', description: 'Version 1.5.0 or newer. Used to read and write FLAC metadata.', type: 'file' },
        { name: 'lame', label: 'LAME', description: 'Version 3.100 or newer. Used to encode MP3 files.', type: 'file' }
      ]
    },
    {
      id: 'imageHosts',
      title: 'Image Hosts',
      description:
        'Enable any combination of the supported image hosts. The Redacted image host is offered as a cover host when Redacted is enabled with an API key.',
      fields: [
        { name: 'thesungod.enabled', label: 'thesungod enabled', type: 'bool' },
        { name: 'thesungod.apiKey', label: 'thesungod API key', type: 'string', sensitive: true },
        { name: 'imgbb.enabled', label: 'imgbb enabled', type: 'bool' },
        { name: 'imgbb.apiKey', label: 'imgbb API key', type: 'string', sensitive: true },
        { name: 'catbox.enabled', label: 'Catbox enabled', type: 'bool' },
        { name: 'ptscreens.enabled', label: 'PTScreens enabled', type: 'bool' },
        { name: 'ptscreens.apiKey', label: 'PTScreens API key', type: 'string', sensitive: true }
      ]
    },
    {
      id: 'spectral',
      title: 'Spectrals',
      fields: [
        { name: 'imageHost', label: 'Image host', type: 'enum' },
        {
          name: 'defaultSpectralIds',
          label: 'Default spectral ids',
          type: 'enum',
          options: [...SPECTRAL_SELECTION_OPTIONS]
        },
        {
          name: 'defaultSpectralIdsForLossy',
          label: 'Default spectral ids for lossy masters',
          type: 'enum',
          options: [...SPECTRAL_SELECTION_OPTIONS]
        }
      ]
    },
    {
      id: 'trackers',
      title: 'Trackers',
      description: 'Enable any combination of the supported trackers.',
      fields: trackerFields()
    },
    {
      id: 'metadataProviders',
      title: 'Metadata Providers',
      fields: [
        { name: 'musicBrainz.enabled', label: 'MusicBrainz enabled', type: 'bool' },
        { name: 'deezer.enabled', label: 'Deezer enabled', type: 'bool' },
        { name: 'bandcamp.enabled', label: 'Bandcamp enabled', type: 'bool' },
        { name: 'discogs.enabled', label: 'Discogs enabled', type: 'bool' },
        {
          name: 'discogs.token',
          label: 'Discogs token',
          type: 'string',
          sensitive: true,
          description: 'Personal access token from your Discogs developer settings.'
        },
        { name: 'requestTimeoutSeconds', label: 'Request timeout seconds', type: 'number' }
      ]
    },
    {
      id: 'torrentClient',
      title: 'Torrent Client',
      description: 'Connect to qBittorrent via its WebUI. Used for local seeding or a seedbox-hosted client.',
      fields: [
        { name: 'enabled', label: 'Enabled', type: 'bool' },
        { name: 'url', label: 'WebUI URL', type: 'url', description: 'e.g. http://127.0.0.1:8080' },
        {
          name: 'allowInsecureHTTP',
          label: 'Allow HTTP on trusted LAN',
          type: 'bool',
          description:
            'Allow plain HTTP to a private LAN IP address. Your qBittorrent password and session will not be encrypted.'
        },
        { name: 'username', label: 'Username', type: 'string' },
        { name: 'password', label: 'Password', type: 'string', sensitive: true },
        {
          name: 'useApiKey',
          label: 'Use API key',
          type: 'bool',
          description:
            'Generate one in qBittorrent Settings → Web UI → API Key; API key authentication is recommended for qBittorrent 5.2 and newer.'
        },
        { name: 'apiKey', label: 'API key', type: 'string', sensitive: true },
        {
          name: 'basicAuthUsername',
          label: 'Basic auth username',
          type: 'string',
          description:
            'For seedboxes that put HTTP basic auth in front of the WebUI. Ignored when using an API key.'
        },
        { name: 'basicAuthPassword', label: 'Basic auth password', type: 'string', sensitive: true },
        {
          name: 'category',
          label: 'Category',
          type: 'string',
          description:
            'qBittorrent category for added torrents. Required with automatic torrent management, since that is where the save path comes from.'
        },
        {
          name: 'useAutoTMM',
          label: 'Automatic torrent management',
          type: 'bool',
          description:
            'Let qBittorrent place the data using the category save path. Turn off to pin the location below.'
        },
        {
          name: 'savePath',
          label: 'Save path',
          type: 'string',
          description:
            'Where qBittorrent looks for the release, as that machine sees it. With a seedbox, leave empty to reuse the remote path and set it only when qBittorrent sees a different mount.'
        },
        { name: 'startPaused', label: 'Start torrents paused', type: 'bool' }
      ]
    },
    {
      id: 'transfer',
      title: 'Seedbox',
      description: 'When enabled, release folders are uploaded over SFTP before torrents are injected.',
      fields: [
        { name: 'enabled', label: 'Enabled', type: 'bool' },
        { name: 'useAgent', label: 'Use SSH agent', type: 'bool' },
        { name: 'host', label: 'SFTP host', type: 'string' },
        { name: 'port', label: 'SFTP port', type: 'number' },
        { name: 'username', label: 'Username', type: 'string' },
        { name: 'password', label: 'Password', type: 'string', sensitive: true },
        {
          name: 'privateKeyPath',
          label: 'Private key path',
          type: 'file',
          description: 'Optional SSH private key. Used instead of or in addition to password.'
        },
        {
          name: 'remotePath',
          label: 'Remote path',
          type: 'string',
          description:
            'Destination directory on the seedbox. Also used as the torrent save path unless Torrent Client → Save path overrides it.'
        }
      ]
    },
    {
      id: 'naming',
      title: 'File naming',
      fields: [
        { name: 'releaseFolderTemplate', label: 'Release folder template', description: 'Fields: {artists}, {albumArtist}, {title}, {year}, {editionTitle}, {label}, {catNo}, {catNoOrUpc}, {source}, {format}, {hiRes}. Double braces ({{ and }}) render literal braces, so wrap a field in triple braces (for example {{{catNoOrUpc}}} or {{{label}, {catNoOrUpc}}}).', type: 'string' },
        { name: 'trackFileTemplate', label: 'Track file template', description: 'Used when the album has a single main artist. Fields: {trackNumber}, {discNumber}, {title}, {artist}', type: 'string' },
        {
          name: 'useVariousArtistsTrackFileTemplate',
          label: 'Use various artists track file template',
          description: 'When the album is credited to Various Artists, name files with a separate template. Turn this off to use the track file template for every album.',
          type: 'bool'
        },
        { name: 'variousArtistsTrackFileTemplate', label: 'Various artists track file template', description: 'Used when the album is credited to Various Artists. Fields: {trackNumber}, {discNumber}, {title}, {artist}', type: 'string' },
        { name: 'multiDiscFolderTemplate', label: 'Multi-disc folder template', description: 'Fields: {discNumber}, {discTotal}', type: 'string' }
      ]
    },
    {
      id: 'descriptions',
      title: 'Description templates',
      description: 'Templates Gravlax writes for each upload. You can still edit them on the upload step.',
      fields: [
        { name: 'albumTemplate', label: 'Album description template', type: 'string' },
        { name: 'releaseTemplate', label: 'Source release description template', type: 'string' },
        { name: 'transcodeTemplate', label: 'Transcode description template', type: 'string' },
        {
          name: 'includeFooter',
          label: "Include 'Uploaded with gravlax' footer",
          description: 'Appends the Gravlax version footer to release and transcode descriptions.',
          type: 'bool'
        }
      ]
    },
    {
      id: 'cleanup',
      title: 'Cleanup Rules',
      fields: [
        {
          name: 'archiveDirectory',
          label: 'Archive music folders',
          description:
            'Optional. When you finish an upload, move music folders here. Useful to keep a local archive if you seed from a seedbox.',
          placeholder: 'Not set — keep music in the workspace',
          type: 'path'
        },
        { name: 'separator', label: '', type: 'separator' },
        {
          name: 'deleteOriginalFolder',
          label: 'Delete original folder',
          description:
            'Send the original source folder to the system Trash when you finish an upload. Archived folders, seeding copies, and the workspace are not affected.',
          type: 'bool'
        },
        {
          name: 'deleteTemporaryFiles',
          label: 'Delete workspace after seeding',
          description:
            'Remove the working copy once every transfer has finished. Skipped when nothing was transferred, since the workspace holds the only copy of the transcodes.',
          type: 'bool'
        },
        {
          name: 'deleteSpectralsAfterUpload',
          label: 'Delete spectrals after upload',
          description: 'Remove the generated spectral images once every upload has succeeded.',
          type: 'bool'
        }
      ]
    },
    {
      id: 'workflow',
      title: 'Workflow Toggles',
      fields: [
        { name: 'confirmBeforeWrites', label: 'Confirm before writes', type: 'bool' },
        {
          name: 'keepExistingTagsByDefault',
          label: 'Keep existing tags by default',
          description: 'Preselect Keep existing tags for new uploads.',
          type: 'bool'
        },
        {
          name: 'useUpcAsCatNo',
          label: 'Use UPC as catalogue number',
          description: 'When a catalogue number is missing, use the UPC/barcode instead.',
          type: 'bool'
        },
        {
          name: 'autoRepairFlacIntegrity',
          label: 'Automatically repair failed FLAC integrity checks',
          description: 'Re-encode failed FLACs in the working copy and check them again before continuing.',
          type: 'bool'
        },
        {
          name: 'openGroupsAfterUpload',
          label: 'Open groups after upload',
          description: "Open each tracker's group page in your browser after a successful upload.",
          type: 'bool'
        },
        {
          name: 'skipTranscode',
          label: 'Skip transcode step',
          description: 'Go from Tags & Filenames straight to Upload and upload only the source.',
          type: 'bool'
        },
        { name: 'separator', label: '', type: 'separator' },
        {
          name: 'torrentPieceSize',
          label: 'Torrent piece size',
          description: 'Auto picks a size from the release size.',
          type: 'enum',
          options: [...TORRENT_PIECE_SIZES]
        }
      ]
    }
  ]
}
