// The start screen: what the app does, the fastest way in (a song), your
// saved shows, and Tesla's examples. The preview car plays a demo show
// beside it.

import { ArrowRight, AudioLines, Copy, FolderOpen, Music, Pencil, Search, Sparkles, Trash2, Upload, Usb } from 'lucide-react';
import { formatLength } from '../core/songSearch';
import { LIBRARY, type LibraryShow } from '../library/catalog';
import { PartsDemo } from './PartsDemo';
import { ago, type ShowMeta } from './shows';
import { Artwork, MOD_KEY } from './SongSearch';

interface Props {
  shows: ShowMeta[];
  onFind: () => void;
  onSongFile: () => void;
  onShowFile: () => void;
  onOpen: (show: ShowMeta) => void;
  onRename: (show: ShowMeta) => void;
  onDuplicate: (show: ShowMeta) => void;
  onDelete: (show: ShowMeta) => void;
  onExample: (show: LibraryShow) => void;
  onUsbHelp: () => void;
  onAbout: () => void;
}

export function Home(p: Props) {
  const returning = p.shows.length > 0;
  return (
    <div className="home">
      <div className="home-inner">
        <header className="home-hero">
          <p className="home-eyebrow">
            <Sparkles size={13} /> Free · runs in your browser · nothing to install
          </p>
          <h1>{returning ? 'Welcome back.' : 'Make your Tesla dance to any song.'}</h1>
          <p className="home-lead">
            {returning
              ? 'Pick up a show where you left it, or start a new one from a song.'
              : 'Choose a song and get a full light show in seconds: headlights on the beat, doors on the drop. Fine-tune every flash if you like, then take it to the car on a USB drive.'}
          </p>
          <button className="home-search" onClick={p.onFind}>
            <Search size={18} />
            <span>Search for a song to start…</span>
            <kbd>{MOD_KEY} K</kbd>
          </button>
          <div className="home-alt">
            <button onClick={p.onSongFile}>
              <Upload size={15} /> Use a song file
            </button>
            <button onClick={p.onShowFile}>
              <FolderOpen size={15} /> Open a show file
            </button>
            <span className="muted">or drop either one anywhere</span>
          </div>
        </header>

        {returning && (
          <section className="home-section">
            <h2>Your shows</h2>
            <ul className="show-list">
              {p.shows.map((s) => (
                <li key={s.id} className="show-row">
                  <button className="show-open" onClick={() => p.onOpen(s)}>
                    <Artwork url={s.song?.artworkUrl} px={88} className="show-art" />
                    <span className="show-text">
                      <span className="show-title truncate">{s.title}</span>
                      <span className="show-meta truncate">
                        {[s.song?.artist, formatLength(s.durationMs), s.effectCount ? `${s.effectCount.toLocaleString()} effects` : 'Empty', ago(s.savedAt)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <ArrowRight size={16} className="show-go" />
                  </button>
                  <span className="show-actions">
                    <button className="icon-only" onClick={() => p.onRename(s)} aria-label={`Rename ${s.title}`} data-tip="Rename">
                      <Pencil size={14} />
                    </button>
                    <button className="icon-only" onClick={() => p.onDuplicate(s)} aria-label={`Duplicate ${s.title}`} data-tip="Duplicate">
                      <Copy size={14} />
                    </button>
                    <button className="icon-only danger" onClick={() => p.onDelete(s)} aria-label={`Delete ${s.title}`} data-tip="Delete">
                      <Trash2 size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!returning && (
          <ol className="home-steps" aria-label="How it works">
            <li>
              <span className="home-step-icon">
                <Music size={18} />
              </span>
              <strong>1. Pick a song</strong>
              <span className="muted">Search by name, or use an MP3, WAV, M4A or FLAC you have.</span>
            </li>
            <li>
              <span className="home-step-icon">
                <AudioLines size={18} />
              </span>
              <strong>2. Watch it come alive</strong>
              <span className="muted">One click choreographs lights, doors and windows to the music. Change anything.</span>
            </li>
            <li>
              <span className="home-step-icon">
                <Usb size={18} />
              </span>
              <strong>3. Take it to the car</strong>
              <span className="muted">Export, copy to a USB drive, and start it from Toybox.</span>
            </li>
          </ol>
        )}

        {!returning && <PartsDemo />}

        <section className="home-section">
          <h2>{returning ? 'Tesla’s example shows' : 'Or explore one of Tesla’s own shows'}</h2>
          <ul className="example-grid">
            {LIBRARY.map((s) => (
              <li key={s.id}>
                <button className="example" onClick={() => p.onExample(s)}>
                  <span className="example-title">{s.title}</span>
                  <span className="example-blurb">{s.blurb}</span>
                  <span className="example-meta">{s.downloadMB} MB download</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <footer className="home-foot">
          <span>Your songs and shows stay on this computer.</span>
          <button className="link" onClick={p.onUsbHelp}>
            How shows get into the car
          </button>
          <button className="link" onClick={p.onAbout}>
            About and credits
          </button>
        </footer>
      </div>
    </div>
  );
}
