#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rev=1aeee83863b9fd795a8b994965d379735dfdab67
patch="$PWD/scripts/tinyasr-dialogue.patch"
ffi="$PWD/scripts/tinyasr/ffi.patch"
lock="$PWD/scripts/tinyasr/Cargo.lock"
revision="$rev-$(cat "$patch" "$ffi" "$lock" | sha256sum | cut -d' ' -f1)"
rust=1.93.0
target=aarch64-linux-android
ndk=27.1.12297006
out="$PWD/.onyx-build/tinyasr"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
  export ANDROID_NDK_HOME="${sdk:?Set ANDROID_HOME or ANDROID_SDK_ROOT}/ndk/$ndk"
fi
if [[ ! -d "$ANDROID_NDK_HOME" ]]; then
  : "${sdk:?Set ANDROID_HOME or ANDROID_SDK_ROOT to install the NDK}"
  sdkmanager=$(command -v sdkmanager || true)
  if [[ -z "$sdkmanager" ]]; then
    for candidate in "$sdk/cmdline-tools/latest/bin/sdkmanager" "$sdk"/cmdline-tools/*/bin/sdkmanager; do
      if [[ -x "$candidate" ]]; then
        sdkmanager="$candidate"
        break
      fi
    done
  fi
  if [[ -z "$sdkmanager" ]]; then
    echo "sdkmanager missing from PATH and $sdk/cmdline-tools" >&2
    exit 1
  fi
  export PATH="$(dirname "$sdkmanager"):$PATH"
  # Process substitution keeps yes's expected SIGPIPE out of the install status.
  "$sdkmanager" --sdk_root="$sdk" "ndk;$ndk" < <(yes)
fi

tools="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$tools/aarch64-linux-android24-clang"
for tool in "$CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER" "$tools/llvm-nm"; do
  if [[ ! -x "$tool" ]]; then
    echo "Missing NDK executable $tool" >&2
    exit 1
  fi
done

export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$HOME/.cargo/bin:$PATH"
if ! command -v rustup >/dev/null; then
  # Bootstrap only on the Linux x86_64 build host used by this NDK.
  bootstrap=$(mktemp -d)
  trap 'rm -rf "$bootstrap"' EXIT
  curl -fsSL --retry 3 https://static.rust-lang.org/rustup/archive/1.28.2/x86_64-unknown-linux-gnu/rustup-init \
    -o "$bootstrap/rustup-init"
  echo "20a06e644b0d9bd2fbdbfd52d42540bdde820ea7df86e92e533c073da0cdd43c  $bootstrap/rustup-init" | sha256sum -c -
  chmod +x "$bootstrap/rustup-init"
  "$bootstrap/rustup-init" -y --no-modify-path --default-toolchain none
  rm -rf "$bootstrap"
  trap - EXIT
fi
rustup toolchain install "$rust" --profile minimal --component cargo --target "$target" --no-self-update
mkdir -p "$out"
if [[ ! -s "$out/source/Cargo.toml" || ! -s "$out/libtinyasr.a" || ! -s "$out/tinyasr.h" || "$(cat "$out/revision" 2>/dev/null || true)" != "$revision" ]]; then
  src=$(mktemp -d)
  trap 'rm -rf "$src"' EXIT
  # The upstream repository also contains gigabytes of model blobs.
  git -C "$src" init -q
  git -C "$src" remote add origin https://github.com/dkaraush/tinyasr.git
  git -C "$src" config remote.origin.promisor true
  git -C "$src" config remote.origin.partialclonefilter blob:none
  git -C "$src" fetch --depth=1 --filter=blob:none origin "$rev"
  git -C "$src" checkout "$rev" -- Cargo.toml include src
  # The pinned C API does not expose Silero thresholds or endpoint controls.
  git -C "$src" apply "$patch"
  git -C "$src" apply "$ffi"
  cp "$lock" "$src/Cargo.lock"
  rustup run "$rust" cargo build --locked --offline --manifest-path "$src/Cargo.toml" --lib --release --features c-api --target "$target"
  cp "$src/target/$target/release/libtinyasr.a" "$src/include/tinyasr.h" "$out/"
  # Retain the exact patched sources so CI can run Rust tests on cache hits.
  rm -rf "$out/source"
  mkdir "$out/source"
  cp -R "$src"/{Cargo.toml,Cargo.lock,src,include} "$out/source/"
  echo "$revision" > "$out/revision"
fi
rustup run "$rust" cargo test --locked --offline --manifest-path "$out/source/Cargo.toml" --lib --features c-api --target-dir "$out/../tinyasr-tests"
"$tools/llvm-nm" --defined-only "$out/libtinyasr.a" > "$out/symbols"
grep -q ' T tinyasr_session_reset$' "$out/symbols"
grep -q ' T tinyasr_session_last_voice$' "$out/symbols"
grep -q ' T tinyasr_session_push$' "$out/symbols"
grep -q ' T tinyasr_session_set_context$' "$out/symbols"
grep -q 'void tinyasr_session_set_context(' "$out/tinyasr.h"
rm "$out/symbols"
