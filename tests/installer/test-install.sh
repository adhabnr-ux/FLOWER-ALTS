#!/usr/bin/env bash
# Tests for install.sh (macOS and Linux). Everything happens in throwaway HOME folders; the real
# home folder is never touched. A pretend Flower install is planted in each one and must be
# byte-for-byte identical after every install, update, check, failure and uninstall.
#
#   bash tests/installer/test-install.sh
#
# Uses the real browser for the launcher's self-test when one is installed (as on CI machines).

set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
INSTALLER="$ROOT/install.sh"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/petal-installer-test.XXXXXXXX")
trap 'rm -rf "$WORK"' EXIT
PASS=0
FAIL=0
case "$(uname -s)" in Darwin) OS=mac ;; *) OS=linux ;; esac

# On a Mac the launcher reports a problem in a window as well as on the terminal. A stand-in for
# osascript records what would be shown, so no test ever waits for someone to click a real one.
FAKEBIN="$WORK/fakebin"
mkdir -p "$FAKEBIN"
printf '#!/bin/sh\nprintf "%%s\\n" "$@" >"%s"\n' "$WORK/dialog.txt" >"$FAKEBIN/osascript"
chmod +x "$FAKEBIN/osascript"
PATH="$FAKEBIN:$PATH"
export PATH

ok() { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ $# -gt 1 ] && printf '        %s\n' "$2"; }
check() { if "${@:2}" >/dev/null 2>&1; then ok "$1"; else bad "$1" "command failed: ${*:2}"; fi; }
check_not() { if "${@:2}" >/dev/null 2>&1; then bad "$1" "command unexpectedly succeeded: ${*:2}"; else ok "$1"; fi; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected: $3 | got: $2"; fi; }
contains() { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1" "\"$3\" not found in: $2" ;; esac; }
# An install takes seconds. If one is still going after a few minutes, something in it is stuck.
# A watchdog (see run_installer) then notes what was running and stops it, no further installs
# are started, and the run ends at the next heading with that note, rather than sitting there
# until the machine's time is up.
STUCK="$WORK/stuck.txt"
STUCK_AFTER=${STUCK_AFTER:-150}
give_up_if_stuck() {
	[ -f "$STUCK" ] || return 0
	printf '\n'
	sed 's/^/        /' "$STUCK"
	bad "every install finishes in good time" "one was still going after $STUCK_AFTER seconds; what it was doing is above"
	printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
	exit 1
}
section() {
	give_up_if_stuck
	printf '\n%s\n' "$1"
}

sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }

# A fingerprint of a folder: every path, type, and file content.
fingerprint() {
	(cd "$1" && find . -print | LC_ALL=C sort | while IFS= read -r p; do
		if [ -L "$p" ]; then printf 'L %s -> %s\n' "$p" "$(readlink "$p")"
		elif [ -d "$p" ]; then printf 'D %s\n' "$p"
		else printf 'F %s %s\n' "$p" "$(sha "$p")"; fi
	done)
}

# Everything Flower Desktop is known to create, on every platform (the extra ones cost nothing).
plant_flower() {
	local h=$1
	mkdir -p "$h/Applications/Flower.app/Contents/MacOS" "$h/Applications/Flower.app/Contents/Resources" \
		"$h/.flower-desktop/app" "$h/Library/Application Support/Flower/IndexedDB" \
		"$h/.local/share/flower-desktop" "$h/.local/bin" "$h/.local/share/applications" "$h/.config/Flower/Local Storage"
	echo 'flower binary' >"$h/Applications/Flower.app/Contents/MacOS/Flower"
	echo '<plist/>' >"$h/Applications/Flower.app/Contents/Info.plist"
	echo 'flower build' >"$h/.flower-desktop/app/main.js"
	echo 'precious flows: mac' >"$h/Library/Application Support/Flower/IndexedDB/flows.ldb"
	echo 'flower linux' >"$h/.local/share/flower-desktop/flower.AppImage"
	printf '#!/bin/sh\necho flower\n' >"$h/.local/bin/flower"
	chmod +x "$h/.local/bin/flower" "$h/Applications/Flower.app/Contents/MacOS/Flower"
	printf '[Desktop Entry]\nName=Flower\n' >"$h/.local/share/applications/flower-desktop.desktop"
	echo 'precious flows: linux' >"$h/.config/Flower/Local Storage/flows.ldb"
}

# The parts of a home folder that belong to Flower (and must never change).
flower_print() {
	local h=$1
	for p in Applications/Flower.app .flower-desktop "Library/Application Support/Flower" .local/share/flower-desktop .config/Flower; do
		printf '== %s\n' "$p"
		fingerprint "$h/$p"
	done
	printf '== files\n%s %s\n' "$(sha "$h/.local/bin/flower")" "$(sha "$h/.local/share/applications/flower-desktop.desktop")"
}

new_home() { # new_home <name>  -> prints the path
	local h="$WORK/$1"
	mkdir -p "$h"
	plant_flower "$h"
	printf '%s' "$h"
}

descendants() { # descendants <pid>: every process below it, a parent before its children
	local kid
	for kid in $(pgrep -P "$1" 2>/dev/null); do
		printf '%s\n' "$kid"
		descendants "$kid"
	done
}
stuck_report() { # stuck_report <the installer's pid> <what it was asked>
	local all p look=''
	all=$(descendants "$1")
	{
		printf 'An install was still running after %s seconds and was stopped.\n' "$STUCK_AFTER"
		printf 'It was asked: %s\n' "$2"
		printf 'Running under it at that moment (pid, parent, state, running for, command):\n'
		for p in "$1" $all; do
			ps -o pid=,ppid=,stat=,etime=,command= -p "$p" 2>/dev/null | cut -c 1-300
			# a browser's own process (not one of its helpers) is the one worth a closer look
			case "$(ps -o command= -p "$p" 2>/dev/null)" in
				*--type=*) ;;
				*--headless*) [ -n "$look" ] || look=$p ;;
			esac
		done
		[ -n "$look" ] || look=$(printf '%s\n' $all | tail -n 1)
		if [ "$OS" = mac ] && [ -n "$look" ] && command -v sample >/dev/null 2>&1; then
			printf 'What process %s was doing:\n' "$look"
			sample "$look" 1 2>&1 | sed -n '1,70p' | cut -c 1-200
		fi
	} >"$STUCK" 2>&1
	# shellcheck disable=SC2086
	kill -9 $all "$1" 2>/dev/null
}

