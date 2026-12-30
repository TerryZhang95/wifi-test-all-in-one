/** @jsxImportSource preact */
import { useState } from 'preact/hooks'
import { isChinese, setLanguage, t } from './i18n.js'
import logo from './wifi.svg'

const key = 'wifi-test-theme'

function applyTheme(light) {
  const root = document.documentElement
  root.dataset.theme = light ? 'light' : 'dark'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
    getComputedStyle(root).getPropertyValue('--canvas').trim())
}

let preferred = false
try { preferred = localStorage.getItem(key) === 'light' } catch { /* Private or restricted browser. */ }
applyTheme(preferred)

export function AppHeader({ children }) {
  const [light, setLight] = useState(document.documentElement.dataset.theme === 'light')
  const label = light ? t('Switch to dark theme', '切换到深色主题') : t('Switch to light theme', '切换到浅色主题')
  function toggle() {
    applyTheme(!light)
    setLight(!light)
    try { localStorage.setItem(key, document.documentElement.dataset.theme) } catch { /* Session only. */ }
  }
  return <header class="app-header">
    <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
    {children}
    <button type="button" class="language-switch" lang={t('zh-Hans', 'en')}
      title={t('切换到简体中文', 'Switch to English')}
      onClick={() => setLanguage(isChinese() ? 'en' : 'zh-Hans')}>{t('中文', 'English')}</button>
    <button type="button" class="theme-switch" title={label} aria-label={label} onClick={toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round">
        {light ? <path d="M20.8 13.2A9 9 0 0 1 10.8 3a9 9 0 1 0 10 10.2Z" /> :
          <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>}
      </svg>
    </button>
  </header>
}
