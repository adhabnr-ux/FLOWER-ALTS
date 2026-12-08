# How Petal is put together

Petal is a few thousand lines of plain JavaScript and one stylesheet, with no framework and no
runtime dependencies. `build/build.mjs` joins them into a single HTML file. That one file is all
three editions: the installer puts it on disk and gives it a launcher, the web edition serves it
with a service worker and a manifest, and the portable edition is the file itself.

## Layers

| Layer | Modules (`src/js`) | Notes |
| --- | --- | --- |
| Engine, no DOM | `model`, `commands`, `analysis`, `formats`, `shorthand`, `timers`, `codec`, `flower`, `importer`, `exporters`, `storage`, `util` | Runs in Node as well as the browser, which is how the unit tests exercise it |
| Screen | `dom`, `ui`, `grid`, `editor`, `library`, `dialogs`, `palette`, `timerview` | Builds elements through one helper, `h()`; never from HTML strings |
| Glue | `app`, `actions`, `settings`, `sample`, `selftest`, `main` | `actions` is the single command list behind the toolbar, menus, palette, shortcut help and key handler |

### The round

A round is one plain object: `{ id, title, meta, notes, flows: [ids], nodes: { id: node }, rev }`.
Every node is either a flow (`kind: 'flow'`, with its column names) or a cell (`kind: 'cell'`),
and holds its parent and its children's ids. A response is a child of the argument it answers,
so a cell's depth is its column. That one tree gives the grid, "unanswered" (a cell with no
child in a column that has a next speech), folding, and every export.

All edits go through `Doc.apply(ops)` with five primitive operations (insert, delete, set, move,
and one for the round's own details). Each returns its inverse, which is the whole of undo and
redo. `sanitizeRound` rebuilds a round
from untrusted input, dropping anything that is not well formed and enforcing the size limits.

### Storage

`storage.js` talks to one of three backends with the same small interface: IndexedDB, then
localStorage where IndexedDB is unavailable, then memory (with a visible warning). A save is one
transaction that reads the stored revision and writes only if it is the one this window started
from; otherwise the other window's version is filed in the round's history rather than
overwritten. Windows tell each other about saves over a `BroadcastChannel`.

Around that: autosave shortly after typing stops, a draft written synchronously when the window
is hidden or closed and recovered at the next start, up to 40 history versions per round, and a
trash that empties after 30 days.

### The grid

`grid.js` draws the tree as nested rows, so an argument and its responses stay aligned without
measuring anything. It applies each change from `Doc` to the existing elements instead of
redrawing, which keeps typing fast in large rounds (the browser tests open a 1,500-cell round
and time a keystroke).

## The build

`build/build.mjs` reads the modules in dependency order, wraps each one, checks that every
imported name exists, and writes one HTML file containing one `<script>` and one `<style>`. It
then computes their SHA-256 hashes and writes the content security policy into the page, so the
policy names exactly the code that shipped. The build id is a hash of the sources: the same
sources always give the same bytes, and `npm run check` rebuilds and compares.

Outputs, all in `dist/`:

- `petal.html`: the app.
- `site/`: the web edition (the same HTML as `index.html`, plus the service worker, manifest and
  icons).
- `petal.icns`, `petal.ico`, `petal.png`: launcher icons for the three systems.
- `SHA256SUMS`.

## The installed app

The installers download nothing but `petal.html` and an icon. What starts it differs by system:

- **Mac:** `~/Applications/Petal.app` is an AppleScript applet that `install.sh` has macOS build
  on the spot (`osacompile`), then signs ad hoc. Its one line runs the launcher script kept in
  `Contents/Resources/petal`. The applet exists because the app's program has to be a real
  program: macOS takes a bare script for an Intel one and starts it under Rosetta on Apple
  Silicon (CI records this on every run), and without Rosetta it would not start at all. The
  launcher also re-runs itself natively if it ever finds itself translated.
- **Linux:** the same launcher script, as `~/.local/bin/petal`, with a menu entry.
- **Windows:** shortcuts that start the browser directly; there is no launcher program.

On every system Petal's window is the browser's app mode (`--app=file://…`) with a profile
folder of its own, so rounds are kept apart from ordinary browsing and from Flower.

## Tests

- `tests/unit`: the engine in plain Node: every editing command, undo, the storage layer on all
  three backends including simultaneous saves, Flower import and export against real fixture
  files, every export format, share codes, and that the documentation matches the code.
- `tests/e2e`: the built file in a real browser over `file://` and `http://`: the keyboard
  model, saving and recovery, import and export, two windows, offline use, the security policy,
  a phone-sized window, a large round.
- `tests/installer`: both installers end to end in throwaway user folders, each with a pretend
  Flower install that must come through unchanged; and `smoke` scripts that run the published
  commands for real on CI machines.

`petal.html#selftest` runs a set of checks inside the page and reports the result on the `<html>`
element. The installers use it, through a headless browser, to confirm that the copy they just
installed works on that computer.
