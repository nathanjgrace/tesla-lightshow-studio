import { ArrowUpRight, CircleCheck, Download, FolderInput, Music, PlugZap, Scissors, TriangleAlert, Usb, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { decodeVin, VinError, type VinResult } from '../core/vin';
import type { VehicleProfile } from '../core/vehicles';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog: closes on Esc or a click outside, keeps Tab inside it, and
 * gives focus back to whatever opened it.
 */
export function Dialog({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Actions, pinned to the bottom of the dialog. */
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (!el.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>('.modal-body input, .modal-foot button.primary, .modal-body button');
    (first ?? el).focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button className="icon-only" onClick={onClose} aria-label="Close" data-tip="Close (Esc)">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** "Are you sure?" for things that can't be undone. */
export function ConfirmDialog({
  title,
  message,
  confirm,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className={danger ? 'danger' : 'primary'} data-autofocus onClick={onConfirm}>
            {confirm}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Dialog>
  );
}

export function RenameDialog({ name, onRename, onClose }: { name: string; onRename: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(name);
  const ok = value.trim().length > 0;
  return (
    <Dialog
      title="Rename this show"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!ok} onClick={() => onRename(value.trim())}>
            Rename
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onRename(value.trim());
        }}
      >
        <label className="stacked">
          <span>Name</span>
          <input data-autofocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} maxLength={80} />
        </label>
      </form>
    </Dialog>
  );
}

export function VinDialog({ onPick, onClose }: { onPick: (v: VehicleProfile) => void; onClose: () => void }) {
  const [vin, setVin] = useState('');
  const [result, setResult] = useState<VinResult>();
  const [error, setError] = useState<string>();

  function lookUp(e: React.FormEvent) {
    e.preventDefault();
    try {
      setResult(decodeVin(vin));
      setError(undefined);
    } catch (err) {
      setResult(undefined);
      setError(err instanceof VinError ? err.message : String(err));
    }
  }

  return (
    <Dialog title="Look up your car by VIN" onClose={onClose}>
      <p className="muted">
        Your VIN is the 17-character code shown in the car under <em>Controls → Software</em>, at the bottom of the driver's side
        of the windshield, and on your registration. It's decoded right here in your browser and never sent anywhere.
      </p>
      <form onSubmit={lookUp} className="vin-form">
        <input
          value={vin}
          onChange={(e) => setVin(e.target.value)}
          placeholder="e.g. 5YJXCBE25MF123456"
          maxLength={24}
          autoComplete="off"
          spellCheck={false}
          aria-label="VIN"
        />
        <button type="submit" className="primary">
          Look up
        </button>
      </form>
      {error && <p className="error-text">{error}</p>}
      {result && (
        <div className="vin-result">
          <p>
            <strong>
              {result.modelYear} {result.modelName}
            </strong>
            {result.plant && <span className="muted"> · built in {result.plant}</span>}
          </p>
          {!result.checkDigitValid && (
            <p className="warn-text">This VIN's check digit doesn't add up, which usually means a typo. Double-check it.</p>
          )}
          {result.unsupported && <p className="error-text">{result.unsupported}.</p>}
          {result.candidates.length > 1 && <p>That model year had more than one version. Which matches your car?</p>}
          <div className="choices">
            {result.candidates.map((v) => (
              <button key={v.id} className="choice" onClick={() => onPick(v)}>
                <strong>{v.name}</strong>
                <span className="muted">{v.hint}</span>
              </button>
            ))}
          </div>
          <p className="muted small">
            Some features (like side markers, fog lights or power liftgates) depend on region and options, not just the model
            year. The composer marks those rows with *.
          </p>
        </div>
      )}
    </Dialog>
  );
}

export function UsbHelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Putting a show on your Tesla" onClose={onClose} wide>
      <h3>Tesla's requirements</h3>
      <p className="muted small">
        From Tesla's official guide,{' '}
        <a href="https://github.com/teslamotors/light-show#running-a-custom-show-on-a-vehicle" target="_blank" rel="noreferrer">
          github.com/teslamotors/light-show
        </a>
        .
      </p>
      <ul>
        <li>
          The USB drive must be formatted as <strong>exFAT</strong>, <strong>FAT32</strong> (Windows), <strong>MS-DOS (FAT)</strong>{' '}
          (Mac), ext3 or ext4. <strong>NTFS doesn't work.</strong>
        </li>
        <li>
          It needs a folder at the top level named exactly <code>LightShow</code> (capital L and S, no space).
        </li>
        <li>
          That folder holds the show file (<code>.fseq</code>) and its music (<code>.wav</code> or <code>.mp3</code>, WAV recommended)
          with the <strong>same name</strong>, e.g. <code>myshow.fseq</code> and <code>myshow.wav</code>.
        </li>
        <li>You can keep several shows on one drive (car software 2023.44.25 or newer).</li>
        <li>
          The drive must <strong>not</strong> have a <code>TeslaCam</code> folder at the top level, or any map or firmware update
          files. Use a separate drive from your dashcam one.
        </li>
        <li>Music must be 44.1 kHz. Exports from this app already are.</li>
      </ul>

      <h3>Copying the export onto the drive</h3>
      <ol>
        <li>
          Click <strong>Export → Download for USB</strong>. You get a <code>.zip</code> file.
        </li>
        <li>Plug in the USB drive.</li>
        <li>
          Unzip the download (double-click it on a Mac; on Windows, right-click → <em>Extract All…</em>). Inside is a{' '}
          <code>LightShow</code> folder.
        </li>
        <li>
          Drag that <code>LightShow</code> folder onto the USB drive. If the drive already has one, put the two show files inside the
          existing folder instead.
        </li>
        <li>Eject the drive before unplugging it.</li>
      </ol>

      <h3>Formatting a drive (only if it isn't already exFAT or FAT32)</h3>
      <p className="warn-text">Formatting erases everything on the drive.</p>
      <p>
        <strong>Windows:</strong> open File Explorer → <em>This PC</em> → right-click the USB drive → <em>Format…</em> → File system:{' '}
        <em>exFAT</em> → <em>Start</em>.
      </p>
      <p>
        <strong>Mac:</strong> open <em>Disk Utility</em> (Applications → Utilities) → choose <em>View → Show All Devices</em> →
        select the USB drive itself (the top entry, not the volume under it) → <em>Erase</em> → Format: <em>ExFAT</em> (or{' '}
        <em>MS-DOS (FAT)</em>) → Scheme: <em>Master Boot Record</em> → <em>Erase</em>.
      </p>

      <h3>Playing it in the car</h3>
      <ol>
        <li>Plug the drive into a front USB port or the glovebox USB port and wait a few seconds.</li>
        <li>
          On the touchscreen open <strong>Toybox → Light Show</strong> and tap <strong>Schedule Show</strong>.
        </li>
        <li>Your show appears in the drop-down. Pick it and start it.</li>
      </ol>
      <p className="muted small">
        If the pop-up title says “Light Show” instead of “Custom Light Show”, the car didn't accept the drive: check the format,
        the folder name and that the file names match. If the files are found but something's wrong inside, the car shows an
        error message.
      </p>
    </Dialog>
  );
}

