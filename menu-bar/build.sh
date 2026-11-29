#!/usr/bin/env bash
# build.sh — compile the OrcaDash menu bar app into ~/Applications/OrcaDash.app
# and (re)launch it. MIT. Requires Xcode CLT (swiftc).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
APP="$HOME/Applications/OrcaDash.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OrcaDash</string>
  <key>CFBundleIdentifier</key><string>example-client.orcadash</string>
  <key>CFBundleExecutable</key><string>orca-dash</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>10.3</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
cp -f "$DIR"/Assets/*.ttf "$APP/Contents/Resources/" 2>/dev/null || true
swiftc -Onone -swift-version 5 "$DIR/orca-dash.swift" -o "$APP/Contents/MacOS/orca-dash"
pkill -f "OrcaDash.app/Contents/MacOS/orca-dash" 2>/dev/null || true
open "$APP"
echo "OrcaDash installed at $APP — look for ⚡$ in the menu bar."
