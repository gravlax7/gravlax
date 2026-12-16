import { For, Show, createMemo, createSignal } from 'solid-js'
import type { JSX } from '@solidjs/web'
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
import { previewReleaseFolderTemplate } from '@shared/upload/naming'
import { ImageHostIcon } from '../components/ImageHostIcon'
import { ProviderIcon } from '../components/ProviderIcon'
import { TrackerIcon } from '../components/TrackerIcon'
import { blurOnEnter } from '../keybinds'
import { Button, Callout, Divider, HelpTip, Input, SegmentedControl, Select } from '../ui'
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
      props.config.useAgent,
      props.config.privateKeyPath,
      props.config.remotePath
    ])

  return (
    <div class="flex flex-col gap-5">
      <div class="flex items-center justify-between gap-4 flex-wrap">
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
        class="flex flex-col gap-5 transition-opacity duration-160 ease-snappy data-[inactive=true]:not-focus-within:opacity-55"
        data-inactive={
          !props.config.enabled && props.issues.length === 0 && !hasTestActivity()
            ? 'true'
            : undefined
        }
      >
        <section class="flex flex-col gap-4">
          <h3 class="m-0 text-lg font-bold text-fg leading-[1.25]">Connection</h3>

          <div class="grid grid-cols-1 @lg:grid-cols-[minmax(0,1fr)_120px] gap-3 items-start">
            <Field label="SFTP host" for="sb-host" issue={issueFor('host')}>
              <Input
                id="sb-host"
                surface="surface"
                mono
                invalid={Boolean(issueFor('host'))}
                type="text"
                placeholder="seedbox.example.com"
                value={props.config.host}
                onInput={(e) => patch({ host: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
            </Field>

            <Field label="Port" for="sb-port" issue={issueFor('port')}>
              <Input
                id="sb-port"
                surface="surface"
                mono
                invalid={Boolean(issueFor('port'))}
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
            <Input
              id="sb-remote-path"
              surface="surface"
              mono
              invalid={Boolean(issueFor('remotePath'))}
              type="text"
              placeholder="/home/user/torrents"
              value={props.config.remotePath}
              onInput={(e) => patch({ remotePath: e.currentTarget.value })}
              onKeyDown={blurOnEnter}
            />
          </Field>
        </section>

        <Divider />

        <section class="flex flex-col gap-4">
          <h3 class="m-0 text-lg font-bold text-fg leading-[1.25]">Authentication</h3>

          <ToggleField
            on={props.config.useAgent}
            label="Use SSH agent"
            description="The agent may offer multiple public keys. Saved passwords and key files are ignored."
            onChange={(useAgent) => patch({ useAgent })}
          />

          <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3 items-start">
            <Field label="Username" for="sb-user" issue={issueFor('username')}>
              <Input
                id="sb-user"
                surface="surface"
                mono
                invalid={Boolean(issueFor('username'))}
                type="text"
                value={props.config.username}
                onInput={(e) => patch({ username: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
            </Field>

            <Show when={!props.config.useAgent}>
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
            </Show>
          </div>

          <Show when={!props.config.useAgent}>
            <Field
              label="Private key path"
              for="sb-key"
              issue={issueFor('privateKeyPath')}
              hint="Optional SSH private key, used instead of or alongside a password."
            >
              <div class="flex gap-2">
                <Input
                  id="sb-key"
                  surface="surface"
                  mono
                  invalid={Boolean(issueFor('privateKeyPath'))}
                  class="flex-1"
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
          </Show>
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
    <div class="flex flex-col gap-5">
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
    <div
      class={[
        'flex items-stretch h-8 border rounded-sm bg-surface overflow-hidden transition-colors duration-120 ease-snappy focus-within:border-border-focus focus-within:ring-focus',
        props.invalid ? 'border-error/65' : 'border-border'
      ]}
    >
      <span class="flex items-center py-1.5 pl-2.5 text-fg-muted select-none font-mono">
        https://
      </span>
      <input
        id={props.id}
        class="flex-1 min-w-0 h-full bg-transparent border-0 rounded-none pr-2.5 pl-0 text-fg placeholder:text-fg-muted font-mono focus:outline-none focus-visible:shadow-none"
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
    <section id={`settings-tracker-${props.id}`} class="flex flex-col gap-4">
      <div class="flex items-center justify-between gap-4 flex-wrap">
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
        class="flex flex-col gap-5 transition-opacity duration-160 ease-snappy data-[inactive=true]:not-focus-within:opacity-55"
        data-inactive={
          !props.tracker.enabled && props.issues.length === 0 && !hasTestActivity()
            ? 'true'
            : undefined
        }
      >
        <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3 items-start">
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

        <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3 items-start">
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
            surface="surface"
            value={props.tracker.coverImageHost}
            options={props.coverOptions}
            labelFor={imageHostDisplayName}
            class="w-full"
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
    <div class="flex flex-col gap-5">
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
              <section class="flex flex-col gap-4">
                <div class="flex items-center justify-between gap-4 flex-wrap">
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
    <div class="flex flex-col gap-5">
      <section class="flex flex-col gap-4">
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

        <div class="flex flex-col gap-3 min-w-0">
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

      <section class="flex flex-col gap-4">
        <Field label="Request timeout" for="meta-timeout" issue={timeoutIssue()}>
          <div class="inline-flex items-center gap-2">
            <Input
              id="meta-timeout"
              surface="surface"
              mono
              fullWidth={false}
              invalid={Boolean(timeoutIssue())}
              class="w-24"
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
            <span class="text-fg-secondary text-sm">seconds</span>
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
    <div class="flex flex-col gap-5">
      <section class="flex flex-col gap-4">
        <Field
          label="Image host"
          compact
          issue={issueFor('imageHost')}
          hint="Host used to upload generated spectral PNGs."
        >
          <Select
            surface="surface"
            value={spectral().imageHost}
            options={hostOptions()}
            labelFor={imageHostDisplayName}
            class="w-full"
            onChange={(imageHost) => props.onChange({ ...spectral(), imageHost })}
          />
        </Field>
      </section>

      <Divider />

      <section class="flex flex-col gap-4">
        <h3 class="m-0 text-lg font-bold text-fg leading-[1.25]">Default track selection</h3>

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

const RELEASE_FOLDER_FIELDS = [
  'artists',
  'albumArtist',
  'title',
  'year',
  'editionTitle',
  'label',
  'catNo',
  'catNoOrUpc',
  'source',
  'format',
  'hiRes'
] as const

const TRACK_FILE_FIELDS = ['trackNumber', 'discNumber', 'title', 'artist'] as const
const MULTI_DISC_FIELDS = ['discNumber', 'discTotal'] as const

function InlineCode(props: { children: string }) {
  return (
    <code class="font-mono text-xs text-fg-secondary bg-surface border border-border rounded-sm px-1 py-0.5">
      {props.children}
    </code>
  )
}

function insertTokenIntoInput(
  input: HTMLInputElement | undefined,
  current: string,
  token: string,
  onChange: (next: string) => void
): void {
  if (!input) {
    onChange(`${current}${token}`)
    return
  }
  const focused = document.activeElement === input
  const start = focused && input.selectionStart !== null ? input.selectionStart : input.value.length
  const end = focused && input.selectionEnd !== null ? input.selectionEnd : start
  input.focus()
  input.setSelectionRange(start, end)
  if (!document.execCommand('insertText', false, token)) {
    input.setRangeText(token, start, end, 'end')
  }
  onChange(input.value)
}

function TemplateFieldsHint(props: {
  fields: readonly string[]
  onInsert: (token: string) => void
  note?: JSX.Element
}) {
  return (
    <div class="flex flex-col gap-1.5 pt-0.5">
      <div class="flex flex-wrap items-center gap-1">
        <span class="mr-0.5">Fields:</span>
        <For each={props.fields}>
          {(field) => {
            const token = `{${field}}`
            const title =
              field === 'hiRes'
                ? 'Insert {hiRes} (24-bit only, e.g. 24-96; empty on 16-bit)'
                : `Insert ${token}`
            return (
              <button
                type="button"
                title={title}
                class="font-mono text-xs text-accent bg-surface border border-border rounded-sm px-1.5 py-0.5 transition-colors duration-120 ease-snappy hover:bg-hover hover:border-border-strong"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => props.onInsert(token)}
              >
                {token}
              </button>
            )
          }}
        </For>
      </div>
      <Show when={props.note}>
        {(note) => <div class="leading-[1.5]">{note()}</div>}
      </Show>
    </div>
  )
}

export function FileNamingPanel(props: {
  config: NamingConfig
  issues: ValidationIssue[]
  onChange: (next: NamingConfig) => void
}) {
  let releaseFolderInput: HTMLInputElement | undefined
  let trackFileInput: HTMLInputElement | undefined
  let vaTrackInput: HTMLInputElement | undefined
  let multiDiscInput: HTMLInputElement | undefined

  const patch = (changes: Partial<NamingConfig>): void => {
    props.onChange({ ...props.config, ...changes })
  }

  const issueFor = (field: string): ValidationIssue | undefined =>
    props.issues.find((i) => i.field === field)

  const folderPreview = createMemo(() =>
    previewReleaseFolderTemplate(props.config.releaseFolderTemplate)
  )

  const folderIssue = (): ValidationIssue | undefined => {
    const existing = issueFor('releaseFolderTemplate')
    if (existing) return existing
    if (props.config.releaseFolderTemplate === '') return undefined
    const message = folderPreview().errors[0]
    return message ? { section: 'naming', field: 'releaseFolderTemplate', message } : undefined
  }

  return (
    <div class="flex flex-col gap-5">
      <section class="flex flex-col gap-4">
        <Field
          label="Release folder template"
          for="tpl-release-folder"
          issue={folderIssue()}
          hint={
            <TemplateFieldsHint
              fields={RELEASE_FOLDER_FIELDS}
              onInsert={(token) =>
                insertTokenIntoInput(
                  releaseFolderInput,
                  props.config.releaseFolderTemplate,
                  token,
                  (releaseFolderTemplate) => patch({ releaseFolderTemplate })
                )
              }
              note={
                <>
                  Literal braces use double braces (<InlineCode>{'{{'}</InlineCode> and{' '}
                  <InlineCode>{'}}'}</InlineCode>), so wrap a field in triple braces, e.g.{' '}
                  <InlineCode>{'{{{catNoOrUpc}}}'}</InlineCode> or{' '}
                  <InlineCode>{'{{{label}, {catNoOrUpc}}}'}</InlineCode>.
                </>
              }
            />
          }
        >
          <Input
            ref={(el) => (releaseFolderInput = el)}
            id="tpl-release-folder"
            surface="surface"
            mono
            invalid={Boolean(folderIssue())}
            type="text"
            value={props.config.releaseFolderTemplate}
            onInput={(e) => patch({ releaseFolderTemplate: e.currentTarget.value })}
            onKeyDown={blurOnEnter}
          />
        </Field>

        <Show when={folderPreview().warnings.length > 0}>
          <Callout tone="warning" class="py-2 px-3 text-sm">
            <div class="flex flex-col gap-0.5">
              <For each={folderPreview().warnings}>{(warning) => <div>{warning}</div>}</For>
            </div>
          </Callout>
        </Show>

        <Show
          when={
            props.config.releaseFolderTemplate.trim() !== '' &&
            folderPreview().errors.length === 0
          }
        >
          <div class="flex flex-col gap-1.5 py-2.5 px-3 border border-border rounded-md bg-surface">
            <div class="text-xs font-medium text-fg-muted">Preview</div>
            <div class="grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              <span class="text-fg-secondary">16-bit FLAC</span>
              <span class="font-mono text-fg wrap-anywhere">{folderPreview().flac16}</span>
              <span class="text-fg-secondary">24-bit FLAC</span>
              <span class="font-mono text-fg wrap-anywhere">{folderPreview().flac24}</span>
              <span class="text-fg-secondary">MP3 V0</span>
              <span class="font-mono text-fg wrap-anywhere">{folderPreview().mp3V0}</span>
            </div>
          </div>
        </Show>

        <Field
          label="Track file template"
          for="tpl-track-file"
          issue={issueFor('trackFileTemplate')}
          hint={
            <TemplateFieldsHint
              fields={TRACK_FILE_FIELDS}
              onInsert={(token) =>
                insertTokenIntoInput(
                  trackFileInput,
                  props.config.trackFileTemplate,
                  token,
                  (trackFileTemplate) => patch({ trackFileTemplate })
                )
              }
            />
          }
        >
          <Input
            ref={(el) => (trackFileInput = el)}
            id="tpl-track-file"
            surface="surface"
            mono
            invalid={Boolean(issueFor('trackFileTemplate'))}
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
            hint={
              <TemplateFieldsHint
                fields={TRACK_FILE_FIELDS}
                onInsert={(token) =>
                  insertTokenIntoInput(
                    vaTrackInput,
                    props.config.variousArtistsTrackFileTemplate,
                    token,
                    (variousArtistsTrackFileTemplate) =>
                      patch({ variousArtistsTrackFileTemplate })
                  )
                }
              />
            }
          >
            <Input
              ref={(el) => (vaTrackInput = el)}
              id="tpl-va-track"
              surface="surface"
              mono
              invalid={Boolean(issueFor('variousArtistsTrackFileTemplate'))}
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
          hint={
            <TemplateFieldsHint
              fields={MULTI_DISC_FIELDS}
              onInsert={(token) =>
                insertTokenIntoInput(
                  multiDiscInput,
                  props.config.multiDiscFolderTemplate,
                  token,
                  (multiDiscFolderTemplate) => patch({ multiDiscFolderTemplate })
                )
              }
            />
          }
        >
          <Input
            ref={(el) => (multiDiscInput = el)}
            id="tpl-multidisc"
            surface="surface"
            mono
            invalid={Boolean(issueFor('multiDiscFolderTemplate'))}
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
