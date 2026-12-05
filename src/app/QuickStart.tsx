// The first thing in a new, empty show: one card that turns the song into a
// show. Car, style, go. Everything stays editable afterwards.

import { LoaderCircle, PencilRuler, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { STYLES, type GenerateOptions, type StyleId } from '../core/generate';
import { vehiclesByModel, type VehicleProfile } from '../core/vehicles';
import { loadOptions, type AnalysisState } from './GeneratePanel';
import { store } from './storage';

interface Props {
  title: string;
  state: AnalysisState;
  vehicle: VehicleProfile;
  onVehicle: (id: string) => void;
  onGenerate: (options: GenerateOptions) => void;
  onDismiss: () => void;
}

export function QuickStart({ title, state, vehicle, onVehicle, onGenerate, onDismiss }: Props) {
  const [options, setOptions] = useState<GenerateOptions>(loadOptions);
  const update = (change: Partial<GenerateOptions>) => {
    const next = { ...options, ...change };
    setOptions(next);
    store('generate', JSON.stringify({ style: next.style, intensity: next.intensity, closures: next.closures }));
  };
  const hasClosures = vehicle.channels.some((c) => c.kind === 'closure');
  const ready = state.status === 'ready';
  const failed = state.status === 'failed';

  return (
    <div className="quickstart" role="dialog" aria-label="Create a show from this song">
      <span className="quickstart-icon">
        <Sparkles size={20} />
      </span>
      <h2>Let’s build a show for “{title}”</h2>
      <p className="muted">The lights follow the kick, snare and melody; the big moves land on the drop. You can change anything afterwards.</p>

      <label className="quickstart-field">
        <span className="quickstart-label">Your car</span>
        <select value={vehicle.id} onChange={(e) => onVehicle(e.target.value)}>
          {vehiclesByModel().map((m) => (
            <optgroup key={m.name} label={m.name}>
              {m.variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>

      <div className="quickstart-field">
        <span className="quickstart-label">Style</span>
        <div className="generate-styles" role="radiogroup" aria-label="Style">
          {(Object.keys(STYLES) as StyleId[]).map((id) => (
            <button key={id} role="radio" aria-checked={options.style === id} className={options.style === id ? 'on' : ''} onClick={() => update({ style: id })}>
              <span className="generate-style-name">{STYLES[id].label}</span>
              <span className="generate-style-hint">{STYLES[id].hint}</span>
            </button>
          ))}
        </div>
      </div>

      {hasClosures && (
        <label className="quickstart-check">
          <input type="checkbox" checked={options.closures} onChange={(e) => update({ closures: e.target.checked })} />
          <span>Move the doors, windows and mirrors too</span>
        </label>
      )}

      <button className="primary large" disabled={!ready} onClick={() => onGenerate(options)}>
        {ready ? (
          <>
            <Sparkles size={16} /> Generate my show
          </>
        ) : failed ? (
          'Couldn’t read this song'
        ) : (
          <>
            <LoaderCircle size={16} className="song-spin" /> Listening to the song…
          </>
        )}
      </button>
      {failed && <p className="error-text">{state.error}. You can still build the show by hand.</p>}
      <button className="link quiet" onClick={onDismiss}>
        <PencilRuler size={13} /> I’ll build it by hand
      </button>
    </div>
  );
}
