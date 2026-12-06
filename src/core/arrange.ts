// The arrangement: a song laid out as named parts (intro, verse, drop…) that
// Auto-generate choreographs one by one. The parts always cover the show end
// to end, in order, with no gaps: where nothing has been placed there is a
// "dark" part, which is also what removing a part leaves behind. Each has a variation number: the same
// variation gives the same choreography, and parts of one kind share theirs
// (so the second chorus looks like the first) unless one is unlinked.
//
// A part the user has edited by hand is marked `edited`; regenerating leaves
// its lights alone until they ask for it. A part can also be locked outright:
// then its lights survive everything, including another take of its kind and
// a fresh Auto-generate, until it's unlocked.

import type { Section, SectionKind } from './analysis';
import { CHANNELS_BY_ID } from './channels';
import type { Effect } from './project';

export type PartKind =
  | 'intro'
  | 'verse'
  | 'prechorus'
  | 'chorus'
  | 'bridge'
  | 'build'
  | 'drop'
  | 'breakdown'
  | 'solo'
  | 'minimal'
  | 'dark'
  | 'finale'
  | 'outro';

export type PartLevel = 'low' | 'medium' | 'high';

export interface Part {
  id: string;
  kind: PartKind;
  startMs: number;
  endMs: number;
  /** Which take of this kind's choreography to use. */
  variation: number;
  /** How busy, relative to the show's setting. Medium when left out. */
  intensity?: PartLevel;
  /** False keeps doors, windows and mirrors still during this part. */
  doors?: boolean;
  /** Has its own variation instead of sharing one with parts of its kind. */
  unlinked?: boolean;
  /** Changed by hand since it was generated. */
  edited?: boolean;
  /** Locked by the user: nothing regenerates its lights, not even the Auto-generate button, until it's unlocked. */
  locked?: boolean;
}

export const PARTS: Record<PartKind, { label: string; hint: string; color: string }> = {
  intro: { label: 'Intro', hint: 'A tease: small lights twinkle and the tune glows softly', color: '#6b7fa6' },
  verse: { label: 'Verse', hint: 'Sets the groove: the beat up front, the tune all around', color: '#4f7de6' },
  prechorus: { label: 'Pre-chorus', hint: 'Lightens up before the chorus: fewer drums, more tune', color: '#3fa9c9' },
  chorus: { label: 'Chorus', hint: 'More of everything than the verse', color: '#e04f72' },
  bridge: { label: 'Bridge', hint: 'Something different: lights run around the car', color: '#9b6be8' },
  build: { label: 'Build', hint: 'Climbs faster and faster; best right before a drop', color: '#d99a2b' },
  drop: { label: 'Drop', hint: 'A beat of darkness, then everything at once. The beat rules', color: '#ff3b3b' },
  breakdown: { label: 'Breakdown', hint: 'Half-time and sparse, so the next build has somewhere to go', color: '#5f8f8a' },
  solo: { label: 'Solo', hint: 'Follows the melody note by note, no drums', color: '#56b870' },
  minimal: { label: 'Minimal', hint: 'Quiet: the tune alone and only the strongest beats', color: '#7b8798' },
  dark: { label: 'Dark', hint: 'Everything off until the next part. What a removed part leaves behind', color: '#3b414b' },
  finale: { label: 'Finale', hint: 'The biggest look of the show, then a clean finish', color: '#f0447f' },
  outro: { label: 'Outro', hint: 'A fade-out: the groove thins to the tune alone, then the last lights die away', color: '#6b7fa6' },
};

