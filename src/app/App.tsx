import {
  Check,
  CircleCheck,
  CircleHelp,
  Columns2,
  Copy,
  Download,
  FolderOpen,
  Home as HomeIcon,
  Info,
  Keyboard,
  Library,
  LifeBuoy,
  Music,
  Pause,
  Pencil,
  Play,
  Repeat,
  Rows2,
  Scissors,
  Search,
  SkipBack,
  Trash2,
  TriangleAlert,
  Usb,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { DEMO_DURATION_MS, demoProject } from '../core/demo';
import { showFileName } from '../core/export';
import { readFseq } from '../core/fseq';
import { changedSpans, clearParts, fitParts, isCleared, isKept, keepEdited, markEdited, partsFromSections, placePart, PARTS, refreshPart, removePart, reviveParts, updatePart, type Part, type PartKind } from '../core/arrange';
import { CHANNELS_BY_ID } from '../core/channels';
import { generateShow, planSections, type GenerateOptions } from '../core/generate';
import {
  beatOffsets,
  blankProject,
  compileProject,
  effectFamily,
  EFFECT_HOTKEYS,
  isClosureKind,
  mirrored,
  newEffectId,
  projectFromShow,
  repeated,
  type Effect,
  type EffectKind,
  type Project,
} from '../core/project';
import { stepFrame, stepTime } from '../core/scrub';
import { simulate } from '../core/simulate';
import { bestMatch, durationWarning, guessFromFileName, songInfo, SOURCE_NAMES, type SongInfo } from '../core/songSearch';
import { formatTime, issueApplies, validate, type Issue } from '../core/validate';
import { DEFAULT_VEHICLE_ID, VEHICLES_BY_ID, vehiclesByModel, type VehicleProfile } from '../core/vehicles';
import { LIBRARY, type LibraryShow } from '../library/catalog';
import { AUDIO_ACCEPT, audioType, fromZip, isAudioFile, loadLibraryShow, type LoadedFiles } from '../library/load';
import { audioDurationMs, computePeaks, type Peaks } from './audio';
import type { CarScene } from './car/CarScene';
import { shortVehicleName, useCarLook } from './carLook';
import { CarView } from './CarView';
import { ChannelPreviews } from './channelPreviews';
import { buildRows, Composer, type Range, type ZoomTo } from './Composer';
import { ComposerBar } from './ComposerBar';
import { AboutDialog, ConfirmDialog, ExportDialog, RenameDialog, UsbHelpDialog, VinDialog } from './dialogs';
import { exportFseq, exportUsbZip } from './exportShow';
import { AutoUpdate, PartPalette, ViewToggle, type ViewMode } from './Arrange';
import { GenerateButton, loadOptions, type AnalysisState } from './GeneratePanel';
import { Home } from './Home';
import { Menu } from './Menu';
import { analyzeSong } from './musicAnalysis';
import { searchSongs } from './musicSearch';
import { PaintPicker } from './PaintPicker';
import { Playback } from './playback';
import { QuickStart } from './QuickStart';
import { Shortcuts } from './Shortcuts';
import { deleteShow, duplicateShow, listShows, loadShow, newShowId, renameShow, saveShow, type ShowMeta, type ShowSource } from './shows';
import { MOD_KEY, SongBadge, SongSearchDialog, Toast } from './SongSearch';
import { store, stored } from './storage';
import { Tooltips } from './Tooltip';
import { useDismiss } from './useDismiss';
import { useEditor } from './useEditor';

declare const __APP_VERSION__: string;

type Layout = 'side' | 'stack';
type Modal =
  | { kind: 'vin' | 'export' | 'help' | 'song' | 'about' }
  | { kind: 'rename'; show?: ShowMeta }
  | { kind: 'refresh'; id: string }
  | { kind: 'rearrange'; action: 'clear' | 'detect' }
  | { kind: 'delete'; show?: ShowMeta }
  | undefined;

interface Doc {
  /** Changes whenever a different show is opened. */
  key: string;
  /** Its id in "Your shows". */
  id: string;
  title: string;
  audio: Blob | undefined;
  /** Where it came from. */
  source: ShowSource;
  /** The song behind a new show, from a music catalog (metadata only). */
  song?: SongInfo;
  createdAt: number;
  /** Kept in "Your shows". Tesla's examples aren't until they're edited. */
  keep: boolean;
}

type ToastState = { message: string; tone?: 'info' | 'warn' | 'good'; action?: { label: string; onSelect: () => void } };

const REPO_ISSUES = 'https://github.com/nathanjgrace/tesla-lightshow-studio/issues/new';

function IssueList({ issues, onSeek }: { issues: Issue[]; onSeek: (timeMs: number) => void }) {
  return (
    <ul>
      {issues.map((issue, i) => (
        <li key={i} className={`issue ${issue.severity}`}>
          <button
            className="when"
            disabled={issue.timeMs === undefined}
            onClick={() => issue.timeMs !== undefined && onSeek(issue.timeMs)}
            data-tip={issue.timeMs !== undefined ? 'Jump there' : undefined}
          >
            {issue.timeMs !== undefined ? formatTime(issue.timeMs) : '—'}
          </button>
          <span>{issue.message}</span>
        </li>
      ))}
    </ul>
  );
}

let docCounter = 0;

export function App() {
  const playback = useMemo(() => new Playback(), []);
  /** Plays the start screen's demo show: no sound, looping. */
  const demoPlayback = useMemo(() => new Playback(), []);
  const editor = useEditor();
  // Lets automated browser checks drive the app during development.
  if (import.meta.env.DEV) Object.assign(window, { __playback: playback, __editor: editor });
  const playing = useSyncExternalStore(
    (cb) => playback.subscribeState(cb),
    () => playback.isPlaying,
  );

  const [chosenLayout, setLayout] = useState<Layout>(() => (stored('layout') === 'stack' ? 'stack' : 'side'));
  // Too narrow for two columns (a phone, a small window): always top and bottom.
  const [narrow, setNarrow] = useState(() => window.innerWidth < 760);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < 760);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const layout: Layout = narrow ? 'stack' : chosenLayout;
  const [split, setSplit] = useState(() => {
    const v = Number(stored('split'));
    return v > 0.15 && v < 0.85 ? v : 0.38;
  });
  /** Just the car, as big as the window: for watching a show. */
  const [theater, setTheater] = useState(false);
  const [vehicle, setVehicle] = useState<VehicleProfile>(
    () => VEHICLES_BY_ID.get(stored('vehicle') ?? '') ?? VEHICLES_BY_ID.get(DEFAULT_VEHICLE_ID)!,
  );
  const look = useCarLook(vehicle);
  const [carScene, setCarScene] = useState<CarScene>();
  const previews = useMemo(() => carScene && new ChannelPreviews(carScene), [carScene]);
  // Which trim options the current car's model supports; refreshed when the model changes.
  const [trimOptions, setTrimOptions] = useState<{ trim: boolean; wheels: boolean }>();
  useEffect(() => {
    if (!carScene) return;
    const update = () => setTrimOptions(carScene.trimOptions());
    update();
    return carScene.onBodyChange(update);
  }, [carScene]);
  useEffect(() => () => previews?.dispose(), [previews]);
  const [looping, setLooping] = useState(false);
  const muted = useSyncExternalStore((cb) => playback.subscribeState(cb), () => playback.isMuted);
  const rate = useSyncExternalStore((cb) => playback.subscribeState(cb), () => playback.playbackRate);
  const [doc, setDoc] = useState<Doc>();
  const [shows, setShows] = useState<ShowMeta[]>([]);
  /** False until we know whether to open the last show or the start screen. */
  const [booted, setBooted] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [range, setRange] = useState<Range>({ startMs: 0, endMs: 0 });
  const [peaks, setPeaks] = useState<Peaks>();
  const [analysis, setAnalysis] = useState<AnalysisState>({ status: 'none' });
  const [generateSignal, setGenerateSignal] = useState(0);
  const [shortcutsSignal, setShortcutsSignal] = useState(0);
  /** The arrangement: the song's parts, which Auto-generate choreographs one by one. */
  const [parts, setParts] = useState<Part[]>();
  /** Auto (simple): parts and summary rows. Manual (detailed): every channel and the drawing tools. */
  const [view, setView] = useState<ViewMode>('detailed');
  /** Door moves were edited by hand: regenerating parts leaves them alone. */
  const [doorsByHand, setDoorsByHand] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(() => stored('autoRegenerate') !== '0');
  /** Parts changed since the lights were generated (auto-regenerate is off). */
  const [stale, setStale] = useState(false);
  /** Drops placed in an older version, until they become parts. */
  const legacyDrops = useRef<number[]>(undefined);
  /** The show (by key) that has been generated in this session. */
  const [builtOn, setBuiltOn] = useState<string>();
  /** Shows where "I'll build it by hand" was chosen. */
  const [byHand, setByHand] = useState<string>();
  const [loading, setLoading] = useState<{ label: string; progress?: number }>();
  const [error, setError] = useState<string>();
  const [checksOpen, setChecksOpen] = useState(false);
  const [modal, setModal] = useState<Modal>();
  const [toast, setToast] = useState<ToastState>();
  const loadToken = useRef(0);
  const zoomRef = useRef<(factor: ZoomTo) => void>(undefined);
  const clipboard = useRef<Effect[]>([]);
  const openInput = useRef<HTMLInputElement>(null);
  const songInput = useRef<HTMLInputElement>(null);
  const checksRef = useRef<HTMLDivElement>(null);
  useDismiss(checksOpen, checksRef, useCallback(() => setChecksOpen(false), []));

  // The show is compiled from the editable project; everything else derives from it.
  const show = useMemo(() => (editor.project ? compileProject(editor.project) : undefined), [editor.project]);
  const sim = useMemo(() => (show ? simulate(show, vehicle) : undefined), [show, vehicle]);
  const allIssues = useMemo(() => (show ? validate(show) : []), [show]);
  // A show plays on any Tesla; problems that can't happen on the chosen car are listed apart.
  const issues = useMemo(() => allIssues.filter((i) => issueApplies(i, vehicle)), [allIssues, vehicle]);
  const otherIssues = useMemo(() => allIssues.filter((i) => !issueApplies(i, vehicle)), [allIssues, vehicle]);
  const durationMs = show ? show.frameCount * show.stepTimeMs : 0;
  if (import.meta.env.DEV) Object.assign(window, { __parts: parts, __range: range });

  const home = booted && !doc && !loading;

  // The start screen's car plays a short demo show, silently, on a loop.
  const demoSim = useMemo(() => (home ? simulate(compileProject(demoProject(vehicle)), vehicle) : undefined), [home, vehicle]);
  useEffect(() => {
    if (!home) return;
    demoPlayback.setSource(undefined, DEMO_DURATION_MS);
    demoPlayback.setLoop({ startMs: 0, endMs: DEMO_DURATION_MS });
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) demoPlayback.play();
    return () => demoPlayback.pause();
  }, [home, demoPlayback]);

  const refreshShows = useCallback(() => void listShows().then(setShows), []);

  // ---- Saving -------------------------------------------------------------

  /** Shows whose audio is already stored, so it isn't rewritten on every edit. */
  const audioStored = useRef(new Set<string>());
  /** The project as it was opened: an example is only kept once it differs. */
  const opened = useRef<{ key: string; project: Project }>(undefined);
  const pendingSave = useRef<() => void>(undefined);
  useEffect(() => {
    const project = editor.project;
    if (!doc || !project) return;
    const edited = opened.current?.key === doc.key && opened.current.project.effects !== project.effects;
    if (!doc.keep && !edited) return;
    const save = () => {
      pendingSave.current = undefined;
      const meta: ShowMeta = {
        id: doc.id,
        title: doc.title,
        source: doc.source,
        ...(doc.song ? { song: doc.song } : {}),
        durationMs: project.frameCount * project.stepTimeMs,
        effectCount: project.effects.length,
        hasAudio: !!doc.audio,
        createdAt: doc.createdAt,
        savedAt: Date.now(),
      };
      const withAudio = doc.audio && !audioStored.current.has(doc.id) ? doc.audio : undefined;
      saveShow(meta, { project, range, view, ...(parts ? { parts } : {}), ...(doorsByHand ? { doorsByHand } : {}) }, withAudio)
        .then(() => {
          audioStored.current.add(doc.id);
          store('lastShow', doc.id);
          setSaveState('saved');
          refreshShows();
        })
        .catch(() => setSaveState('error'));
    };
    setSaveState('saving');
    pendingSave.current = save;
    const timer = window.setTimeout(save, 500);
    return () => window.clearTimeout(timer);
  }, [doc, editor.project, range, parts, view, doorsByHand, refreshShows]);

  // Don't lose the last half second of work when the tab is hidden or closed.
  useEffect(() => {
    const flush = () => pendingSave.current?.();
    const onHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, []);

  // ---- Opening shows ------------------------------------------------------

  const setUrlShow = (id: string | undefined) => {
    const url = new URL(location.href);
    url.search = '';
    if (id) url.searchParams.set('show', id);
    history.replaceState(null, '', url);
  };

  const open = useCallback(
    async (
      next: Omit<Doc, 'key' | 'audio'>,
      files: LoadedFiles | { audio: Blob; blankMs: number } | { audio: Blob | undefined; project: Project; range: Range; drops?: number[]; parts?: Part[]; view?: ViewMode; doorsByHand?: boolean },
      token: number,
    ) => {
      const project = 'project' in files ? files.project : 'blankMs' in files ? blankProject(files.blankMs) : projectFromShow(readFseq(files.fseq));
      if (token !== loadToken.current) return;
      pendingSave.current?.();
      const duration = project.frameCount * project.stepTimeMs;
      const key = String(++docCounter);
      opened.current = { key, project };
      editor.load(project);
      setDoc({ ...next, key, audio: files.audio });
      setRange('range' in files ? files.range : { startMs: 0, endMs: duration });
      legacyDrops.current = 'drops' in files ? files.drops : undefined;
      setParts('parts' in files && files.parts ? reviveParts(files.parts) : undefined);
      // A new show from a song starts in Auto; anything opened from a file shows every channel.
      setView('view' in files && files.view ? files.view : 'blankMs' in files ? 'simple' : 'detailed');
      setDoorsByHand('doorsByHand' in files && !!files.doorsByHand);
      setStale(false);
      setBuiltOn(undefined);
      setPeaks(undefined);
      setSaveState('saved');
      setTheater(false);
      playback.setSource(files.audio, duration);
      setLoading(undefined);
      setAnalysis({ status: files.audio ? 'pending' : 'none' });
      if (files.audio) {
        const audio = files.audio;
        computePeaks(audio)
          .then((p) => token === loadToken.current && setPeaks(p))
          .catch(() => {});
        // Beats and sections, for the beat grid and Auto-generate.
        analyzeSong(audio)
          .then((a) => token === loadToken.current && setAnalysis({ status: 'ready', analysis: a }))
          .catch((e: unknown) => token === loadToken.current && setAnalysis({ status: 'failed', error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [playback, editor],
  );

  const openLibrary = useCallback(
    (show: LibraryShow) => {
      const token = ++loadToken.current;
      setError(undefined);
      playback.pause();
      setLoading({ label: `Downloading “${show.title}” from Tesla’s repository…`, progress: 0 });
      setUrlShow(show.id);
      // Single-car mode: multi-car shows play the first car's part.
      loadLibraryShow(show, 1, (p) => token === loadToken.current && setLoading((l) => l && { ...l, progress: p }))
        .then((files) => open({ id: newShowId(), title: show.title, source: { kind: 'library', id: show.id }, createdAt: Date.now(), keep: false }, files, token))
        .catch((e: unknown) => {
          if (token !== loadToken.current) return;
          setLoading(undefined);
          setUrlShow(undefined);
          setError(e instanceof Error ? e.message : String(e));
        });
    },
    [open, playback],
  );

  const openSaved = useCallback(
    async (id: string, quiet = false): Promise<boolean> => {
      const token = ++loadToken.current;
      setError(undefined);
      playback.pause();
      const saved = await loadShow(id);
      if (token !== loadToken.current) return true;
      if (!saved) {
        if (!quiet) setError('That show is no longer saved in this browser.');
        refreshShows();
        return false;
      }
      setUrlShow(undefined);
      audioStored.current.add(id);
      const { meta } = saved;
      await open(
        { id, title: meta.title, source: meta.source, ...(meta.song ? { song: meta.song } : {}), createdAt: meta.createdAt, keep: true },
        {
          audio: saved.audio,
          project: saved.project,
          range: saved.range,
          ...(saved.drops ? { drops: saved.drops } : {}),
          ...(saved.parts ? { parts: saved.parts } : {}),
          ...(saved.view ? { view: saved.view } : {}),
          ...(saved.doorsByHand ? { doorsByHand: true } : {}),
        },
        token,
      );
      store('lastShow', id);
      return true;
    },
    [open, playback, refreshShows],
  );

  // On first load: a linked example, else the show that was open last time, else the start screen.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    refreshShows();
    const linked = LIBRARY.find((s) => s.id === new URLSearchParams(location.search).get('show'));
    const last = stored('lastShow');
    if (linked) {
      openLibrary(linked);
      setBooted(true);
    } else if (last) void openSaved(last, true).then(() => setBooted(true));
    else setBooted(true);
  }, [openLibrary, openSaved, refreshShows]);

  // Loop: keep replaying the export range.
  useEffect(() => playback.setLoop(looping && range.endMs > range.startMs ? range : undefined), [playback, looping, range]);

  const goHome = useCallback(() => {
    pendingSave.current?.();
    ++loadToken.current;
    playback.pause();
    playback.setSource(undefined, 0);
    editor.close();
    setDoc(undefined);
    setLoading(undefined);
    setAnalysis({ status: 'none' });
    setPeaks(undefined);
    setChecksOpen(false);
    setTheater(false);
    setUrlShow(undefined);
    store('lastShow', undefined);
    refreshShows();
  }, [playback, editor, refreshShows]);

  async function openFiles(list: FileList | File[]) {
    const files = Array.from(list);
    const token = ++loadToken.current;
    setError(undefined);
    playback.pause();
    try {
      let loadedFiles: LoadedFiles;
      const zip = files.find((f) => /\.zip$/i.test(f.name));
      const fseq = files.find((f) => /\.fseq$/i.test(f.name));
      const audio = files.find((f) => isAudioFile(f.name));
      if (zip) loadedFiles = fromZip(new Uint8Array(await zip.arrayBuffer()));
      else if (fseq) {
        loadedFiles = {
          fseq: new Uint8Array(await fseq.arrayBuffer()),
          ...(audio ? { audio: new Blob([audio], { type: audioType(audio.name) }) } : {}),
        };
      } else throw new Error('Choose a .fseq file (and its music, if you have it), or a .zip exported from here');
      const name = (zip ?? fseq)!.name;
      setUrlShow(undefined);
      await open({ id: newShowId(), title: name.replace(/\.(zip|fseq)$/i, '').replace(/_LightShow$/, '').replace(/_/g, ' '), source: { kind: 'file', name }, createdAt: Date.now(), keep: true }, loadedFiles, token);
      if (!loadedFiles.audio) setToast({ message: 'Opened without music. To hear it and export for the car, open the .fseq together with its song file.', tone: 'warn' });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** A blank show over the user's own song file; throws if the file can't be read. */
  async function startFromSong(file: File, song?: SongInfo): Promise<{ durationMs: number; token: number }> {
    const token = ++loadToken.current;
    setError(undefined);
    setToast(undefined);
    playback.pause();
    const audio = new Blob([file], { type: audioType(file.name) });
    const blankMs = await audioDurationMs(audio, file.name);
    setUrlShow(undefined);
    await open(
      { id: newShowId(), title: song?.title ?? file.name.replace(/\.[^.]+$/, ''), source: { kind: 'new', name: file.name }, ...(song ? { song } : {}), createdAt: Date.now(), keep: true },
      { audio, blankMs },
      token,
    );
    return { durationMs: blankMs, token };
  }

  async function newFromSong(file: File) {
    try {
      setLoading({ label: `Reading “${file.name}”…` });
      const { durationMs, token } = await startFromSong(file);
      void matchSong(file.name, durationMs, token);
    } catch (e) {
      setLoading(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** After a plain drop, quietly look the song up by its file name to add artwork and title. */
  async function matchSong(fileName: string, durationMs: number, token: number) {
    const term = guessFromFileName(fileName);
    if (term.length < 3) return;
    const match = bestMatch(await searchSongs(term, { limit: 5 }).catch(() => []), fileName, durationMs);
    if (!match || token !== loadToken.current) return;
    const song = songInfo(match);
    const fileTitle = fileName.replace(/\.[^.]+$/, '');
    setDoc((d) => d && { ...d, title: song.title, song });
    setToast({
      message: `Matched “${song.title}” by ${song.artist} on ${SOURCE_NAMES[song.source ?? 'apple']}.`,
      action: {
        label: 'Not this song',
        onSelect: () => token === loadToken.current && setDoc((d) => d && { ...d, title: fileTitle, song: undefined }),
      },
    });
  }

  async function newFromSearch(file: File, song: SongInfo | undefined) {
    if (!song) {
      // Dropped a file in the dialog without picking a song: same as a plain drop.
      const { durationMs, token } = await startFromSong(file);
      setModal(undefined);
      void matchSong(file.name, durationMs, token);
      return;
    }
    const { durationMs } = await startFromSong(file, song);
    setModal(undefined);
    // A preview clip is short by design.
    const warning = song.clip ? undefined : durationWarning(durationMs, song.durationMs);
    if (warning) setToast({ message: warning, tone: 'warn' });
  }

  const findSong = useCallback(() => {
    playback.pause();
    setModal({ kind: 'song' });
  }, [playback]);

  // Drag and drop anywhere: a song starts a new show; a .fseq or .zip opens one.
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      dragDepth.current++;
      setDropping(true);
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropping(false);
    },
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDropping(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.some((f) => /\.(fseq|zip)$/i.test(f.name))) void openFiles(files);
      else {
        const song = files.find((f) => isAudioFile(f.name));
        if (song) void newFromSong(song);
        else if (files.length) setError(`“${files[0]!.name}” isn’t something we can open. Drop a song (MP3, WAV, M4A, FLAC, OGG) or a show (.fseq or .zip).`);
      }
    },
  };

  function chooseVehicle(v: VehicleProfile) {
    setVehicle(v);
    store('vehicle', v.id);
  }

  // ---- Editing ------------------------------------------------------------

  const selectedEffects = useCallback(
    () => editor.project?.effects.filter((e) => editor.selection.has(e.id)) ?? [],
    [editor],
  );

  const mirrorSelection = useCallback(() => {
    const copies = mirrored(selectedEffects());
    if (copies.length) editor.place(copies, false);
  }, [editor, selectedEffects]);

  const song = analysis.status === 'ready' ? analysis.analysis : undefined;

  /** Copies the selection `count` more times: every so many beats, or back to back. */
  const repeatSelection = useCallback(
    (count: number, every: number | 'span') => {
      const sel = selectedEffects();
      if (!sel.length) return;
      const from = Math.min(...sel.map((fx) => fx.startMs));
      const span = Math.max(...sel.map((fx) => fx.endMs)) - from;
      const offsets = every === 'span' || !song?.beats.length ? Array.from({ length: count }, (_, i) => (i + 1) * span) : beatOffsets(song.beats, from, every, count);
      const copies = repeated(sel, offsets, durationMs);
      // One more (the R key) leaves the new copy selected, so pressing again continues the run.
      if (copies.length) editor.place(count === 1 ? copies : [...sel, ...copies]);
    },
    [editor, selectedEffects, song, durationMs],
  );

  // A show that already has effects gets the parts found in its song, all
  // counted as made by hand (it wasn't built from them).
  useEffect(() => {
    const project = editor.project;
    if (parts || !doc || !project || analysis.status !== 'ready') return;
    const a = analysis.analysis;
    const total = project.frameCount * project.stepTimeMs;
    // An empty show starts with no parts: naming them is the user's call (or one click on "suggest").
    if (!project.effects.length && !legacyDrops.current) return setParts(clearParts(0, total));
    let first = fitParts(partsFromSections(planSections(a, 0, a.durationMs, legacyDrops.current)), 0, total);
    if (project.effects.length) {
      first = first.map((p) => ({ ...p, edited: true }));
      setDoorsByHand(true);
    }
    setParts(first);
  }, [parts, doc, editor.project, analysis]);

  // Hand edits: the parts they touch are kept when the show regenerates.
  // Coming back (undo, redo) to a generated version restores how it was then.
  const generatedStates = useRef(new WeakMap<readonly Effect[], Part[] | 'opened'>());
  const lastEffects = useRef<{ key: string; effects: readonly Effect[] }>(undefined);
  useEffect(() => {
    const effects = editor.project?.effects;
    if (!doc || !effects) return;
    const prev = lastEffects.current;
    lastEffects.current = { key: doc.key, effects };
    if (!prev || prev.key !== doc.key) {
      generatedStates.current.set(effects, 'opened');
      return;
    }
    if (prev.effects === effects) return;
    const known = generatedStates.current.get(effects);
    if (known) {
      // The arrangement goes back with the lights it was generated from.
      if (known !== 'opened') setParts(known);
      else if (!effects.length) setParts((ps) => ps?.map(({ edited: _edited, ...p }) => p));
      return;
    }
    const spans = changedSpans(prev.effects, effects);
    if (!spans.length) return;
    setParts((ps) => ps && markEdited(ps, spans));
    const before = new Set(prev.effects);
    const after = new Set(effects);
    const isDoor = (e: Effect) => CHANNELS_BY_ID.get(e.channel)?.kind === 'closure';
    if (prev.effects.some((e) => !after.has(e) && isDoor(e)) || effects.some((e) => !before.has(e) && isDoor(e))) setDoorsByHand(true);
  }, [editor.project?.effects, doc]);

  /**
   * Generates the lights for an arrangement, inside the export range (one
   * undo step). `all` starts everything over; otherwise parts edited by hand
   * keep their lights, and hand-made door moves stay.
   */
  const runGenerate = useCallback(
    (plan: Part[], options: GenerateOptions, all: boolean, within: Range = range): number => {
      const project = editor.project;
      if (!project || !doc || analysis.status !== 'ready') return 0;
      const { startMs, endMs } = within;
      const next: Part[] = all ? plan.map(({ edited: _edited, ...p }) => p) : plan;
      const fresh = generateShow(analysis.analysis, vehicle, project, { ...options, startMs, endMs, parts: next });
      // Keep what's outside the range, trimming effects that cross its edges.
      const outside: Effect[] = [];
      const inside: Effect[] = [];
      const keepDoors = !all && doorsByHand;
      const isDoor = (e: Effect) => CHANNELS_BY_ID.get(e.channel)?.kind === 'closure';
      for (const e of project.effects) {
        // Doors are planned for the range as a whole: generated moves left over outside it would clash with the new plan.
        if (!keepDoors && isDoor(e) && (e.startMs < startMs || e.endMs > endMs)) {
          if (e.startMs >= startMs && e.startMs < endMs) inside.push({ ...e, endMs });
          else if (e.endMs > startMs && e.endMs <= endMs) inside.push({ ...e, startMs });
          continue;
        }
        if (e.endMs <= startMs || e.startMs >= endMs) {
          outside.push(e);
          continue;
        }
        if (e.startMs < startMs) outside.push({ ...e, id: `${e.id}a`, endMs: startMs });
        if (e.endMs > endMs) outside.push({ ...e, id: `${e.id}b`, startMs: endMs });
        inside.push(e.startMs >= startMs && e.endMs <= endMs ? e : { ...e, startMs: Math.max(e.startMs, startMs), endMs: Math.min(e.endMs, endMs) });
      }
      const clipped = next.filter((p) => p.endMs > startMs && p.startMs < endMs).map((p) => ({ ...p, startMs: Math.max(p.startMs, startMs), endMs: Math.min(p.endMs, endMs) }));
      // Locked parts keep their lights even when everything else starts over.
      const merged = all && !next.some((p) => p.locked) ? fresh : keepEdited(clipped, inside, fresh, keepDoors);
      // Nothing to regenerate (every part is hand-made): only the arrangement changes.
      const original = new Set<Effect>(project.effects);
      if (!all && outside.length + merged.length === project.effects.length && [...outside, ...merged].every((e) => original.has(e))) {
        setParts(next);
        setStale(false);
        return 0;
      }
      const effects = [...outside, ...merged].sort((a, b) => a.startMs - b.startMs);
      generatedStates.current.set(effects, next);
      editor.setEffects(effects, true);
      editor.select([]);
      setParts(next);
      setStale(false);
      setBuiltOn(doc.key);
      if (all) setDoorsByHand(false);
      return fresh.length;
    },
    [editor, doc, analysis, range, vehicle, doorsByHand],
  );

  /** The whole show again, from the Auto-generate button (hand edits included). */
  const generate = useCallback(
    (options: GenerateOptions, first = false) => {
      const project = editor.project;
      if (!parts || !project || analysis.status !== 'ready') return;
      // Nothing arranged yet: start from the parts found in the song.
      const a = analysis.analysis;
      const plan = isCleared(parts) ? fitParts(partsFromSections(planSections(a, 0, a.durationMs)), 0, project.frameCount * project.stepTimeMs) : parts;
      const count = runGenerate(plan, options, true);
      playback.seek(range.startMs);
      const car = vehicle.name.replace(/ \d{4}.*/, '');
      if (first) {
        setToast({
          tone: 'good',
          message: `Your show is ready: ${count.toLocaleString()} effects for the ${car}. Press play to watch it, drag parts onto the song to reshape it, or take it to the car.`,
          action: { label: 'Export', onSelect: () => setModal({ kind: 'export' }) },
        });
      } else {
        setToast({ message: `Generated ${count.toLocaleString()} effects for the ${car}. Press play to watch; ${MOD_KEY} Z brings the old version back.` });
      }
    },
    [parts, editor.project, runGenerate, analysis, playback, range.startMs, vehicle],
  );

  /** A change to the arrangement: regenerates the lights unless auto-regenerate is off. */
  const changeParts = useCallback(
    (next: Part[], force = false) => {
      if (force || autoUpdate) runGenerate(next, loadOptions(), false);
      else {
        setParts(next);
        setStale(true);
      }
    },
    [autoUpdate, runGenerate],
  );

  const barMs = song && song.bpm > 0 ? 240000 / song.bpm : 2000;
  const placeAt = useCallback(
    (kind: PartKind, atMs: number, snap = false) => {
      if (!parts) return;
      const bars = song?.downbeats ?? [];
      const nearest = (t: number) => (bars.length ? bars.reduce((best, b) => (Math.abs(b - t) < Math.abs(best - t) ? b : best), bars[0]!) : t);
      const placed = placePart(parts, kind, atMs, { ...(snap ? { snap: nearest } : {}), minMs: snap ? Math.max(1000, barMs) : 250, buildMs: barMs * 4 });
      if (placed) changeParts(placed.parts);
    },
    [parts, song, barMs, changeParts],
  );

  /** Another take on a part (and the parts linked to it). Asks first when that discards hand edits. */
  const refresh = useCallback(
    (id: string, confirmed = false) => {
      const target = parts?.find((p) => p.id === id);
      if (!parts || !target) return;
      if (target.locked) return;
      const affected = parts.filter((p) => !p.locked && (p.id === id || (!target.unlinked && !p.unlinked && p.kind === target.kind)));
      if (!confirmed && affected.some((p) => p.edited)) return setModal({ kind: 'refresh', id });
      changeParts(refreshPart(parts, id), true);
    },
    [parts, changeParts],
  );

  /** Starts the arrangement over: empty (all dark), or as found in the song. Asks first when that discards hand edits. */
  const rearrange = useCallback(
    (action: 'clear' | 'detect', confirmed = false) => {
      const project = editor.project;
      if (!parts || !project) return;
      if (!confirmed && parts.some(isKept)) return setModal({ kind: 'rearrange', action });
      const total = project.frameCount * project.stepTimeMs;
      if (action === 'clear') changeParts(clearParts(0, total));
      else if (analysis.status === 'ready') changeParts(fitParts(partsFromSections(planSections(analysis.analysis, 0, analysis.analysis.durationMs)), 0, total));
    },
    [parts, editor.project, analysis, changeParts],
  );

  /** The export range was changed: a generated show is planned again to fit it (doors end closed inside it). */
  const rangeChanged = useCallback(
    (next: Range) => {
      if (!parts || !doc || builtOn !== doc.key) return;
      if (autoUpdate) runGenerate(parts, loadOptions(), false, next);
      else setStale(true);
    },
    [parts, doc, builtOn, autoUpdate, runGenerate],
  );

  /** Trims the show to a length starting at the playhead (or to the whole song), and shows it. */
  const trimTo = useCallback(
    (lengthMs?: number) => {
      const from = lengthMs === undefined ? 0 : Math.max(0, Math.min(playback.timeMs(), durationMs - lengthMs));
      const next = { startMs: from, endMs: lengthMs === undefined ? durationMs : Math.min(durationMs, from + lengthMs) };
      setRange(next);
      zoomRef.current?.(lengthMs === undefined ? 'fit' : next);
      rangeChanged(next);
    },
    [playback, durationMs, rangeChanged],
  );

  const changeView = useCallback(
    (next: ViewMode) => {
      setView(next);
      if (next === 'simple') editor.select([]);
    },
    [editor],
  );

  const changeSelected = useCallback(
    (change: (e: Effect) => Effect) => {
      const changed = selectedEffects().map(change);
      if (changed.length) editor.place(changed);
    },
    [editor, selectedEffects],
  );

  // Keyboard: transport, editing, and Tesla's xLights hotkeys for effect types.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (modal || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'k') {
        e.preventDefault();
        findSong();
        return;
      }
      if (mod && key === 's') {
        // Nothing to do: it's saved as you work. Say so instead of the browser's "save page" dialog.
        e.preventDefault();
        if (doc) setToast({ tone: 'good', message: doc.keep || editor.canUndo ? 'Already saved. Your shows are kept in this browser as you work.' : 'Tesla’s example isn’t changed yet. Your edits will be saved as your own copy.' });
        return;
      }
      if (!doc || !show) return;
      // Buttons keep the keyboard focus after a click; Space and Enter belong to them.
      const onControl = /^(BUTTON|A)$/.test(target.tagName) && target.matches(':focus-visible');
      if (mod && key === 'e') {
        e.preventDefault();
        setModal({ kind: 'export' });
      } else if (e.code === 'Space' && !onControl) {
        e.preventDefault();
        playback.toggle();
      } else if (e.code === 'Home') playback.seek(0);
      else if (e.code === 'End') playback.seek(durationMs);
      else if (e.altKey && !mod && /^arrow/.test(key) && editor.selection.size) {
        // Alt + arrows move the selected effects: a frame (Shift: a beat) in
        // time, or to the channel above or below.
        e.preventDefault();
        const sel = selectedEffects();
        if (key === 'arrowleft' || key === 'arrowright') {
          const step = (e.shiftKey && song?.bpm ? 60000 / song.bpm : show.stepTimeMs) * (key === 'arrowright' ? 1 : -1);
          const lo = Math.min(...sel.map((fx) => fx.startMs));
          const hi = Math.max(...sel.map((fx) => fx.endMs));
          const by = Math.max(-lo, Math.min(durationMs - hi, step));
          if (by) editor.place(sel.map((fx) => ({ ...fx, startMs: fx.startMs + by, endMs: fx.endMs + by })));
        } else {
          const lanes = buildRows(vehicle).flatMap((r) => (r.type === 'closure' ? [r.id] : r.type === 'light' && r.editable ? [r.ids[0]!] : []));
          const dir = key === 'arrowdown' ? 1 : -1;
          const moved = sel.map((fx) => {
            const to = lanes[lanes.indexOf(fx.channel) + dir];
            return to && effectFamily(to) === effectFamily(fx.channel) ? { ...fx, channel: to } : fx;
          });
          if (moved.some((fx, i) => fx.channel !== sel[i]!.channel)) editor.place(moved);
        }
      } else if ((key === 'arrowleft' || key === 'arrowright') && !mod) {
        // By beat (bar with Shift) when the song is analyzed, else by ¼ s (1 s).
        e.preventDefault();
        const grid = e.shiftKey ? song?.downbeats : song?.beats;
        playback.seek(stepTime(playback.timeMs(), key === 'arrowright' ? 1 : -1, grid, e.shiftKey ? 1000 : 250, durationMs));
      } else if ((key === ',' || key === '.') && !mod) {
        playback.seek(stepFrame(playback.timeMs(), key === '.' ? 1 : -1, show.stepTimeMs, durationMs));
      } else if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        editor.redo();
      } else if (mod && key === 'a') {
        e.preventDefault();
        editor.select(editor.project?.effects.map((fx) => fx.id) ?? []);
      } else if (mod && key === 'c') {
        clipboard.current = selectedEffects();
      } else if (mod && key === 'x') {
        clipboard.current = selectedEffects();
        editor.remove(editor.selection);
      } else if (mod && key === 'v' && clipboard.current.length) {
        e.preventDefault();
        // Paste at the playhead, keeping the copied effects' spacing.
        const first = Math.min(...clipboard.current.map((fx) => fx.startMs));
        const at = playback.timeMs();
        editor.place(clipboard.current.map((fx) => ({ ...fx, id: newEffectId(), startMs: fx.startMs - first + at, endMs: fx.endMs - first + at })));
      } else if (mod && key === 'd') {
        e.preventDefault();
        const sel = selectedEffects();
        if (!sel.length) return;
        const span = Math.max(...sel.map((fx) => fx.endMs)) - Math.min(...sel.map((fx) => fx.startMs));
        editor.place(sel.map((fx) => ({ ...fx, id: newEffectId(), startMs: fx.startMs + span, endMs: fx.endMs + span })));
      } else if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        editor.remove(editor.selection);
      } else if (key === 'escape') {
        if (theater) setTheater(false);
        else editor.select([]);
      } else if (mod) return;
      else if (key === 'm') mirrorSelection();
      else if (key === 'l') setLooping((l) => !l);
      else if (key === 't') setTheater((t) => !t);
      else if (key === 'v') changeView(view === 'simple' ? 'detailed' : 'simple');
      else if (key === 'g') setGenerateSignal((n) => n + 1);
      else if (key === 'r' && editor.selection.size) repeatSelection(1, song?.beats.length ? 1 : 'span');
      else if (key === '=' || key === '+') zoomRef.current?.(1.5);
      else if (key === '-') zoomRef.current?.(1 / 1.5);
      else if (key === '0') zoomRef.current?.('fit');
      else if (EFFECT_HOTKEYS[key]) {
        // Like xLights: the hotkey changes the selected effects (F is Stop on doors) and sets the brush.
        const kind = EFFECT_HOTKEYS[key]!;
        const kindFor = (fx: Effect): EffectKind | undefined => {
          if (effectFamily(fx.channel) === 'closure') return key === 'f' ? 'stop' : isClosureKind(kind) ? kind : undefined;
          return isClosureKind(kind) ? undefined : kind;
        };
        const changed = selectedEffects().flatMap((fx) => {
          const k = kindFor(fx);
          return k ? [{ ...fx, kind: k }] : [];
        });
        if (changed.length) editor.place(changed);
        if (isClosureKind(kind)) editor.setClosureBrush(kind);
        else editor.setLightBrush(kind);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playback, modal, editor, doc, selectedEffects, mirrorSelection, repeatSelection, findSong, song, durationMs, show, vehicle, theater, view, changeView]);

  const timeRef = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      playback.subscribe((t) => {
        if (timeRef.current) timeRef.current.textContent = formatTime(t);
      }),
    [playback],
  );

  const panes = useRef<HTMLDivElement>(null);
  function startDrag(e: React.PointerEvent) {
    const rect = panes.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const f = layout === 'side' ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
      setSplit(Math.min(0.85, Math.max(0.15, f)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing');
      setSplit((s) => {
        store('split', String(s));
        return s;
      });
    };
    document.body.classList.add('resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  }

  function chooseLayout(l: Layout) {
    setLayout(l);
    store('layout', l);
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.length - errors;
  const closeModal = useCallback(() => setModal(undefined), []);
  const closeToast = useCallback(() => setToast(undefined), []);
  const libraryId = doc?.source.kind === 'library' && !doc.keep && !editor.canUndo ? doc.source.id : undefined;
  const otherShows = shows.filter((s) => s.id !== doc?.id).slice(0, 5);
  const inShows = !!doc && shows.some((s) => s.id === doc.id);
  const quickStart = !!doc && !!doc.audio && !!editor.project && editor.project.effects.length === 0 && byHand !== doc.key && !editor.canUndo;

  // The play controls: in the top bar, or right above the timeline when the car sits on top of it.
  const stacked = layout === 'stack' && !theater;
  const transport = (
          <div className={`transport${stacked ? '' : ' tb-center'}`}>
            <button className="round" onClick={() => playback.seek(0)} data-tip="Back to the start (Home)" aria-label="Back to the start">
              <SkipBack size={16} />
            </button>
            <button className="round play" onClick={() => playback.toggle()} disabled={!show} data-tip={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
            <span className="time">
              <span ref={timeRef}>0:00.0</span>
              <span className="time-total"> / {formatTime(durationMs)}</span>
            </span>
            <button
              className={`round${looping ? ' on' : ''}`}
              onClick={() => setLooping((l) => !l)}
              aria-pressed={looping}
              data-tip={looping ? 'Looping the export range (L)' : 'Loop the export range (L)'}
              aria-label="Loop the export range"
            >
              <Repeat size={15} />
            </button>
            <button
              className={`round speed${rate !== 1 ? ' on' : ''}`}
              onClick={() => playback.setRate(rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1)}
              data-tip="Speed: full, half or quarter, for checking timing"
              aria-label={`Playback speed ${rate}×`}
            >
              {rate === 1 ? '1×' : rate === 0.5 ? '½×' : '¼×'}
            </button>
            <button className={`round${muted ? ' on' : ''}`} onClick={() => playback.setMuted(!muted)} aria-pressed={muted} data-tip={muted ? 'Unmute' : 'Mute'} aria-label="Mute">
              {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <Shortcuts hasBeats={!!song?.beats.length} openSignal={shortcutsSignal} />
          </div>
  );
  useEffect(() => {
    if (timeRef.current) timeRef.current.textContent = formatTime(playback.timeMs());
  }, [stacked, home, playback]);

  // A new song: the parts are found and the show generated without being asked.
  const [autoBuilt, setAutoBuilt] = useState<string>();
  const building = quickStart && autoBuilt !== doc?.key;
  useEffect(() => {
    if (!building || !doc || !parts || analysis.status !== 'ready') return;
    setAutoBuilt(doc.key);
    generate(loadOptions(), true);
  }, [building, doc, parts, analysis.status, generate]);

  async function removeShow(target: ShowMeta | undefined) {
    const id = target?.id ?? doc?.id;
    if (!id) return;
    const title = target?.title ?? doc?.title ?? 'the show';
    if (id === doc?.id) {
      pendingSave.current = undefined;
      goHome();
    }
    await deleteShow(id).catch(() => {});
    audioStored.current.delete(id);
    refreshShows();
    setToast({ message: `Deleted “${title}”.` });
  }

  function rename(target: ShowMeta | undefined, title: string) {
    if (!target || target.id === doc?.id) setDoc((d) => d && { ...d, title, keep: true });
    else void renameShow(target, title).then(refreshShows);
  }

  const showHelp = () => setModal({ kind: 'help' });
  const showAbout = () => setModal({ kind: 'about' });

  return (
    <div className={`app${home ? ' at-home' : ''}`} {...dropHandlers}>
      <Tooltips />
      {!home && <p className="narrow-note">Lightshow Studio's editor is made for a computer screen. On a phone, turn it sideways or come back on a laptop.</p>}
      {dropping && (
        <div className="drop-overlay">
          <div className="drop-card">
            <Music size={28} />
            <p className="drop-title">Drop to open</p>
            <p className="muted">A song starts a new show · a .fseq or .zip opens an existing one</p>
          </div>
        </div>
      )}
      <header className="topbar">
        <div className="tb-left">
          <button className="brand" onClick={goHome} disabled={home} data-tip={home ? undefined : 'All your shows'} aria-label="Lightshow Studio: all your shows">
            <span className="brand-mark" />
            <span className="brand-name">Lightshow Studio</span>
          </button>
          {!home && (
            <>
              <Menu
                className="file-menu"
                tip="This show: new, open, rename"
                label={
                  doc?.song ? (
                    <SongBadge song={doc.song} title={doc.title} />
                  ) : (
                    <>
                      <Library size={15} />
                      <span className="truncate">{doc?.title ?? 'Loading…'}</span>
                    </>
                  )
                }
                sections={[
                  {
                    items: [
                      { id: 'find', label: 'New show: search for a song…', hint: 'Find it by name and hear a preview', icon: <Search size={15} />, keys: `${MOD_KEY} K`, onSelect: findSong },
                      { id: 'file', label: 'New show: choose a song file…', hint: 'An MP3, WAV, M4A or FLAC on this computer', icon: <Music size={15} />, onSelect: () => songInput.current?.click() },
                      { id: 'open', label: 'Open a show file…', hint: '.fseq with its music, or a .zip', icon: <FolderOpen size={15} />, onSelect: () => openInput.current?.click() },
                      { id: 'home', label: 'All your shows', icon: <HomeIcon size={15} />, onSelect: goHome },
                    ],
                  },
                  {
                    label: 'This show',
                    items: doc
                      ? [
                          { id: 'rename', label: 'Rename…', icon: <Pencil size={15} />, onSelect: () => setModal({ kind: 'rename' }) },
                          {
                            id: 'duplicate',
                            label: 'Duplicate',
                            icon: <Copy size={15} />,
                            disabled: !inShows,
                            onSelect: () =>
                              void duplicateShow(doc.id).then((copy) => {
                                refreshShows();
                                if (copy) setToast({ message: `Made “${copy.title}”.`, action: { label: 'Open it', onSelect: () => void openSaved(copy.id) } });
                              }),
                          },
                          { id: 'delete', label: 'Delete…', icon: <Trash2 size={15} />, danger: true, disabled: !inShows, onSelect: () => setModal({ kind: 'delete' }) },
                        ]
                      : [],
                  },
                  {
                    label: 'Recent shows',
                    items: otherShows.map((s) => ({ id: s.id, label: s.title, hint: s.song?.artist, icon: <Music size={15} />, onSelect: () => void openSaved(s.id) })),
                  },
                  {
                    label: 'Tesla’s example shows',
                    items: LIBRARY.map((s) => ({ id: s.id, label: s.title, hint: s.blurb, checked: s.id === libraryId, onSelect: () => openLibrary(s) })),
                  },
                ]}
              />
              {doc && (
                <span
                  className={`save-state ${saveState}`}
                  data-tip={
                    saveState === 'error'
                      ? 'Couldn’t save in this browser (storage may be full or blocked). Export the show to keep it.'
                      : inShows || saveState === 'saving'
                        ? 'Saved in this browser as you work'
                        : 'One of Tesla’s examples. If you change it, your version is saved under your shows.'
                  }
                >
                  {saveState === 'error' ? <TriangleAlert size={13} /> : inShows ? <Check size={13} /> : null}
                  <span>{saveState === 'error' ? 'Not saved' : saveState === 'saving' ? 'Saving…' : inShows ? 'Saved' : 'Example'}</span>
                </span>
              )}
            </>
          )}
          <div className="car-chip" role="group" aria-label="Car and paint">
            <PaintPicker
              compact
              vehicle={vehicle}
              choice={look.paint}
              onChange={look.choosePaint}
              reflections={look.reflections}
              onReflections={look.setReflections}
              trim={look.trim}
              onTrim={look.setTrim}
              {...(trimOptions ? { trimOptions } : {})}
            />
            <Menu
              className="car-menu"
              tip="Your car: the preview, the rows and the checks follow it"
              label={<span className="truncate">{shortVehicleName(vehicle.name)}</span>}
              sections={[
                ...vehiclesByModel().map((m) => ({
                  label: m.name,
                  items: m.variants.map((v) => ({ id: v.id, label: v.variant, hint: v.hint, checked: v.id === vehicle.id, onSelect: () => chooseVehicle(v) })),
                })),
                { items: [{ id: 'vin', label: 'Look up by VIN…', hint: 'Find your exact version', icon: <Search size={15} />, onSelect: () => setModal({ kind: 'vin' }) }] },
              ]}
            />
          </div>
          {!home && !narrow && (
            <div className="segmented" role="group" aria-label="Layout">
              <button className={layout === 'side' ? 'on' : ''} onClick={() => chooseLayout('side')} aria-label="Side by side" aria-pressed={layout === 'side'} data-tip="Car beside the timeline">
                <Columns2 size={15} />
              </button>
              <button className={layout === 'stack' ? 'on' : ''} onClick={() => chooseLayout('stack')} aria-label="Top and bottom" aria-pressed={layout === 'stack'} data-tip="Car above the timeline">
                <Rows2 size={15} />
              </button>
            </div>
          )}
        </div>

        {!home && !stacked && transport}

        <div className="tb-right">
          {show && doc && (
            <div className="checks" ref={checksRef}>
              <button
                className={`chip ${errors ? 'bad' : issues.length ? 'warn' : 'good'}`}
                onClick={() => setChecksOpen((o) => !o)}
                aria-expanded={checksOpen}
                data-tip={checksOpen ? undefined : errors ? 'Problems that will stop the car from playing this' : issues.length ? 'Things to check before you export' : 'Passes Tesla’s rules'}
              >
                {errors || issues.length ? <TriangleAlert size={14} /> : <CircleCheck size={14} />}
                {errors ? `${errors}` : issues.length ? `${issues.length}` : 'Ready'}
              </button>
              {checksOpen && (
                <div className="popover" role="dialog" aria-label="Show checks">
                  <p className="popover-title">Checked against Tesla’s rules</p>
                  {issues.length === 0 && (
                    <p className="checks-ok">
                      <CircleCheck size={16} /> Nothing to fix on the {vehicle.name.replace(/ \d{4}.*/, '')}.
                    </p>
                  )}
                  <IssueList issues={issues} onSeek={(t) => playback.seek(t)} />
                  {otherIssues.length > 0 && (
                    <details className="other-issues">
                      <summary>
                        {otherIssues.length} more on other Teslas (this show file plays on any model)
                      </summary>
                      <IssueList issues={otherIssues} onSeek={(t) => playback.seek(t)} />
                    </details>
                  )}
                </div>
              )}
            </div>
          )}
          {!home && (
            <button className="primary export" onClick={() => setModal({ kind: 'export' })} disabled={!show} data-tip={`Download for the car (${MOD_KEY} E)`}>
              <Download size={15} /> Export
            </button>
          )}
          <Menu
            className="help-menu"
            plain
            align="right"
            ariaLabel="Help"
            tip="Help"
            label={<CircleHelp size={17} />}
            sections={[
              {
                items: [
                  { id: 'usb', label: 'Getting a show into the car', hint: 'USB drive, folder names, Toybox', icon: <Usb size={15} />, onSelect: showHelp },
                  ...(home ? [] : [{ id: 'keys', label: 'Keyboard shortcuts', icon: <Keyboard size={15} />, keys: '?', onSelect: () => setShortcutsSignal((n) => n + 1) }]),
                  { id: 'about', label: 'About and credits', icon: <Info size={15} />, onSelect: showAbout },
                  { id: 'report', label: 'Report a problem', hint: 'Opens GitHub', icon: <LifeBuoy size={15} />, onSelect: () => window.open(REPO_ISSUES, '_blank', 'noopener') },
                ],
              },
            ]}
          />
        </div>
      </header>

      <div
        ref={panes}
        className={`panes ${layout}${theater && !home ? ' theater' : ''}`}
        style={
          theater && !home
            ? undefined
            : { gridTemplate: layout === 'side' ? `1fr / ${split}fr 5px ${1 - split}fr` : `${split}fr 5px ${1 - split}fr / minmax(0, 1fr)` }
        }
      >
        <section className="pane car-pane">
          <CarView
            sim={home ? demoSim : sim}
            vehicle={vehicle}
            playback={home ? demoPlayback : playback}
            look={look}
            onScene={setCarScene}
            demo={home}
            {...(home ? {} : { theater, onTheater: setTheater })}
          />
        </section>
        <div
          className="splitter"
          onPointerDown={startDrag}
          onDoubleClick={() => {
            setSplit(0.38);
            store('split', '0.38');
          }}
          role="separator"
          aria-orientation={layout === 'side' ? 'vertical' : 'horizontal'}
          data-tip="Drag to resize · double-click to reset"
        />
        <section className={`pane ${home ? 'home-pane' : 'composer'}`}>
          {home ? (
            <Home
              shows={shows}
              onFind={findSong}
              onSongFile={() => songInput.current?.click()}
              onShowFile={() => openInput.current?.click()}
              onOpen={(s) => void openSaved(s.id)}
              onRename={(s) => setModal({ kind: 'rename', show: s })}
              onDuplicate={(s) => void duplicateShow(s.id).then(refreshShows)}
              onDelete={(s) => setModal({ kind: 'delete', show: s })}
              onExample={openLibrary}
              onUsbHelp={showHelp}
              onAbout={showAbout}
            />
          ) : show && sim && doc ? (
            <>
              {stacked && <div className="transport-row">{transport}</div>}
              <ComposerBar
                editor={editor}
                lead={
                  <GenerateButton
                    state={analysis}
                    profile={vehicle}
                    rangeLabel={
                      range.startMs <= 0 && range.endMs >= durationMs
                        ? 'the whole song'
                        : `${formatTime(range.startMs)} to ${formatTime(range.endMs)} (the export range)`
                    }
                    hasEffects={editor.project?.effects.some((e) => e.endMs > range.startMs && e.startMs < range.endMs) ?? false}
                    onGenerate={generate}
                    openSignal={building ? 0 : generateSignal}
                    generated={builtOn === doc.key}
                  />
                }
                hasBeats={!!song?.beats.length}
                onRepeat={repeatSelection}
                onMirror={mirrorSelection}
                onDelete={() => editor.remove(editor.selection)}
                onChangeSelected={changeSelected}
                zoom={(f) => zoomRef.current?.(f)}
                trim={
                  <Menu
                    className="trim-menu"
                    align="right"
                    plain
                    ariaLabel="Trim the show"
                    tip="Trim: which part of the song becomes the show. Drag the red handles above the music to adjust"
                    label={
                      <>
                        <Scissors size={14} />
                        <span className="trim-length">{formatTime(range.endMs - range.startMs).replace(/\.\d$/, '')}</span>
                      </>
                    }
                    sections={[
                      {
                        label: 'Show length, from the playhead',
                        items: [30, 60, 90, 120, 180].filter((sec) => sec * 1000 < durationMs).map((sec) => ({
                          id: String(sec),
                          label: sec < 60 ? `${sec} seconds` : sec % 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec / 60} min`,
                          checked: Math.abs(range.endMs - range.startMs - sec * 1000) < 50,
                          onSelect: () => trimTo(sec * 1000),
                        })),
                      },
                      {
                        items: [
                          { id: 'all', label: 'The whole song', checked: range.startMs <= 0 && range.endMs >= durationMs, onSelect: () => trimTo() },
                          { id: 'see', label: 'Zoom to the trimmed part', onSelect: () => zoomRef.current?.(range) },
                        ],
                      },
                    ]}
                  />
                }
                simple={view === 'simple'}
                viewToggle={<ViewToggle view={view} onChange={changeView} />}
                palette={<PartPalette disabled={!parts?.length} onPlace={(kind) => placeAt(kind, playback.timeMs())} />}
                toolsEnd={
                  <AutoUpdate
                    autoUpdate={autoUpdate}
                    onAutoUpdate={(on) => {
                      setAutoUpdate(on);
                      store('autoRegenerate', on ? undefined : '0');
                      if (on && stale && parts) runGenerate(parts, loadOptions(), false);
                    }}
                    stale={stale}
                    onUpdate={() => parts && runGenerate(parts, loadOptions(), false)}
                    canClear={!!parts && !isCleared(parts)}
                    canDetect={!!parts && analysis.status === 'ready'}
                    onClear={() => rearrange('clear')}
                    onDetect={() => rearrange('detect')}
                  />
                }
              />
              <Composer
                previews={previews}
                onMirror={mirrorSelection}
                docKey={doc.key}
                show={show}
                sim={sim}
                profile={vehicle}
                peaks={peaks}
                playback={playback}
                editor={editor}
                range={range}
                onRangeChange={setRange}
                onRangeCommit={() => rangeChanged(range)}
                zoomRef={zoomRef}
                {...(song ? { analysis: song } : {})}
                simple={view === 'simple'}
                {...(parts ? { parts } : {})}
                onPartsChange={(next, commit) => (commit ? changeParts(next) : setParts(next))}
                onPlacePart={(kind, atMs) => placeAt(kind, atMs)}
                onPartChange={(id, patch) => {
                  if (!parts) return;
                  const next = updatePart(parts, id, patch);
                  if (!('locked' in patch)) return changeParts(next);
                  // Locking changes no lights: nothing to regenerate, and undo keeps the lock.
                  setParts(next);
                  const effects = editor.project?.effects;
                  if (effects && generatedStates.current.get(effects) !== 'opened') generatedStates.current.set(effects, next);
                }}
                onPartRefresh={(id) => refresh(id)}
                onPartRemove={(id) => parts && changeParts(removePart(parts, id))}
              />
              {building && (
                <div className="quickstart-scrim">
                  <QuickStart
                    title={doc.song?.title ?? doc.title}
                    state={analysis}
                    car={vehicle.name.replace(/ \d{4}.*/, '')}
                    onArrange={() => setByHand(doc.key)}
                    onDismiss={() => {
                      setByHand(doc.key);
                      changeView('detailed');
                    }}
                  />
                </div>
              )}
            </>
          ) : (
            <p className="pane-message">{error || booted ? '' : 'Loading…'}</p>
          )}
        </section>

        {(loading || error) && (
          <div className="overlay">
            {loading && (
              <div className="overlay-card">
                <p>{loading.label}</p>
                <div className={`progress${loading.progress === undefined ? ' indeterminate' : ''}`}>
                  <div style={{ width: `${Math.round((loading.progress ?? 0) * 100)}%` }} />
                </div>
                <button
                  className="link quiet"
                  onClick={() => {
                    ++loadToken.current;
                    setLoading(undefined);
                    if (!doc) setUrlShow(undefined);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
            {error && (
              <div className="overlay-card error" role="alert">
                <p className="overlay-title">
                  <TriangleAlert size={16} /> That didn’t open
                </p>
                <p>{error}</p>
                <button onClick={() => setError(undefined)}>OK</button>
              </div>
            )}
          </div>
        )}
      </div>

      <input
        ref={songInput}
        type="file"
        accept={`${AUDIO_ACCEPT},audio/*`}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void newFromSong(f);
          e.target.value = '';
        }}
      />
      <input
        ref={openInput}
        type="file"
        multiple
        accept={`.fseq,.zip,${AUDIO_ACCEPT}`}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void openFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {modal?.kind === 'vin' && (
        <VinDialog
          onClose={closeModal}
          onPick={(v) => {
            chooseVehicle(v);
            closeModal();
          }}
        />
      )}
      {modal?.kind === 'help' && <UsbHelpDialog onClose={closeModal} />}
      {modal?.kind === 'about' && <AboutDialog version={__APP_VERSION__} onClose={closeModal} />}
      {modal?.kind === 'song' && <SongSearchDialog onFile={newFromSearch} onClose={closeModal} />}
      {modal?.kind === 'rename' && (
        <RenameDialog
          name={modal.show?.title ?? doc?.title ?? ''}
          onClose={closeModal}
          onRename={(title) => {
            rename(modal.show, title);
            closeModal();
          }}
        />
      )}
      {modal?.kind === 'rearrange' && (
        <ConfirmDialog
          title={modal.action === 'clear' ? 'Clear every part?' : 'Start over from the song?'}
          message={
            <>
              Some parts were edited by hand or locked. {modal.action === 'clear' ? 'Clearing turns their lights off too.' : 'Starting over replaces them with freshly generated lights.'} {MOD_KEY} Z brings them back.
            </>
          }
          confirm={modal.action === 'clear' ? 'Clear' : 'Start over'}
          onClose={closeModal}
          onConfirm={() => {
            rearrange(modal.action, true);
            closeModal();
          }}
        />
      )}
      {modal?.kind === 'refresh' && (
        <ConfirmDialog
          title="Start this part over?"
          message={
            <>
              You edited {PARTS[parts?.find((p) => p.id === modal.id)?.kind ?? 'verse'].label.toLowerCase()} parts by hand. Another take replaces those edits with freshly generated lights.{' '}
              {MOD_KEY} Z brings them back.
            </>
          }
          confirm="Try another"
          onClose={closeModal}
          onConfirm={() => {
            refresh(modal.id, true);
            closeModal();
          }}
        />
      )}
      {modal?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete this show?"
          message={
            <>
              “{modal.show?.title ?? doc?.title}” and its music will be removed from this browser. This can’t be undone. Shows you’ve already exported aren’t affected.
            </>
          }
          confirm="Delete"
          danger
          onClose={closeModal}
          onConfirm={() => {
            void removeShow(modal.show);
            closeModal();
          }}
        />
      )}
      {toast && <Toast key={toast.message} {...toast} onClose={closeToast} />}
      {modal?.kind === 'export' && doc && show && (
        <ExportDialog
          defaultName={showFileName(doc.title).replace(/_/g, ' ')}
          fileName={showFileName}
          startMs={range.startMs}
          endMs={range.endMs}
          durationMs={durationMs}
          errors={errors}
          warnings={warnings}
          hasAudio={!!doc.audio}
          format={formatTime}
          onUsb={(name) => exportUsbZip(name, show, doc.audio, range)}
          onFseq={(name) => exportFseq(name, show, range)}
          onResetRange={() => setRange({ startMs: 0, endMs: durationMs })}
          onReview={() => {
            closeModal();
            setChecksOpen(true);
          }}
          onHelp={showHelp}
          onClose={closeModal}
        />
      )}
    </div>
  );
}
