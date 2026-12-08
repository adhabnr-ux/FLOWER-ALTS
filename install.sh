#!/bin/sh
# Petal installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.sh | sh
#
# What it does, all of it inside your own home folder, with no administrator rights:
#   1. Downloads Petal (one HTML file, about 300 KB) and its icon over HTTPS.
#   2. Checks each download against the SHA-256 written in this script, and stops if one differs.
#   3. Puts the file in Petal's own folder and adds a launcher that opens it in its own window,
#      using a browser that is already on this computer.
#
# What it never does: ask for a password, use sudo, install a browser or any other program,
# start a background service, change system settings, collect anything, or touch another app.
# In particular it does not read, change or remove Flower or anything Flower has saved.
#
#   update      run the same command again (your rounds are kept)
#   uninstall   curl -fsSL .../install.sh | sh -s -- --uninstall      (your rounds are kept)
#   erase       curl -fsSL .../install.sh | sh -s -- --purge          (rounds deleted too)
#   check       curl -fsSL .../install.sh | sh -s -- --check          (verify what is installed)
#
# Written for plain POSIX sh, so it runs the same under sh, bash, dash and zsh.

set -eu

REPO="adhabnr-ux/FLOWER-ALTS"

# ---- pinned by build/pin.mjs: the exact release this installer accepts (do not edit by hand) ----
PETAL_VERSION="1.0.2"
PETAL_REF="1c5bac0281891712e50a1d7d2aa01997ec18d882"
SHA_HTML="9a5b64babed5562ef175fd3dabc1ed7c4a310eb98564a16a3c5a573f9ff4027f"
SHA_ICNS="566997ac4fd0f68a51aaf48a2795fa2822c83ee23c805a834e2d6960ab16a560"
SHA_PNG="1f7023f61567bc7422b319e23528fbf722f249b6a39d54b6adf00f50fe05294f"
# ---- end pinned ----

MARKER_TEXT="Installed by Petal's install.sh (https://github.com/$REPO). Safe to delete."

