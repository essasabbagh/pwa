import { LocalNotifications } from '@capacitor/local-notifications'
import { isNative } from './platform.js'

let nextId = 1

/**
 * Ask for permission and show a notification.
 * Native (Android APK): Capacitor LocalNotifications (Android 13+ permission).
 * Web/PWA: Notification API, preferring the service worker so it works on Android.
 * Returns the channel that was used, or throws with a readable message.
 */
export async function showNotification(title, body) {
  if (isNative()) {
    let perm = await LocalNotifications.checkPermissions()
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions()
    }
    if (perm.display !== 'granted') {
      throw new Error('Notification permission denied. Enable notifications for this app in the system settings.')
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: nextId++,
          title,
          body,
          iconColor: '#6366f1',
        },
      ],
    })
    return 'local-notification'
  }

  if (!('Notification' in window)) {
    throw new Error('This browser does not support notifications')
  }

  let permission = Notification.permission
  if (permission === 'default') permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Notification permission denied')
  }

  // Service worker notifications are required on Android Chrome.
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration()
    if (reg) {
      await reg.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        vibrate: [100, 50, 100],
      })
      return 'service-worker'
    }
  }

  new Notification(title, { body, icon: '/pwa-192x192.png' })
  return 'notification'
}
