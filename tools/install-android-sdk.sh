#!/usr/bin/env bash
# Installs a headless Android SDK + NDK sufficient to build the SAHM development
# build (apps/mobile). Intended for CI or a fresh Linux box; on a developer
# machine Android Studio already provides all of this.
#
#   bash tools/install-android-sdk.sh
#   export ANDROID_HOME="$HOME/android-sdk"
set -euo pipefail

ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
CMDLINE_VERSION="13114758" # commandlinetools-linux, Android Studio Koala+
NDK_VERSION="${NDK_VERSION:-27.1.12297006}" # React Native 0.76+ default

mkdir -p "$ANDROID_HOME/cmdline-tools"

if [ ! -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "==> Downloading Android command-line tools"
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/tools.zip" \
    "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_VERSION}_latest.zip"
  unzip -q "$tmp/tools.zip" -d "$tmp"
  rm -rf "$ANDROID_HOME/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
  rm -rf "$tmp"
fi

export ANDROID_HOME
export ANDROID_SDK_ROOT="$ANDROID_HOME"
SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"

echo "==> Accepting licences"
yes | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true

echo "==> Installing packages"
"$SDKMANAGER" --install \
  "platform-tools" \
  "platforms;android-36" \
  "platforms;android-35" \
  "build-tools;36.0.0" \
  "build-tools;35.0.0" \
  "ndk;${NDK_VERSION}" \
  "cmake;3.22.1" >/dev/null

cat <<EOF

Android SDK ready at $ANDROID_HOME

Add to your shell profile:
  export ANDROID_HOME="$ANDROID_HOME"
  export PATH="\$ANDROID_HOME/platform-tools:\$ANDROID_HOME/cmdline-tools/latest/bin:\$PATH"
EOF