# run_installer <home> <shell> [args...]
run_installer() {
	local h=$1 shell=$2 pid dog rc
	shift 2
	[ ! -f "$STUCK" ] || return 97
	env -i PATH="$PATH" HOME="$h" TMPDIR="${TMPDIR:-/tmp}" PETAL_ALLOW_ROOT=1 PETAL_BASE_URL="${SOURCE:-$ROOT/dist}" \
		${EXTRA_ENV:-} "$shell" "$INSTALLER" "$@" &
	pid=$!
	(
		n=0
		while kill -0 "$pid" 2>/dev/null; do
			sleep 1
			n=$((n + 1))
			if [ "$n" -ge "$STUCK_AFTER" ]; then
				stuck_report "$pid" "$shell install.sh $*"
				break
			fi
		done
	) >/dev/null 2>&1 &
	dog=$!
	wait "$pid"
	rc=$?
	kill "$dog" 2>/dev/null
	wait "$dog" 2>/dev/null
	return "$rc"
}

if [ "$OS" = mac ]; then
	data_of() { printf '%s' "$1/Library/Application Support/PetalFlow"; }
	launcher_of() { printf '%s' "$1/Applications/Petal.app/Contents/Resources/petal"; }
	plist_of() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Contents/Info.plist" 2>/dev/null; }
else
	data_of() { printf '%s' "$1/.local/share/petalflow"; }
	launcher_of() { printf '%s' "$1/.local/bin/petal"; }
fi

WANT_HTML=$(sha "$ROOT/dist/petal.html")

# ---------------------------------------------------------------------------------------------
section "The script itself"
check "is plain ASCII" bash -c "! LC_ALL=C grep -q '[^[:print:][:space:]]' '$INSTALLER'"
for shell in sh bash dash zsh; do
	command -v "$shell" >/dev/null 2>&1 || continue
	check "parses under $shell" "$shell" -n "$INSTALLER"
done
check_not "never asks for administrator rights" grep -nE '(^|[^-[:alnum:]"])(sudo|doas|pkexec) ' <(grep -v '^[[:space:]]*#' "$INSTALLER" | grep -v 'do not run this with sudo')
check_not "passes no security-weakening browser options" grep -nE -- '--(no-sandbox|disable-web-security|allow-file-access-from-files|ignore-certificate-errors|disable-features|remote-debugging)' "$INSTALLER"
check_not "downloads over https only" grep -nE "http://[^1l]" <(grep -v 'www.apple.com/DTDs' "$INSTALLER")
check "pins its downloads to checksums" grep -qE '^SHA_HTML="[0-9a-f]{64}"$' "$INSTALLER"
same "the pinned checksum is the built file's" "$(sed -n 's/^SHA_HTML="\(.*\)"$/\1/p' "$INSTALLER")" "$WANT_HTML"

# ---------------------------------------------------------------------------------------------
if [ "$OS" = mac ]; then
	section "This Mac's browser, run without a window the way Petal's built-in checks run it"
	# Every install below ends with that run, from a home folder that holds nothing but a pretend
	# Flower. This shows first, on its own, whether this machine's browser manages that, and how long
	# it takes; if it does not finish, what it was doing is printed.
	PROBE_B=''
	for b in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
		"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
		if [ -x "$b" ]; then
			PROBE_B=$b
			break
		fi
	done
	probe_browser() { # probe_browser <name> <home folder, or '' for the real surroundings>
		local dir="$WORK/probe-$1" pid n=0 took
		mkdir -p "$dir/home"
		if [ -n "$2" ]; then
			env -i PATH="$PATH" HOME="$2" TMPDIR="${TMPDIR:-/tmp}" "$PROBE_B" --headless=new --disable-gpu --disable-breakpad --no-first-run \
				--no-default-browser-check --user-data-dir="$dir/profile" --dump-dom "file://$ROOT/dist/petal.html#selftest" >"$dir/dom" 2>"$dir/err" &
		else
			"$PROBE_B" --headless=new --disable-gpu --disable-breakpad --no-first-run \
				--no-default-browser-check --user-data-dir="$dir/profile" --dump-dom "file://$ROOT/dist/petal.html#selftest" >"$dir/dom" 2>"$dir/err" &
		fi
		pid=$!
		while kill -0 "$pid" 2>/dev/null && [ "$n" -lt 60 ]; do
			sleep 1
			n=$((n + 1))
		done
		took=$n
		if kill -0 "$pid" 2>/dev/null; then
			printf '        still running after %s seconds; what it is doing:\n' "$n"
			sample "$pid" 1 2>&1 | sed -n '1,70p' | cut -c 1-200 | sed 's/^/        | /'
			printf '        what it wrote before that:\n'
			tail -n 15 "$dir/err" 2>/dev/null | cut -c 1-300 | sed 's/^/        | /'
			# shellcheck disable=SC2046
			kill -9 $(descendants "$pid") "$pid" 2>/dev/null
			took=never
		fi
		wait "$pid" 2>/dev/null
		if grep -q 'data-selftest="pass"' "$dir/dom" 2>/dev/null; then
			printf '        %s: the checks passed (it took about %s seconds)\n' "$1" "$took"
			return 0
		fi
		printf '        %s: no result (finished: %s)\n' "$1" "$took"
		return 1
	}
	if [ -n "$PROBE_B" ]; then
		printf '        %s\n' "$PROBE_B"
		probe_browser "as-usual" '' && PROBE_USUAL=yes || PROBE_USUAL=no
		probe_browser "from-an-empty-home-folder" "$WORK/probe-from-an-empty-home-folder/home" && PROBE_EMPTY=yes || PROBE_EMPTY=no
		same "the browser runs Petal's checks without a window" "$PROBE_USUAL" yes
		same "and from a home folder with nothing in it" "$PROBE_EMPTY" yes
	else
		printf '  skip  no Chrome, Edge, Brave or Chromium in /Applications\n'
	fi