# Everything is inside main, and main is called on the last line: if the download of this script
# is cut off part-way, nothing runs.
main() {
	action="${PETAL_ACTION:-install}"
	while [ $# -gt 0 ]; do
		case "$1" in
			--install) action=install ;;
			--uninstall) action=uninstall ;;
			--purge) action=purge ;;
			--check) action=check ;;
			--version) printf 'Petal installer %s\n' "$PETAL_VERSION"; return 0 ;;
			-h | --help) usage; return 0 ;;
			*) die "unknown option: $1 (try --help)" ;;
		esac
		shift
	done

	if [ -t 1 ]; then BOLD=$(printf '\033[1m'); DIM=$(printf '\033[2m'); RESET=$(printf '\033[0m'); else BOLD=''; DIM=''; RESET=''; fi

	case "$(uname -s 2>/dev/null || echo unknown)" in
		Darwin) OS=mac ;;
		Linux) OS=linux ;;
		*) die "this installer is for macOS and Linux. On Windows use the PowerShell command in the README; anywhere else, open the web edition or the single petal.html file in a browser." ;;
	esac

	if [ "$(id -u)" -eq 0 ] && [ "${PETAL_ALLOW_ROOT:-}" != 1 ]; then
		die "do not run this with sudo or as root. Petal installs into your own home folder and needs no special rights."
	fi
	case "${HOME:-}" in
		/*) ;;
		*) die "HOME is not set to a folder, so there is nowhere to install to." ;;
	esac
	[ -d "$HOME" ] && [ -w "$HOME" ] || die "your home folder ($HOME) cannot be written to."

	if [ "$OS" = mac ]; then
		DATA="$HOME/Library/Application Support/PetalFlow"
		APPS="$HOME/Applications"
	else
		DATA="${XDG_DATA_HOME:-$HOME/.local/share}/petalflow"
		BIN_DIR="$HOME/.local/bin"
		DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
	fi
	APP_DIR="$DATA/app"

	case "$action" in
		install) do_install ;;
		uninstall) do_uninstall keep ;;
		purge) do_uninstall purge ;;
		check) do_check ;;
		*) die "unknown action: $action" ;;
	esac
}

usage() {
	cat <<'EOF'
Petal installer (macOS and Linux)

  sh install.sh               install, or update to this version (your rounds are kept)
  sh install.sh --uninstall   remove the app; your rounds stay on this computer
  sh install.sh --purge       remove the app and delete your rounds
  sh install.sh --check       verify the installed copy against this installer's checksums
  sh install.sh --version

Environment:
  PETAL_BROWSER=/path/to/browser   use this browser for Petal's window
  PETAL_OPEN=1                     open Petal when the install finishes
  PETAL_NO_APPLET=1                (Mac) make the app from a plain script, not an AppleScript applet

No administrator rights are needed or used. Nothing outside Petal's own folders is changed.
EOF
}

say() { printf '%s\n' "$*"; }
note() { printf '%s%s%s\n' "${DIM:-}" "$*" "${RESET:-}"; }
warn() { printf 'petal: %s\n' "$*" >&2; }
die() {
	printf '\npetal: %s\n' "$*" >&2
	printf 'petal: nothing else on this computer was changed.\n' >&2
	exit 1
}

# ---- downloading and checking ------------------------------------------------------------------

fetch() { # fetch <https url | absolute path> <destination>
	case "$1" in
		https://*)
			if command -v curl >/dev/null 2>&1; then
				curl --proto '=https' --tlsv1.2 -fsSL --connect-timeout 15 --max-time 180 -o "$2" "$1"
			elif command -v wget >/dev/null 2>&1; then
				wget -q --https-only --timeout=30 --tries=1 -O "$2" "$1"
			else
				die "neither curl nor wget is available, so Petal cannot be downloaded."
			fi
			;;
		/*) cp "$1" "$2" ;;
		*) return 2 ;; # plain http and anything else is refused
	esac
}

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print $1}'
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | awk '{print $1}'
	elif command -v openssl >/dev/null 2>&1; then
		openssl dgst -sha256 "$1" | awk '{print $NF}'
	else
		die "no SHA-256 tool (sha256sum, shasum or openssl) was found, so the download cannot be checked."
	fi
}

# What the last download that could not be made had to say, for the message if none works.
FETCH_SAID=''
# Set when a download could not be made at all (as opposed to arriving and being wrong).
FETCH_AGAIN=''
FETCH_ROUND=1

try_source() { # try_source <source> <expected sha256> <destination>
	rm -f "$3"
	if ! fetch "$1" "$3" 2>"$3.said"; then
		case "$1" in
			https://*)
				FETCH_AGAIN=1
				FETCH_SAID=$(tail -n 1 "$3.said" 2>/dev/null | cut -c 1-200)
				;;
		esac
		rm -f "$3" "$3.said"
		return 1
	fi
	rm -f "$3.said"
	ts_got=$(sha256_of "$3")
	if [ "$ts_got" = "$2" ]; then return 0; fi
	if [ "$FETCH_ROUND" -eq 1 ]; then
		warn "a download did not match its checksum and was thrown away:"
		warn "  $1"
	fi
	rm -f "$3"
	return 1
}

get_verified() { # get_verified <file name in dist/> <expected sha256> <destination>
	[ -n "$2" ] || die "this copy of the installer carries no checksum for $1, so it will not install anything. Use the command from the README."
	FETCH_ROUND=1
	FETCH_SAID=''
	while :; do
		FETCH_AGAIN=''
		if [ -n "${PETAL_BASE_URL:-}" ]; then
			# An explicit source (used by the tests, or for a mirror). The checksum still has to match.
			try_source "${PETAL_BASE_URL%/}/$1" "$2" "$3" && return 0
		else
			try_source "https://raw.githubusercontent.com/$REPO/$PETAL_REF/dist/$1" "$2" "$3" && return 0
			try_source "https://cdn.jsdelivr.net/gh/$REPO@$PETAL_REF/dist/$1" "$2" "$3" && return 0
		fi
		# A download that could not be made at all is often a passing fault (a busy network, a
		# name that could not be looked up just then), so it is tried again, twice, after a short
		# wait. A file that arrived but was not the right one is not asked for again.
		[ -n "$FETCH_AGAIN" ] && [ "$FETCH_ROUND" -lt 3 ] || break
		[ "$FETCH_ROUND" -gt 1 ] || say "  the download did not get through; trying again..."
		sleep $((FETCH_ROUND * 2))
		FETCH_ROUND=$((FETCH_ROUND + 1))
	done
	[ -z "$FETCH_SAID" ] || warn "the last attempt reported: $FETCH_SAID"
	if [ -n "${PETAL_BASE_URL:-}" ]; then
		die "could not get a correct copy of $1 from PETAL_BASE_URL."
	fi
	die "could not download a correct copy of $1. Check the connection (a school or office network may block GitHub) and try again, or use the web edition from the README."
}

# ---- the launcher --------------------------------------------------------------------------------

# The same launcher is used on macOS (inside Petal.app) and Linux (as ~/.local/bin/petal).
write_launcher() { # write_launcher <destination>
	cat >"$1" <<'LAUNCHER'
#!/bin/sh
# Petal launcher, written by Petal's install.sh. https://github.com/adhabnr-ux/FLOWER-ALTS
#
# Opens Petal - one local HTML file - in its own window, using a browser that is already on
# this computer. It starts no server, downloads nothing, and passes no option that weakens the
# browser's security. Petal's window gets its own browser profile, so your rounds are kept
# apart from your normal browsing (and clearing your browser history does not delete them).
#
#   petal              open Petal
#   petal --which      say which browser would be used
#   petal --selftest   run Petal's built-in checks without opening a window
#   petal --version

set -u

case "$(uname -s 2>/dev/null)" in
	Darwin) OS=mac; DATA="$HOME/Library/Application Support/PetalFlow" ;;
	*) OS=linux; DATA="${XDG_DATA_HOME:-$HOME/.local/share}/petalflow" ;;
esac
FILE="$DATA/app/petal.html"

# On an Apple Silicon Mac, always run natively. A browser that is started from a translated
# (Rosetta) program is translated too, and then takes minutes to appear, if it appears at all.
RUNS=native
if [ "$OS" = mac ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
	RUNS=translated
	if [ -z "${PETAL_RESTARTED:-}" ] && arch -arm64 /usr/bin/true 2>/dev/null; then
		PETAL_RESTARTED=1
		export PETAL_RESTARTED
		exec arch -arm64 /bin/sh "$0" ${1+"$@"}
	fi
elif [ -n "${PETAL_RESTARTED:-}" ]; then
	RUNS='native, after leaving Rosetta'
fi
unset PETAL_RESTARTED

fail() {
	printf 'petal: %s\n' "$1" >&2
	# Started from the Dock or Finder there is no terminal to read that in, so say it in a window
	# too. The window closes by itself after two minutes, so nothing is ever left waiting on it.
	if [ "$OS" = mac ] && [ ! -t 2 ] && command -v osascript >/dev/null 2>&1; then
		osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "Petal" buttons {"OK"} default button 1 with icon caution giving up after 120' -e 'end run' "$1" >/dev/null 2>&1
	fi
	exit 1
}

# file:// address for a path: every byte that is not plainly safe is percent-encoded.
file_url() {
	printf 'file://'
	printf '%s' "$1" | od -An -v -tx1 | tr -s ' \n' '\n\n' | while read -r hex; do
		case "$hex" in
			'') ;;
			2d | 2e | 2f | 5f | 7e | 3[0-9] | 4[1-9a-f] | 5[0-9a] | 6[1-9a-f] | 7[0-9a]) printf "\\$(printf '%03o' "0x$hex")" ;;
			*) printf '%%%s' "$hex" ;;
		esac
	done
}

# A browser installed as a snap or flatpak cannot read hidden folders, where Petal lives.
is_confined() {
	case "$1" in /snap/* | */snap/* | /var/lib/flatpak/* | */flatpak/*) return 0 ;; esac
	ic_real=$(readlink -f "$1" 2>/dev/null || printf '%s' "$1")
	case "$ic_real" in /snap/* | */snap/* | /var/lib/flatpak/* | */flatpak/*) return 0 ;; esac
	# Ubuntu's /usr/bin/chromium-browser is a small script that hands over to the snap.
	if [ "$(head -c 2 "$ic_real" 2>/dev/null)" = '#!' ] && grep -q '/snap/' "$ic_real" 2>/dev/null; then return 0; fi
	return 1
}

BROWSER=''
KEY=''
find_browser() {
	if [ -n "${PETAL_BROWSER:-}" ]; then
		[ -x "$PETAL_BROWSER" ] || fail "PETAL_BROWSER is set to \"$PETAL_BROWSER\", which is not a program."
		BROWSER=$PETAL_BROWSER
		KEY=custom
		return 0
	fi
	# Keep using the browser Petal used last time, so your rounds stay where they are.
	if [ -r "$DATA/browser" ]; then
		IFS='|' read -r fb_key fb_path <"$DATA/browser" || true
		if [ -n "${fb_path:-}" ] && [ -x "$fb_path" ]; then
			BROWSER=$fb_path
			KEY=$fb_key
			return 0
		fi
	fi
	if [ "$OS" = mac ]; then
		for fb_item in \
			'chrome|Google Chrome.app/Contents/MacOS/Google Chrome' \
			'edge|Microsoft Edge.app/Contents/MacOS/Microsoft Edge' \
			'brave|Brave Browser.app/Contents/MacOS/Brave Browser' \
			'chromium|Chromium.app/Contents/MacOS/Chromium' \
			'vivaldi|Vivaldi.app/Contents/MacOS/Vivaldi'; do
			for fb_base in /Applications "$HOME/Applications"; do
				if [ -x "$fb_base/${fb_item#*|}" ]; then
					BROWSER="$fb_base/${fb_item#*|}"
					KEY=${fb_item%%|*}
					return 0
				fi
			done
		done
	else
		for fb_item in 'chrome|google-chrome-stable' 'chrome|google-chrome' 'edge|microsoft-edge-stable' 'edge|microsoft-edge' \
			'brave|brave-browser' 'chromium|chromium' 'chromium|chromium-browser' 'vivaldi|vivaldi-stable' 'vivaldi|vivaldi'; do
			fb_path=$(command -v "${fb_item#*|}" 2>/dev/null) || continue
			[ -n "$fb_path" ] || continue
			is_confined "$fb_path" && continue
			BROWSER=$fb_path
			KEY=${fb_item%%|*}
			return 0
		done
	fi
	return 1
}

selftest() {
	[ -n "$BROWSER" ] || { echo "skipped (no Chrome, Edge, Brave or Chromium to run it in)"; return 2; }
	st_tmp=$(mktemp -d "${TMPDIR:-/tmp}/petal-selftest.XXXXXXXX") || return 2
	# A throwaway profile, so the check leaves nothing behind. On Linux a browser also keeps a few
	# files in the home folder itself (certificate and file-type databases), so for this one run
	# it is given a throwaway home as well.
	(
		if [ "$OS" = linux ]; then
			mkdir -p "$st_tmp/home"
			HOME="$st_tmp/home" XDG_CONFIG_HOME="$st_tmp/config" XDG_CACHE_HOME="$st_tmp/cache" XDG_DATA_HOME="$st_tmp/data"
			export HOME XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME
		fi
		exec "$BROWSER" --headless=new --disable-gpu --disable-breakpad --no-first-run --no-default-browser-check \
			--user-data-dir="$st_tmp/profile" --dump-dom "$URL#selftest" >"$st_tmp/dom" 2>/dev/null
	) &
	st_pid=$!
	# Wait for the result (the page writes it into what the browser prints), for the browser to
	# end, or for 45 seconds, whichever comes first.
	st_n=0
	while kill -0 "$st_pid" 2>/dev/null && [ "$st_n" -lt 45 ] && ! grep -q 'data-selftest="' "$st_tmp/dom" 2>/dev/null; do
		sleep 1
		st_n=$((st_n + 1))
	done
	st_late=''
	grep -q 'data-selftest="' "$st_tmp/dom" 2>/dev/null || st_late=1
	# With the result in hand the browser has done its job. It normally ends by itself; one that
	# is still open three seconds later (on some computers it stays open, for ever), or that
	# printed nothing in 45, is asked to stop and, if it does not act on that either, stopped
	# outright. Its profile is a throwaway, so nothing is lost. This check must never be what keeps
	# an install from finishing. (All of this runs with the shell's own remarks about stopped
	# programs switched off.)
	{
		st_n=0
		while kill -0 "$st_pid" && [ -z "$st_late" ] && [ "$st_n" -lt 3 ]; do
			sleep 1
			st_n=$((st_n + 1))
		done
		if kill -0 "$st_pid"; then
			kill "$st_pid"
			st_n=0
			while kill -0 "$st_pid" && [ "$st_n" -lt 3 ]; do
				sleep 1
				st_n=$((st_n + 1))
			done
			kill -9 "$st_pid"
			st_n=0
			while kill -0 "$st_pid" && [ "$st_n" -lt 3 ]; do
				sleep 1
				st_n=$((st_n + 1))
			done
		else
			st_late=''
		fi
		kill -0 "$st_pid" || wait "$st_pid"
	} 2>/dev/null
	if grep -q 'data-selftest="pass"' "$st_tmp/dom" 2>/dev/null; then
		st_rc=0
		echo "passed"
	elif grep -q 'data-selftest="fail"' "$st_tmp/dom" 2>/dev/null; then
		st_rc=1
		echo "FAILED"
	elif [ -n "$st_late" ]; then
		st_rc=2
		echo "skipped (the browser did not finish within 45 seconds)"
	else
		st_rc=2
		echo "skipped (the browser would not run without a window here)"
	fi
	rm -rf "$st_tmp"
	return "$st_rc"
}

case "${1:-}" in
	--version)
		cat "$DATA/app/VERSION" 2>/dev/null || echo unknown
		exit 0
		;;
esac

[ -f "$FILE" ] || fail "Petal's file is missing ($FILE). Run the install command again to put it back; your rounds are not affected."
URL=$(file_url "$FILE")
find_browser || true

case "${1:-}" in
	--which)
		if [ -n "$BROWSER" ]; then printf '%s\n' "$BROWSER"; else echo "the default browser"; fi
		exit 0
		;;
	--selftest)
		selftest
		exit $?
		;;
esac

if [ -n "$BROWSER" ]; then
	PROFILE="$DATA/profiles/$KEY"
	mkdir -p "$PROFILE" 2>/dev/null || fail "Petal's folder cannot be written to ($DATA)."
	[ "$KEY" = custom ] || printf '%s|%s\n' "$KEY" "$BROWSER" >"$DATA/browser" 2>/dev/null || true
	if [ -n "${PETAL_DRY_RUN:-}" ]; then
		printf '%s\n' "$BROWSER" "--app=$URL" "--user-data-dir=$PROFILE"
		exit 0
	fi
	# One line about the latest start, kept on this computer in case something needs looking into.
	printf '%s|%s|%s|%s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null)" "$RUNS" "$(uname -m 2>/dev/null)" "$BROWSER" >"$DATA/last-start" 2>/dev/null || true
	case "$OS:$BROWSER" in
		mac:*/Contents/MacOS/*)
			exec open -na "${BROWSER%/Contents/MacOS/*}" --args "--app=$URL" "--user-data-dir=$PROFILE" --no-first-run --no-default-browser-check
			;;
		*)
			exec "$BROWSER" "--app=$URL" "--user-data-dir=$PROFILE" --no-first-run --no-default-browser-check --class=Petal
			;;
	esac
fi

# No Chromium-family browser: open the file in whatever the default browser is.
if [ "$OS" = mac ]; then
	[ -n "${PETAL_DRY_RUN:-}" ] && { printf '%s\n' open "$FILE"; exit 0; }
	exec open "$FILE"
fi
# On Linux the default browser may be a snap or flatpak, which cannot read hidden folders, so it
# is given a copy in a plain folder.
mkdir -p "$HOME/Petal" || fail "could not create $HOME/Petal"
cp -f "$FILE" "$HOME/Petal/petal.html" || fail "could not write $HOME/Petal/petal.html"
[ -n "${PETAL_DRY_RUN:-}" ] && { printf '%s\n' xdg-open "$HOME/Petal/petal.html"; exit 0; }
command -v xdg-open >/dev/null 2>&1 || fail "no browser was found. Open $HOME/Petal/petal.html in any browser."
exec xdg-open "$HOME/Petal/petal.html"
LAUNCHER
	chmod 755 "$1"
}

# ---- install ---------------------------------------------------------------------------------------

# Belt and braces: Petal's names are fixed and different from Flower's, but refuse outright to
# write anywhere that belongs to Flower. (Checked on the part after your home folder, so a
# username that happens to contain "flower" is not a problem.)
guard_not_flower() {
	gf_rel=${1#"$HOME"/}
	case "$gf_rel" in
		Applications/Flower.app | Applications/Flower.app/* | .flower-desktop | .flower-desktop/* | \
			"Library/Application Support/Flower" | "Library/Application Support/Flower"/* | \
			.local/share/flower-desktop | .local/share/flower-desktop/* | .local/bin/flower | \
			.local/share/applications/flower-desktop.desktop | .config/Flower | .config/Flower/*)
			die "internal error: refusing to write to Flower's files ($1)."
			;;
	esac
}

# The nearest folder at or above a path that already exists.
existing_above() { # existing_above <path>
	ea=$1
	while [ -n "$ea" ] && [ "$ea" != / ] && [ ! -d "$ea" ]; do ea=$(dirname "$ea"); done
	printf '%s' "$ea"
}
# Take away a folder this run made, and the folders above it up to (not including) the one that
# was already there. Each goes only if it is empty; the first that is not ends it.
unmake_dirs() { # unmake_dirs <path> <the folder that was already there>
	ud=$1
	while [ -n "$ud" ] && [ "$ud" != / ] && [ "$ud" != "$2" ]; do
		rmdir "$ud" 2>/dev/null || return 0
		ud=$(dirname "$ud")
	done
	return 0
}

do_install() {
	say "${BOLD}Installing Petal $PETAL_VERSION${RESET} (for this user only; no administrator rights needed)"

	# Fail early, before anything is created, if the tools to download and verify are missing.
	command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || [ -n "${PETAL_BASE_URL:-}" ] ||
		die "neither curl nor wget is available, so Petal cannot be downloaded."
	command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || command -v openssl >/dev/null 2>&1 ||
		die "no SHA-256 tool (sha256sum, shasum or openssl) was found, so the download could not be checked."

	guard_not_flower "$DATA"
	WAS_THERE=$(existing_above "$DATA")
	mkdir -p "$DATA" || die "could not create $DATA"
	STAGE=$(mktemp -d "$DATA/.incoming.XXXXXXXX") || die "could not create a temporary folder in $DATA"
	# If anything below fails, leave no trace: the temporary folder goes, and so do Petal's folder
	# and any folders above it that this run had to create (each only if it is still empty).
	trap 'rm -rf "$STAGE"; rmdir "$DATA/profiles" 2>/dev/null || true; unmake_dirs "$DATA" "$WAS_THERE"' EXIT
	trap 'rm -rf "$STAGE"; rmdir "$DATA/profiles" 2>/dev/null || true; unmake_dirs "$DATA" "$WAS_THERE"; exit 130' INT TERM HUP

	note "  downloading and checking (SHA-256)..."
	get_verified petal.html "$SHA_HTML" "$STAGE/petal.html"
	if [ "$OS" = mac ]; then
		get_verified petal.icns "$SHA_ICNS" "$STAGE/petal.icns"
	else
		get_verified petal.png "$SHA_PNG" "$STAGE/petal.png"
	fi
	printf '%s\n' "$PETAL_VERSION" >"$STAGE/VERSION"
	write_launcher "$STAGE/launcher"

	# Everything is downloaded and verified; only now is anything put in place.
	mkdir -p "$APP_DIR" "$DATA/profiles"
	mv -f "$STAGE/petal.html" "$APP_DIR/petal.html"
	mv -f "$STAGE/VERSION" "$APP_DIR/VERSION"
	chmod 644 "$APP_DIR/petal.html" "$APP_DIR/VERSION"

	if [ "$OS" = mac ]; then install_mac; else install_linux; fi
	rm -rf "$STAGE"
	trap - EXIT INT TERM HUP

	note "  running Petal's built-in checks..."
	st_out=$("$LAUNCHER" --selftest 2>/dev/null) && st_rc=0 || st_rc=$?
	if [ "$st_rc" -eq 1 ]; then
		warn "Petal's built-in checks FAILED in this browser. Petal is installed, but please report this:"
		warn "  https://github.com/$REPO/issues"
	else
		note "  built-in checks: ${st_out:-skipped}"
	fi

	say ""
	say "${BOLD}Petal is installed.${RESET}"
	say "  Open it:    $OPEN_HINT"
	fi_browser=$("$LAUNCHER" --which 2>/dev/null || echo 'the default browser')
	say "  Browser:    $fi_browser"
	say "  Your rounds stay on this computer, in:  $DATA"
	say "  Update:     run the same install command again"
	say "  Uninstall:  curl -fsSL https://raw.githubusercontent.com/$REPO/HEAD/install.sh | sh -s -- --uninstall"
	if [ "$OS" = mac ]; then mac_first_open_hint "$fi_browser"; fi
	if [ -n "${PETAL_OPEN:-}" ]; then "$LAUNCHER" >/dev/null 2>&1 || true; fi
}

# The app in ~/Applications is a tiny AppleScript applet. macOS builds it, right here, around
# Apple's own app program, which runs natively on Apple Silicon and on Intel. All it does is
# start the launcher script kept inside it (Contents/Resources/petal).
#
# Why not simply make that script the app's program? On Apple Silicon, macOS cannot tell what
# kind of Mac a script was made for, takes it for an Intel program and starts it under Rosetta:
# the browser it opens is then translated too and can take minutes to appear, and on a Mac
# without Rosetta the app would not open at all.
MAC_APP_KIND=''
mac_plist() { # mac_plist <Info.plist> <key> <-string|-bool> <value>
	plutil -replace "$2" "$3" "$4" "$1" >/dev/null 2>&1
}
build_mac_applet() { # build_mac_applet <new bundle>; false if this Mac cannot make one
	[ -z "${PETAL_NO_APPLET:-}" ] || return 1
	command -v osacompile >/dev/null 2>&1 && command -v plutil >/dev/null 2>&1 || return 1
	rm -rf "$1"
	osacompile -o "$1" \
		-e 'on run' \
		-e 'do shell script quoted form of (POSIX path of (path to me) & "Contents/Resources/petal") & " >/dev/null 2>&1 &"' \
		-e 'end run' >/dev/null 2>&1 || return 1
	bma_plist="$1/Contents/Info.plist"
	[ -x "$1/Contents/MacOS/applet" ] && [ -f "$bma_plist" ] && [ -d "$1/Contents/Resources" ] || return 1
	# The applet comes with AppleScript's scroll icon; Petal's own is put in its place.
	rm -f "$1/Contents/Resources/applet.icns" "$1/Contents/Resources/Assets.car"
	plutil -remove CFBundleIconName "$bma_plist" >/dev/null 2>&1 || true
	mac_plist "$bma_plist" CFBundleName -string Petal &&
		mac_plist "$bma_plist" CFBundleDisplayName -string Petal &&
		mac_plist "$bma_plist" CFBundleIdentifier -string io.github.adhabnr-ux.petal &&
		mac_plist "$bma_plist" CFBundleIconFile -string petal.icns &&
		mac_plist "$bma_plist" CFBundleShortVersionString -string "$PETAL_VERSION" &&
		mac_plist "$bma_plist" CFBundleVersion -string "$PETAL_VERSION" &&
		mac_plist "$bma_plist" LSUIElement -bool true &&
		mac_plist "$bma_plist" NSHighResolutionCapable -bool true &&
		mac_plist "$bma_plist" NSHumanReadableCopyright -string 'GPL-3.0. Petal is free software.' || return 1
	MAC_APP_KIND=applet
}
# Only for a Mac that will not build an applet: the app's program is a two-line script. The
# launcher it starts moves itself out of Rosetta where it can (see the launcher).
build_mac_script_app() { # build_mac_script_app <new bundle>
	rm -rf "$1"
	mkdir -p "$1/Contents/MacOS" "$1/Contents/Resources"
	cat >"$1/Contents/MacOS/petal" <<'EOF'
#!/bin/sh
exec /bin/sh "${0%/MacOS/*}/Resources/petal" ${1+"$@"}
EOF
	chmod 755 "$1/Contents/MacOS/petal"
	cat >"$1/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleName</key><string>Petal</string>
	<key>CFBundleDisplayName</key><string>Petal</string>
	<key>CFBundleIdentifier</key><string>io.github.adhabnr-ux.petal</string>
	<key>CFBundleExecutable</key><string>petal</string>
	<key>CFBundleIconFile</key><string>petal.icns</string>
	<key>CFBundlePackageType</key><string>APPL</string>
	<key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
	<key>CFBundleShortVersionString</key><string>$PETAL_VERSION</string>
	<key>CFBundleVersion</key><string>$PETAL_VERSION</string>
	<key>LSMinimumSystemVersion</key><string>10.13</string>
	<key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
	<key>LSUIElement</key><true/>
	<key>NSHighResolutionCapable</key><true/>
	<key>NSHumanReadableCopyright</key><string>GPL-3.0. Petal is free software.</string>
</dict>
</plist>
EOF
	MAC_APP_KIND=script
}

# The first time an app that was downloaded is opened, macOS asks its owner to confirm ("... is
# an app downloaded from the Internet. Are you sure you want to open it?"). If the browser that
# Petal will use has never been opened on this Mac, say so now, so that the question is no
# surprise when it comes up under Petal's name. (Petal never answers it for you.)
mac_first_open_hint() { # mac_first_open_hint <browser program>
	case "$1" in */Contents/MacOS/*) ;; *) return 0 ;; esac
	mh_app=${1%/Contents/MacOS/*}
	mh_flags=$(xattr -p com.apple.quarantine "$mh_app" 2>/dev/null | cut -d';' -f1) || return 0
	case "$mh_flags" in '' | *[!0-9a-fA-F]*) return 0 ;; esac
	# 0x40 in that mark means "the owner has said yes".
	if [ $((0x$mh_flags & 0x40)) -eq 0 ]; then
		mh_name=${mh_app##*/}
		say ""
		say "  Note: ${mh_name%.app} has not been opened on this Mac yet. The first time, macOS may"
		say "  ask whether you are sure you want to open it. Choose Open and Petal's window appears."
	fi
}

