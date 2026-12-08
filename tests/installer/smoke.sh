#!/usr/bin/env bash
# The published install commands, run for real: downloaded from GitHub exactly as the README
# says, installed into this machine's real home folder, opened, checked, updated, uninstalled.
# This is for CI machines (it is what proves "the command works on a Mac" on a real Mac).
#
#   CI=1 bash tests/installer/smoke.sh
#   PETAL_SMOKE_REF=<commit>   test the installer at that commit instead of HEAD (the default branch)
#   PETAL_SMOKE_DIAG=<folder>  where to leave a screenshot and logs if opening the app fails

set -u
if [ -z "${CI:-}" ]; then
	echo "smoke.sh installs Petal into the real home folder and removes it again, so it only runs on CI machines."
	exit 2
fi

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
REF=${PETAL_SMOKE_REF:-HEAD}
RAW="https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS"
PASS=0
FAIL=0
case "$(uname -s)" in Darwin) OS=mac ;; *) OS=linux ;; esac

ok() { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; [ $# -gt 1 ] && printf '        %s\n' "$2"; }
check() { if "${@:2}" >/dev/null 2>&1; then ok "$1"; else bad "$1" "command failed: ${*:2}"; fi; }
check_not() { if "${@:2}" >/dev/null 2>&1; then bad "$1" "command unexpectedly succeeded: ${*:2}"; else ok "$1"; fi; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected: $3 | got: $2"; fi; }
contains() { case "$2" in *"$3"*) ok "$1" ;; *) bad "$1" "\"$3\" not found in: $2" ;; esac; }
section() { printf '\n%s\n' "$1"; }
sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi; }
fingerprint() {
	(cd "$1" && find . -print | LC_ALL=C sort | while IFS= read -r p; do
		if [ -d "$p" ]; then printf 'D %s\n' "$p"; else printf 'F %s %s\n' "$p" "$(sha "$p")"; fi
	done)
}

if [ "$OS" = mac ]; then
	DATA="$HOME/Library/Application Support/PetalFlow"
	LAUNCHER="$HOME/Applications/Petal.app/Contents/Resources/petal"
	FLOWER_DIRS="Applications/Flower.app|.flower-desktop|Library/Application Support/Flower"
else
	DATA="$HOME/.local/share/petalflow"
	LAUNCHER="$HOME/.local/bin/petal"
	FLOWER_DIRS=".local/share/flower-desktop|.config/Flower"
fi
WANT_HTML=$(sha "$ROOT/dist/petal.html")

# The documented lines; only the branch name is swapped for the commit under test.
UNIVERSAL=$(sed "s#/HEAD/#/$REF/#g" "$ROOT/tests/installer/one-liner.txt")
PLAIN="curl -fsSL $RAW/$REF/install.sh | sh"

section "Before starting"
if [ -e "$DATA" ] || [ -e "$LAUNCHER" ]; then
	echo "Petal is already installed on this machine; not touching it."
	exit 2
fi
# A pretend Flower install in the real home folder, which must come through untouched.
OLD_IFS=$IFS
IFS='|'
for d in $FLOWER_DIRS; do
	if [ -e "$HOME/$d" ]; then echo "A real Flower install is here ($HOME/$d); not running."; exit 2; fi
	mkdir -p "$HOME/$d/data"
	echo "precious flows in $d" >"$HOME/$d/data/flows.ldb"
done
IFS=$OLD_IFS
flower_print() {
	OLD_IFS=$IFS
	IFS='|'
	for d in $FLOWER_DIRS; do printf '== %s\n' "$d"; fingerprint "$HOME/$d"; done
	IFS=$OLD_IFS
}
BEFORE=$(flower_print)
HOSTS_TAG='petal-smoke-test'
unblock_github() {
	grep -q "$HOSTS_TAG" /etc/hosts 2>/dev/null || return 0
	if [ "$OS" = mac ]; then
		sudo -n sed -i '' "/$HOSTS_TAG/d" /etc/hosts
		sudo -n dscacheutil -flushcache >/dev/null 2>&1
		sudo -n killall -HUP mDNSResponder >/dev/null 2>&1
	else
		sudo -n sed -i "/$HOSTS_TAG/d" /etc/hosts
	fi
	return 0
}
OWN_PIDS=''
cleanup() {
	unblock_github
	pkill -f -- "--user-data-dir=$DATA/profiles" >/dev/null 2>&1 || true
	# the browser this test started the ordinary way, to stand in for the person's own
	for cl_pid in $OWN_PIDS; do kill "$cl_pid" >/dev/null 2>&1 || true; done
	OLD_IFS=$IFS
	IFS='|'
	for d in $FLOWER_DIRS; do rm -rf "${HOME:?}/$d"; done
	IFS=$OLD_IFS
}
trap cleanup EXIT

