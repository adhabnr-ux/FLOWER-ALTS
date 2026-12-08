# Using Petal

A short tour. Every key below is written for Windows, Linux and ChromeOS; on a Mac read `Ctrl` as
`⌘` and `Alt` as `⌥` (the full table for both is in [reference.md](reference.md)).

## Your first round

1. Open Petal. The first page lists your rounds. Pick your event in the format box (Policy,
   Public Forum, Lincoln-Douglas and nine more) and press **New round**, or `Alt+R`.
2. Press one of the **+** buttons in the sidebar (for example **+ aff**) to add a flow. Type its
   name and press Enter: you are in the first cell.
3. Flow:
   - `Enter` moves to the next argument, and makes a new one at the end.
   - `Shift+Enter` responds to the argument you are on, in the next speech's column.
   - `Tab` and the arrow keys move around. `←` goes to the argument being answered, `→` to its
     first response. `Home` and `End` go to the ends of the line you are typing, on a Mac too.
   - `Ctrl+E` extends an argument through the next speech with an arrow.
   - `Ctrl+B` bold, `Ctrl+Shift+X` cross out, `Alt+1` `Alt+2` `Alt+3` highlight, `Alt+0` clear.
4. That is all there is to saving: the bottom of the window says **Saved on this device** a
   moment after you stop typing. `Ctrl+S` saves at once if you like to be sure.

Not sure where something is? `Ctrl+K` opens the command palette. Type a few letters ("exp",
"dark", "trash") and press Enter. `Ctrl+/` lists every shortcut. **Open a sample round** on the
first page gives you something to poke at.

## During a round

- **Timers** sit at the bottom of the sidebar: the speech timer knows your format's speeches and
  times, and each side has a prep clock. `Alt+T` starts and pauses the speech, `Alt+Shift+T`
  moves to the next speech. The window title shows the time left, and it beeps at zero.
- **Unanswered** (`Ctrl+Shift+U`) marks every argument that has no response in the next speech;
  `Alt+U` jumps to the next one. The count is always in the bottom corner.
- **Notes** (`Ctrl+J`) opens a side panel for anything that is not on the flow.
- **Fold** (`Ctrl+L`) hides the responses under an argument you are done with.
- **Find** (`Ctrl+F`) searches the whole round.
- **Undo** (`Ctrl+Z`) and redo (`Ctrl+Shift+Z`) go back as far as you like.
- Move an argument with `Alt+↑` / `Alt+↓`; copy, cut and paste one with all its responses using
  `Alt+C`, `Alt+X`, `Alt+V`.
- **Round details** (`Ctrl+I`): tournament, round, side, opponent, judge and result. The first
  page searches and sorts on these.

## Speeches and columns

Each flow starts with your format's speeches. **Edit speeches** (in the flow's `⋯` menu, or the
command palette) renames, adds or removes columns on that flow, and switches a Public Forum flow
to "second team speaks first".

## After the round

- **Export** (`Ctrl+Shift+E`): an Excel workbook with the colours and formatting, CSV, Markdown,
  plain text, a copy that pastes into Google Sheets, or print / save as PDF. Also a Petal file
  (everything, for another computer) and a Flower file.
- **Share**: turns the round into a code (and, on the web edition, a link) that contains the
  whole round. Send it any way you like; the other person uses **Import**. Nothing is uploaded.
- **History** (`Ctrl+Shift+H`): Petal keeps earlier versions of each round as you work. Open one
  to look, or restore it; the version you replace is kept too.
- **Trash**: a deleted round stays in the trash for 30 days.

## Coming from Flower

Petal does not read or change Flower's saved flows. To copy one over, open it in Flower, use
Flower's **download** button to save a `.json` file, then in Petal press **Import** and choose
the file, or drag the file onto Petal's window. Flower's settings file imports the same way.
**Export > Flower file** goes the other direction.

Settings has two switches for Flower habits: *Enter always makes a new cell*, and how the arrow
keys behave in a cell with several lines.

## Backups, and moving to another computer

Rounds live on the computer, in the place Petal was opened from (the installed app, the web
edition in one browser, or one copy of the single file). They do not sync.

- **`⋯` > Back up everything** on the first page saves one file with every round.
- **`⋯` > Restore a backup** (or Import) on the other computer brings them in. Nothing
  already there is overwritten: a round that is already present is skipped, and one that has
  changed since comes in as a copy.

Do this before clearing a browser's data, and before leaving a school computer you may not get
back to.

## If something looks wrong

- **"Not saved: storage is unavailable"**: the browser is refusing to store anything (some
  private or guest modes do this). Export the round before closing the window, and open Petal in
  a normal window.
- **A round looks old**: open **History**; the newest version is at the top. If the same round
  was open in two windows, the other window's version is there too.
- **The same round in two windows**: each window shows what the other saves, at the latest when
  you come back to it. If both had unsaved changes, the one saved last is kept, a notice says
  so, and the other is in History under "Saved from another window".
- **On a Mac, a question about your browser appears instead of Petal** ("Google Chrome is an app
  downloaded from the Internet. Are you sure you want to open it?"): that is macOS asking about
  the browser Petal's window opens in, because that browser has never been opened on this Mac.
  Choose **Open**. It asks once.
- **The installed app will not open**: run the install command again. It repairs the app and
  leaves your rounds alone. If it still will not open, the one-line file `last-start` in
  Petal's folder says when it last tried and in which browser; include it when you report it.
- Anything else: <https://github.com/adhabnr-ux/FLOWER-ALTS/issues>.
