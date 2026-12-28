# Rehearsal

A screenplay rehearsal app that runs entirely in the browser. The README covers what it
does; this covers how to work on it.

- `npm run check` is the definition of passing. It needs Node 20+ and no install. Add new
  test suites to `SUITES` in `scripts/check.mjs`.
- A push to `main` puts the app live, so work on a branch and open a pull request.
- There's no build step and no npm dependencies. Libraries are vendored in `vendor/`.
- `js/` is classic scripts loaded by `index.html`, which also has to work from `file://`.
  `script-import/` and `speech-lab/` are modules and need `python3 speech-lab/serve.py`.
- Speech models and runtimes aren't in git. `speech-lab/setup.py` downloads them from
  `speech-lab/pins.json`. Never commit them.
- Real scripts go in `script-import/fixtures/real/`, which git ignores. Never commit one,
  because this repository is public.

## Let Node do the repeatable work

- Measure with a script that prints totals and failures, not every result, and read that.
  Don't judge parsed scripts or transcripts by reading them through.
- Save long output to a file and search it.
- `node script-import/cli.js <file> --review` shows only the blocks that need a look.
- Skip `vendor/` and `css/shadcn.css` when searching.
