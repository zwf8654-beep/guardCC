#!/bin/bash
# Apply a UI update to a separate copy of the official arm64 v0.3.6 bundle.
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset NODE_OPTIONS NODE_PATH

fail() { echo "$*" >&2; exit 1; }
fingerprint() { shasum -a 256 "$1" | awk '{print $1}'; }

[[ $# == 2 && "$(uname -s)" == Darwin ]] || fail "需要 macOS 和原版 guardCC.app。"
source_app=${1%/}
target_app=${2%/}
[[ "$source_app" = /* && "$target_app" = /* && "$target_app" == */海外集中guard-CC.app ]] || fail "所选路径无效。"
[[ -d "$source_app" && ! -L "$source_app" ]] || fail "请选择原版 guardCC.app。"
[[ ! -e "$target_app" && ! -L "$target_app" ]] || fail "目标应用已存在。请在 Finder 中使用现有副本，或将其移走后再次更新。"
resources="$(cd "$(dirname "$0")" && pwd -P)"
plist="$source_app/Contents/Info.plist"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")" == io.github.aacs111.envguardcc ]] || fail "所选应用与 guardCC 不匹配。"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")" == 0.3.6 ]] || fail "此更新适用于 guardCC v0.3.6。"

# Pin the official executable and its sealed-resource index before running bundled Node.
[[ "$(fingerprint "$source_app/Contents/MacOS/guardCC")" == 3f78e47055d7f6801ce2bc8fd99ce9ae22a6a03d3fcbc8d78271a2aa6f064602 ]] || fail "原版应用的程序校验失败。请选择 GitHub 发布的 Mac v0.3.6。"
[[ "$(fingerprint "$source_app/Contents/_CodeSignature/CodeResources")" == fdf1ef1c038bb4028a4385ef753dfb8e1e8396c1e4b141bdc231e0c0e06edad8 ]] || fail "原版应用的资源校验失败。请选择 GitHub 发布的 Mac v0.3.6。"
codesign --verify --deep --strict "$source_app"

parent="$(dirname "$target_app")"
mkdir -p "$parent"
work="$(mktemp -d "$parent/.guardcc-appearance.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
copy="$work/海外集中guard-CC.app"
ditto "$source_app" "$copy"
backend="$copy/Contents/Resources/backend"
[[ "$(fingerprint "$backend/runtime/node")" == 19f4c287b1248d393b82f0f3b7376b73e9cbdbc2ee21d27de60d81ad218189a7 ]] || fail "运行环境文件校验失败。"
node="$backend/runtime/node"
"$node" "$resources/payload/appearance.cjs" apply "$backend/out"
"$node" "$resources/payload/appearance.cjs" check "$backend/out" | grep -qx applied || fail "界面文件校验失败。"
/usr/libexec/PlistBuddy -c 'Set :CFBundleDisplayName 海外集中guard-CC' "$copy/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleName 海外集中guard-CC' "$copy/Contents/Info.plist"

# The official build is ad-hoc signed. Only reseal this enclosing copy.
codesign --force --sign - "$copy"
codesign --verify --deep --strict "$copy"
"$node" -e 'const fs=require("node:fs"); const [from,to]=process.argv.slice(1); if(fs.existsSync(to)) throw Error("目标应用已存在。"); fs.renameSync(from,to);' "$copy" "$target_app"
