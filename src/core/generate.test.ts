import { describe, expect, it } from 'vitest';
import type { Analysis, Onset, SectionKind } from './analysis';
import { PART_KINDS, refreshPart, updatePart, type Part } from './arrange';
import { CHANNELS_BY_ID } from './channels';
import { findDrops, generateShow, musicMap, planSections, type GenerateOptions } from './generate';
import { blankProject, compileProject, effectFamily } from './project';
import { validate } from './validate';
import { VEHICLES, VEHICLES_BY_ID } from './vehicles';

const TUNE = [60, 64, 67, 72, 67, 64];

/** An 80-second song at 120 BPM: intro, build, drop, verse, outro, with a tune from the drop on. */
function song(): Analysis {
  const beatMs = 500;
  const durationMs = 80000;
  const beats = Array.from({ length: durationMs / beatMs }, (_, i) => i * beatMs);
  const onsets: Onset[] = beats.flatMap((t, i): Onset[] => [
    ...(i % 2 === 0 ? [{ timeMs: t, strength: 0.9, band: 'low' as const }] : [{ timeMs: t, strength: 0.8, band: 'mid' as const }]),
    { timeMs: t, strength: 0.6, band: 'high' },
    { timeMs: t + 250, strength: 0.5, band: 'high' },
  ]);
  const sec = (startMs: number, endMs: number, kind: SectionKind, energy: number) => ({ startMs, endMs, kind, energy });
  return {
    durationMs,
    bpm: 120,
    beats,
    downbeats: beats.filter((_, i) => i % 4 === 0),
    onsets,
    bass: [],
    chords: [],
    notes: beats.filter((t) => t >= 24000 && t < 72000).map((t, i) => ({ startMs: t, endMs: t + 400, pitch: TUNE[i % TUNE.length]!, strength: 0.8 })),
    silences: [],
    energy: { hopMs: 100, values: [] },
    sections: [sec(0, 16000, 'intro', 0.2), sec(16000, 24000, 'build', 0.55), sec(24000, 56000, 'drop', 0.95), sec(56000, 72000, 'verse', 0.6), sec(72000, 80000, 'outro', 0.2)],
  };
}

const opts = (o: Partial<GenerateOptions> = {}): GenerateOptions => ({ style: 'balanced', intensity: 0.6, closures: true, seed: 1, ...o });
const FRAMES = { stepTimeMs: 20, frameCount: 4000 };

function compile(effects: ReturnType<typeof generateShow>) {
  return compileProject({ ...blankProject(80000), effects });
}

