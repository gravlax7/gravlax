import { render } from '@solidjs/web'
import { Match, Show, Switch, createSignal } from 'solid-js'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import { createApi } from '@shared/api'
import type { MeReply } from '@shared/auth'
import App from './App'
import { fetchMe } from './authApi'
import { AuthScreen } from './screens/AuthScreen'
import { createWebTransport } from './webApi'
import './theme/tokens.css'
import './ui/ui.css'

const root = document.getElementById('root')!

// Without the desktop preload, this page was served by the Gravlax server.
if (window.gravlax) render(() => <App />, root)
else void startWeb()

async function startWeb(): Promise<void> {
  const [me, setMe] = createSignal(await fetchMe())
  const enter = (reply: MeReply): void => {
    if (reply.state === 'ok') {
      window.gravlax = createApi(
        createWebTransport({ csrfToken: reply.csrfToken, onLoggedOut: () => location.reload() })
      )
    }
    setMe(reply)
  }
  enter(me())
  render(
    () => (
      <Switch>
        <Match when={me().state === 'setup'}>
          <AuthScreen mode="setup" onDone={enter} />
        </Match>
        <Match when={me().state === 'login'}>
          <AuthScreen mode="login" onDone={enter} />
        </Match>
        <Match when={me().state === 'ok'}>
          <Show when={me().devNoAuth}>
            <div class="auth-off-bar">Auth is off (--dev-no-auth). Only use this for development.</div>
          </Show>
          <App />
        </Match>
      </Switch>
    ),
    root
  )
}
