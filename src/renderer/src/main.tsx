import { render } from '@solidjs/web'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import App from './App'
import './theme/tokens.css'
import './theme/styles.css'
import './theme/bbcode.css'

render(() => <App />, document.getElementById('root')!)
