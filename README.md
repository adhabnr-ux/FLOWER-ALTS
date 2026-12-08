# Petal

[![CI](https://github.com/adhabnr-ux/FLOWER-ALTS/actions/workflows/ci.yml/badge.svg)](https://github.com/adhabnr-ux/FLOWER-ALTS/actions/workflows/ci.yml)

A debate flowing app that is one small file. It opens in a second, works with no internet, keeps
every round on your own computer, and runs on a Mac, Windows, Linux, a Chromebook or a phone.

Petal is an alternative to [Flower](https://github.com/Ashwagandhae/debate-flow). It installs
**beside** Flower and never reads, changes or removes Flower or anything Flower has saved. It
opens Flower's files, and can save files Flower opens.

![Petal with a sample policy round open](docs/petal-light.png)

## Install

Paste this one line into a terminal. It is the same line on every computer:

```
echo "\" >$null; irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 | iex #" >/dev/null; curl -fsSL https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.sh | sh
```

- **Mac:** open **Terminal** (press `⌘ Space`, type `Terminal`, press Return), paste, press Return.
- **Windows:** right-click the Start button, choose **Terminal** (or **Windows PowerShell**), paste, press Enter.
- **Linux:** any terminal.

It finishes in a few seconds and puts **Petal** in Launchpad / the Start menu / your applications
menu. Run the same line again any time to update; your rounds are kept.

The line looks odd because it is written to be read by two different languages. A Mac or Linux
shell sees a harmless `echo` and then the `curl … | sh` part. PowerShell sees the `irm … | iex`
part and treats the rest as a comment. If you would rather use the plain command for your computer:

| Computer | Command |
| --- | --- |
| Mac, Linux | `curl -fsSL https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.sh \| sh` |
| Windows (PowerShell) | `irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 \| iex` |
| Windows (old Command Prompt, `cmd`) | `powershell -NoProfile -Command "irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 \| iex"` |

(The one-line version does not work in the old Command Prompt; use the last row there.)

### School and work computers, Chromebooks, iPads, phones

The installer needs no administrator password, so it works on most managed computers. Where
terminals are blocked, or there is no terminal at all, use Petal without installing anything:

1. **Web edition:** open <https://adhabnr-ux.github.io/FLOWER-ALTS/> in any browser. After the
   first visit it works offline, and the browser's **Install** / **Add to Home Screen** / **Add to
   Dock** option makes it an app. Nothing you write is sent anywhere; rounds stay in that browser.
2. **One file:** in the web edition open **About Petal** (in the `⋯` menu) and choose
   **download Petal as a single file**. Or save
   [`dist/petal.html`](dist/petal.html) from this page (the download button, or right-click >
   *Save link as*). Double-click `petal.html` to use it. It is the whole app: keep it in
   Downloads or on a USB stick, no internet needed.

All three are the same app. The only difference is where it opens from.

### What the installer does, and does not do

It downloads two files (Petal itself, about 300 KB, and its icon), checks each against a SHA-256
checksum written into the installer, puts them in Petal's own folder in your user account, and
adds a launcher that opens Petal in its own window using a browser you already have (Chrome,
Edge, Brave, Chromium or Vivaldi; without one of those it opens in your default browser).

On a Mac, the Petal app in `~/Applications` is put together on your Mac by macOS's own tools,
around Apple's own app program, so it runs natively on Apple Silicon and on Intel Macs alike
(no Rosetta needed, and no downloaded program).

It does **not** ask for a password or administrator rights, install a browser or anything else,
run in the background, change system settings, or collect anything. If a download is incomplete
or has been altered, it stops and changes nothing. You can read it first: [`install.sh`](install.sh)
and [`install.ps1`](install.ps1) are short and commented. More in [SECURITY.md](SECURITY.md).

## Petal does not touch Flower

Petal uses its own names for everything, and the installers additionally refuse to write to or
delete anything of Flower's. The tests plant a pretend Flower install and require it to be
byte-for-byte identical after every install, update, failed install, uninstall and purge.

| | Petal uses only | Flower's, never touched |
| --- | --- | --- |
| Mac | `~/Applications/Petal.app`<br>`~/Library/Application Support/PetalFlow` | `~/Applications/Flower.app`<br>`~/.flower-desktop`<br>`~/Library/Application Support/Flower` |
| Windows | `%LOCALAPPDATA%\PetalFlow`<br>a "Petal" shortcut in the Start menu and on the Desktop<br>a "Petal" entry in Settings > Apps | `%LOCALAPPDATA%\Programs\Flower`<br>`%LOCALAPPDATA%\FlowerDesktop`<br>`%APPDATA%\Flower`<br>the "Flower" shortcuts |
| Linux | `~/.local/share/petalflow`<br>`~/.local/bin/petal`<br>`~/.local/share/applications/petalflow.desktop` | `~/.local/share/flower-desktop`<br>`~/.local/bin/flower`<br>`~/.local/share/applications/flower-desktop.desktop`<br>`~/.config/Flower` |

Both apps can be installed and open at the same time.

## Bring your flows over from Flower

Your flows stay in Flower. Petal gets copies:

1. In Flower, open a flow and use its **download** button. That saves a `.json` file.
2. In Petal, press **Import** and choose that file (or drag it onto the window).

Importing only reads the file you chose. Petal understands Flower's current format and its older
one, keeps bold, cross-outs, extensions, empty cells and the notes, and can import a Flower
settings file too. To go the other way, **Export > Flower file** saves a file Flower's upload
button opens.

## How Petal compares with Flower

Measured against Flower's source as of November 2026 and its desktop build's own README.

| | Flower Desktop | Petal |
| --- | --- | --- |
| Getting it | Builds an Electron app on your computer: 2 to 5 minutes, about 1 GB free space while it builds, downloads from three sites | Downloads one 300 KB file and an icon: a few seconds |
| Size installed | About 250 MB (it carries its own copy of Chromium) | Under 1 MB, plus the small profile folder the browser keeps for Petal's window |
| Where it runs | macOS 12+, Windows 10/11, 64-bit Linux | Those, and anything else with a current browser: Chromebooks, iPads, phones |
| Without installing | No | Yes: the web edition, or the single file |
| How many rounds it keeps | The 20 most recent; saving a 21st deletes the oldest | No limit of its own (the browser's storage quota, typically gigabytes) |
| If you delete something by mistake | Gone | Trash keeps rounds for 30 days; History keeps up to 40 earlier versions of each round |
| Finding things | No search | Find inside a round; the library searches every round's text, notes, tournament, opponent and judge, and sorts by date, title or tournament |
| What a round records | Flows and notes | Also tournament, round, side, opponent, judge, result |
| Marking up | Bold, cross-out | Bold, cross-out, three highlight colours, fold a line of argument away |
| Dropped arguments | You look for them | **Unanswered** marks every argument with no response and jumps between them |
| Export | Flower JSON, Excel | Petal JSON, Flower JSON, Excel (side colours, bold, cross-outs, highlights), CSV, Markdown, plain text, copy-for-Sheets, print / PDF |
| Sending a round to someone | Live sharing between open windows | A share code or link that contains the round (nothing is uploaded) |
| Finding a command | Toolbar and shortcuts | Also a command palette (`Ctrl+K` / `⌘K`) and a searchable shortcut list |
| Formats with speech timers | Yes | Yes, twelve formats ([list](docs/reference.md#debate-formats)) |
| Network | Offline, apart from live sharing | None at all: the page's security policy forbids every connection |

What Flower does that Petal does not:

- **Live sharing.** Flower can link two open copies so a partner sees your flow as you type.
  Petal has no live link; it shares a finished round as a code, link or file.
- **A fully separate app.** Flower Desktop is its own program with its own Dock / taskbar icon.
  Petal's window is a browser window in "app" mode: it has no tabs or address bar and its own
  profile, but the Dock or taskbar may show the browser's icon while it is open.
- **Custom colours.** Flower lets you pick your own colours and font weights. Petal has light
  and dark themes, text size, compact rows and fit-to-window.

Petal's keys follow Flower's (Enter, Shift+Enter, Tab, the arrow keys, bold, cross-out, extend,
new flows), so flowing feels the same. Petal also copes with the same round open in two
windows: a change shows up in the other one, and a clash is kept in History instead of lost.

## Using Petal

- [docs/guide.md](docs/guide.md): a short guide, from the first round to backups.
- [docs/reference.md](docs/reference.md): every keyboard shortcut, format and shorthand.
- In the app: `Ctrl+/` (`⌘/`) lists the shortcuts, `Ctrl+K` (`⌘K`) finds any command.

## Your rounds

Rounds are saved automatically, on your computer only, by the browser that shows Petal:

| Edition | Where rounds live |
| --- | --- |
| Installed, Mac | `~/Library/Application Support/PetalFlow/profiles` |
| Installed, Windows | `%LOCALAPPDATA%\PetalFlow\profiles` |
| Installed, Linux | `~/.local/share/petalflow/profiles` |
| Web edition, single file | That browser's storage for the page |

Each place has its own set of rounds, and nothing syncs between computers. To move rounds or
keep a copy, use **`⋯` > Back up everything** (one file with every round) and **Restore a backup** on the
other side.

For the web edition and the single file, clearing the browser's site data deletes the rounds,
and Safari may clear a site you have not opened for a week unless you add it to the Dock or
Home Screen. Back up now and then. The installed app is not affected by either: its rounds are
in Petal's own folder, apart from your normal browsing.

## Update and uninstall

**Update:** run the install line again.

**Uninstall** (your rounds are kept, in case you come back):

| Computer | Command |
| --- | --- |
| Mac, Linux | `curl -fsSL https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.sh \| sh -s -- --uninstall` |
| Windows | **Settings > Apps > Petal > Uninstall**, or<br>`$env:PETAL_ACTION='uninstall'; irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 \| iex` |

**Erase everything, rounds included:** use `--purge` in place of `--uninstall` (Mac, Linux), or
`'purge'` in place of `'uninstall'` (Windows).

**Check an install** against the published release: `--check`, or `'check'`.

Options for the installers (set before the command): `PETAL_BROWSER` (path of the browser to
use), `PETAL_OPEN=1` (open Petal when the install finishes), and on Windows `PETAL_NO_DESKTOP=1`
(no Desktop shortcut).

## Security and privacy, in short

- Petal makes **no network requests**. Its content security policy sets `connect-src 'none'`
  and allows only the one script and one stylesheet inside the file, by hash. The tests try to
  fetch, beacon, open sockets, load images, frames and scripts from outside, and require every
  attempt to fail.
- No accounts, no analytics, no telemetry, no third-party code: Petal has zero dependencies.
- Files you import are treated as untrusted: they are validated and can only ever become text.
- The installers verify SHA-256 checksums of what they download, pinned to an exact commit, need
  no administrator rights, and use no option that weakens the browser's security.

Details, and how to report a problem: [SECURITY.md](SECURITY.md).

## For developers

Requirements: Node 22 or newer. There are no runtime dependencies; Playwright is used for the
browser tests only.

```
npm ci
npm run build            # src/ -> dist/petal.html (one file) and dist/site (web edition)
npm run test:unit        # the engine, storage, import/export, docs: plain Node
npm run test:e2e         # the real built file in a real browser (PETAL_BROWSER=chromium|firefox|webkit)
npm run test:installer   # install.sh in throwaway home folders (macOS, Linux)
npm run check            # dist/, docs/reference.md and the installers' pins are all current
```

On Windows the installer tests are `tests\installer\test-install.ps1`.

| Path | What it is |
| --- | --- |
| `src/js`, `src/css` | The app: plain ES modules and one stylesheet, no framework |
| `build/build.mjs` | Bundles everything into one HTML file with a hash-based content security policy |
| `dist/` | The built release the installers download (committed, checksummed in `dist/SHA256SUMS`) |
| `install.sh`, `install.ps1` | The installers |
| `tests/unit`, `tests/e2e`, `tests/installer` | Tests |
| `docs/` | Guide, generated reference, architecture notes |

CI runs all of it on Linux, macOS and Windows, in Chromium, Firefox and WebKit, and then runs the
published install commands for real on each system. See [docs/architecture.md](docs/architecture.md)
for how the app is put together and [docs/releasing.md](docs/releasing.md) for how a release is
pinned.

## Licence and credit

Petal is free software under the [GNU General Public License v3](LICENSE).

It is an independent app, inspired by and file-compatible with
[Flower](https://github.com/Ashwagandhae/debate-flow) by Ashwagandhae (GPL-3.0), and not
affiliated with it. One test fixture is a file from Flower's repository; see
[tests/fixtures/README.md](tests/fixtures/README.md).
