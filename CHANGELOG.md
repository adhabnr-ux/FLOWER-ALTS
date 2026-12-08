# Changelog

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
