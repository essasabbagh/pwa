import { useEffect, useRef, useState } from 'react'
import { isNative, platformName } from './lib/platform.js'
import { takePhoto, captureFrame } from './lib/camera.js'
import { showNotification } from './lib/notify.js'

export default function App() {
  const [photo, setPhoto] = useState(null)
  const [status, setStatus] = useState(null) // { type: 'error' | 'ok', text }
  const [busy, setBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState(null)

  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const fileInputRef = useRef(null)

  const native = isNative()

  function flash(type, text) {
    setStatus({ type, text })
  }

  /* ---------------- Camera ---------------- */

  async function handleTakePhoto() {
    setStatus(null)
    setPhoto(null)

    if (native) {
      setBusy(true)
      try {
        const dataUrl = await takePhoto()
        setPhoto(dataUrl)
        flash('ok', 'Photo captured with the device camera')
      } catch (err) {
        if (String(err?.message || err).toLowerCase().includes('cancel')) return
        flash('error', err?.message || 'Could not open the camera')
      } finally {
        setBusy(false)
      }
      return
    }

    // Web: live preview when possible, otherwise native file picker with camera capture.
    if (!navigator.mediaDevices?.getUserMedia) {
      fileInputRef.current?.click()
      return
    }
    setCameraError(null)
    setCameraOpen(true)
  }

  useEffect(() => {
    if (!cameraOpen) return
    let cancelled = false

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          videoRef.current.play().catch(() => {})
        }
      })
      .catch((err) => {
        setCameraError(err?.message || 'Camera unavailable')
      })

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [cameraOpen])

  function closeCamera() {
    setCameraOpen(false)
  }

  function shoot() {
    try {
      const dataUrl = captureFrame(videoRef.current)
      setPhoto(dataUrl)
      closeCamera()
      flash('ok', 'Photo captured from the live camera')
    } catch (err) {
      setCameraError(err.message)
    }
  }

  function onFilePicked(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setPhoto(reader.result)
      flash('ok', 'Photo captured with the device camera')
    }
    reader.readAsDataURL(file)
  }

  /* ---------------- Notification ---------------- */

  async function handleNotify() {
    setBusy(true)
    setStatus(null)
    try {
      const channel = await showNotification(
        'Hello from Camera & Notify 👋',
        `This notification was sent at ${new Date().toLocaleTimeString()}.`,
      )
      flash('ok', `Notification shown (via ${channel})`)
    } catch (err) {
      flash('error', err?.message || 'Could not show the notification')
    } finally {
      setBusy(false)
    }
  }

  /* ---------------- UI ---------------- */

  return (
    <main className="app">
      <header className="hero">
        <span className="pill">{native ? `Android · ${platformName()}` : 'PWA · browser'}</span>
        <h1>Camera &amp; Notify</h1>
        <p>Capture a photo or fire a browser notification.</p>
      </header>

      <section className="actions">
        <button className="btn btn-primary" onClick={handleTakePhoto} disabled={busy}>
          <CameraIcon />
          Take photo
        </button>
        <button className="btn btn-secondary" onClick={handleNotify} disabled={busy}>
          <BellIcon />
          Show notification
        </button>
      </section>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={onFilePicked}
      />

      {status && <div className={`status ${status.type}`}>{status.text}</div>}

      {photo && (
        <figure className="preview">
          <img src={photo} alt="Captured" />
          <figcaption>
            <a className="link" href={photo} download={`photo-${Date.now()}.jpg`}>
              Download photo
            </a>
          </figcaption>
        </figure>
      )}

      {!photo && !status && (
        <p className="hint">
          {native
            ? 'Photos use the native camera and notifications use Android notifications.'
            : 'Install this app from the browser menu to run it full screen (PWA).'}
        </p>
      )}

      {cameraOpen && (
        <div className="modal" role="dialog" aria-modal="true">
          <div className="camera">
            <video ref={videoRef} playsInline muted autoPlay />
            {cameraError && <p className="camera-error">{cameraError}</p>}
            <div className="camera-actions">
              <button className="btn btn-ghost" onClick={closeCamera}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={shoot} disabled={!!cameraError}>
                Capture
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  )
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  )
}
