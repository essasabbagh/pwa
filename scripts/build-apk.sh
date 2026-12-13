#!/usr/bin/env bash
# Build a debug APK: web bundle -> Capacitor sync -> Gradle assembleDebug.
# Capacitor 7 needs JDK 21+; if JAVA_HOME is older, fall back to a newer JDK.
set -euo pipefail

cd "$(dirname "$0")/.."

java_major() {
  "$1" -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -n 1
}

choose_java_home() {
  local candidates=(
    "${JAVA_HOME:-}"
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    "$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
    "$(/usr/libexec/java_home 2>/dev/null || true)"
  )
  for home in "${candidates[@]}"; do
    [ -n "$home" ] && [ -x "$home/bin/java" ] || continue
    local major
    major="$(java_major "$home/bin/java")"
    if [ -n "$major" ] && [ "$major" -ge 21 ]; then
      echo "$home"
      return 0
    fi
  done
  return 1
}

if ! JAVA_HOME_PICK="$(choose_java_home)"; then
  echo "error: no JDK 21+ found. Install one (e.g. 'brew install openjdk@21') and retry." >&2
  exit 1
fi

export JAVA_HOME="$JAVA_HOME_PICK"
echo "Using JAVA_HOME=$JAVA_HOME"

npm run build
npx cap sync android

cd android
./gradlew assembleDebug

cd ..
echo
echo "APK: android/app/build/outputs/apk/debug/app-debug.apk"
