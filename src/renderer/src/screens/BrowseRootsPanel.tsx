import { Show, createSignal, untrack } from 'solid-js'
import type { Roots } from '@shared/auth'
import type { NotifyPayload } from '@shared/types/config'
import { postAuth } from '../authApi'
import { Toggle } from '../components/Toggle'
import { Button, Callout } from '../ui'

/** The server's browse roots. Saving them needs the password, apart from the Settings save. */
export function BrowseRootsPanel(props: { roots: Roots; csrfToken?: string; onNotify: (payload: NotifyPayload) => void }) {
  const [roots, setRoots] = createSignal(untrack(() => props.roots.browseRoots.join('\n')))
  const [unrestricted, setUnrestricted] = createSignal(untrack(() => props.roots.unrestricted))
  const [password, setPassword] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const save = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const body = {
        password: password(),
        browseRoots: roots().split('\n').map((line) => line.trim()).filter(Boolean),
        unrestricted: unrestricted()
      }
      const me = await postAuth('/api/auth/roots', body, props.csrfToken)
      if (me.state === 'ok' && me.roots) setRoots(me.roots.browseRoots.join('\n'))
      setPassword('')
      props.onNotify({ level: 'info', message: 'Browse folders saved.' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="account-form" onSubmit={(event) => void save(event)}>
      <label>
        Folders, one per line
        <textarea
          class="mono"
          rows={5}
          placeholder="/srv/music"
          disabled={unrestricted()}
          value={roots()}
          onInput={(e) => setRoots(e.currentTarget.value)}
        />
      </label>
      <div class="account-toggle">
        <Toggle on={unrestricted()} onChange={setUnrestricted} label="Allow every folder" />
        Allow every folder on the server
      </div>
      <Show when={unrestricted()}>
        <Callout tone="warning">
          Anyone who gets into your account could then read, change or delete any file the server can reach.
        </Callout>
      </Show>
      <label>
        Your password
        <input
          type="password"
          required
          autocomplete="current-password"
          value={password()}
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
      </label>
      <Show when={error()}>{(message) => <Callout tone="error">{message()}</Callout>}</Show>
      <div>
        <Button type="submit" variant="primary" loading={busy()}>
          Save folders
        </Button>
      </div>
    </form>
  )
}
