import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { CHANNELS } from './channels';
import { readFseq } from './fseq';
import { readWavMono } from './testing';

const RATE = 44100;

/** Deterministic noise. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 31 - 1;
  };
}

interface Pattern {
  bpm: number;
  bars: number;
  /** Loudness per bar (default 1). */
  gain?: (bar: number) => number;
  offsetMs?: number;
}

/** A drum loop: kick on beat 1 (and 3), snare on 2 and 4, hi-hats on eighths. */
function drums({ bpm, bars, gain = () => 1, offsetMs = 0 }: Pattern): { samples: Float32Array; beatsMs: number[]; barsMs: number[] } {
  const beatMs = 60000 / bpm;
  const total = Math.ceil(((offsetMs + bars * 4 * beatMs) / 1000 + 1) * RATE);
  const out = new Float32Array(total);
  const rnd = noise(7);
  const beatsMs: number[] = [];
  const barsMs: number[] = [];
  const add = (startMs: number, length: number, g: number, fn: (i: number) => number) => {
    const start = Math.round((startMs / 1000) * RATE);
    for (let i = 0; i < length && start + i < total; i++) out[start + i]! += g * fn(i);
  };
  let hp = 0;
  for (let bar = 0; bar < bars; bar++) {
    const g = gain(bar);
    for (let beat = 0; beat < 4; beat++) {
      const t = offsetMs + (bar * 4 + beat) * beatMs;
      beatsMs.push(t);
      if (beat === 0) barsMs.push(t);
      if (beat === 0 || beat === 2) {
        // Kick: a falling 55 Hz thump, stronger on beat 1.
        const k = beat === 0 ? 0.9 : 0.55;
        add(t, 0.18 * RATE, g * k, (i) => Math.sin(2 * Math.PI * 55 * (i / RATE)) * Math.exp(-i / (0.05 * RATE)));
      }
      if (beat === 1 || beat === 3) {
        add(t, 0.08 * RATE, g * 0.4, (i) => (rnd() * 0.7 + Math.sin(2 * Math.PI * 900 * (i / RATE)) * 0.3) * Math.exp(-i / (0.02 * RATE)));
      }
      for (const eighth of [0, 0.5]) {
        // Hi-hat: high-passed noise.
        add(t + eighth * beatMs, 0.03 * RATE, g * 0.12, () => {
          const v = rnd();
          const h = v - hp;
          hp = v;
          return h;
        });
      }
    }
  }
  return { samples: out, beatsMs, barsMs };
}

const nearest = (xs: number[], t: number) => xs.reduce((best, x) => (Math.abs(x - t) < Math.abs(best - t) ? x : best), Infinity);

