#!/bin/bash
# Build and test an appearance updater on Apple Silicon using macOS system tools.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset NODE_OPTIONS NODE_PATH
[[ "$(uname -s)/$(uname -m)" == Darwin/arm64 && $# == 3 ]] || { echo "Usage (Apple Silicon): bash build-dmg.sh PAYLOAD OUTPUT.dmg ORIGINAL-arm64.zip" >&2; exit 1; }
src="$(cd "$(dirname "$0")" && pwd -P)"
payload="$(cd "$1" && pwd -P)"
out="$2"
original="$3"
[[ -f "$payload/appearance.cjs" && -f "$payload/manifest-mac.json" && "$out" == *.dmg ]]
[[ "$(shasum -a 256 "$original" | awk '{print $1}')" == ff6acd44a357efaf0a8bd6d724957c0f4e7e5f5024bd42c0a196dbc5ad12b2f1 ]] || { echo "Unexpected official arm64 archive" >&2; exit 1; }

work="$(mktemp -d "${TMPDIR:-/tmp}/guardcc-appearance.XXXXXXXX")"
mount="$work/mounted"
attached=0
cleanup() {
  if [[ $attached == 1 ]]; then hdiutil detach "$mount" -force || return 1; fi
  rm -rf "$work"
}
trap cleanup EXIT
media="$work/media"
tool="$media/深蓝外观更新.app"
mkdir -p "$media" "$mount" "$work/original" "$work/result"
osacompile -o "$tool" "$src/updater.applescript"
res="$tool/Contents/Resources"
ditto "$payload" "$res/payload"
install -m 0644 "$src/apply-theme.sh" "$res/apply-theme.sh"
if /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$tool/Contents/Info.plist" >/dev/null; then
  /usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier io.github.zwf8654-beep.guardcc.appearance' "$tool/Contents/Info.plist"
else
  /usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string io.github.zwf8654-beep.guardcc.appearance' "$tool/Contents/Info.plist"
fi
codesign --force --sign - "$tool"
codesign --verify --deep --strict "$tool"
hdiutil create -quiet -volname 'guardCC 深蓝外观更新' -srcfolder "$media" -format UDZO -fs HFS+ "$work/tested.dmg"
hdiutil verify "$work/tested.dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$work/tested.dmg"
attached=1
mounted="$mount/深蓝外观更新.app"
codesign --verify --deep --strict "$mounted"
test -s "$mounted/Contents/Resources/Scripts/main.scpt"
ditto -x -k "$original" "$work/original"
from="$work/original/guardCC.app"
to="$work/result/海外集中guard-CC.app"
runner="$mounted/Contents/Resources/apply-theme.sh"
cli="$mounted/Contents/Resources/payload/appearance.cjs"
back=Contents/Resources/backend
bash "$runner" "$from" "$to"
codesign --verify --deep --strict "$from"
codesign --verify --deep --strict "$to"
"$from/$back/runtime/node" "$cli" check "$from/$back/out" | grep -qx original
"$to/$back/runtime/node" "$cli" check "$to/$back/out" | grep -qx applied
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleDisplayName' "$to/Contents/Info.plist")" = '海外集中guard-CC'
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$to/Contents/Info.plist")" = '0.3.6'
if bash "$runner" "$from" "$to"; then echo "Existing copy was overwritten" >&2; exit 1; fi
if ! diff -qr -x out -x .guardcc-deepblue-036-original-mac "$from/$back" "$to/$back"; then echo "Unexpected edits outside the dashboard" >&2; exit 1; fi
hdiutil detach "$mount"
attached=0
mkdir -p "$(dirname "$out")"
cp "$work/tested.dmg" "$out"
shasum -a 256 "$out"