/** Palette order: the usual run of a song, then the special ones. */
export const PART_KINDS: readonly PartKind[] = ['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'build', 'drop', 'breakdown', 'solo', 'minimal', 'dark', 'finale', 'outro'];

let nextId = 0;
export const newPartId = () => `p${(nextId++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const FROM_SECTION: Record<SectionKind, PartKind> = { intro: 'intro', verse: 'verse', build: 'build', chorus: 'chorus', drop: 'drop', break: 'breakdown', outro: 'outro' };

/** A first arrangement from the sections found in the song. */
export function partsFromSections(sections: readonly Section[]): Part[] {
  return sections.map((s) => ({ id: newPartId(), kind: FROM_SECTION[s.kind], startMs: s.startMs, endMs: s.endMs, variation: 1 }));
}

/** The variation a new part of this kind takes: the one its linked siblings share. */
function sharedVariation(parts: readonly Part[], kind: PartKind): number {
  return parts.find((p) => p.kind === kind && !p.unlinked)?.variation ?? 1;
}

export interface PlaceOptions {
  /** Snaps a time to the music (bar lines). */
  snap?: (ms: number) => number;
  /** Shortest part worth having (about a bar). */
  minMs?: number;
  /** Length of the build put in front of a new drop (four bars); 0 for none. */
  buildMs?: number;
}

/**
 * Puts a part of `kind` at a time: from there to the end of the part that was
 * playing. Placed at (or within `minMs` of) a part's start, it replaces that
 * part's kind instead. A new drop gets a build before it when there's room.
 */
export function placePart(parts: readonly Part[], kind: PartKind, atMs: number, options: PlaceOptions = {}): { parts: Part[]; id: string } | undefined {
  const minMs = options.minMs ?? 1000;
  const index = parts.findIndex((p) => atMs >= p.startMs && atMs < p.endMs);
  const under = parts[index];
  if (!under) return undefined;
  const variation = sharedVariation(parts, kind);
  let at = options.snap ? options.snap(atMs) : atMs;
  at = Math.min(at, under.endMs - minMs);
  let out: Part[];
  let id: string;
  if (at - under.startMs < minMs) {
    // A locked part isn't replaced.
    if (under.locked) return undefined;
    id = under.id;
    const { edited: _edited, unlinked: _unlinked, ...rest } = under;
    out = parts.map((p) => (p === under ? { ...rest, kind, variation } : p));
  } else {
    id = newPartId();
    out = [...parts.slice(0, index), { ...under, endMs: at }, { id, kind, startMs: at, endMs: under.endMs, variation }, ...parts.slice(index + 1)];
  }
  if (kind === 'drop' && options.buildMs) {
    const i = out.findIndex((p) => p.id === id);
    const before = out[i - 1];
    const drop = out[i]!;
    if (before && before.kind !== 'build' && before.kind !== 'dark') {
      const from = Math.max(before.startMs, drop.startMs - options.buildMs);
      const build: Part = { id: newPartId(), kind: 'build', startMs: from, endMs: drop.startMs, variation: sharedVariation(out, 'build') };
      if (drop.startMs - from >= minMs) {
        out = from - before.startMs < minMs ? [...out.slice(0, i - 1), build, ...out.slice(i)] : [...out.slice(0, i - 1), { ...before, endMs: from }, build, ...out.slice(i)];
      }
    }
  }
  return { parts: out, id };
}

/** Moves the line between part `index - 1` and part `index`. */
export function moveBoundary(parts: readonly Part[], index: number, toMs: number, minMs = 1000): Part[] {
  const left = parts[index - 1];
  const right = parts[index];
  if (!left || !right) return [...parts];
  const at = Math.max(left.startMs + minMs, Math.min(right.endMs - minMs, toMs));
  if (at === right.startMs || left.startMs + minMs > right.endMs - minMs) return [...parts];
  return parts.map((p) => (p === left ? { ...p, endMs: at } : p === right ? { ...p, startMs: at } : p));
}

/** Joins dark parts that sit side by side into one. */
function mergeDark(parts: readonly Part[]): Part[] {
  const out: Part[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.kind === 'dark' && p.kind === 'dark') out[out.length - 1] = { ...last, endMs: p.endMs };
    else out.push(p);
  }
  return out;
}

const darkPart = (startMs: number, endMs: number): Part => ({ id: newPartId(), kind: 'dark', startMs, endMs, variation: 1 });

/**
 * Removes a part, leaving darkness where it was. Removing a dark part closes
 * the gap instead: the part before it (or after, for the first) carries on.
 */
export function removePart(parts: readonly Part[], id: string): Part[] {
  const i = parts.findIndex((p) => p.id === id);
  if (i < 0 || parts[i]!.locked) return [...parts];
  const gone = parts[i]!;
  if (gone.kind !== 'dark') return mergeDark(parts.map((p) => (p === gone ? darkPart(gone.startMs, gone.endMs) : p)));
  if (parts.length < 2) return [...parts];
  const out = parts.filter((p) => p !== gone);
  if (i > 0) out[i - 1] = { ...out[i - 1]!, endMs: gone.endMs };
  else out[0] = { ...out[0]!, startMs: gone.startMs };
  return out;
}

/** An empty arrangement: one dark part over the whole stretch. */
export function clearParts(startMs: number, endMs: number): Part[] {
  return [darkPart(startMs, endMs)];
}

/** Parts whose lights must survive a regeneration: edited by hand, or locked. */
export const isKept = (p: Part) => !!p.edited || !!p.locked;

/** Nothing has been arranged: the whole stretch is dark. */
export const isCleared = (parts: readonly Part[]) => parts.every((p) => p.kind === 'dark');

/** Saved arrangements may hold kinds that no longer exist ("hits" became "minimal"). */
export function reviveParts(parts: readonly Part[]): Part[] {
  return parts.map((p) => (p.kind in PARTS ? p : { ...p, kind: 'minimal' as PartKind }));
}

/** Changes a part. A new kind takes the variation its kind shares and starts unedited. */
export function updatePart(parts: readonly Part[], id: string, patch: Partial<Omit<Part, 'id' | 'startMs' | 'endMs'>>): Part[] {
  return parts.map((p) => {
    if (p.id !== id) return p;
    // A locked part only takes being unlocked.
    if (p.locked && patch.locked !== false) return p;
    const next: Part = { ...p, ...patch };
    if (patch.kind && patch.kind !== p.kind) {
      next.variation = sharedVariation(parts, patch.kind);
      delete next.unlinked;
      delete next.edited;
    }
    if (patch.unlinked === false) {
      delete next.unlinked;
      next.variation = sharedVariation(parts.filter((q) => q.id !== id), next.kind);
    }
    for (const key of ['intensity', 'doors', 'edited', 'unlinked', 'locked'] as const) if (next[key] === undefined || (key === 'locked' && !next.locked)) delete next[key];
    return next;
  });
}

/**
 * Another take: a new variation for this part, and for every part of its kind
 * that shares one with it. Edited parts among them are generated afresh;
 * locked ones are left as they are.
 */
export function refreshPart(parts: readonly Part[], id: string): Part[] {
  const target = parts.find((p) => p.id === id);
  if (!target || target.locked) return [...parts];
  const variation = Math.max(...parts.map((p) => p.variation)) + 1;
  return parts.map((p) => {
    if (p.locked || (p.id !== id && (target.unlinked || p.unlinked || p.kind !== target.kind))) return p;
    const { edited: _edited, ...rest } = p;
    return { ...rest, variation };
  });
}

/** Clips an arrangement to a range and stretches its ends to cover it. */
export function fitParts(parts: readonly Part[], startMs: number, endMs: number): Part[] {
  const out = parts.filter((p) => p.endMs > startMs + 200 && p.startMs < endMs - 200).map((p) => ({ ...p }));
  if (!out.length) return endMs - startMs > 200 ? [darkPart(startMs, endMs)] : [];
  out[0]!.startMs = startMs;
  out[out.length - 1]!.endMs = endMs;
  return out;
}

/** Marks the parts that overlap any of the time spans as edited by hand. */
export function markEdited(parts: readonly Part[], spans: readonly { startMs: number; endMs: number }[]): Part[] {
  let changed = false;
  const out = parts.map((p) => {
    if (p.edited || !spans.some((s) => s.startMs < p.endMs && s.endMs > p.startMs)) return p;
    changed = true;
    return { ...p, edited: true };
  });
  return changed ? out : (parts as Part[]);
}

/** Where two versions of a show's effects differ, as time spans. */
export function changedSpans(before: readonly Effect[], after: readonly Effect[]): { startMs: number; endMs: number }[] {
  const a = new Set(before);
  const b = new Set(after);
  const spans: { startMs: number; endMs: number }[] = [];
  for (const e of before) if (!b.has(e)) spans.push({ startMs: e.startMs, endMs: e.endMs });
  for (const e of after) if (!a.has(e)) spans.push({ startMs: e.startMs, endMs: e.endMs });
  return spans;
}

const isClosure = (e: Effect) => CHANNELS_BY_ID.get(e.channel)?.kind === 'closure';

/**
 * A freshly generated show with the user's hand-edited and locked parts kept: inside
 * those parts the lights come from `old`, everywhere else from `fresh`.
 * Doors and other closures are planned across the whole show, so they come
 * from one or the other entirely (`keepClosures`).
 */
export function keepEdited(parts: readonly Part[], old: readonly Effect[], fresh: readonly Effect[], keepClosures = false): Effect[] {
  // Edited parts side by side count as one stretch, so effects that cross between them stay whole.
  const kept: { startMs: number; endMs: number }[] = [];
  for (const p of parts) {
    if (!p.edited && !p.locked) continue;
    const last = kept[kept.length - 1];
    if (last && last.endMs >= p.startMs) last.endMs = Math.max(last.endMs, p.endMs);
    else kept.push({ startMs: p.startMs, endMs: p.endMs });
  }
  const clip = (e: Effect, a: number, b: number): Effect[] => (Math.min(e.endMs, b) - Math.max(e.startMs, a) > 0 ? [{ ...e, startMs: Math.max(e.startMs, a), endMs: Math.min(e.endMs, b) }] : []);
  const out: Effect[] = [];
  for (const e of fresh) {
    if (isClosure(e)) {
      if (!keepClosures) out.push(e);
      continue;
    }
    // Cut the kept spans out of this effect.
    let pieces: Effect[] = [e];
    for (const p of kept) pieces = pieces.flatMap((x) => (x.endMs <= p.startMs || x.startMs >= p.endMs ? [x] : [...clip(x, x.startMs, p.startMs), ...clip(x, p.endMs, x.endMs)]));
    out.push(...pieces.map((x, i) => (i === 0 || x === e ? x : { ...x, id: `${e.id}.${i}` })));
  }
  for (const e of old) {
    if (isClosure(e)) {
      if (keepClosures) out.push(e);
      continue;
    }
    kept.forEach((p, i) => out.push(...clip(e, p.startMs, p.endMs).map((x) => (x.startMs === e.startMs && x.endMs === e.endMs ? e : { ...x, id: `${e.id}.k${i}` }))));
  }
  return out.sort((x, y) => x.startMs - y.startMs || x.channel.localeCompare(y.channel));
}