describe('analyze: tempo and beats', () => {
  for (const bpm of [90, 120, 140]) {
    it(`finds ${bpm} BPM and lands on the beats`, () => {
      const song = drums({ bpm, bars: 16, offsetMs: 300 });
      const a = analyze(song.samples, RATE);
      expect(a.bpm).toBeGreaterThan(bpm * 0.98);
      expect(a.bpm).toBeLessThan(bpm * 1.02);
      // Nearly every real beat has a detected beat within 30 ms.
      const hits = song.beatsMs.filter((t) => Math.abs(nearest(a.beats, t) - t) < 30).length;
      expect(hits / song.beatsMs.length).toBeGreaterThan(0.9);
    });
  }

  it('puts bar starts on the strong kicks', () => {
    const song = drums({ bpm: 120, bars: 16 });
    const a = analyze(song.samples, RATE);
    const onBar = a.downbeats.filter((t) => Math.abs(nearest(song.barsMs, t) - t) < 30).length;
    expect(onBar / a.downbeats.length).toBeGreaterThan(0.85);
  });

  it('labels kicks, snares and hi-hats by band', () => {
    const song = drums({ bpm: 120, bars: 8 });
    const a = analyze(song.samples, RATE);
    const near = (band: string, times: number[]) =>
      times.filter((t) => a.onsets.some((o) => o.band === band && Math.abs(o.timeMs - t) < 30)).length / times.length;
    const kicks = song.beatsMs.filter((_, i) => i % 2 === 0);
    const snares = song.beatsMs.filter((_, i) => i % 2 === 1);
    expect(near('low', kicks)).toBeGreaterThan(0.85);
    expect(near('mid', snares)).toBeGreaterThan(0.85);
    expect(near('high', snares)).toBeGreaterThan(0.5);
    // Kicks aren't reported as low hits on the snare beats.
    expect(near('low', snares)).toBeLessThan(0.3);
  });

  it('tells a bass line and piano chords from the drums', () => {
    const song = drums({ bpm: 120, bars: 8 });
    const beatMs = 500;
    const add = (startMs: number, ms: number, fn: (sec: number) => number) => {
      const start = Math.round((startMs / 1000) * RATE);
      for (let i = 0; i < (ms / 1000) * RATE && start + i < song.samples.length; i++) song.samples[start + i]! += fn(i / RATE);
    };
    // A tumbao: bass notes on the "and" of 2 and on 4, alternating low and high.
    const bassMs: number[] = [];
    const bassHz: number[] = [];
    // Chord stabs on the "and" of 1 and of 3.
    const chordMs: number[] = [];
    for (let bar = 0; bar < 8; bar++) {
      for (const [beat, hz, ms] of [[1.5, 65.4, 240], [3, 98, 420]] as const) {
        const t = (bar * 4 + beat) * beatMs;
        bassMs.push(t);
        bassHz.push(hz);
        add(t, ms, (x) => 0.5 * Math.min(1, x / 0.008) * Math.min(1, (ms / 1000 - x) / 0.03) * (Math.sin(2 * Math.PI * hz * x) + 0.4 * Math.sin(2 * Math.PI * 2 * hz * x)));
      }
      for (const beat of [0.5, 2.5]) {
        const t = (bar * 4 + beat) * beatMs;
        chordMs.push(t);
        add(t, 400, (x) => {
          let v = 0;
          for (const hz of [261.6, 329.6, 392]) for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * hz * h * x) / h;
          return 0.09 * Math.min(1, x / 0.004) * Math.exp(-x / 0.5) * Math.min(1, (0.4 - x) / 0.02) * v;
        });
      }
    }
    const a = analyze(song.samples, RATE);
    const share = (times: number[], starts: number[]) => times.filter((t) => starts.some((s) => Math.abs(s - t) < 40)).length / times.length;
    const kicks = song.beatsMs.filter((_, i) => i % 2 === 0);
    const snares = song.beatsMs.filter((_, i) => i % 4 === 1);
    const bassStarts = a.bass.map((n) => n.startMs);
    // With nothing else to sing over them, the chords may be heard as the tune instead.
    const chordStarts = [...a.chords.map((c) => c.startMs), ...a.notes.map((n) => n.startMs)];
    expect(share(bassMs, bassStarts)).toBeGreaterThan(0.85);
    // Kicks aren't bass notes.
    expect(share(kicks, bassStarts)).toBeLessThan(0.15);
    expect(share(chordMs, chordStarts)).toBeGreaterThan(0.85);
    expect(share(snares, chordStarts)).toBeLessThan(0.15);
    // The chords don't set off the snare's lights, and the drums are still found.
    const drumsAt = (band: string) => a.onsets.filter((o) => o.band === band).map((o) => o.timeMs);
    expect(share(chordMs, drumsAt('mid'))).toBeLessThan(0.15);
    expect(share(snares, drumsAt('mid'))).toBeGreaterThan(0.85);
    // (The softer kick on beat 3 lands as a bass note ends, and is masked by it.)
    expect(share(song.barsMs, drumsAt('low'))).toBeGreaterThan(0.85);
    // Notes ring for about as long as they were played, and higher notes read higher.
    const found = bassMs.map((t) => a.bass.find((n) => Math.abs(n.startMs - t) < 40));
    const lengths = found.filter((n) => n).map((n) => n!.endMs - n!.startMs);
    expect(Math.min(...lengths)).toBeGreaterThan(150);
    expect(Math.max(...lengths)).toBeLessThan(600);
    const pitchOf = (hz: number) => {
      const ps = found.filter((n, i) => n && bassHz[i] === hz).map((n) => n!.pitch);
      return ps.reduce((x, y) => x + y, 0) / ps.length;
    };
    expect(pitchOf(98) - pitchOf(65.4)).toBeGreaterThan(4);
  });

  it('finds the silent stretches', () => {
    const song = drums({ bpm: 120, bars: 8 });
    // Two seconds of nothing from 6 s, and the helper's second of silence after the last bar.
    song.samples.fill(0, 6 * RATE, 8 * RATE);
    const a = analyze(song.samples, RATE);
    const gap = a.silences.find((s) => s.startMs > 5000 && s.startMs < 7000)!;
    expect(gap).toBeDefined();
    // (The last hi-hat before it is at 5.75 s.)
    expect(gap.startMs).toBeGreaterThan(5750);
    expect(gap.startMs).toBeLessThan(6150);
    expect(gap.endMs).toBeGreaterThan(7850);
    expect(gap.endMs).toBeLessThanOrEqual(8000);
    // The space between hits isn't silence.
    expect(a.silences.filter((s) => s.endMs < 5700)).toEqual([]);
  });

  it('copes with silence', () => {
    const a = analyze(new Float32Array(RATE * 5), RATE);
    expect(a.beats).toEqual([]);
    expect(a.bpm).toBe(0);
    expect(a.onsets).toEqual([]);
    expect(a.bass).toEqual([]);
    expect(a.chords).toEqual([]);
    expect(a.sections.length).toBeGreaterThan(0);
  });
});

