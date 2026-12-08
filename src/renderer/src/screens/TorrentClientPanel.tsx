import { Show, createEffect, createSignal, untrack } from 'solid-js'
import type { TorrentClientConfig, ValidationIssue } from '@shared/types/config'
import { blurOnEnter } from '../keybinds'
import { Divider, Input, SegmentedControl } from '../ui'
import {
  ConnectionTestAction,
  Field,
  SensitiveInput,
  ToggleField
} from './SettingsPrimitives'

export function TorrentClientPanel(props: {
  config: TorrentClientConfig
  seedboxEnabled: boolean
  seedboxRemotePath: string
  issues: ValidationIssue[]
  revealed: Record<string, boolean>
  onReveal: (field: string) => void
  onChange: (next: TorrentClientConfig) => void
}) {
  const hasStoredBasicAuth = (): boolean =>
    props.config.basicAuthUsername !== '' || props.config.basicAuthPassword !== ''

  const [basicAuthOpen, setBasicAuthOpen] = createSignal(untrack(() => hasStoredBasicAuth()))
  const [hasTestActivity, setHasTestActivity] = createSignal(false)
  let internalBasicAuthEdit = false

  const connectionKey = (): string =>
    JSON.stringify(
      props.config.useApiKey
        ? [props.config.url, props.config.allowInsecureHTTP, true, props.config.apiKey]
        : [
            props.config.url,
            props.config.allowInsecureHTTP,
            false,
            props.config.username,
            props.config.password,
            props.config.basicAuthUsername,
            props.config.basicAuthPassword
          ]
    )

  createEffect(
    () => hasStoredBasicAuth(),
    (stored) => {
      if (stored) setBasicAuthOpen(true)
      else if (!internalBasicAuthEdit) setBasicAuthOpen(false)
      internalBasicAuthEdit = false
    }
  )

  const patch = (changes: Partial<TorrentClientConfig>): void => {
    props.onChange({ ...props.config, ...changes })
  }

  const issueFor = (...fields: string[]): ValidationIssue | undefined =>
    props.issues.find((issue) => fields.includes(issue.field))

  const isRevealed = (field: string): boolean => Boolean(props.revealed[`torrentClient.${field}`])

  const savePathPlaceholder = (): string => {
    if (!props.seedboxEnabled) return '/path/to/seeding'
    const remote = props.seedboxRemotePath.trim()
    return remote ? `Default: ${remote}` : 'Seedbox remote path'
  }

  return (
    <div class="flex flex-col gap-5">
      <div class="flex items-center justify-between gap-4 flex-wrap">
        <ToggleField
          on={props.config.enabled}
          label="Enable qBittorrent"
          onChange={(enabled) => patch({ enabled })}
        />

        <ConnectionTestAction
          connectionKey={connectionKey}
          disabled={props.config.url.trim() === ''}
          onStateChange={setHasTestActivity}
          onTest={async () => {
            const res = await window.gravlax.config.testTorrentClient(structuredClone(props.config))
            if (!res.ok) return res
            return {
              ok: true,
              detail: res.version ? `qBittorrent ${res.version}` : 'Connected'
            }
          }}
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

          <Field label="WebUI URL" for="tc-url" issue={issueFor('url')}>
            <Input
              id="tc-url"
              surface="surface"
              mono
              invalid={Boolean(issueFor('url'))}
              type="text"
              placeholder="http://127.0.0.1:8080"
              value={props.config.url}
              onInput={(e) => patch({ url: e.currentTarget.value })}
              onKeyDown={blurOnEnter}
            />
          </Field>

          <ToggleField
            on={props.config.allowInsecureHTTP}
            label="Allow HTTP on trusted LAN"
            description="Plain HTTP to a private LAN IP. Credentials are sent unencrypted."
            onChange={(allowInsecureHTTP) => patch({ allowInsecureHTTP })}
          />
        </section>

        <Divider />

        <section class="flex flex-col gap-4">
          <h3 class="m-0 text-lg font-bold text-fg leading-[1.25]">Authentication</h3>

          <div>
            <SegmentedControl
              value={props.config.useApiKey ? 'apiKey' : 'password'}
              options={[
                { value: 'password', label: 'Username & password' },
                { value: 'apiKey', label: 'API key' }
              ]}
              onChange={(mode) => patch({ useApiKey: mode === 'apiKey' })}
            />
          </div>

          <Show
            when={props.config.useApiKey}
            fallback={
              <>
                <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3 items-start">
                  <Field label="Username" for="tc-username" issue={issueFor('username')}>
                    <Input
                      id="tc-username"
                      surface="surface"
                      mono
                      invalid={Boolean(issueFor('username'))}
                      type="text"
                      value={props.config.username}
                      onInput={(e) => patch({ username: e.currentTarget.value })}
                      onKeyDown={blurOnEnter}
                    />
                  </Field>

                  <Field label="Password" for="tc-password" issue={issueFor('password')}>
                    <SensitiveInput
                      id="tc-password"
                      label="Password"
                      value={props.config.password}
                      invalid={Boolean(issueFor('password'))}
                      revealed={isRevealed('password')}
                      onReveal={() => props.onReveal('password')}
                      onInput={(password) => patch({ password })}
                    />
                  </Field>
                </div>

                <ToggleField
                  on={basicAuthOpen()}
                  label="HTTP basic auth"
                  description="For seedboxes with HTTP basic auth in front of the WebUI."
                  onChange={(open) => {
                    setBasicAuthOpen(open)
                    if (!open && hasStoredBasicAuth()) {
                      patch({ basicAuthUsername: '', basicAuthPassword: '' })
                    }
                  }}
                />

                <Show when={basicAuthOpen()}>
                  <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3 items-start">
                    <Field
                      label="Basic auth username"
                      for="tc-basic-user"
                      issue={issueFor('basicAuthUsername')}
                    >
                      <Input
                        id="tc-basic-user"
                        surface="surface"
                        mono
                        invalid={Boolean(issueFor('basicAuthUsername'))}
                        type="text"
                        value={props.config.basicAuthUsername}
                        onInput={(e) => {
                          internalBasicAuthEdit = true
                          patch({ basicAuthUsername: e.currentTarget.value })
                        }}
                        onKeyDown={blurOnEnter}
                      />
                    </Field>

                    <Field
                      label="Basic auth password"
                      for="tc-basic-pass"
                      issue={issueFor('basicAuthPassword')}
                    >
                      <SensitiveInput
                        id="tc-basic-pass"
                        label="Basic auth password"
                        value={props.config.basicAuthPassword}
                        invalid={Boolean(issueFor('basicAuthPassword'))}
                        revealed={isRevealed('basicAuthPassword')}
                        onReveal={() => props.onReveal('basicAuthPassword')}
                        onInput={(basicAuthPassword) => {
                          internalBasicAuthEdit = true
                          patch({ basicAuthPassword })
                        }}
                      />
                    </Field>
                  </div>
                </Show>
              </>
            }
          >
            <Field
              label="API key"
              for="tc-api-key"
              issue={issueFor('apiKey', 'useApiKey')}
              hint="Generate one in qBittorrent Settings → Web UI → API Key. Recommended for qBittorrent 5.2+."
            >
              <SensitiveInput
                id="tc-api-key"
                label="API key"
                value={props.config.apiKey}
                invalid={Boolean(issueFor('apiKey', 'useApiKey'))}
                revealed={isRevealed('apiKey')}
                onReveal={() => props.onReveal('apiKey')}
                onInput={(apiKey) => patch({ apiKey })}
              />
            </Field>
          </Show>
        </section>

        <Divider />

        <section class="flex flex-col gap-4">
          <h3 class="m-0 text-lg font-bold text-fg leading-[1.25]">Torrents</h3>

          <div>
            <SegmentedControl
              value={props.config.useAutoTMM ? 'auto' : 'manual'}
              options={[
                { value: 'manual', label: 'Save path' },
                { value: 'auto', label: 'Automatic torrent management' }
              ]}
              onChange={(mode) => patch({ useAutoTMM: mode === 'auto' })}
            />
          </div>

          <Show
            when={props.config.useAutoTMM}
            fallback={
              <div class="grid grid-cols-1 @lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3 items-start">
                <Field
                  label="Save path"
                  for="tc-save-path"
                  issue={issueFor('savePath')}
                  hint={
                    props.seedboxEnabled
                      ? 'Leave empty to use the Seedbox remote path, or set the mount qBittorrent sees.'
                      : 'Path to the release folder as qBittorrent sees it.'
                  }
                >
                  <Input
                    id="tc-save-path"
                    surface="surface"
                    mono
                    invalid={Boolean(issueFor('savePath'))}
                    type="text"
                    placeholder={savePathPlaceholder()}
                    value={props.config.savePath}
                    onInput={(e) => patch({ savePath: e.currentTarget.value })}
                    onKeyDown={blurOnEnter}
                  />
                </Field>

                <Field label="Category" for="tc-category-opt" issue={issueFor('category')}>
                  <Input
                    id="tc-category-opt"
                    surface="surface"
                    mono
                    invalid={Boolean(issueFor('category'))}
                    type="text"
                    placeholder="Optional"
                    value={props.config.category}
                    onInput={(e) => patch({ category: e.currentTarget.value })}
                    onKeyDown={blurOnEnter}
                  />
                </Field>
              </div>
            }
          >
            <Field
              label="Category"
              for="tc-category-req"
              compact
              issue={issueFor('category')}
              hint="qBittorrent uses this category's save path."
            >
              <Input
                id="tc-category-req"
                surface="surface"
                mono
                invalid={Boolean(issueFor('category'))}
                type="text"
                placeholder="music"
                value={props.config.category}
                onInput={(e) => patch({ category: e.currentTarget.value })}
                onKeyDown={blurOnEnter}
              />
            </Field>
          </Show>

          <ToggleField
            on={props.config.startPaused}
            label="Start torrents paused"
            onChange={(startPaused) => patch({ startPaused })}
          />
        </section>
      </div>
    </div>
  )
}
