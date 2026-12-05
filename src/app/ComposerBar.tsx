// The composer's toolbar: effect brushes (with Tesla xLights hotkeys), snap,
// undo/redo, mirror/delete for the selection, and zoom. When something is
// selected, an inspector shows and edits it.

import {
  DoorClosed,
  DoorOpen,
  FlipHorizontal2,
  Gauge,
  Lightbulb,
  Magnet,
  Maximize2,
  Redo2,
  Repeat2,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  Waves,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { CHANNELS_BY_ID } from '../core/channels';
import {
  CLOSURE_KINDS,
  DEFAULT_MOVE_PCT,
  DEFAULT_STROBE_MS,
  EFFECT_HOTKEYS,
  EFFECT_LABELS,
  isClosureKind,
  LIGHT_KINDS,
  type ClosureEffectKind,
  type Effect,
  type EffectKind,
  type LightEffectKind,
} from '../core/project';
import { formatTime } from '../core/validate';
import { useDismiss } from './useDismiss';
import type { Editor } from './useEditor';
import type { ZoomTo } from './Composer';

const hotkeyFor = (kind: EffectKind) => Object.entries(EFFECT_HOTKEYS).find(([, k]) => k === kind)?.[0]?.toUpperCase();

const LIGHT_BRUSHES: { kind: LightEffectKind; icon: ReactNode; text?: string }[] = [
  { kind: 'on', icon: <Lightbulb size={15} /> },
  { kind: 'on500', icon: <TrendingUp size={15} />, text: '.5' },
  { kind: 'on1000', icon: <TrendingUp size={15} />, text: '1' },
  { kind: 'on2000', icon: <TrendingUp size={15} />, text: '2' },
  { kind: 'off500', icon: <TrendingDown size={15} />, text: '.5' },
  { kind: 'off1000', icon: <TrendingDown size={15} />, text: '1' },
  { kind: 'off2000', icon: <TrendingDown size={15} />, text: '2' },
  { kind: 'strobe', icon: <Zap size={15} /> },
];

const CLOSURE_BRUSHES: { kind: ClosureEffectKind; icon: ReactNode }[] = [
  { kind: 'open', icon: <DoorOpen size={15} /> },
  { kind: 'move', icon: <Gauge size={15} /> },
  { kind: 'dance', icon: <Waves size={15} /> },
  { kind: 'close', icon: <DoorClosed size={15} /> },
  { kind: 'stop', icon: <Square size={13} /> },
];

function IconButton({ title, onClick, disabled, active, children }: { title: string; onClick: () => void; disabled?: boolean; active?: boolean; children: ReactNode }) {
  return (
    <button className={`tool${active ? ' active' : ''}`} data-tip={title} aria-label={title} aria-pressed={active} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

interface Props {
  editor: Editor;
  /** Shown first in the toolbar (the Auto-generate button). */
  lead?: ReactNode;
  /** The song has a beat grid, so repeats can follow it. */
  hasBeats: boolean;
  onRepeat: (count: number, every: number | 'span') => void;
  onMirror: () => void;
  onDelete: () => void;
  onChangeSelected: (change: (e: Effect) => Effect) => void;
  zoom: (factor: ZoomTo) => void;
  /** The trim menu (which part of the song is the show), next to zoom. */
  trim?: ReactNode;
  /** Auto view: no drawing tools; the palette of parts takes the second row. */
  simple?: boolean;
  palette?: ReactNode;
  /** Auto view: shown at the end of the toolbar, before zoom. */
  toolsEnd?: ReactNode;
  /** The Auto / Manual switch, at the end of the second row. */
  viewToggle?: ReactNode;
}

export function ComposerBar({ editor, lead, hasBeats, onRepeat, onMirror, onDelete, onChangeSelected, zoom, trim, simple, palette, toolsEnd, viewToggle }: Props) {
  const selected = editor.project?.effects.filter((e) => editor.selection.has(e.id)) ?? [];
  const single = selected.length === 1 ? selected[0] : undefined;
  const families = new Set(selected.map((e) => isClosureKind(e.kind)));
  const sameKind = selected.length > 0 && selected.every((e) => e.kind === selected[0]!.kind) ? selected[0]!.kind : undefined;
  const from = selected.length ? Math.min(...selected.map((e) => e.startMs)) : 0;
  const to = selected.length ? Math.max(...selected.map((e) => e.endMs)) : 0;

  return (
    <div className="composer-bar">
      <div className="composer-tools">
      {lead}
      {!simple && (
      <>
      <div className="tool-group" role="group" aria-label="Light effects">
        <span className="tool-group-label">Lights</span>
        {LIGHT_BRUSHES.map((b) => (
          <IconButton
            key={b.kind}
            title={`Draw: ${EFFECT_LABELS[b.kind].toLowerCase()}${hotkeyFor(b.kind) ? ` (${hotkeyFor(b.kind)})` : ''}`}
            active={editor.lightBrush === b.kind}
            onClick={() => editor.setLightBrush(b.kind)}
          >
            {b.icon}
            {b.text && <span className="tool-sub">{b.text}</span>}
          </IconButton>
        ))}
      </div>
      <div className="tool-group" role="group" aria-label="Door and closure effects">
        <span className="tool-group-label">Doors</span>
        {CLOSURE_BRUSHES.map((b) => (
          <IconButton
            key={b.kind}
            title={b.kind === 'move' ? 'Draw: move to a position. Click higher on the row to open further' : `Draw: ${EFFECT_LABELS[b.kind].toLowerCase()}${b.kind === 'stop' ? ' (F)' : hotkeyFor(b.kind) ? ` (${hotkeyFor(b.kind)})` : ''}`}
            active={editor.closureBrush === b.kind}
            onClick={() => editor.setClosureBrush(b.kind)}
          >
            {b.icon}
          </IconButton>
        ))}
      </div>
      </>
      )}
      <div className="tool-group" role="group" aria-label="Editing">
        {!simple && <IconButton title={editor.snap ? 'Snapping to the beat grid. Hold Alt to place freely' : 'Snap to the beat grid'} active={editor.snap} onClick={() => editor.setSnap(!editor.snap)}>
          <Magnet size={15} />
        </IconButton>}
        <IconButton title="Undo (Ctrl Z)" onClick={editor.undo} disabled={!editor.canUndo}>
          <Undo2 size={15} />
        </IconButton>
        <IconButton title="Redo (Ctrl Shift Z)" onClick={editor.redo} disabled={!editor.canRedo}>
          <Redo2 size={15} />
        </IconButton>
        {!simple && (
          <>
            <IconButton title="Copy to the other side of the car (M)" onClick={onMirror} disabled={selected.length === 0}>
              <FlipHorizontal2 size={15} />
            </IconButton>
            <IconButton title="Delete (Del)" onClick={onDelete} disabled={selected.length === 0}>
              <Trash2 size={15} />
            </IconButton>
          </>
        )}
      </div>

      {simple && toolsEnd && <div className="push-right">{toolsEnd}</div>}
      <div className={`tool-group${simple && toolsEnd ? '' : ' push-right'}`} role="group" aria-label="Zoom">
        {trim}
        <IconButton title="Zoom out (-)" onClick={() => zoom(1 / 1.5)}>
          <ZoomOut size={15} />
        </IconButton>
        <IconButton title="Zoom in (+)" onClick={() => zoom(1.5)}>
          <ZoomIn size={15} />
        </IconButton>
        <IconButton title="Fit the whole show (0)" onClick={() => zoom('fit')}>
          <Maximize2 size={15} />
        </IconButton>
      </div>
      </div>
      <div className={`inspector${simple ? ' simple' : ''}`}>
        {simple ? (
          palette
        ) : single ? (
          <>
            <span className="inspector-channel">{CHANNELS_BY_ID.get(single.channel)?.name}</span>
            <select
              value={single.kind}
              onChange={(e) => onChangeSelected((fx) => ({ ...fx, kind: e.target.value as EffectKind }))}
              aria-label="Effect type"
            >
              {(isClosureKind(single.kind) ? CLOSURE_KINDS : LIGHT_KINDS).map((k) => (
                <option key={k} value={k}>
                  {EFFECT_LABELS[k]}
                </option>
              ))}
            </select>
            <TimeField label="Start" ms={single.startMs} onChange={(v) => onChangeSelected((fx) => ({ ...fx, startMs: v, endMs: v + (fx.endMs - fx.startMs) }))} />
            <TimeField label="Length" ms={single.endMs - single.startMs} onChange={(v) => onChangeSelected((fx) => ({ ...fx, endMs: fx.startMs + Math.max(20, v) }))} />
            {single.kind === 'move' && (
              <label className="inspector-pct">
                <span>Open</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={single.targetPct ?? DEFAULT_MOVE_PCT}
                  onChange={(e) => onChangeSelected((fx) => ({ ...fx, targetPct: Number(e.target.value) }))}
                  aria-label="How far open"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round(single.targetPct ?? DEFAULT_MOVE_PCT)}
                  onChange={(e) => onChangeSelected((fx) => ({ ...fx, targetPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) }))}
                  aria-label="Percent open"
                />
                <span>%</span>
              </label>
            )}
            {single.kind === 'strobe' && (
              <TimeField
                label="Rate"
                ms={single.periodMs ?? DEFAULT_STROBE_MS}
                onChange={(v) => onChangeSelected((fx) => ({ ...fx, periodMs: Math.max(40, v) }))}
              />
            )}
          </>
        ) : selected.length > 1 ? (
          <>
            <span className="inspector-channel">{selected.length} effects</span>
            <span className="inspector-span">
              {formatTime(from)} – {formatTime(to)}
            </span>
            {families.size === 1 && (
              <select
                value={sameKind ?? ''}
                onChange={(e) => e.target.value && onChangeSelected((fx) => ({ ...fx, kind: e.target.value as EffectKind }))}
                aria-label="Effect type for all selected"
              >
                {!sameKind && <option value="">Mixed types</option>}
                {(families.has(true) ? CLOSURE_KINDS : LIGHT_KINDS).map((k) => (
                  <option key={k} value={k}>
                    {EFFECT_LABELS[k]}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <span className="inspector-hint">
            Drag on a row to draw · drag an effect to move it, its edges to resize · right-click for more · <kbd>?</kbd> all shortcuts
          </span>
        )}
        {!simple && selected.length > 0 && <RepeatButton hasBeats={hasBeats} onRepeat={onRepeat} />}
        {viewToggle}
      </div>
    </div>
  );
}

const EVERY: { value: string; label: string; beats?: number }[] = [
  { value: '0.5', label: 'half beat', beats: 0.5 },
  { value: '1', label: 'beat', beats: 1 },
  { value: '2', label: '2 beats', beats: 2 },
  { value: '4', label: 'bar', beats: 4 },
  { value: '8', label: '2 bars', beats: 8 },
  { value: 'span', label: 'back to back' },
];

/** Repeats the selection along the beat: the quick way to lay down a pattern. */
function RepeatButton({ hasBeats, onRepeat }: { hasBeats: boolean; onRepeat: (count: number, every: number | 'span') => void }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(3);
  const [every, setEvery] = useState(hasBeats ? '1' : 'span');
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, useCallback(() => setOpen(false), []));
  const choice = hasBeats ? every : 'span';
  return (
    <div className="repeat" ref={ref}>
      <button className={`inspector-action${open ? ' open' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} data-tip={open ? undefined : 'Repeat the selection along the beat (R repeats once)'}>
        <Repeat2 size={14} /> Repeat
      </button>
      {open && (
        <form
          className="repeat-panel"
          onSubmit={(e) => {
            e.preventDefault();
            onRepeat(Math.max(1, Math.min(200, count)), choice === 'span' ? 'span' : Number(choice));
            setOpen(false);
          }}
        >
          <label>
            <span>Copies</span>
            <input type="number" min={1} max={200} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} autoFocus />
          </label>
          <label>
            <span>Every</span>
            <select value={choice} onChange={(e) => setEvery(e.target.value)} disabled={!hasBeats}>
              {EVERY.filter((o) => hasBeats || o.value === 'span').map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="primary">
            Repeat
          </button>
          {!hasBeats && <p className="muted small">No beat found in this song, so copies go one after another.</p>}
        </form>
      )}
    </div>
  );
}

function TimeField({ label, ms, onChange }: { label: string; ms: number; onChange: (ms: number) => void }) {
  return (
    <label className="time-field">
      <span>{label}</span>
      <input
        type="number"
        step={0.05}
        min={0}
        value={(ms / 1000).toFixed(2)}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(Math.round(v * 1000));
        }}
      />
      <span className="unit">s</span>
    </label>
  );
}
