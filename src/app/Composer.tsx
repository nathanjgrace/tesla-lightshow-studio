// The composer: audio waveform on top, one row per light or closure below,
// and the effects on each row. Drawn on a canvas; the static layer is cached
// and only the playhead and export range redraw while playing.
//
// Editing: drag on an empty part of a row to draw an effect with the current
// brush, drag an effect to move it (all selected effects move together), drag
// its edges to resize, click to select (shift/cmd to add). Click empty space
// to seek. Alt disables snapping.

import { useEffect, useRef, useState } from 'react';
import type { Analysis } from '../core/analysis';
import { moveBoundary, PARTS, type Part, type PartKind } from '../core/arrange';
import { CHANNELS_BY_ID } from '../core/channels';
import { decodeClosure, type ClosureCommand } from '../core/encoding';
import type { FseqFile } from '../core/fseq';
import { CLOSURE_KINDS, EFFECT_LABELS, effectFamily, effectLabel, LIGHT_KINDS, newEffectId, placeEffects, type Effect, type EffectKind } from '../core/project';
import type { Simulation } from '../core/simulate';
import { formatTime } from '../core/validate';
import { columnLevel } from '../core/waveform';
import type { ChannelGroup, VehicleProfile } from '../core/vehicles';
import type { Peaks } from './audio';
import type { Playback } from './playback';
import type { Editor } from './useEditor';
import type { ChannelPreviews } from './channelPreviews';
import { channelFacts } from './channelInfo';
import { PART_DRAG_TYPE, PART_TOUCH_EVENT, PartCard, type PartTouch } from './Arrange';

const LABEL_W = 206;
/** Channel thumbnail beside each label. */
const THUMB_W = 30;
const RULER_H = 24;
const WAVE_H = 56;
/** Waveform layers, back to front. */
const WAVE_BANDS = [
  ['low', '#2f5fe0'],
  ['mid', '#f2a444'],
  ['high', '#f3f6fc'],
] as const;
const ROW_H = 20;
const GROUP_H = 26;
/** Closure rows are taller: they show how far open the closure is and take a target height for moves. */
const CLOSURE_H = 36;
/** The arrangement: the song's parts, under the waveform. */
const PARTS_H = 44;
const PARTS_Y = RULER_H + WAVE_H;
const HEADER_H = RULER_H + WAVE_H + PARTS_H;
/** Summary rows in the simple view. */
const SUMMARY_H = 44;
const EDGE_PX = 6;

const C = {
  bg: '#0f1114',
  drop: '#ff3b3b',
  rowAlt: '#131619',
  grid: '#20242a',
  gridMinor: '#181b20',
  beat: '#1a1e24',
  bar: '#2a3039',
  label: '#d4d8de',
  labelDim: '#737b86',
  group: '#8b93a0',
  wave: '#5b8def',
  playhead: '#ff3b3b',
  white: '#ffe7b0',
  amber: '#ffa21a',
  red: '#ff4a4a',
  position: '#e8eaee',
  range: 'rgba(232, 33, 39, 0.24)',
  rangeEdge: '#ff6a5f',
  selection: '#6ea8ff',
};

export const CLOSURE_COLORS: Record<ClosureCommand, string | undefined> = {
  idle: undefined,
  open: '#3fa45b',
  close: '#3b82d6',
  dance: '#a855f7',
  stop: '#e04848',
};

const GROUP_LABELS: Record<ChannelGroup, string> = {
  front: 'Front lights',
  rear: 'Rear lights',
  closures: 'Doors & closures',
  interior: 'Interior',
};

type Row =
  | { type: 'group'; label: string }
  | { type: 'light'; label: string; ids: string[]; color: string; note?: string; editable: boolean; summary?: boolean }
  | { type: 'moves'; label: string; ids: string[] }
  | { type: 'closure'; label: string; id: string; editable: true }
  | { type: 'rgb'; label: string; ids: [string, string, string]; note?: string };

function lightColor(id: string, group: ChannelGroup): string {
  if (/Turn|Repeater|SideMarker/.test(id)) return C.amber;
  if (group === 'rear' && !/reverse|license/i.test(id)) return C.red;
  return C.white;
}

/** The simple view: one row each for the front lights, the rear lights and everything that moves. */
function summaryRows(profile: VehicleProfile): Row[] {
  const lights = (group: ChannelGroup) => profile.channels.filter((c) => c.group === group && c.kind !== 'closure' && c.kind !== 'rgb').map((c) => c.id);
  const closures = profile.channels.filter((c) => c.kind === 'closure').map((c) => c.id);
  const rows: Row[] = [
    { type: 'light', label: 'Front lights', ids: lights('front'), color: C.white, editable: false, summary: true },
    { type: 'light', label: 'Rear lights', ids: lights('rear'), color: C.red, editable: false, summary: true },
  ];
  if (closures.length) rows.push({ type: 'moves', label: 'Doors & windows', ids: closures });
  return rows.filter((r) => r.type !== 'light' || r.ids.length > 0);
}

export function buildRows(profile: VehicleProfile, simple = false): Row[] {
  if (simple) return summaryRows(profile);
  const rows: Row[] = [];
  const merged = new Map<string, Extract<Row, { type: 'light' }>>();
  let group: ChannelGroup | undefined;
  for (const pc of profile.channels) {
    if (pc.group !== group) {
      group = pc.group;
      rows.push({ type: 'group', label: GROUP_LABELS[group] });
    }
    const name = pc.label ?? CHANNELS_BY_ID.get(pc.id)!.name;
    const note = pc.maybe ? { note: pc.maybe } : {};
    // Light bars: many LEDs, one row showing the brightest.
    if (pc.row) {
      const existing = merged.get(pc.row.key);
      if (existing) existing.ids.push(pc.id);
      else {
        const row: Extract<Row, { type: 'light' }> = { type: 'light', label: pc.row.label, ids: [pc.id], color: C.white, editable: false, ...note };
        merged.set(pc.row.key, row);
        rows.push(row);
      }
      continue;
    }
    if (pc.kind === 'closure') rows.push({ type: 'closure', label: name, id: pc.id, editable: true });
    else if (pc.kind === 'rgb') {
      if (!pc.id.endsWith('Red')) continue;
      const base = pc.id.slice(0, -3);
      rows.push({ type: 'rgb', label: name.replace(' (Red)', ''), ids: [`${base}Red`, `${base}Green`, `${base}Blue`], ...note });
    } else {
      rows.push({ type: 'light', label: name, ids: [pc.id], color: lightColor(pc.id, pc.group), editable: effectFamily(pc.id) === 'light', ...note });
    }
  }
  return rows;
}

/** Every channel a row shows. */
const rowIds = (r: Row): string[] => (r.type === 'closure' ? [r.id] : r.type === 'group' ? [] : r.ids);

const rowHeight = (r: Row) => (r.type === 'group' ? GROUP_H : r.type === 'closure' ? CLOSURE_H : r.type === 'moves' || (r.type === 'light' && r.summary) ? SUMMARY_H : ROW_H);
const rowChannel = (r: Row): string | undefined =>
  r.type === 'closure' ? r.id : r.type === 'light' && r.editable ? r.ids[0] : undefined;

/** Shortens text with an ellipsis so it fits in maxWidth pixels. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(1, w), h, Math.min(r, w / 2));
}

/** Zoom by a factor, to the whole show, or to a stretch of it (with a little room either side). */
export type ZoomTo = number | 'fit' | { startMs: number; endMs: number };

export interface Range {
  startMs: number;
  endMs: number;
}

interface View {
  startMs: number;
  pxPerSec: number;
  scrollY: number;
}

interface Props {
  /** Changes when a different show is opened; the view re-fits to it. */
  docKey: string;
  show: FseqFile;
  sim: Simulation;
  profile: VehicleProfile;
  peaks: Peaks | undefined;
  playback: Playback;
  editor: Editor;
  /** The part of the song that gets exported. */
  range: Range;
  onRangeChange: (range: Range) => void;
  /** The range was let go after a drag. */
  onRangeCommit?: () => void;
  /** Lets the toolbar zoom buttons drive the view. */
  zoomRef?: React.MutableRefObject<((factor: ZoomTo) => void) | undefined>;
  /** Beats, bars and sections: drawn as a grid, and effects snap to them. */
  analysis?: Analysis;
  /** Pictures of what each channel drives, from the 3D preview. */
  previews?: ChannelPreviews;
  /** Mirrors the selection to the other side of the car. */
  onMirror?: () => void;
  /** The arrangement: the song's parts, drawn under the music. */
  parts?: readonly Part[];
  /** A boundary is being dragged (`commit` false) or was let go (true). */
  onPartsChange?: (parts: Part[], commit: boolean) => void;
  /** A part kind was dropped on the song. */
  onPlacePart?: (kind: PartKind, atMs: number) => void;
  onPartChange?: (id: string, patch: Partial<Pick<Part, 'kind' | 'intensity' | 'doors' | 'unlinked' | 'locked'>>) => void;
  onPartRefresh?: (id: string) => void;
  onPartRemove?: (id: string) => void;
  /** Summary rows only: no channels, no drawing. */
  simple?: boolean;
}

