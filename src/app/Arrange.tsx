// The arrangement controls: the palette of parts to drag onto the song, the
// card for one part (kind, intensity, doors, another take), and the switch
// between the simple and detailed views.

import { Link2, PencilLine, RefreshCw, Trash2, X } from 'lucide-react';
import { useCallback, useRef } from 'react';
import { PART_KINDS, PARTS, type Part, type PartKind, type PartLevel } from '../core/arrange';
import { formatTime } from '../core/validate';
import { useDismiss } from './useDismiss';

/** The drag payload type for a part kind dragged from the palette. */
export const PART_DRAG_TYPE = 'application/x-lightshow-part';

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
  return (
    <div className="part-palette">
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
            onClick={() => onPlace(kind)}
            data-tip={`${PARTS[kind].hint}. Drag onto the song, or click to start one at the playhead`}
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
}

/** The auto-regenerate switch, with the button that applies waiting changes when it's off. */
export function AutoUpdate({ autoUpdate, onAutoUpdate, stale, onUpdate }: AutoUpdateProps) {
  return (
    <div className="part-palette-side">
      {stale && !autoUpdate && (
        <button className="primary part-update" onClick={onUpdate} data-tip="Generate the parts you changed">
          <RefreshCw size={14} /> Update show
        </button>
      )}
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
  onChange: (patch: Partial<Pick<Part, 'kind' | 'intensity' | 'doors' | 'unlinked'>>) => void;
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
        <button className="icon" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>
      </div>
      <p className="part-card-hint">{info.hint}.</p>

      {part.edited && (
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
                <button key={l.id} role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => onChange({ intensity: l.id === 'medium' ? undefined : l.id })}>
                  {l.label}
                </button>
              );
            })}
          </div>
        </>
      )}

      {hasDoors && (
        <label className="part-check">
          <input type="checkbox" checked={part.doors !== false} onChange={(e) => onChange({ doors: e.target.checked ? undefined : false })} />
          <span>Doors and windows may move here</span>
        </label>
      )}
      {hasSiblings && (
        <label className="part-check" data-tip={`On: every ${info.label.toLowerCase()} is choreographed the same way. Off: this one gets its own take`}>
          <input type="checkbox" checked={!part.unlinked} onChange={(e) => onChange({ unlinked: !e.target.checked })} />
          <span>
            <Link2 size={13} /> Match the other {plural}
          </span>
        </label>
      )}

      <div className="part-card-actions">
        {part.kind !== 'dark' && (
          <button onClick={onRefresh} data-tip={hasSiblings && !part.unlinked ? `Another take on every ${info.label.toLowerCase()}` : 'Another take on this part'}>
            <RefreshCw size={14} /> Try another
          </button>
        )}
        <button className="quiet-danger" onClick={onRemove} disabled={!canRemove} data-tip="Remove: the part before it carries on">
          <Trash2 size={14} /> Remove
        </button>
      </div>
    </div>
  );
}
