import { For, Show, createSignal, onSettled } from 'solid-js'
import type { FsListResult } from '@shared/ipc'
import { Button, Icon } from '../ui'

interface PathRequest {
  kind: 'directory' | 'file'
  extensions?: string[]
  resolve: (path: string | null) => void
}

const [request, setRequest] = createSignal<PathRequest | null>(null)

/** Opens the folder browser and resolves with the chosen path, or null when cancelled. */
export function requestPath(options: Omit<PathRequest, 'resolve'>): Promise<string | null> {
  request()?.resolve(null)
  return new Promise((resolve) => setRequest(() => ({ ...options, resolve })))
}

/** Mount once. Shows the folder browser while a `requestPath` call waits. */
export function PathPickerHost() {
  return <Show when={request()}>{(current) => <PathPicker request={current()} />}</Show>
}

function PathPicker(props: { request: PathRequest }) {
  const [listing, setListing] = createSignal<FsListResult | null>(null)
  const [selected, setSelected] = createSignal<string | null>(null)
  const [error, setError] = createSignal('')
  const [loading, setLoading] = createSignal(false)

  const close = (path: string | null): void => {
    props.request.resolve(path)
    setRequest(null)
  }

  const open = async (path?: string): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const next = await window.gravlax.fs.list({
        path,
        kind: props.request.kind,
        extensions: props.request.extensions
      })
      setListing(next)
      setSelected(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const choice = (): string | null =>
    props.request.kind === 'directory' ? (selected() ?? listing()?.path ?? null) : selected()

  onSettled(() => {
    void open()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div class="ui-modal-backdrop" role="presentation">
      <div class="ui-modal path-picker" role="dialog" aria-modal="true" aria-labelledby="path-picker-title">
        <h2 id="path-picker-title" class="ui-modal-title">
          {props.request.kind === 'directory' ? 'Choose a folder' : 'Choose a file'}
        </h2>
        <div class="path-picker-bar">
          <Button
            variant="ghost"
            size="sm"
            disabled={loading() || !listing()?.path}
            onClick={() => void open(listing()?.parent ?? undefined)}
          >
            <Icon name="chevron-left" size={14} />
            Up
          </Button>
          <span class="mono path-picker-path">{listing()?.path ?? 'Places'}</span>
        </div>
        <Show when={error()}>{(message) => <p class="path-picker-error">{message()}</p>}</Show>
        <div class="path-picker-list">
          <For
            each={listing()?.entries ?? []}
            fallback={<p class="path-picker-empty">{loading() ? 'Loading…' : 'Nothing here.'}</p>}
          >
            {(entry) => (
              <button
                type="button"
                class="path-picker-entry"
                data-active={selected() === entry.path ? 'true' : 'false'}
                onClick={() => setSelected(entry.path)}
                onDblClick={() => (entry.kind === 'directory' ? void open(entry.path) : close(entry.path))}
              >
                <Icon name={entry.kind === 'directory' ? 'folder' : 'file'} size={14} />
                <span>{entry.name}</span>
              </button>
            )}
          </For>
        </div>
        <div class="path-picker-actions">
          <Button variant="ghost" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!choice()} onClick={() => close(choice())}>
            {props.request.kind === 'directory' ? 'Choose folder' : 'Choose file'}
          </Button>
        </div>
      </div>
    </div>
  )
}
