// A short made-up song (no audio) for the start screen: the preview car plays
// a show built from it, so a first-time visitor sees what the app makes
// before choosing a song. It goes through the same generator as real songs.

import type { Analysis, Onset, Section, SectionKind } from './analysis';
import { generateShow } from './generate';
import { blankProject, type Project } from './project';
import type { VehicleProfile } from './vehicles';

const BEAT_MS = 500;
const BARS = 20;
export const DEMO_DURATION_MS = BARS * 4 * BEAT_MS;
/** A rising and falling tune, as MIDI notes. */
const TUNE = [60, 64, 67, 72, 76, 72, 67, 64];

/** 120 BPM, 40 seconds: a quiet intro, a build, a drop, a verse and an outro. */
export function demoAnalysis(): Analysis {
  const beats = Array.from({ length: BARS * 4 }, (_, i) => i * BEAT_MS);
  const bar = (n: number) => n * 4 * BEAT_MS;
  const sec = (from: number, to: number, kind: SectionKind, energy: number): Section => ({ startMs: bar(from), endMs: bar(to), kind, energy });
  const sections = [sec(0, 2, 'intro', 0.25), sec(2, 4, 'verse', 0.55), sec(4, 6, 'build', 0.65), sec(6, 14, 'drop', 0.95), sec(14, 18, 'verse', 0.6), sec(18, 20, 'outro', 0.25)];
  const onsets: Onset[] = beats.flatMap((t, i): Onset[] => [
    i % 2 === 0 ? { timeMs: t, strength: 0.9, band: 'low' } : { timeMs: t, strength: 0.8, band: 'mid' },
    { timeMs: t, strength: 0.6, band: 'high' },
    { timeMs: t + BEAT_MS / 2, strength: 0.5, band: 'high' },
  ]);
  const notes = beats
    .filter((t) => t >= bar(2) && t < bar(18))
    .map((t, i) => ({ startMs: t, endMs: t + BEAT_MS * 0.8, pitch: TUNE[i % TUNE.length]!, strength: 0.8 }));
  const hopMs = 100;
  const values = Array.from({ length: DEMO_DURATION_MS / hopMs }, (_, i) => sections.find((s) => i * hopMs < s.endMs)?.energy ?? 0.2);
  return { durationMs: DEMO_DURATION_MS, bpm: 60000 / BEAT_MS, beats, downbeats: beats.filter((_, i) => i % 4 === 0), onsets, bass: [], chords: [], silences: [], notes, energy: { hopMs, values }, sections };
}

/** The start screen's show for a car: lights and closures, ending as it began so it loops cleanly. */
export function demoProject(profile: VehicleProfile): Project {
  const project = blankProject(DEMO_DURATION_MS);
  const effects = generateShow(demoAnalysis(), profile, project, { style: 'balanced', intensity: 0.7, closures: true, seed: 3 });
  return { ...project, effects };
}
