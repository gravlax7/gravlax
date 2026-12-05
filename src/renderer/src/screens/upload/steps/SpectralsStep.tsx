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
import { fileUrl, isWeb } from '../../../host'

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

  const detailColor = (): string => {
    if (task()?.status === 'failed') return 'var(--error)'
    return 'var(--fg-primary)'
  }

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
          <div class="spectrals-status">
            <div style={{ color: detailColor(), 'white-space': 'pre-wrap' }}>
              {t().detail || t().status}
            </div>
            <Show when={t().progressTotal > 0 && (t().status === 'running' || t().status === 'queued')}>
              <ProgressBar value={t().progressCurrent} max={t().progressTotal} />
            </Show>
          </div>
        )}
      </Show>

      <div class="spectrals-lossy">
        <span class="spectrals-lossy-label">Lossy report</span>
        <SegmentedControl
          value={props.state.draft.lossyMaster ? 'lossy' : 'not-lossy'}
          options={[
            { value: 'not-lossy', label: 'Not lossy' },
            { value: 'lossy', label: lossyReportLabel(props.state.draft.sourceMedia) }
          ]}
          onChange={(value: string) => void window.gravlax.upload.setLossyMaster(value === 'lossy')}
        />
      </div>

      <Show when={!isWeb() && props.spectrals[0]}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void window.gravlax.shell.revealPath(props.spectrals[0]!.full)}
        >
          <Icon name="external-link" size={14} />
          Reveal in Finder/Explorer
        </Button>
      </Show>

      <Show when={props.spectrals.length > 0}>
        <div class="spectrals-select-header">
          <div class="spectrals-select-title">
            Will be hosted and added to the torrent description: {selectedIds().length} of{' '}
            {props.spectrals.length}
          </div>
          <div class="spectrals-select-actions">
            <button
              type="button"
              onClick={() =>
                void window.gravlax.upload.setSpectralIds(props.spectrals.map((s) => s.index))
              }
            >
              Select all
            </button>
            <button type="button" onClick={() => void window.gravlax.upload.setSpectralIds([])}>
              Select none
            </button>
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

      <div class="spectrals-gallery">
        <Show
          when={!generating()}
          fallback={
            <For each={[1, 2, 3]}>
              {() => (
                <Card class="spectral-card">
                  <Skeleton height="14px" width="40%" />
                  <Skeleton height="120px" />
                </Card>
              )}
            </For>
          }
        >
          <For each={props.spectrals}>
            {(pair) => {
              return (
                <Card class="spectral-card" selected={isSelected(pair.index)}>
                  <label class="spectral-host-toggle">
                    <input
                      type="checkbox"
                      aria-label={`Include spectrals for ${pair.filename} in the description`}
                      checked={isSelected(pair.index)}
                      onChange={() => toggle(pair.index)}
                    />
                    <span class="mono spectral-filename">{pair.filename}</span>
                    <span class="spectral-selection-status" aria-hidden="true">
                      {isSelected(pair.index) ? 'Selected' : 'Select'}
                    </span>
                  </label>
                  <div class="spectral-thumbs">
                    <button
                      type="button"
                      class="spectral-thumb spectral-thumb-full"
                      aria-label={`Enlarge full spectral for ${pair.filename}`}
                      onClick={() => props.onOpenLightbox(lightboxIndexFor(pair, false))}
                    >
                      <img src={fileUrl(pair.full)} alt={`Full spectral for ${pair.filename}`} />
                    </button>
                    <button
                      type="button"
                      class="spectral-thumb spectral-thumb-zoom"
                      aria-label={`Enlarge zoom spectral for ${pair.filename}`}
                      onClick={() => props.onOpenLightbox(lightboxIndexFor(pair, true))}
                    >
                      <img src={fileUrl(pair.zoom)} alt={`Zoom spectral for ${pair.filename}`} />
                    </button>
                  </div>
                </Card>
              )
            }}
          </For>
        </Show>
      </div>
    </Section>
  )
}