# GitHub can take a moment to serve a commit that was pushed seconds ago.
n=0
until curl -fsSL -o /dev/null "$RAW/$REF/install.sh"; do
	n=$((n + 1))
	if [ "$n" -ge 20 ]; then bad "the installer can be downloaded from $RAW/$REF/install.sh"; printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"; exit 1; fi
	sleep 6
done
ok "the installer can be downloaded ($REF)"

# ---------------------------------------------------------------------------------------------
section "The one-line command, typed into each shell"
FIRST=1
for shell in bash zsh sh dash fish; do
	command -v "$shell" >/dev/null 2>&1 || { printf '  skip  %s is not on this machine\n' "$shell"; continue; }
	OUT=$("$shell" -c "$UNIVERSAL" 2>&1)
	same "installs when typed into $shell" "$?" 0
	contains "and says so" "$OUT" "Petal is installed."
	same "and the installed file is the published release" "$(sha "$DATA/app/petal.html" 2>/dev/null)" "$WANT_HTML"
	if [ "$FIRST" = 1 ]; then
		FIRST=0
		printf '%s\n' "$OUT" | sed 's/^/        | /'
		contains "Petal's built-in checks pass in this machine's browser" "$OUT" "built-in checks: passed"
	fi
done
check_not "nothing called \"null\" was left in the working folder" test -e null
OUT=$(sh -c "$PLAIN" 2>&1)
same "the plain Mac / Linux command installs too" "$?" 0
INSTALL_OUT=$OUT

# ---------------------------------------------------------------------------------------------
section "What was installed"
check "the launcher is there and executable" test -x "$LAUNCHER"
same "it reports the release's version" "$("$LAUNCHER" --version 2>&1)" "$(sed -n 's/^PETAL_VERSION="\(.*\)"$/\1/p' "$ROOT/install.sh")"
WHICH=$("$LAUNCHER" --which 2>&1)
printf '        browser: %s\n' "$WHICH"
same "the launcher's own self-test passes" "$("$LAUNCHER" --selftest 2>&1)" "passed"
if [ "$OS" = mac ]; then
	check "the app bundle is valid" plutil -lint "$HOME/Applications/Petal.app/Contents/Info.plist"
	check "macOS can read its icon" sips -g pixelWidth "$HOME/Applications/Petal.app/Contents/Resources/petal.icns"
	same "the app is built around Apple's own applet program" "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$HOME/Applications/Petal.app/Contents/Info.plist" 2>&1)" "applet"
	printf '        %s\n' "$(file "$HOME/Applications/Petal.app/Contents/MacOS/applet" 2>&1 | tr '\n' ' ' | cut -c1-300)"
	check "which runs on this Mac's own processor ($(uname -m))" bash -c "file '$HOME/Applications/Petal.app/Contents/MacOS/applet' | grep -q \"\$(uname -m)\""
	check "macOS accepts the app's signature" codesign --verify --strict "$HOME/Applications/Petal.app"
fi
OUT=$(sh -c "$PLAIN -s -- --check" 2>&1)
same "the published --check command confirms the install" "$?" 0
contains "and names the release" "$OUT" "is exactly release"

