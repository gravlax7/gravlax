import { For } from 'solid-js'
import type { FileChecksSnapshot } from '@shared/types'
import { audioLimitFindings } from '@shared/upload/fileChecks'
import { FileChecksResult } from './FileChecksResult'

export function AudioLimitsResult(props: { fileChecks: FileChecksSnapshot }) {
  return (
    <For each={audioLimitFindings(props.fileChecks)}>
      {(finding) => (
        <FileChecksResult tone="error" icon="alert-triangle">
          <div class="font-semibold">{finding.headline}</div>
          <div class="text-sm text-fg-secondary">{finding.detail}</div>
          <div class="grid gap-2 my-2.5">
            <For each={finding.tracks}>
              {(track) => <span class="text-sm text-fg-secondary truncate">{track}</span>}
            </For>
          </div>
        </FileChecksResult>
      )}
    </For>
  )
}
