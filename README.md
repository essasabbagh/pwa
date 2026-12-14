# Camera & Notify

A React PWA with two buttons — **Take photo** and **Show notification** — that also
ships as an Android APK through [Capacitor](https://capacitorjs.com).

## Run in the browser (PWA)

```bash
npm install
npm run dev      # https://localhost:5173
npm run build && npm run preview   # production build + service worker
```

### Test on a phone on the same Wi-Fi

`npm run dev` serves over **HTTPS** on all interfaces (self-signed cert from
`@vitejs/plugin-basic-ssl`), so camera and notifications are allowed outside
`localhost`. Vite prints the address, e.g.:

```
➜  Network:  https://192.168.1.40:5173/
```

Open that **`https://`** URL on the phone and accept the certificate warning
(*Advanced* > *Proceed*). Plain `http://192.168.1.40:5173` will not work, and on
`http` the browser blocks the camera, notifications and service workers.

If the phone cannot connect: allow `node` in *System Settings > Network > Firewall*,
and make sure both devices are on the same network without client isolation.

Camera uses `getUserMedia` (a live preview modal) and falls back to the OS camera
picker on devices without it. Notifications use the Web Notification API, sent through
the service worker so they work on Android Chrome too.

To install as a PWA, open the app over HTTPS (or localhost) and use
"Add to Home screen" / the install icon in the address bar. Deployment must be HTTPS
for camera and notifications to be allowed.

### Install on macOS

`devOptions` is enabled in `vite.config.js`, so `http://localhost:5173` is installable
too — no production build needed.

- **Chrome / Edge:** click the install icon at the right of the address bar, or
  *More (⋮)* > *Cast, save and share* > *Install page as app…*. The app lands in
  `~/Applications/Chrome Apps.localized` and in `chrome://apps`.
- **Safari (macOS 14+):** *File* > *Add to Dock…* (or the Share button). Saved to
  `~/Applications`.
- Uninstall: remove it from the Dock, `chrome://apps`, or delete the `.app` from
  `~/Applications`.

Note: Safari web apps on macOS do not support the Notification API the same way Chrome
does — use Chrome if the notification button must work on the Mac.

## Build the Android APK

Requirements: Android SDK, and a JDK **21–23**. Capacitor 7 cannot compile with 17, and
the project's Gradle 8.11.1 cannot run on 24+ (including the Java 25 bundled with recent
Android Studio), so the script rejects those and looks for a compatible JDK, falling back
to `brew install openjdk@21`.

```bash
npm run apk
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`

Install it on a connected device with:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Shortcuts: `npm run sync:android` (build + copy into the native project),
`npm run open:android` (open the project in Android Studio).

## Run on the iOS simulator

Requires Xcode 15+ (anything that still ships an iOS 15 simulator runtime) and
CocoaPods. The `ios/` project is already committed, so after a web change run:

```bash
npm run sync:ios                       # vite build + copy into ios/
npm run run:ios                        # pick a simulator, builds and launches
```

Or drive `xcodebuild` directly:

```bash
xcodebuild -workspace ios/App/App.xcworkspace -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 16' \
  -derivedDataPath ios/DerivedData build CODE_SIGNING_ALLOWED=NO
xcrun simctl install booted ios/DerivedData/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch booted com.example.cameranotify
```

Two settings are required and already applied: the deployment target is **iOS 15**
(the biometric plugin's podspec requires it, and current Xcode SDKs no longer
build iOS 14 targets), and `ios/App/App/Info.plist` declares the camera, photo
library, microphone, location and Face ID usage descriptions — iOS kills the app
on the first permission request if any of them is missing.

The simulator has no camera, and its Face ID / Touch ID, GPS position and
notifications are simulated (*Features* menu in Simulator: *Face ID* > *Enrolled*,
*Location*). For real capture, run on a device from Xcode with a signing team.

### Native behaviour

| Feature | Browser (PWA) | Android APK |
| --- | --- | --- |
| Take photo | `getUserMedia` preview → capture | `@capacitor/camera` (system camera) |
| Notification | Web Notification API + service worker | `@capacitor/local-notifications` |
| Install app | `beforeinstallprompt` when available, else per-platform steps | disabled (already native) |
| Get location | `navigator.geolocation` + Permissions API hint | `@capacitor/geolocation` (runtime permission) |
| Address lookup | OpenStreetMap Nominatim reverse geocoding (both) | same, over the network |
| Record voice | `getUserMedia` audio + `MediaRecorder` | same WebView APIs; WebView prompts for Android `RECORD_AUDIO` |
| Scan QR / barcode | `BarcodeDetector` when present, else `jsqr` (QR) and `@zxing/library` (1D) on a video frame | WebView has no `BarcodeDetector`, so always `jsqr` + ZXing |
| Pick files | `<input type="file" multiple>` — images, PDFs and any other file from Files / Photos | same system picker through the WebView (Capacitor handles `onShowFileChooser`) |
| Fingerprint / face | WebAuthn platform authenticator (`navigator.credentials`, Touch ID / Face ID / Windows Hello) | `@aparajita/capacitor-biometric-auth` (`androidx.biometric`, weak strength so face unlock counts, no device-PIN fallback) |

Biometrics need a secure context: over the network use the `https://` URL. Browsers
reject WebAuthn on a bare IP address, so test the web path on `localhost` or a real
domain; the APK uses the native prompt and has no such limit. The first successful
web check enrolls one credential in the OS keychain (stored in `localStorage`); later
checks verify it, and if it is gone the next check enrolls again.

Reverse geocoding uses the public Nominatim endpoint, which allows roughly one
request per second and needs no API key; it requires an internet connection, and
a failed lookup only hides the address (the coordinates stay on screen).

`android/app/src/main/AndroidManifest.xml` declares `CAMERA`,
`POST_NOTIFICATIONS`, `RECORD_AUDIO`, `USE_BIOMETRIC`, and the location permissions. The native
notification permission and the WebView's camera/microphone prompts are
requested on first use of each feature.

## Project layout

```
src/App.jsx          buttons, camera modal, preview, file picker card, install help card
src/lib/camera.js    native capture + web frame capture
src/lib/notify.js    web + native notification helpers
src/lib/install.js   beforeinstallprompt capture + per-platform install steps
src/lib/location.js  GPS permissions + position for web and native
src/lib/geocode.js   Nominatim reverse geocoding + address formatting
src/lib/mic.js       microphone permission + MediaRecorder capture
src/lib/qr.js        camera QR / barcode scanning (BarcodeDetector + lazy jsqr + ZXing)
src/lib/biometric.js WebAuthn on the web, native biometric prompt on Android/iOS
vite.config.js       PWA manifest and service worker generation
scripts/build-apk.sh APK build with JDK 21+ detection
```

## Changing the app identity

Edit `capacitor.config.json` (`appId`, `appName`), then re-run `npx cap sync android`.
Launcher icons live in `android/app/src/main/res/mipmap-*`; PWA icons in
`public/pwa-*.png`.

For a release build, configure signing in `android/app/build.gradle` and run
`./gradlew assembleRelease`.
