# Wildline

*Learn the lines. Lose the script.*

A browser-based screenplay rehearsal app. Write a scene, record the other characters' lines, then rehearse: the app plays each reader line and listens for you to say yours before moving on.

Everything runs locally in the browser. Scripts and recordings are stored in IndexedDB. There is no server and no build step.

## Running

Open `index.html` in a modern browser (Chrome, Edge, Safari or Firefox). Opening it straight from disk works.

The microphone only works on `file://` or `http://localhost`. If you host the app anywhere else, serve it over HTTPS.

**GitHub Pages:** `.github/workflows/pages.yml` deploys `main` on every push, once `npm run check` passes. Pull requests run the same check. The speech runtimes and models aren't in git, so the workflow downloads and verifies them with `speech-lab/setup.py` before publishing. In the repository's Settings > Pages, set Source to "GitHub Actions".

## Voice detection in play mode

Voice detection decides when you've finished a line. Set the default in **Settings → Voice detection**, or change it from the **voice detection** menu in the play bar (next to the settings button; it shows the current mode, and is icon-only on phones). Both change the same setting, which is saved for this device, not per script. Only the chosen engine is downloaded, and it starts loading when you open the teleprompter.

- **Vosk** (the default) or **Sherpa-ONNX** listens to the words and moves on as soon as it hears the last words of your line (the **cue**). **Cue**, in the play bar menu, sets how many words that is (default 2). Vosk is told the words of each line before you say it, so it can pick them out of muffled or quiet speech; the cue then has to stay heard for 0.4 seconds, because Vosk also guesses ahead. Names Vosk doesn't know are left out of the cue. These engines need the one-time `python3 speech-lab/setup.py` and the app served over HTTP (for example `python3 speech-lab/serve.py`). If an engine can't load, play mode says so and uses VAD.
- **VAD** (voice activity detection) needs no setup. Your line ends after a short pause; `(then)` or `(beat)` inside a line marks a pause with more to come.
- **VAD override** (Settings → Voice detection, on by default): with a speech engine, lines shorter than the cue finish on a pause instead.
- **Per-line VAD:** the **VAD** pill next to your character name on the teleprompter makes that line always finish on a pause.

**Auto-trim recordings** (Settings → Audio, on by default) skips silence at the start and end of reader recordings during rehearsal.

The engines are loaded on demand from `speech-lab/js/rehearsal-engine.js`, the same code the Tests lab benchmarks.

## Tests

**Tests**, at the top of the sidebar, has three tabs.

- **Storage** checks whether a test recording survives closing and reopening the same browser or Home Screen app. It reports the sample, a local storage marker, and the count and size of saved reader recordings. The sample stays on the device in a separate IndexedDB database.
- **Audio** opens the Speech Recognition Lab (`speech-lab/`) to benchmark offline speech engines for cue detection. It needs the one-time `python3 speech-lab/setup.py`. See `speech-lab/README.md`.
- **Import** opens the script import test view, which shows the parsed blocks and confidence scores for a PDF, Fountain, or Final Draft file.

Audio and Import need the local server. Run `python3 speech-lab/serve.py` and open `http://localhost:8000/`. The local server disables caching so the browser loads the latest edits.

## Script import (first pass)

`script-import/` turns a screenplay PDF, Fountain or Final Draft file into typed blocks
(scene heading, action, character, parenthetical, dialogue, transition) with a confidence for each,
entirely on the device. Choose **Import** at the top of the sidebar and pick a file. An import pane opens:
name the script, choose who you play (**You**, preselected with a best guess), and review the blocks. You can retype, confirm or delete any of
them. **Import** creates the script and opens it; exiting asks first. It needs a local server like Tests
(`python3 speech-lab/serve.py`). The browser debug view is under **Tests → Import**. Tests:
`node script-import/tests/run.js`. Details and known limitations: [script-import/README.md](script-import/README.md).

## Main menu on phones

Under 768px a bottom bar replaces the sidebar's buttons: **Scripts** (the script list), **Add** (**New script** and **Import**), **Search** and **Settings**. **Tests** is at the end of Settings. The bar hides while the keyboard is open or a block is being edited.

