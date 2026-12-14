import { Capacitor } from '@capacitor/core'

export const isNative = () => Capacitor.isNativePlatform()
export const platformName = () => Capacitor.getPlatform()

/** Friendly name for the pill and status text: iOS, Android or PWA. */
export const platformLabel = () => {
  const name = platformName()
  if (name === 'ios') return 'iOS'
  if (name === 'android') return 'Android'
  return 'PWA'
}
