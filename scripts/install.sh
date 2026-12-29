#!/bin/sh
# Installs Herdsman, or updates it, on macOS (Apple Silicon) and on Ubuntu 24.04 or later (x86_64):
#
#   curl -fsSL https://raw.githubusercontent.com/tiendvd01/herdsman/master/scripts/install.sh | sh
#
# Node.js 24 and herdr-core (hc) go into the data folder of the app, each only when the user has none.
#
# HERDSMAN_VERSION=1.7.0 picks a version. HERDSMAN_APP_DIR is another folder than /Applications on macOS,
# and HERDSMAN_DATA_DIR another data folder, for the app too. HERDSMAN_RELEASES_URL points elsewhere (tests).
set -eu

releases=${HERDSMAN_RELEASES_URL:-https://github.com/tiendvd01/herdsman/releases}
node_releases=https://nodejs.org/dist/latest-v24.x
apps=${HERDSMAN_APP_DIR:-/Applications}
app=$apps/Herdsman.app

say() { printf '%s\n' "$*"; }
fail() { say "herdsman: $*" >&2; exit 1; }
download() { curl -fL --progress-bar "$1" -o "$2" || fail "could not download $1"; }

has_node() {
  [ ! -x "$tools/node/bin/node" ] || return 0
  new_enough='process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)'
  # nvm is often there only in the login shell, where the app looks as well.
  node -e "$new_enough" >/dev/null 2>&1 ||
    "${SHELL:-/bin/sh}" -lic "node -e '$new_enough'" </dev/null >/dev/null 2>&1
}

has_hc() { command -v hc >/dev/null 2>&1 || [ -x "$HOME/.local/bin/hc" ] || [ -x "$tools/hc/hc" ]; }

install_node() {
  say "Downloading Node.js 24"
  curl -fsSL "$node_releases/SHASUMS256.txt" -o "$tmp/sums" || fail "cannot reach $node_releases"
  sum=$(grep -- "-$node_platform\.tar\.gz\$" "$tmp/sums") || fail "no Node.js for $node_platform"
  archive=${sum##* }
  download "$node_releases/$archive" "$tmp/$archive"
  check=sha256sum
  command -v sha256sum >/dev/null 2>&1 || check="shasum -a 256"
  (cd "$tmp" && printf '%s\n' "$sum" | $check -c - >/dev/null) || fail "the download of Node.js is damaged; try again"
  mkdir "$tmp/node"
  tar -xzf "$tmp/$archive" -C "$tmp/node" --strip-components 1
  rm -rf "$tools/node"
  mv "$tmp/node" "$tools/node"
}

# A function, so that a download of this script that breaks off runs nothing.
main() {
  # As root, the tools would go to the data folder of root.
  [ -z "${SUDO_USER:-}" ] || fail "run this without sudo; it asks for your password when it needs it"
  system="$(uname -s) $(uname -m)"
  case "$system" in
    "Darwin arm64")
      package=aarch64.app.tar.gz
      node_platform=darwin-arm64
      data="$HOME/Library/Application Support/app.herdsman"
      [ -w "$apps" ] || fail "cannot write to $apps; set HERDSMAN_APP_DIR to a folder of yours"
      running=$(pgrep -f "^$app/Contents/MacOS/" || true) ;;
    "Linux x86_64")
      package=amd64.deb
      node_platform=linux-x64
      data=${XDG_DATA_HOME:-$HOME/.local/share}/app.herdsman
      command -v apt-get >/dev/null 2>&1 || fail "needs apt-get, because the package is for Ubuntu"
      running=$(pgrep -x herdsman || true) ;;
    *) fail "no build for $system; see https://github.com/tiendvd01/herdsman#to-build-from-source" ;;
  esac
  [ -z "$running" ] || fail "quit Herdsman first, then run this again"
  tools=${HERDSMAN_DATA_DIR:-$data}/runtimes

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
  download "$releases/download/v$version/$file" "$tmp/$file"

  if [ "$package" = amd64.deb ]; then
    # apt reads the package as a user of its own.
    chmod 755 "$tmp"
    sudo apt-get install -y --allow-downgrades "$tmp/$file"
  else
    tar -xzf "$tmp/$file" -C "$tmp"
    # Moved, not deleted: when macOS does not allow it, the old app stays whole.
    [ ! -e "$app" ] || mv "$app" "$tmp/old.app"
    mv "$tmp/Herdsman.app" "$app"
  fi

  # The data folder holds the conversations, so only the user may read it.
  (umask 077 && mkdir -p "$tools")
  has_node || install_node
  if ! has_hc; then
    curl -fsSL https://releases.herdr.dev/core/install.sh | HC_INSTALL_DIR="$tools/hc" sh || true
    has_hc || fail "Herdsman $version is installed, but hc is not; see https://herdr.dev/core/"
  fi

  say "Herdsman $version is installed."
  [ "$package" != amd64.deb ] || command -v claude >/dev/null 2>&1 || command -v codex >/dev/null 2>&1 || [ -x "$HOME/.local/bin/claude" ] ||
    say "It needs the CLI of Claude or Codex on your PATH."
}

main
