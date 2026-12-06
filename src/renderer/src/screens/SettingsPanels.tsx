import { For, Show, createSignal } from 'solid-js'
import type {
  Config,
  ImageHostsConfig,
  MetadataProvidersConfig,
  NamingConfig,
  SpectralConfig,
  TrackerConfig,
  TransferConfig,
  ValidationIssue
} from '@shared/types/config'
import { UPLOAD_TRACKER_IDS, trackerName, type UploadTrackerId } from '@shared/trackers'
import {
  enabledImageHostOptions,
  enabledSpectralImageHostOptions,
  sanitizeCoverImageHosts
} from '@shared/config/imageHosts'
import { normalizeTrackerHost } from '@shared/config/network'
import { SPECTRAL_SELECTION_OPTIONS } from '@shared/upload/spectralIds'
import {
  descriptionTemplateName,
  listDescriptionTemplateIds
} from '@shared/upload/templates'
import { ImageHostIcon } from '../components/ImageHostIcon'
import { ProviderIcon } from '../components/ProviderIcon'
import { Select } from '../components/Select'
import { TrackerIcon } from '../components/TrackerIcon'
import { blurOnEnter } from '../keybinds'
import { Button, Divider, HelpTip, SegmentedControl } from '../ui'
import {
  ConnectionTestAction,
  Field,
  SensitiveInput,
  ToggleField,
  imageHostDisplayName
} from './SettingsPrimitives'

const SESSION_COOKIE_HELP =
  'Log in to the tracker in your browser and open developer tools (Cmd+Option+I or F12). ' +
  'Go to Application → Cookies (Chrome) or Storage → Cookies (Firefox), select the tracker site, ' +
  'and copy the value of the cookie named "session".'