fi

# ---------------------------------------------------------------------------------------------
for shell in sh bash dash zsh; do
	command -v "$shell" >/dev/null 2>&1 || continue
	section "Install, update and uninstall under $shell"
	H=$(new_home "home-$shell")
	BEFORE=$(flower_print "$H")
	OUT=$(run_installer "$H" "$shell" 2>&1)
	RC=$?
	same "install succeeds" "$RC" 0
	contains "says it is installed" "$OUT" "Petal is installed."
	D=$(data_of "$H")
	L=$(launcher_of "$H")
	same "the app file is the verified release" "$(sha "$D/app/petal.html" 2>/dev/null)" "$WANT_HTML"
	check "the launcher is executable" test -x "$L"
	same "the launcher reports the version" "$(HOME="$H" "$L" --version 2>&1)" "$(sed -n 's/^PETAL_VERSION="\(.*\)"$/\1/p' "$INSTALLER")"
	if [ "$OS" = mac ]; then
		check "the app bundle has a valid Info.plist" plutil -lint "$H/Applications/Petal.app/Contents/Info.plist"
		check "the app bundle has its icon" test -s "$H/Applications/Petal.app/Contents/Resources/petal.icns"
		check "the icon is one macOS can read" sips -g pixelWidth "$H/Applications/Petal.app/Contents/Resources/petal.icns"
		# The app's program is Apple's own (it runs natively on Apple Silicon and on Intel); a
		# script as the program would be started under Rosetta, or not at all without it.
		APP="$H/Applications/Petal.app"
		same "the app is built around Apple's own applet program" "$(plist_of "$APP" CFBundleExecutable)" "applet"
		check "which is a real program for this Mac's processor" bash -c "file '$APP/Contents/MacOS/applet' | grep -q \"\$(uname -m)\""
		same "the app is named Petal" "$(plist_of "$APP" CFBundleName)" "Petal"
		same "it has Petal's own identifier" "$(plist_of "$APP" CFBundleIdentifier)" "io.github.adhabnr-ux.petal"
		same "it shows Petal's icon, not the applet one" "$(plist_of "$APP" CFBundleIconFile)" "petal.icns"
		check_not "no other icon is left to take its place" bash -c "test -e '$APP/Contents/Resources/applet.icns' || test -e '$APP/Contents/Resources/Assets.car' || /usr/libexec/PlistBuddy -c 'Print :CFBundleIconName' '$APP/Contents/Info.plist'"
		same "it stays out of the Dock (the window is the browser's)" "$(plist_of "$APP" LSUIElement)" "true"
		same "its version is the release's" "$(plist_of "$APP" CFBundleShortVersionString)" "$(sed -n 's/^PETAL_VERSION="\(.*\)"$/\1/p' "$INSTALLER")"
		check "macOS accepts the app's signature" codesign --verify --strict "$APP"
		contains "the applet does one thing: start the launcher inside the app" "$(osadecompile "$APP/Contents/Resources/Scripts/main.scpt" 2>&1)" 'Contents/Resources/petal'
	else
		check "the menu entry exists" test -f "$H/.local/share/applications/petalflow.desktop"
		check "the menu entry points at the launcher" grep -q "^Exec=\"$L\"$" "$H/.local/share/applications/petalflow.desktop"
		check "the icon is in place" test -s "$D/app/petal.png"
		if command -v desktop-file-validate >/dev/null 2>&1; then check "the menu entry is valid" desktop-file-validate "$H/.local/share/applications/petalflow.desktop"; fi
	fi
	same "Flower is untouched by the install" "$(flower_print "$H")" "$BEFORE"

	# pretend some rounds exist, then update
	mkdir -p "$D/profiles/chrome/Default/IndexedDB"
	echo 'my rounds' >"$D/profiles/chrome/Default/IndexedDB/rounds.ldb"
	OUT=$(run_installer "$H" "$shell" 2>&1)
	same "running it again (an update) succeeds" "$?" 0
	same "rounds survive an update" "$(cat "$D/profiles/chrome/Default/IndexedDB/rounds.ldb" 2>/dev/null)" "my rounds"
	check_not "no temporary folders are left behind" bash -c "ls -A '$D' | grep -q '^\.incoming'"

	OUT=$(run_installer "$H" "$shell" --check 2>&1)
	same "--check confirms the installed copy" "$?" 0
	contains "--check names the release" "$OUT" "is exactly release"
	echo '<!-- tampered -->' >>"$D/app/petal.html"
	run_installer "$H" "$shell" --check >/dev/null 2>&1
	same "--check notices a modified copy" "$?" 1
	run_installer "$H" "$shell" >/dev/null 2>&1
	same "reinstalling repairs it" "$(sha "$D/app/petal.html")" "$WANT_HTML"

	OUT=$(run_installer "$H" "$shell" --uninstall 2>&1)
	same "uninstall succeeds" "$?" 0
	check_not "uninstall removes the app file" test -e "$D/app/petal.html"
	check_not "uninstall removes the launcher" test -e "$L"
	same "uninstall keeps the rounds" "$(cat "$D/profiles/chrome/Default/IndexedDB/rounds.ldb" 2>/dev/null)" "my rounds"
	contains "uninstall says the rounds were kept" "$OUT" "Your rounds were kept"
	OUT=$(run_installer "$H" "$shell" --uninstall 2>&1)
	same "uninstalling twice is harmless" "$?" 0
	run_installer "$H" "$shell" >/dev/null 2>&1
	same "installing again finds the rounds" "$(cat "$D/profiles/chrome/Default/IndexedDB/rounds.ldb" 2>/dev/null)" "my rounds"
	OUT=$(run_installer "$H" "$shell" --purge 2>&1)
	same "purge succeeds" "$?" 0
	check_not "purge removes everything of Petal's" test -e "$D"
	same "Flower is untouched after update, check, uninstall and purge" "$(flower_print "$H")" "$BEFORE"
	# nothing else appeared in the home folder
	LEFT=$(cd "$H" && find . -newer "$H/.flower-desktop/app/main.js" -type f | grep -v -e 'Flower' -e 'flower' | LC_ALL=C sort | tr '\n' ' ')
	same "nothing is left behind in the home folder" "$LEFT" ""
