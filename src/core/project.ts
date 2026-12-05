// The editable show: effects placed on channels over time, compiled to the
// frame-by-frame bytes the car plays. Imported shows are converted into
// effects wherever their bytes are standard commands, so they can be edited;
// anything else (light bar pixels, RGB, unusual values) stays as a fixed base.

import { CHANNEL_COUNT, CHANNELS, CHANNELS_BY_ID } from './channels';
import { CLOSURE_BYTES, LIGHT_BYTES, type ClosureCommand, type LightCommand } from './encoding';
import { closurePositionAt } from './simulate';
import type { FseqFile } from './fseq';

/** Light effects: Tesla's on/ramp commands, plus strobe (alternating on/off). */
export type LightEffectKind = Exclude<LightCommand, 'off'> | 'strobe';
/** Tesla's closure commands, plus `move`: go to a position (`targetPct`), made from open or close followed by stop. */
export type ClosureEffectKind = Exclude<ClosureCommand, 'idle'> | 'move';
export type EffectKind = LightEffectKind | ClosureEffectKind;

export interface Effect {
  id: string;
  channel: string;
  startMs: number;
  endMs: number;
  kind: EffectKind;
  /** Strobe: one on/off cycle, in ms. */
  periodMs?: number;
  /** Move: how far open to go, 0 (closed) to 100 (fully open). */
  targetPct?: number;
}

export interface Project {
  stepTimeMs: number;
  frameCount: number;
  channelCount: number;
  /** Frame data not represented by effects (frame-major, one byte per channel). */
  base: Uint8Array;
  effects: readonly Effect[];
}

export const LIGHT_KINDS: readonly LightEffectKind[] = ['on', 'on500', 'on1000', 'on2000', 'off500', 'off1000', 'off2000', 'strobe'];
export const CLOSURE_KINDS: readonly ClosureEffectKind[] = ['open', 'move', 'dance', 'close', 'stop'];
export const DEFAULT_MOVE_PCT = 50;
export const DEFAULT_STROBE_MS = 200;

export function isClosureKind(kind: EffectKind): kind is ClosureEffectKind {
  return (CLOSURE_KINDS as readonly string[]).includes(kind);
}

/** Which kinds of effect a channel accepts, or undefined if it isn't editable as effects. */
export function effectFamily(channelId: string): 'light' | 'closure' | undefined {
  const def = CHANNELS_BY_ID.get(channelId);
  if (!def) return undefined;
  if (def.kind === 'closure') return 'closure';
  if (def.kind === 'boolean' || def.kind === 'ramping') return 'light';
  return undefined;
}

let nextId = 1;
export function newEffectId(): string {
  return `e${(nextId++).toString(36)}`;
}

export function blankProject(durationMs: number, stepTimeMs = 20): Project {
  const frameCount = Math.max(1, Math.round(durationMs / stepTimeMs));
  return { stepTimeMs, frameCount, channelCount: CHANNEL_COUNT, base: new Uint8Array(frameCount * CHANNEL_COUNT), effects: [] };
}

const LIGHT_BY_BYTE = new Map<number, LightEffectKind>(
  (Object.entries(LIGHT_BYTES) as [LightCommand, number][]).filter(([k]) => k !== 'off').map(([k, v]) => [v, k as LightEffectKind]),
);
const CLOSURE_BY_BYTE = new Map<number, ClosureEffectKind>(
  (Object.entries(CLOSURE_BYTES) as [ClosureCommand, number][]).filter(([k]) => k !== 'idle').map(([k, v]) => [v, k as ClosureEffectKind]),
);

