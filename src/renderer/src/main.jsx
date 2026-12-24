import { installPlatformBridge } from './platform' // install window.api bridge (Capacitor on mobile) before App renders
import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
// Keep the vendor CSS before HorseMD overrides in both dev and production.
// Editor.jsx is lazy-loaded: importing these there let frame/reset/table CSS
// arrive AFTER app.css and revert heading fonts, weights and sizing. Only CSS
// is eager; the rich editor JavaScript stays lazy. User theme/snippet styles
// remain later overrides, without extra specificity or !important.
import '@milkdown/crepe/theme/common/style.css'
import '@milkdown/crepe/theme/frame.css'
import '@milkdown/crepe/theme/common/link-tooltip.css'
import '@milkdown/crepe/theme/common/latex.css' // includes KaTeX fonts/layout
import './styles/app.css'
import { markOpen } from './lib/open-marks.js'

// Desktop resolves immediately (preload already set window.api); mobile awaits
// the Capacitor plugin chunk. Either way App never renders without window.api.
markOpen('main')
installPlatformBridge()
  .catch(() => {
    /* a failed mobile bridge still renders — features degrade, the shell lives */
  })
  .then(async () => {
    // Resize cursors follow the system (app.css --hm-col-resize): the platform
    // has to be on <html>, body-level drag classes are outside .app.
    document.documentElement.dataset.hmPlatform = window.api?.platform || ''
    // 界面缩放 before the first paint (settings.js docPx: the document's sizes
    // are divided by it; set later, an opening document would change size).
    if (window.api?.capabilities?.uiZoom && Number.isFinite(window.api.uiZoomAtStart)) {
      document.documentElement.style.setProperty('--hm-ui-zoom', String(window.api.uiZoomAtStart / 100))
    }
    if (window.api?.platform === 'ios') (await import('./lib/ios-long-press-menu.js')).installIosLongPressMenu()
    // The settings window (main/windows.js) shows only Settings.
    const Root = window.api?.windowRole === 'settings' ? (await import('./SettingsWindowApp.jsx')).default : App
    createRoot(document.getElementById('root')).render(<Root />)
  })
