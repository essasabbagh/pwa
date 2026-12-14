/**
 * QR / barcode scanning for the browser and the Android WebView.
 *
 * Chrome/Edge ship the BarcodeDetector API, which decodes straight from the
 * <video> element and copes with both 2D codes and 1D barcodes. Android WebView
 * and Safari do not, so a frame is drawn to a canvas and decoded by jsQR (QR,
 * fast) and, when that misses, by ZXing (1D barcodes such as EAN, UPC, Code 128
 * and Code 39). Both decoders are imported on demand. All paths use
 * getUserMedia, which means the browser prompt (or Android's CAMERA runtime
 * prompt through Capacitor's WebView client) appears on first use.
 */

const SCAN_INTERVAL_MS = 120

/** Formats asked of BarcodeDetector; unsupported ones are filtered out. */
const DETECTOR_FORMATS = [
  'qr_code',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'codabar',
  'itf',
  'data_matrix',
  'pdf417',
  'aztec',
]

/**
 * ZXing fallback only needs the 1D formats; QR is jsQR's job. Code 93 and
 * Codabar are left out on purpose: this ZXing build cannot read them, while
 * BarcodeDetector (the browser path) can.
 */
const ZXING_FORMATS = ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'ITF']

const FORMAT_LABELS = {
  qr_code: 'QR code',
  ean_13: 'EAN-13',
  ean_8: 'EAN-8',
  upc_a: 'UPC-A',
  upc_e: 'UPC-E',
  code_128: 'Code 128',
  code_39: 'Code 39',
  code_93: 'Code 93',
  codabar: 'Codabar',
  itf: 'ITF',
  data_matrix: 'Data Matrix',
  pdf417: 'PDF417',
  aztec: 'Aztec',
}

export function formatLabel(format) {
  if (!format) return 'Code'
  const key = String(format).toLowerCase()
  return FORMAT_LABELS[key] || String(format).replace(/_/g, '-')
}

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

let zxingReader = null
let zxingPromise = null

async function getBarcodeReader() {
  if (zxingReader) return zxingReader
  // Bundlers hand back the ESM namespace; Node's CommonJS interop nests the
  // real exports under `default`, so accept both shapes.
  zxingPromise ??= import('@zxing/library').then((mod) =>
    mod?.MultiFormatReader ? mod : (mod?.default ?? mod),
  )
  const zxing = await zxingPromise
  const hints = new Map()
  hints.set(
    zxing.DecodeHintType.POSSIBLE_FORMATS,
    ZXING_FORMATS.map((name) => zxing.BarcodeFormat[name]).filter((value) => value !== undefined),
  )
  // Camera frames are rarely perfectly framed, so let ZXing work harder.
  hints.set(zxing.DecodeHintType.TRY_HARDER, true)
  // The 1D-only reader is used directly: MultiFormatReader would also spin up
  // unused 2D readers and log a warning on every empty frame.
  zxingReader = { zxing, reader: new zxing.MultiFormatOneDReader(hints), hints }
  return zxingReader
}

/**
 * Decode a 1D barcode from raw RGBA pixels. Returns { text, format } or null.
 * ZXing is imported on demand and the reader is reused between frames.
 */
export async function decodeBarcode(imageData, width, height) {
  const { zxing, reader, hints } = await getBarcodeReader()

  // ZXing's luminance source wants one greyscale byte per pixel.
  const luminance = new Uint8ClampedArray(width * height)
  for (let i = 0, p = 0; i < luminance.length; i++, p += 4) {
    luminance[i] = (imageData[p] * 77 + imageData[p + 1] * 150 + imageData[p + 2] * 29) >> 8
  }

  const source = new zxing.RGBLuminanceSource(luminance, width, height)
  const bitmap = new zxing.BinaryBitmap(new zxing.HybridBinarizer(source))

  try {
    const result = reader.decode(bitmap, hints)
    const name = zxing.BarcodeFormat[result.getBarcodeFormat()]
    return { text: result.getText(), format: formatLabel(name) }
  } catch {
    // NotFoundException is the normal "nothing in this frame" case; the reader
    // keeps its hints, so the next frame can reuse it as-is.
    return null
  }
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
 * Open the camera and scan until a QR code or barcode is read.
 * Resolves with { text, format } and always releases the camera.
 * Pass an AbortSignal to cancel from a button press.
 */
export async function scanCode({ signal, video } = {}) {
  if (!scanningSupported()) {
    throw new Error('This browser cannot scan QR codes or barcodes.')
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
      const supported = await window.BarcodeDetector.getSupportedFormats?.()
      const formats = supported
        ? DETECTOR_FORMATS.filter((format) => supported.includes(format))
        : DETECTOR_FORMATS
      if (formats.length) {
        detector = new window.BarcodeDetector({ formats })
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
            if (hit) return finish({ text: hit.rawValue, format: formatLabel(hit.format) })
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
            if (text) return finish({ text, format: 'QR code' })
            // No QR in this frame — try the 1D barcode decoders.
            const barcode = await decodeBarcode(pixels.data, w, h)
            if (barcode) return finish(barcode)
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
