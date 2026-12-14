import { useEffect, useRef, useState } from 'react'
import { isNative, platformLabel } from './lib/platform.js'
import { takePhoto, captureFrame } from './lib/camera.js'
import { showNotification } from './lib/notify.js'
import {
  canPromptInstall,
  getInstallGuide,
  isStandalone,
  promptInstall,
  subscribeInstall,
} from './lib/install.js'
import { getCurrentLocation } from './lib/location.js'
import { reverseGeocode } from './lib/geocode.js'
import { startRecording, extensionFor } from './lib/mic.js'
import { scanCode } from './lib/qr.js'
import { biometricAuthenticate } from './lib/biometric.js'

export default function App() {
  const [photo, setPhoto] = useState(null)
  const [status, setStatus] = useState(null) // { type: 'error' | 'ok', text }
  const [busy, setBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cameraError, setCameraError] = useState(null)
  const [installReady, setInstallReady] = useState(canPromptInstall)
  const [installGuide, setInstallGuide] = useState(null)
  const [installed, setInstalled] = useState(isStandalone)
  const [location, setLocation] = useState(null)
  const [locating, setLocating] = useState(false)
  // { status: 'loading' | 'ok' | 'error', label, detail, error }
  const [address, setAddress] = useState(null)
  const [recording, setRecording] = useState(false)
  const [startingRec, setStartingRec] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [audio, setAudio] = useState(null) // { url, mimeType, durationMs, size }

  const [qrOpen, setQrOpen] = useState(false)
  const [qrError, setQrError] = useState(null)
  const [qrResult, setQrResult] = useState(null) // { text, format }
  const [copied, setCopied] = useState(false)
  const [bioBusy, setBioBusy] = useState(false)
  const [biometric, setBiometric] = useState(null) // { method, at }
  const [bioLog, setBioLog] = useState([])
  const [randomCode, setRandomCode] = useState(() => generateRandomCode())
  const [codeCopied, setCodeCopied] = useState(false)
  // { id, name, size, type, isImage, url }
  const [files, setFiles] = useState([])

  const qrVideoRef = useRef(null)
  const qrAbortRef = useRef(null)
  const sessionRef = useRef(null)
  const timerRef = useRef(null)
  const audioUrlRef = useRef(null)
  const startedAtRef = useRef(0)
  const geocodeIdRef = useRef(0)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const fileInputRef = useRef(null)
  const filesInputRef = useRef(null)
  const filesRef = useRef([])

  const native = isNative()

  function flash(type, text) {
    setStatus({ type, text })
  }

  useEffect(() => {
    // Chrome/Edge fire this once install criteria are met; Safari never does.
    return subscribeInstall(() => setInstallReady(canPromptInstall()))
  }, [])

  useEffect(() => {
    filesRef.current = files
  }, [files])

  // Object URLs live until the file is removed or the app unmounts.
  useEffect(() => {
    return () => filesRef.current.forEach((file) => URL.revokeObjectURL(file.url))
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onInstalled = () => setInstalled(true)
    window.addEventListener('appinstalled', onInstalled)
    return () => window.removeEventListener('appinstalled', onInstalled)
  }, [])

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

  /* ---------------- Files ---------------- */

  function openFilePicker() {
    setStatus(null)
    filesInputRef.current?.click()
  }

  function onFilesPicked(event) {
    const picked = Array.from(event.target.files || [])
    event.target.value = ''
    if (!picked.length) return

    const stamp = Date.now()
    const added = picked.map((file, index) => ({
      id: `${stamp}-${index}-${file.name}`,
      name: file.name,
      size: file.size,
      type: file.type || '',
      isImage: file.type.startsWith('image/'),
      url: URL.createObjectURL(file),
    }))

    setFiles((current) => [...current, ...added])
    flash('ok', `Added ${added.length} file${added.length === 1 ? '' : 's'}`)
  }

  function removeFile(id) {
    setFiles((current) => {
      const target = current.find((file) => file.id === id)
      if (target) URL.revokeObjectURL(target.url)
      return current.filter((file) => file.id !== id)
    })
  }

  function clearFiles() {
    setFiles((current) => {
      current.forEach((file) => URL.revokeObjectURL(file.url))
      return []
    })
    setStatus(null)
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

  /* ---------------- Install ---------------- */

  async function handleInstall() {
    setStatus(null)

    if (installed) {
      flash('ok', native ? 'Already running as the installed Android app.' : 'Already installed.')
      return
    }

    if (!installReady) {
      setInstallGuide(getInstallGuide())
      return
    }

    try {
      const { outcome } = await promptInstall()
      if (outcome === 'accepted') {
        setInstalled(true)
        setInstallGuide(null)
        flash('ok', 'Installing — the app will open in its own window.')
      } else if (outcome === 'dismissed') {
        flash('error', 'Install dismissed. You can try again any time.')
      } else {
        setInstallGuide(getInstallGuide())
      }
    } catch (err) {
      setInstallGuide(getInstallGuide())
      flash('error', err?.message || 'Could not start the install')
    }
  }

  /* ---------------- Location ---------------- */

  async function handleLocation() {
    setStatus(null)
    setLocating(true)
    setAddress(null)
    const requestId = ++geocodeIdRef.current

    let position
    try {
      position = await getCurrentLocation()
      setLocation(position)
      flash('ok', `Location found (accurate to ~${position.accuracy} m)`)
    } catch (err) {
      setLocation(null)
      flash('error', err?.message || 'Could not read your location')
      return
    } finally {
      setLocating(false)
    }

    // Coordinates are already useful, so a failed address lookup is non-fatal.
    setAddress({ status: 'loading' })
    try {
      const result = await reverseGeocode(position.latitude, position.longitude)
      if (requestId === geocodeIdRef.current) {
        setAddress({ status: 'ok', label: result.label, detail: result.detail, mapsUrl: position.mapsUrl })
      }
    } catch (err) {
      if (requestId === geocodeIdRef.current) {
        setAddress({ status: 'error', error: err?.message || 'Could not look up the address.' })
      }
    }
  }

  /* ---------------- Microphone ---------------- */

  function clearTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  function setAudioClip(next) {
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    audioUrlRef.current = next?.url ?? null
    setAudio(next)
  }

  async function beginRecording() {
    setStatus(null)
    setStartingRec(true)
    try {
      const session = await startRecording()
      sessionRef.current = session
      startedAtRef.current = Date.now()
      setElapsed(0)
      setRecording(true)
      timerRef.current = setInterval(() => {
        setElapsed(Date.now() - startedAtRef.current)
      }, 200)
    } catch (err) {
      setRecording(false)
      flash('error', err?.message || 'Could not start recording')
    } finally {
      setStartingRec(false)
    }
  }

  async function endRecording() {
    const session = sessionRef.current
    sessionRef.current = null
    clearTimer()
    if (!session) return

    setRecording(false)
    const durationMs = Date.now() - startedAtRef.current
    try {
      const blob = await session.stop()
      if (!blob.size) {
        flash('error', 'Nothing was recorded. Check that the microphone is not muted.')
        return
      }
      setAudioClip({
        url: URL.createObjectURL(blob),
        mimeType: blob.type,
        durationMs,
        size: blob.size,
      })
      flash('ok', `Recorded ${formatDuration(durationMs)} of audio`)
    } catch (err) {
      flash('error', err?.message || 'Recording failed')
    }
  }

  function toggleRecording() {
    if (recording) endRecording()
    else if (!startingRec) beginRecording()
  }

  useEffect(() => {
    return () => {
      clearTimer()
      sessionRef.current?.cancel()
      sessionRef.current = null
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    }
  }, [])

  /* ---------------- QR scanner ---------------- */

  function openScanner() {
    setStatus(null)
    setQrError(null)
    setQrResult(null)
    setQrOpen(true)
  }

  function closeScanner() {
    qrAbortRef.current?.abort()
    qrAbortRef.current = null
    setQrOpen(false)
  }

  useEffect(() => {
    if (!qrOpen) return
    const controller = new AbortController()
    qrAbortRef.current = controller
    let cancelled = false

    scanCode({ video: qrVideoRef.current, signal: controller.signal })
      .then(({ text, format }) => {
        if (cancelled) return
        setQrResult({ text, format })
        setQrOpen(false)
        flash('ok', `${format} scanned`)
      })
      .catch((err) => {
        if (cancelled) return
        setQrError(err?.message || 'Could not scan the code')
      })

    return () => {
      cancelled = true
      controller.abort()
      if (qrAbortRef.current === controller) qrAbortRef.current = null
    }
  }, [qrOpen])

  async function copyQrText() {
    if (!qrResult) return
    try {
      await navigator.clipboard.writeText(qrResult.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      flash('error', 'Could not copy. Select the text and copy it manually.')
    }
  }

  /* ---------------- Biometrics ---------------- */

  async function handleBiometric() {
    setStatus(null)
    setBioBusy(true)
    try {
      const result = await biometricAuthenticate('Unlock Camera & Notify')
      const at = new Date().toLocaleTimeString()
      setBiometric({ method: result.method, at })
      setBioLog((entries) => [at, ...entries].slice(0, 3))
      flash('ok', `Verified with ${result.method}`)
    } catch (err) {
      if (err?.cancel) flash('error', 'Authentication cancelled.')
      else flash('error', err?.message || 'Biometric authentication failed')
    } finally {
      setBioBusy(false)
    }
  }

  /* ---------------- Random code ---------------- */

  async function copyRandomCode() {
    try {
      await copyText(randomCode)
      setCodeCopied(true)
      setTimeout(() => setCodeCopied(false), 2000)
    } catch {
      flash('error', 'Could not copy. Select the code and copy it manually.')
    }
  }

  function regenerateCode() {
    setRandomCode(generateRandomCode())
    setCodeCopied(false)
  }

  /* ---------------- UI ---------------- */

  return (
    <main className="app">
      <header className="hero">
        <span className="pill">{native ? `${platformLabel()} · native` : 'PWA · browser'}</span>
        <h1>Camera &amp; Notify</h1>
        <p>Capture a photo or fire a browser notification.</p>
      </header>

      <section className="actions">
        <button className="btn btn-primary" onClick={handleTakePhoto} disabled={busy}>
          <CameraIcon />
          Take photo
        </button>
        <button className="btn btn-secondary" onClick={openFilePicker} disabled={busy}>
          <FilesIcon />
          Pick files
        </button>
        <button className="btn btn-secondary" onClick={handleNotify} disabled={busy}>
          <BellIcon />
          Show notification
        </button>
        <button className="btn btn-secondary" onClick={handleInstall} disabled={busy || installed}>
          <InstallIcon />
          {installed ? 'App installed' : 'Install app'}
        </button>
        <button className="btn btn-secondary" onClick={handleLocation} disabled={busy || locating}>
          {locating ? <span className="spinner" aria-hidden="true" /> : <LocationIcon />}
          {locating ? 'Locating…' : 'Get location'}
        </button>
        <button
          className={`btn ${recording ? 'btn-record' : 'btn-secondary'}`}
          onClick={toggleRecording}
          disabled={busy || startingRec}
          aria-pressed={recording}
        >
          {startingRec ? (
            <span className="spinner" aria-hidden="true" />
          ) : recording ? (
            <span className="rec-dot" aria-hidden="true" />
          ) : (
            <MicIcon />
          )}
          {startingRec
            ? 'Waiting for microphone…'
            : recording
              ? `Stop recording · ${formatDuration(elapsed)}`
              : 'Record voice'}
        </button>
        <button className="btn btn-secondary" onClick={openScanner} disabled={busy}>
          <QrIcon />
          Scan QR / barcode
        </button>
        <button className="btn btn-secondary" onClick={handleBiometric} disabled={busy || bioBusy}>
          {bioBusy ? <span className="spinner" aria-hidden="true" /> : <FingerprintIcon />}
          {bioBusy ? 'Waiting for fingerprint / face…' : 'Unlock with fingerprint / face'}
        </button>
      </section>

      <section className="info-card">
        <h2>Random code</h2>
        <div className="random-row">
          <code className="random-code">{randomCode}</code>
          <button
            className="icon-btn"
            onClick={copyRandomCode}
            aria-label={codeCopied ? 'Copied' : 'Copy code'}
            title={codeCopied ? 'Copied' : 'Copy code'}
          >
            {codeCopied ? <CheckIcon /> : <CopyIcon />}
          </button>
          <button
            className="icon-btn"
            onClick={regenerateCode}
            aria-label="Generate new code"
            title="Generate new code"
          >
            <RefreshIcon />
          </button>
        </div>
      </section>

      {files.length > 0 && (
        <section className="info-card">
          <div className="file-head">
            <h2>Picked files ({files.length})</h2>
            <button className="link" onClick={clearFiles}>
              Clear all
            </button>
          </div>
          <ul className="file-list">
            {files.map((file) => (
              <li key={file.id} className="file-item">
                {file.isImage ? (
                  <img className="file-thumb" src={file.url} alt="" />
                ) : (
                  <span className="file-thumb file-thumb-generic" aria-hidden="true">
                    {fileLabel(file)}
                  </span>
                )}
                <div className="file-meta">
                  <span className="file-name">{file.name}</span>
                  <span className="file-sub">
                    {file.type || 'Unknown type'} · {formatSize(file.size)}
                  </span>
                </div>
                <div className="file-actions">
                  <a className="link" href={file.url} download={file.name}>
                    Save
                  </a>
                  <button className="link" onClick={() => removeFile(file.id)}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {biometric && (
        <section className="info-card">
          <h2>Biometric check</h2>
          <p className="address-line bio-line">
            <CheckIcon />
            Verified with {biometric.method}
          </p>
          <p className="address-line muted">Last check at {biometric.at}</p>
          {bioLog.length > 1 && (
            <p className="address-line muted">
              Earlier checks: {bioLog.slice(1).join(', ')}
            </p>
          )}
        </section>
      )}

      {qrResult && (
        <section className="info-card">
          <h2>{qrResult.format || 'QR code'}</h2>
          <pre className="qr-value">{qrResult.text}</pre>
          <div className="qr-actions">
            <button className="link" onClick={copyQrText}>
              {copied ? 'Copied' : 'Copy value'}
            </button>
            {/^https?:\/\//i.test(qrResult.text) && (
              <a
                className="link"
                href={qrResult.text}
                target="_blank"
                rel="noreferrer noopener"
              >
                Open link
              </a>
            )}
          </div>
        </section>
      )}

      {audio && (
        <section className="info-card">
          <h2>Voice recording</h2>
          <audio className="audio-player" src={audio.url} controls preload="metadata" />
          <p className="audio-meta">
            {formatDuration(audio.durationMs)} · {formatSize(audio.size)}
          </p>
          <a
            className="link"
            href={audio.url}
            download={`recording-${Date.now()}.${extensionFor(audio.mimeType)}`}
          >
            Download recording
          </a>
        </section>
      )}

      {location && (
        <section className="info-card">
          <h2>Current location</h2>
          <div className="address">
            {address?.status === 'loading' && (
              <p className="address-line muted">
                <span className="spinner" aria-hidden="true" /> Looking up the address…
              </p>
            )}
            {address?.status === 'ok' && (
              <>
                <p className="address-line">{address.label}</p>
                {address.detail && <p className="address-line muted">{address.detail}</p>}
              </>
            )}
            {address?.status === 'error' && <p className="address-line muted">{address.error}</p>}
          </div>
          <dl>
            <div>
              <dt>Latitude</dt>
              <dd>{location.latitude.toFixed(6)}</dd>
            </div>
            <div>
              <dt>Longitude</dt>
              <dd>{location.longitude.toFixed(6)}</dd>
            </div>
            <div>
              <dt>Accuracy</dt>
              <dd>±{location.accuracy} m</dd>
            </div>
          </dl>
          <a className="link" href={location.mapsUrl} target="_blank" rel="noreferrer">
            Open in Maps
          </a>
        </section>
      )}

      {installGuide && !installed && (
        <section className="install-help">
          <div className="install-help-head">
            <h2>{installGuide.title}</h2>
            <button
              className="link"
              onClick={() => setInstallGuide(null)}
              aria-label="Close install instructions"
            >
              Close
            </button>
          </div>
          <ol>
            {installGuide.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={onFilePicked}
      />

      {/* No accept filter: images, PDFs and any other file from Files / Photos. */}
      <input ref={filesInputRef} type="file" multiple hidden onChange={onFilesPicked} />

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
            ? `Photos use the native camera and notifications use ${platformLabel()} notifications.`
            : 'Install this app from the browser menu to run it full screen (PWA).'}
        </p>
      )}

      {qrOpen && !qrResult && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Scan a QR code or barcode">
          <div className="camera">
            <video ref={qrVideoRef} playsInline muted autoPlay />
            {qrError ? (
              <p className="camera-error">{qrError}</p>
            ) : (
              <p className="scanner-hint">Point the camera at a QR code or barcode</p>
            )}
            <div className="camera-actions">
              <button className="btn btn-ghost" onClick={closeScanner}>
                Cancel
              </button>
            </div>
          </div>
        </div>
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

function generateRandomCode(length = 8) {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no easily confused 0/O, 1/I/L
  const bytes = new Uint8Array(length)
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  // Fallback for WebViews/browsers without the async Clipboard API.
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    if (!document.execCommand('copy')) throw new Error('copy failed')
  } finally {
    textarea.remove()
  }
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

function fileLabel(file) {
  const ext = file.name.includes('.') ? file.name.split('.').pop() : ''
  const label = ext || file.type.split('/')[1] || 'file'
  return label.slice(0, 4).toUpperCase()
}

function FilesIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h4" strokeLinecap="round" />
    </svg>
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

function LocationIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 21s7-5.686 7-11a7 7 0 1 0-14 0c0 5.314 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  )
}

function InstallIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 3v11" />
      <path d="m7 10 5 5 5-5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  )
}

function QrIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3z" />
      <path d="M15 15h2v2h-2zM19 15h2v2h-2zM15 19h2v2h-2zM19 19h2v2h-2z" />
    </svg>
  )
}

function FingerprintIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 11v3a4 4 0 0 1-4 4" />
      <path d="M8 11a4 4 0 0 1 8 0v2.5" />
      <path d="M5 11a7 7 0 0 1 12-4.9" />
      <path d="M5.5 15a9 9 0 0 0 2 5" />
      <path d="M19 11v3a8 8 0 0 1-.6 3" />
      <path d="M12 18v1.5" />
      <path d="M15.5 18.5a9 9 0 0 0 .8-3V11" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 12 5 5L20 6" />
    </svg>
  )
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10a7 7 0 0 0 14 0" />
      <path d="M12 17v5" />
    </svg>
  )
}

function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  )
}
