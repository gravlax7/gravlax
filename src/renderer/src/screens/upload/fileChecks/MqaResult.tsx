import { For, Show } from 'solid-js'
import type { FileChecksSnapshot } from '@shared/types'
import { MQA_NOTE, mqaHeadline, mqaTone } from '@shared/upload/fileChecks'
import { FileChecksResult } from './FileChecksResult'

export function MqaResult(props: { fileChecks: FileChecksSnapshot }) {
  const tone = () => mqaTone(props.fileChecks)

  return (
    <Show when={props.fileChecks.integrity.status === 'passed' ? mqaHeadline(props.fileChecks) : null}>
      {(title) => (
        <FileChecksResult
          tone={tone()}
          icon={tone() === 'success' ? 'check' : tone() === 'warning' ? 'alert-triangle' : 'info'}
        >
          <div class="font-semibold">{title()}</div>
          <Show when={tone() === 'warning'}>
            <div class="text-sm text-fg-secondary">
              MQA files cannot be transcoded, and the edition title must include “MQA”. {MQA_NOTE}
            </div>
            <div class="grid gap-2 my-2.5">
              <For each={props.fileChecks.mqa.mqaPaths}>
                {(path) => <span class="text-sm text-fg-secondary truncate">{path}</span>}
              </For>
            </div>
          </Show>
        </FileChecksResult>
      )}
    </Show>
  )
}
