import { describe, expect, it } from 'vitest';
import { bandLevels, columnLevel } from './waveform';

const RATE = 44100;
const tone = (hz: number, seconds: number, gain = 1) => Float32Array.from({ length: seconds * RATE }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / RATE));

describe('bandLevels', () => {
  it('sorts sound into bass, mids and highs', () => {
    const mean = (x: Float32Array) => x.reduce((a, b) => a + b, 0) / x.length;
    const bass = bandLevels([tone(60, 1)], RATE);
    expect(mean(bass.low)).toBeGreaterThan(5 * mean(bass.mid));
    const voice = bandLevels([tone(700, 1)], RATE);
    expect(mean(voice.mid)).toBeGreaterThan(2 * mean(voice.low));
    expect(mean(voice.mid)).toBeGreaterThan(2 * mean(voice.high));
    const hat = bandLevels([tone(9000, 1)], RATE);
    expect(mean(hat.high)).toBeGreaterThan(5 * mean(hat.mid));
  });

  it('scales to the loud parts and keeps quiet parts small', () => {
    const samples = new Float32Array(2 * RATE);
    samples.set(tone(60, 1, 0.1), 0);
    samples.set(tone(60, 1, 0.8), RATE);
    const p = bandLevels([samples], RATE);
    expect(p.low.length).toBe(200);
    const quiet = columnLevel(p.low, 20, 80);
    const loud = columnLevel(p.low, 120, 180);
    expect(loud).toBeGreaterThan(0.7);
    expect(loud).toBeLessThanOrEqual(1);
    // An eighth as loud draws far less than an eighth as tall.
    expect(quiet).toBeLessThan(0.06);
  });

  it('copes with silence and no audio', () => {
    expect(bandLevels([new Float32Array(RATE)], RATE).low.every((v) => v === 0)).toBe(true);
    expect(bandLevels([], RATE).low.length).toBe(0);
    expect(columnLevel(new Float32Array(0), 0, 4)).toBe(0);
  });
});