done

# ---------------------------------------------------------------------------------------------
section "Awkward home folders"
H=$(new_home "Jo O'Brien & co #1 100% [x] \$HOME \`id\` ü")
BEFORE=$(flower_print "$H")
OUT=$(run_installer "$H" sh 2>&1)
same "installs into a home folder with spaces, quotes and symbols" "$?" 0
L=$(launcher_of "$H")
D=$(data_of "$H")
FAKE="$WORK/fake-browser"
printf '#!/bin/sh\nprintf "%%s\\n" "$@" >"%s/fake-args"\n' "$WORK" >"$FAKE"
chmod +x "$FAKE"
DRY=$(HOME="$H" PETAL_BROWSER="$FAKE" PETAL_DRY_RUN=1 "$L" 2>&1)
contains "the launcher builds a file:// address" "$DRY" "--app=file:///"
contains "spaces are percent-encoded" "$DRY" "Jo%20O%27Brien%20%26%20co%20%231%20100%25%20%5bx%5d%20%24HOME%20%60id%60%20%c3%bc"
URL=$(printf '%s\n' "$DRY" | sed -n 's/^--app=//p')
DECODED=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.unquote(sys.argv[1]))' "$URL" 2>/dev/null || true)
if [ -n "$DECODED" ]; then same "the address decodes back to the real path" "$DECODED" "file://$D/app/petal.html"; fi
contains "Petal gets its own browser profile" "$DRY" "--user-data-dir=$D/profiles/custom"
rm -f "$WORK/fake-args"
HOME="$H" PETAL_BROWSER="$FAKE" "$L" >/dev/null 2>&1
if [ "$OS" = linux ]; then
	ARGS=$(cat "$WORK/fake-args" 2>/dev/null | tr '\n' ' ')
	contains "the browser is started in app mode" "$ARGS" "--app=file:///"
	contains "with first-run prompts off" "$ARGS" "--no-first-run --no-default-browser-check"
	check_not "and nothing that weakens its security" grep -qE 'no-sandbox|disable-web-security|allow-file-access' "$WORK/fake-args"
fi
same "Flower is untouched" "$(flower_print "$H")" "$BEFORE"
run_installer "$H" sh --purge >/dev/null 2>&1

section "The launcher"
H=$(new_home "home-launcher")
run_installer "$H" sh >/dev/null 2>&1
L=$(launcher_of "$H")
D=$(data_of "$H")
# a browser that "renders" the page the way headless Chrome prints it
GOOD="$WORK/browser-pass"
printf '#!/bin/sh\necho "<html lang=\\"en\\" data-selftest=\\"pass\\"><body></body></html>"\n' >"$GOOD"
BADB="$WORK/browser-fail"
printf '#!/bin/sh\necho "<html lang=\\"en\\" data-selftest=\\"fail\\"><body></body></html>"\n' >"$BADB"
MUTE="$WORK/browser-mute"
printf '#!/bin/sh\nexit 1\n' >"$MUTE"
chmod +x "$GOOD" "$BADB" "$MUTE"
same "--selftest reports a pass" "$(HOME="$H" PETAL_BROWSER="$GOOD" "$L" --selftest 2>&1)" "passed"
HOME="$H" PETAL_BROWSER="$BADB" "$L" --selftest >/dev/null 2>&1
same "--selftest reports a failure with exit status 1" "$?" 1
HOME="$H" PETAL_BROWSER="$MUTE" "$L" --selftest >/dev/null 2>&1
same "--selftest is 'skipped' when the browser cannot run headless" "$?" 2
# A browser that hangs, and will not stop when asked, must not hang the check (or an install).
# (A stand-in for sleep makes the check's 45 seconds pass in two.)
HUNG="$WORK/browser-hung"
printf '#!/bin/sh\necho $$ >"%s"\ntrap "" TERM\nexec "%s" 600\n' "$WORK/hung-browser.pid" "$(command -v sleep)" >"$HUNG"
QUICK="$WORK/quick"
mkdir -p "$QUICK"
printf '#!/bin/sh\nexec "%s" 0.05\n' "$(command -v sleep)" >"$QUICK/sleep"
chmod +x "$HUNG" "$QUICK/sleep"
OUT=$(HOME="$H" PATH="$QUICK:$PATH" PETAL_BROWSER="$HUNG" "$L" --selftest 2>&1)
same "--selftest gives up on a browser that hangs" "$?" 2
contains "and says that it did not finish" "$OUT" "did not finish within 45 seconds"
HUNG_PID=$(cat "$WORK/hung-browser.pid" 2>/dev/null)
n=0
while kill -0 "${HUNG_PID:-0}" 2>/dev/null && [ "$n" -lt 20 ]; do
	sleep 0.2
	n=$((n + 1))
