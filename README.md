# Debuff Tracker

A desktop board for tracking stacking status effects across characters during a game.

```
Norma   [−] (Rupture) 5 [+]   [−] (Bleed) 1 [+]     +  ⚓
Sofia   [−] (Sinking) 4 [+]   [−] (Poise) 9 [+]     +  ⚓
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
- The row's **+** button attaches a status. The picker is searchable — just start typing.
- Each status is a chip: **−**, icon, number, **+**, and **×** to remove it. Values stop at 0.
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

## Development

```sh
npm run selftest        # drives the real UI end to end, exits non-zero on failure
```

The self-test builds the example board, exercises the counters, the anchor lock, chip
reordering, cross-row rejection, the legend, saved lists, and a full reload from disk. It
runs against a throwaway data folder and never touches your real board.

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