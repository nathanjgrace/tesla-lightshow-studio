// Analyzes a show's song in a Web Worker, once per audio file.

import { analyze, type Analysis } from '../core/analysis';
import { monoSamples } from './audio';

const cache = new WeakMap<Blob, Promise<Analysis>>();

export function analyzeSong(audio: Blob): Promise<Analysis> {
  let p = cache.get(audio);
  if (!p) {
    p = run(audio);
    cache.set(audio, p);
    p.catch(() => cache.delete(audio));
  }
  return p;
}

async function run(audio: Blob): Promise<Analysis> {
  const { samples, sampleRate } = await monoSamples(audio);
  // The worker takes ownership of the samples it is sent; keep a copy in case it can't start.
  const spare = samples.slice();
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module' });
    const w = worker;
    return await new Promise<Analysis>((resolve, reject) => {
      w.onmessage = (e: MessageEvent<{ ok: true; analysis: Analysis } | { ok: false; error: string }>) =>
        e.data.ok ? resolve(e.data.analysis) : reject(new Error(e.data.error));
      w.onerror = (e) => reject(new WorkerFailure(e.message));
      w.onmessageerror = () => reject(new WorkerFailure('its result could not be read'));
      w.postMessage({ samples, sampleRate }, [samples.buffer]);
    });
  } catch (e) {
    // The analysis itself failed on this song: doing it again here would fail the same way.
    if (!(e instanceof WorkerFailure) && worker) throw e;
    // The background worker couldn't start or crashed (its file didn't load,
    // say after the site was updated while this tab stayed open, or the
    // browser refused it). The same work on the page itself freezes it for a
    // few seconds but gets the show made.
    console.warn('Music analysis worker failed; analyzing on the page instead.', e);
    await new Promise((r) => setTimeout(r, 30));
    try {
      return analyze(spare, sampleRate);
    } catch (again) {
      throw new Error(`The song couldn't be analyzed (${again instanceof Error ? again.message : String(again)})`);
    }
  } finally {
    worker?.terminate();
  }
}

class WorkerFailure extends Error {}