# ---------------------------------------------------------------------------------------------
section "Opening the installed app for real"
opened_db() { find "$DATA/profiles" -path '*/IndexedDB/*' 2>/dev/null | head -n 1; }
# What the machine looked like when the app did not come up: printed here, and (with
# PETAL_SMOKE_DIAG) a screenshot and logs are left for the CI run to keep.
diagnose() {
	{
		echo "browser: $("$WHICH" --version 2>&1 | head -n 1)"
		echo "system: $(uname -srm) $(sw_vers -productVersion 2>/dev/null)"
		echo "processes:"
		ps axo pid,ppid,etime,command | grep -e 'user-data-dir' -e '[Pp]etal' | grep -v -e grep -e smoke.sh | cut -c1-300 | head -n 30
		echo "Petal's note of the start: $(cat "$DATA/last-start" 2>&1)"
		echo "Petal's folder:"
		find "$DATA" -maxdepth 4 2>/dev/null | head -n 40
		if [ "$OS" = mac ]; then
			echo "how macOS sees the apps involved:"
			lsappinfo list 2>/dev/null | grep -i -A 5 -e '"Google Chrome"' -e 'petal' -e 'applet' | cut -c1-220 | head -n 40
			echo "Rosetta: $(pgrep -lf oahd 2>/dev/null | head -n 3 | tr '\n' ' ')"
			dg_pid=$(pgrep -f -- "--user-data-dir=$DATA/profiles" | head -n 1)
			if [ -n "$dg_pid" ]; then
				echo "where the browser (process $dg_pid) is waiting:"
				sample "$dg_pid" 1 2>/dev/null | sed -n '/^Call graph:/,/^Total number in stack/p' | cut -c1-200 | head -n 60
			fi
			echo "the system's log, last lines:"
			log show --last 3m --style compact --predicate '(process == "Google Chrome") OR (process == "open") OR (process == "applet") OR (process == "oahd") OR (eventMessage CONTAINS[c] "petal")' 2>/dev/null | tail -n 40 | cut -c1-260
		fi
	} | sed 's/^/        | /'
	if [ "$OS" = mac ]; then
		# What was on the screen, small enough to print here (decode with: base64 -d > screen.jpg).
		dg_shot=$(mktemp -d "${TMPDIR:-/tmp}/petal-shot.XXXXXX")
		if screencapture -x "$dg_shot/screen.png" >/dev/null 2>&1 && sips -Z 1100 -s format jpeg -s formatOptions 45 "$dg_shot/screen.png" --out "$dg_shot/screen.jpg" >/dev/null 2>&1; then
			echo "        -----BEGIN SCREEN JPEG-----"
			base64 <"$dg_shot/screen.jpg" | fold -w 160
			echo "        -----END SCREEN JPEG-----"
		fi
		rm -rf "$dg_shot"
	fi
	[ -n "${PETAL_SMOKE_DIAG:-}" ] || return 0
	mkdir -p "$PETAL_SMOKE_DIAG"
	if [ "$OS" = mac ]; then
		screencapture -x "$PETAL_SMOKE_DIAG/screen.png" >/dev/null 2>&1
		log show --last 4m --style compact --predicate '(process == "Google Chrome") OR (process == "open") OR (process == "applet") OR (eventMessage CONTAINS[c] "petal")' 2>/dev/null | tail -n 300 >"$PETAL_SMOKE_DIAG/system.log"
	fi
	# Does the same browser show the page when it is started directly, with its own log switched on?
	pkill -f -- "--user-data-dir=$DATA/profiles" >/dev/null 2>&1
	sleep 2
	dg_url=$(PETAL_DRY_RUN=1 "$LAUNCHER" 2>/dev/null | sed -n 's/^--app=//p')
	dg_dir=$(mktemp -d "${TMPDIR:-/tmp}/petal-diag.XXXXXX")
	if [ "$OS" = mac ]; then
		"$WHICH" "--app=$dg_url" "--user-data-dir=$dg_dir" --no-first-run --no-default-browser-check --enable-logging=stderr >"$PETAL_SMOKE_DIAG/direct.log" 2>&1 &
	else
		xvfb-run -a "$WHICH" "--app=$dg_url" "--user-data-dir=$dg_dir" --no-first-run --no-default-browser-check --enable-logging=stderr >"$PETAL_SMOKE_DIAG/direct.log" 2>&1 &
	fi
	dg_n=0
	while [ -z "$(find "$dg_dir" -path '*/IndexedDB/*' 2>/dev/null | head -n 1)" ] && [ "$dg_n" -lt 45 ]; do
		sleep 1
		dg_n=$((dg_n + 1))
	done
	{
		echo "started directly instead: storage after ${dg_n}s: $(find "$dg_dir" -path '*/IndexedDB/*' 2>/dev/null | head -n 1)"
		find "$dg_dir" -maxdepth 3 2>/dev/null | head -n 60
	} | sed 's/^/        | /'
	[ "$OS" = mac ] && screencapture -x "$PETAL_SMOKE_DIAG/screen-direct.png" >/dev/null 2>&1
	pkill -f -- "--user-data-dir=$dg_dir" >/dev/null 2>&1
	sleep 1
	rm -rf "$dg_dir"
	return 0
}
# For the record: how this Mac starts an app whose program is a bare script. (Petal's app is not
# one, because on Apple Silicon such an app is started under Rosetta, and so is its browser.)
probe_script_app() {
	pr_dir=$(mktemp -d "${TMPDIR:-/tmp}/petal-probe.XXXXXX") || return 0
	mkdir -p "$pr_dir/Probe.app/Contents/MacOS"
	printf '#!/bin/sh\nsysctl -n sysctl.proc_translated >"%s/out" 2>/dev/null || echo intel >"%s/out"\n' "$pr_dir" "$pr_dir" >"$pr_dir/Probe.app/Contents/MacOS/probe"
	chmod +x "$pr_dir/Probe.app/Contents/MacOS/probe"
	printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' '<plist version="1.0"><dict>' \
		'<key>CFBundleExecutable</key><string>probe</string>' '<key>CFBundleIdentifier</key><string>io.github.adhabnr-ux.petal.probe</string>' \
		'<key>CFBundlePackageType</key><string>APPL</string>' '<key>LSUIElement</key><true/>' '</dict></plist>' >"$pr_dir/Probe.app/Contents/Info.plist"
	open "$pr_dir/Probe.app" >/dev/null 2>&1 &
	pr_n=0
	while [ ! -s "$pr_dir/out" ] && [ "$pr_n" -lt 30 ]; do
		sleep 1
		pr_n=$((pr_n + 1))
	done
	case "$(cat "$pr_dir/out" 2>/dev/null)" in
		1) pr_how="under Rosetta (translated)" ;;
		0) pr_how="natively" ;;
		intel) pr_how="natively (this is an Intel Mac)" ;;
		*) pr_how="not at all within 30 seconds" ;;
	esac
	printf '        for the record, an app whose program is a bare script is started %s here\n' "$pr_how"
	pkill -f "$pr_dir/Probe.app" >/dev/null 2>&1
	rm -rf "$pr_dir"
}
# The process that holds Petal's browser profile right now (a running browser keeps a lock there).
profile_holder() {
	for ph_lock in "$DATA"/profiles/*/SingletonLock; do
		ph_pid=$(readlink "$ph_lock" 2>/dev/null | sed 's/.*-//')
		case "$ph_pid" in '' | *[!0-9]*) continue ;; esac
		if kill -0 "$ph_pid" 2>/dev/null; then printf '%s\n' "$ph_pid"; return 0; fi
	done
	return 1
}
if [ "$WHICH" = "the default browser" ]; then
	printf '  skip  no Chrome, Edge, Brave or Chromium on this machine\n'
else
	if [ "$OS" = mac ]; then
		# The first time a downloaded app is opened, macOS asks its owner to confirm ("... is an app
		# downloaded from the Internet. Are you sure you want to open it?"). A person answered that
		# for their browser the day they first opened it. On this machine nobody ever has, and
		# nobody is here to click, so the test answers for the browser by clearing its mark. (It
		# first checks that the installer warned about the question.)
		BROWSER_APP=${WHICH%/Contents/MacOS/*}
		MARK=$(xattr -p com.apple.quarantine "$BROWSER_APP" 2>/dev/null | cut -d';' -f1)
		case "$MARK" in
			'') printf "        this machine's browser carries no first-open mark\n" ;;
			*)
				if [ $((0x$MARK & 0x40)) -eq 0 ]; then
					printf "        this machine's browser has never been opened (mark %s)\n" "$MARK"
					contains "the installer said that macOS may ask about that, once" "$INSTALL_OUT" "has not been opened on this Mac yet"
					xattr -dr com.apple.quarantine "$BROWSER_APP" 2>/dev/null || sudo -n xattr -dr com.apple.quarantine "$BROWSER_APP" 2>/dev/null
					check_not "the question is answered for this machine's browser" xattr -p com.apple.quarantine "$BROWSER_APP"
				else
					printf "        this machine's browser has been opened before (mark %s)\n" "$MARK"
				fi
				;;
		esac
		# Most people have their browser open already. Start it the ordinary way first, so that what
		# follows shows Petal getting a window and a profile of its own beside it.
		open -ga "$BROWSER_APP" --args --no-first-run --no-default-browser-check about:blank >/dev/null 2>&1
		n=0
		while ! pgrep -f "^$WHICH" >/dev/null 2>&1 && [ "$n" -lt 60 ]; do
			sleep 1
			n=$((n + 1))
		done
		OWN_PIDS=$(pgrep -f "^$WHICH" | tr '\n' ' ')
		check "the browser is already running, as it usually is (after ${n}s)" test -n "$OWN_PIDS"
		sleep 5
		open "$HOME/Applications/Petal.app"
	else
		(xvfb-run -a "$LAUNCHER" >/dev/null 2>&1 &)
	fi
	n=0
	while [ -z "$(opened_db)" ] && [ "$n" -lt 90 ]; do
		sleep 1
		n=$((n + 1))
	done
	check "Petal's window opened (a browser is running on Petal's own profile)" pgrep -f -- "--user-data-dir=$DATA/profiles"
	if [ -n "$(opened_db)" ]; then
		ok "the app started and opened its storage there (after ${n}s)"
	else
		bad "the app started and opened its storage" "nothing appeared under $DATA/profiles/*/IndexedDB"
		diagnose
	fi
	if [ "$OS" = mac ]; then
		own_alive() { for oa_pid in $OWN_PIDS; do kill -0 "$oa_pid" 2>/dev/null && return 0; done; return 1; }
		check "the browser that was already open is still running, untouched" own_alive
		PETAL_PID=$(profile_holder)
		case " $OWN_PIDS " in
			*" ${PETAL_PID:-none} "*) bad "Petal's window has a browser process of its own" "it is the same process as the browser that was already open ($PETAL_PID)" ;;
			*)
				if [ -n "$PETAL_PID" ]; then
					ok "Petal's window has a browser process of its own ($PETAL_PID), holding Petal's own profile"
				else
					bad "Petal's window has a browser process of its own" "no running browser holds Petal's profile"
				fi
				;;
		esac
	fi
	printf "        Petal's note of the start: %s\n" "$(cat "$DATA/last-start" 2>&1)"
	same "Petal was started as a native program, not a translated one" "$(cut -d'|' -f2 "$DATA/last-start" 2>/dev/null)" "native"
	same "in the browser it said it would use" "$(cut -d'|' -f4 "$DATA/last-start" 2>/dev/null)" "$WHICH"
	pkill -f -- "--user-data-dir=$DATA/profiles" >/dev/null 2>&1 || true
	sleep 3
	if [ "$OS" = mac ]; then
		# Opening it a second time (as from Launchpad, with the first window closed) works too.
		rm -f "$DATA/last-start"
		open "$HOME/Applications/Petal.app"
		n=0
		while ! profile_holder >/dev/null && [ "$n" -lt 60 ]; do
			sleep 1
			n=$((n + 1))
		done
		check "it opens again after being closed: a running browser holds Petal's profile (after ${n}s)" profile_holder
		check "and that start was noted too" test -s "$DATA/last-start"
		n=0
		while pgrep -f "Petal.app/Contents/MacOS/applet" >/dev/null 2>&1 && [ "$n" -lt 15 ]; do
			sleep 1
			n=$((n + 1))
		done
		check_not "the little app that starts it does not stay running" pgrep -f "Petal.app/Contents/MacOS/applet"
		pkill -f -- "--user-data-dir=$DATA/profiles" >/dev/null 2>&1 || true
		sleep 3
		probe_script_app
		for own_pid in $OWN_PIDS; do kill "$own_pid" >/dev/null 2>&1 || true; done
		OWN_PIDS=''
	fi
