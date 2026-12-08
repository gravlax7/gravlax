import { For, Show, createMemo } from 'solid-js'
import type { ReleaseAudioProfile } from '@shared/types'
import { FileChecksResult } from './FileChecksResult'

function mostCommonValue(values: number[]): number | undefined {
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  const highestCount = Math.max(0, ...counts.values())
  const mostCommon = [...counts.entries()].filter(([, count]) => count === highestCount)
  return mostCommon.length === 1 ? mostCommon[0]?.[0] : undefined
}

export function AudioSettingsResult(props: { audio: ReleaseAudioProfile }) {
  const mixed = () => props.audio.mixedBitDepth || props.audio.mixedSampleRate
  const commonBitDepth = createMemo(() =>
    mostCommonValue(props.audio.tracks.map((track) => track.bitDepth))
  )
  const commonSampleRate = createMemo(() =>
    mostCommonValue(props.audio.tracks.map((track) => track.sampleRate))
  )
  const bitDepthDiffers = (bitDepth: number) =>
    props.audio.mixedBitDepth &&
    (commonBitDepth() === undefined || bitDepth !== commonBitDepth())
  const sampleRateDiffers = (sampleRate: number) =>
    props.audio.mixedSampleRate &&
    (commonSampleRate() === undefined || sampleRate !== commonSampleRate())

  const valueClass = (differs: boolean) => [
    'font-mono inline-flex justify-center py-[3px] px-[7px] border rounded-sm whitespace-nowrap',
    differs
      ? 'border-warning/45 bg-warning/16 text-warning font-semibold'
      : 'border-border bg-fg-secondary/6 text-fg-secondary'
  ]

  return (
    <Show when={mixed()}>
      <FileChecksResult tone="warning" icon="alert-triangle">
        <div class="font-semibold">Mixed FLAC audio properties</div>
        <div class="text-sm text-fg-secondary">
          Check your source records and make sure the files were supplied this way.
        </div>
        <div class="text-fg-muted text-xs">Highlighted values show where properties differ.</div>
        <div class="grid gap-[3px] mt-2">
          <div
            class="grid grid-cols-[minmax(0,1fr)_88px_104px] items-center gap-2 px-2 pb-[3px] text-fg-muted text-xs font-medium tracking-[0.04em] uppercase"
            aria-hidden="true"
          >
            <span>Track</span>
            <span>Bit depth</span>
            <span>Sample rate</span>
          </div>
          <For each={props.audio.tracks}>
            {(track) => {
              const differs = () =>
                bitDepthDiffers(track.bitDepth) || sampleRateDiffers(track.sampleRate)
              return (
                <div
                  class={[
                    'grid grid-cols-[minmax(0,1fr)_88px_104px] items-center gap-2 min-h-8 py-[3px] px-2 border rounded-sm text-sm',
                    differs() ? 'border-warning/24 bg-warning/5' : 'border-transparent'
                  ]}
                >
                  <span class="font-mono min-w-0 wrap-anywhere">{track.relativePath}</span>
                  <span class={valueClass(bitDepthDiffers(track.bitDepth))}>
                    {track.bitDepth} bit
                  </span>
                  <span class={valueClass(sampleRateDiffers(track.sampleRate))}>
                    {(track.sampleRate / 1000).toFixed(1)} kHz
                  </span>
                </div>
              )
            }}
          </For>
        </div>
      </FileChecksResult>
    </Show>
  )
}