install_mac() {
	BUNDLE="$APPS/Petal.app"
	# Never replace an app called Petal that this installer did not make.
	if [ -e "$BUNDLE" ] && [ ! -f "$BUNDLE/Contents/Resources/petal-installer.txt" ]; then
		BUNDLE="$APPS/Petal Flow.app"
		if [ -e "$BUNDLE" ] && [ ! -f "$BUNDLE/Contents/Resources/petal-installer.txt" ]; then
			die "there are already apps named Petal and Petal Flow in $APPS that this installer did not create. Rename one of them and run this again."
		fi
		warn "an app named Petal already exists in $APPS, so this one is installed as \"Petal Flow\"."
	fi
	guard_not_flower "$BUNDLE"
	NEW="$STAGE/Petal.app"
	build_mac_applet "$NEW" || build_mac_script_app "$NEW"
	im_res="$NEW/Contents/Resources"
	mv -f "$STAGE/launcher" "$im_res/petal"
	mv -f "$STAGE/petal.icns" "$im_res/petal.icns"
	printf '%s\n' "$MARKER_TEXT" >"$im_res/petal-installer.txt"
	# Sign it for this computer only ("ad hoc"), so that macOS sees one consistent app.
	if [ "$MAC_APP_KIND" = applet ] && command -v codesign >/dev/null 2>&1; then
		codesign --force --sign - "$NEW" >/dev/null 2>&1 || codesign --force --deep --sign - "$NEW" >/dev/null 2>&1 || true
	fi
	mkdir -p "$APPS"
	# Swap the finished app in. The old one (if any) is only removed once the new one is complete.
	if [ -e "$BUNDLE" ]; then
		rm -rf "$STAGE/old.app"
		mv "$BUNDLE" "$STAGE/old.app"
	fi
	if ! mv "$NEW" "$BUNDLE"; then
		if [ -e "$STAGE/old.app" ]; then mv "$STAGE/old.app" "$BUNDLE" || true; fi
		die "could not put the app in $APPS."
	fi
	touch "$BUNDLE" 2>/dev/null || true
	# Tell macOS about the app now, so Spotlight and Launchpad show it without waiting.
	im_lsr=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
	if [ -x "$im_lsr" ]; then "$im_lsr" -f "$BUNDLE" >/dev/null 2>&1 || true; fi
	LAUNCHER="$BUNDLE/Contents/Resources/petal"
	OPEN_HINT="Launchpad or Spotlight, \"Petal\"  (or run: open \"$BUNDLE\")"
}

