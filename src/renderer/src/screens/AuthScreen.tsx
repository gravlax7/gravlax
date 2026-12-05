import { Show, createSignal } from 'solid-js'
import type { MeReply } from '@shared/auth'
import { postAuth } from '../authApi'
import { Button, Callout } from '../ui'
import gravlaxLogo from '../assets/gravlax-logo.svg'

/** The server's first-run setup (`setup`) or its login page (`login`). */
export function AuthScreen(props: { mode: 'setup' | 'login'; onDone: (me: MeReply) => void }) {
  const [setupToken, setSetupToken] = createSignal('')
  const [username, setUsername] = createSignal('')
  const [password, setPassword] = createSignal('')
  const [again, setAgain] = createSignal('')
  const [remember, setRemember] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault()
    if (props.mode === 'setup' && password() !== again()) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const body =
        props.mode === 'setup'
          ? { setupToken: setupToken().trim(), username: username(), password: password() }
          : { username: username(), password: password(), remember: remember() }
      props.onDone(await postAuth(props.mode === 'setup' ? '/api/auth/bootstrap' : '/api/auth/login', body))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="auth-screen">
      <form class="ui-card auth-card" onSubmit={(event) => void submit(event)}>
        <img src={gravlaxLogo} alt="" class="auth-logo" />
        <h1>{props.mode === 'setup' ? 'Create your account' : 'Log in to Gravlax'}</h1>
        <Show when={props.mode === 'setup'}>
          <p class="auth-hint">
            The server printed a setup token when it started. Find it in the terminal, or with{' '}
            <code>docker logs &lt;container&gt;</code>.
          </p>
          <label>
            Setup token
            <input class="mono" required value={setupToken()} onInput={(e) => setSetupToken(e.currentTarget.value)} />
          </label>
        </Show>
        <label>
          Username
          <input
            required
            autocomplete="username"
            value={username()}
            onInput={(e) => setUsername(e.currentTarget.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minlength={props.mode === 'setup' ? 12 : undefined}
            autocomplete={props.mode === 'setup' ? 'new-password' : 'current-password'}
            value={password()}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </label>
        <Show when={props.mode === 'setup'}>
          <label>
            Password again
            <input
              type="password"
              required
              autocomplete="new-password"
              value={again()}
              onInput={(e) => setAgain(e.currentTarget.value)}
            />
          </label>
          <p class="auth-hint">At least 12 characters.</p>
        </Show>
        <Show when={props.mode === 'login'}>
          <label class="auth-remember">
            <input type="checkbox" checked={remember()} onChange={(e) => setRemember(e.currentTarget.checked)} />
            Keep me logged in for 30 days
          </label>
        </Show>
        <Show when={error()}>{(message) => <Callout tone="error">{message()}</Callout>}</Show>
        <Button type="submit" variant="primary" loading={busy()}>
          {props.mode === 'setup' ? 'Create account' : 'Log in'}
        </Button>
      </form>
    </div>
  )
}
