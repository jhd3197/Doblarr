#!/usr/bin/env bash
# Wrap a built osx-* standalone tree in an unsigned .app and zip it.
# Required env: APP_NAME, VERSION, ASSET_BRANCH, PLATFORM, OUT
# The unpacked tree must already exist at $OUT/<App>.<branch>.<version>.<platform>/
#
# The .app is unsigned. macOS Gatekeeper will warn; users can open it from
# Finder with right-click > Open, or clear the quarantine flag:
#   xattr -dr com.apple.quarantine Doblarr.app
set -euo pipefail

file_sha256() {
  # Write "<hash>  <basename>" next to the file, GNU sha256sum format.
  local f=$1 dest=$2
  local dir base hash
  dir=$(CDPATH= cd -- "$(dirname "$f")" && pwd)
  base=$(basename "$f")
  if command -v sha256sum >/dev/null 2>&1; then
    (cd "$dir" && sha256sum "$base" > "$dest")
  else
    hash=$(shasum -a 256 "$f" | awk '{print $1}')
    printf '%s  %s\n' "$hash" "$base" > "$dest"
  fi
}

APP_NAME=${APP_NAME:?}
VERSION=${VERSION:?}
ASSET_BRANCH=${ASSET_BRANCH:?}
PLATFORM=${PLATFORM:?}
OUT=${OUT:?}
PACKAGE_NAME=${PACKAGE_NAME:?}
OUT=$(CDPATH= cd -- "$OUT" && pwd)

case "$PLATFORM" in
  osx-arm64|osx-x64) ;;
  *) echo "make-app.sh only applies to osx-* (got $PLATFORM)" >&2; exit 1 ;;
esac

stem="${APP_NAME}.${ASSET_BRANCH}.${VERSION}.${PLATFORM}"
src="$OUT/$stem"
test -d "$src"
test -x "$src/$PACKAGE_NAME"

app_stem="${APP_NAME}.${ASSET_BRANCH}.${VERSION}.${PLATFORM}-app"
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
app="$workdir/${APP_NAME}.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"

# The payload lives in Contents/Resources so codesigning (later) can treat
# Contents/MacOS as just the stub.
cp -a "$src"/. "$app/Contents/Resources/"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleIdentifier</key>
  <string>com.jhd3197.${PACKAGE_NAME}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleExecutable</key>
  <string>${APP_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST

cat > "$app/Contents/MacOS/${APP_NAME}" <<LAUNCH
#!/bin/sh
HERE=\$(CDPATH= cd -- "\$(dirname "\$0")/../Resources" && pwd)
export PATH="\$HERE/ffmpeg:\$PATH"
# config.yaml and ./work are read from the current directory, and Finder starts
# an app in "/", so keep them in the user's Application Support folder.
DATA="\$HOME/Library/Application Support/${APP_NAME}"
mkdir -p "\$DATA"
cd "\$DATA"
# Open the UI once the server is likely up. The unsigned .app typically runs
# without a terminal window.
(sleep 4; open "http://127.0.0.1:6363") &
exec "\$HERE/${PACKAGE_NAME}" serve --host 127.0.0.1 "\$@"
LAUNCH
chmod +x "$app/Contents/MacOS/${APP_NAME}"

zipfile="$OUT/${app_stem}.zip"
rm -f "$zipfile"
# ditto preserves resource forks / AppleDouble better than zip on macOS.
if command -v ditto >/dev/null 2>&1; then
  ditto -c -k --keepParent "$app" "$zipfile"
else
  (cd "$workdir" && zip -qr "$zipfile" "${APP_NAME}.app")
fi
file_sha256 "$zipfile" "$OUT/${app_stem}.zip.sha256"
echo "Built $zipfile ($(wc -c < "$zipfile") bytes)"
