/**
 * QR scanning for the browser and the Android WebView.
 *
 * Chrome/Edge ship the BarcodeDetector API, which decodes straight from the
 * <video> element. Android WebView and Safari do not, so a frame is drawn to a
 * canvas and decoded with jsQR as the fallback. Both paths use getUserMedia,
 * which means the browser prompt (or Android's CAMERA runtime prompt through
 * Capacitor's WebView client) appears on first use.
 */

const SCAN_INTERVAL_MS = 120

export function scanningSupported() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
}

/**
 * Decode a QR code from raw RGBA pixels. Returns the text or null.
 * jsQR is imported on demand so the decoder is not part of the initial bundle.
 */
export async function decodePixels(imageData, width, height) {
  const { default: jsQR } = await import('jsqr')
  const result = jsQR(imageData, width, height, { inversionAttempts: 'attemptBoth' })
  return result?.data ?? null
}

function cameraError(error) {
  const name = error?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
    if (/Android/i.test(ua)) {
      return 'Camera is blocked. Tap the lock icon in the address bar › Permissions › Camera › Allow, or enable Camera for this app in Android Settings › Apps › Permissions.'
    }
    if (/iPad|iPhone|iPod/.test(ua)) {
      return 'Camera is blocked. Allow it in Settings › Privacy & Security › Camera for your browser, then reload the page.'
    }
    return 'Camera is blocked. Allow it in your browser’s site settings (lock icon in the address bar) and try again.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found on this device.'
  }
  if (name === 'NotReadableError') {
    return 'The camera is in use by another app. Close it and try again.'
  }
  return error?.message || 'Could not open the camera.'
}

/**
 * Open the camera and scan until a QR code is read.
 * Resolves with { text, format } and always releases the camera.
 * Pass an AbortSignal to cancel from a button press.
 */
export async function scanQrCode({ signal, video } = {}) {
  if (!scanningSupported()) {
    throw new Error('This browser cannot scan QR codes.')
  }
  if (window.isSecureContext === false) {
    throw new Error('Scanning needs a secure page. Open the https:// URL (or localhost) and try again.')
  }

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    })
  } catch (error) {
    throw new Error(cameraError(error))
  }

  const element = video ?? document.createElement('video')
  element.srcObject = stream
  element.muted = true
  element.playsInline = true
  if (!video) {
    element.style.display = 'none'
    document.body.appendChild(element)
  }

  const cleanup = () => {
    stream.getTracks().forEach((track) => track.stop())
    element.srcObject = null
    if (!video) element.remove()
  }

  // React StrictMode remounts effects, so the signal can already be aborted by
  // the time getUserMedia resolves; release the camera instead of scanning on.
  if (signal?.aborted) {
    cleanup()
    throw new Error('Scanning cancelled.')
  }

  try {
    await element.play()
  } catch {
    // Autoplay can be refused before the first frame; sniffing still works
    // once frames arrive, so this is not fatal.
  }

  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })

  let detector = null
  if (typeof window.BarcodeDetector === 'function') {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats?.()
      if (!formats || formats.includes('qr_code')) {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] })
      }
    } catch {
      detector = null
    }
  }

  return new Promise((resolve, reject) => {
    let timer = null
    let done = false

    function finish(result) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      cleanup()
      resolve(result)
    }

    function fail(error) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
      cleanup()
      reject(error)
    }

    function onAbort() {
      fail(new Error('Scanning cancelled.'))
    }

    if (signal?.aborted) return onAbort()
    signal?.addEventListener?.('abort', onAbort, { once: true })

    async function tick() {
      if (done) return
      try {
        if (element.readyState >= 2 && element.videoWidth > 0) {
          if (detector) {
            const codes = await detector.detect(element)
            const hit = codes.find((code) => code.rawValue)
            if (hit) return finish({ text: hit.rawValue, format: hit.format || 'qr_code' })
          } else {
            const width = element.videoWidth
            const height = element.videoHeight
            // Cap the working size: decoding 4K frames is slow and never needed.
            const scale = Math.min(1, 800 / Math.max(width, height))
            const w = Math.round(width * scale)
            const h = Math.round(height * scale)
            canvas.width = w
            canvas.height = h
            context.drawImage(element, 0, 0, w, h)
            const pixels = context.getImageData(0, 0, w, h)
            const text = await decodePixels(pixels.data, w, h)
            if (text) return finish({ text, format: 'qr_code' })
          }
        }
      } catch (error) {
        return fail(error instanceof Error ? error : new Error('Decoding failed.'))
      }
      timer = setTimeout(tick, SCAN_INTERVAL_MS)
    }

    tick()
  })
}
