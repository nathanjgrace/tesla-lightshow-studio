// What a new, empty show says while its song is being listened to: the parts
// are found and the whole show is generated on its own, and this card is the
// way out for someone who would rather start empty or draw every light.

import { LayoutList, LoaderCircle, PencilRuler, Sparkles } from 'lucide-react';
import type { AnalysisState } from './GeneratePanel';

interface Props {
  title: string;
  state: AnalysisState;
  car: string;
  /** Start with an empty arrangement: the user places the parts. */
  onArrange: () => void;
  /** Draw every light by hand, in Manual view. */
  onDismiss: () => void;
}

export function QuickStart({ title, state, car, onArrange, onDismiss }: Props) {
  const failed = state.status === 'failed';
  return (
    <div className="quickstart" role="dialog" aria-label="Building a show from this song">
      <span className="quickstart-icon">{failed ? <Sparkles size={20} /> : <LoaderCircle size={20} className="song-spin" />}</span>
      <h2>{failed ? 'Couldn’t read this song' : `Building a show for “${title}”`}</h2>
      {failed ? (
        <p className="error-text">{state.error}. You can still build the show by hand.</p>
      ) : (
        <p className="muted">
          Listening for the beat, the bass line and the song’s parts, then choreographing the {car}. It takes a few seconds; afterwards you can move the parts, change the style in Auto-generate, or
          pick another car.
        </p>
      )}
      <button className="large quickstart-arrange" onClick={onArrange}>
        <LayoutList size={16} /> Start with an empty arrangement instead
      </button>
      <button className="link quiet" onClick={onDismiss}>
        <PencilRuler size={13} /> I’ll draw every light by hand
      </button>
    </div>
  );
}
