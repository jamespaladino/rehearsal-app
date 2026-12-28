#!/usr/bin/env node
// The muffled-speech benchmark. Prints how often each engine catches the end of a line.
//
//   npm install && npm run bench              about 2 minutes, plus one download the first time
//   npm run bench -- --voices 400             the same lines in other voices (any number)
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { buildCorpus } from './corpus.mjs';
import { modelsInstalled, unpackVosk } from './recognise.mjs';
import { header, reportEngine, reportPause, STRATEGIES } from './score.mjs';

if (!modelsInstalled()) {
  console.error('Run python3 speech-lab/setup.py first: it installs the speech models.');
  process.exit(1);
}
const at = process.argv.indexOf('--voices');
const clips = await buildCorpus(at > 0 ? Number(process.argv[at + 1]) : 11);
unpackVosk();

const WORKERS = Math.min(4, os.availableParallelism());
const recognise = (engine, boost) => Promise.all(Array.from({ length: WORKERS }, (_, w) => new Promise((resolve, reject) => {
  const child = fork(path.join(import.meta.dirname, 'recognise.mjs'));
  child.once('message', resolve);
  child.once('exit', (code) => reject(new Error(`${engine} stopped (${code})`))); // ignored once resolved
  child.send({ engine, boost, clips: clips.filter((_, i) => i % WORKERS === w) });
}))).then((parts) => parts.flat());

header();
reportPause(clips);
reportEngine('Sherpa', await recognise('sherpa', false), STRATEGIES.anything);
reportEngine('Vosk, listening for anything', await recognise('vosk', false), STRATEGIES.anything);
reportEngine('Vosk told the line', await recognise('vosk', true), STRATEGIES.told);