describe('generateShow', () => {
  for (const vehicle of VEHICLES) {
    describe(vehicle.name, () => {
      for (const style of ['balanced', 'party', 'smooth'] as const) {
        it(`${style}: uses only this car's channels and keeps Tesla's closure rules`, () => {
          const effects = generateShow(song(), vehicle, FRAMES, opts({ style, intensity: style === 'party' ? 1 : 0.6 }));
          expect(effects.length).toBeGreaterThan(50);
          const own = new Set(vehicle.channels.map((c) => c.id));
          for (const e of effects) expect(own.has(e.channel), `${e.channel} on ${vehicle.id}`).toBe(true);
          const issues = validate(compile(effects));
          const bad = issues.filter(
            (i) => i.severity === 'error' || ['model-x-pinch', 'dance-before-open', 'closure-limit', 'dance-thermal', 'charge-port-auto-close'].includes(i.code),
          );
          expect(bad.map((i) => `${i.code}: ${i.message}`)).toEqual([]);
        });
      }
    });
  }

  it('flashes no channel more than four times a second', () => {
    const show = compile(generateShow(song(), VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts({ style: 'party', intensity: 1 })));
    for (const def of CHANNELS_BY_ID.values()) {
      if (effectFamily(def.id) !== 'light' || /Bar\d/.test(def.id)) continue;
      const onFrames: number[] = [];
      for (let f = 1; f < show.frameCount; f++) {
        const on = (x: number) => show.data[x * show.channelCount + def.index]! >= 128;
        if (on(f) && !on(f - 1)) onFrames.push(f);
      }
      // Any one-second window (50 frames).
      for (let i = 0; i + 4 < onFrames.length; i++) expect(onFrames[i + 4]! - onFrames[i]!, def.id).toBeGreaterThanOrEqual(50);
    }
  });

  it('plans the falcon wings: open into the drop, dance, close before the end', () => {
    const effects = generateShow(song(), VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts());
    const left = effects.filter((e) => e.channel === 'leftFalconDoor').map((e) => e.kind);
    expect(left).toEqual(['open', 'dance', 'close']);
  });

  it('leaves closures alone when asked', () => {
    const effects = generateShow(song(), VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts({ closures: false }));
    expect(effects.filter((e) => effectFamily(e.channel) === 'closure')).toEqual([]);
  });

  it('stays inside the requested range', () => {
    const effects = generateShow(song(), VEHICLES_BY_ID.get('modelS-2021')!, FRAMES, opts({ startMs: 20000, endMs: 50000 }));
    expect(effects.length).toBeGreaterThan(0);
    for (const e of effects) {
      expect(e.startMs).toBeGreaterThanOrEqual(20000);
      expect(e.endMs).toBeLessThanOrEqual(50000);
    }
  });

  it('is repeatable for a seed, and busier at higher intensity', () => {
    const car = VEHICLES_BY_ID.get('modelY-2020')!;
    const strip = (es: ReturnType<typeof generateShow>) => es.map(({ id: _id, ...rest }) => rest);
    expect(strip(generateShow(song(), car, FRAMES, opts()))).toEqual(strip(generateShow(song(), car, FRAMES, opts())));
    const quiet = generateShow(song(), car, FRAMES, opts({ intensity: 0.1, closures: false })).length;
    const busy = generateShow(song(), car, FRAMES, opts({ intensity: 1, closures: false })).length;
    expect(busy).toBeGreaterThan(quiet);
  });

  it('lights the Cybertruck light bars', () => {
    const effects = generateShow(song(), VEHICLES_BY_ID.get('cybertruck-2024')!, FRAMES, opts());
    const bars = new Set(effects.filter((e) => e.channel.startsWith('frontLightBar')).map((e) => e.channel));
    expect(bars.size).toBe(60);
  });

  it('finds a peak in a song whose loudness barely changes', () => {
    // One long verse, a little louder from 40 s to 60 s.
    const values = Array.from({ length: 800 }, (_, i) => (i >= 400 && i < 600 ? 0.7 : 0.6));
    const flat: Analysis = { ...song(), sections: [{ startMs: 0, endMs: 80000, kind: 'verse', energy: 0.6 }], energy: { hopMs: 100, values } };
    const plan = planSections(flat);
    expect(plan.map((p) => p.kind)).toEqual(['intro', 'verse', 'chorus', 'verse', 'outro']);
    const peak = plan.find((p) => p.kind === 'chorus')!;
    expect(peak.startMs).toBeGreaterThanOrEqual(38000);
    expect(peak.startMs).toBeLessThanOrEqual(46000);
    // And the doors get to move.
    const effects = generateShow(flat, VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts());
    expect(effects.some((e) => e.channel === 'leftFalconDoor' && e.kind === 'open')).toBe(true);
  });

  it('finds the song\'s own drop', () => {
    expect(findDrops(song())).toEqual([24000]);
  });

  it('moves the peak to a drop the user placed, with a build into it', () => {
    const plan = planSections(song(), 0, 80000, [40000]);
    expect(plan.map((p) => `${p.kind}@${p.startMs}`)).toEqual(['intro@0', 'build@16000', 'verse@24000', 'build@32000', 'drop@40000', 'verse@56000', 'outro@72000']);
    // No gaps or overlaps.
    plan.forEach((p, i) => expect(p.startMs).toBe(i ? plan[i - 1]!.endMs : 0));
  });

  it('gives a drop placed in a quiet part an eight-bar peak, and no peak without drops', () => {
    const plan = planSections(song(), 0, 80000, [4000]);
    expect(plan.find((p) => p.kind === 'drop')).toMatchObject({ startMs: 4000, endMs: 20000 });
    expect(plan.filter((p) => p.kind === 'drop' || p.kind === 'chorus')).toHaveLength(1);
    expect(planSections(song(), 0, 80000, []).some((p) => p.kind === 'drop' || p.kind === 'chorus')).toBe(false);
  });

  it('lands every light on a placed drop after a moment of darkness', () => {
    for (const drops of [[40000], [30000, 62000]]) {
      const { counts, frame } = litPerFrame('modelS-2021', { drops });
      const most = Math.max(...counts);
      for (const t of drops) {
        expect(counts[frame(t) + 2]).toBe(most);
        expect(counts[frame(t) - 5]).toBe(0);
      }
      // The song's own drop no longer gets the hit.
      expect(counts[frame(24000) - 5]! + counts[frame(24000) + 2]!).toBeLessThan(most);
    }
  });

  it('keeps the closure rules with placed drops', () => {
    for (const vehicle of VEHICLES) {
      const effects = generateShow(song(), vehicle, FRAMES, opts({ style: 'party', intensity: 1, drops: [12000, 44000, 66000] }));
      const bad = validate(compile(effects)).filter(
        (i) => i.severity === 'error' || ['model-x-pinch', 'dance-before-open', 'closure-limit', 'dance-thermal', 'charge-port-auto-close'].includes(i.code),
      );
      expect(bad.map((i) => `${vehicle.id} ${i.code}: ${i.message}`)).toEqual([]);
    }
  });

  it('copes with a song without beats', () => {
    const quiet: Analysis = { ...song(), bpm: 0, beats: [], downbeats: [], onsets: [], notes: [] };
    const effects = generateShow(quiet, VEHICLES_BY_ID.get('model3-2024')!, FRAMES, opts());
    expect(effects.length).toBeGreaterThan(0);
  });

  /** Exterior lights on in each frame of a compiled show. */
  function litPerFrame(vehicleId: string, o: Partial<GenerateOptions> = {}) {
    const car = VEHICLES_BY_ID.get(vehicleId)!;
    const show = compile(generateShow(song(), car, FRAMES, opts({ closures: false, ...o })));
    const lights = car.channels.filter((c) => c.kind !== 'closure' && c.kind !== 'rgb').map((c) => CHANNELS_BY_ID.get(c.id)!);
    const on = (f: number, id: string) => show.data[f * show.channelCount + CHANNELS_BY_ID.get(id)!.index]! >= 128;
    const counts = Array.from({ length: show.frameCount }, (_, f) => lights.filter((d) => show.data[f * show.channelCount + d.index]! >= 128).length);
    return { counts, on, frame: (ms: number) => Math.round(ms / 20) };
  }

  for (const id of ['modelS-2021', 'model3-2024', 'cybertruck-2024']) {
    it(`leaves ${id} dark between hits, with a few lights at a time`, () => {
      const { counts } = litPerFrame(id);
      const dark = counts.filter((c) => c === 0).length / counts.length;
      const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
      expect(dark).toBeGreaterThan(0.25);
      expect(mean).toBeLessThan(id.startsWith('cybertruck') ? 16 : 5);
    });
  }

  it('lights the same lights on every kick of a section', () => {
    const { on, frame } = litPerFrame('modelS-2021');
    // Kicks every other beat through the verse (56-72 s).
    for (let t = 56000; t < 72000; t += 1000) {
      expect(on(frame(t + 40), 'leftInnerMainBeam') && on(frame(t + 40), 'rightInnerMainBeam'), `kick at ${t}`).toBe(true);
    }
  });

  it('alternates the snare between left and right', () => {
    const { on, frame } = litPerFrame('modelS-2021');
    const sides = [];
    for (let t = 56500; t < 60000; t += 1000) sides.push(on(frame(t + 40), 'leftFrontTurn') ? 'L' : on(frame(t + 40), 'rightFrontTurn') ? 'R' : '-');
    expect(sides.join('')).toMatch(/^(LR)+$|^(RL)+$/);
  });

  it('holds a light for each note, and higher notes climb the ladder', () => {
    const car = VEHICLES_BY_ID.get('modelS-2021')!;
    const { on, frame } = litPerFrame('modelS-2021');
    const rungs = ['Channel6', 'Channel5', 'Channel4', 'Signature'];
    const rungAt = (ms: number) => rungs.findIndex((r) => on(frame(ms), `left${r}`) && on(frame(ms), `right${r}`));
    const notes = song().notes.filter((n) => n.startMs >= 56000 && n.startMs < 62000);
    const seen = new Map<number, number>();
    for (const n of notes) {
      const rung = rungAt(n.startMs + 200);
      expect(rung, `note at ${n.startMs}`).toBeGreaterThanOrEqual(0);
      // Held to the end of the note, off as the next one starts.
      expect(on(frame(n.endMs - 40), `left${rungs[rung]}`)).toBe(true);
      expect(on(frame(n.endMs + 90), `left${rungs[rung]}`)).toBe(false);
      seen.set(n.pitch, rung);
    }
    expect(car.channels.some((c) => c.id === 'leftChannel6')).toBe(true);
    // Monotonic either way up (variations can flip the ladder).
    const order = [60, 64, 67, 72].map((p) => seen.get(p)!);
    const up = order.every((r, i) => i === 0 || r >= order[i - 1]!);
    const down = order.every((r, i) => i === 0 || r <= order[i - 1]!);
    expect(up || down).toBe(true);
    expect(order[0]).not.toBe(order[3]);
  });

  it('plays the tune on the Cybertruck front bar, mirrored, further out for higher notes', () => {
    const { on, frame } = litPerFrame('cybertruck-2024', { seed: 3 });
    const lit = (ms: number) => Array.from({ length: 60 }, (_, i) => on(frame(ms), `frontLightBar${i + 1}`));
    const reach = (ms: number) => {
      const l = lit(ms);
      for (let i = 0; i < 30; i++) expect(l[i], `mirrored at ${ms}`).toBe(l[59 - i]);
      return l.findIndex(Boolean);
    };
    const low = song().notes.find((n) => n.startMs >= 56000 && n.pitch === 60)!;
    const high = song().notes.find((n) => n.startMs >= 56000 && n.pitch === 72)!;
    expect(reach(low.startMs + 200)).not.toBe(reach(high.startMs + 200));
  });

  it('choreographs a repeated chorus the same way both times', () => {
    const a: Analysis = {
      ...song(),
      sections: [
        { startMs: 0, endMs: 16000, kind: 'verse', energy: 0.5 },
        { startMs: 16000, endMs: 32000, kind: 'chorus', energy: 0.9 },
        { startMs: 32000, endMs: 48000, kind: 'verse', energy: 0.5 },
        { startMs: 48000, endMs: 64000, kind: 'chorus', energy: 0.9 },
        { startMs: 64000, endMs: 80000, kind: 'outro', energy: 0.2 },
      ],
      // The same tune in both choruses.
      notes: song()
        .beats.filter((t) => (t >= 16000 && t < 32000) || (t >= 48000 && t < 64000))
        .map((t) => ({ startMs: t, endMs: t + 400, pitch: TUNE[((t % 32000) / 500) % TUNE.length]!, strength: 0.8 })),
    };
    const effects = generateShow(a, VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts({ closures: false }));
    const within = (from: number, to: number) =>
      effects
        .filter((e) => e.startMs >= from && e.startMs < to)
        .map((e) => `${e.channel} ${e.kind} ${e.startMs - from} ${e.endMs - from}`)
        .sort();
    expect(within(48000, 63000)).toEqual(within(16000, 31000));
  });

  describe('from an arrangement', () => {
    /** Every kind of part, 8 seconds each, then a drop and a finale. */
    const everything = (): Part[] => {
      const kinds = [...PART_KINDS.filter((k) => k !== 'drop' && k !== 'finale' && k !== 'outro'), 'drop', 'finale', 'outro'] as const;
      const each = 80000 / kinds.length;
      return kinds.map((kind, i) => ({ id: kind, kind, startMs: Math.round((i * each) / 20) * 20, endMs: Math.round(((i + 1) * each) / 20) * 20, variation: 1 }));
    };
    const plan = (...list: [Part['kind'], number, number, Partial<Part>?][]): Part[] => list.map(([kind, startMs, endMs, more], i) => ({ id: `p${i}`, kind, startMs, endMs, variation: 1, ...more }));

    it('choreographs every kind of part on every car inside Tesla\'s rules', () => {
      for (const vehicle of VEHICLES) {
        for (const variation of [1, 2, 3]) {
          const parts = everything().map((p) => ({ ...p, variation }));
          const effects = generateShow(song(), vehicle, FRAMES, opts({ style: 'party', intensity: 1, parts }));
          const ids = new Set(vehicle.channels.map((c) => c.id));
          expect(effects.filter((e) => !ids.has(e.channel))).toEqual([]);
          const bad = validate(compile(effects)).filter(
            (i) => i.severity === 'error' || ['model-x-pinch', 'dance-before-open', 'closure-limit', 'dance-thermal', 'charge-port-auto-close'].includes(i.code),
          );
          expect(bad.map((i) => `${vehicle.id} ${i.code}: ${i.message}`)).toEqual([]);
        }
      }
    });

    it('flashes no channel more than four times a second in any kind of part', () => {
      for (const variation of [1, 2, 3, 4]) {
        const parts = everything().map((p) => ({ ...p, variation, intensity: 'high' as const }));
        const show = compile(generateShow(song(), VEHICLES_BY_ID.get('modelX-2021')!, FRAMES, opts({ style: 'party', intensity: 1, parts })));
        for (const def of CHANNELS_BY_ID.values()) {
          if (effectFamily(def.id) !== 'light' || /Bar\d/.test(def.id)) continue;
          const onFrames: number[] = [];
          for (let f = 1; f < show.frameCount; f++) {
            const on = (x: number) => show.data[x * show.channelCount + def.index]! >= 128;
            if (on(f) && !on(f - 1)) onFrames.push(f);
          }
          for (let i = 0; i + 4 < onFrames.length; i++) expect(onFrames[i + 4]! - onFrames[i]!, `${def.id} v${variation}`).toBeGreaterThanOrEqual(50);
        }
      }
    });

    it('gives every kind of part some lights, except dark', () => {
      const effects = generateShow(song(), VEHICLES_BY_ID.get('modelS-2021')!, FRAMES, opts({ closures: false, parts: everything() }));
      for (const p of everything()) {
        const inside = effects.filter((e) => e.startMs >= p.startMs && e.endMs <= p.endMs && !/Accent|Display/.test(e.channel));
        if (p.kind === 'dark') expect(inside, p.kind).toEqual([]);
        else expect(inside.length, p.kind).toBeGreaterThan(0);
      }
    });

    it('is dark in a dark part, and lands the drop on every light', () => {
      const parts = plan(['verse', 0, 30000], ['dark', 30000, 40000], ['drop', 40000, 64000], ['outro', 64000, 80000]);
      const { counts, frame } = litPerFrame('modelS-2021', { parts });
      expect(Math.max(...counts.slice(frame(30600), frame(40000) - 2))).toBe(0);
      expect(counts[frame(40000) + 2]).toBe(Math.max(...counts));
    });

    it('builds a chorus busier than its verse, and a pre-chorus lighter', () => {
      const parts = plan(['verse', 24000, 40000], ['prechorus', 40000, 48000], ['chorus', 48000, 64000]);
      const { counts, frame } = litPerFrame('modelS-2021', { parts: [{ ...parts[0]!, startMs: 0 }, parts[1]!, { ...parts[2]!, endMs: 80000 }] });
      const mean = (a: number, b: number) => counts.slice(frame(a), frame(b)).reduce((x, y) => x + y, 0) / (frame(b) - frame(a));
      expect(mean(50000, 64000)).toBeGreaterThan(mean(26000, 40000));
      expect(mean(41000, 48000)).toBeLessThan(mean(26000, 40000));
    });

    it('runs a bridge around the car one light at a time', () => {
      const { on, frame } = litPerFrame('modelS-2021', { parts: plan(['bridge', 0, 80000]), intensity: 0.4 });
      const ring = ['leftInnerMainBeam', 'rightInnerMainBeam', 'rightFrontTurn', 'rightSideRepeater', 'rightRearTurn', 'brakeLights', 'leftTail', 'leftSideRepeater', 'leftFrontTurn'];
      const seen: string[] = [];
      for (let t = 8000; t < 8000 + 250 * 9; t += 250) seen.push(ring.find((id) => on(frame(t + 60), id))!);
      // Nine steps visit all nine places, each next to the last.
      expect(new Set(seen).size).toBe(9);
      const step = (ring.indexOf(seen[1]!) - ring.indexOf(seen[0]!) + 9) % 9;
      expect([1, 8]).toContain(step);
    });

    it('ends a finale and an outro with a fade to dark', () => {
      for (const kind of ['finale', 'outro'] as const) {
        const effects = generateShow(song(), VEHICLES_BY_ID.get('modelS-2021')!, FRAMES, opts({ closures: false, parts: plan(['chorus', 0, 60000], [kind, 60000, 80000]) }));
        const last = effects.filter((e) => e.endMs === 80000 && !/Accent|Display/.test(e.channel));
        expect(last.length, kind).toBeGreaterThan(0);
        expect(last.every((e) => e.kind === 'off2000'), kind).toBe(true);
        // Nothing else still flashing in the last two seconds.
        expect(effects.filter((e) => e.startMs > 78000 && !/Accent|Display/.test(e.channel)).length, kind).toBe(0);
      }
    });

    it('thins an outro out as it goes', () => {
      const effects = generateShow(song(), VEHICLES_BY_ID.get('modelS-2021')!, FRAMES, opts({ closures: false, parts: plan(['chorus', 0, 40000], ['outro', 40000, 80000]) }));
      const lit = (a: number, b: number) => effects.filter((e) => e.startMs >= a && e.startMs < b && !/Accent|Display/.test(e.channel) && !/^off/.test(e.kind)).length;
      const chorus = lit(20000, 30000);
      const early = lit(42000, 52000);
      const late = lit(64000, 74000);
      expect(early).toBeLessThan(chorus);
      expect(late).toBeLessThan(early);
    });

    it('changes only the refreshed part, and all linked parts of its kind', () => {
      const parts = plan(['intro', 0, 16000], ['verse', 16000, 32000], ['chorus', 32000, 48000], ['verse', 48000, 64000], ['chorus', 64000, 80000]);
      const car = VEHICLES_BY_ID.get('modelX-2021')!;
      const key = (e: { channel: string; startMs: number; endMs: number; kind: string }) => `${e.channel} ${e.startMs} ${e.endMs} ${e.kind}`;
      const gen = (p: Part[]) => generateShow(song(), car, FRAMES, opts({ closures: false, parts: p }));
      const base = gen(parts);
      expect(gen(parts).map(key)).toEqual(base.map(key));
      const diff = (other: ReturnType<typeof gen>) => {
        const a = new Set(base.map(key));
        const b = new Set(other.map(key));
        return [...base.filter((e) => !b.has(key(e))), ...other.filter((e) => !a.has(key(e)))];
      };
      // Some variation of the chorus looks different, and only inside the choruses.
      let changed: ReturnType<typeof diff> = [];
      let next = parts;
      for (let i = 0; i < 6 && !changed.length; i++) changed = diff(gen((next = refreshPart(next, 'p2'))));
      expect(changed.length).toBeGreaterThan(0);
      const inChorus = (e: { startMs: number }) => (e.startMs >= 31500 && e.startMs < 48600) || e.startMs >= 63500;
      expect(changed.filter((e) => !inChorus(e))).toEqual([]);
      expect(changed.some((e) => e.startMs >= 63500)).toBe(true);
      // Unlinked, the last chorus changes alone.
      let alone = updatePart(parts, 'p4', { unlinked: true });
      changed = [];
      for (let i = 0; i < 6 && !changed.length; i++) changed = diff(gen((alone = refreshPart(alone, 'p4'))));
      expect(changed.length).toBeGreaterThan(0);
      expect(changed.filter((e) => e.startMs < 63500)).toEqual([]);
    });

    it('is busier at high intensity than at low in the same part', () => {
      const count = (intensity: Part['intensity']) =>
        generateShow(song(), VEHICLES_BY_ID.get('modelS-2021')!, FRAMES, opts({ closures: false, parts: plan(['chorus', 0, 80000, intensity ? { intensity } : {}]) })).length;
      expect(count('high')).toBeGreaterThanOrEqual(count(undefined));
      expect(count(undefined)).toBeGreaterThan(count('low'));
    });

    it('keeps doors still in parts that say so', () => {
      const car = VEHICLES_BY_ID.get('modelX-2021')!;
      const closures = (parts: Part[]) => generateShow(song(), car, FRAMES, opts({ parts })).filter((e) => effectFamily(e.channel) === 'closure');
      const base = plan(['verse', 0, 16000], ['build', 16000, 24000], ['drop', 24000, 56000], ['outro', 56000, 80000]);
      expect(closures(base).length).toBeGreaterThan(0);
      expect(closures(base.map((p) => ({ ...p, doors: false })))).toEqual([]);
      // No peak that allows doors: nothing big moves.
      expect(closures(plan(['verse', 0, 40000], ['minimal', 40000, 80000]))).toEqual([]);
    });
  });

  it('gives a bass line and chords their own lights', () => {
    const car = VEHICLES_BY_ID.get('modelS-2021')!;
    const base = song();
    // A bass note on the "and" of 2 in every bar (away from the kicks), and a chord on the "and" of 4.
    const bass = base.downbeats.map((t, i) => ({ startMs: t + 750, endMs: t + 1150, pitch: i % 2 ? 43 : 36, strength: 0.8 }));
    const chords = base.downbeats.map((t) => ({ startMs: t + 1750, endMs: t + 2000, strength: 0.8 }));
    const starts = (a: Analysis, channel: string) =>
      generateShow(a, car, FRAMES, opts())
        .filter((e) => e.channel === channel && e.kind === 'on' && e.startMs >= 24000 && e.startMs < 56000)
        .map((e) => e.startMs);
    const near = (times: number[], t: number) => times.some((x) => Math.abs(x - t) <= 40);
    const inDrop = <T extends { startMs: number }>(xs: T[]) => xs.filter((x) => x.startMs >= 24000 && x.startMs < 56000);

    // Without a bass line, the tail lights flash with the kick.
    const kicks = base.onsets.filter((o) => o.band === 'low' && o.timeMs >= 24000 && o.timeMs < 56000).map((o) => o.timeMs);
    const before = starts(base, 'leftTail');
    expect(kicks.filter((t) => near(before, t)).length / kicks.length).toBeGreaterThan(0.8);

    const withBand: Analysis = { ...base, bass, chords };
    const tails = starts(withBand, 'leftTail');
    expect(inDrop(bass).filter((n) => near(tails, n.startMs)).length / inDrop(bass).length).toBeGreaterThan(0.9);
    expect(kicks.filter((t) => near(tails, t)).length / kicks.length).toBeLessThan(0.1);
    // The kick keeps the front.
    const beams = starts(withBand, 'leftInnerMainBeam');
    expect(kicks.filter((t) => near(beams, t)).length / kicks.length).toBeGreaterThan(0.8);
    // Higher bass notes add the rear fog; chords get the license plate light.
    const fog = starts(withBand, 'rearFog');
    expect(fog.length).toBeGreaterThan(0);
    expect(fog.length).toBeLessThan(tails.length);
    const plate = starts(withBand, 'licensePlate');
    expect(inDrop(chords).filter((c) => near(plate, c.startMs)).length / inDrop(chords).length).toBeGreaterThan(0.9);
    expect(starts(base, 'licensePlate')).toEqual([]);
  });

  it('turns every light off where the song is silent', () => {
    const car = VEHICLES_BY_ID.get('modelS-2021')!;
    const gap = { startMs: 30000, endMs: 33000 };
    const show = compile(generateShow({ ...song(), silences: [gap] }, car, FRAMES, opts({ style: 'party', intensity: 1 })));
    const lit = (fromMs: number, toMs: number) => {
      let n = 0;
      for (const def of CHANNELS_BY_ID.values()) {
        if (effectFamily(def.id) !== 'light') continue;
        for (let f = Math.ceil(fromMs / 20); f < toMs / 20; f++) if (show.data[f * show.channelCount + def.index]! > 0) n++;
      }
      return n;
    };
    expect(lit(gap.startMs + 20, gap.endMs)).toBe(0);
    // The drop around it is still lit.
    expect(lit(26000, 30000)).toBeGreaterThan(100);
    expect(lit(33000, 37000)).toBeGreaterThan(100);
  });

  it('says which lights follow which sounds', () => {
    const s = musicMap(VEHICLES_BY_ID.get('modelS-2021')!);
    expect(s.map((r) => r.sound)).toEqual(['Kick drum', 'Snare and claps', 'Hi-hats', 'Bass line', 'Guitar, piano and horn chords', 'Melody', 'Drops']);
    expect(s[0]!.lights).toMatch(/inner main beams/i);
    const ct = musicMap(VEHICLES_BY_ID.get('cybertruck-2024')!);
    expect(ct.find((r) => r.sound === 'Melody')!.lights).toMatch(/front light bar/i);
    // Model 3/Y: channels 4-6 are one light, so the ladder has two rungs.
    const m3 = musicMap(VEHICLES_BY_ID.get('model3-2024')!);
    expect(m3.find((r) => r.sound === 'Melody')).toBeDefined();
  });
});