done
check "that browser had started" test -n "$HUNG_PID"
check_not "and was stopped, although it would not stop when asked" kill -0 "${HUNG_PID:-0}"
same "--which names the browser" "$(HOME="$H" PETAL_BROWSER="$GOOD" "$L" --which 2>&1)" "$GOOD"
# the browser that runs the checks must not be able to leave files in the real home folder
ENVB="$WORK/browser-env"
printf '#!/bin/sh\nprintf "%%s\\n" "$HOME" "${XDG_DATA_HOME:-}" >"%s"\necho "<html data-selftest=\\"pass\\"></html>"\n' "$WORK/selftest-env.txt" >"$ENVB"
chmod +x "$ENVB"
same "--selftest passes with a browser that looks at its surroundings" "$(HOME="$H" PETAL_BROWSER="$ENVB" "$L" --selftest 2>&1)" "passed"
if [ "$(uname -s)" = Darwin ]; then
	same "on a Mac the browser runs as usual (it keeps nothing in the home folder there)" "$(sed -n 1p "$WORK/selftest-env.txt")" "$H"
else
	ST_HOME=$(sed -n 1p "$WORK/selftest-env.txt")
	ST_DATA=$(sed -n 2p "$WORK/selftest-env.txt")
	check "on Linux the checks run with a throwaway home folder" test -n "$ST_HOME" -a "$ST_HOME" != "$H"
	check "and a throwaway data folder" test -n "$ST_DATA" -a "$ST_DATA" != "$H/.local/share"
	check_not "which is gone afterwards" test -e "$ST_HOME"
fi
# the browser used last time is remembered
printf 'chrome|%s\n' "$GOOD" >"$D/browser"
same "the browser used last time is used again" "$(HOME="$H" "$L" --which 2>&1)" "$GOOD"
contains "and keeps its own profile" "$(HOME="$H" PETAL_DRY_RUN=1 "$L" 2>&1)" "--user-data-dir=$D/profiles/chrome"
printf 'chrome|%s\n' "$WORK/gone" >"$D/browser"
check "a remembered browser that has gone away is not fatal" env HOME="$H" PETAL_DRY_RUN=1 "$L"
# every start leaves one line behind for troubleshooting, and only one
rm -f "$D/last-start"
HOME="$H" PETAL_BROWSER="$GOOD" PETAL_DRY_RUN=1 "$L" >/dev/null 2>&1
HOME="$H" PETAL_BROWSER="$GOOD" "$L" --which >/dev/null 2>&1
check_not "looking (--which, a dry run) is not noted as a start" test -e "$D/last-start"
HOME="$H" PETAL_BROWSER="$GOOD" "$L" >/dev/null 2>&1
HOME="$H" PETAL_BROWSER="$GOOD" "$L" >/dev/null 2>&1
same "a start is noted in one line, replaced each time" "$(wc -l <"$D/last-start" 2>/dev/null | tr -d ' ')" "1"
same "which says it ran as a native program" "$(cut -d'|' -f2 "$D/last-start" 2>/dev/null)" "native"
same "and in which browser" "$(cut -d'|' -f4 "$D/last-start" 2>/dev/null)" "$GOOD"
if [ "$OS" = mac ]; then
	# An Apple Silicon Mac can start a program "translated" (under Rosetta). A browser opened from
	# there is translated too and takes minutes to appear, so the launcher must get itself out
	# first. Stand-ins for "sysctl" and "arch" play such a Mac here.
	ROS="$WORK/rosetta"
	mkdir -p "$ROS"
	cat >"$ROS/sysctl" <<'EOF'
#!/bin/sh
if [ "$*" = "-n sysctl.proc_translated" ]; then
	if [ -n "${FAKE_NATIVE:-}" ]; then echo 0; else echo 1; fi
	exit 0
fi
exec /usr/sbin/sysctl "$@"
EOF
	cat >"$ROS/arch" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >>"$FAKE_LOG"
[ -z "${FAKE_NO_ARM:-}" ] || exit 1
shift
FAKE_NATIVE=1
export FAKE_NATIVE
exec "$@"
EOF
	chmod +x "$ROS/sysctl" "$ROS/arch"
	rm -f "$WORK/arch.log" "$D/last-start"
	HOME="$H" PATH="$ROS:$PATH" FAKE_LOG="$WORK/arch.log" PETAL_BROWSER="$GOOD" "$L" >/dev/null 2>&1
	same "started under Rosetta, the launcher still opens Petal" "$?" 0
	contains "after restarting itself as a native program" "$(cat "$WORK/arch.log" 2>/dev/null)" "-arm64 /bin/sh $L"
	same "(once)" "$(grep -c -- '-arm64 /bin/sh' "$WORK/arch.log" 2>/dev/null)" "1"
	same "and its note says so" "$(cut -d'|' -f2 "$D/last-start" 2>/dev/null)" "native, after leaving Rosetta"
	same "what it was asked survives the restart" "$(HOME="$H" PATH="$ROS:$PATH" FAKE_LOG="$WORK/arch.log" PETAL_BROWSER="$GOOD" "$L" --which 2>&1)" "$GOOD"
	# where it cannot get out, it carries on as it is rather than not opening at all
	rm -f "$WORK/arch.log" "$D/last-start"
	HOME="$H" PATH="$ROS:$PATH" FAKE_LOG="$WORK/arch.log" FAKE_NO_ARM=1 PETAL_BROWSER="$GOOD" "$L" >/dev/null 2>&1
	same "a Mac that cannot leave Rosetta still gets its window" "$?" 0
	same "noted as translated" "$(cut -d'|' -f2 "$D/last-start" 2>/dev/null)" "translated"
fi
rm -f "$D/app/petal.html"
# Started from the Dock there is no terminal, so on a Mac the launcher also says it in a window.
rm -f "$WORK/dialog.txt"
OUT=$(HOME="$H" PETAL_BROWSER="$GOOD" "$L" 2>&1 </dev/null)
same "a missing app file is reported, not ignored" "$?" 1
contains "with a message that says what to do" "$OUT" "Run the install command again"
if [ "$(uname -s)" = Darwin ]; then
	contains "on a Mac it is also shown in a window" "$(cat "$WORK/dialog.txt" 2>/dev/null)" "Run the install command again"
	contains "which closes by itself, so nothing is left waiting" "$(cat "$WORK/dialog.txt" 2>/dev/null)" "giving up after"
