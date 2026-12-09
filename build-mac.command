#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "请在 Apple Silicon Mac 的原生终端中运行。" >&2
  exit 1
fi
export PATH="${HOME}/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:${PATH}"
for tool in node npm cargo rustc; do
  if ! command -v "$tool" >/dev/null; then
    echo "缺少 $tool。请先准备 arm64 版本的 Node.js 22（含 npm）和 Rust stable。" >&2
    exit 1
  fi
done
if ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(process.arch === "arm64" && (major > 20 || (major === 20 && minor >= 9)) ? 0 : 1)'; then
  echo "请使用 arm64 版本的 Node.js 20.9 或更高版本。" >&2
  exit 1
fi
if ! xcrun --find swiftc >/dev/null || ! xcrun --sdk macosx --show-sdk-path >/dev/null; then
  echo "请先安装 Xcode Command Line Tools，再运行本文件。" >&2
  exit 1
fi
if ! rustc -vV | grep -q '^host: aarch64-apple-darwin$'; then
  echo "请使用 aarch64-apple-darwin 的 Rust stable 工具链。" >&2
  exit 1
fi
export NEXT_TELEMETRY_DISABLED=1
npm exec --yes --package=pnpm@10.34.5 -- pnpm install --frozen-lockfile
node scripts/package-desktop.mjs
node scripts/build-installer.mjs

dist="node_modules/.checkcc-dist"
version="$(node -p "require('./package.json').version")"
app="$dist/guardCC-tauri-darwin-arm64/guardCC.app"
plist="$app/Contents/Info.plist"
binary="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$plist")"
test "$binary" = guardCC
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" = "$version"
lipo "$app/Contents/MacOS/$binary" -verify_arch arm64
codesign --verify --deep --strict "$app"
dmg="$dist/guardCC-$version-arm64.dmg"
hdiutil verify "$dmg"
zip="$dist/guardCC-macOS-arm64.zip"
unzip -tq "$zip"
result="$(mktemp -d "$PWD/guardCC-macOS-$version.XXXXXX")"
cp "$dmg" "$zip" "$result/"
printf '\nMac 安装包和应用压缩包已保存至\n%s\n' "$result"
