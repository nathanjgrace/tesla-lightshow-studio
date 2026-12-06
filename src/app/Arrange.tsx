// The arrangement controls: the palette of parts to drag onto the song, the
// card for one part (kind, intensity, doors, another take), and the switch
// between the simple and detailed views.

import { Eraser, Link2, Lock, LockOpen, PencilLine, RefreshCw, Trash2, Wand2, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { PART_KINDS, PARTS, type Part, type PartKind, type PartLevel } from '../core/arrange';
import { formatTime } from '../core/validate';
import { useDismiss } from './useDismiss';

/** The drag payload type for a part kind dragged from the palette. */
export const PART_DRAG_TYPE = 'application/x-lightshow-part';

/** Touch screens have no drag-and-drop: the palette sends this to the window as a finger drags a part. */
export const PART_TOUCH_EVENT = 'lightshow-part-touch';
export interface PartTouch {
  kind: PartKind;
  clientX: number;
  clientY: number;
  phase: 'move' | 'drop' | 'cancel';
}

export type ViewMode = 'simple' | 'detailed';

export function ViewToggle({ view, onChange }: { view: ViewMode; onChange: (view: ViewMode) => void }) {
  return (
    <div className="view-toggle" role="radiogroup" aria-label="Editing mode">
      <button role="radio" aria-checked={view === 'simple'} className={view === 'simple' ? 'on' : ''} onClick={() => onChange('simple')} data-tip="Auto: shape the show by its parts; the lights are generated for you">
        Auto
      </button>
      <button role="radio" aria-checked={view === 'detailed'} className={view === 'detailed' ? 'on' : ''} onClick={() => onChange('detailed')} data-tip="Manual: every light and door on its own row, with drawing tools">
        Manual
      </button>
    </div>
  );
}

interface PaletteProps {
  disabled: boolean;
  /** Places a part where the playhead is (a click instead of a drag). */
  onPlace: (kind: PartKind) => void;
}

export function PartPalette({ disabled, onPlace }: PaletteProps) {
  // A finger dragging a part: a copy of the chip follows it to the song.
  const touch = useRef<{ id: number; kind: PartKind; x0: number; y0: number; moved: boolean }>(undefined);
  const dragged = useRef(false);
  const [ghost, setGhost] = useState<{ kind: PartKind; x: number; y: number }>();
  const send = (kind: PartKind, e: React.PointerEvent, phase: PartTouch['phase']) =>
    window.dispatchEvent(new CustomEvent<PartTouch>(PART_TOUCH_EVENT, { detail: { kind, clientX: e.clientX, clientY: e.clientY, phase } }));
  const end = (e: React.PointerEvent, phase: 'drop' | 'cancel') => {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    touch.current = undefined;
    setGhost(undefined);
    if (!t.moved) return;
    dragged.current = true;
    send(t.kind, e, phase);
  };
  return (
    <div className="part-palette">
      {ghost && (
        <span className="part-chip part-ghost" style={{ '--part': PARTS[ghost.kind].color, left: ghost.x, top: ghost.y } as React.CSSProperties}>
          <span className="part-dot" />
          {PARTS[ghost.kind].label}
        </span>
      )}
      <span className="part-palette-label">Drag onto the song</span>
      <div className="part-chips" role="list">
        {PART_KINDS.map((kind) => (
          <button
            key={kind}
            role="listitem"
            className="part-chip"
            style={{ '--part': PARTS[kind].color } as React.CSSProperties}
            draggable={!disabled}
            disabled={disabled}
            onDragStart={(e) => {
              e.dataTransfer.setData(PART_DRAG_TYPE, kind);
              e.dataTransfer.setData('text/plain', PARTS[kind].label);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onPointerDown={(e) => {
              if (e.pointerType === 'mouse' || disabled) return;
              dragged.current = false;
              touch.current = { id: e.pointerId, kind, x0: e.clientX, y0: e.clientY, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const t = touch.current;
              if (!t || t.id !== e.pointerId) return;
              if (!t.moved && Math.hypot(e.clientX - t.x0, e.clientY - t.y0) < 8) return;
              t.moved = true;
              setGhost({ kind, x: e.clientX, y: e.clientY });
              send(kind, e, 'move');
            }}
            onPointerUp={(e) => end(e, 'drop')}
            onPointerCancel={(e) => end(e, 'cancel')}
            onClick={() => {
              // The click that ends a finger drag isn't a tap.
              if (dragged.current) dragged.current = false;
              else onPlace(kind);
            }}
            data-tip={`${PARTS[kind].hint}. Drag onto the song or click: it starts at the playhead (Alt-drag: where you drop it)`}
          >
            <span className="part-dot" />
            {PARTS[kind].label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface AutoUpdateProps {
  autoUpdate: boolean;
  onAutoUpdate: (on: boolean) => void;
  /** Parts changed since the show was last generated (auto-regenerate is off). */
  stale: boolean;
  onUpdate: () => void;
  canClear: boolean;
  canDetect: boolean;
  /** Removes every part: the show goes dark until parts are placed. */
  onClear: () => void;
  /** Back to the parts found in the song. */
  onDetect: () => void;
}

/** The auto-regenerate switch, with the button that applies waiting changes when it's off. */
export function AutoUpdate({ autoUpdate, onAutoUpdate, stale, onUpdate, canClear, canDetect, onClear, onDetect }: AutoUpdateProps) {
  return (
    <div className="part-palette-side">
      {stale && !autoUpdate && (
        <button className="primary part-update" onClick={onUpdate} data-tip="Generate the parts you changed">
          <RefreshCw size={14} /> Update show
        </button>
      )}
      <button className="icon" onClick={onDetect} disabled={!canDetect} aria-label="Start over from the song" data-tip="Start over with the parts found in the song">
        <Wand2 size={15} />
      </button>
      <button className="icon" onClick={onClear} disabled={!canClear} aria-label="Clear every part" data-tip="Clear every part: the show stays dark until you place some">
        <Eraser size={15} />
      </button>
      <label className="auto-update" data-tip="On: the lights are regenerated whenever you change a part. Off: change several, then update once">
        <input type="checkbox" role="switch" checked={autoUpdate} onChange={(e) => onAutoUpdate(e.target.checked)} />
        <span>Auto-regenerate</span>
      </label>
    </div>
  );
}

const LEVELS: { id: PartLevel; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

interface CardProps {
  part: Part;
  /** Other parts of this kind exist, so linking means something. */
  hasSiblings: boolean;
  hasDoors: boolean;
  canRemove: boolean;
  style: React.CSSProperties;
  onChange: (patch: Partial<Pick<Part, 'kind' | 'intensity' | 'doors' | 'unlinked' | 'locked'>>) => void;
  onRefresh: () => void;
  onRemove: () => void;
  onClose: () => void;
}

/** The card for one part of the song, opened by clicking it in the timeline. */
export function PartCard({ part, hasSiblings, hasDoors, canRemove, style, onChange, onRefresh, onRemove, onClose }: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, ref, useCallback(() => onClose(), [onClose]));
  const info = PARTS[part.kind];
  const plural = `${info.label.toLowerCase()}${/s$/.test(info.label) ? '' : 's'}`;
  return (
    <div className="part-card" ref={ref} style={style} role="dialog" aria-label={`${info.label} part`} onPointerDown={(e) => e.stopPropagation()}>
      <div className="part-card-head">
        <span className="part-dot" style={{ '--part': info.color } as React.CSSProperties} />
        <strong>{info.label}</strong>
        <span className="muted">
          {formatTime(part.startMs).replace(/\.\d$/, '')} – {formatTime(part.endMs).replace(/\.\d$/, '')}
        </span>
        <button
          className={`icon part-lock${part.locked ? ' on' : ''}`}
          onClick={() => onChange({ locked: !part.locked })}
          aria-pressed={!!part.locked}
          aria-label={part.locked ? 'Unlock this part' : 'Lock this part'}
          data-tip={part.locked ? 'Locked: nothing regenerates this part. Click to unlock' : 'Lock: keep this part exactly as it is, whatever else is regenerated'}
        >
          {part.locked ? <Lock size={15} /> : <LockOpen size={15} />}
        </button>
        <button className="icon" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>
      </div>
      <p className="part-card-hint">{info.hint}.</p>

      {part.locked && (
        <p className="part-card-note">
          <Lock size={14} />
          <span>Locked. Its lights stay exactly as they are, even when you auto-generate the whole show again. Unlock it to change it.{hasDoors ? ' Doors and windows are still planned across the whole show.' : ''}</span>
        </p>
      )}
      {part.edited && !part.locked && (
        <p className="part-card-note">
          <PencilLine size={14} />
          <span>You edited this part by hand, so regenerating leaves its lights alone. “Try another” starts it over.</span>
        </p>
      )}

      <div className="part-card-label">Kind</div>
      <div className="part-kinds" role="radiogroup" aria-label="Kind of part">
        {PART_KINDS.map((kind) => (
          <button
            key={kind}
            role="radio"
            aria-checked={part.kind === kind}
            className={`part-chip${part.kind === kind ? ' on' : ''}`}
            style={{ '--part': PARTS[kind].color } as React.CSSProperties}
            onClick={() => part.kind !== kind && onChange({ kind })}
            disabled={!!part.locked}
            data-tip={PARTS[kind].hint}
          >
            <span className="part-dot" />
            {PARTS[kind].label}
          </button>
        ))}
      </div>

      {part.kind !== 'dark' && (
        <>
          <div className="part-card-label">Intensity</div>
          <div className="segmented" role="radiogroup" aria-label="Intensity">
            {LEVELS.map((l) => {
              const on = (part.intensity ?? 'medium') === l.id;
              return (
                <button key={l.id} role="radio" aria-checked={on} className={on ? 'on' : ''} disabled={!!part.locked} onClick={() => onChange({ intensity: l.id === 'medium' ? undefined : l.id })}>
                  {l.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      {hasDoors && (
        <label className="part-check">
          <input type="checkbox" checked={part.doors !== false} disabled={!!part.locked} onChange={(e) => onChange({ doors: e.target.checked ? undefined : false })} />
          <span>Doors and windows may move here</span>
        </label>
      )}
      {hasSiblings && (
        <label className="part-check" data-tip={`On: every ${info.label.toLowerCase()} is choreographed the same way. Off: this one gets its own take`}>
          <input type="checkbox" checked={!part.unlinked} disabled={!!part.locked} onChange={(e) => onChange({ unlinked: !e.target.checked })} />
          <span>
            <Link2 size={13} /> Match the other {plural}
          </span>
        </label>
      )}

      <div className="part-card-actions">
        {part.kind !== 'dark' && (
          <button onClick={onRefresh} disabled={!!part.locked} data-tip={hasSiblings && !part.unlinked ? `Another take on every ${info.label.toLowerCase()}` : 'Another take on this part'}>
            <RefreshCw size={14} /> Try another
          </button>
        )}
        <button className="quiet-danger" onClick={onRemove} disabled={!canRemove || !!part.locked} data-tip={part.kind === 'dark' ? 'Close this gap: the part before it carries on' : 'Remove: leaves darkness here until you place another part'}>
          <Trash2 size={14} /> {part.kind === 'dark' ? 'Close gap' : 'Remove'}
        </button>
      </div>
    </div>
  );
}
