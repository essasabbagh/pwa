import { isNative } from './platform.js'

/**
 * `beforeinstallprompt` can fire before React mounts, so the event is captured
 * here at module load time (App.jsx imports this before the first render) and
 * broadcast to subscribers.
 */
let deferredPrompt = null
const listeners = new Set()

function emit() {
  listeners.forEach((fn) => fn(Boolean(deferredPrompt)))
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Keep the mini-infobar away; we show our own button.
    event.preventDefault()
    deferredPrompt = event
    emit()
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    emit()
  })
}

export function subscribeInstall(callback) {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

export function canPromptInstall() {
  return Boolean(deferredPrompt)
}

/** True when the page is already running as an installed app. */
export function isStandalone() {
  if (isNative()) return true
  if (typeof window === 'undefined') return false
  const modes = ['standalone', 'fullscreen', 'minimal-ui']
  if (modes.some((mode) => window.matchMedia?.(`(display-mode: ${mode})`).matches)) {
    return true
  }
  // iOS/iPadOS Safari home-screen apps.
  return window.navigator.standalone === true
}

/** Asks the browser to show its native install dialog. */
export async function promptInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' }
  const event = deferredPrompt
  deferredPrompt = null
  emit()
  event.prompt()
  const choice = await event.userChoice
  return { outcome: choice?.outcome || 'dismissed' }
}

function userAgent() {
  return typeof navigator === 'undefined' ? '' : navigator.userAgent
}

function isIos() {
  const ua = userAgent()
  if (/iPad|iPhone|iPod/.test(ua)) return true
  // iPadOS 13+ reports itself as a Mac with touch support.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

function isAndroid() {
  return /Android/i.test(userAgent())
}

function isMac() {
  return /Mac/i.test(userAgent()) && !isIos()
}

function isWindows() {
  return /Windows/i.test(userAgent())
}

function browserName() {
  const ua = userAgent()
  if (/Edg\//.test(ua)) return 'Edge'
  if (/OPR\/|Opera/.test(ua)) return 'Opera'
  if (/Firefox\/|FxiOS/.test(ua)) return 'Firefox'
  if (/CriOS/.test(ua)) return 'Chrome'
  if (/Chrome\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'browser'
}

/**
 * Manual steps for browsers/platforms that don't fire `beforeinstallprompt`.
 * Returns { title, steps[] }.
 */
export function getInstallGuide() {
  const browser = browserName()

  if (isNative()) {
    return { title: 'Installed', steps: ['Camera & Notify is running as an Android app.'] }
  }

  if (isStandalone()) {
    return { title: 'Installed', steps: ['You are already using the installed app.'] }
  }

  if (isIos()) {
    return {
      title: 'Install on iPhone / iPad',
      steps: [
        'Tap the Share button in the toolbar.',
        'Scroll down and choose “Add to Home Screen”.',
        'Tap “Add” — the icon appears on your home screen.',
      ],
    }
  }

  if (isAndroid()) {
    return {
      title: `Install on Android (${browser})`,
      steps: [
        'Open the ⋮ menu in the top-right corner.',
        'Choose “Install app” (or “Add to Home screen”).',
        'Confirm — the icon is added to your home screen.',
      ],
    }
  }

  if (isMac() && browser === 'Safari') {
    return {
      title: 'Install on macOS (Safari)',
      steps: [
        'In Safari, open the File menu.',
        'Choose “Add to Dock…”.',
        'Name the app and click “Add” — it lands in ~/Applications.',
      ],
    }
  }

  if (isMac()) {
    return {
      title: `Install on macOS (${browser})`,
      steps: [
        'Click the install icon at the right of the address bar, or',
        'open the ⋮ / ⋯ menu → “Cast, save and share” → “Install page as app…”.',
        browser === 'Chrome'
          ? 'The app is saved to ~/Applications and listed in chrome://apps.'
          : 'The app is saved to ~/Applications.',
      ],
    }
  }

  if (isWindows()) {
    return {
      title: `Install on Windows (${browser})`,
      steps: [
        'Click the install icon in the address bar (a small screen with an arrow), or',
        'open the ⋮ / ⋯ menu → “Apps” → “Install this site as an app”.',
        'Click “Install” — it gets a Start-menu and desktop entry.',
      ],
    }
  }

  if (browser === 'Firefox') {
    return {
      title: 'Firefox cannot install web apps',
      steps: [
        'Firefox does not support installing PWAs on desktop.',
        'Open this site in Chrome or Edge and use the install icon in the address bar.',
        'On Android, Firefox offers “Add to Home screen” in the ⋮ menu.',
      ],
    }
  }

  return {
    title: 'Install this app',
    steps: [
      'Look for “Install” in your browser’s menu (three dots in the corner).',
      'The app must be served over HTTPS to be installable.',
    ],
  }
}