fi

# ---------------------------------------------------------------------------------------------
section "Updating and uninstalling with the published commands"
mkdir -p "$DATA/profiles/smoke"
echo 'my rounds' >"$DATA/profiles/smoke/rounds"
OUT=$(sh -c "$PLAIN" 2>&1)
same "running the command again (an update) succeeds" "$?" 0
same "rounds survive an update" "$(cat "$DATA/profiles/smoke/rounds" 2>/dev/null)" "my rounds"
OUT=$(sh -c "$PLAIN -s -- --uninstall" 2>&1)
same "the published uninstall command succeeds" "$?" 0
check_not "the app is gone" test -e "$DATA/app"
check_not "the launcher is gone" test -e "$LAUNCHER"
same "the rounds are kept" "$(cat "$DATA/profiles/smoke/rounds" 2>/dev/null)" "my rounds"
OUT=$(sh -c "$PLAIN -s -- --purge" 2>&1)
same "the published purge command succeeds" "$?" 0
check_not "nothing of Petal's is left" test -e "$DATA"
same "the Flower folders are byte-for-byte unchanged" "$(flower_print)" "$BEFORE"

# ---------------------------------------------------------------------------------------------
section "When GitHub's file server cannot be reached (the mirror)"
# The installer names a second place to download from. Prove it: take a copy of the published
# installer, make raw.githubusercontent.com unreachable on this machine, and install.
MIRROR_REF=$(sed -n 's/^PETAL_REF="\(.*\)"$/\1/p' "$ROOT/install.sh")
TMPD=$(mktemp -d "${TMPDIR:-/tmp}/petal-smoke.XXXXXX")
n=0
until curl -fsSL --max-time 60 -o "$TMPD/mirror.html" "https://cdn.jsdelivr.net/gh/adhabnr-ux/FLOWER-ALTS@$MIRROR_REF/dist/petal.html"; do
	n=$((n + 1))
	[ "$n" -ge 8 ] && break
	sleep 10
