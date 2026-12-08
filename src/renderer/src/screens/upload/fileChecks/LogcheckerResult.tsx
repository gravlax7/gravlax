import { For, Show } from 'solid-js'
import type { FileChecksSnapshot } from '@shared/types'
import {
  hasLogResults,
  logHeadline,
  logScores,
  logTone
} from '@shared/upload/fileChecks'
import { FileChecksResult } from './FileChecksResult'

export function LogcheckerResult(props: { fileChecks: FileChecksSnapshot }) {
  const tone = () => logTone(props.fileChecks)
  const scores = () => logScores(props.fileChecks)

  return (
    <Show when={hasLogResults(props.fileChecks)}>
      <FileChecksResult
        tone={tone()}
        icon={tone() === 'success' ? 'check' : tone() === 'warning' ? 'alert-triangle' : 'info'}
      >
        <div class="font-semibold">{logHeadline(props.fileChecks)}</div>
        <Show when={scores().length > 0}>
          <div class="flex flex-col gap-2">
            <For each={scores()}>
              {(entry) => (
                <div class="flex items-center gap-3">
                  <span
                    class={[
                      'inline-flex items-center justify-center min-w-[3.25rem] py-2 px-3 rounded-sm font-mono text-xl font-bold tabular-nums leading-none shrink-0',
                      entry.score === 100
                        ? 'bg-success/18 text-success'
                        : 'bg-warning/18 text-warning'
                    ]}
                  >
                    {entry.score}
                  </span>
                  <div class="flex flex-col gap-0.5 min-w-0">
                    <span class="font-medium text-fg truncate">{entry.tracker}</span>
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
