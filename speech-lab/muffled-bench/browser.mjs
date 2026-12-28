#!/usr/bin/env node
// Checks the fast results against the engine the app really runs: vosk-browser in Chromium, in
// real time, through the lab's own adapter and replay code. Heavy muffling only; about 3 minutes.
//
//   node browser.mjs        needs Playwright (npm install -g playwright)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { buildCorpus } from './corpus.mjs';
import { grammarFor } from './recognise.mjs';
import { header, reportEngine } from './score.mjs';

const require = createRequire(import.meta.url);
const PORT = 8011, PAGES = 4;
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(path.join(execSync('npm root -g').toString().trim(), 'playwright')); }

const clips = (await buildCorpus(11)).filter((c) => c.condition === 'heavy' && c.kind !== 'wrong-line');
const jobs = [false, true].flatMap((boost) => clips.map((clip) => ({ clip, boost })));
const done = { false: [], true: [] };
const server = spawn('python3', [path.join(import.meta.dirname, '../serve.py'), PORT], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1000));

const browser = await playwright.chromium.launch();
try {
  await Promise.all(Array.from({ length: PAGES }, async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`http://localhost:${PORT}/speech-lab/pins.json`);
    await page.evaluate(async () => {
      const [{ VoskAdapter }, bench, audio] = await Promise.all(['engines/vosk', 'bench', 'audio'].map((m) => import(`/speech-lab/js/${m}.js`)));
      const adapter = new VoskAdapter(await (await fetch('/speech-lab/pins.json')).json());
      await adapter.load();
      const model = adapter.model, Plain = model.KaldiRecognizer;
      window.run = async (wav, grammar) => {
        adapter.model = { KaldiRecognizer: grammar ? class { constructor(rate) { return new Plain(rate, grammar); } } : Plain };
        const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
        const { events } = await bench.replay(adapter, audio.parseWav(bytes.buffer).samples, { trailingSilenceMs: 0 });
        return events.map((e) => ({ ...e, text: e.text.replaceAll('[unk]', '').replace(/\s+/g, ' ').trim() }));
      };
    });
    for (let job; (job = jobs.shift());) {
      const wav = fs.readFileSync(job.clip.file).toString('base64');
      const events = await page.evaluate(([w, g]) => window.run(w, g), [wav, job.boost ? grammarFor(job.clip.text) : null]);
      done[job.boost].push({ ...job.clip, events });
    }
  }));
} finally {
  await browser.close();
  server.kill();
}
header();
reportEngine('vosk-browser today', done.false);
reportEngine('vosk-browser told the line', done.true);
