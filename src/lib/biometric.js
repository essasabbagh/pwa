import { Capacitor } from '@capacitor/core'
import {
  AndroidBiometryStrength,
  BiometricAuth,
  BiometryType,
} from '@aparajita/capacitor-biometric-auth'

const CREDENTIAL_KEY = 'camera-notify.biometric-credential'

const CANCEL_CODES = new Set(['userCancel', 'appCancel', 'systemCancel', 'userFallback'])

export const CANCELLED = 'cancelled'

const NATIVE_NAMES = {
  [BiometryType.touchId]: 'Touch ID',
  [BiometryType.faceId]: 'Face ID',
  [BiometryType.fingerprintAuthentication]: 'Fingerprint',
  [BiometryType.faceAuthentication]: 'Face unlock',
  [BiometryType.irisAuthentication]: 'Iris unlock',
}

/* ---------------- Native (Android / iOS) ---------------- */

function nativeError(err) {
  const code = err?.code || ''
  const wrapped = (message) => Object.assign(new Error(message), { code, cancel: CANCEL_CODES.has(code) })
  if (CANCEL_CODES.has(code)) return wrapped('Authentication cancelled.')
  switch (code) {
    case 'biometryNotEnrolled':
      return wrapped('No fingerprint or face unlock is enrolled. Add one in the device settings first.')
    case 'biometryNotAvailable':
      return wrapped('This device has no fingerprint or face unlock available to apps.')
    case 'biometryLockout':
      return wrapped('Too many failed attempts. Unlock the device with its passcode, then try again.')
    case 'authenticationFailed':
      return wrapped('Not recognised. Try again.')
    case 'passcodeNotSet':
    case 'noDeviceCredential':
      return wrapped('Set a device passcode or PIN first — Android and iOS need it for biometrics.')
    default:
      return wrapped(err?.message || 'Biometric authentication failed.')
  }
}

async function nativeAuthenticate(reason) {
  let info
  try {
    info = await BiometricAuth.checkBiometry()
  } catch (err) {
    throw nativeError(err)
  }

  if (!info.isAvailable) {
    const message =
      info.reason ||
      'No fingerprint or face unlock is set up on this device. Add one in the device settings first.'
    throw Object.assign(new Error(message), { code: info.code || 'biometryNotAvailable' })
  }

  try {
    await BiometricAuth.authenticate({
      reason,
      cancelTitle: 'Cancel',
      androidTitle: 'Biometric check',
      androidSubtitle: 'Unlock with your fingerprint or face',
      allowDeviceCredential: false,
      androidConfirmationRequired: false,
      // Weak accepts face unlock as well as fingerprint.
      androidBiometryStrength: AndroidBiometryStrength.weak,
    })
  } catch (err) {
    throw nativeError(err)
  }

  const types = info.biometryTypes?.length ? info.biometryTypes : [info.biometryType]
  const names = types.map((type) => NATIVE_NAMES[type]).filter(Boolean)
  return {
    method: names.length ? names.join(' / ') : 'Device biometrics',
    strength: info.strongBiometryIsAvailable ? 'strong' : 'device',
    platform: Capacitor.getPlatform(),
  }
}

/* ---------------- Web (WebAuthn platform authenticator) ---------------- */

const isIpAddress = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')

function randomBytes(length) {
  return crypto.getRandomValues(new Uint8Array(length))
}

function loadCredentialId() {
  try {
    const raw = localStorage.getItem(CREDENTIAL_KEY)
    if (!raw) return null
    const base64 = raw.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

function saveCredentialId(credential) {
  try {
    localStorage.setItem(CREDENTIAL_KEY, credential.id)
  } catch {
    /* private mode: the check still works, it just re-enrolls next time */
  }
}

function clearCredentialId() {
  try {
    localStorage.removeItem(CREDENTIAL_KEY)
  } catch {
    /* ignore */
  }
}

function webError(err) {
  const name = err?.name || ''
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return Object.assign(new Error('Authentication cancelled.'), { cancel: true })
  }
  if (name === 'SecurityError') {
    return new Error(
      'This origin cannot use biometrics. Open the app on localhost or an https domain — IP addresses are not allowed.',
    )
  }
  if (name === 'InvalidStateError') {
    return new Error('This device already has a biometric credential for the app. Try again.')
  }
  return new Error(err?.message || 'Biometric authentication failed.')
}

async function platformAuthenticatorAvailable() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) return false
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

async function registerCredential() {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32),
      rp: { name: 'Camera & Notify' },
      user: {
        id: randomBytes(16),
        name: 'camera-notify-user',
        displayName: 'Camera & Notify user',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'required',
      },
      timeout: 60000,
      attestation: 'none',
    },
  })
  if (!credential) throw Object.assign(new Error('Authentication cancelled.'), { cancel: true })
  saveCredentialId(credential)
  return credential
}

async function verifyCredential(id) {
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: [{ type: 'public-key', id }],
      userVerification: 'required',
      timeout: 60000,
    },
  })
  if (!assertion) throw Object.assign(new Error('Authentication cancelled.'), { cancel: true })
  return assertion
}

async function webAuthenticate() {
  if (!window.isSecureContext) {
    throw new Error('Fingerprint and face unlock need HTTPS. Open the app over https:// or on localhost.')
  }
  if (!window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error('This browser does not support fingerprint or face unlock.')
  }
  if (isIpAddress(location.hostname)) {
    throw new Error(
      'Browsers do not allow biometrics on an IP address. Use https://localhost or a real domain.',
    )
  }
  if (!(await platformAuthenticatorAvailable())) {
    throw new Error(
      'No fingerprint or face unlock is set up for this browser. Enable Touch ID / Face ID / Windows Hello, or use the Android app.',
    )
  }

  let credentialId = loadCredentialId()
  if (!credentialId) {
    try {
      await registerCredential()
    } catch (err) {
      throw webError(err)
    }
    credentialId = loadCredentialId()
    return {
      method: 'Device biometrics (Touch ID, Face ID or fingerprint)',
      strength: 'strong',
      platform: 'web',
      enrolled: true,
    }
  }

  try {
    await verifyCredential(credentialId)
  } catch (err) {
    const wrapped = webError(err)
    if (wrapped.cancel) throw wrapped
    // The stored credential is gone (cleared passkeys, different profile): enroll again.
    clearCredentialId()
    try {
      await registerCredential()
    } catch (retryErr) {
      throw webError(retryErr)
    }
    return {
      method: 'Device biometrics (Touch ID, Face ID or fingerprint)',
      strength: 'strong',
      platform: 'web',
      enrolled: true,
    }
  }

  return {
    method: 'Device biometrics (Touch ID, Face ID or fingerprint)',
    strength: 'strong',
    platform: 'web',
    enrolled: false,
  }
}

/* ---------------- Public API ---------------- */

export function biometricAuthenticate(reason = 'Confirm it is you') {
  return Capacitor.isNativePlatform() ? nativeAuthenticate(reason) : webAuthenticate()
}
