import { For, Show, createMemo, createSignal, untrack } from 'solid-js'
import type { MetadataSearchResult, MetadataSelection, UploadFlowStateJSON } from '@shared/types'
import {
  METADATA_PROVIDER_KEEP_EXISTING,
  METADATA_PROVIDER_MANUAL
} from '@shared/types/upload'
import { ProviderIcon } from '../../../components/ProviderIcon'
import { Badge, Button, Callout, Card, Field, Icon, IconButton, Input, Section } from '../../../ui'
import {
  metadataDisplayText,
  providerStatusTone,
  styleMetadataDisplay,
  type MetadataTextTone
} from '../metadataDisplay'

const METADATA_SEGMENT_TONES: Record<MetadataTextTone, string> = {
  primary: 'text-fg',
  info: 'text-info',
  warning: 'text-warning',
  secondary: 'text-fg-secondary',
  progress: 'text-progress',
  'meta-label': 'text-meta-label'
}

export function MetadataStep(props: {
  state: UploadFlowStateJSON
  onSelect: (selection: MetadataSelection) => void
}) {
  const [expandedProviders, setExpandedProviders] = createSignal<Set<string>>(new Set())
  const [releaseUrl, setReleaseUrl] = createSignal(untrack(() => props.state.metadata.selected?.url ?? ''))
  const [urlError, setUrlError] = createSignal('')
  const [resolvingUrl, setResolvingUrl] = createSignal(false)

  const manualSelected = () =>
    props.state.metadata.selected?.provider === METADATA_PROVIDER_MANUAL
  const keepExistingSelected = () =>
    props.state.metadata.selected?.provider === METADATA_PROVIDER_KEEP_EXISTING

  const toggleExpanded = (provider: string): void => {
    setExpandedProviders((prev) => {
      const next = new Set(prev)
      if (next.has(provider)) next.delete(provider)
      else next.add(provider)
      return next
    })
  }

  const isSelected = (result: MetadataSearchResult): boolean => {
    const selected = props.state.metadata.selected
    if (!selected) return false
    return (
      selected.provider === result.provider &&
      (selected.releaseId ?? '') === (result.releaseId ?? '') &&
      (selected.url ?? '') === (result.url ?? '')
    )
  }

  const loadReleaseUrl = async (): Promise<void> => {
    const url = releaseUrl().trim()
    if (!url) {
      setUrlError('Enter a supported release URL.')
      return
    }

    setResolvingUrl(true)
    setUrlError('')
    try {
      const result = await window.gravlax.upload.resolveMetadataUrl(url)
      if (!result.ok) {
        setUrlError(result.error)
        return
      }
      setReleaseUrl(result.selection.url ?? url)
      props.onSelect(result.selection)
    } catch {
      setUrlError('Could not check the release URL.')
    } finally {
      setResolvingUrl(false)
    }
  }

  return (
    <Section
      title="Metadata"
      description="Choose how Gravlax should prepare the upload metadata."
    >
      <div class="grid grid-cols-1 @lg:grid-cols-2 gap-3">
        <Card
          interactive
          selected={manualSelected()}
          onClick={() => props.onSelect({ provider: METADATA_PROVIDER_MANUAL })}
        >
          <div class="flex items-start gap-3">
            <div class="flex-1 min-w-0">
              <div class="font-semibold">Manual</div>
              <div class="text-sm text-fg-secondary">
                Review or edit the current tags. Gravlax will rewrite and standardize them even if
                you make no changes.
              </div>
            </div>
            <Show when={manualSelected()}>
              <Icon name="check" size={16} class="text-accent shrink-0" />
            </Show>
          </div>
        </Card>

        <Card
          interactive
          selected={keepExistingSelected()}
          onClick={() => props.onSelect({ provider: METADATA_PROVIDER_KEEP_EXISTING })}
        >
          <div class="flex items-start gap-3">
            <div class="flex-1 min-w-0">
              <div class="font-semibold">Keep existing tags</div>
              <div class="text-sm text-fg-secondary">
                Use the FLAC tags without writing them back to disk.
              </div>
            </div>
            <Show when={keepExistingSelected()}>
              <Icon name="check" size={16} class="text-accent shrink-0" />
            </Show>
          </div>
        </Card>
      </div>

      <form
        class="flex items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void loadReleaseUrl()
        }}
      >
        <Field label="Release URL" for="metadata-release-url" class="flex-1">
          <Input
            id="metadata-release-url"
            mono
            type="text"
            inputmode="url"
            value={releaseUrl()}
            placeholder="Release URL"
            autocomplete="off"
            spellcheck={false}
            onInput={(event) => {
              setReleaseUrl(event.currentTarget.value)
              setUrlError('')
            }}
          />
        </Field>
        <Button
          type="submit"
          loading={resolvingUrl()}
          disabled={!releaseUrl().trim()}
        >
          Load metadata
        </Button>
      </form>
      <Show when={urlError()}>
        {(error) => <Callout tone="error">{error()}</Callout>}
      </Show>

      <For
        each={(props.state.metadata.providers ?? []).filter((p) => p.status !== 'inactive')}
      >
        {(provider) => {
          const providerName = () => provider.provider ?? 'Provider'
          const results = () => provider.results ?? []
          const showAll = () => expandedProviders().has(providerName())
          const visibleResults = () =>
            showAll() ? results() : results().slice(0, 3)
          const hiddenCount = () => Math.max(0, results().length - 3)

          return (
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2">
                <span class="flex items-center gap-2 min-w-0">
                  <ProviderIcon provider={providerName()} size={18} />
                  <strong>{providerName()}</strong>
                </span>
                <Badge tone={providerStatusTone(provider.status)}>{provider.status}</Badge>
              </div>

              <For each={visibleResults()}>
                {(result) => {
                  const selected = () => isSelected(result)
                  return (
                    <div class="flex items-stretch gap-1">
                      <Card
                        interactive
                        selected={selected()}
                        class="flex-1 min-w-0"
                        onClick={() =>
                          props.onSelect({
                            provider: result.provider,
                            releaseId: result.releaseId,
                            url: result.url
                          })
                        }
                      >
                        <div class="flex items-start gap-3">
                          <div class="flex-1 min-w-0">
                            <MetadataResultDisplay result={result} />
                            <Show when={result.url}>
                              <div class="font-mono text-sm text-fg-muted mt-1 wrap-anywhere">
                                {result.url}
                              </div>
                            </Show>
                          </div>
                          <Show when={selected()}>
                            <Icon name="check" size={16} class="text-accent shrink-0" />
                          </Show>
                        </div>
                      </Card>
                      <Show when={result.url}>
                        <IconButton
                          icon="external-link"
                          label="Open on provider site"
                          size="sm"
                          onClick={(event: MouseEvent) => {
                            event.stopPropagation()
                            void window.gravlax.shell.openExternal(result.url!)
                          }}
                        />
                      </Show>
                    </div>
                  )
                }}
              </For>

              <Show when={hiddenCount() > 0 && !showAll()}>
                <Button
                  variant="link"
                  class="self-start"
                  onClick={() => toggleExpanded(providerName())}
                >
                  Show all {results().length} results
                </Button>
              </Show>
              <Show when={showAll() && results().length > 3}>
                <Button
                  variant="link"
                  class="self-start"
                  onClick={() => toggleExpanded(providerName())}
                >
                  Show fewer
                </Button>
              </Show>
            </div>
          )
        }}
      </For>
    </Section>
  )
}

function MetadataResultDisplay(props: { result: MetadataSearchResult }) {
  const segments = createMemo(() =>
    styleMetadataDisplay(metadataDisplayText(props.result), props.result)
  )

  return (
    <For each={segments()}>
      {(segment) => <span class={METADATA_SEGMENT_TONES[segment.tone]}>{segment.text}</span>}
    </For>
  )
}
