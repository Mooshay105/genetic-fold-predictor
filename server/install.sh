#!/bin/sh
set -eu

REPO="Mooshay105/genetic-fold-predictor"
BASE_URL="${FOLD_SERVER_BASE_URL:-https://github.com/$REPO/releases/latest/download}"
INSTALL_DIR="${FOLD_SERVER_INSTALL_DIR:-$HOME/.local/bin}"
SERVICE=0
NO_ENGINES=0

usage() {
	cat <<EOF
Installs or updates fold-server, the self-hosted folding queue for Genetic Fold Predictor.

Usage: install.sh [--service] [--dir <folder>] [--no-engines]

  --service       Also create and start a systemd user service (Linux only).
                  Options for the server come from FOLD_SERVER_ARGS, for example
                  FOLD_SERVER_ARGS="--cpu --public-url https://imac.example.ts.net"
  --dir <folder>  Where to put the binary (default ~/.local/bin)
  --no-engines    Do not ask about installing Python folding engines

Run it again at any time to update to the latest release.
EOF
}

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
	case "$1" in
		--service) SERVICE=1 ;;
		--no-engines) NO_ENGINES=1 ;;
		--dir) [ $# -ge 2 ] || fail "--dir needs a folder"; INSTALL_DIR="$2"; shift ;;
		-h|--help) usage; exit 0 ;;
		*) fail "unknown option $1 (see --help)" ;;
	esac
	shift
done

case "$(uname -s)" in
	Linux) os=linux ;;
	Darwin) os=darwin ;;
	*) fail "fold-server runs on Linux and macOS only" ;;
esac
case "$(uname -m)" in
	x86_64|amd64) arch=x64 ;;
	aarch64|arm64) arch=arm64 ;;
	*) fail "there is no fold-server build for $(uname -m)" ;;
esac
asset="fold-server-$os-$arch"

fetch() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --retry 2 -o "$2" "$1"
	elif command -v wget >/dev/null 2>&1; then
		wget -q -O "$2" "$1"
	else
		fail "curl or wget is needed to download fold-server"
	fi
}

sha256() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | cut -d ' ' -f 1
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | cut -d ' ' -f 1
	else
		fail "sha256sum or shasum is needed to check the download"
	fi
}

tmp="$(mktemp -d)"
staged=""
trap 'rm -rf "$tmp" ${staged:+"$staged"}' EXIT
trap 'exit 1' INT TERM

say "Downloading $asset..."
fetch "$BASE_URL/$asset" "$tmp/$asset" || fail "could not download $BASE_URL/$asset"
fetch "$BASE_URL/SHA256SUMS" "$tmp/SHA256SUMS" || fail "could not download $BASE_URL/SHA256SUMS"

expected="$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$tmp/SHA256SUMS")"
[ -n "$expected" ] || fail "SHA256SUMS does not list $asset"
actual="$(sha256 "$tmp/$asset")"
[ "$expected" = "$actual" ] || fail "the download is corrupt (checksum mismatch); try again"

chmod 755 "$tmp/$asset"
version="$("$tmp/$asset" --version)" || fail "the downloaded binary does not run on this machine"

mkdir -p "$INSTALL_DIR"
INSTALL_DIR="$(cd -- "$INSTALL_DIR" && pwd)"
staged="$(mktemp "$INSTALL_DIR/.fold-server.new.XXXXXX")"
cp "$tmp/$asset" "$staged"
chmod 755 "$staged"
mv -f "$staged" "$INSTALL_DIR/fold-server"
say "Installed fold-server $version to $INSTALL_DIR/fold-server"

if [ "$NO_ENGINES" = 0 ] && [ "${FOLD_SERVER_SKIP_ENGINES:-0}" != 1 ]; then
	if (: </dev/tty) 2>/dev/null; then
		"$INSTALL_DIR/fold-server" engines install </dev/tty || say "Some folding engines could not be installed. Run '$INSTALL_DIR/fold-server engines install' to try again."
	else
		say "No terminal to ask on, so no folding engines were installed. Run '$INSTALL_DIR/fold-server engines install' to choose some."
	fi
fi

case ":$PATH:" in
	*":$INSTALL_DIR:"*) ;;
	*) say "Note: $INSTALL_DIR is not on your PATH. Add it, or run $INSTALL_DIR/fold-server directly." ;;
esac

if [ "$SERVICE" = 1 ]; then
	[ "$os" = linux ] || fail "--service needs systemd (Linux)"
	command -v systemctl >/dev/null 2>&1 || fail "--service needs systemd, but systemctl was not found"
	unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
	unit="$unit_dir/fold-server.service"
	if [ -e "$unit" ]; then
		say "Keeping your existing $unit."
		systemctl --user restart fold-server.service && say "Restarted the fold-server service."
	else
		mkdir -p "$unit_dir"
		cat > "$unit" <<EOF
[Unit]
Description=fold-server, the Boltz-2 queue for Genetic Fold Predictor
After=network-online.target

[Service]
ExecStart="$INSTALL_DIR/fold-server" start ${FOLD_SERVER_ARGS:-}
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
EOF
		systemctl --user daemon-reload
		systemctl --user enable --now fold-server.service
		say "Created and started $unit."
		if command -v loginctl >/dev/null 2>&1; then
			loginctl enable-linger "$(id -un)" 2>/dev/null || say "Run 'loginctl enable-linger $(id -un)' so it keeps running after you log out."
		fi
	fi
	say "Logs: journalctl --user -u fold-server -f"
elif [ "$os" = linux ] && command -v systemctl >/dev/null 2>&1 \
	&& systemctl --user is-active --quiet fold-server.service 2>/dev/null \
	&& systemctl --user show -p ExecStart fold-server.service 2>/dev/null | grep -qF "$INSTALL_DIR/fold-server"; then
	systemctl --user restart fold-server.service && say "Restarted the running fold-server service."
fi

have_engine=0
for pair in boltz:boltz chai1:chai-lab protenix:protenix openfold3:run_openfold esmfold:esm-fold; do
	key="${pair%%:*}"
	bin="${pair#*:}"
	if command -v "$bin" >/dev/null 2>&1 || [ -x "${XDG_DATA_HOME:-$HOME/.local/share}/fold-server/engines/$key/bin/$bin" ]; then
		have_engine=1
	fi
done
if [ "$have_engine" = 0 ]; then
	say ""
	say "No folding engine was found in the usual places, so fold-server may not be able to fold anything yet."
	say "See which it can use with '$INSTALL_DIR/fold-server engines list' and install some with:"
	say "  $INSTALL_DIR/fold-server engines install"
fi

say ""
say "Next: run 'fold-server start' (or check 'fold-server link'), then add the link to your organization"
say "under Settings on the site, or paste it into My server."
