import React from 'react'
import ReactDOM from 'react-dom/client'
import App from '@/app/App'
import { createTauriHarborApi } from '@/infrastructure/tauri/harborClient'
import '@/styles/index.css'

if (!window.harbor) {
  window.harbor = createTauriHarborApi()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
