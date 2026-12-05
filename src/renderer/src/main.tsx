import { render } from '@solidjs/web'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import { createApi } from '@shared/api'
import App from './App'
import { createWebTransport } from './webApi'
import './theme/tokens.css'
import './ui/ui.css'

// Without the desktop preload, this page was served by the Gravlax server.
window.gravlax ??= createApi(createWebTransport())

render(() => <App />, document.getElementById('root')!)
