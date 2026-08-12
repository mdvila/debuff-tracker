# Debuff Tracker

A desktop board for tracking stacking status effects across characters during a game.

```
⠿ [18] Norma   [−] (Rupture) 5 [+]   [−] (Bleed) 1 [+]     +  ⊘ ▲ ▼ ⚓ ×
⠿ [ 7] Sofia   [−] (Sinking) 4 [+]   [−] (Poise)  9 [+]    +  ⊘ ▲ ▼ ⚓ ×
```

## Running it

```sh
npm install
npm run fetch-icons     # one time — downloads the icon sets
npm start
```

## Using it

**Board (left)**

- **+ Add character** adds a row. Click the name to rename it; it saves as you type.
- The box left of the name is **initiative**. Leave it blank if you don't use one.
- **Sort by init** in the header reorders every character by that number. The arrow on the
  button shows what the next click will do — `↓` highest first, `↑` lowest first — and it
  flips each time, so one button covers both conventions. Blank initiatives always sink to
  the bottom either way. Sorting is manual, so numbers can be typed without rows jumping around.
- Move a character with the **▲ ▼** buttons, or drag the **⠿** grip on the far left. The
  grip is a separate handle so row dragging never collides with editing a name or
  rearranging chips.
- The row's **+** button attaches a status. The picker is searchable — just start typing.
  A new status arrives at **1**: if it's on the board, the character has at least one stack of it.
- Each status is a chip: **−**, icon, number, **+**, and **×** to remove it. Values stop at 0.
- **Click the number to type into it** rather than clicking **+** twelve times. A plain number
  replaces the value, `+5` adds five, `-3` subtracts three; subtracting past zero stops at 0.
  **Enter** commits, **Esc** cancels, and anything that isn't a number is ignored.
- **⊘** on the row drops every status from that character. **Clear statuses** in the header does
  the same for the whole board, after a confirmation. Names, order, initiative and the legend all
  survive either one. Both buttons go grey when there is nothing to clear.
- **⚓ Anchor** at the end of the row locks the symbols in place. This is the default, so
  the constant clicking of **+**/**−** during play can never knock them out of order.
  Click the anchor to **unanchor**: the row turns dashed and the chips can be dragged
  left and right to rearrange them. A chip can only move within its own row.
  Click the anchor again to lock it.

**Side panel (right)**

- **Legend** — pick a symbol and write what it means in this game. That text then labels
  the symbol everywhere: hover a chip to see it, and the picker opens on a **Legend** tab
  listing the symbols in play by their meaning rather than by filename.
- **Saved lists** — type a name and hit **Save** to store the current legend. Load it back
  in any session. Saving over an existing name asks first.
- **Icons** — **Import icon…** copies any PNG/SVG/JPG/WebP into your library, so it survives
  the original file being moved or deleted. **Data folder** opens where the board and your
  imported icons live.

Everything saves automatically. There is no save button.

## Icons

`npm run fetch-icons` populates `assets/icons/`:

- **`limbus/`** — 557 status icons from the [Limbus Company Wiki](https://limbuscompany.wiki.gg),
  pulled from every image on its Status Effects article. These are Project Moon's assets,
  kept locally for personal use. See `assets/icons/ATTRIBUTION.md`.
- **`tabletop/`** — 28 generic condition symbols from [game-icons.net](https://game-icons.net),
  CC BY 3.0. Rendered inverted so the black-on-transparent SVGs read on the dark theme.

Re-running the script skips files already downloaded; pass `--force` to refetch.
Anything you import through the app goes to your user-data folder instead and is never
touched by the script.

## Where your data lives

`%APPDATA%\debuff-tracker\` (the **Data folder** button opens it):

- `data.json` — characters, chips, values, anchor states, legend, saved lists.
  Written via a temp file and rename, so an interrupted write can't corrupt the board.
- `icons/` — icons you imported.

Back up or move that folder to carry a board between machines.

## Standalone .exe

```sh
npm run dist
```

Produces two things in `dist/`, both needing nothing installed to run:

| | What it is | Notes |
|---|---|---|
| `DebuffTracker.exe` | **76 MB single file** | Copy it anywhere and double-click. Self-extracts to `%TEMP%\DebuffTracker` on first launch and reuses that, so only the first start is slow. |
| `win-unpacked\` | 272 MB folder | `Debuff Tracker.exe` inside starts instantly. Use this if you'd rather keep a folder than wait on extraction. |

Both read and write the same board as `npm start` — `%APPDATA%\debuff-tracker\`. The
data folder name is pinned in `main.js` (`app.setName`) so the packaged app and a dev
run can't drift onto separate boards.

The exe is **unsigned**, so SmartScreen will warn the first time: *More info →
Run anyway*. Signing needs a paid code-signing certificate.

`npm run dist` regenerates `build/icon.ico` first — the icon is drawn procedurally by
`tools/make-icon.mjs`, no image editor needed. Change the colours or shape there.

## Development

```sh
npm run selftest        # drives the real UI end to end, exits non-zero on failure
```

The self-test builds the example board, exercises the counters, typing values into a chip,
the anchor lock, chip reordering, cross-row rejection, the legend, saved lists, a full reload
from disk, and clearing a row and the whole board. It runs against a throwaway data folder and
never touches your real board.

Layout: `main.js` (window, `icon://` protocol, IPC), `preload.js` (the only renderer bridge),
`renderer/` (`app.js` state and rendering, `store.js` debounced persistence).
The renderer has no Node access — `contextIsolation` on, `nodeIntegration` off.

### Troubleshooting

**`Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')`** — the
`ELECTRON_RUN_AS_NODE` environment variable is set, which makes Electron run as plain Node
with no GUI API. Some integrated terminals set it. Clear it first:

```sh
env -u ELECTRON_RUN_AS_NODE npm start      # bash
$env:ELECTRON_RUN_AS_NODE=$null; npm start # powershell
```

**Picker says "No icons found"** — run `npm run fetch-icons`.

**`npm run dist` fails with `Cannot create symbolic link ... libcrypto.dylib`** —
electron-builder's code-signing bundle contains macOS symlinks, and Windows refuses to
create them without Developer Mode or an elevated shell. That bundle is only needed for
signing, which we don't do, so seed its cache by hand once, skipping the macOS folder:

```sh
CACHE="$LOCALAPPDATA/electron-builder/Cache/winCodeSign"
./node_modules/7zip-bin/win/x64/7za.exe x "$CACHE"/<id>.7z \
  -o"$CACHE/winCodeSign-2.6.0" '-xr!darwin' -y
```

`npm run dist` then finds `winCodeSign-2.6.0` already present and skips the download.
Enabling Windows Developer Mode fixes it permanently instead.