export function Composer(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Latest props, read by the long-lived canvas handlers.
  const data = useRef(props);
  data.current = props;
  const redraw = useRef<{ full: () => void; frame: () => void; fit: () => void; watchPreviews?: () => void }>(undefined);
  const [hover, setHover] = useState<{ row: Row; top: number; bottom: number }>();
  /** Right-click menu: on an effect (acts on the selection) or on an empty spot of a row. */
  const [menu, setMenu] = useState<{ x: number; y: number; channel: string; timeMs: number; onEffect: boolean }>();
  /** The part whose card is open. */
  const [card, setCard] = useState<{ id: string; x: number }>();
  const cardId = useRef<string>(undefined);
  cardId.current = card?.id;

  useEffect(() => {
    const el = host.current!;
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const staticLayer = document.createElement('canvas');
    const sctx = staticLayer.getContext('2d')!;
    const view: View = { startMs: 0, pxPerSec: 40, scrollY: 0 };
    let width = 0;
    let height = 0;
    let dpr = 1;
    let playheadMs = data.current.playback.timeMs();
    let rowsFor: VehicleProfile | undefined;
    let rowsSimple = false;
    let rows: Row[] = [];
    let rowTops: number[] = [];
    let contentH = 0;
    /** Rows that take effects, in order, and each channel's place among them. */
    let lanes: number[] = [];
    let laneOf = new Map<string, number>();

    // Pointer drag in progress (declared early: drawing reads createPreview).
    type Drag =
      | { kind: 'seek' }
      | { kind: 'pan'; x0: number; y0: number; startMs: number; scrollY: number; moved: boolean }
      | { kind: 'part'; index: number; x0: number }
      | { kind: 'partEdge'; index: number; moved: boolean; x0: number; before: readonly Part[] }
      | { kind: 'range'; which: 'start' | 'end' | 'move'; grabMs: number; startMs: number; endMs: number }
      | { kind: 'create'; row: number; channel: string; anchorMs: number; moved: boolean; targetPct: number }
      | {
          kind: 'edit';
          edge: 'start' | 'end' | 'body';
          grabMs: number;
          /** The lane (editable row) the pointer grabbed, for moves between channels. */
          grabLane: number;
          originals: Effect[];
          snapshot: readonly Effect[];
          moved: boolean;
          clicked: Effect;
          additive: boolean;
          /** Ctrl/Cmd held: the drag moves copies and leaves the originals. */
          duplicate: boolean;
        }
      | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; base: ReadonlySet<string> };
    let drag: Drag | undefined;
    // Fingers on the timeline: two of them pinch to zoom and slide to scroll.
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; pxPerSec: number; anchorMs: number; midY: number } | undefined;
    let createPreview: { row: number; a: number; b: number } | undefined;
    /** Shown beside the pointer while dragging effects: where they'll land. */
    let dragLabel: { x: number; y: number; text: string } | undefined;
    /** Where the pointer rests over the timeline: a faint line and its time in the ruler. */
    let hoverX: number | undefined;
    /** A part dragged from the palette is over the song: where it would start. */
    let partDropMs: number | undefined;
    let partDropOn: 'playhead' | 'bar' | 'beat' | undefined;
    /** The edge of a part being dragged: a line up through the music, to line it up by. */
    let partGuide: { ms: number; on?: 'playhead' | 'bar' | 'beat' } | undefined;

    const d = () => data.current;
    const durationMs = () => d().show.frameCount * d().show.stepTimeMs;
    const timelineW = () => Math.max(1, width - LABEL_W);
    const xOf = (ms: number) => LABEL_W + ((ms - view.startMs) / 1000) * view.pxPerSec;
    const msOf = (x: number) => view.startMs + ((x - LABEL_W) / view.pxPerSec) * 1000;

    function layoutRows() {
      if (rowsFor === d().profile && rowsSimple === !!d().simple) return;
      rowsFor = d().profile;
      rowsSimple = !!d().simple;
      rows = buildRows(rowsFor, rowsSimple);
      rowTops = [];
      let y = 0;
      for (const r of rows) {
        rowTops.push(y);
        y += rowHeight(r);
      }
      contentH = y;
      lanes = rows.flatMap((r, i) => (rowChannel(r) ? [i] : []));
      laneOf = new Map(lanes.map((r, i) => [rowChannel(rows[r]!)!, i]));
    }

    function clampView() {
      const minPx = timelineW() / Math.max(1, durationMs() / 1000);
      view.pxPerSec = Math.min(1200, Math.max(minPx, view.pxPerSec));
      const visibleMs = (timelineW() / view.pxPerSec) * 1000;
      view.startMs = Math.max(0, Math.min(view.startMs, durationMs() - visibleMs));
      view.scrollY = Math.max(0, Math.min(view.scrollY, contentH - (height - HEADER_H)));
    }

    /** Grid step for snapping and minor lines: the smallest that's at least 8 px. */
    function gridMs() {
      const steps = [20, 50, 100, 250, 500, 1000, 2000, 5000];
      return steps.find((s) => (s / 1000) * view.pxPerSec >= 8) ?? 5000;
    }

    function effectsByChannel(): Map<string, Effect[]> {
      const map = new Map<string, Effect[]>();
      for (const e of d().editor.project?.effects ?? []) {
        const list = map.get(e.channel);
        if (list) list.push(e);
        else map.set(e.channel, [e]);
      }
      return map;
    }

    function drawStatic() {
      const { show, sim, peaks, editor } = d();
      layoutRows();
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.fillStyle = C.bg;
      sctx.fillRect(0, 0, width, height);
      const t0 = view.startMs;
      const t1 = msOf(width);
      const msPerPx = 1000 / view.pxPerSec;
      const frameOf = (ms: number) => Math.max(0, Math.min(sim.frameCount, Math.floor(ms / sim.stepTimeMs)));
      const byChannel = effectsByChannel();

      // Beat grid (bars brighter) when the song has been analyzed, else a time grid.
      const a = d().analysis;
      if (a && a.beats.length > 1) {
        const pxPerBeat = (60 / a.bpm) * view.pxPerSec;
        const bars = new Set(a.downbeats);
        for (const b of a.beats) {
          if (b < t0 || b > t1) continue;
          const bar = bars.has(b);
          if (!bar && pxPerBeat < 6) continue;
          sctx.fillStyle = bar ? C.bar : C.beat;
          sctx.fillRect(Math.round(xOf(b)), HEADER_H, 1, height - HEADER_H);
        }
      } else {
        const minor = gridMs();
        if ((minor / 1000) * view.pxPerSec >= 10) {
          sctx.fillStyle = C.gridMinor;
          for (let ms = Math.floor(t0 / minor) * minor; ms <= t1; ms += minor) {
            const x = xOf(ms);
            if (x >= LABEL_W) sctx.fillRect(Math.round(x), HEADER_H, 1, height - HEADER_H);
          }
        }
      }

      sctx.save();
      sctx.beginPath();
      sctx.rect(0, HEADER_H, width, height - HEADER_H);
      sctx.clip();
      rows.forEach((row, i) => {
        const y = HEADER_H + rowTops[i]! - view.scrollY;
        const h = rowHeight(row);
        if (y + h < HEADER_H || y > height) return;
        if (row.type === 'group') {
          sctx.fillStyle = C.bg;
          sctx.fillRect(LABEL_W, y, width - LABEL_W, h);
          sctx.fillStyle = C.grid;
          sctx.fillRect(LABEL_W, y + h - 1, width - LABEL_W, 1);
          return;
        }
        if (i % 2) {
          sctx.fillStyle = C.rowAlt;
          sctx.fillRect(LABEL_W, y, width - LABEL_W, h);
        }

        if (row.type === 'moves') {
          // Every closure's commands, overlaid: when something moves, and how.
          const fa = frameOf(t0);
          const fb = Math.min(sim.frameCount, frameOf(t1) + 1);
          for (const id of row.ids) {
            const def = CHANNELS_BY_ID.get(id)!;
            if (def.index >= show.channelCount) continue;
            const byteAt = (f: number) => show.data[f * show.channelCount + def.index]!;
            let runStart = fa;
            let runCmd = decodeClosure(byteAt(fa));
            const flush = (end: number) => {
              const color = CLOSURE_COLORS[runCmd];
              if (!color) return;
              const xa = xOf(runStart * sim.stepTimeMs);
              const xb = Math.max(xa + 3, xOf(end * sim.stepTimeMs));
              sctx.fillStyle = color;
              sctx.globalAlpha = 0.4;
              roundRect(sctx, xa, y + 8, xb - xa, h - 16, 4);
              sctx.fill();
              sctx.globalAlpha = 1;
            };
            for (let f = fa + 1; f < fb; f++) {
              const cmd = decodeClosure(byteAt(f));
              if (cmd !== runCmd) {
                flush(f);
                runStart = f;
                runCmd = cmd;
              }
            }
            flush(fb);
          }
        } else if (row.type === 'light' || row.type === 'rgb') {
          const tracks = row.ids.map((id) => sim.levels.get(id));
          for (let x = LABEL_W; x < width; x++) {
            const a = frameOf(msOf(x));
            const b = Math.max(a + 1, frameOf(msOf(x) + msPerPx));
            let peak = 0;
            const rgb = [0, 0, 0];
            let lit = 0;
            tracks.forEach((track, ti) => {
              if (!track) return;
              let top = 0;
              for (let f = a; f < b && f < sim.frameCount; f++) {
                const l = track[f]!;
                if (ti < 3 && l > rgb[ti]!) rgb[ti] = l;
                if (l > top) top = l;
              }
              if (top > peak) peak = top;
              if (top > 0.01) lit++;
            });
            if (peak <= 0.01) continue;
            if (row.type === 'light' && row.summary) {
              // Summary rows: taller the more lights are on.
              const share = Math.min(1, 0.12 + lit / Math.max(4, tracks.length * 0.6));
              const barH = Math.max(3, share * (h - 10));
              sctx.fillStyle = row.color;
              sctx.globalAlpha = 0.35 + 0.55 * peak;
              sctx.fillRect(x, y + h - 5 - barH, 1, barH);
              continue;
            }
            const barH = Math.max(2, peak * (h - 6));
            sctx.fillStyle =
              row.type === 'rgb'
                ? `rgb(${Math.round(rgb[0]! * 255)},${Math.round(rgb[1]! * 255)},${Math.round(rgb[2]! * 255)})`
                : row.color;
            sctx.globalAlpha = 0.3 + 0.6 * peak;
            sctx.fillRect(x, y + h - 3 - barH, 1, barH);
          }
          sctx.globalAlpha = 1;
        } else {
          // Closure command blocks from the compiled show, plus how open it is.
          const def = CHANNELS_BY_ID.get(row.id)!;
          const fa = frameOf(t0);
          const fb = Math.min(sim.frameCount, frameOf(t1) + 1);
          const byteAt = (f: number) => (def.index < show.channelCount ? show.data[f * show.channelCount + def.index]! : 0);
          let runStart = fa;
          let runCmd = decodeClosure(byteAt(fa));
          const flush = (end: number) => {
            const color = CLOSURE_COLORS[runCmd];
            if (!color) return;
            const xa = xOf(runStart * sim.stepTimeMs);
            const xb = Math.max(xa + 2, xOf(end * sim.stepTimeMs));
            sctx.fillStyle = color;
            sctx.globalAlpha = 0.5;
            roundRect(sctx, xa, y + 3, xb - xa, h - 6, 3);
            sctx.fill();
            sctx.globalAlpha = 1;
          };
          for (let f = fa + 1; f < fb; f++) {
            const cmd = decodeClosure(byteAt(f));
            if (cmd !== runCmd) {
              flush(f);
              runStart = f;
              runCmd = cmd;
            }
          }
          flush(fb);
          const track = sim.closures.get(row.id);
          if (track) {
            // How far open, as a filled area (top of the row = fully open), with a halfway guide.
            sctx.fillStyle = 'rgba(255,255,255,0.06)';
            for (let gx = LABEL_W; gx < width; gx += 6) sctx.fillRect(gx, Math.round(y + h / 2), 3, 1);
            sctx.beginPath();
            sctx.moveTo(LABEL_W, y + h - 4);
            for (let x = LABEL_W; x < width; x++) {
              const f = Math.min(sim.frameCount - 1, frameOf(msOf(x)));
              sctx.lineTo(x, y + h - 4 - track.position[f]! * (h - 8));
            }
            sctx.lineTo(width, y + h - 4);
            sctx.closePath();
            sctx.fillStyle = C.position;
            sctx.globalAlpha = 0.16;
            sctx.fill();
            sctx.globalAlpha = 0.85;
            sctx.strokeStyle = C.position;
            sctx.lineWidth = 1.25;
            sctx.beginPath();
            for (let x = LABEL_W; x < width; x++) {
              const f = Math.min(sim.frameCount - 1, frameOf(msOf(x)));
              const py = y + h - 4 - track.position[f]! * (h - 8);
              if (x === LABEL_W) sctx.moveTo(x, py);
              else sctx.lineTo(x, py);
            }
            sctx.stroke();
            sctx.globalAlpha = 1;
          }
        }

        // Editable effects on this row: outlined blocks with labels.
        const channel = rowChannel(row);
        if (channel) {
          for (const e of byChannel.get(channel) ?? []) {
            if (e.endMs < t0 || e.startMs > t1) continue;
            const xa = xOf(e.startMs);
            const w = Math.max(2, xOf(e.endMs) - xa);
            const selected = editor.selection.has(e.id);
            roundRect(sctx, xa + 0.5, y + 2.5, w - 1, h - 5, 4);
            sctx.fillStyle = selected ? 'rgba(110, 168, 255, 0.22)' : 'rgba(255, 255, 255, 0.04)';
            sctx.fill();
            sctx.lineWidth = selected ? 1.5 : 1;
            sctx.strokeStyle = selected ? C.selection : 'rgba(255, 255, 255, 0.28)';
            sctx.stroke();
            if (w > 46) {
              sctx.fillStyle = selected ? '#fff' : 'rgba(255,255,255,0.78)';
              sctx.font = '500 10px Inter Variable, system-ui, sans-serif';
              sctx.fillText(fitText(sctx, effectLabel(e), w - 10), Math.max(xa, LABEL_W) + 5, y + h / 2 + 3.5);
            }
            if (selected && w > 14) {
              sctx.fillStyle = C.selection;
              sctx.fillRect(xa + 1, y + 6, 2, h - 12);
              sctx.fillRect(xa + w - 3, y + 6, 2, h - 12);
            }
          }
        }
      });

      // Labels column
      sctx.fillStyle = C.bg;
      sctx.fillRect(0, HEADER_H, LABEL_W, height - HEADER_H);
      rows.forEach((row, i) => {
        const y = HEADER_H + rowTops[i]! - view.scrollY;
        if (y + rowHeight(row) < HEADER_H || y > height) return;
        if (row.type === 'group') {
          sctx.fillStyle = C.group;
          sctx.font = '600 10.5px Inter Variable, system-ui, sans-serif';
          sctx.fillText(row.label.toUpperCase(), 14, y + 17);
          return;
        }
        const note = 'note' in row ? row.note : undefined;
        const editable = 'editable' in row && row.editable;
        const h = rowHeight(row);
        const summary = row.type === 'moves' || (row.type === 'light' && !!row.summary);
        const pic = summary ? undefined : d().previews?.get(rowIds(row));
        const textX = summary ? 14 : 18 + THUMB_W + 6;
        if (pic) {
          const th = h - 4;
          const tw = Math.min(THUMB_W, (th * pic.image.width) / pic.image.height);
          sctx.save();
          roundRect(sctx, 14, y + 2, tw, th, 3);
          sctx.clip();
          // Crop the middle of the picture to the thumbnail's shape.
          const sw = (pic.image.height * tw) / th;
          sctx.drawImage(pic.image, (pic.image.width - sw) / 2, 0, sw, pic.image.height, 14, y + 2, tw, th);
          sctx.restore();
        }
        sctx.font = '12px Inter Variable, system-ui, sans-serif';
        sctx.fillStyle = note ? C.labelDim : editable || summary ? C.label : C.labelDim;
        sctx.fillText(fitText(sctx, row.label + (note ? ' *' : ''), LABEL_W - textX - 22), textX, y + h / 2 + 4);
        if (!editable && !summary) {
          // Small lock: shown, not editable yet (light bars, RGB).
          sctx.fillStyle = '#4a515b';
          const ly = y + h / 2 - 1;
          sctx.fillRect(LABEL_W - 18, ly, 7, 6);
          sctx.strokeStyle = '#4a515b';
          sctx.lineWidth = 1.2;
          sctx.beginPath();
          sctx.arc(LABEL_W - 14.5, ly, 2.4, Math.PI, 0);
          sctx.stroke();
        }
      });
      sctx.fillStyle = C.grid;
      sctx.fillRect(LABEL_W - 1, HEADER_H, 1, height - HEADER_H);
      sctx.restore();

      // Ruler
      sctx.fillStyle = '#0b0d10';
      sctx.fillRect(0, 0, width, HEADER_H);
      const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];
      const step = steps.find((s) => s * view.pxPerSec >= 80) ?? 120;
      sctx.font = '10px Inter Variable, system-ui, sans-serif';
      for (let s = Math.floor(t0 / 1000 / step) * step; s * 1000 <= t1; s += step) {
        const x = xOf(s * 1000);
        if (x < LABEL_W) continue;
        sctx.fillStyle = C.grid;
        sctx.fillRect(Math.round(x), 0, 1, height);
        sctx.fillStyle = C.labelDim;
        sctx.fillText(formatTime(s * 1000).replace(/\.0$/, ''), x + 4, 15);
      }

      // Waveform
      const midY = RULER_H + WAVE_H / 2;
      sctx.fillStyle = '#0d1014';
      sctx.fillRect(LABEL_W, RULER_H, width - LABEL_W, WAVE_H);
      if (peaks) {
        // Bass at the back, mids over it, highs on top: each as tall as that band is loud.
        const half = WAVE_H / 2 - 3;
        for (const [band, color] of WAVE_BANDS) {
          const levels = peaks[band];
          sctx.fillStyle = color;
          for (let x = LABEL_W; x < width; x++) {
            const a = Math.floor(msOf(x) / peaks.bucketMs);
            const b = Math.max(a + 1, Math.floor((msOf(x) + msPerPx) / peaks.bucketMs));
            const h = columnLevel(levels, a, b) * half;
            if (h >= 0.5) sctx.fillRect(x, midY - h, 1, h * 2);
          }
        }
      }
      // The arrangement: each part as a block under the waveform, with a line up through the music where it starts.
      // It's the main thing to work with in Auto view, so it's the boldest band on the timeline.
      sctx.fillStyle = '#0d1014';
      sctx.fillRect(LABEL_W, PARTS_Y, width - LABEL_W, PARTS_H);
      const parts = d().parts ?? [];
      const top = PARTS_Y + 4;
      const bh = PARTS_H - 8;
      const brief = (ms: number) => formatTime(ms).replace(/\.\d$/, '');
      const empty = parts.length > 0 && parts.every((p) => p.kind === 'dark');
      parts.forEach((part, i) => {
        if (part.endMs < t0 || part.startMs > t1) return;
        const xa = Math.max(LABEL_W, xOf(part.startMs));
        const xb = Math.min(width, xOf(part.endMs));
        if (xb - xa < 4) return;
        const { color, label } = PARTS[part.kind];
        const open = cardId.current === part.id;
        const dark = part.kind === 'dark';
        if (i > 0 && xOf(part.startMs) >= LABEL_W) {
          sctx.fillStyle = color;
          sctx.globalAlpha = 0.55;
          sctx.fillRect(Math.round(xa), RULER_H, 1, WAVE_H);
          sctx.globalAlpha = 1;
        }
        roundRect(sctx, xa + 1, top, xb - xa - 2, bh, 7);
        if (dark) {
          // Nothing here yet: an empty slot, not a block.
          sctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
          sctx.fill();
          sctx.setLineDash([5, 4]);
          sctx.strokeStyle = open ? '#fff' : 'rgba(255, 255, 255, 0.22)';
          sctx.lineWidth = 1;
          sctx.stroke();
          sctx.setLineDash([]);
        } else {
          const grad = sctx.createLinearGradient(0, top, 0, top + bh);
          grad.addColorStop(0, color);
          grad.addColorStop(1, color);
          sctx.fillStyle = grad;
          sctx.globalAlpha = open ? 0.95 : 0.72;
          sctx.fill();
          sctx.globalAlpha = 1;
          // A lighter top edge, so each block reads as a raised tile.
          sctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
          sctx.fillRect(xa + 6, top + 1, Math.max(0, xb - xa - 12), 1);
          if (open) {
            sctx.strokeStyle = '#fff';
            sctx.lineWidth = 2;
            sctx.stroke();
          }
        }
        if (empty) return;
        const marks = `${part.edited ? ' ✎' : ''}${part.unlinked ? ' ·' : ''}`;
        // A locked part shows a small padlock before its name.
        const lockW = part.locked && xb - xa > 26 ? 13 : 0;
        const two = xb - xa > 64;
        const nameY = top + (two ? bh / 2 - 2 : bh / 2 + 4.5);
        if (lockW) {
          const lx = xa + 11;
          const ly = nameY - 4;
          sctx.fillStyle = '#fff';
          sctx.strokeStyle = '#fff';
          sctx.lineWidth = 1.4;
          sctx.fillRect(lx, ly - 1, 8, 6);
          sctx.beginPath();
          sctx.arc(lx + 4, ly - 1, 2.6, Math.PI, 0);
          sctx.stroke();
        }
        if (xb - xa <= 30 + lockW) return;
        sctx.font = '700 12.5px Inter Variable, system-ui, sans-serif';
        sctx.fillStyle = dark ? '#8d95a1' : '#fff';
        if (!dark) {
          sctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
          sctx.shadowBlur = 3;
        }
        sctx.fillText(fitText(sctx, (dark ? 'Dark' : label) + marks, xb - xa - 20 - lockW), xa + 11 + lockW, nameY);
        if (two) {
          sctx.font = '500 10px Inter Variable, system-ui, sans-serif';
          sctx.fillStyle = dark ? '#6c737e' : 'rgba(255, 255, 255, 0.8)';
          sctx.fillText(fitText(sctx, `${brief(part.startMs)} – ${brief(part.endMs)}`, xb - xa - 20), xa + 11, nameY + 14);
        }
        sctx.shadowBlur = 0;
      });
      const note = !parts.length
        ? peaks
          ? a
            ? ''
            : 'Listening to the song…'
          : 'Add a song to arrange the show in parts'
        : empty
          ? d().onPlacePart
            ? 'Drag a part here to start your show: an Intro, a Verse, a Drop…'
            : ''
          : '';
      if (note) {
        sctx.fillStyle = empty ? '#c7cdd6' : C.labelDim;
        sctx.font = `${empty ? '550 12.5px' : '11px'} Inter Variable, system-ui, sans-serif`;
        sctx.fillText(fitText(sctx, note, width - LABEL_W - 32), LABEL_W + 16, PARTS_Y + PARTS_H / 2 + 4);
      }
      sctx.fillStyle = '#0b0d10';
      sctx.fillRect(0, 0, LABEL_W, HEADER_H);
      sctx.fillStyle = C.labelDim;
      sctx.font = '600 10.5px Inter Variable, system-ui, sans-serif';
      sctx.fillText(peaks ? 'MUSIC' : 'MUSIC (NONE)', 14, RULER_H + 18);
      if (peaks) {
        // What the waveform's colors are.
        sctx.font = '10px Inter Variable, system-ui, sans-serif';
        let lx = 14;
        for (const [band, color] of WAVE_BANDS) {
          const word = { low: 'bass', mid: 'mids', high: 'highs' }[band];
          sctx.fillStyle = color;
          sctx.fillRect(lx, RULER_H + 26, 7, 7);
          sctx.fillStyle = C.labelDim;
          sctx.fillText(word, lx + 10, RULER_H + 33);
          lx += 18 + sctx.measureText(word).width;
        }
      }
      // The parts get the label column's one bright heading.
      sctx.fillStyle = '#fff';
      sctx.font = '700 12px Inter Variable, system-ui, sans-serif';
      sctx.fillText('PARTS', 14, PARTS_Y + PARTS_H / 2 - 1);
      sctx.fillStyle = C.labelDim;
      sctx.font = '10px Inter Variable, system-ui, sans-serif';
      sctx.fillText(d().onPlacePart ? 'drag, stretch, click' : '', 14, PARTS_Y + PARTS_H / 2 + 13);
      if (a?.bpm) {
        sctx.font = '10px Inter Variable, system-ui, sans-serif';
        sctx.fillText(`${Math.round(a.bpm)} BPM`, 14, RULER_H + 48);
      }
      sctx.fillStyle = C.grid;
      sctx.fillRect(0, HEADER_H - 1, width, 1);
    }

    function drawFrame() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(staticLayer, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Export range: dim what's outside it, mark it on the ruler with handles.
      const { startMs, endMs } = d().range;
      const xa = Math.max(LABEL_W, xOf(startMs));
      const xb = Math.min(width, xOf(endMs));
      ctx.fillStyle = 'rgba(5, 6, 8, 0.55)';
      if (xa > LABEL_W) ctx.fillRect(LABEL_W, RULER_H, xa - LABEL_W, height - RULER_H);
      if (xb < width) ctx.fillRect(xb, RULER_H, width - xb, height - RULER_H);
      if (xb > xa) {
        ctx.fillStyle = C.range;
        ctx.fillRect(xa, 0, xb - xa, RULER_H);
        ctx.fillStyle = '#fff';
        ctx.font = '600 10px Inter Variable, system-ui, sans-serif';
        if (xb - xa > 130) ctx.fillText(`EXPORT  ${formatTime(endMs - startMs)}`, xa + 9, 16);
      }
      ctx.fillStyle = C.rangeEdge;
      for (const ms of [startMs, endMs]) {
        const hx = xOf(ms);
        if (hx < LABEL_W - 4 || hx > width + 4) continue;
        ctx.fillRect(hx - 1.5, 0, 3, PARTS_Y);
        roundRect(ctx, hx - 5, 4, 10, 15, 3);
        ctx.fill();
      }

      // A part being dragged in from the palette: where it would start, and what it would take over.
      if (partDropMs !== undefined) {
        const under = (d().parts ?? []).find((p) => partDropMs! >= p.startMs && partDropMs! < p.endMs);
        const px = xOf(partDropMs);
        if (under) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.fillRect(px, RULER_H, Math.min(width, xOf(under.endMs)) - px, HEADER_H - RULER_H);
        }
        ctx.fillStyle = '#fff';
        ctx.fillRect(Math.round(px) - 1, RULER_H, 2, HEADER_H - RULER_H);
        const text = `Starts at ${fineTime(partDropMs)}${partDropOn ? ON_LABEL[partDropOn] : ''}`;
        ctx.font = '600 11px Inter Variable, system-ui, sans-serif';
        const w = ctx.measureText(text).width + 14;
        const lx = Math.max(LABEL_W + 2, Math.min(width - w - 4, px + 8));
        ctx.fillStyle = '#fff';
        roundRect(ctx, lx, RULER_H + 4, w, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#0b0d10';
        ctx.fillText(text, lx + 7, RULER_H + 18);
      }

      // A part's edge on the move: a line through the music and down the tracks, brighter when it sits on the playhead, a bar or a beat.
      if (partGuide) {
        const gx = Math.round(xOf(partGuide.ms));
        if (gx >= LABEL_W) {
          ctx.fillStyle = partGuide.on === 'playhead' ? '#ff5a5f' : partGuide.on ? '#ffffff' : 'rgba(255, 255, 255, 0.75)';
          ctx.fillRect(gx - (partGuide.on ? 1 : 0), RULER_H, partGuide.on ? 2 : 1, HEADER_H - RULER_H);
          ctx.globalAlpha = 0.3;
          ctx.fillRect(gx, HEADER_H, 1, height - HEADER_H);
          ctx.globalAlpha = 1;
        }
      }

      if (hoverX !== undefined && !drag && hoverX >= LABEL_W) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.fillRect(Math.round(hoverX), 0, 1, height);
        const label = formatTime(Math.max(0, Math.min(durationMs(), msOf(hoverX))));
        ctx.font = '600 10.5px Inter, system-ui, sans-serif';
        const w = ctx.measureText(label).width + 10;
        const lx = Math.min(width - w - 2, hoverX + 5);
        ctx.fillStyle = 'rgba(38, 43, 51, 0.95)';
        roundRect(ctx, lx, 3, w, 16, 4);
        ctx.fill();
        ctx.fillStyle = '#e8eaed';
        ctx.fillText(label, lx + 5, 14.5);
      }
      const x = xOf(playheadMs);
      if (x >= LABEL_W && x <= width) {
        ctx.fillStyle = C.playhead;
        ctx.fillRect(Math.round(x) - 1, 0, 2, height);
        ctx.beginPath();
        ctx.moveTo(x - 6, 0);
        ctx.lineTo(x + 6, 0);
        ctx.lineTo(x, 8);
        ctx.fill();
      }
      if (drag?.kind === 'marquee') {
        const x0 = Math.min(drag.x0, drag.x1);
        const y0 = Math.min(drag.y0, drag.y1);
        ctx.fillStyle = 'rgba(110, 168, 255, 0.12)';
        ctx.strokeStyle = C.selection;
        ctx.lineWidth = 1;
        ctx.fillRect(x0, y0, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
      }
      if (dragLabel) {
        ctx.font = '600 10.5px Inter Variable, system-ui, sans-serif';
        const w = ctx.measureText(dragLabel.text).width + 14;
        const lx = Math.min(width - w - 4, dragLabel.x + 14);
        const ly = Math.max(HEADER_H + 2, dragLabel.y - 30);
        ctx.fillStyle = 'rgba(22, 25, 30, 0.95)';
        roundRect(ctx, lx, ly, w, 20, 5);
        ctx.fill();
        ctx.strokeStyle = C.selection;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.fillText(dragLabel.text, lx + 7, ly + 14);
      }
      if (createPreview) {
        const y = HEADER_H + rowTops[createPreview.row]! - view.scrollY;
        ctx.strokeStyle = C.selection;
        ctx.setLineDash([4, 3]);
        roundRect(ctx, xOf(createPreview.a) + 0.5, y + 2.5, xOf(createPreview.b) - xOf(createPreview.a), rowHeight(rows[createPreview.row]!) - 5, 4);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    function full() {
      layoutRows();
      clampView();
      drawStatic();
      drawFrame();
    }

    function fit() {
      view.startMs = 0;
      view.pxPerSec = 0; // clamped up to "whole show fits"
      view.scrollY = 0;
      full();
    }

    function zoom(factor: ZoomTo) {
      if (factor === 'fit') return fit();
      if (typeof factor === 'object') {
        const pad = (factor.endMs - factor.startMs) * 0.08;
        view.pxPerSec = timelineW() / Math.max(1, (factor.endMs - factor.startMs + pad * 2) / 1000);
        clampView();
        view.startMs = factor.startMs - pad;
        return full();
      }
      // Zoom around the playhead when it's in view (so zooming in lands on what you're listening to), else the middle.
      const visibleMs = (timelineW() / view.pxPerSec) * 1000;
      const anchorMs = playheadMs >= view.startMs && playheadMs <= view.startMs + visibleMs ? playheadMs : view.startMs + visibleMs / 2;
      const at = (anchorMs - view.startMs) / visibleMs;
      view.pxPerSec *= factor;
      clampView();
      view.startMs = anchorMs - at * (timelineW() / view.pxPerSec) * 1000;
      full();
    }
    redraw.current = { full, frame: drawFrame, fit };
    if (d().zoomRef) d().zoomRef!.current = zoom;
    // Lets automated browser checks find things on the canvas during development.
    if (import.meta.env.DEV) Object.assign(window, { __view: () => ({ ...view, labelW: LABEL_W, partsY: PARTS_Y, headerH: HEADER_H }) });

    let fitted = false;
    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = el.clientWidth;
      height = el.clientHeight;
      for (const c of [cv, staticLayer]) {
        c.width = Math.max(1, Math.round(width * dpr));
        c.height = Math.max(1, Math.round(height * dpr));
      }
      cv.style.width = `${width}px`;
      cv.style.height = `${height}px`;
      if (!fitted && width > LABEL_W) {
        fitted = true;
        view.pxPerSec = 0;
      }
      full();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const unsubscribe = d().playback.subscribe((t) => {
      playheadMs = t;
      const visibleMs = (timelineW() / view.pxPerSec) * 1000;
      if (d().playback.isPlaying && (t > view.startMs + visibleMs * 0.92 || t < view.startMs)) {
        view.startMs = t - visibleMs * 0.08;
        full();
      } else drawFrame();
    });

    function onWheel(e: WheelEvent) {
      e.preventDefault();
      const mx = e.clientX - cv.getBoundingClientRect().left;
      const overMusic = e.clientY - cv.getBoundingClientRect().top < HEADER_H && Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey;
      // Ctrl/Cmd + scroll zooms anywhere; over the ruler, the music and the parts, plain scrolling does too.
      if (e.ctrlKey || e.metaKey || overMusic) {
        const anchorX = Math.max(LABEL_W, mx);
        const anchor = msOf(anchorX);
        view.pxPerSec *= Math.exp(-e.deltaY * 0.0025);
        clampView();
        view.startMs = anchor - ((anchorX - LABEL_W) / view.pxPerSec) * 1000;
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        view.startMs += ((e.shiftKey ? e.deltaY : e.deltaX) / view.pxPerSec) * 1000;
      } else {
        view.scrollY += e.deltaY;
      }
      full();
    }

    // --- Pointer interactions -------------------------------------------------

    type Hit =
      | { zone: 'none' }
      | { zone: 'rangeStart' | 'rangeEnd' | 'rangeMove' | 'seek' }
      | { zone: 'part'; index: number }
      | { zone: 'partEdge'; index: number }
      | { zone: 'effect'; effect: Effect; edge: 'start' | 'end' | 'body'; row: number }
      | { zone: 'empty'; row: number; channel: string };

    function rowAt(y: number): number {
      const cy = y - HEADER_H + view.scrollY;
      for (let i = rows.length - 1; i >= 0; i--) if (cy >= rowTops[i]!) return i;
      return -1;
    }

    /** On a closure row, how far open a height means (top = fully open), in steps of 5%. */
    function pctAt(row: number, y: number): number {
      const top = HEADER_H + rowTops[row]! - view.scrollY;
      const h = rowHeight(rows[row]!);
      const p = 1 - (y - top - 4) / (h - 8);
      return Math.round(Math.min(1, Math.max(0, p)) * 20) * 5;
    }

    /** The lane under (or nearest below) a y position, for dragging between channels. */
    function laneAt(y: number): number {
      const r = rowAt(y);
      let best = 0;
      for (let i = 0; i < lanes.length; i++) if (lanes[i]! <= r) best = i;
      return best;
    }

    function hit(x: number, y: number, coarse = false): Hit {
      // Fingers need a wider target than a mouse pointer.
      const partSlop = coarse ? 16 : 5;
      const rangeSlop = coarse ? 18 : 7;
      if (x < LABEL_W) return { zone: 'none' };
      if (y < HEADER_H) {
        const { startMs, endMs } = d().range;
        if (y >= PARTS_Y) {
          const parts = d().parts ?? [];
          if (!parts.length) return { zone: 'none' };
          if (d().onPartsChange) {
            const edge = parts.findIndex((p, i) => i > 0 && Math.abs(x - xOf(p.startMs)) <= partSlop);
            if (edge > 0) return { zone: 'partEdge', index: edge };
          }
          const t = msOf(x);
          const index = parts.findIndex((p) => t >= p.startMs && t < p.endMs);
          return index >= 0 ? { zone: 'part', index } : { zone: 'none' };
        }
        if (Math.abs(x - xOf(startMs)) <= rangeSlop && (!coarse || Math.abs(x - xOf(startMs)) <= Math.abs(x - xOf(endMs)))) return { zone: 'rangeStart' };
        if (Math.abs(x - xOf(endMs)) <= rangeSlop) return { zone: 'rangeEnd' };
        if (y < RULER_H && x > xOf(startMs) && x < xOf(endMs)) return { zone: 'rangeMove' };
        return { zone: 'seek' };
      }
      const r = rowAt(y);
      const row = rows[r];
      const channel = row && rowChannel(row);
      if (!row || !channel || !d().editor.project) return { zone: 'seek' };
      const effects = d().editor.project!.effects;
      for (let i = effects.length - 1; i >= 0; i--) {
        const e = effects[i]!;
        if (e.channel !== channel) continue;
        const xa = xOf(e.startMs);
        const xb = xOf(e.endMs);
        if (x < xa - 3 || x > xb + 3) continue;
        const edgeZone = xb - xa > EDGE_PX * 3 ? EDGE_PX : 3;
        const edge = x - xa < edgeZone ? 'start' : xb - x < edgeZone ? 'end' : 'body';
        return { zone: 'effect', effect: e, edge, row: r };
      }
      return { zone: 'empty', row: r, channel };
    }

    /**
     * Snaps to beats when the song has been analyzed (halves, quarters and
     * eighths as you zoom in), else to the time grid. Alt turns snapping off.
     */
    function snapMs(ms: number, alt: boolean) {
      const clamp = (v: number) => Math.max(0, Math.min(durationMs(), v));
      if (alt || !d().editor.snap) return clamp(Math.round(ms / d().show.stepTimeMs) * d().show.stepTimeMs);
      const beats = d().analysis?.beats;
      if (beats && beats.length > 1 && ms >= beats[0]! && ms < beats[beats.length - 1]!) {
        let lo = 0;
        let hi = beats.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (beats[mid]! <= ms) lo = mid;
          else hi = mid;
        }
        const interval = beats[hi]! - beats[lo]!;
        const pxPerBeat = (interval / 1000) * view.pxPerSec;
        const division = [8, 4, 2, 1].find((n) => pxPerBeat / n >= 10) ?? 1;
        const step = interval / division;
        return clamp(beats[lo]! + Math.round((ms - beats[lo]!) / step) * step);
      }
      const step = gridMs();
      return clamp(Math.round(ms / step) * step);
    }

    /**
     * Where a part's edge lands: anywhere, to the frame, with a gentle pull
     * toward the playhead, bar lines and beats when the pointer is within a
     * few pixels of one (Alt: no pull at all).
     */
    function snapPart(ms: number, alt: boolean): { ms: number; on?: 'playhead' | 'bar' | 'beat' } {
      const free = snapMs(ms, true);
      if (alt) return { ms: free };
      const near = (t: number, px: number) => Math.abs(t - ms) * (view.pxPerSec / 1000) <= px;
      const closest = (xs: number[] | undefined) => (xs?.length ? xs.reduce((best, b) => (Math.abs(b - ms) < Math.abs(best - ms) ? b : best), xs[0]!) : undefined);
      const head = d().playback.timeMs();
      if (!d().playback.isPlaying && near(head, 8)) return { ms: head, on: 'playhead' };
      const bar = closest(d().analysis?.downbeats);
      if (bar !== undefined && near(bar, 6)) return { ms: bar, on: 'bar' };
      const beat = closest(d().analysis?.beats);
      if (beat !== undefined && near(beat, 4)) return { ms: beat, on: 'beat' };
      return { ms: free };
    }
    /** A part dropped from the palette starts at the playhead while paused (Alt, or while playing: under the pointer). */
    function dropAt(x: number, alt: boolean): { ms: number; on?: 'playhead' | 'bar' | 'beat' } | undefined {
      if (x < LABEL_W) return undefined;
      const clamp = (v: number) => Math.max(0, Math.min(durationMs() - 1, v));
      if (!alt && !d().playback.isPlaying) return { ms: clamp(d().playback.timeMs()), on: 'playhead' };
      const at = snapPart(clamp(msOf(x)), alt);
      return { ...at, ms: clamp(at.ms) };
    }
    /** Time to the hundredth, for lining a part up. */
    const fineTime = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}`;
    const ON_LABEL = { playhead: ' · at the playhead', bar: ' · on a bar line', beat: ' · on a beat' } as const;

    const MIN_RANGE_MS = 1000;

    const pointer = (e: PointerEvent | MouseEvent) => {
      const rect = cv.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    /** Drops a drag in progress, putting back what it had changed so far. */
    function cancelDrag() {
      if (!drag) return;
      if (drag.kind === 'edit' && drag.moved) {
        d().editor.setEffects(drag.snapshot, false);
        d().editor.select(drag.duplicate ? [] : drag.originals.map((o) => o.id));
      }
      if (drag.kind === 'marquee') d().editor.select(drag.base);
      if (drag.kind === 'partEdge' && drag.moved) d().onPartsChange?.([...drag.before], false);
      if (drag.kind === 'range') d().onRangeChange({ startMs: drag.startMs, endMs: drag.endMs });
      drag = undefined;
      createPreview = undefined;
      dragLabel = undefined;
      partGuide = undefined;
    }

    function startPinch() {
      const [a, b] = [...touches.values()];
      if (!a || !b) return;
      const midX = Math.max(LABEL_W, (a.x + b.x) / 2);
      pinch = { dist: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)), pxPerSec: view.pxPerSec, anchorMs: msOf(midX), midY: (a.y + b.y) / 2 };
    }

    function onDown(e: PointerEvent) {
      const { x, y } = pointer(e);
      const touch = e.pointerType === 'touch';
      if (touch) {
        touches.set(e.pointerId, { x, y });
        cv.setPointerCapture(e.pointerId);
        if (touches.size >= 2) {
          // A second finger: whatever the first was doing becomes a pinch.
          cancelDrag();
          startPinch();
          drawFrame();
          return;
        }
      }
      const h = hit(x, y, touch);
      const t = msOf(x);
      const editor = d().editor;
      if (h.zone === 'none') return;
      cv.setPointerCapture(e.pointerId);
      // Auto view has nothing to draw on the rows, so a finger there scrolls.
      if (touch && d().simple && y >= HEADER_H) {
        drag = { kind: 'pan', x0: x, y0: y, startMs: view.startMs, scrollY: view.scrollY, moved: false };
        return;
      }
      if (h.zone === 'rangeStart' || h.zone === 'rangeEnd' || h.zone === 'rangeMove') {
        drag = { kind: 'range', which: h.zone === 'rangeStart' ? 'start' : h.zone === 'rangeEnd' ? 'end' : 'move', grabMs: t, ...d().range };
      } else if (h.zone === 'partEdge') {
        drag = { kind: 'partEdge', index: h.index, moved: false, x0: x, before: d().parts ?? [] };
      } else if (h.zone === 'part') {
        drag = { kind: 'part', index: h.index, x0: x };
      } else if (h.zone === 'seek') {
        drag = { kind: 'seek' };
        d().playback.seek(t);
      } else if (h.zone === 'empty' && e.shiftKey) {
        // Shift-drag on empty space: box-select, adding to the selection.
        drag = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, base: new Set(editor.selection) };
      } else if (h.zone === 'empty') {
        drag = { kind: 'create', row: h.row, channel: h.channel, anchorMs: snapMs(t, e.altKey), moved: false, targetPct: pctAt(h.row, y) };
      } else if (h.zone === 'effect') {
        const additive = e.shiftKey || e.metaKey || e.ctrlKey;
        const selected = editor.selection.has(h.effect.id);
        const ids = selected ? editor.selection : new Set([h.effect.id]);
        if (!selected && !additive) editor.select([h.effect.id]);
        const project = editor.project!;
        drag = {
          kind: 'edit',
          edge: h.edge,
          grabMs: t,
          originals: project.effects.filter((fx) => (h.edge === 'body' ? ids.has(fx.id) : fx.id === h.effect.id)),
          snapshot: project.effects,
          moved: false,
          clicked: h.effect,
          additive,
          grabLane: laneAt(y),
          duplicate: (e.ctrlKey || e.metaKey) && h.edge === 'body',
        };
      }
    }

    // Holding a trim handle, a part's edge or the playhead at the side of the timeline keeps it scrolling.
    let lastMove: PointerEvent | undefined;
    let edgeScroll = 0;
    function edgeStep() {
      edgeScroll = 0;
      if (!drag || !lastMove || (drag.kind !== 'range' && drag.kind !== 'partEdge' && drag.kind !== 'seek')) return;
      const { x } = pointer(lastMove);
      const over = x > width - 28 ? x - (width - 28) : x < LABEL_W + 28 ? x - (LABEL_W + 28) : 0;
      if (!over) return;
      const before = view.startMs;
      // Up to 30 px a frame, faster the further past the edge.
      view.startMs += ((Math.max(-60, Math.min(60, over)) * 0.5) / view.pxPerSec) * 1000;
      clampView();
      if (view.startMs === before) return;
      drawStatic();
      onMove(lastMove);
      drawFrame();
    }

    function onMove(e: PointerEvent) {
      const { x, y } = pointer(e);
      lastMove = e;
      if (drag && !edgeScroll && (x > width - 28 || x < LABEL_W + 28)) edgeScroll = requestAnimationFrame(edgeStep);
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) touches.set(e.pointerId, { x, y });
      if (pinch) {
        const [a, b] = [...touches.values()];
        if (!a || !b) return;
        const midX = Math.max(LABEL_W, (a.x + b.x) / 2);
        const midY = (a.y + b.y) / 2;
        view.pxPerSec = pinch.pxPerSec * (Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) / pinch.dist);
        clampView();
        view.startMs = pinch.anchorMs - ((midX - LABEL_W) / view.pxPerSec) * 1000;
        view.scrollY -= midY - pinch.midY;
        pinch.midY = midY;
        full();
        return;
      }
      if (drag?.kind === 'pan') {
        if (Math.abs(x - drag.x0) > 6 || Math.abs(y - drag.y0) > 6) drag.moved = true;
        if (!drag.moved) return;
        view.startMs = drag.startMs - ((x - drag.x0) / view.pxPerSec) * 1000;
        view.scrollY = drag.scrollY - (y - drag.y0);
        full();
        return;
      }
      if (!drag && e.pointerType === 'touch') return;
      if (!drag) {
        // Over a channel name: show what it drives.
        const r = x < LABEL_W && y > HEADER_H ? rowAt(y) : -1;
        const row = rows[r];
        if (row && row.type !== 'group' && !d().simple) {
          const top = HEADER_H + rowTops[r]! - view.scrollY;
          setHover((cur) => (cur?.row === row ? cur : { row, top, bottom: top + rowHeight(row) }));
        } else setHover(undefined);
        const h = hit(x, y);
        cv.style.cursor =
          h.zone === 'rangeStart' || h.zone === 'rangeEnd' || h.zone === 'partEdge' || (h.zone === 'effect' && h.edge !== 'body')
            ? 'ew-resize'
            : h.zone === 'part'
              ? 'pointer'
            : h.zone === 'rangeMove' || (h.zone === 'effect' && h.edge === 'body')
              ? 'grab'
              : h.zone === 'empty'
                ? 'crosshair'
                : 'default';
        cv.dataset.tip =
          h.zone === 'partEdge'
            ? 'Drag to move where this part starts'
            : h.zone === 'part'
              ? `${PARTS[d().parts![h.index]!.kind].label}: click to change it or try another take`
            : h.zone === 'rangeStart' || h.zone === 'rangeEnd'
              ? 'Drag to trim what gets exported'
              : h.zone === 'effect'
                ? `${effectLabel(h.effect)} · ${formatTime(h.effect.startMs)} · ${((h.effect.endMs - h.effect.startMs) / 1000).toFixed(2)} s`
                : '';
        const nextHover = x >= LABEL_W ? x : undefined;
        if (nextHover !== hoverX) {
          hoverX = nextHover;
          drawFrame();
        }
        return;
      }
      const t = Math.max(0, Math.min(durationMs(), msOf(x)));
      if (drag.kind === 'seek') d().playback.seek(t);
      else if (drag.kind === 'part') return;
      else if (drag.kind === 'partEdge') {
        if (Math.abs(x - drag.x0) > 3) drag.moved = true;
        if (!drag.moved) return;
        const to = snapPart(t, e.altKey);
        const next = moveBoundary(drag.before, drag.index, to.ms, 250);
        const at = next[drag.index]!.startMs;
        partGuide = { ms: at, ...(to.on && at === to.ms ? { on: to.on } : {}) };
        dragLabel = { x, y: PARTS_Y, text: `${PARTS[next[drag.index]!.kind].label} from ${fineTime(at)}${partGuide.on ? ON_LABEL[partGuide.on] : ''}` };
        d().onPartsChange?.(next, false);
        drawFrame();
      } else if (drag.kind === 'range') {
        const r = d().range;
        let next: Range;
        if (drag.which === 'start') next = { startMs: Math.min(t, r.endMs - MIN_RANGE_MS), endMs: r.endMs };
        else if (drag.which === 'end') next = { startMs: r.startMs, endMs: Math.max(t, r.startMs + MIN_RANGE_MS) };
        else {
          const length = drag.endMs - drag.startMs;
          const start = Math.max(0, Math.min(durationMs() - length, drag.startMs + t - drag.grabMs));
          next = { startMs: start, endMs: start + length };
        }
        const brief = (ms: number) => formatTime(ms).replace(/\.\d$/, '');
        dragLabel = { x, y: HEADER_H + 34, text: `${brief(next.endMs - next.startMs)} long · ${brief(next.startMs)} to ${brief(next.endMs)}` };
        d().onRangeChange(next);
      } else if (drag.kind === 'marquee') {
        drag.x1 = Math.max(LABEL_W, Math.min(width, x));
        drag.y1 = Math.max(HEADER_H, Math.min(height, y));
        d().editor.select(new Set([...drag.base, ...inMarquee(drag)]));
        drawFrame();
      } else if (drag.kind === 'create') {
        const b = snapMs(t, e.altKey);
        if (Math.abs(xOf(b) - xOf(drag.anchorMs)) > 3) drag.moved = true;
        createPreview = { row: drag.row, a: Math.min(drag.anchorMs, b), b: Math.max(drag.anchorMs, b) };
        drawFrame();
      } else {
        const delta = t - drag.grabMs;
        const edge = drag.edge;
        // Moving between channels: whole lanes, kept within the timeline, and
        // only onto channels of the same family (lights stay lights).
        let laneDelta = edge === 'body' ? laneAt(y) - drag.grabLane : 0;
        if (laneDelta) {
          const own = drag.originals.map((o) => laneOf.get(o.channel) ?? 0);
          laneDelta = Math.max(-Math.min(...own), Math.min(lanes.length - 1 - Math.max(...own), laneDelta));
        }
        if (!drag.moved && Math.abs(delta / 1000) * view.pxPerSec < 3 && !laneDelta) return;
        const editor = d().editor;
        if (!drag.moved) {
          drag.moved = true;
          editor.beginChange();
          if (drag.duplicate) drag.originals = drag.originals.map((o) => ({ ...o, id: newEffectId() }));
        }
        const step = d().show.stepTimeMs;
        const channelFor = (o: Effect) => {
          if (!laneDelta) return o.channel;
          const target = rowChannel(rows[lanes[(laneOf.get(o.channel) ?? 0) + laneDelta]!]!)!;
          return effectFamily(target) === effectFamily(o.channel) ? target : o.channel;
        };
        const updated = drag.originals.map((o) => {
          if (edge === 'body') {
            const len = o.endMs - o.startMs;
            const start = Math.max(0, Math.min(durationMs() - len, snapMs(o.startMs + delta, e.altKey)));
            return { ...o, channel: channelFor(o), startMs: start, endMs: start + len };
          }
          if (edge === 'start') return { ...o, startMs: Math.min(snapMs(o.startMs + delta, e.altKey), o.endMs - step) };
          return { ...o, endMs: Math.max(snapMs(o.endMs + delta, e.altKey), o.startMs + step) };
        });
        editor.setEffects(placeEffects(drag.snapshot, updated), false);
        const leadId = drag.originals[0]!.id;
        const lead = updated.find((u) => u.id === leadId) ?? updated[0]!;
        const name = rows[lanes[laneOf.get(lead.channel) ?? 0]!]?.label ?? '';
        const when = edge === 'end' ? lead.endMs : lead.startMs;
        dragLabel = { x, y, text: `${drag.duplicate ? 'Copy · ' : ''}${formatTime(when)}${edge === 'body' ? ` · ${name}` : ''}` };
        drawFrame();
      }
    }

    /** Effects inside a box-selection rectangle. */
    function inMarquee(m: { x0: number; y0: number; x1: number; y1: number }): string[] {
      const [ta, tb] = [msOf(Math.min(m.x0, m.x1)), msOf(Math.max(m.x0, m.x1))];
      const [ra, rb] = [rowAt(Math.min(m.y0, m.y1)), rowAt(Math.max(m.y0, m.y1))];
      const channels = new Set<string>();
      for (let r = Math.max(0, ra); r <= rb; r++) {
        const c = rows[r] && rowChannel(rows[r]!);
        if (c) channels.add(c);
      }
      return (d().editor.project?.effects ?? []).filter((fx) => channels.has(fx.channel) && fx.endMs > ta && fx.startMs < tb).map((fx) => fx.id);
    }

    /** Esc during a drag puts everything back. */
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || !drag) return;
      cancelDrag();
      e.stopPropagation();
      drawFrame();
    }

    function onUp(e: PointerEvent) {
      touches.delete(e.pointerId);
      if (pinch) {
        // The pinch ends with the first finger lifted; the other one does nothing more.
        if (touches.size === 0) pinch = undefined;
        return;
      }
      if (e.type === 'pointercancel') {
        cancelDrag();
        drawFrame();
        return;
      }
      const current = drag;
      drag = undefined;
      createPreview = undefined;
      dragLabel = undefined;
      partGuide = undefined;
      if (!current) return;
      const editor = d().editor;
      if (current.kind === 'pan') {
        // A tap: move the playhead there.
        if (!current.moved) d().playback.seek(msOf(pointer(e).x));
      } else if (current.kind === 'range') {
        const r = d().range;
        if (r.startMs !== current.startMs || r.endMs !== current.endMs) d().onRangeCommit?.();
      } else if (current.kind === 'partEdge' || current.kind === 'part') {
        const parts = d().parts ?? [];
        if (current.kind === 'partEdge' && current.moved) d().onPartsChange?.([...parts], true);
        else {
          // A click on a part opens its card.
          const part = parts[current.kind === 'partEdge' && pointer(e).x < xOf(parts[current.index]!.startMs) ? current.index - 1 : current.index];
          if (part) setCard((c) => (c?.id === part.id ? undefined : { id: part.id, x: Math.max(LABEL_W, xOf(part.startMs)) }));
        }
      } else if (current.kind === 'create') {
        const { x } = pointer(e);
        if (!current.moved) {
          // A click on empty space: seek there and clear the selection.
          editor.select([]);
          d().playback.seek(msOf(x));
          drawFrame();
          return;
        }
        const b = snapMs(msOf(x), e.altKey);
        const startMs = Math.min(current.anchorMs, b);
        const endMs = Math.max(current.anchorMs, b, startMs + d().show.stepTimeMs);
        const kind = effectFamily(current.channel) === 'closure' ? editor.closureBrush : editor.lightBrush;
        editor.place([{ id: newEffectId(), channel: current.channel, startMs, endMs, kind, ...(kind === 'move' ? { targetPct: current.targetPct } : {}) }]);
      } else if (current.kind === 'marquee') {
        // A plain shift-click on empty space just seeks.
        if (Math.abs(current.x1 - current.x0) < 3 && Math.abs(current.y1 - current.y0) < 3) d().playback.seek(msOf(current.x0));
      } else if (current.kind === 'edit' && !current.moved) {
        // A click on an effect: select it (or toggle it with shift/cmd).
        if (current.additive) {
          const next = new Set(editor.selection);
          if (next.has(current.clicked.id)) next.delete(current.clicked.id);
          else next.add(current.clicked.id);
          editor.select(next);
        } else editor.select([current.clicked.id]);
      } else if (current.kind === 'edit') {
        editor.select(current.originals.map((o) => o.id));
      }
      drawFrame();
    }

    function onDouble(e: MouseEvent) {
      const { x, y } = pointer(e);
      const h = hit(x, y);
      if (h.zone !== 'empty') return;
      // Double-click: a one-second effect where you clicked.
      const editor = d().editor;
      const startMs = snapMs(msOf(x), e.altKey);
      const kind = effectFamily(h.channel) === 'closure' ? editor.closureBrush : editor.lightBrush;
      // A move gets as long as a full open or close, so it has time to get there.
      const info = CHANNELS_BY_ID.get(h.channel)?.closure;
      const length = kind === 'move' && info ? Math.max(info.openSeconds, info.closeSeconds) * 1000 : 1000;
      editor.place([
        { id: newEffectId(), channel: h.channel, startMs, endMs: Math.min(durationMs(), startMs + length), kind, ...(kind === 'move' ? { targetPct: pctAt(h.row, y) } : {}) },
      ]);
    }

    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('dblclick', onDouble);
    function onContext(e: MouseEvent) {
      const { x, y } = pointer(e);
      const h = hit(x, y);
      if (h.zone === 'part') {
        e.preventDefault();
        const part = d().parts![h.index]!;
        setCard({ id: part.id, x: Math.max(LABEL_W, xOf(part.startMs)) });
        return;
      }
      if (h.zone !== 'effect' && h.zone !== 'empty') return;
      e.preventDefault();
      const editor = d().editor;
      if (h.zone === 'effect' && !editor.selection.has(h.effect.id)) editor.select([h.effect.id]);
      const channel = h.zone === 'effect' ? h.effect.channel : h.channel;
      setHover(undefined);
      setMenu({ x: Math.min(x, width - 220), y: Math.min(y, height - 300), channel, timeMs: snapMs(msOf(x), e.altKey), onEffect: h.zone === 'effect' });
    }
    cv.addEventListener('contextmenu', onContext);
    // Parts dragged in from the palette.
    const isPartDrag = (e: DragEvent) => !!e.dataTransfer?.types.includes(PART_DRAG_TYPE) && !!d().onPlacePart && (d().parts?.length ?? 0) > 0;
    function onDragOver(e: DragEvent) {
      if (!isPartDrag(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      const { x } = pointer(e);
      const at = dropAt(x, e.altKey);
      if (at?.ms !== partDropMs) {
        partDropMs = at?.ms;
        partDropOn = at?.on;
        drawFrame();
      }
    }
    function onDragLeave() {
      if (partDropMs === undefined) return;
      partDropMs = undefined;
      drawFrame();
    }
    function onDrop(e: DragEvent) {
      if (!isPartDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const kind = e.dataTransfer!.getData(PART_DRAG_TYPE) as PartKind;
      const at = partDropMs;
      partDropMs = undefined;
      drawFrame();
      if (at !== undefined && kind in PARTS) d().onPlacePart!(kind, at);
    }
    // The same from a finger: touch screens have no drag-and-drop, so the palette reports where the finger is.
    function onPartTouch(e: Event) {
      const { kind, clientX, clientY, phase } = (e as CustomEvent<PartTouch>).detail;
      if (!d().onPlacePart || !(d().parts?.length ?? 0)) return;
      const rect = cv.getBoundingClientRect();
      const x = clientX - rect.left;
      const inside = phase !== 'cancel' && x >= LABEL_W && x <= width && clientY >= rect.top && clientY <= rect.bottom;
      const found = inside ? dropAt(x, false) : undefined;
      const at = found?.ms;
      if (phase === 'move') {
        if (at !== partDropMs) {
          partDropMs = at;
          partDropOn = found?.on;
          drawFrame();
        }
        return;
      }
      partDropMs = undefined;
      drawFrame();
      if (phase === 'drop' && at !== undefined) d().onPlacePart!(kind, at);
    }
    window.addEventListener(PART_TOUCH_EVENT, onPartTouch);
    cv.addEventListener('dragover', onDragOver);
    cv.addEventListener('dragleave', onDragLeave);
    cv.addEventListener('drop', onDrop);
    const onLeave = () => {
      setHover(undefined);
      hoverX = undefined;
      cv.dataset.tip = '';
      drawFrame();
    };
    cv.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey, true);
    const offPreviews = { current: () => {} };
    let previewsFor: ChannelPreviews | undefined;
    // New pictures arrive one at a time; redraw (at most once a frame) as they do.
    let pendingRedraw = 0;
    const watchPreviews = () => {
      const p = d().previews;
      if (p === previewsFor) return;
      offPreviews.current();
      previewsFor = p;
      offPreviews.current = p
        ? p.subscribe(() => {
            if (!pendingRedraw) pendingRedraw = requestAnimationFrame(() => ((pendingRedraw = 0), full()));
          })
        : () => {};
    };
    watchPreviews();
    redraw.current.watchPreviews = watchPreviews;
    return () => {
      offPreviews.current();
      cancelAnimationFrame(pendingRedraw);
      cv.removeEventListener('pointerleave', onLeave);
      cv.removeEventListener('contextmenu', onContext);
      cv.removeEventListener('dragover', onDragOver);
      cv.removeEventListener('dragleave', onDragLeave);
      cv.removeEventListener('drop', onDrop);
      window.removeEventListener('keydown', onKey, true);
      observer.disconnect();
      unsubscribe();
      cv.removeEventListener('wheel', onWheel);
      cv.removeEventListener('pointercancel', onUp);
      window.removeEventListener(PART_TOUCH_EVENT, onPartTouch);
      cv.removeEventListener('pointerdown', onDown);
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerup', onUp);
      cv.removeEventListener('dblclick', onDouble);
    };
  }, []);

  // Redraw when the data changes; re-fit when a different show opens.
  const { show, sim, profile, peaks, editor, range, docKey } = props;
  useEffect(() => redraw.current?.full(), [show, sim, profile, peaks, editor.selection, editor.snap, props.analysis, props.parts, props.simple, card?.id]);
  useEffect(() => redraw.current?.frame(), [range]);
  useEffect(() => redraw.current?.fit(), [docKey]);
  useEffect(() => {
    redraw.current?.watchPreviews?.();
    redraw.current?.full();
  }, [props.previews]);
  // Re-render the hover card when its picture arrives.
  const [, setPictures] = useState(0);
  useEffect(() => props.previews?.subscribe(() => setPictures((n) => n + 1)), [props.previews]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(undefined);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  const menuKinds: readonly EffectKind[] = menu ? (effectFamily(menu.channel) === 'closure' ? CLOSURE_KINDS : LIGHT_KINDS) : [];
  const selected = () => editor.project?.effects.filter((fx) => editor.selection.has(fx.id)) ?? [];
  const act = (fn: () => void) => () => {
    fn();
    setMenu(undefined);
  };

  const picture = hover && props.previews?.get(rowIds(hover.row));
  const openPart = card && props.parts?.find((p) => p.id === card.id);
  return (
    <div ref={host} className="composer-canvas">
      <canvas ref={canvas} data-tip-at="pointer" />
      {openPart && (
        <PartCard
          part={openPart}
          hasSiblings={(props.parts ?? []).some((p) => p.kind === openPart.kind && p.id !== openPart.id)}
          hasDoors={profile.channels.some((c) => c.kind === 'closure')}
          canRemove={openPart.kind !== 'dark' || (props.parts?.length ?? 0) > 1}
          style={{ left: Math.max(8, Math.min(card!.x, (host.current?.clientWidth ?? 800) - 348)), top: HEADER_H + 6 }}
          onChange={(patch) => props.onPartChange?.(openPart.id, patch)}
          onRefresh={() => props.onPartRefresh?.(openPart.id)}
          onRemove={() => {
            props.onPartRemove?.(openPart.id);
            setCard(undefined);
          }}
          onClose={() => setCard(undefined)}
        />
      )}
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onPointerDown={(e) => e.stopPropagation()}>
          <div className="context-menu-title">{menu.onEffect ? (editor.selection.size > 1 ? `${editor.selection.size} effects` : 'Effect') : `Add at ${formatTime(menu.timeMs)}`}</div>
          <div className="context-menu-kinds">
            {menuKinds.map((kind) => (
              <button
                key={kind}
                role="menuitem"
                onClick={act(() => {
                  if (menu.onEffect) {
                    // Change the selected effects of this family to the chosen type.
                    const family = effectFamily(menu.channel);
                    editor.place(selected().filter((fx) => effectFamily(fx.channel) === family).map((fx) => ({ ...fx, kind })));
                  } else {
                    const info = CHANNELS_BY_ID.get(menu.channel)?.closure;
                    const length = kind === 'move' && info ? Math.max(info.openSeconds, info.closeSeconds) * 1000 : 1000;
                    const endMs = Math.min(show.frameCount * show.stepTimeMs, menu.timeMs + length);
                    editor.place([{ id: newEffectId(), channel: menu.channel, startMs: menu.timeMs, endMs, kind }]);
                  }
                })}
              >
                {EFFECT_LABELS[kind]}
              </button>
            ))}
          </div>
          {menu.onEffect && (
            <>
              <hr />
              <button
                role="menuitem"
                onClick={act(() => {
                  const sel = selected();
                  const span = Math.max(...sel.map((fx) => fx.endMs)) - Math.min(...sel.map((fx) => fx.startMs));
                  editor.place(sel.map((fx) => ({ ...fx, id: newEffectId(), startMs: fx.startMs + span, endMs: fx.endMs + span })));
                })}
              >
                Duplicate after <kbd>Ctrl/⌘ D</kbd>
              </button>
              {props.onMirror && (
                <button role="menuitem" onClick={act(props.onMirror)}>
                  Mirror to the other side <kbd>M</kbd>
                </button>
              )}
              <button role="menuitem" className="danger" onClick={act(() => editor.remove(editor.selection))}>
                Delete <kbd>Del</kbd>
              </button>
            </>
          )}
        </div>
      )}
      {hover && hover.row.type !== 'group' && (
        <div className="channel-card" style={{ left: LABEL_W + 8, top: Math.max(HEADER_H, hover.top - 40) }} role="tooltip">
          {picture ? (
            <img src={picture.url} alt="" />
          ) : (
            <div className="channel-card-empty">{picture === null ? 'Not shown on the 3D model' : props.previews ? 'Rendering…' : 'No 3D preview'}</div>
          )}
          <div className="channel-card-body">
            <div className="channel-card-title">{hover.row.label}</div>
            <ul>
              {channelFacts(profile, rowIds(hover.row)).map((f) => (
                <li key={f}>{f}</li>
              ))}
              {'note' in hover.row && hover.row.note && !channelFacts(profile, rowIds(hover.row)).includes(hover.row.note) && <li>{hover.row.note}</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