install_linux() {
	guard_not_flower "$BIN_DIR/petal"
	guard_not_flower "$DESKTOP_DIR/petalflow.desktop"
	mv -f "$STAGE/petal.png" "$APP_DIR/petal.png"
	chmod 644 "$APP_DIR/petal.png"
	mkdir -p "$BIN_DIR" "$DESKTOP_DIR"
	LAUNCHER="$BIN_DIR/petal"
	if [ -e "$LAUNCHER" ] && ! grep -q 'Petal launcher, written by Petal' "$LAUNCHER" 2>/dev/null; then
		# Something else is already called "petal": leave it alone and keep ours beside the app.
		LAUNCHER="$APP_DIR/petal"
		warn "$BIN_DIR/petal already exists and is not Petal's, so it was left alone. Start Petal from the applications menu, or run $LAUNCHER"
	fi
	mv -f "$STAGE/launcher" "$LAUNCHER"
	# In a .desktop file, Exec is double-quoted and these four characters need a backslash.
	il_exec=$(printf '%s' "$LAUNCHER" | sed 's/[\\"`$]/\\&/g')
	cat >"$STAGE/petalflow.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Petal
GenericName=Debate flowing
Comment=Flow debate rounds. Offline and private.
Exec="$il_exec"
Icon=$APP_DIR/petal.png
Terminal=false
Categories=Education;Office;
Keywords=debate;flow;flowing;
StartupWMClass=Petal
X-Petal-Installer=$REPO
EOF
	mv -f "$STAGE/petalflow.desktop" "$DESKTOP_DIR/petalflow.desktop"
	chmod 644 "$DESKTOP_DIR/petalflow.desktop"
	# (No update-desktop-database: menus notice a new entry by themselves, and that tool is only
	# for file-type associations, which Petal does not make. It would leave a cache file behind.)
	OPEN_HINT="your applications menu, \"Petal\"  (or run: $LAUNCHER)"
	case ":${PATH:-}:" in
		*":$BIN_DIR:"*) ;;
		*)
			if [ "$LAUNCHER" = "$BIN_DIR/petal" ]; then
				note "  ($BIN_DIR is not on your PATH, so typing \"petal\" alone will not find it; the menu entry works.)"
			fi
			;;
	esac
}

