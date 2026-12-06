// The song's picture on the timeline: how loud the bass, the mids and the
// highs are, moment by moment.
//
// A plain min/max waveform of a modern master is a solid bar: it is
// compressed to sit near full scale all the time. Loudness per band (RMS,
// not peaks), drawn on a power curve, leaves the kicks, the bass line and the
// quiet passages visible.

/** RMS level of each band per bucket, scaled so the song's loudest moments are about 1. */
export interface Peaks {
  bucketMs: number;
  /** Below about 200 Hz: kick and bass. */
  low: Float32Array;
  /** About 200 Hz to 2 kHz: voices, guitars, pianos, snares. */
  mid: Float32Array;
  /** Above about 2 kHz: cymbals, hi-hats, the bite of everything else. */
  high: Float32Array;
}

const LOW_HZ = 200;
const HIGH_HZ = 2000;

/** A second-order Butterworth filter as a function of one sample at a time. */
function biquad(type: 'low' | 'high', hz: number, sampleRate: number): (x: number) => number {
  const w = (2 * Math.PI * Math.min(hz, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b1 = (type === 'low' ? 1 - cos : -(1 + cos)) / a0;
  const b0 = Math.abs(b1) / 2;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

export function bandLevels(channels: ArrayLike<number>[], sampleRate: number, bucketMs = 10): Peaks {
  const length = channels[0]?.length ?? 0;
  const perBucket = Math.max(1, Math.round((sampleRate * bucketMs) / 1000));
  const buckets = Math.ceil(length / perBucket);
  const low = new Float32Array(buckets);
  const mid = new Float32Array(buckets);
  const high = new Float32Array(buckets);
  const lowPass = biquad('low', LOW_HZ, sampleRate);
  const midHigh = biquad('high', LOW_HZ, sampleRate);
  const midLow = biquad('low', HIGH_HZ, sampleRate);
  const highPass = biquad('high', HIGH_HZ, sampleRate);
  for (let b = 0; b < buckets; b++) {
    let sl = 0;
    let sm = 0;
    let sh = 0;
    const end = Math.min(length, (b + 1) * perBucket);
    for (let i = b * perBucket; i < end; i++) {
      let v = 0;
      for (const c of channels) v += c[i]!;
      v /= channels.length;
      const l = lowPass(v);
      const m = midLow(midHigh(v));
      const h = highPass(v);
      sl += l * l;
      sm += m * m;
      sh += h * h;
    }
    const n = end - b * perBucket || 1;
    low[b] = Math.sqrt(sl / n);
    mid[b] = Math.sqrt(sm / n);
    high[b] = Math.sqrt(sh / n);
  }
  // Scale to the loud moments (not the single loudest sample, which may be a click).
  const total = new Float32Array(buckets);
  for (let b = 0; b < buckets; b++) total[b] = Math.hypot(low[b]!, mid[b]!, high[b]!);
  total.sort();
  const ref = total[Math.min(buckets - 1, Math.floor(buckets * 0.995))] || 0;
  if (ref > 0) {
    for (let b = 0; b < buckets; b++) {
      low[b]! /= ref;
      mid[b]! /= ref;
      high[b]! /= ref;
    }
  }
  return { bucketMs, low, mid, high };
}

/**
 * A band's level over buckets [a, b), 0..1, for one column of pixels: mostly
 * the average loudness with some of the peak, so a zoomed-out view shows the
 * song's shape and single hits still poke out.
 */
export function columnLevel(band: Float32Array, a: number, b: number): number {
  let sum = 0;
  let max = 0;
  let n = 0;
  for (let i = Math.max(0, a); i < b && i < band.length; i++) {
    const v = band[i]!;
    sum += v * v;
    if (v > max) max = v;
    n++;
  }
  if (!n) return 0;
  const level = 0.6 * Math.sqrt(sum / n) + 0.4 * max;
  // A power curve: half as loud draws about a third as tall.
  return Math.min(1, level ** 1.6);
}
