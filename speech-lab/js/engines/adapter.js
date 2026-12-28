// The speech recognition adapter contract. Play mode and the benchmark only talk to
// engines through this interface, so engines are interchangeable.
//
//   id, label                       identifiers
//   async load(onProgress)          download + initialise. onProgress({stage, fraction, downloading?}).
//   async reset(words)              start a fresh utterance stream. words: the words of the line
//                                   about to be spoken, or null to listen for anything
//   takesLine                       true if reset() uses those words
//   knows(word)                     whether the engine has the word in its vocabulary
//   feed(samples)                   push 16 kHz mono Float32 [-1, 1]; must not block
//   async flush()                   finish input; resolves after any final result is emitted
//   onResult = (ev) => {}           ev = { type: 'partial' | 'final', text, at }
//                                   `at` is performance.now() when the main thread received it,
//                                   stamped here so every engine is timed the same way.
//
// Engines receive identical audio: preprocessing happens before feed() (see audio.js).

export class Adapter {
  constructor() {
    this.onResult = () => {};
    this.loaded = false;
    this.takesLine = false;
    this.knows = () => true;
  }
  emit(type, text) {
    this.onResult({ type, text, at: performance.now() });
  }
}
