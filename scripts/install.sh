#!/bin/sh
# Installs Herdsman, or updates it, on macOS (Apple Silicon) and on Ubuntu 24.04 or later (x86_64):
#
#   curl -fsSL https://raw.githubusercontent.com/tiendvd01/herdsman/master/scripts/install.sh | sh
#
# HERDSMAN_VERSION=1.7.0 picks a version. HERDSMAN_APP_DIR is another folder than /Applications on macOS.
# HERDSMAN_RELEASES_URL points elsewhere (tests).
set -eu

releases=${HERDSMAN_RELEASES_URL:-https://github.com/tiendvd01/herdsman/releases}
apps=${HERDSMAN_APP_DIR:-/Applications}
app=$apps/Herdsman.app

say() { printf '%s\n' "$*"; }
fail() { say "herdsman: $*" >&2; exit 1; }

# A function, so that a download of this script that breaks off runs nothing.
main() {
  system="$(uname -s) $(uname -m)"
  case "$system" in
    "Darwin arm64")
      package=aarch64.app.tar.gz
      [ -w "$apps" ] || fail "cannot write to $apps; set HERDSMAN_APP_DIR to a folder of yours"
      running=$(pgrep -f "^$app/Contents/MacOS/" || true) ;;
    "Linux x86_64")
      package=amd64.deb
      command -v apt-get >/dev/null 2>&1 || fail "needs apt-get, because the package is for Ubuntu"
      running=$(pgrep -x herdsman || true) ;;
    *) fail "no build for $system; see https://github.com/tiendvd01/herdsman#to-build-from-source" ;;
  esac
  [ -z "$running" ] || fail "quit Herdsman first, then run this again"

  version=${HERDSMAN_VERSION:-}
  if [ -z "$version" ]; then
    # It leads to …/releases/tag/v1.7.0.
    latest=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$releases/latest") || fail "cannot reach $releases"
    version=${latest##*/v}
  fi
  file=Herdsman_${version}_$package
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  say "Downloading Herdsman $version"
  curl -fL --progress-bar "$releases/download/v$version/$file" -o "$tmp/$file" || fail "could not download $file from $releases"

  if [ "$package" = amd64.deb ]; then
    # apt reads the package as a user of its own.
    chmod 755 "$tmp"
    sudo=sudo
    [ "$(id -u)" != 0 ] || sudo=
    $sudo apt-get install -y --allow-downgrades "$tmp/$file"
  else
    tar -xzf "$tmp/$file" -C "$tmp"
    # Moved, not deleted: when macOS does not allow it, the old app stays whole.
    [ ! -e "$app" ] || mv "$app" "$tmp/old.app"
    mv "$tmp/Herdsman.app" "$app"
  fi
  say "Herdsman $version is installed."

  [ "$(node -p 'parseInt(process.versions.node) >= 24' 2>/dev/null)" = true ] ||
    say "It needs Node.js 24: https://nodejs.org/en/download"
  command -v hc >/dev/null 2>&1 || [ -x "$HOME/.local/bin/hc" ] ||
    say "It needs herdr-core: curl -fsSL https://releases.herdr.dev/core/install.sh | sh"
  [ "$package" != amd64.deb ] || command -v claude >/dev/null 2>&1 || command -v codex >/dev/null 2>&1 || [ -x "$HOME/.local/bin/claude" ] ||
    say "It needs the CLI of Claude or Codex on your PATH."
}

main
