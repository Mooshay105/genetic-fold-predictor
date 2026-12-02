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

On a terminal it asks for the server's name, which folding models to install,
and whether to run fold-server in the background. It then installs the models
(fetching a Python they support when the system has none), runs one tiny job
with each so their weights are downloaded, and prints the link for the site.

  --service       Create and start a systemd user service without asking (Linux only).
                  Options for the server come from FOLD_SERVER_ARGS, for example
                  FOLD_SERVER_ARGS="--cpu --public-url https://imac.example.ts.net"
  --dir <folder>  Where to put the binary (default ~/.local/bin)
  --no-engines    Do not ask about installing Python folding engines

Run it again at any time to update to the latest release.
EOF
}

say() { printf '%s\n' "$*"; }
has_tty() { (: </dev/tty) 2>/dev/null; }
ask() {
	printf '%s' "$1" >/dev/tty
	IFS= read -r REPLY </dev/tty || REPLY=""
}
installed_engines() { "$INSTALL_DIR/fold-server" engines list 2>/dev/null | awk '$2 == "installed" { print $1 }'; }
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

CPU_FLAG=""
if ! { command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; }; then
	CPU_FLAG="--cpu"
fi

if has_tty; then
	current_name="$("$INSTALL_DIR/fold-server" name 2>/dev/null || true)"
	default_name="${current_name:-$(hostname -s 2>/dev/null || hostname 2>/dev/null || echo fold-server)}"
	ask "Name for this server, shown on the site [$default_name]: "
	"$INSTALL_DIR/fold-server" name "${REPLY:-$default_name}" >/dev/null || say "Could not save that name (1 to 60 characters); keeping '${current_name:-none}'."
fi

if [ "$NO_ENGINES" = 0 ] && [ "${FOLD_SERVER_SKIP_ENGINES:-0}" != 1 ]; then
	if has_tty; then
		free_gb="$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { print int($4 / 1048576) }')"
		if [ -n "$free_gb" ] && [ "$free_gb" -lt 40 ]; then
			say "Note: only ${free_gb} GB is free in $HOME. Each model needs roughly 10 GB with its weights."
		fi
		before="$(installed_engines)"
		FOLD_SERVER_SKIP_AF3_NOTE=1 "$INSTALL_DIR/fold-server" engines install </dev/tty || say "Some folding engines could not be installed. Run '$INSTALL_DIR/fold-server engines install' to try again."
		new=""
		for engine in $(installed_engines); do
			case "$engine" in boltz2|boltz1|chai1|protenix|openfold3|esmfold) ;; *) continue ;; esac
			case " $(echo $before) " in *" $engine "*) ;; *) new="$new $engine" ;; esac
		done
		if [ -n "$new" ]; then
			say ""
			say "Running one tiny job with each new model so it downloads its weights now. This can take a while${CPU_FLAG:+ on a CPU}; Ctrl-C skips it."
			"$INSTALL_DIR/fold-server" engines warmup $new $CPU_FLAG </dev/tty || say "Some models are not ready yet. Run '$INSTALL_DIR/fold-server engines warmup${CPU_FLAG:+ $CPU_FLAG}' to try again."
		fi
		say ""
		"$INSTALL_DIR/fold-server" engines alphafold3 || true
	else
		say "No terminal to ask on, so no folding engines were installed. Run '$INSTALL_DIR/fold-server engines install' to choose some."
	fi
fi

case ":$PATH:" in
	*":$INSTALL_DIR:"*) ;;
	*) say "Note: $INSTALL_DIR is not on your PATH. Add it, or run $INSTALL_DIR/fold-server directly." ;;
esac

unit_file="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/fold-server.service"
if [ "$SERVICE" = 0 ] && [ "$os" = linux ] && command -v systemctl >/dev/null 2>&1 && [ ! -e "$unit_file" ] && has_tty; then
	ask "Run fold-server in the background now, and start it when this computer starts? [Y/n] "
	case "$REPLY" in [Nn]*) ;; *) SERVICE=1 ;; esac
fi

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
ExecStart="$INSTALL_DIR/fold-server" start ${FOLD_SERVER_ARGS-$CPU_FLAG}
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
for pair in boltz:boltz chai1:chai-lab protenix:protenix openfold3:run_openfold esmfold:esm-fold esmfold:esmfold-hf; do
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
if [ "$SERVICE" = 1 ] || [ -e "$unit_file" ]; then
	"$INSTALL_DIR/fold-server" link || true
else
	say "Next: run 'fold-server start${CPU_FLAG:+ $CPU_FLAG}' (or check 'fold-server link'), then add the link to your organization"
	say "under Settings on the site, or paste it into My server."
fi
