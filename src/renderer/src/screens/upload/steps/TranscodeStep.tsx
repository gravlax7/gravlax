import { For, Show, createMemo } from 'solid-js'
import type { UploadFlowStateJSON } from '@shared/types'
import { validateStateTranscodeFolderNames } from '@shared/upload/naming'
import { isTranscodeBusy } from '@shared/upload/stepGating'
import { blurOnEnter } from '../../../keybinds'
import {
  Badge,
  Button,
  Card,
  Callout,
  IconButton,
  Input,
  ProgressBar,
  Section,
  Toggle
} from '../../../ui'

export function TranscodeStep(props: { state: UploadFlowStateJSON }) {
  const task = () => props.state.background.tasks.find((t) => t.id === 'transcode')
  const busy = () => isTranscodeBusy(props.state.transcode)
  const locked = () =>
    (props.state.upload.submissions ?? []).some((item) => item.status === 'done') ||
    props.state.upload.phase === 'submitting' ||
    props.state.seed.phase !== 'idle'
  const folderErrors = createMemo(() => validateStateTranscodeFolderNames(props.state))
  const hardBlocked = () =>
    (props.state.transcode?.inspection?.blockers ?? []).some(
      (b) => b.kind === 'lossy' || b.kind === 'empty'
    )

  const toggleOption = (optionId: string): void => {
    const current = new Set(props.state.transcode?.selectedOptionIds ?? [])
    if (current.has(optionId)) current.delete(optionId)
    else current.add(optionId)
    void window.gravlax.upload.setTranscodeSelection([...current])
  }

  const jobForOption = (optionId: string) =>
    (props.state.transcode?.jobs ?? []).find((j) => j.optionId === optionId)

  const jobStatusLabel = (status: string | undefined): string => {
    switch (status) {
      case 'queued':
        return 'Queued'
      case 'running':
        return 'Running'
      case 'succeeded':
        return 'Done'
      case 'failed':
        return 'Failed'
      default:
        return ''
    }
  }

  const jobTone = (status: string | undefined): 'neutral' | 'success' | 'error' | 'info' => {
    if (status === 'failed') return 'error'
    if (status === 'succeeded') return 'success'
    if (status === 'running' || status === 'queued') return 'info'
    return 'neutral'
  }

  return (
    <Section title="Transcode" description="Prepare alternate formats for upload.">
      <Show when={task()}>
        {(t) => (
          <div>
            <div>{t().detail || t().status}</div>
            <Show when={t().progressTotal > 0 && props.state.transcode?.phase === 'running'}>
              <ProgressBar value={t().progressCurrent} max={t().progressTotal} />
              <div class="font-mono text-sm text-fg-secondary mt-1">{t().progressLabel}</div>
            </Show>
          </div>
        )}
      </Show>

      <Show when={props.state.transcode?.inspection}>
        {(inspection) => (
          <>
            <Card class="grid gap-1">
              <div>
                <strong>More info:</strong> {inspection().encoding}
                <Show when={inspection().sampleRate > 0}>
                  {` (${(inspection().sampleRate / 1000).toFixed(1)} kHz)`}
                </Show>
              </div>
              <div>
                <strong>Tracks:</strong> {inspection().trackCount}
              </div>
              <Show when={inspection().hybrid}>
                <div class="text-warning">
                  Mixed bit depths / sample rates — flagged as hybrid.
                </div>
              </Show>
            </Card>

            <Show when={inspection().blockers.length > 0}>
              <div class="flex flex-col gap-2">
                <For each={inspection().blockers}>
                  {(blocker) => (
                    <Callout
                      tone={
                        blocker.kind === 'lossy' || blocker.kind === 'empty' ? 'error' : 'warning'
                      }
                    >
                      {blocker.message}
                    </Callout>
                  )}
                </For>
              </div>
            </Show>

            <Show when={!hardBlocked() && inspection().options.length > 0}>
              <div class="flex justify-between items-center gap-2">
                <div class="font-semibold">Formats to prepare</div>
                <div class="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy()}
                    onClick={() =>
                      void window.gravlax.upload.setTranscodeSelection(
                        inspection().options.map((o) => o.id)
                      )
                    }
                  >
                    Select all
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy()}
                    onClick={() => void window.gravlax.upload.setTranscodeSelection([])}
                  >
                    Select none
                  </Button>
                </div>
              </div>

              <div class="flex flex-col gap-2">
                <For each={inspection().options}>
                  {(option) => {
                    const selected = () =>
                      (props.state.transcode?.selectedOptionIds ?? []).includes(option.id)
                    const override = () =>
                      props.state.transcode?.folderNameOverrides?.[option.id]
                    const errors = () => folderErrors()[option.id] ?? []
                    const job = () => jobForOption(option.id)
                    return (
                      <Card
                        interactive={!busy()}
                        selected={selected()}
                        onClick={() => {
                          if (busy()) return
                          toggleOption(option.id)
                        }}
                      >
                        <div class="flex gap-3 items-start">
                          <input
                            type="checkbox"
                            checked={selected()}
                            disabled={busy()}
                            onChange={() => toggleOption(option.id)}
                            onClick={(event) => event.stopPropagation()}
                          />
                          <div class="flex-1 min-w-0 flex flex-col gap-1.5">
                            <div class="font-semibold">{option.name}</div>
                            <div
                              class="flex items-center gap-2 min-w-0"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <span class="text-fg-secondary shrink-0">→</span>
                              <Input
                                density="compact"
                                mono
                                class="flex-1 min-w-0"
                                disabled={!selected() || busy() || locked()}
                                value={override() ?? option.outputFolderName}
                                onChange={(event) =>
                                  void window.gravlax.upload.setTranscodeFolderNameOverride(
                                    option.id,
                                    event.currentTarget.value
                                  )
                                }
                                onKeyDown={blurOnEnter}
                                aria-label={`Output folder name for ${option.name}`}
                              />
                              <IconButton
                                icon="refresh-cw"
                                label={`Reset folder name for ${option.name}`}
                                size="sm"
                                disabled={!override() || !selected() || busy() || locked()}
                                onClick={() =>
                                  void window.gravlax.upload.setTranscodeFolderNameOverride(
                                    option.id
                                  )
                                }
                              />
                            </div>
                            <For each={errors()}>
                              {(error) => <div class="text-error text-sm">{error}</div>}
                            </For>
                            <Show when={job()?.status}>
                              <Badge tone={jobTone(job()?.status)}>
                                {jobStatusLabel(job()?.status)}
                                <Show when={job()?.error}>: {job()?.error}</Show>
                              </Badge>
                            </Show>
                          </div>
                        </div>
                      </Card>
                    )
                  }}
                </For>
              </div>

              <div class={['flex items-center gap-2', busy() && 'opacity-60']}>
                <Toggle
                  on={props.state.transcode?.essentialOnly ?? true}
                  onChange={(on) => {
                    if (busy()) return
                    void window.gravlax.upload.setTranscodeEssentialOnly(on)
                  }}
                  label="Copy essential only"
                />
                <span class="text-fg-secondary text-sm">
                  Only images next to audio; folders without audio are dropped
                </span>
              </div>
            </Show>

            <Show when={!hardBlocked() && inspection().options.length === 0}>
              <div class="text-fg-secondary">No formats available for this release.</div>
            </Show>
          </>
        )}
      </Show>

      <Show when={!props.state.transcode?.inspection && !props.state.transcode?.error}>
        <div class="text-fg-secondary">Waiting for transcode inspection…</div>
      </Show>
      <Show when={props.state.transcode?.error && !props.state.transcode?.inspection}>
        <Callout tone="error">{props.state.transcode?.error}</Callout>
      </Show>
    </Section>
  )
}
