import { For, Show, createSignal } from 'solid-js'
import type { ReleaseStructureIssue, UploadFlowStateJSON } from '@shared/types'
import { Button } from '../../../ui'
import { FileChecksResult } from './FileChecksResult'

export function StructureResult(props: { state: UploadFlowStateJSON }) {
  const [busyIds, setBusyIds] = createSignal<string[]>([])
  const structure = () => props.state.fileChecks.structure
  const suspicious = () => structure().issues.filter((item) => item.rule === 'suspicious-extension')
  const blockers = () => structure().issues.filter((item) => item.rule !== 'suspicious-extension')
  const pendingSuspicious = () => suspicious().filter((item) => item.decision === 'pending')
  const busy = (id: string) => busyIds().includes(id)

  const resolve = async (
    items: Array<Pick<ReleaseStructureIssue, 'id'>>,
    action: 'keep' | 'quarantine'
  ): Promise<void> => {
    const ids = items.map((item) => item.id)
    if (ids.length === 0) return
    setBusyIds(ids)
    try {
      await window.gravlax.upload.resolveStructureItems(ids, action)
    } finally {
      setBusyIds([])
    }
  }

  const restore = async (id: string): Promise<void> => {
    setBusyIds([id])
    try {
      await window.gravlax.upload.resolveStructureItems([id], 'restore')
    } finally {
      setBusyIds([])
    }
  }

  return (
    <>
      <Show when={structure().issues.length === 0 && structure().ready}>
        <FileChecksResult tone="success" icon="check">
          <div class="font-semibold">Folder and file rules passed</div>
        </FileChecksResult>
      </Show>

      <Show when={suspicious().length > 0}>
        <FileChecksResult tone="warning" icon="alert-triangle">
          <div class="font-semibold">Suspicious files</div>
          <div class="text-sm text-fg-secondary">
            These file types are not normally included in a release. Choose whether each file belongs in the upload.
          </div>
          <div class="grid gap-2">
            <For each={suspicious()}>
              {(item) => (
                <div class="flex items-center justify-between gap-3">
                  <span class="font-mono min-w-0 wrap-anywhere text-sm">{item.relativePath}</span>
                  <Show
                    when={item.decision === 'pending'}
                    fallback={<span class="text-success text-sm font-medium">Kept</span>}
                  >
                    <div class="flex gap-2 flex-none">
                      <Button size="sm" disabled={busy(item.id)} onClick={() => void resolve([item], 'keep')}>Keep</Button>
                      <Button size="sm" variant="danger" disabled={busy(item.id)} onClick={() => void resolve([item], 'quarantine')}>Remove</Button>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </div>
          <Show when={pendingSuspicious().length > 1}>
            <div class="flex gap-2 flex-none">
              <Button size="sm" onClick={() => void resolve(pendingSuspicious(), 'keep')}>Keep all</Button>
              <Button size="sm" variant="danger" onClick={() => void resolve(pendingSuspicious(), 'quarantine')}>Remove all</Button>
            </div>
          </Show>
        </FileChecksResult>
      </Show>

      <Show when={blockers().length > 0}>
        <FileChecksResult tone="error" icon="alert-triangle">
          <div class="font-semibold">Items must be removed</div>
          <div class="text-sm text-fg-secondary">Links, @eaDir, and non-FLAC audio cannot be part of this release.</div>
          <div class="grid gap-2">
            <For each={blockers()}>
              {(item) => (
                <div class="flex items-center justify-between gap-3">
                  <span class="font-mono min-w-0 wrap-anywhere text-sm">{item.relativePath}</span>
                  <Button size="sm" variant="danger" disabled={busy(item.id)} onClick={() => void resolve([item], 'quarantine')}>Remove</Button>
                </div>
              )}
            </For>
          </div>
          <Show when={blockers().length > 1}>
            <Button size="sm" variant="danger" onClick={() => void resolve(blockers(), 'quarantine')}>Remove all</Button>
          </Show>
        </FileChecksResult>
      </Show>

      <Show when={structure().emptyDirectories.length > 0}>
        <FileChecksResult tone="info" icon="info">
          <div class="font-semibold">Empty folders will be omitted</div>
          <div class="grid gap-2">
            <For each={structure().emptyDirectories}>
              {(path) => <span class="font-mono min-w-0 wrap-anywhere text-sm">{path}</span>}
            </For>
          </div>
        </FileChecksResult>
      </Show>

      <Show when={structure().quarantined.length > 0}>
        <FileChecksResult tone="info" icon="folder">
          <div class="font-semibold">Removed from this upload</div>
          <div class="grid gap-2">
            <For each={structure().quarantined}>
              {(item) => (
                <div class="flex items-center justify-between gap-3">
                  <span class="font-mono min-w-0 wrap-anywhere text-sm">{item.relativePath}</span>
                  <Button size="sm" disabled={busy(item.id)} onClick={() => void restore(item.id)}>Undo</Button>
                </div>
              )}
            </For>
          </div>
        </FileChecksResult>
      </Show>
    </>
  )
}
