import { Geolocation } from '@capacitor/geolocation'
import { isNative } from './platform.js'

const WEB_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
const NATIVE_TIMEOUT_MS = 20000

/**
 * The iOS geolocation plugin has no timeout: if CoreLocation never returns a
 * fix (simulator with no simulated location, Location Services off) the call
 * never settles. This guard turns that into a readable error.
 */
function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function shapePosition(position) {
  const latitude = position.coords.latitude
  const longitude = position.coords.longitude
  return {
    latitude,
    longitude,
    accuracy: Math.round(position.coords.accuracy ?? 0),
    timestamp: position.timestamp,
    mapsUrl: `https://maps.google.com/?q=${latitude},${longitude}`,
  }
}

/** Platform-specific hint for a blocked permission. */
function deniedMessage() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  if (ios) {
    return 'Location is blocked. Allow it in Settings › Privacy & Security › Location Services › Safari (or Chrome), then reload the page.'
  }
  if (/Android/i.test(ua)) {
    return 'Location is blocked. Tap the lock icon in the address bar › Permissions › Location › Allow, or enable Location for Chrome in Android Settings › Apps › Chrome › Permissions.'
  }
  if (/Mac/i.test(ua)) {
    return 'Location is blocked. Allow it in Safari › Settings › Websites › Location (or Chrome › Settings › Privacy and security › Site settings › Location), and in System Settings › Privacy & Security › Location Services.'
  }
  return 'Location is blocked. Enable it in your browser’s site settings (lock icon in the address bar) and try again.'
}

function webErrorMessage(error) {
  switch (error?.code) {
    case 1: // PERMISSION_DENIED
      return deniedMessage()
    case 2: // POSITION_UNAVAILABLE
      return 'Your position is unavailable. Check that Location Services / GPS is turned on and try again.'
    case 3: // TIMEOUT
      return 'Timed out while waiting for GPS. Move somewhere with a clearer view of the sky and try again.'
    default:
      return error?.message || 'Could not read your location.'
  }
}

function webLocation() {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(shapePosition(position)),
      (error) => reject(new Error(webErrorMessage(error))),
      WEB_OPTIONS,
    )
  })
}

/**
 * Read the current GPS position.
 * Native (Android APK): Capacitor Geolocation -> runtime permission prompt.
 * Web: browser geolocation -> its own permission prompt (HTTPS or localhost only).
 */
export async function getCurrentLocation() {
  if (isNative()) {
    const current = await Geolocation.checkPermissions()
    const granted = current.location === 'granted' || current.coarseLocation === 'granted'
    if (!granted && current.location !== 'denied') {
      const requested = await Geolocation.requestPermissions({ permissions: ['location'] })
      if (requested.location !== 'granted' && requested.coarseLocation !== 'granted') {
        throw new Error('Location permission was denied. Enable Location for this app in the system settings.')
      }
    } else if (!granted) {
      throw new Error('Location permission was denied. Enable Location for this app in the system settings.')
    }

    const position = await withTimeout(
      Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: NATIVE_TIMEOUT_MS,
        maximumAge: 0,
      }),
      NATIVE_TIMEOUT_MS + 2000,
      'Timed out waiting for a location. On the iOS simulator pick Features › Location; otherwise check that Location Services is on and allowed for this app.',
    )
    return shapePosition(position)
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('This browser does not support location.')
  }
  if (window.isSecureContext === false) {
    throw new Error('Location needs a secure page. Open the https:// URL (or localhost) and try again.')
  }

  // Safari has no Permissions API for geolocation, so a blocked state only
  // shows up when getCurrentPosition fails - the error handler covers it.
  try {
    const status = await navigator.permissions?.query({ name: 'geolocation' })
    if (status?.state === 'denied') throw new Error(deniedMessage())
  } catch (error) {
    if (error instanceof Error && !(error instanceof TypeError)) throw error
  }

  return webLocation()
}