/** Converts a show's standard commands into effects; compiling the result gives back the same bytes. */
export function projectFromShow(show: FseqFile): Project {
  const { frameCount, channelCount, stepTimeMs } = show;
  const base = show.data.slice();
  const effects: Effect[] = [];
  for (const def of CHANNELS) {
    const family = effectFamily(def.id);
    if (!family || def.index >= channelCount) continue;
    const lookup: Map<number, EffectKind> = family === 'closure' ? CLOSURE_BY_BYTE : LIGHT_BY_BYTE;
    let runStart = 0;
    let runKind: EffectKind | undefined;
    const flush = (end: number) => {
      if (!runKind) return;
      effects.push({ id: newEffectId(), channel: def.id, startMs: runStart * stepTimeMs, endMs: end * stepTimeMs, kind: runKind });
      for (let f = runStart; f < end; f++) base[f * channelCount + def.index] = 0;
    };
    for (let f = 0; f < frameCount; f++) {
      const kind = lookup.get(base[f * channelCount + def.index]!);
      if (kind === runKind) continue;
      flush(f);
      runStart = f;
      runKind = kind;
    }
    flush(frameCount);
  }
  return { stepTimeMs, frameCount, channelCount, base, effects };
}

/** Frame range [first, last) an effect covers. */
export function effectFrames(e: Effect, stepTimeMs: number, frameCount: number): [number, number] {
  return [Math.max(0, Math.round(e.startMs / stepTimeMs)), Math.min(frameCount, Math.round(e.endMs / stepTimeMs))];
}

export function compileProject(project: Project): FseqFile {
  const { frameCount, channelCount, stepTimeMs } = project;
  const data = project.base.slice();
  const moves: Effect[] = [];
  for (const e of project.effects) {
    const def = CHANNELS_BY_ID.get(e.channel);
    if (!def || def.index >= channelCount) continue;
    if (e.kind === 'move') {
      moves.push(e);
      continue;
    }
    const [first, last] = effectFrames(e, stepTimeMs, frameCount);
    if (e.kind === 'strobe') {
      const period = Math.max(2, Math.round((e.periodMs ?? DEFAULT_STROBE_MS) / stepTimeMs));
      for (let f = first; f < last; f++) data[f * channelCount + def.index] = (f - first) % period < period / 2 ? LIGHT_BYTES.on : 0;
    } else {
      const byte = isClosureKind(e.kind) ? CLOSURE_BYTES[e.kind as Exclude<ClosureEffectKind, 'move'>] : LIGHT_BYTES[e.kind as LightCommand];
      for (let f = first; f < last; f++) data[f * channelCount + def.index] = byte;
    }
  }
  const file: FseqFile = { channelCount, frameCount, stepTimeMs, minorVersion: 0, uniqueId: 0n, variableHeaders: [], data };
  // Moves last, in time order per closure: each needs to know where the
  // closure is when it starts, which depends on everything before it.
  moves.sort((a, b) => a.startMs - b.startMs);
  for (const e of moves) compileMove(file, e);
  return file;
}

/**
 * A move to a position: open (or close) for as long as the travel takes at
 * Tesla's approximate speed, then stop. A move to fully open or closed needs
 * no stop. If the effect is shorter than the travel, it stops at its end.
 * Only the open/close counts toward the closure's command limit.
 */
function compileMove(file: FseqFile, e: Effect): void {
  const def = CHANNELS_BY_ID.get(e.channel)!;
  const info = def.closure;
  if (!info) return;
  const { stepTimeMs, frameCount, channelCount, data } = file;
  const [first, last] = effectFrames(e, stepTimeMs, frameCount);
  if (last <= first) return;
  const target = Math.min(1, Math.max(0, (e.targetPct ?? DEFAULT_MOVE_PCT) / 100));
  const from = closurePositionAt(file, e.channel, first);
  const delta = target - from;
  if (Math.abs(delta) < 0.005) return;
  const seconds = delta > 0 ? info.openSeconds : info.closeSeconds;
  const travel = Math.max(1, Math.round((Math.abs(delta) * seconds * 1000) / stepTimeMs));
  const end = Math.min(last, first + travel);
  const byte = delta > 0 ? CLOSURE_BYTES.open : CLOSURE_BYTES.close;
  for (let f = first; f < end; f++) data[f * channelCount + def.index] = byte;
  const toEnd = target <= 0 || target >= 1;
  if (!toEnd || end < first + travel) for (let f = end; f < Math.min(frameCount, end + 1); f++) data[f * channelCount + def.index] = CLOSURE_BYTES.stop;
}

/**
 * Adds or updates effects, trimming or splitting any other effect on the same
 * channel that they overlap. The placed effects win.
 */
