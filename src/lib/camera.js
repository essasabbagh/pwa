import { Camera, CameraResultType, CameraSource } from '@capacitor/camera'
import { isNative } from './platform.js'

/**
 * Open the device camera and return a photo.
 * Native (Android APK): Capacitor Camera plugin -> returns a data URL.
 * Web/PWA: live getUserMedia preview -> returns a data URL.
 */
export async function takePhoto() {
  if (isNative()) {
    const photo = await Camera.getPhoto({
      quality: 85,
      allowEditing: false,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Camera,
    })
    return photo.dataUrl
  }
  throw new Error('Use the live camera component on web')
}

/** Capture one frame from an already-playing video element. */
export function captureFrame(video, maxSize = 1280) {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) throw new Error('Camera is not ready yet')

  const scale = Math.min(1, maxSize / Math.max(vw, vh))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(vw * scale)
  canvas.height = Math.round(vh * scale)

  const ctx = canvas.getContext('2d')
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.9)
}
