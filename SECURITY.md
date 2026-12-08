# Security

Petal is built so that a school or a family can let it onto a computer without having to trust
it with anything. This page says what it promises, how each promise is enforced, and how you can
check for yourself.

## What Petal promises

### 1. Nothing you write leaves your computer

Petal is one HTML file with no server behind it. The file carries a content security policy that
the browser enforces:

```
default-src 'none'; script-src 'sha256-…'; style-src 'sha256-…'; img-src data: blob:;
connect-src 'none'; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-src 'none';
base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types petal
```

- `connect-src 'none'` forbids every network connection a page can make: fetch, XMLHttpRequest,
  WebSocket, EventSource, beacons.
- `script-src` and `style-src` allow exactly one script and one stylesheet, the ones inside the
  file, identified by their SHA-256. Anything injected does not match and does not run. `eval`
  is not allowed.
- Images can only come from inside the page, frames and plugins are off, and forms cannot post.
- There are no dependencies, no analytics, no fonts from elsewhere, no accounts and no telemetry.

The browser tests (`tests/e2e/web.test.mjs`) attempt each of these from inside the running page
(fetch, beacon, WebSocket, an outside image, script, frame, inline script and `eval`) and fail
the build if any attempt succeeds or any request reaches the network.

A **share code or link** contains the round itself, compressed. Making one sends nothing: it is
text on your clipboard, and it goes only where you paste it. Anyone who has the code can read
that round, so treat it like the round.

### 2. Files you open cannot take over the app

Imported files, share codes and backups are untrusted input. They are parsed as data, validated
field by field (unknown fields are dropped, sizes and nesting are capped), and their text only
ever reaches the screen as text. Petal never builds HTML from strings: the page requires Trusted
Types, so the browser itself refuses `innerHTML` and its relatives. Spreadsheet exports
neutralise cells that start with `=`, `+`, `-` or `@` so a flow cannot smuggle a formula into
Excel or Sheets.

### 3. The installer installs exactly the published file, and nothing else

- It downloads over HTTPS only, from this repository at an exact commit (with jsDelivr's mirror
  of the same commit as a fallback), and checks each file against a SHA-256 written in the
  installer. A file that does not match is deleted and nothing is installed. If a computer has
  no working way to compute a SHA-256 at all, nothing is installed either: an unchecked file is
  never put in place. A download that does not get through at all is tried again, twice, from
  the same two places and with the same check.
- Everything is downloaded and verified in a temporary folder first. Only then is anything put
  in place, so a failed or interrupted install leaves your computer as it was.
- The whole script is wrapped so that a download of the *installer* that is cut off part-way
  runs nothing.
- It needs no administrator rights (and on Mac and Linux refuses to run as root). It writes only to Petal's own
  folders in your user account (listed in the README), starts no background process, and
  changes no system setting.
- The launcher starts your existing browser with a file address and a profile folder of Petal's
  own. It passes no option that weakens the browser (nothing like `--no-sandbox` or
  `--disable-web-security`); the installer tests reject any such option.
- No program is downloaded, on any system. On a Mac the app in `~/Applications` is a tiny
  AppleScript applet that macOS's own `osacompile` builds on your Mac around Apple's own app
  program; its one line starts the launcher script inside the app (you can read it with
  `osadecompile ~/Applications/Petal.app/Contents/Resources/Scripts/main.scpt`). It is signed
  for your Mac only ("ad hoc"), with no certificate. It runs natively on Apple Silicon and
  Intel, so nothing is started under Rosetta.
- The launcher keeps one line about its latest start (the time, the browser used) in Petal's
  folder, in a file named `last-start`, to help when something needs looking into. It is
  overwritten at each start, removed by the uninstall, and never sent anywhere.

### 4. Flower is never touched

Petal's folders and names are different from Flower's, the installers additionally refuse any
path that belongs to Flower, and the installer tests plant a pretend Flower install and require
it to be byte-for-byte unchanged after every operation, including failed ones.

## Check it yourself

- **Read the installer before running it.** Open `install.sh` or `install.ps1` in this
  repository; each is a few hundred commented lines.
- **Check an install:** `curl -fsSL …/install.sh | sh -s -- --check`, or on Windows
  `$env:PETAL_ACTION='check'; irm …/install.ps1 | iex`. It compares the installed file with the
  release's checksum.
- **Check the file by hand:** `dist/SHA256SUMS` lists the checksum of every released file.
  `shasum -a 256 petal.html` (Mac), `sha256sum petal.html` (Linux) or
  `Get-FileHash petal.html` or `certutil -hashfile petal.html SHA256` (Windows) must print the
  same value.
- **Rebuild it:** `npm ci && npm run build && npm run check`. The build is deterministic, so
  your `dist/petal.html` is identical to the published one.
- **Watch it:** open your browser's developer tools on the Network tab while using Petal. After
  the page itself has loaded, the list stays empty.

## What Petal does not protect against

- Someone who can use your computer account can open Petal and read your rounds. Rounds are
  stored unencrypted, like any document on the computer.
- On a shared computer, the web edition and the single file keep rounds in the browser profile
  you used. Use **Back up everything** and then clear the site's data, or uninstall with
  `--purge`, before handing the computer on.
- Piping a download into a shell (`curl … | sh`, `irm … | iex`) trusts the server the script
  comes from, here GitHub. That is why the installers are small enough to read and why what they
  install is pinned to checksums; if you prefer, download the script, read it, then run it.

## Reporting a problem

Please report security problems privately through **Security > Report a vulnerability** on the
repository page (GitHub's private reporting), or open an issue that says only that you have
something to report. Other bugs: <https://github.com/adhabnr-ux/FLOWER-ALTS/issues>.
