import { describe, expect, it } from 'vitest';
import { changedSpans, fitParts, keepEdited, markEdited, moveBoundary, partsFromSections, placePart, refreshPart, removePart, reviveParts, clearParts, isCleared, updatePart, type Part } from './arrange';
import type { Effect } from './project';

const part = (id: string, kind: Part['kind'], startMs: number, endMs: number, more: Partial<Part> = {}): Part => ({ id, kind, startMs, endMs, variation: 1, ...more });
const song = (): Part[] => [part('a', 'intro', 0, 16000), part('b', 'verse', 16000, 48000), part('c', 'chorus', 48000, 64000), part('d', 'verse', 64000, 72000), part('e', 'outro', 72000, 80000)];
const covers = (parts: Part[]) => parts.every((p, i) => p.endMs > p.startMs && (i === 0 || p.startMs === parts[i - 1]!.endMs));
const fx = (id: string, channel: string, startMs: number, endMs: number): Effect => ({ id, channel, startMs, endMs, kind: channel === 'liftgate' ? 'open' : 'on' });

describe('arrangement', () => {
  it('starts from the sections found in the song', () => {
    const parts = partsFromSections([
      { startMs: 0, endMs: 8000, kind: 'intro', energy: 0.2 },
      { startMs: 8000, endMs: 20000, kind: 'break', energy: 0.2 },
      { startMs: 20000, endMs: 40000, kind: 'drop', energy: 0.9 },
    ]);
    expect(parts.map((p) => p.kind)).toEqual(['intro', 'breakdown', 'drop']);
    expect(new Set(parts.map((p) => p.id)).size).toBe(3);
  });

  it('places a part from a time to the end of the part under it', () => {
    const { parts, id } = placePart(song(), 'bridge', 30100, { snap: (t) => Math.round(t / 2000) * 2000, minMs: 2000 })!;
    expect(parts.map((p) => [p.kind, p.startMs, p.endMs])).toContainEqual(['bridge', 30000, 48000]);
    expect(parts.find((p) => p.id === 'b')!.endMs).toBe(30000);
    expect(parts.find((p) => p.id === id)!.kind).toBe('bridge');
    expect(covers(parts)).toBe(true);
  });

  it('changes the kind of a part when placed at its start, and near its end keeps a minimum length', () => {
    const atStart = placePart(song(), 'solo', 16500, { minMs: 2000 })!;
    expect(atStart.parts.map((p) => p.kind)).toEqual(['intro', 'solo', 'chorus', 'verse', 'outro']);
    expect(atStart.id).toBe('b');
    const nearEnd = placePart(song(), 'solo', 47900, { minMs: 2000 })!;
    expect(nearEnd.parts.find((p) => p.id === nearEnd.id)).toMatchObject({ startMs: 46000, endMs: 48000 });
    expect(placePart(song(), 'solo', 90000)).toBeUndefined();
  });

  it('puts a build in front of a new drop when there is room', () => {
    const { parts } = placePart(song(), 'drop', 32000, { minMs: 2000, buildMs: 8000 })!;
    expect(parts.map((p) => [p.kind, p.startMs, p.endMs])).toEqual([
      ['intro', 0, 16000],
      ['verse', 16000, 24000],
      ['build', 24000, 32000],
      ['drop', 32000, 48000],
      ['chorus', 48000, 64000],
      ['verse', 64000, 72000],
      ['outro', 72000, 80000],
    ]);
    // Right after a part's start: the build takes that part's place.
    const early = placePart(song(), 'drop', 19000, { minMs: 2000, buildMs: 8000 })!;
    expect(early.parts.map((p) => p.kind).slice(0, 3)).toEqual(['intro', 'build', 'drop']);
    expect(covers(early.parts)).toBe(true);
  });

  it('moves a boundary, keeping both neighbors a minimum length', () => {
    expect(moveBoundary(song(), 2, 40000)[1]).toMatchObject({ endMs: 40000 });
    expect(moveBoundary(song(), 2, 40000)[2]).toMatchObject({ startMs: 40000 });
    expect(moveBoundary(song(), 2, 0, 2000)[2]).toMatchObject({ startMs: 18000 });
    expect(moveBoundary(song(), 2, 99000, 2000)[2]).toMatchObject({ startMs: 62000 });
  });

  it('leaves darkness where a part is removed, and joins dark parts side by side', () => {
    const one = removePart(song(), 'c');
    expect(covers(one)).toBe(true);
    expect(one.map((p) => p.kind)).toEqual(['intro', 'verse', 'dark', 'verse', 'outro']);
    expect(one[2]).toMatchObject({ startMs: 48000, endMs: 64000 });
    const two = removePart(one, 'd');
    expect(two.map((p) => [p.kind, p.startMs, p.endMs])).toEqual([['intro', 0, 16000], ['verse', 16000, 48000], ['dark', 48000, 72000], ['outro', 72000, 80000]]);
  });

  it('closes the gap when a dark part is removed', () => {
    const one = removePart(song(), 'c');
    const closed = removePart(one, one[2]!.id);
    expect(closed.map((p) => [p.id, p.endMs])).toEqual([['a', 16000], ['b', 64000], ['d', 72000], ['e', 80000]]);
    const first = removePart(song(), 'a');
    expect(removePart(first, first[0]!.id)[0]).toMatchObject({ id: 'b', startMs: 0 });
  });

  it('clears to one dark part, and removing everything ends up the same', () => {
    expect(clearParts(0, 80000)).toMatchObject([{ kind: 'dark', startMs: 0, endMs: 80000 }]);
    const all = song().reduce((parts, p) => removePart(parts, p.id), song());
    expect(all).toMatchObject([{ kind: 'dark', startMs: 0, endMs: 80000 }]);
    expect(isCleared(all)).toBe(true);
    expect(isCleared(song())).toBe(false);
    // A part placed on an empty arrangement runs to the end.
    expect(placePart(all, 'chorus', 20000)!.parts.map((p) => [p.kind, p.startMs, p.endMs])).toEqual([['dark', 0, 20000], ['chorus', 20000, 80000]]);
  });

  it('leaves a locked part alone until it is unlocked', () => {
    const locked = updatePart(song(), 'b', { locked: true });
    expect(locked[1]).toMatchObject({ id: 'b', locked: true });
    // No new kind, no removal, no other take, no replacement dropped on its start.
    expect(updatePart(locked, 'b', { kind: 'chorus', intensity: 'high' })[1]).toEqual(locked[1]);
    expect(removePart(locked, 'b')).toEqual(locked);
    expect(refreshPart(locked, 'b')).toEqual(locked);
    expect(placePart(locked, 'bridge', 16000)).toBeUndefined();
    // Another take of the other verse leaves the locked one on its variation.
    expect(refreshPart(locked, 'd').filter((p) => p.kind === 'verse').map((p) => p.variation)).toEqual([1, 2]);
    const open = updatePart(locked, 'b', { locked: false });
    expect(open[1]).not.toHaveProperty('locked');
    expect(updatePart(open, 'b', { kind: 'chorus' })[1]!.kind).toBe('chorus');
  });

  it('keeps the lights of a locked part when the show regenerates', () => {
    const parts = [part('a', 'verse', 0, 1000, { locked: true }), part('b', 'chorus', 1000, 2000)];
    const old = [fx('o1', 'leftTail', 200, 400), fx('o2', 'leftTail', 1200, 1400)];
    const fresh = [fx('n1', 'rightTail', 300, 500), fx('n2', 'rightTail', 1500, 1700)];
    expect(keepEdited(parts, old, fresh).map((e) => e.id)).toEqual(['o1', 'n2']);
  });

  it('turns kinds that no longer exist into minimal', () => {
    const old = [{ ...song()[0]!, kind: 'hits' }] as unknown as Part[];
    expect(reviveParts(old)[0]!.kind).toBe('minimal');
    expect(reviveParts(song())).toEqual(song());
  });

  it('gives linked parts of a kind a new variation together, and an unlinked part its own', () => {
    const linked = refreshPart(song(), 'b');
    expect(linked.filter((p) => p.kind === 'verse').map((p) => p.variation)).toEqual([2, 2]);
    expect(linked.find((p) => p.id === 'c')!.variation).toBe(1);
    const alone = refreshPart(updatePart(song(), 'd', { unlinked: true }), 'd');
    expect(alone.filter((p) => p.kind === 'verse').map((p) => p.variation)).toEqual([1, 2]);
    // Linking it again takes the shared variation back.
    expect(updatePart(alone, 'd', { unlinked: false }).find((p) => p.id === 'd')).toEqual(part('d', 'verse', 64000, 72000));
  });

  it('starts a part afresh when its kind changes', () => {
    const parts = updatePart(refreshPart(song(), 'c'), 'b', { kind: 'chorus' });
    expect(parts.find((p) => p.id === 'b')).toMatchObject({ kind: 'chorus', variation: 2 });
    const edited = markEdited(song(), [{ startMs: 20000, endMs: 20500 }]);
    expect(updatePart(edited, 'b', { kind: 'solo' }).find((p) => p.id === 'b')!.edited).toBeUndefined();
  });

  it('fits a range', () => {
    const parts = fitParts(song(), 20000, 60000);
    expect(parts.map((p) => [p.id, p.startMs, p.endMs])).toEqual([['b', 20000, 48000], ['c', 48000, 60000]]);
    expect(fitParts([], 0, 5000)).toMatchObject([{ kind: 'dark', startMs: 0, endMs: 5000 }]);
  });

  it('marks the parts a hand edit touched', () => {
    const before = [fx('1', 'leftTail', 1000, 2000), fx('2', 'leftTail', 50000, 51000)];
    const after = [before[0]!, { ...before[1]!, endMs: 52000 }];
    expect(changedSpans(before, after)).toEqual([{ startMs: 50000, endMs: 51000 }, { startMs: 50000, endMs: 52000 }]);
    const parts = markEdited(song(), changedSpans(before, after));
    expect(parts.filter((p) => p.edited).map((p) => p.id)).toEqual(['c']);
    const same = song();
    expect(markEdited(same, [])).toBe(same);
  });

  it('keeps hand-edited parts when the rest is regenerated', () => {
    const parts = markEdited(song(), [{ startMs: 50000, endMs: 50001 }]);
    const old = [fx('o1', 'leftTail', 47000, 49000), fx('o2', 'rightTail', 60000, 61000), fx('o3', 'liftgate', 50000, 50500), fx('o4', 'leftTail', 10000, 11000)];
    const fresh = [fx('f1', 'leftTail', 40000, 70000), fx('f2', 'rightTail', 20000, 21000), fx('f3', 'liftgate', 30000, 30500)];
    const out = keepEdited(parts, old, fresh);
    const spans = (channel: string) => out.filter((e) => e.channel === channel).map((e) => [e.startMs, e.endMs]);
    // Fresh lights with the chorus (48-64 s) cut out, the old ones inside it.
    expect(spans('leftTail')).toEqual([[40000, 48000], [48000, 49000], [64000, 70000]]);
    expect(spans('rightTail')).toEqual([[20000, 21000], [60000, 61000]]);
    expect(spans('liftgate')).toEqual([[30000, 30500]]);
    expect(keepEdited(parts, old, fresh, true).filter((e) => e.channel === 'liftgate').map((e) => e.id)).toEqual(['o3']);
    expect(new Set(out.map((e) => e.id)).size).toBe(out.length);
    // A show made entirely by hand comes back untouched, effect for effect.
    const all = song().map((p) => ({ ...p, edited: true }));
    const mine = [fx('m1', 'leftTail', 15000, 17000), fx('m2', 'rightTail', 47000, 66000), fx('m3', 'liftgate', 1000, 1500)];
    const same = keepEdited(all, mine, fresh, true);
    expect(same).toHaveLength(3);
    expect(same.every((e) => mine.includes(e))).toBe(true);
  });
});
