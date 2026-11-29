#!/bin/bash
# Builds Kith.app from the desktop crate (docs/desktop.md › Build).
#
#   desktop/tools/bundle.sh                 release build for this Mac → desktop/dist/Kith.app
#   KITH_UNIVERSAL=1 desktop/tools/bundle.sh   Apple silicon + Intel in one app (needs both Rust targets)
#
# Baked in when set: KITH_SERVER (locks the build to one server), KITH_UPDATE_PUBLIC_KEY (turns the
# updater on). Signed ad hoc unless APPLE_SIGNING_IDENTITY names a Developer ID certificate.
# With KITH_UPDATE_PRIVATE_KEY (a minisign/Tauri key file) it also writes the signed update archive.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$HERE/.." && pwd)
DIST="$HERE/dist"
NAME="Kith"
BUNDLE_ID="app.kith.desktop"
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$HERE/Cargo.toml" | head -1)

cd "$HERE"
if [ "${KITH_UNIVERSAL:-0}" = "1" ]; then
  for t in aarch64-apple-darwin x86_64-apple-darwin; do
    rustup target list --installed | grep -q "^$t$" || { echo "Missing Rust target $t: rustup target add $t"; exit 1; }
    cargo build --release --locked --target "$t" -p kith-desktop
  done
  BIN="$DIST/kith-universal"
  mkdir -p "$DIST"
  lipo -create -output "$BIN" target/aarch64-apple-darwin/release/kith target/x86_64-apple-darwin/release/kith
else
  cargo build --release --locked -p kith-desktop
  BIN=target/release/kith
fi

APP="$DIST/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/kith"
cp "$ROOT/design/icon/icons/desktop/icon.icns" "$APP/Contents/Resources/Kith.icns"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundleExecutable</key><string>kith</string>
  <key>CFBundleIconFile</key><string>Kith</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.education</string>
  <!-- The sign-in page in the browser finishes on kith://signin, which brings Kith back to the front. -->
  <key>CFBundleURLTypes</key>
  <array><dict>
    <key>CFBundleURLName</key><string>$BUNDLE_ID.signin</string>
    <key>CFBundleURLSchemes</key><array><string>kith</string></array>
  </dict></array>
  <key>NSMicrophoneUsageDescription</key><string>Kith listens during a call: when you tap the mic, or by itself if you choose hands-free.</string>
  <key>NSCalendarsFullAccessUsageDescription</key><string>Pip can see what's coming up this week, and add things you ask for (you say yes each time).</string>
  <key>NSRemindersFullAccessUsageDescription</key><string>Pip can see your to-dos, and add reminders you ask for (you say yes each time).</string>
  <key>NSAppleEventsUsageDescription</key><string>Kith can see whether Apple Music is playing, so Pip can listen along.</string>
</dict>
</plist>
PLIST

IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
if [ "$IDENTITY" = "-" ]; then
  codesign --force --deep --sign - "$APP"
else
  codesign --force --deep --options runtime --timestamp --sign "$IDENTITY" "$APP"
fi
codesign --verify --deep --strict "$APP"
echo "Built $APP ($VERSION)"

if [ -n "${KITH_UPDATE_PRIVATE_KEY:-}" ]; then
  ( cd "$DIST" && tar -czf "$NAME.app.tar.gz" "$NAME.app" )
  echo "Sign it with the family's key: cargo tauri signer sign -k \"\$KITH_UPDATE_PRIVATE_KEY\" \"$DIST/$NAME.app.tar.gz\""
  echo "(or minisign -S -s <key> -m \"$DIST/$NAME.app.tar.gz\"), then upload as app \"desktop\" (docs/updates.md › 7)."
fi