else
	check_not "elsewhere no window is attempted" test -e "$WORK/dialog.txt"
fi
run_installer "$H" sh --purge >/dev/null 2>&1

if [ "$OS" = mac ]; then
	section "A browser that has never been opened on this Mac"
	# macOS marks a downloaded app until its owner has confirmed opening it once. The installer
	# says so when the browser Petal will use still carries that mark, and only then.
	H=$(new_home "home-first-open")
	said_it() { case "$1" in *'has not been opened on this Mac yet'*) return 0 ;; *) return 1 ;; esac; }
	OUT=$(EXTRA_ENV="PETAL_BROWSER=$GOOD" run_installer "$H" sh 2>&1)
	check_not "a browser that is not an app gets no such note" said_it "$OUT"
	NEWB="$WORK/New Browser.app"
	mkdir -p "$NEWB/Contents/MacOS"
	cp "$GOOD" "$NEWB/Contents/MacOS/New Browser"
	xattr -w com.apple.quarantine '0181;65f00000;Safari;' "$NEWB"
	MARK=$(xattr -p com.apple.quarantine "$NEWB" 2>&1)
	printf 'chrome|%s\n' "$NEWB/Contents/MacOS/New Browser" >"$(data_of "$H")/browser"
	OUT=$(run_installer "$H" sh 2>&1)
	contains "the installer says that macOS may ask about it, once" "$OUT" "New Browser has not been opened on this Mac yet"
	contains "and what to answer" "$OUT" "Choose Open"
	HOME="$H" PETAL_DRY_RUN=1 "$(launcher_of "$H")" >/dev/null 2>&1
	same "Petal itself never changes the browser's mark" "$(xattr -p com.apple.quarantine "$NEWB" 2>&1)" "$MARK"
	xattr -w com.apple.quarantine '01c1;65f00000;Safari;' "$NEWB"
	OUT=$(run_installer "$H" sh 2>&1)
	check_not "once its owner has said yes, nothing is said" said_it "$OUT"
	xattr -d com.apple.quarantine "$NEWB"
	OUT=$(run_installer "$H" sh 2>&1)
	check_not "nor for a browser that never had the mark" said_it "$OUT"
	run_installer "$H" sh --purge >/dev/null 2>&1

	section "A Mac that will not build an applet"
	H=$(new_home "home-no-applet")
	BEFORE=$(flower_print "$H")
	OUT=$(EXTRA_ENV="PETAL_NO_APPLET=1" run_installer "$H" sh 2>&1)
	same "install still succeeds" "$?" 0
	APP="$H/Applications/Petal.app"
	same "the app's program is then a two-line script" "$(plist_of "$APP" CFBundleExecutable)" "petal"
	check "in a valid app bundle" plutil -lint "$APP/Contents/Info.plist"
	same "which hands over to the same launcher" "$(HOME="$H" "$APP/Contents/MacOS/petal" --version 2>&1)" "$(sed -n 's/^PETAL_VERSION="\(.*\)"$/\1/p' "$INSTALLER")"
	same "and asks macOS for the Mac's own processor first" "$(plist_of "$APP" LSArchitecturePriority:0)" "arm64"
	check "with Petal's icon" test -s "$APP/Contents/Resources/$(plist_of "$APP" CFBundleIconFile)"
	run_installer "$H" sh >/dev/null 2>&1
	same "a later update replaces it with the applet" "$(plist_of "$APP" CFBundleExecutable)" "applet"
	check_not "leaving nothing of the old program behind" test -e "$APP/Contents/MacOS/petal"
	run_installer "$H" sh --purge >/dev/null 2>&1
	check_not "and it uninstalls like any other" test -e "$APP"
	same "Flower is untouched" "$(flower_print "$H")" "$BEFORE"
fi

# With a real browser (CI machines have one), run Petal's own checks through the real launcher.
H=$(new_home "home-real-browser")
run_installer "$H" sh >/dev/null 2>&1
L=$(launcher_of "$H")
WHICH=$(HOME="$H" "$L" --which 2>&1)
if [ "$WHICH" != "the default browser" ] && [ "$(id -u)" -ne 0 ]; then
	OUT=$(HOME="$H" "$L" --selftest 2>&1)
	RC=$?
	if [ "$RC" -eq 2 ] && [ -z "${PETAL_REQUIRE_BROWSER:-}" ]; then
		printf '  skip  real-browser self-test: %s\n' "$OUT"
	else
		same "Petal's built-in checks pass in $WHICH" "$OUT" "passed"
	fi
else
	printf '  skip  real-browser self-test (no unconfined Chromium-family browser for this user)\n'
	[ -z "${PETAL_REQUIRE_BROWSER:-}" ] || bad "a real browser was required for this run"
fi
run_installer "$H" sh --purge >/dev/null 2>&1

