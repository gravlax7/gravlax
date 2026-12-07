import { For, Show } from 'solid-js'
import type { UploadFlowStateJSON } from '@shared/types'
import {
  flacIntegrityRepairAllowed,
  integrityHeadline,
  integrityTone
} from '@shared/upload/fileChecks'
import { Button } from '../../../ui'
import { FileChecksResult } from './FileChecksResult'

export function IntegrityResult(props: { state: UploadFlowStateJSON }) {
  const fileChecks = () => props.state.fileChecks
  const integrity = () => fileChecks().integrity
  const tone = () => integrityTone(fileChecks())
  const repairAllowed = () => flacIntegrityRepairAllowed(props.state)

  return (
    <Show when={integrity().status !== 'idle'}>
      <FileChecksResult tone={tone()} icon={tone() === 'success' ? 'check' : 'alert-triangle'}>
        <div class="font-semibold">{integrityHeadline(fileChecks())}</div>
        <Show when={integrity().failures.length > 0}>
          <div class="grid gap-2 my-2.5">
            <For each={integrity().failures}>
              {(failure) => (
                <div class="grid gap-0.5">
                  <span class="text-sm text-fg-secondary truncate">{failure.relativePath}</span>
                  <span class="text-sm text-fg-secondary">{failure.message}</span>
                </div>
              )}
            </For>
          </div>
          <Button
            size="sm"
            onClick={() => void window.gravlax.upload.repairFlacIntegrity()}
            disabled={!repairAllowed()}
          >
            Repair failed FLACs
          </Button>
          <Show when={!repairAllowed()}>
            <div class="text-sm text-fg-secondary">
              Repair is unavailable after upload or seeding has started.
            </div>
          </Show>
        </Show>
        <Show when={integrity().repairErrors.length > 0}>
          <div class="text-sm text-fg-secondary">
            {integrity().repairErrors.length} repair attempt{integrity().repairErrors.length === 1 ? '' : 's'} failed. See the log for details.
          </div>
        </Show>
      </FileChecksResult>
    </Show>
  )
}
