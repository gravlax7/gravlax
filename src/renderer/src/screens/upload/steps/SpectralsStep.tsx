import { For, Show } from 'solid-js'
import type { UploadFlowStateJSON } from '@shared/types'
import { lossyReportLabel, lossyReportPhrase } from '@shared/upload/lossyReport'
import { toggleSpectralId } from '@shared/upload/spectralIds'
import {
  Button,
  Card,
  Callout,
  Icon,
  ProgressBar,
  Section,
  SegmentedControl,
  Skeleton
} from '../../../ui'
import { spectralUrl } from '../pathUtil'

export function SpectralsStep(props: {
  state: UploadFlowStateJSON
  spectrals: Array<{ full: string; zoom: string; index: number; filename: string }>
  onOpenLightbox: (index: number) => void
}) {
  const task = () => props.state.background.tasks.find((t) => t.id === 'spectrals')
  const selectedIds = () => props.state.draft.spectralIds
  const isSelected = (index: number) => selectedIds().includes(index)
  const toggle = (index: number) =>
    void window.gravlax.upload.setSpectralIds(toggleSpectralId(selectedIds(), index))
  const generating = () =>
    (task()?.status === 'running' || task()?.status === 'queued') && props.spectrals.length === 0

  const lightboxIndexFor = (pair: { full: string; zoom: string }, useZoom: boolean): number => {
    const images = props.spectrals.flatMap((s) => [
      { src: s.full, label: s.filename },
      { src: s.zoom, label: `${s.filename} (zoom)` }
    ])
    const src = useZoom ? pair.zoom : pair.full
    return images.findIndex((img) => img.src === src)
  }

  return (
    <Section
      title="Spectrals"
      description="Click a card to select spectrals for the description. Click an image to enlarge it."
    >
      <Show when={task()}>
        {(t) => (
          <div>
            <div
              class={[
                'whitespace-pre-wrap',
                t().status === 'failed' ? 'text-error' : 'text-fg'
              ]}
            >
              {t().detail || t().status}
            </div>
            <Show when={t().progressTotal > 0 && (t().status === 'running' || t().status === 'queued')}>
              <ProgressBar value={t().progressCurrent} max={t().progressTotal} />
            </Show>
          </div>
        )}
      </Show>

      <div class="flex items-center gap-3 flex-wrap">
        <span class="font-medium">Lossy report</span>
        <SegmentedControl
          value={props.state.draft.lossyMaster ? 'lossy' : 'not-lossy'}
          options={[
            { value: 'not-lossy', label: 'Not lossy' },
            { value: 'lossy', label: lossyReportLabel(props.state.draft.sourceMedia) }
          ]}
          onChange={(value: string) => void window.gravlax.upload.setLossyMaster(value === 'lossy')}
        />
      </div>

      <Show when={props.spectrals[0]}>
        <Button
          variant="ghost"
          size="sm"
          class="self-start"
          onClick={() => void window.gravlax.shell.revealPath(props.spectrals[0]!.full)}
        >
          <Icon name="external-link" size={14} />
          Reveal in Finder/Explorer
        </Button>
      </Show>

      <Show when={props.spectrals.length > 0}>
        <div class="flex justify-between items-center gap-2">
          <div class="font-semibold">
            Will be hosted and added to the torrent description: {selectedIds().length} of{' '}
            {props.spectrals.length}
          </div>
          <div class="flex gap-2">
            <Button
              size="sm"
              onClick={() =>
                void window.gravlax.upload.setSpectralIds(props.spectrals.map((s) => s.index))
              }
            >
              Select all
            </Button>
            <Button size="sm" onClick={() => void window.gravlax.upload.setSpectralIds([])}>
              Select none
            </Button>
          </div>
        </div>
        <Show when={selectedIds().length === 0}>
          <Callout tone="warning">
            {props.state.draft.lossyMaster
              ? `A ${lossyReportPhrase(props.state.draft.sourceMedia)} report needs at least one spectral. Select the tracks that show the problem.`
              : 'No spectrals selected — the release description will not show any.'}
          </Callout>
        </Show>
      </Show>

      <div class="grid gap-3">
        <Show
          when={!generating()}
          fallback={
            <For each={[1, 2, 3]}>
              {() => (
                <Card class="flex flex-col gap-2">
                  <Skeleton class="h-3.5 w-2/5" />
                  <Skeleton class="h-30 w-full" />
                </Card>
              )}
            </For>
          }
        >
          <For each={props.spectrals}>
            {(pair) => (
              <Card
                class="relative isolate flex flex-col gap-2 has-[label:hover]:border-accent has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-accent has-[input:focus-visible]:outline-offset-2"
                selected={isSelected(pair.index)}
              >
                {/* Extend the native checkbox label across the card, below the image buttons. */}
                <label class="flex items-center gap-2 text-sm text-fg-secondary cursor-pointer select-none after:content-[''] after:absolute after:inset-0 after:z-0 after:rounded-md">
                  <input
                    type="checkbox"
                    aria-label={`Include spectrals for ${pair.filename} in the description`}
                    checked={isSelected(pair.index)}
                    onChange={() => toggle(pair.index)}
                  />
                  <span class="font-mono flex-1 min-w-0 text-fg wrap-anywhere">
                    {pair.filename}
                  </span>
                  <span
                    class={[
                      'py-1 px-2 rounded-sm font-medium',
                      isSelected(pair.index) ? 'bg-accent text-accent-fg' : 'bg-hover'
                    ]}
                    aria-hidden="true"
                  >
                    {isSelected(pair.index) ? 'Selected' : 'Select'}
                  </span>
                </label>
                <div class="flex gap-2 items-stretch">
                  <button
                    type="button"
                    class="relative z-[1] flex-[1_1_86%] p-0 border border-border rounded-sm bg-surface cursor-zoom-in overflow-hidden leading-none"
                    aria-label={`Enlarge full spectral for ${pair.filename}`}
                    onClick={() => props.onOpenLightbox(lightboxIndexFor(pair, false))}
                  >
                    <img
                      src={spectralUrl(pair.full)}
                      alt={`Full spectral for ${pair.filename}`}
                      class="block w-full h-auto"
                    />
                  </button>
                  <button
                    type="button"
                    class="relative z-[1] flex-[0_0_14%] min-w-[60px] p-0 border border-border rounded-sm bg-surface cursor-zoom-in overflow-hidden leading-none"
                    aria-label={`Enlarge zoom spectral for ${pair.filename}`}
                    onClick={() => props.onOpenLightbox(lightboxIndexFor(pair, true))}
                  >
                    <img
                      src={spectralUrl(pair.zoom)}
                      alt={`Zoom spectral for ${pair.filename}`}
                      class="block w-full h-auto"
                    />
                  </button>
                </div>
              </Card>
            )}
          </For>
        </Show>
      </div>
    </Section>
  )
}