export function placeEffects(effects: readonly Effect[], placed: readonly Effect[]): Effect[] {
  const placedIds = new Set(placed.map((p) => p.id));
  let result = effects.filter((e) => !placedIds.has(e.id));
  for (const p of placed) {
    const next: Effect[] = [];
    for (const e of result) {
      if (e.channel !== p.channel || e.endMs <= p.startMs || e.startMs >= p.endMs) {
        next.push(e);
        continue;
      }
      if (e.startMs < p.startMs) next.push({ ...e, endMs: p.startMs });
      if (e.endMs > p.endMs) next.push({ ...e, id: e.startMs < p.startMs ? newEffectId() : e.id, startMs: p.endMs });
    }
    result = next;
  }
  return [...result, ...placed].sort((a, b) => a.startMs - b.startMs);
}

export function removeEffects(effects: readonly Effect[], ids: ReadonlySet<string>): Effect[] {
  return effects.filter((e) => !ids.has(e.id));
}

/** The same channel on the other side of the car, if there is one. */
export function mirrorChannel(id: string): string | undefined {
  const other = id.startsWith('left') ? `right${id.slice(4)}` : id.startsWith('right') ? `left${id.slice(5)}` : undefined;
  return other && CHANNELS_BY_ID.has(other) ? other : undefined;
}

/** Copies of the effects on the opposite side of the car. */
export function mirrored(effects: readonly Effect[]): Effect[] {
  return effects.flatMap((e) => {
    const channel = mirrorChannel(e.channel);
    return channel ? [{ ...e, id: newEffectId(), channel }] : [];
  });
}

/**
 * How far to shift each repeat of something that starts at `fromMs`: every
 * `everyBeats` beats along the song's own beat grid (which is rarely perfectly
 * even), so repeats stay on the beat. Stops at the end of the grid.
 */
export function beatOffsets(beats: readonly number[], fromMs: number, everyBeats: number, count: number): number[] {
  if (!beats.length || everyBeats <= 0) return [];
  let first = 0;
  for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i]! - fromMs) < Math.abs(beats[first]! - fromMs)) first = i;
  const out: number[] = [];
  for (let k = 1; k <= count; k++) {
    const at = first + k * everyBeats;
    // Half beats: halfway between two grid beats.
    const lo = beats[Math.floor(at)];
    const hi = beats[Math.ceil(at)];
    if (lo === undefined || hi === undefined) break;
    out.push(lo + (hi - lo) * (at - Math.floor(at)) - beats[first]!);
  }
  return out;
}

/** Copies of the effects shifted by each offset, dropping any that would run past the end of the show. */
export function repeated(effects: readonly Effect[], offsets: readonly number[], durationMs: number): Effect[] {
  return offsets.flatMap((by) => (effects.some((e) => e.endMs + by > durationMs) ? [] : effects.map((e) => ({ ...e, id: newEffectId(), startMs: e.startMs + by, endMs: e.endMs + by }))));
}

export const EFFECT_LABELS: Record<EffectKind, string> = {
  on: 'On',
  on500: 'Fade in 0.5 s',
  on1000: 'Fade in 1 s',
  on2000: 'Fade in 2 s',
  off500: 'Fade out 0.5 s',
  off1000: 'Fade out 1 s',
  off2000: 'Fade out 2 s',
  strobe: 'Strobe',
  open: 'Open',
  dance: 'Dance',
  close: 'Close',
  stop: 'Stop',
  move: 'Move to',
};

/** What an effect is called on the timeline: "Move to 40%" includes its target. */
export function effectLabel(e: Pick<Effect, 'kind' | 'targetPct'>): string {
  return e.kind === 'move' ? `Move to ${Math.round(e.targetPct ?? DEFAULT_MOVE_PCT)}%` : EFFECT_LABELS[e.kind];
}

/** xLights hotkeys from Tesla's project (xlights_keybindings.xml), kept so xLights users feel at home. */
export const EFFECT_HOTKEYS: Partial<Record<string, EffectKind>> = {
  f: 'on',
  e: 'on500',
  d: 'on1000',
  c: 'on2000',
  w: 'off500',
  s: 'off1000',
  x: 'off2000',
  q: 'open',
  a: 'dance',
  z: 'close',
};
