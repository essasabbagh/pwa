/**
 * Microphone recording for web and the Android WebView.
 *
 * Both paths use MediaRecorder over `getUserMedia` audio. Inside the Capacitor
 * WebView, Capacitor's BridgeWebChromeClient turns the page's AUDIO_CAPTURE
 * request into the Android runtime permission dialog (RECORD_AUDIO), so no
 * extra plugin is needed.
 */

const CANDIDATE_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4', // Safari
]

export function supported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof window !== 'undefined' &&
    typeof window.MediaRecorder !== 'undefined'
  )
}

function pickMimeType() {
  const Recorder = window.MediaRecorder
  if (!Recorder.isTypeSupported) return ''
  return CANDIDATE_TYPES.find((type) => Recorder.isTypeSupported(type)) ?? ''
}

/** Default file extension for a blob type. */
export function extensionFor(mimeType = '') {
  if (mimeType.includes('mp4')) return 'm4a'
  if (mimeType.includes('ogg')) return 'ogg'
  return 'webm'
}

function deniedMessage() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const ios =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  if (ios) {
    return 'Microphone is blocked. Allow it in Settings › Privacy & Security › Microphone, then reload the page.'
  }
  if (/Android/i.test(ua)) {
    return 'Microphone is blocked. Tap the lock icon in the address bar › Permissions › Microphone › Allow, or enable it in Android Settings › Apps › Chrome › Permissions › Microphone.'
  }
  if (/Mac/i.test(ua)) {
    return 'Microphone is blocked. Allow it in your browser’s site settings (lock icon in the address bar) and in System Settings › Privacy & Security › Microphone.'
  }
  return 'Microphone is blocked. Enable it in your browser’s site settings (lock icon in the address bar) and try again.'
}

function microphoneError(error) {
  const name = error?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return deniedMessage()
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device.'
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The microphone is busy in another app. Close it and try again.'
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'This microphone does not support the requested audio settings.'
  }
  return error?.message || 'Could not start recording.'
}

/**
 * Ask for the microphone and start recording.
 * Resolves with a handle: { mimeType, stop() -> Blob, cancel() }.
 */
export async function startRecording() {
  if (!supported()) {
    throw new Error('This browser cannot record audio.')
  }
  if (window.isSecureContext === false) {
    throw new Error('Recording needs a secure page. Open the https:// URL (or localhost) and try again.')
  }

  // Chrome/Edge expose this; Safari and Firefox do not, so a blocked state only
  // surfaces from getUserMedia there - handled in the catch below.
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' })
    if (status?.state === 'denied') throw new Error(deniedMessage())
  } catch (error) {
    if (error instanceof Error && !(error instanceof TypeError)) throw error
  }

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  } catch (error) {
    throw new Error(microphoneError(error))
  }

  const mimeType = pickMimeType()
  let recorder
  try {
    const Recorder = window.MediaRecorder
    recorder = new Recorder(stream, mimeType ? { mimeType } : undefined)
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop())
    throw new Error(error?.message || 'Could not start the recorder.')
  }

  const chunks = []
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }

  const releaseTracks = () => stream.getTracks().forEach((track) => track.stop())
  const type = recorder.mimeType || mimeType || 'audio/webm'

  try {
    // Timeslice keeps chunks flowing so a long recording is not held in memory
    // as a single buffer until stop().
    recorder.start(250)
  } catch (error) {
    releaseTracks()
    throw new Error(error?.message || 'Could not start the recorder.')
  }

  return {
    mimeType: type,
    stop() {
      return new Promise((resolve, reject) => {
        recorder.onerror = (event) => {
          releaseTracks()
          reject(new Error(event?.error?.message || 'Recording failed.'))
        }
        recorder.onstop = () => {
          releaseTracks()
          resolve(new Blob(chunks, { type }))
        }
        if (recorder.state === 'inactive') {
          releaseTracks()
          resolve(new Blob(chunks, { type }))
          return
        }
        recorder.stop()
      })
    },
    cancel() {
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        /* already stopped */
      }
      releaseTracks()
    },
  }
}
