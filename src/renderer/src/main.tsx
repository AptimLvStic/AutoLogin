import '@fontsource/manrope/latin-400.css'
import '@fontsource/manrope/latin-500.css'
import '@fontsource/manrope/latin-600.css'
import '@fontsource/manrope/latin-700.css'
import { createRoot } from 'react-dom/client'
import App from './App'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import './styles/imports'
import './trash-dialog.css'
import { installScrollbarVisibility } from './scrollbar-visibility'
import { installNativeTitleSuppression } from './disable-native-title'
import { installTauriAutologinApi } from './tauri-api'

installTauriAutologinApi()
installScrollbarVisibility()
installNativeTitleSuppression()
createRoot(document.getElementById('root')!).render(<AppErrorBoundary><App /></AppErrorBoundary>)
