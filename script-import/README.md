# Script import

Imports a script (PDF, Word `.docx`, Final Draft `.fdx`, Fountain or plain text) into typed blocks,
entirely on the device: no network calls, no paid services.

## Run it

**Tests** (any Node 16+; no install):

```sh
node script-import/tests/run.js            # all tests
node script-import/tests/run.js stitch     # only tests whose file or name contains "stitch"
```

The end-to-end PDF tests (`tests/pdf.test.js`) need Node 20+ for pdf.js and are skipped on older
Node with a note; everything else, including the classifier and page-break stitching, runs on 16.

**Accuracy** (Node 20+), scored against answer keys in 19 formats:

```sh
node script-import/bench/run.js                 # every file
node script-import/bench/run.js sides --diff    # matching files, with what came out wrong
```

It also scores anything in `fixtures/real/` that has an answer key (`my-script.json`, same shape as
`bench/files/*.json`) beside it. `bench/make_bench.py` writes the files.

**In the app:** run `python3 speech-lab/serve.py` from the repository root, open
<http://localhost:8000/>, choose **Import** in the sidebar and pick a file. The pane asks who you're
playing, and picking a name saves the script and opens it. Blocks that need review arrive with
`turn.check`, which the editor highlights until someone taps into the block or chooses its type.

Open <http://localhost:8000/> and choose **Tests → Import** for the browser debug view.

