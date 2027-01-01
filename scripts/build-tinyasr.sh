#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rev=82df8aaa266baacd80f54f80459028dd24e55b31
rust=1.93.0
target=aarch64-linux-android
ndk=27.1.12297006
out="$PWD/.onyx-build/tinyasr"
tools="${ANDROID_NDK_HOME:-$ANDROID_HOME/ndk/$ndk}/toolchains/llvm/prebuilt/linux-x86_64/bin"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$tools/aarch64-linux-android24-clang"
if [[ ! -x "$CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER" ]]; then
  sdkmanager "ndk;$ndk"
fi
test -x "$CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"
rustup toolchain install "$rust" --profile minimal --target "$target" --no-self-update
mkdir -p "$out"
if [[ ! -s "$out/libtinyasr.a" || ! -s "$out/tinyasr.h" || "$(cat "$out/revision" 2>/dev/null || true)" != "$rev" ]]; then
  src=$(mktemp -d)
  trap 'rm -rf "$src"' EXIT
  # The upstream repository also contains gigabytes of model blobs.
  git -C "$src" init -q
  git -C "$src" remote add origin https://github.com/dkaraush/tinyasr.git
  git -C "$src" config remote.origin.promisor true
  git -C "$src" config remote.origin.partialclonefilter blob:none
  git -C "$src" fetch --depth=1 --filter=blob:none origin "$rev"
  git -C "$src" checkout "$rev" -- Cargo.toml include src
  cargo +"$rust" build --offline --manifest-path "$src/Cargo.toml" --lib --release --features c-api --target "$target"
  cp "$src/target/$target/release/libtinyasr.a" "$src/include/tinyasr.h" "$out/"
  echo "$rev" > "$out/revision"
fi
"$tools/llvm-nm" --defined-only "$out/libtinyasr.a" > "$out/symbols"
grep -q ' T tinyasr_session_push$' "$out/symbols"
rm "$out/symbols"