# ---------------------------------------------------------------------------------------------
section "Refusing bad downloads"
H=$(new_home "home-tampered")
BEFORE_ALL=$(fingerprint "$H")
mkdir -p "$WORK/evil"
cp "$ROOT/dist/petal.icns" "$ROOT/dist/petal.png" "$WORK/evil/"
{ cat "$ROOT/dist/petal.html"; echo '<script>alert(1)</script>'; } >"$WORK/evil/petal.html"
OUT=$(SOURCE="$WORK/evil" run_installer "$H" sh 2>&1)
same "a modified app file is refused" "$?" 1
contains "and the reason is given" "$OUT" "did not match its checksum"
same "and the home folder is exactly as it was" "$(fingerprint "$H")" "$BEFORE_ALL"
mkdir -p "$WORK/half"
head -c 1000 "$ROOT/dist/petal.html" >"$WORK/half/petal.html"
SOURCE="$WORK/half" run_installer "$H" sh >/dev/null 2>&1
same "a cut-off download is refused" "$?" 1
SOURCE="$WORK/nowhere" run_installer "$H" sh >/dev/null 2>&1
same "a missing source is an error" "$?" 1
SOURCE="http://example.com/petal" run_installer "$H" sh >/dev/null 2>&1
same "plain http is refused" "$?" 1
same "after all those failures the home folder is still exactly as it was" "$(fingerprint "$H")" "$BEFORE_ALL"
# On a brand-new account not even the folders above Petal's own exist yet. A failed install
# takes the ones it made away again.
P="$WORK/home-brand-new"
mkdir -p "$P"
SOURCE="$WORK/half" run_installer "$P" sh >/dev/null 2>&1
same "a failed install on a brand-new account is refused" "$?" 1
same "and leaves that home folder empty" "$(ls -A "$P" | wc -l | tr -d ' ')" 0
mkdir -p "$(dirname "$(data_of "$P")")/Someone Else"
SOURCE="$WORK/half" run_installer "$P" sh >/dev/null 2>&1
check "a folder beside Petal's that was already there is never taken away" test -d "$(dirname "$(data_of "$P")")/Someone Else"
check_not "though Petal's own is" test -e "$(data_of "$P")"

# a failed update leaves the working install alone
run_installer "$H" sh >/dev/null 2>&1
D=$(data_of "$H")
GOOD_PRINT=$(fingerprint "$D/app")
SOURCE="$WORK/evil" run_installer "$H" sh >/dev/null 2>&1
same "a failed update is refused" "$?" 1
same "and the installed copy is unchanged" "$(fingerprint "$D/app")" "$GOOD_PRINT"
run_installer "$H" sh --purge >/dev/null 2>&1

# ---------------------------------------------------------------------------------------------
section "A download that does not get through at first"
# A pretend curl that fails the way a network does (the first few times it is asked) and then
# hands over the real files, and a pretend sleep that notes the installer's waits instead of
# sitting through them. Nothing here touches the network.
NET="$WORK/net"
mkdir -p "$NET"
REAL_SLEEP=$(command -v sleep)
cat >"$NET/curl" <<EOF
#!/bin/sh
out=''
url=''
while [ \$# -gt 0 ]; do
	case "\$1" in
		-o)
			out=\$2
			shift
			;;
		https://*) url=\$1 ;;
	esac
	shift
done
printf '%s\n' "\$url" >>"$NET/asked"
if [ \$((\$(wc -l <"$NET/asked"))) -le \$((\$(cat "$NET/fails"))) ]; then
	echo 'curl: (6) Could not resolve host: downloads.example' >&2
	exit 6
fi
cp "\$(cat "$NET/serves")/\${url##*/}" "\$out"
EOF
printf '%s\n' "$ROOT/dist" >"$NET/serves"
cat >"$NET/sleep" <<EOF
#!/bin/sh
case "\$1" in
	2 | 4) printf '%s\n' "\$1" >>"$NET/waits" ;;
	*) exec "$REAL_SLEEP" "\$@" ;;
esac
EOF
chmod +x "$NET/curl" "$NET/sleep"
flaky() { # flaky <how many downloads fail first> <home>   (one source, as with PETAL_BASE_URL)
	printf '%s\n' "$1" >"$NET/fails"
	rm -f "$NET/asked" "$NET/waits"
	PATH="$NET:$PATH" SOURCE="https://downloads.example/petal" run_installer "$2" sh 2>&1
}
waited() { if [ -f "$NET/waits" ]; then tr '\n' ' ' <"$NET/waits"; fi; }
asked_hosts() { sed -e 's|^https://||' -e 's|/.*||' "$NET/asked" 2>/dev/null | tr '\n' ' '; }

H=$(new_home "home-net")
BEFORE_ALL=$(fingerprint "$H")
OUT=$(flaky 1 "$H")
same "an install whose first download fails still succeeds" "$?" 0
contains "it says that it is trying again" "$OUT" "trying again"
same "after waiting a moment first" "$(waited)" "2 "
same "and what it installed is the verified release" "$(sha "$(data_of "$H")/app/petal.html")" "$WANT_HTML"
run_installer "$H" sh --purge >/dev/null 2>&1
OUT=$(flaky 2 "$H")
same "two failures in a row are waited out too" "$?" 0
same "with a longer wait the second time" "$(waited)" "2 4 "
same "and the verified release is installed" "$(sha "$(data_of "$H")/app/petal.html")" "$WANT_HTML"
run_installer "$H" sh --purge >/dev/null 2>&1
same "the home folder is as it was before" "$(fingerprint "$H")" "$BEFORE_ALL"
OUT=$(flaky 99 "$H")
same "a download that never gets through is an error" "$?" 1
same "after three tries" "$(($(wc -l <"$NET/asked")))" 3
same "and two waits" "$(waited)" "2 4 "
contains "the error says what the last try reported" "$OUT" "the last attempt reported: curl: (6) Could not resolve host"
contains "and that nothing was changed" "$OUT" "nothing else on this computer was changed"
same "and indeed the home folder is exactly as it was" "$(fingerprint "$H")" "$BEFORE_ALL"