Choose or drop a file to see every block with its type and confidence; rows that need review are
highlighted (the reasons are in each block's `flags`, printed by the CLI, not shown as badges). A
character with nothing after it is always highlighted. The **All / Review** toggle switches between
every block and just the flagged ones.

Fix blocks before saving:
- **Change a type:** pick it from the dropdown. Flagged rows start on "Choose type": pick a
  type (the right one may be the one it guessed) to clear the flag.
- **Delete:** press 🗑.

Flagged rows show these controls all the time; other rows show them when you hover or tab to
them, because the real mistake can sit on an unflagged row (a cue read as action leaves the
dialogue under it flagged). Edits recompute speakers, the character list and the review count.
**Undo** steps back. Pick your character and press **Save to
Rehearsal** to create a new script, then open it from the link.

**Debug view on the command line:**

```sh
node script-import/cli.js path/to/script.pdf             # PDFs need Node 20+
node script-import/cli.js path/to/script.fountain --review
node script-import/cli.js path/to/script.fdx --json
node script-import/cli.js path/to/script.pdf --rehearsal --me ANNA
```

Put real scripts in `script-import/fixtures/real/` (git-ignored); see `fixtures/README.md`.

## What it produces

`importScript(file, { pdfjs })` returns an `ImportResult` (documented in `src/model.js`):

- `blocks`: `scene_heading`, `action`, `character`, `parenthetical`, `dialogue`, `transition`.
  Each block has:
  - `text`
  - `confidence` (0–1)
  - `review` (true below 0.6, or when a flag needs a look)
  - `flags`
  - `page`
  - `meta`:
    - `character` on dialogue and parentheticals
    - `extensions` such as `V.O.`, `O.S.` or `CONT'D`
    - `beat` for `(beat)`
    - `dual` (`left` or `right`)
    - `sceneNumber`
    - `revised`
- `characters`: unique names, most speeches first, for the "You" choice.
  `guessMyCharacter(result)` picks the default.
- `warnings`: document-level problems, such as scanned pages.

`toRehearsalScript(result, { meCharacter, title })` (`src/convert.js`) turns that into the app's
own script model. Speeches become `me`/`them` turns. A `(beat)` in the middle of a speech becomes
the app's inline `(beat)` pause; one at the start or end becomes a beat block. Other parentheticals
are kept on the turn as metadata, so the speech engines never try to hear them. Extensions (V.O., O.S.,
CONT'D) are kept on the turn too, and the app shows them after the character's name as in the
script (editable in the character field); the line still belongs to the bare name.

## How the PDF parser works

1. **Extract** (`src/pdf.js`): pdf.js gives each text run with its position. Pages with no text
   layer are detected and flagged.
2. **Rows and segments** (`src/layout.js`): runs are grouped into lines, and split where there's a
   wide gap. That keeps dual dialogue columns, margin scene numbers and revision asterisks apart.
   Indents written as leading spaces are converted to positions.
   Before that, `src/pdf-order.js` replays the page's drawing to leave out text a casting office
   painted over and to mend words the PDF split. Notes typed over the script (START, END, the role)
   are dropped by their font, and rotated text is ignored as a watermark.
3. **Clean** (`src/clean.js`): removes the following.
   - Page numbers and repeated running headers/footers.
   - `(CONTINUED)` / `CONTINUED:` markers.
   - Margin scene numbers, kept on the heading.
   - Revision asterisks, kept as `revised`.
4. **Learn the indents** (`src/cluster.js`, `src/rulesets/screenplay.js`): the left edges of all
   lines are clustered for this document, and each cluster is mapped to a role. The mapping uses
   two things:
   - Position relative to the document's own left margin. The standard 1.5" / 2.5" / 3.1" /
     3.7" / right-aligned indents are only priors.
   - What its lines look like: all caps, starting with "(", following a cue, ending in "TO:".
5. **Classify**: a small state machine walks the lines (inside a speech or not) and combines
   each line's role with its text to choose a type and a confidence. Wrapped lines merge into
   blocks.
6. **Stitch page breaks**: `(MORE)` is dropped, and the continuation after `NAME (CONT'D)` joins
   the previous speech (flagged `stitched`). An action sentence cut by a page break is joined.
7. **Dual dialogue**: a line with two cues side by side starts a two-column region, split into a
   left speech then a right speech (flagged `dual_dialogue`). If the columns run together, the
   region is kept as raw text and flagged `dual_dialogue_unparsed` rather than guessed.

When the indents mean nothing (names on the same row as their lines, or speeches at the left margin),
`rulesets/plain.js` reads the script from its words and line breaks instead. That covers stage plays,
transcripts and text pasted from a PDF. `parseLayout(pages, { ruleset })` overrides the choice.

## Files

| Path | What |
|---|---|
| `src/` | The parser. No DOM, no UI; runs in browsers and Node |
| `src/index.js` | `importScript`, `detectFormat`, re-exports |
| `src/fountain.js`, `src/fdx.js`, `src/docx.js`, `src/plain-text.js` | Fountain, Final Draft, Word and text importers, same block model |
| `bench/` | The accuracy benchmark: files, answer keys and the scorer |
| `src/edit.js` | `retypeBlock`, `acceptBlock`, `deleteBlock`: manual corrections, recomputing everything that depends on them |
| `tests/` | `run.js` (a tiny harness for Node 16+) and the `*.test.js` files |
| `test-support/synthetic.js` | Builds synthetic screenplay pages and minimal PDFs for tests and fixtures |
| `fixtures/` | Synthetic fixtures and the generator; `real/` for your own scripts |
| `review-ui.js`, `review.css` | File reading for the app, and the debug view's block table |
| `debug.js`, `debug.css` | Browser debug view embedded in Tests |
| `cli.js`, `node-pdfjs.js` | Command-line debug view |

pdf.js 4.10.38 (Apache-2.0) is vendored in `vendor/pdfjs-4.10.38/`, and tesseract.js 7.0.0
(Apache-2.0) in `vendor/tesseract.js-7.0.0/`. There are no other dependencies.

## Scans

A page that's a picture is read on the device by `ocr.js`, which loads tesseract.js (about 7 MB)
the first time it meets one. `src/ocr-words.js` then drops arrows, notes and watermarks, mends
common misreadings and flags words the reader was unsure of. To take it out, delete those two
files and the vendor folder, and stop passing `readScan` in `review-ui.js`.

## Known limitations

- **Scans are read, not copied.** A few words come out wrong, mostly under a watermark or beside a
  note. The command line has no reader, so it reports scans as unread.
- **Crossed-out scenes are imported.** A line or cross drawn over a scene isn't recognised, and
  START and END notes are dropped without trimming the script to them.
- **`.pages`, `.doc` and `.rtf`** aren't read; the app says to save them as a PDF.
- **Text with no blank lines and no indents** is split by line length, which can put a short stage
  direction at the end of the speech before it.
- **Title page detection is heuristic.** Page 1 is treated as a title page when it has no scene
  heading and either looks centred or contains "written by", "draft" and so on.
- **Dual dialogue.** Assumes Final Draft-style columns; other layouts may come out as
  `dual_dialogue_unparsed`.
- **Dialogue wrapping.** Wrapped lines are joined with spaces, so deliberate line breaks inside a
  PDF speech (lyrics, poems) are lost. Hyphenated words split across lines aren't rejoined.
- **Centred text and unusual indents.** Things like "THE END" or a stray note come out as action
  (flagged when the indent matches nothing).
- **Not supported:**
  - Shots, inserts, and "INTERCUT" as distinct types (they import as headings or action).
  - Non-English headings (INT./EXT. only).
- **Mapping into Rehearsal.**
  - Transitions become action, because the app has no transition type.
  - Parentheticals other than beats are stored but not shown.
  - Reader lines arrive without recordings.
- **Node.** The CLI and the PDF tests need Node 20+, because of pdf.js 4.
