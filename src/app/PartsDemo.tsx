// A few seconds of what Auto view does, drawn with CSS so it stays sharp and
// weighs nothing: a Drop is dragged from the palette onto the song, takes its
// place among the parts, and only the lights under it change.

import { MousePointer2 } from 'lucide-react';
import { PARTS, type PartKind } from '../core/arrange';

const CHIPS: PartKind[] = ['intro', 'verse', 'chorus', 'build', 'drop'];
/** The song before the drag: three parts, as shares of its length. */
const SONG: [PartKind, number][] = [
  ['intro', 20],
  ['verse', 50],
  ['chorus', 30],
];
/** Where the dropped part lands (percent of the song). */
const DROP = { from: 44, to: 70 };

const BARS = 72;
/** A made-up waveform: quiet intro, louder later, loudest where the drop goes. */
function barHeight(i: number): number {
  const at = (i / BARS) * 100;
  const base = at < 20 ? 0.28 : at >= DROP.from && at < DROP.to ? 0.9 : at >= 70 ? 0.72 : 0.5;
  const wobble = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
  return Math.max(0.12, base * (0.55 + wobble * 0.45));
}

const color = (kind: PartKind) => ({ '--part': PARTS[kind].color }) as React.CSSProperties;

export function PartsDemo() {
  return (
    <section className="home-section parts-demo">
      <div className="pd-text">
        <h2>Shape the show part by part</h2>
        <p>Drag a drop onto the music, stretch a chorus, ask for another take. Only that part of the show changes; lock the ones you love.</p>
      </div>
      <div className="pd-stage" aria-hidden="true">
        <div className="pd-chips">
          {CHIPS.map((kind) => (
            <span key={kind} className={`pd-chip${kind === 'drop' ? ' pd-source' : ''}`} style={color(kind)}>
              <i />
              {PARTS[kind].label}
            </span>
          ))}
        </div>
        <div className="pd-song">
          <div className="pd-wave">
            {Array.from({ length: BARS }, (_, i) => (
              <i key={i} style={{ height: `${barHeight(i) * 100}%` }} />
            ))}
          </div>
          <div className="pd-strip">
            {SONG.map(([kind, share]) => (
              <span key={kind} style={{ ...color(kind), width: `${share}%` }}>
                {PARTS[kind].label}
              </span>
            ))}
            <span className="pd-new" style={{ ...color('drop'), left: `${DROP.from}%`, width: `${DROP.to - DROP.from}%` }}>
              {PARTS.drop.label}
            </span>
          </div>
          <div className="pd-lights">
            <div className="pd-lights-new" style={{ left: `${DROP.from}%`, width: `${DROP.to - DROP.from}%` }} />
          </div>
          <span className="pd-drag">
            <span className="pd-chip" style={color('drop')}>
              <i />
              {PARTS.drop.label}
            </span>
            <MousePointer2 size={16} fill="#fff" />
          </span>
        </div>
      </div>
    </section>
  );
}
