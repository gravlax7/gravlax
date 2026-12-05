import { For, Show, createSignal, onSettled } from 'solid-js'
import type { MeReply } from '@shared/auth'
import type { NotifyPayload } from '@shared/types/config'
import { fetchMe, postAuth } from '../authApi'
import { Button, Callout } from '../ui'
import { BrowseRootsPanel } from './BrowseRootsPanel'

type Me = Extract<MeReply, { state: 'ok' }>

/** Settings → Account on the server: log out, the password, the browse roots and recent logins. */
export function AccountPanel(props: { onNotify: (payload: NotifyPayload) => void }) {
  const [me, setMe] = createSignal<Me>()
  const [error, setError] = createSignal<string | null>(null)

  onSettled(() => {
    void fetchMe().then(
      (reply) => reply.state === 'ok' && setMe(reply),
      (err: unknown) => setError(String(err))
    )
  })

  const logOut = async (): Promise<void> => {
    await postAuth('/api/auth/logout', {}, me()?.csrfToken).catch(() => {})
    location.reload()
  }

  return (
    <Show when={me()} fallback={<Show when={error()}>{(message) => <Callout tone="error">{message()}</Callout>}</Show>}>
      {(current) => (
        <Show
          when={current().roots}
          fallback={<Callout tone="warning">Auth is off (--dev-no-auth), so there is no account and every folder is open.</Callout>}
        >
          {(roots) => (
            <div class="account-panel">
              <section>
                <h3>Logged in as {current().username}</h3>
                <div>
                  <Button variant="secondary" onClick={() => void logOut()}>
                    Log out
                  </Button>
                </div>
              </section>
              <section>
                <h3>Password</h3>
                <PasswordForm csrfToken={current().csrfToken} />
              </section>
              <section>
                <h3>Browse folders</h3>
                <p class="account-hint">The folders this server may read and change, besides the workspace in its data folder.</p>
                <BrowseRootsPanel roots={roots()} csrfToken={current().csrfToken} onNotify={props.onNotify} />
              </section>
              <section>
                <h3>Recent logins</h3>
                <p class="account-hint">Since the server started. One you don't know means someone has your password.</p>
                <Show when={current().logins?.length} fallback={<p class="account-hint">None yet.</p>}>
                  <ul class="account-logins mono">
                    <For each={current().logins}>
                      {(login) => (
                        <li>
                          {new Date(login.at).toLocaleString()} · {login.ip}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </section>
            </div>
          )}
        </Show>
      )}
    </Show>
  )
}

/** Changing the password ends every session, this one included, so the page reloads with the new one. */
function PasswordForm(props: { csrfToken?: string }) {
  const [current, setCurrent] = createSignal('')
  const [next, setNext] = createSignal('')
  const [again, setAgain] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const save = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault()
    if (next() !== again()) {
      setError('The new passwords do not match.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await postAuth('/api/auth/password', { current: current(), next: next() }, props.csrfToken)
      location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <form class="account-form" onSubmit={(event) => void save(event)}>
      <label>
        Current password
        <input type="password" required autocomplete="current-password" value={current()} onInput={(e) => setCurrent(e.currentTarget.value)} />
      </label>
      <label>
        New password
        <input type="password" required minlength={12} autocomplete="new-password" value={next()} onInput={(e) => setNext(e.currentTarget.value)} />
      </label>
      <label>
        New password again
        <input type="password" required autocomplete="new-password" value={again()} onInput={(e) => setAgain(e.currentTarget.value)} />
      </label>
      <p class="account-hint">At least 12 characters. Every other browser and device gets logged out.</p>
      <Show when={error()}>{(message) => <Callout tone="error">{message()}</Callout>}</Show>
      <div>
        <Button type="submit" variant="primary" loading={busy()}>
          Change password
        </Button>
      </div>
    </form>
  )
}