interface ExportProps {
  defaultName: string;
  /** The file-safe version of a name, as it will appear on the drive. */
  fileName: (name: string) => string;
  startMs: number;
  endMs: number;
  durationMs: number;
  errors: number;
  warnings: number;
  hasAudio: boolean;
  format: (ms: number) => string;
  onUsb: (name: string) => Promise<void>;
  onFseq: (name: string) => void;
  onResetRange: () => void;
  onReview: () => void;
  onHelp: () => void;
  onClose: () => void;
}

/** Export in two steps: check and download, then how to get it into the car. */
export function ExportDialog(p: ExportProps) {
  const [name, setName] = useState(p.defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const whole = p.startMs === 0 && p.endMs >= p.durationMs;
  const file = p.fileName(name);

  async function usb() {
    setBusy(true);
    setError(undefined);
    try {
      await p.onUsb(name);
      setDone(`${file}_LightShow.zip`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Dialog
        title="Your show is downloaded"
        subtitle={
          <>
            <code>{done}</code> is in your Downloads folder.
          </>
        }
        onClose={p.onClose}
        footer={
          <>
            <button onClick={p.onHelp}>Full instructions</button>
            <button className="primary" data-autofocus onClick={p.onClose}>
              Done
            </button>
          </>
        }
      >
        <ol className="steps">
          <li>
            <span className="step-icon">
              <FolderInput size={16} />
            </span>
            <div>
              <strong>Unzip it.</strong> Inside is a folder named <code>LightShow</code>.
            </div>
          </li>
          <li>
            <span className="step-icon">
              <Usb size={16} />
            </span>
            <div>
              <strong>Drag the LightShow folder onto a USB drive.</strong> The drive must be exFAT or FAT32, and not the one your dashcam uses (no <code>TeslaCam</code>{' '}
              folder).
            </div>
          </li>
          <li>
            <span className="step-icon">
              <PlugZap size={16} />
            </span>
            <div>
              <strong>Plug it into the car</strong>, in a front USB port or the glovebox.
            </div>
          </li>
          <li>
            <span className="step-icon">
              <Music size={16} />
            </span>
            <div>
              <strong>Toybox → Light Show → Schedule Show.</strong> Pick “{file}” and start it.
            </div>
          </li>
        </ol>
        <p className="callout">
          <TriangleAlert size={15} />
          <span>Doors, windows and the trunk can move during a show. Park with room around the car and keep people clear.</span>
        </p>
      </Dialog>
    );
  }

  const length = p.format(p.endMs - p.startMs).replace(/\.\d$/, '');
  return (
    <Dialog
      title="Export for your Tesla"
      subtitle="One download with everything the car needs. It plays on every Tesla that has Light Show."
      onClose={p.onClose}
      footer={
        <>
          <button onClick={() => p.onFseq(name)} disabled={busy} data-tip="Just the .fseq, without the music or the folder">
            Show file only
          </button>
          <button className="primary" data-autofocus onClick={() => void usb()} disabled={busy}>
            <Download size={15} />
            {busy ? 'Preparing…' : 'Download for USB'}
          </button>
        </>
      }
    >
      <label className="stacked">
        <span>Name in the car</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} spellCheck={false} />
        <span className="muted small">
          Saved as <code>{file}.fseq</code> and <code>{file}.wav</code>.
        </span>
      </label>
      <ul className="export-summary">
        <li>
          <Scissors size={15} />
          <span>
            {whole ? (
              <>
                <strong>The whole song</strong>, {length}
              </>
            ) : (
              <>
                <strong>
                  {p.format(p.startMs)} to {p.format(p.endMs)}
                </strong>{' '}
                of the song, {length}
              </>
            )}
            <span className="muted small"> · drag the red handles above the waveform to change it</span>
          </span>
          {!whole && (
            <button className="link" onClick={p.onResetRange}>
              Use the whole song
            </button>
          )}
        </li>
        <li className={p.errors ? 'bad' : p.warnings ? 'warn' : 'good'}>
          {p.errors || p.warnings ? <TriangleAlert size={15} /> : <CircleCheck size={15} />}
          <span>
            {p.errors ? (
              <>
                <strong>
                  {p.errors} {p.errors === 1 ? 'problem' : 'problems'}
                </strong>{' '}
                will stop the car from playing it
              </>
            ) : p.warnings ? (
              <>
                <strong>
                  {p.warnings} {p.warnings === 1 ? 'thing' : 'things'} to check
                </strong>
                : it will play, but may not look as planned
              </>
            ) : (
              <>
                <strong>Passes Tesla's rules</strong>
              </>
            )}
          </span>
          {(p.errors > 0 || p.warnings > 0) && (
            <button className="link" onClick={p.onReview}>
              Review
            </button>
          )}
        </li>
        <li className={p.hasAudio ? 'good' : 'warn'}>
          {p.hasAudio ? <CircleCheck size={15} /> : <TriangleAlert size={15} />}
          <span>
            {p.hasAudio ? (
              <>
                <strong>Music included</strong>, converted to the 44.1 kHz WAV the car needs
              </>
            ) : (
              <>
                <strong>No music loaded</strong>: the download will only hold the show file, and the car needs both
              </>
            )}
          </span>
        </li>
      </ul>
      {error && <p className="error-text">Export failed: {error}</p>}
    </Dialog>
  );
}

const MODEL_CREDITS: [car: string, author: string, authorUrl: string, license: string][] = [
  ['Model 3 (2017 – 2023)', 'David_Holiday', 'https://sketchfab.com/David_Holiday', 'CC BY 4.0'],
  ['Model 3 (2024+)', 'tonielpro520', 'https://sketchfab.com/tonielpro520', 'CC BY 4.0'],
  ['Model X', 'ItsDiyor', 'https://sketchfab.com/ItsDiyor', 'CC BY 4.0'],
  ['Model Y (2020 – 2024)', 'tonielpro520', 'https://sketchfab.com/tonielpro520', 'CC BY 4.0'],
  ['Model Y (2025+)', 'BloxBloger', 'https://sketchfab.com/BloxBloger', 'CC BY-NC 4.0'],
];

const REPO = 'https://github.com/nathanjgrace/tesla-lightshow-studio';

export function AboutDialog({ version, onClose }: { version: string; onClose: () => void }) {
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer">
      {text}
      <ArrowUpRight size={12} />
    </a>
  );
  return (
    <Dialog title="About Lightshow Studio" subtitle={`Version ${version}`} onClose={onClose} wide>
      <p>
        A free, open-source editor for Tesla light shows. Pick a song, let it choreograph a first version, shape every light and door yourself, and export a
        file the car plays from a USB drive.
      </p>
      <h3>Your files stay with you</h3>
      <ul>
        <li>Songs and shows are read and saved in this browser. Nothing is uploaded.</li>
        <li>Searching for a song sends what you type to Apple Music's or Deezer's public catalog.</li>
        <li>Tesla's example shows and its Model S and Cybertruck models are downloaded from Tesla's GitHub repository when you open them.</li>
      </ul>
      <h3>3D models</h3>
      <table className="credits">
        <tbody>
          {MODEL_CREDITS.map(([car, author, url, license]) => (
            <tr key={car}>
              <td>{car}</td>
              <td>{link(url, author)}</td>
              <td className="muted">{license}</td>
            </tr>
          ))}
          <tr>
            <td>Model S, Cybertruck</td>
            <td>{link('https://github.com/teslamotors/light-show', 'Tesla')}</td>
            <td className="muted">from Tesla's light-show repo</td>
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Community models are adapted (scaled, split into moving parts, lamps mapped to channels) and keep their own licenses. {link(`${REPO}/blob/main/public/models/CREDITS.md`, 'Full credits')}
      </p>
      <h3>Open source</h3>
      <p>
        The code is licensed under AGPL-3.0. {link(REPO, 'Source on GitHub')} · {link(`${REPO}/issues/new`, 'Report a problem or suggest something')}
      </p>
      <p className="muted small">
        An independent project, not affiliated with or endorsed by Tesla, Inc. Tesla, Model S, Model 3, Model X, Model Y and Cybertruck are trademarks of Tesla, Inc. Light
        shows are meant for parked cars on private property.
      </p>
    </Dialog>
  );
}