done
same "the mirror serves the release, byte for byte" "$(sha "$TMPD/mirror.html" 2>/dev/null)" "$WANT_HTML"
if curl -fsSL -o "$TMPD/install.sh" "$RAW/$REF/install.sh" && sudo -n true 2>/dev/null; then
	printf '127.0.0.1 raw.githubusercontent.com # %s\n::1 raw.githubusercontent.com # %s\n' "$HOSTS_TAG" "$HOSTS_TAG" | sudo -n tee -a /etc/hosts >/dev/null
	if [ "$OS" = mac ]; then
		sudo -n dscacheutil -flushcache >/dev/null 2>&1
		sudo -n killall -HUP mDNSResponder >/dev/null 2>&1
		sleep 2
	fi
	check_not "GitHub's file server is unreachable for this test" curl -fsSL --max-time 20 -o /dev/null "$RAW/$REF/install.sh"
	# Name lookups were just reset, and for a few seconds afterwards any name can fail. Wait until
	# the mirror's can be looked up again, so that what follows tests the installer and not the reset.
	n=0
	until curl -fsSL --max-time 20 -o /dev/null "https://cdn.jsdelivr.net/gh/adhabnr-ux/FLOWER-ALTS@$MIRROR_REF/dist/petal.png" 2>/dev/null; do
		n=$((n + 1))
		[ "$n" -ge 10 ] && break
		sleep 3
	done
	OUT=$(sh "$TMPD/install.sh" 2>&1)
	RC=$?
	unblock_github
	same "the published installer still installs" "$RC" 0
	same "and what it installed is the verified release" "$(sha "$DATA/app/petal.html" 2>/dev/null)" "$WANT_HTML"
	[ "$RC" -eq 0 ] || printf '%s\n' "$OUT" | sed 's/^/        | /'
	# (The system's name lookups can take a few seconds to notice that the block is gone.)
	n=0
	until curl -fsSL --max-time 30 -o /dev/null "$RAW/$REF/install.sh" 2>/dev/null; do
		n=$((n + 1))
		[ "$n" -ge 20 ] && break
		sleep 3
	done
	check "GitHub's file server is reachable again" curl -fsSL --max-time 60 -o /dev/null "$RAW/$REF/install.sh"
	OUT=$(sh "$TMPD/install.sh" --purge 2>&1)
	same "and it uninstalls cleanly" "$?" 0
	check_not "nothing of Petal's is left" test -e "$DATA"
else
	printf '  skip  cannot change name lookups on this machine, so only the mirror itself was checked\n'
fi
rm -rf "$TMPD"
same "the Flower folders are byte-for-byte unchanged" "$(flower_print)" "$BEFORE"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