describe('analyze: loudness and sections', () => {
  it('finds a quiet intro, a loud drop and a quiet outro', () => {
    // 8 quiet bars, 16 loud bars, 8 quiet bars at 120 BPM (2 s per bar).
    const song = drums({ bpm: 120, bars: 32, gain: (bar) => (bar >= 8 && bar < 24 ? 1 : 0.06) });
    const a = analyze(song.samples, RATE);
    expect(a.sections.map((s) => s.kind)).toEqual(['intro', 'drop', 'outro']);
    const drop = a.sections[1]!;
    expect(Math.abs(drop.startMs - 16000)).toBeLessThan(600);
    expect(Math.abs(drop.endMs - 48000)).toBeLessThan(600);
    expect(drop.energy).toBeGreaterThan(a.sections[0]!.energy + 0.3);
  });

  it('scales loudness to 0..1', () => {
    const song = drums({ bpm: 120, bars: 8, gain: (bar) => (bar < 4 ? 0.1 : 1) });
    const { values } = analyze(song.samples, RATE).energy;
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(values[Math.floor(values.length * 0.8)]!).toBeGreaterThan(values[Math.floor(values.length * 0.2)]! + 0.3);
  });
});

describe("analyze: Tesla's Elevator Music", () => {
  const wav = 'fixtures/elevator.wav';
  const fseq = 'fixtures/elevator.fseq';
  it.skipIf(!existsSync(wav) || !existsSync(fseq))('beats line up with the lights Tesla choreographed (run `npm run fixtures` first)', () => {
    const { samples, sampleRate } = readWavMono(new Uint8Array(readFileSync(wav)));
    const a = analyze(samples, sampleRate);
    // A bossa at 88 BPM: its dotted rhythm makes 117 BPM (4/3) look plausible.
    expect(a.bpm).toBeGreaterThan(86);
    expect(a.bpm).toBeLessThan(90);
    // Where Tesla turned lights on, compared with our beats and half-beats.
    const show = readFseq(new Uint8Array(readFileSync(fseq)));
    const lights = CHANNELS.filter((c) => c.kind === 'ramping' || c.kind === 'boolean').map((c) => c.index);
    const ons: number[] = [];
    for (let f = 1; f < show.frameCount; f++) {
      const on = (frame: number, i: number) => show.data[frame * show.channelCount + i]! >= 128;
      if (lights.some((i) => on(f, i) && !on(f - 1, i))) ons.push(f * show.stepTimeMs);
    }
    const half = 30000 / a.bpm;
    const grid = a.beats.flatMap((b) => [b, b + half]);
    const onGrid = ons.filter((t) => Math.abs(nearest(grid, t) - t) <= 50).length / ons.length;
    expect(onGrid).toBeGreaterThan(0.8);
  });
});
