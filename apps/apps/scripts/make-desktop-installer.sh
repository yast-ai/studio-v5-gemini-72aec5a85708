#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

export PATH="$HOME/.cargo/bin:$PATH"
mkdir -p macos/modules

TARGET_ARCH="${1:-aarch64-apple-darwin}"

(
  cd "$PWD/scripts/signing-engine"
  MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --release --target "$TARGET_ARCH"
)

working=$(mktemp -d)
trap 'rm -rf "$working"' EXIT
xcodebuild -create-xcframework \
  -library "$PWD/scripts/signing-engine/target/$TARGET_ARCH/release/libinstall_lab_signing.a" \
  -output "$working/DesktopSigningEngine.xcframework"

rm -rf macos/modules/DesktopSigningEngine.xcframework
mv "$working/DesktopSigningEngine.xcframework" macos/modules/
echo "Built $PWD/macos/modules/DesktopSigningEngine.xcframework"
