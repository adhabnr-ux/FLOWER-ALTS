# Changelog

## 1.0.2 (2026-12-08)

More fixes from real machines: Apple Silicon Macs, and Firefox.

- **Macs with Apple chips.** The Petal app is now built around Apple's own app program (a tiny
  AppleScript applet, made on your Mac by macOS itself) instead of a bare script. macOS takes a
  bare script for an Intel program and starts it under Rosetta, where the browser took minutes
  to appear, and on a Mac without Rosetta it would not have opened at all. The launcher also
  moves itself out of Rosetta if it is ever started there (for example from a Terminal that is
  set to use Rosetta). Running the install command again is all an existing install needs.
- **The same round in two windows.** When a window that is behind another one follows a change,
  the caret now really stays where it was. (A browser blurs the cell of a window that goes to
  the background; Petal used to take that as "no caret to keep".)
- **Notes being typed** are never replaced by a change from another window. Notes reach the
  round a moment after they are typed, and a change arriving in exactly that moment could
  replace them.
- **The title box** follows a rename made in another window even while the caret is in it, and
  leaves a title that is half typed alone.
- The launcher notes its latest start (time, browser) in one line in Petal's folder, to help
  when something needs looking into. It is overwritten each time and never sent anywhere.
- **Installers.** A download that does not get through is tried again, twice, after a short
  wait, instead of the install stopping at the first network hiccup. (A file that arrives but
  fails its checksum is still refused at once.) If it never gets through, the message now
  includes what the last attempt reported. On Mac and Linux, a failed install on a brand-new
  account also takes away the empty folders it had made on the way.
- **The check after an install** (Mac and Linux) can no longer hold an install up. On one test
  Mac, Chrome printed the result the first time it was ever run there and then never ended. The
  check now takes the result as soon as it is printed; a browser that is still open a few
  seconds later is asked to stop and, if it does not, stopped outright. One that prints nothing
  within 45 seconds is stopped the same way, and the installer says the check was skipped.
- **Mac installer.** If the browser Petal will use has never been opened on that Mac, the
  installer says that macOS may ask once whether to open it. (That question, on a test Mac
  whose Chrome nobody had ever opened, is what made Petal look as if it would not start.)

## 1.0.1 (2026-12-08)

Fixes found by running 1.0.0 on real Macs, Windows PCs and Linux machines, in three browser
engines.

- **Home and End on a Mac.** In a cell they now go to the start and end of the line, with Shift
  to select, as on every other computer. (Safari scrolls the page on those keys and leaves the
  caret where it was.)
- **The same round in two windows.** A window left in the background now also catches up when
  you come back to it, so nothing depends on the browser having delivered the other window's
  message. Catching up keeps the caret where it was instead of moving it to the first cell, and
  the window's title follows a renamed round. The list of rounds catches up the same way.
- **Windows installer.** Downloads are verified with Windows' own `certutil` when PowerShell's
  `Get-FileHash` is unavailable (Windows PowerShell started from PowerShell 7, some locked-down
  sessions). If no checksum can be computed at all, nothing is installed.
- **Linux installer.** Leaves nothing in the home folder except Petal's own files: no menu
  cache, and the browser that runs Petal's built-in checks gets a throwaway home of its own.
- **Mac launcher.** The window that reports a problem closes by itself after two minutes.

## 1.0.0 (2026-12-08)

First release.

- The app: flows with speeches as columns, the Flower-style keyboard model, bold, cross-out,
  three highlight colours, extensions, folding, unlimited undo and redo, notes, find, unanswered
  arguments, round details, twelve debate formats with speech and prep timers, shorthand, light
  and dark themes, a command palette.
- Your rounds: automatic saving, a library with search and sorting, version history, a 30-day
  trash, full backups, safe handling of the same round open in two windows.
- In and out: opens Flower's current and original file formats and Flower settings; exports
  Petal and Flower files, Excel, CSV, Markdown, plain text, copy-for-spreadsheets, print / PDF;
  share codes and links that contain the round.
- Three editions from one 300 KB file: installed app (macOS, Windows, Linux), web edition that
  works offline, and a single portable HTML file.
- Installers for macOS, Linux and Windows that need no administrator rights, verify SHA-256
  checksums, and never touch Flower.