## Settings

**Settings** sits under Tests at the top of the sidebar. Choices are saved in this browser (`localStorage`).

- **General**
  - **Theme:** a dropdown with System, Light or Dark. System follows the device and updates when it changes.
  - **Microphone:** the microphone's status with **Connect** / **Release**. The microphone uses the browser's default processing (echo cancellation, noise suppression and automatic gain control all on).
- **Install:** installs the app to open in its own window. In Chrome and Edge, an **Install** button shows the browser's install prompt. Safari (iPhone: Share > Add to Home Screen; Mac: File > Add to Dock) and other browsers get instructions instead, and an installed app says so.
- **Storage:** whether this browser has agreed to keep the app's data, and how much it uses. On iPhone, Safari clears a site's data after 7 days without a visit, so add the app to the home screen (Share > Add to Home Screen) and open it from there. The home-screen app has its own storage, separate from the Safari tab. `manifest.webmanifest` and `icons/` make it installable.

The microphone is released when you stop a reader recording, and in play mode when a scene ends or you press Stop.

## Project structure

```
index.html              Markup only; links the stylesheets and scripts below
css/
  tokens.css            Design tokens: shadcn preset b0 plus app tokens (page colour, hover grey, layout sizes)
  base.css              Element resets, inputs, icon sizing, utilities (.hidden, .row, .truncate)
  shadcn.css            shadcn/ui Button, DropdownMenu, Sidebar menu, Popover, Dialog, Tooltip (base-nova)
  layout.css            App shell, sidebar and script library, top bar
  components.css        Where menus and popovers sit; dialog body; play-mode pane
  editor.css            Screenplay editor: blocks, margin tools, record controls, character picker
js/
  icons.js              icon() and renderIcons() helpers built on Lucide
  app.js                App logic: library (IndexedDB), editor, recording, play mode
vendor/
  lucide/               Lucide icon library v1.78.0 (UMD build) and its ISC licence
```

The stylesheets load in the order above. Later files can build on earlier ones.

## Icons

All icons come from [Lucide](https://lucide.dev/icons). Use Lucide's kebab-case names:

- **In HTML:** `<i data-lucide="play"></i>`. The placeholder is swapped for an SVG on startup.
- **In JavaScript:** `button.append(icon('play'))`.

Size icons with CSS. `.lucide` defaults to 16px in `css/base.css`.

To update Lucide, replace `vendor/lucide/lucide.min.js` and `LICENSE` with the same files from the new release's `lucide` npm package (`dist/umd/lucide.min.js`), then update the version above.

## Buttons and menus

Every button, menu and sidebar row uses the shadcn/ui classes in `css/shadcn.css`. They are translated one-to-one from the "base-nova" registry, which is the style of preset b0. Don't add one-off button styles. Pick a variant and a size instead:

| Need | Classes |
|---|---|
| Primary action | `btn btn-default` |
| Secondary action | `btn btn-secondary` |
| Cancel / neutral | `btn btn-outline` |
| Toolbar or icon-only | `btn btn-ghost btn-icon` |
| Dangerous action | `btn btn-destructive` |
| Menu | `dropdown-menu` containing `dropdown-menu-item` (add `data-variant="destructive"` for delete) |
| Sidebar row | `sidebar-menu-button` (+ `data-active`), with a `sidebar-menu-action` for its `⋯` |
| Floating panel | `popover` |
| Confirmation | `dialog-overlay` > `dialog-content` with `dialog-header` / `dialog-footer` |

Sizes: default (32px), `btn-xs`, `btn-sm`, `btn-lg`, `btn-icon`, `btn-icon-xs`, `btn-icon-sm`, `btn-icon-lg`. For an icon beside a label, put `data-icon="inline-start"` on the icon.

## Theme

Colours follow the shadcn preset in `css/tokens.css`. To switch presets, replace the two preset blocks at the top of that file with the values from `https://ui.shadcn.com/init?preset=<code>`. Light and dark mode are applied with `data-theme` on `<html>`. The saved choice (`system`, `light` or `dark`) is in `localStorage` under `rehearsal-theme`.
