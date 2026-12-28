import { Adapter } from './adapter.js';

export class SherpaAdapter extends Adapter {
  constructor(pins) {
    super();
    this.id = 'sherpa';
    this.label = 'Sherpa-ONNX';
    const p = pins.sherpa;
    this.runtimeBase = new URL(`../../vendor/${p.runtime.dir}/`, import.meta.url).href;
    this.modelBase = new URL(`../../models/${p.model.dir}/`, import.meta.url).href;
    this.files = p.model.use;
    this.flushes = new Map();
    this.nextFlush = 1;
  }

  async load(onProgress = () => {}) {
    if (this.loaded) return;
    this.worker = new Worker(new URL('./sherpa-worker.js', import.meta.url));
    const ready = new Promise((resolve, reject) => {
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') onProgress({ stage: m.stage, fraction: m.total ? m.loaded / m.total : null, downloading: m.downloading });
        else if (m.type === 'ready') resolve();
        else if (m.type === 'error') {
          console.error('[sherpa-onnx worker]', m.error);
          reject(new Error(m.error));
          // Errors after load (e.g. during decoding) must not leave a flush() waiting forever.
          for (const done of this.flushes.values()) done();
          this.flushes.clear();
        }
        else if (m.type === 'partial' || m.type === 'final') this.emit(m.type, m.text);
        else if (m.type === 'flushed') {
          const done = this.flushes.get(m.id);
          this.flushes.delete(m.id);
          done && done();
        }
      };
      this.worker.onerror = (e) => reject(new Error(e.message || 'Worker failed to start'));
    });
    const debug = new URLSearchParams(location.search).has('debug');
    this.worker.postMessage({ type: 'load', runtimeBase: this.runtimeBase, modelBase: this.modelBase, files: this.files, debug });
    await ready;
    this.loaded = true;
  }

  async reset() {
    this.worker.postMessage({ type: 'reset' });
  }

  feed(samples) {
    const copy = new Float32Array(samples);
    this.worker.postMessage({ type: 'audio', samples: copy }, [copy.buffer]);
  }

  flush() {
    const id = this.nextFlush++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        console.warn('[sherpa-onnx] flush timed out');
        this.flushes.delete(id);
        resolve();
      }, 15000);
      this.flushes.set(id, () => { clearTimeout(timer); resolve(); });
      this.worker.postMessage({ type: 'flush', id });
    });
  }
}
