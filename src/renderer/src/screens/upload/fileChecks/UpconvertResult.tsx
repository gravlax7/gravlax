import { For, Show } from 'solid-js'
import type { FileChecksSnapshot } from '@shared/types'
import {
  UPCONVERT_BLOCKED,
  hasUpconvertResults,
  upconvertFindings,
  upconvertHeadline,
  upconvertTone
} from '@shared/upload/fileChecks'
import { FileChecksResult } from './FileChecksResult'

export function UpconvertResult(props: { fileChecks: FileChecksSnapshot }) {
  const tone = () => upconvertTone(props.fileChecks)
  const findings = () => upconvertFindings(props.fileChecks)

  return (
    <Show when={hasUpconvertResults(props.fileChecks)}>
      <FileChecksResult
        tone={tone()}
        icon={tone() === 'success' ? 'check' : tone() === 'info' ? 'info' : 'alert-triangle'}
      >
        <div class="font-semibold">{upconvertHeadline(props.fileChecks)}</div>
        <Show when={findings().length > 0}>
          <div class="text-sm text-fg-secondary">{UPCONVERT_BLOCKED}</div>
          <div class="flex flex-col gap-2">
            <For each={findings()}>
              {(entry) => (
                <div class="flex items-center gap-3">
                  <span class="inline-flex items-center justify-center min-w-[3.25rem] py-2 px-3 rounded-sm font-mono text-xl font-bold tabular-nums leading-none shrink-0 bg-error/18 text-error">
                    {entry.bitDepth - entry.wastedBits}-bit
                  </span>
                  <div class="flex flex-col gap-0.5 min-w-0">
                    <span class="font-medium text-fg truncate">
                      True depth in a {entry.bitDepth}-bit file
                    </span>
                    <span class="text-sm text-fg-secondary truncate">{entry.fileName}</span>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </FileChecksResult>
    </Show>
  )
}