# ---- uninstall / check -------------------------------------------------------------------------

do_uninstall() { # do_uninstall keep|purge
	removed=0
	if [ "$OS" = mac ]; then
		for du_bundle in "$APPS/Petal.app" "$APPS/Petal Flow.app"; do
			if [ -f "$du_bundle/Contents/Resources/petal-installer.txt" ]; then
				guard_not_flower "$du_bundle"
				rm -rf "$du_bundle"
				say "removed $du_bundle"
				removed=1
			fi
		done
	else
		if [ -f "$BIN_DIR/petal" ] && grep -q 'Petal launcher, written by Petal' "$BIN_DIR/petal" 2>/dev/null; then
			rm -f "$BIN_DIR/petal"
			say "removed $BIN_DIR/petal"
			removed=1
		fi
		if [ -f "$DESKTOP_DIR/petalflow.desktop" ] && grep -q '^X-Petal-Installer=' "$DESKTOP_DIR/petalflow.desktop" 2>/dev/null; then
			rm -f "$DESKTOP_DIR/petalflow.desktop"
			say "removed $DESKTOP_DIR/petalflow.desktop"
			removed=1
		fi
	fi
	guard_not_flower "$DATA"
	if [ -d "$APP_DIR" ]; then
		rm -rf "$APP_DIR"
		say "removed $APP_DIR"
		removed=1
	fi
	rm -f "$DATA/browser" "$DATA/last-start"
	if [ "$1" = purge ]; then
		if [ -d "$DATA" ]; then
			rm -rf "$DATA"
			say "removed $DATA (including your rounds)"
			removed=1
		fi
		if [ "$OS" = linux ] && [ -f "$HOME/Petal/petal.html" ]; then
			rm -f "$HOME/Petal/petal.html"
			rmdir "$HOME/Petal" 2>/dev/null || true
		fi
	else
		rmdir "$DATA/profiles" 2>/dev/null || true
		rmdir "$DATA" 2>/dev/null || true
		if [ -d "$DATA" ]; then
			say ""
			say "Your rounds were kept in: $DATA"
			say "Installing Petal again brings them back. To delete them too, run the uninstall with --purge."
		fi
	fi
	[ "$removed" -eq 1 ] || say "Petal is not installed for this user; nothing to remove."
	say "Done. Nothing outside Petal's own folders was touched."
}

do_check() {
	[ -f "$APP_DIR/petal.html" ] || die "Petal is not installed for this user."
	[ -n "$SHA_HTML" ] || die "this copy of the installer carries no checksums."
	dc_got=$(sha256_of "$APP_DIR/petal.html")
	dc_ver=$(cat "$APP_DIR/VERSION" 2>/dev/null || echo unknown)
	if [ "$dc_got" = "$SHA_HTML" ]; then
		say "OK: the installed Petal ($dc_ver) is exactly release $PETAL_VERSION."
		say "    sha256 $dc_got"
	else
		say "The installed Petal ($dc_ver) is not release $PETAL_VERSION."
		say "    installed  sha256 $dc_got"
		say "    release    sha256 $SHA_HTML"
		say "If you did not expect that, run the install command again."
		exit 1
	fi
}

main "$@"