export function SeedboxPanel(props: {
  config: TransferConfig
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onPickPrivateKey: () => Promise<string | null>
  onChange: (next: TransferConfig) => void
}) {
  const [hasTestActivity, setHasTestActivity] = createSignal(false)

  const patch = (changes: Partial<TransferConfig>): void => {
    props.onChange({ ...props.config, ...changes })
  }

  const issueFor = (field: string): ValidationIssue | undefined =>
    props.issues.find((issue) => issue.field === field)

  const connectionKey = (): string =>
    JSON.stringify([
      props.config.host,
      props.config.port,
      props.config.username,
      props.config.password,
      props.config.privateKeyPath,
      props.config.remotePath
    ])

  return (
    <div class="tc-settings">
      <div class="tc-header-bar">
        <ToggleField
          on={props.config.enabled}
          label="Enable seedbox"
          onChange={(enabled) => patch({ enabled })}
        />

        <ConnectionTestAction
          connectionKey={connectionKey}
          disabled={props.config.host.trim() === ''}
          onStateChange={setHasTestActivity}
          onTest={() => window.gravlax.config.testSeedbox(structuredClone(props.config))}
        />
      </div>

      <Divider />

      <div
        class="tc-settings-body"
        data-inactive={
          !props.config.enabled && props.issues.length === 0 && !hasTestActivity()
            ? 'true'
            : undefined
        }
      >
        <section class="tc-section">
          <h3 class="tc-section-title">Connection</h3>

          <div class="tc-grid-host-port">
            <Field label="SFTP host" for="sb-host" issue={issueFor('host')}>
              <input
                id="sb-host"
                class={['mono', { 'tc-input-invalid': Boolean(issueFor('host')) }]}
                type="text"
                placeholder="seedbox.example.com"
                value={props.config.host}
                onInput={(e) => patch({ host: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
            </Field>

            <Field label="Port" for="sb-port" issue={issueFor('port')}>
              <input
                id="sb-port"
                class={['mono', { 'tc-input-invalid': Boolean(issueFor('port')) }]}
                type="number"
                value={props.config.port}
                onInput={(e) => patch({ port: Number(e.currentTarget.value) })}
                onKeyDown={blurOnEnter}
              />
            </Field>
          </div>

          <Field
            label="Remote path"
            for="sb-remote-path"
            issue={issueFor('remotePath')}
            hint="Destination folder on the seedbox. Also used as the torrent save path unless overridden in Torrent Client."
          >
            <input
              id="sb-remote-path"
              class={['mono', { 'tc-input-invalid': Boolean(issueFor('remotePath')) }]}
              type="text"
              placeholder="/home/user/torrents"
              value={props.config.remotePath}
              onInput={(e) => patch({ remotePath: e.currentTarget.value })}
              onKeyDown={blurOnEnter}
            />
          </Field>
        </section>

        <Divider />

        <section class="tc-section">
          <h3 class="tc-section-title">Authentication</h3>

          <div class="tc-grid-pair">
            <Field label="Username" for="sb-user" issue={issueFor('username')}>
              <input
                id="sb-user"
                class={['mono', { 'tc-input-invalid': Boolean(issueFor('username')) }]}
                type="text"
                value={props.config.username}
                onInput={(e) => patch({ username: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
            </Field>

            <Field label="Password" for="sb-pass" issue={issueFor('password')}>
              <SensitiveInput
                id="sb-pass"
                label="Password"
                value={props.config.password}
                invalid={Boolean(issueFor('password'))}
                revealed={Boolean(props.revealed['transfer.password'])}
                onReveal={() => props.onReveal('password')}
                onInput={(password) => patch({ password })}
              />
            </Field>
          </div>

          <Field
            label="Private key path"
            for="sb-key"
            issue={issueFor('privateKeyPath')}
            hint="Optional SSH private key, used instead of or alongside a password."
          >
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                id="sb-key"
                class={['mono', { 'tc-input-invalid': Boolean(issueFor('privateKeyPath')) }]}
                style={{ flex: 1 }}
                type="text"
                placeholder="Optional"
                value={props.config.privateKeyPath}
                onInput={(e) => patch({ privateKeyPath: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
              <Button
                variant="secondary"
                onClick={async () => {
                  const picked = await props.onPickPrivateKey()
                  if (picked) patch({ privateKeyPath: picked })
                }}
              >
                Browse
              </Button>
            </div>
          </Field>
        </section>
      </div>
    </div>
  )
}

export function TrackersPanel(props: {
  config: Config
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onChange: (next: Config) => void
}) {
  const coverOptions = (): string[] => ['', ...enabledImageHostOptions(props.config)]

  const updateTracker = (id: UploadTrackerId, changes: Partial<TrackerConfig>): void => {
    const next = structuredClone(props.config)
    next.trackers[id] = { ...next.trackers[id], ...changes }
    sanitizeCoverImageHosts(next)
    props.onChange(next)
  }

  return (
    <div class="tc-settings">
      <For each={UPLOAD_TRACKER_IDS}>
        {(id, index) => (
          <>
            <Show when={index() > 0}>
              <Divider />
            </Show>
            <TrackerSectionBlock
              id={id}
              tracker={props.config.trackers[id]}
              coverOptions={coverOptions()}
              issues={props.issues.filter((i) => i.field.startsWith(`${id}.`))}
              revealed={props.revealed}
              onReveal={props.onReveal}
              onChange={(changes) => updateTracker(id, changes)}
            />
          </>
        )}
      </For>
    </div>
  )
}

function TrackerHostInput(props: {
  id: string
  value: string
  placeholder: string
  invalid: boolean
  onChange: (value: string) => void
}) {
  return (
    <div class={['settings-host-field', { 'tc-input-invalid': props.invalid }]}>
      <span class="mono">https://</span>
      <input
        id={props.id}
        class="mono"
        placeholder={props.placeholder}
        value={props.value}
        onInput={(e) => props.onChange(e.currentTarget.value)}
        onBlur={() => {
          const normalized = normalizeTrackerHost(props.value)
          if (normalized !== props.value) props.onChange(normalized)
        }}
        onKeyDown={blurOnEnter}
      />
    </div>
  )
}

function TrackerSectionBlock(props: {
  id: UploadTrackerId
  tracker: TrackerConfig
  coverOptions: string[]
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onChange: (changes: Partial<TrackerConfig>) => void
}) {
  const [hasTestActivity, setHasTestActivity] = createSignal(false)
  const name = (): string => trackerName(props.id)

  const issueFor = (subField: string): ValidationIssue | undefined =>
    props.issues.find((issue) => issue.field === `${props.id}.${subField}`)

  const connectionKey = (): string =>
    JSON.stringify([
      props.tracker.siteUrl,
      props.tracker.apiKey,
      props.tracker.sessionCookie
    ])

  const canTest = (): boolean =>
    props.tracker.siteUrl.trim() !== '' &&
    (props.tracker.apiKey.trim() !== '' || props.tracker.sessionCookie.trim() !== '')

  return (
    <section id={`settings-tracker-${props.id}`} class="tc-section">
      <div class="tc-header-bar">
        <ToggleField
          on={props.tracker.enabled}
          heading
          icon={<TrackerIcon trackerId={props.id} size={18} />}
          label={name()}
          onChange={(enabled) => props.onChange({ enabled })}
        />

        <ConnectionTestAction
          connectionKey={connectionKey}
          disabled={!canTest()}
          onStateChange={setHasTestActivity}
          onTest={() =>
            window.gravlax.config.testTracker(props.id, structuredClone(props.tracker))
          }
        />
      </div>

      <div
        class="tc-settings-body"
        data-inactive={
          !props.tracker.enabled && props.issues.length === 0 && !hasTestActivity()
            ? 'true'
            : undefined
        }
      >
        <div class="tc-grid-pair">
          <Field label="Site host" for={`tracker-${props.id}-site`} issue={issueFor('siteUrl')}>
            <TrackerHostInput
              id={`tracker-${props.id}-site`}
              value={props.tracker.siteUrl}
              placeholder="tracker.example"
              invalid={Boolean(issueFor('siteUrl'))}
              onChange={(siteUrl) => props.onChange({ siteUrl })}
            />
          </Field>

          <Field
            label="Announce host"
            for={`tracker-${props.id}-announce`}
            issue={issueFor('announceUrl')}
            hint="Passkey and announce path are added automatically."
          >
            <TrackerHostInput
              id={`tracker-${props.id}-announce`}
              value={props.tracker.announceUrl}
              placeholder="announce.example"
              invalid={Boolean(issueFor('announceUrl'))}
              onChange={(announceUrl) => props.onChange({ announceUrl })}
            />
          </Field>
        </div>

        <div class="tc-grid-pair">
          <Field label="API key" for={`tracker-${props.id}-apikey`} issue={issueFor('apiKey')}>
            <SensitiveInput
              id={`tracker-${props.id}-apikey`}
              label={`${name()} API key`}
              value={props.tracker.apiKey}
              invalid={Boolean(issueFor('apiKey'))}
              revealed={Boolean(props.revealed[`trackers.${props.id}.apiKey`])}
              onReveal={() => props.onReveal(`${props.id}.apiKey`)}
              onInput={(apiKey) => props.onChange({ apiKey })}
            />
          </Field>

          <Field
            label="Session cookie"
            for={`tracker-${props.id}-cookie`}
            labelExtra={<HelpTip text={SESSION_COOKIE_HELP} />}
            issue={issueFor('sessionCookie')}
          >
            <SensitiveInput
              id={`tracker-${props.id}-cookie`}
              label={`${name()} session cookie`}
              value={props.tracker.sessionCookie}
              invalid={Boolean(issueFor('sessionCookie'))}
              revealed={Boolean(props.revealed[`trackers.${props.id}.sessionCookie`])}
              onReveal={() => props.onReveal(`${props.id}.sessionCookie`)}
              onInput={(sessionCookie) => props.onChange({ sessionCookie })}
            />
          </Field>
        </div>

        <Field label="Cover image host" compact issue={issueFor('coverImageHost')}>
          <Select
            value={props.tracker.coverImageHost}
            options={props.coverOptions}
            labelFor={imageHostDisplayName}
            style={{ width: '100%' }}
            onChange={(coverImageHost) => props.onChange({ coverImageHost })}
          />
        </Field>
      </div>
    </section>
  )
}

const IMAGE_HOST_ENTRIES: Array<{
  id: keyof ImageHostsConfig
  hasApiKey: boolean
  capability: string
}> = [
  { id: 'catbox', hasApiKey: false, capability: 'Cover art & spectrals · No API key needed' },
  { id: 'ptscreens', hasApiKey: true, capability: 'Cover art & spectrals' },
  { id: 'imgbb', hasApiKey: true, capability: 'Cover art & spectrals' },
  { id: 'thesungod', hasApiKey: true, capability: 'Cover art only' }
]

export function ImageHostsPanel(props: {
  config: Config
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onChange: (next: Config) => void
}) {
  const hosts = (): ImageHostsConfig => props.config.imageHosts

  const updateHost = (mutate: (hosts: ImageHostsConfig) => void): void => {
    const next = structuredClone(props.config)
    mutate(next.imageHosts)
    sanitizeCoverImageHosts(next)
    props.onChange(next)
  }

  return (
    <div class="tc-settings">
      <For each={IMAGE_HOST_ENTRIES}>
        {(entry, index) => {
          const apiKey = (): string =>
            entry.id === 'catbox' ? '' : hosts()[entry.id].apiKey
          const enabled = (): boolean => hosts()[entry.id].enabled
          const issue = (): ValidationIssue | undefined =>
            props.issues.find((i) => i.field === `${entry.id}.apiKey`)

          return (
            <>
              <Show when={index() > 0}>
                <Divider />
              </Show>
              <section class="tc-section">
                <div class="tc-header-bar">
                  <ToggleField
                    on={enabled()}
                    icon={<ImageHostIcon imageHostId={entry.id} size={18} />}
                    label={imageHostDisplayName(entry.id)}
                    description={entry.capability}
                    onChange={(on) => updateHost((h) => (h[entry.id].enabled = on))}
                  />

                  <ConnectionTestAction
                    connectionKey={() => `${entry.id}:${apiKey()}`}
                    disabled={entry.hasApiKey && apiKey().trim() === ''}
                    onTest={() => window.gravlax.config.testImageHost(entry.id, apiKey())}
                  />
                </div>

                <Show when={entry.hasApiKey && (enabled() || Boolean(issue()))}>
                  <Field
                    label="API key"
                    for={`imghost-${entry.id}-key`}
                    indent
                    issue={issue()}
                  >
                    <SensitiveInput
                      id={`imghost-${entry.id}-key`}
                      label={`${imageHostDisplayName(entry.id)} API key`}
                      value={apiKey()}
                      invalid={Boolean(issue())}
                      revealed={Boolean(props.revealed[`imageHosts.${entry.id}.apiKey`])}
                      onReveal={() => props.onReveal(`${entry.id}.apiKey`)}
                      onInput={(value) => {
                        if (entry.id !== 'catbox') {
                          const id = entry.id
                          updateHost((h) => (h[id].apiKey = value))
                        }
                      }}
                    />
                  </Field>
                </Show>
              </section>
            </>
          )
        }}
      </For>
    </div>
  )
}

export function MetadataProvidersPanel(props: {
  config: MetadataProvidersConfig
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onChange: (next: MetadataProvidersConfig) => void
}) {
  const tokenIssue = (): ValidationIssue | undefined =>
    props.issues.find((i) => i.field === 'discogs.token')
  const timeoutIssue = (): ValidationIssue | undefined =>
    props.issues.find((i) => i.field === 'requestTimeoutSeconds')

  return (
    <div class="tc-settings">
      <section class="tc-section">
        <ToggleField
          on={props.config.musicBrainz.enabled}
          icon={<ProviderIcon provider="musicBrainz" size={16} />}
          label="MusicBrainz"
          onChange={(enabled) =>
            props.onChange({ ...props.config, musicBrainz: { enabled } })
          }
        />

        <ToggleField
          on={props.config.deezer.enabled}
          icon={<ProviderIcon provider="deezer" size={16} />}
          label="Deezer"
          onChange={(enabled) => props.onChange({ ...props.config, deezer: { enabled } })}
        />

        <ToggleField
          on={props.config.bandcamp.enabled}
          icon={<ProviderIcon provider="bandcamp" size={16} />}
          label="Bandcamp"
          onChange={(enabled) => props.onChange({ ...props.config, bandcamp: { enabled } })}
        />

        <div class="tc-field" style={{ gap: 'var(--space-3)' }}>
          <ToggleField
            on={props.config.discogs.enabled}
            icon={<ProviderIcon provider="discogs" size={16} />}
            label="Discogs"
            onChange={(enabled) =>
              props.onChange({
                ...props.config,
                discogs: { ...props.config.discogs, enabled }
              })
            }
          />

          <Show when={props.config.discogs.enabled || Boolean(tokenIssue())}>
            <Field
              label="Personal access token"
              for="meta-discogs-token"
              indent
              issue={tokenIssue()}
              hint="From your Discogs developer settings."
            >
              <SensitiveInput
                id="meta-discogs-token"
                label="Discogs token"
                value={props.config.discogs.token}
                invalid={Boolean(tokenIssue())}
                revealed={Boolean(props.revealed['metadataProviders.discogs.token'])}
                onReveal={() => props.onReveal('discogs.token')}
                onInput={(token) =>
                  props.onChange({
                    ...props.config,
                    discogs: { ...props.config.discogs, token }
                  })
                }
              />
            </Field>
          </Show>
        </div>
      </section>

      <Divider />

      <section class="tc-section">
        <Field label="Request timeout" for="meta-timeout" issue={timeoutIssue()}>
          <div class="tc-inline-unit">
            <input
              id="meta-timeout"
              class={['mono', { 'tc-input-invalid': Boolean(timeoutIssue()) }]}
              type="number"
              min="1"
              value={props.config.requestTimeoutSeconds}
              onInput={(e) =>
                props.onChange({
                  ...props.config,
                  requestTimeoutSeconds: Number(e.currentTarget.value)
                })
              }
              onKeyDown={blurOnEnter}
            />
            <span>seconds</span>
          </div>
        </Field>
      </section>
    </div>
  )
}

export function SpectralsPanel(props: {
  config: Config
  issues: ValidationIssue[]
  onChange: (next: SpectralConfig) => void
}) {
  const spectral = (): SpectralConfig => props.config.spectral
  const hostOptions = (): string[] => ['', ...enabledSpectralImageHostOptions(props.config)]
  const selectionOptions = SPECTRAL_SELECTION_OPTIONS.map((value) => ({ value, label: value }))

  const issueFor = (field: string): ValidationIssue | undefined =>
    props.issues.find((i) => i.field === field)

  return (
    <div class="tc-settings">
      <section class="tc-section">
        <Field
          label="Image host"
          compact
          issue={issueFor('imageHost')}
          hint="Host used to upload generated spectral PNGs."
        >
          <Select
            value={spectral().imageHost}
            options={hostOptions()}
            labelFor={imageHostDisplayName}
            style={{ width: '100%' }}
            onChange={(imageHost) => props.onChange({ ...spectral(), imageHost })}
          />
        </Field>
      </section>

      <Divider />

      <section class="tc-section">
        <h3 class="tc-section-title">Default track selection</h3>

        <Field label="Standard releases" issue={issueFor('defaultSpectralIds')}>
          <div>
            <SegmentedControl
              value={spectral().defaultSpectralIds}
              options={selectionOptions}
              onChange={(defaultSpectralIds) =>
                props.onChange({ ...spectral(), defaultSpectralIds })
              }
            />
          </div>
        </Field>

        <Field label="Lossy masters" issue={issueFor('defaultSpectralIdsForLossy')}>
          <div>
            <SegmentedControl
              value={spectral().defaultSpectralIdsForLossyMasters}
              options={selectionOptions}
              onChange={(defaultSpectralIdsForLossyMasters) =>
                props.onChange({ ...spectral(), defaultSpectralIdsForLossyMasters })
              }
            />
          </div>
        </Field>
      </section>
    </div>
  )
}

export function TemplatesPanel(props: {
  config: NamingConfig
  issues: ValidationIssue[]
  onChange: (next: NamingConfig) => void
}) {
  const patch = (changes: Partial<NamingConfig>): void => {
    props.onChange({ ...props.config, ...changes })
  }

  const issueFor = (field: string): ValidationIssue | undefined =>
    props.issues.find((i) => i.field === field)

  return (
    <div class="tc-settings">
      <section class="tc-section">
        <h3 class="tc-section-title">Release description</h3>

        <Field
          label="Album description template"
          compact
          issue={issueFor('albumDescriptionTemplateId')}
        >
          <Select
            value={props.config.albumDescriptionTemplateId}
            options={listDescriptionTemplateIds()}
            labelFor={descriptionTemplateName}
            style={{ width: '100%' }}
            onChange={(albumDescriptionTemplateId) => patch({ albumDescriptionTemplateId })}
          />
        </Field>
      </section>

      <Divider />

      <section class="tc-section">
        <h3 class="tc-section-title">Folder & file naming</h3>

        <Field
          label="Release folder template"
          for="tpl-release-folder"
          issue={issueFor('releaseFolderTemplate')}
          hint="Fields: {artists}, {albumArtist}, {title}, {year}, {groupYear}, {editionTitle}, {label}, {catNo}, {upc}, {catNoOrUpc}, {source}, {format}, {encoding}, {releaseType}. Double braces ({{ and }}) render literal braces."
        >
          <input
            id="tpl-release-folder"
            class={['mono', { 'tc-input-invalid': Boolean(issueFor('releaseFolderTemplate')) }]}
            type="text"
            value={props.config.releaseFolderTemplate}
            onInput={(e) => patch({ releaseFolderTemplate: e.currentTarget.value })}
            onKeyDown={blurOnEnter}
          />
        </Field>

        <Field
          label="Track file template"
          for="tpl-track-file"
          issue={issueFor('trackFileTemplate')}
          hint="Fields: {trackNumber}, {discNumber}, {title}, {artist}."
        >
          <input
            id="tpl-track-file"
            class={['mono', { 'tc-input-invalid': Boolean(issueFor('trackFileTemplate')) }]}
            type="text"
            value={props.config.trackFileTemplate}
            onInput={(e) => patch({ trackFileTemplate: e.currentTarget.value })}
            onKeyDown={blurOnEnter}
          />
        </Field>

        <ToggleField
          on={props.config.useVariousArtistsTrackFileTemplate}
          label="Separate template for Various Artists"
          description="Use a dedicated track filename format when an album is credited to Various Artists."
          onChange={(useVariousArtistsTrackFileTemplate) =>
            patch({ useVariousArtistsTrackFileTemplate })
          }
        />

        <Show
          when={
            props.config.useVariousArtistsTrackFileTemplate ||
            Boolean(issueFor('variousArtistsTrackFileTemplate'))
          }
        >
          <Field
            label="Various Artists track file template"
            for="tpl-va-track"
            issue={issueFor('variousArtistsTrackFileTemplate')}
            hint="Fields: {trackNumber}, {discNumber}, {title}, {artist}."
          >
            <input
              id="tpl-va-track"
              class={[
                'mono',
                { 'tc-input-invalid': Boolean(issueFor('variousArtistsTrackFileTemplate')) }
              ]}
              type="text"
              value={props.config.variousArtistsTrackFileTemplate}
              onInput={(e) => patch({ variousArtistsTrackFileTemplate: e.currentTarget.value })}
              onKeyDown={blurOnEnter}
            />
          </Field>
        </Show>

        <Field
          label="Multi-disc folder template"
          for="tpl-multidisc"
          compact
          issue={issueFor('multiDiscFolderTemplate')}
          hint="Fields: {discNumber}, {discTotal}."
        >
          <input
            id="tpl-multidisc"
            class={['mono', { 'tc-input-invalid': Boolean(issueFor('multiDiscFolderTemplate')) }]}
            type="text"
            value={props.config.multiDiscFolderTemplate}
            onInput={(e) => patch({ multiDiscFolderTemplate: e.currentTarget.value })}
            onKeyDown={blurOnEnter}
          />
        </Field>
      </section>
    </div>
  )
}
