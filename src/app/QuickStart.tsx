// The first thing in a new, empty show: car and style, then either arrange
// the song in parts yourself or have the parts suggested and generated.

import { LayoutList, LoaderCircle, PencilRuler, Sparkles } from 'lucide-react';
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
  /** Start with an empty arrangement: the user places the parts. */
  onArrange: () => void;
  /** Find the parts in the song and generate the whole show. */
  onGenerate: (options: GenerateOptions) => void;
  /** Draw every light by hand, in Manual view. */
  onDismiss: () => void;
}

export function QuickStart({ title, state, vehicle, onVehicle, onArrange, onGenerate, onDismiss }: Props) {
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
      <p className="muted">Pick your car and a style. Then lay the song out in parts (intro, verse, build, drop…) and each one is choreographed to its kick, snare and melody.</p>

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

      <button className="primary large quickstart-arrange" onClick={onArrange}>
        <LayoutList size={16} /> Arrange it myself
      </button>
      <button className="large quickstart-suggest" disabled={!ready} onClick={() => onGenerate(options)}>
        {ready ? (
          <>
            <Sparkles size={16} /> Suggest the parts and generate it for me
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
        <PencilRuler size={13} /> I’ll draw every light by hand
      </button>
    </div>
  );
}