# The installer's own two sources, as when GitHub's file server cannot be reached and the mirror
# fails once: three failures are GitHub, the mirror, GitHub again; then the mirror answers.
printf '3\n' >"$NET/fails"
rm -f "$NET/asked" "$NET/waits"
OUT=$(env -i PATH="$NET:$PATH" HOME="$H" TMPDIR="${TMPDIR:-/tmp}" PETAL_ALLOW_ROOT=1 sh "$INSTALLER" 2>&1)
same "with its own two sources, an install gets past GitHub being unreachable and the mirror failing once" "$?" 0
same "it asked GitHub, then the mirror, and again in that order" "$(asked_hosts | cut -d' ' -f1-4)" "raw.githubusercontent.com cdn.jsdelivr.net raw.githubusercontent.com cdn.jsdelivr.net"
same "having waited once" "$(waited)" "2 "
same "and what it installed is the verified release" "$(sha "$(data_of "$H")/app/petal.html")" "$WANT_HTML"
check_not "and asked for nothing except over https" grep -qv '^https://' "$NET/asked"
run_installer "$H" sh --purge >/dev/null 2>&1
# A file that arrives but is wrong is not asked for again.
printf '0\n' >"$NET/fails"
rm -f "$NET/asked" "$NET/waits"
printf '%s\n' "$WORK/evil" >"$NET/serves"
OUT=$(PATH="$NET:$PATH" SOURCE="https://downloads.example/petal" run_installer "$H" sh 2>&1)
same "a wrong file from the network is refused" "$?" 1
same "and is not asked for a second time" "$(($(wc -l <"$NET/asked")))" 1
same "nor waited for" "$(waited)" ""
contains "the reason is given" "$OUT" "did not match its checksum"
same "and the home folder is exactly as it was" "$(fingerprint "$H")" "$BEFORE_ALL"

section "Not stepping on other things"
H=$(new_home "home-foreign")
if [ "$OS" = mac ]; then
	mkdir -p "$H/Applications/Petal.app/Contents/MacOS"
	echo 'someone else' >"$H/Applications/Petal.app/Contents/MacOS/other"
	OUT=$(run_installer "$H" sh 2>&1)
	same "installs beside an unrelated app named Petal" "$?" 0
	same "the unrelated app is untouched" "$(cat "$H/Applications/Petal.app/Contents/MacOS/other")" "someone else"
	check "and Petal is installed as Petal Flow" test -x "$H/Applications/Petal Flow.app/Contents/Resources/petal"
	run_installer "$H" sh --uninstall >/dev/null 2>&1
	same "uninstall leaves the unrelated app alone" "$(cat "$H/Applications/Petal.app/Contents/MacOS/other")" "someone else"
	check_not "and removes Petal Flow" test -e "$H/Applications/Petal Flow.app"
else
	printf '#!/bin/sh\necho someone else\n' >"$H/.local/bin/petal"
	chmod +x "$H/.local/bin/petal"
	OUT=$(run_installer "$H" sh 2>&1)
	same "installs beside an unrelated program named petal" "$?" 0
	same "the unrelated program is untouched" "$("$H/.local/bin/petal")" "someone else"
	check "and Petal's launcher is kept with the app" test -x "$(data_of "$H")/app/petal"
	run_installer "$H" sh --uninstall >/dev/null 2>&1
	same "uninstall leaves the unrelated program alone" "$("$H/.local/bin/petal")" "someone else"
fi

H=$(new_home "home-root")
if [ "$(id -u)" -eq 0 ]; then
	OUT=$(env -i PATH="$PATH" HOME="$H" PETAL_BASE_URL="$ROOT/dist" sh "$INSTALLER" 2>&1)
	same "refuses to run as root" "$?" 1
	contains "and says why" "$OUT" "do not run this with sudo"
fi
OUT=$(run_installer "$H" sh --frobnicate 2>&1)
same "an unknown option is an error" "$?" 1
OUT=$(run_installer "$H" sh --help 2>&1)
contains "--help explains itself" "$OUT" "No administrator rights"
check_not "none of that installed anything" test -e "$(data_of "$H")"

section "A download of the installer that is cut off does nothing"
H=$(new_home "home-truncated")
BEFORE_ALL=$(fingerprint "$H")
SIZE=$(wc -c <"$INSTALLER")
for cut in 400 3000 9000 $((SIZE / 2)) $((SIZE - 200)) $((SIZE - 12)); do
	head -c "$cut" "$INSTALLER" | env -i PATH="$PATH" HOME="$H" PETAL_ALLOW_ROOT=1 PETAL_BASE_URL="$ROOT/dist" sh >/dev/null 2>&1
	same "cut off after $cut bytes: nothing happens" "$(fingerprint "$H")" "$BEFORE_ALL"
done

# ---------------------------------------------------------------------------------------------
section "The one-line command, as typed"
# The README's universal line (kept in one-liner.txt, which the README is checked against), with
# the download of install.sh swapped for reading the local file.
DOCUMENTED=$(cat "$ROOT/tests/installer/one-liner.txt")
LINE=$(printf '%s' "$DOCUMENTED" | sed 's#curl -fsSL https://[^ ]*/install\.sh#cat "$INSTALLER"#')
contains "the documented line downloads install.sh over https" "$DOCUMENTED" "curl -fsSL https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.sh | sh"
case "$LINE" in *'cat "$INSTALLER" | sh') ok "the test runs that same line, reading the local file instead" ;; *) bad "could not prepare the one-liner" "$LINE" ;; esac
for shell in sh bash dash zsh fish; do
	command -v "$shell" >/dev/null 2>&1 || continue
	H=$(new_home "home-oneline-$shell")
	OUT=$(env -i PATH="$PATH" HOME="$H" INSTALLER="$INSTALLER" PETAL_ALLOW_ROOT=1 PETAL_BASE_URL="$ROOT/dist" "$shell" -c "$LINE" 2>&1)
	same "the universal one-liner installs when typed into $shell" "$?" 0
	same "and installs the verified file" "$(sha "$(data_of "$H")/app/petal.html" 2>/dev/null)" "$WANT_HTML"
	check_not "and leaves no stray file behind" bash -c "ls -A '$H' | grep -q null"
done
# piped with arguments, the documented way to uninstall
H=$(new_home "home-pipe-args")
run_installer "$H" sh >/dev/null 2>&1
env -i PATH="$PATH" HOME="$H" PETAL_ALLOW_ROOT=1 sh -c "cat '$INSTALLER' | sh -s -- --uninstall" >/dev/null 2>&1
same "\"| sh -s -- --uninstall\" uninstalls" "$?" 0
check_not "and the app is gone" test -e "$(data_of "$H")/app"

give_up_if_stuck
printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
