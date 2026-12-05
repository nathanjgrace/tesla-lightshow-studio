// Your shows: every show you make or edit is kept in this browser's
// IndexedDB, so closing the tab or opening another show never loses work.
// Three stores, all keyed by show id: `meta` (small, for lists), `shows`
// (the project, rewritten as you edit) and `audio` (the song, written once).

import type { Part } from '../core/arrange';
import type { Project } from '../core/project';
import type { SongInfo } from '../core/songSearch';

export type ShowSource = { kind: 'library'; id: string } | { kind: 'file'; name: string } | { kind: 'new'; name: string };

export interface ShowMeta {
  id: string;
  title: string;
  source: ShowSource;
  song?: SongInfo;
  durationMs: number;
  effectCount: number;
  hasAudio: boolean;
  createdAt: number;
  savedAt: number;
}

export interface ShowBody {
  project: Project;
  range: { startMs: number; endMs: number };
  /** Drops placed by hand in older versions; turned into `parts` when the show is opened. */
  drops?: number[];
  /** The arrangement Auto-generate works from. */
  parts?: Part[];
  /** Simple hides the channel rows and tools. */
  view?: 'simple' | 'detailed';
  /** Door moves were edited by hand: regenerating a part leaves them alone. */
  doorsByHand?: boolean;
}

export interface SavedShow extends ShowBody {
  meta: ShowMeta;
  audio?: Blob;
}

const DB = 'lightshow-studio';
const VERSION = 2;

export const newShowId = (): string => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, VERSION);
    open.onupgradeneeded = (event) => {
      const d = open.result;
      for (const name of ['meta', 'shows', 'audio']) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name);
      // Version 1 kept a single show under session/current: carry it over.
      if (event.oldVersion === 1 && d.objectStoreNames.contains('session')) {
        const tx = open.transaction!;
        const request = tx.objectStore('session').get('current');
        request.onsuccess = () => {
          const old = request.result as
            | { title: string; source: ShowSource; song?: SongInfo; audio?: Blob; project: Project; range: ShowBody['range']; drops?: number[]; savedAt: number }
            | undefined;
          if (!old?.project?.effects) return;
          const id = newShowId();
          const meta: ShowMeta = {
            id,
            title: old.title,
            source: old.source,
            ...(old.song ? { song: old.song } : {}),
            durationMs: old.project.frameCount * old.project.stepTimeMs,
            effectCount: old.project.effects.length,
            hasAudio: !!old.audio,
            createdAt: old.savedAt,
            savedAt: old.savedAt,
          };
          tx.objectStore('meta').put(meta, id);
          tx.objectStore('shows').put({ project: old.project, range: old.range, ...(old.drops ? { drops: old.drops } : {}) } satisfies ShowBody, id);
          if (old.audio) tx.objectStore('audio').put(old.audio, id);
          tx.objectStore('session').delete('current');
          try {
            localStorage.setItem('lastShow', id);
          } catch {
            // Fine: the show is still listed.
          }
        };
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error('IndexedDB is unavailable'));
  });
}

function run<T>(stores: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => T): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(stores, mode);
        const result = fn(tx);
        tx.oncomplete = () => {
          d.close();
          resolve(result);
        };
        tx.onerror = tx.onabort = () => {
          d.close();
          reject(tx.error ?? new Error('Could not save'));
        };
      }),
  );
}

const get = <T>(tx: IDBTransaction, store: string, id: string): IDBRequest<T | undefined> => tx.objectStore(store).get(id) as IDBRequest<T | undefined>;

/** Every saved show, most recently edited first. Empty when storage is unavailable (some private windows). */
export async function listShows(): Promise<ShowMeta[]> {
  try {
    const request = await run(['meta'], 'readonly', (tx) => tx.objectStore('meta').getAll() as IDBRequest<ShowMeta[]>);
    return request.result.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function loadShow(id: string): Promise<SavedShow | undefined> {
  try {
    const r = await run(['meta', 'shows', 'audio'], 'readonly', (tx) => ({
      meta: get<ShowMeta>(tx, 'meta', id),
      body: get<ShowBody>(tx, 'shows', id),
      audio: get<Blob>(tx, 'audio', id),
    }));
    const meta = r.meta.result;
    const body = r.body.result;
    if (!meta || !body?.project?.effects || !(body.project.base instanceof Uint8Array)) return undefined;
    return { meta, ...body, ...(r.audio.result ? { audio: r.audio.result } : {}) };
  } catch {
    return undefined;
  }
}

/** Saves a show's project; the audio only when given (it never changes after the first save). */
export function saveShow(meta: ShowMeta, body: ShowBody, audio?: Blob): Promise<unknown> {
  return run(audio ? ['meta', 'shows', 'audio'] : ['meta', 'shows'], 'readwrite', (tx) => {
    tx.objectStore('meta').put(meta, meta.id);
    tx.objectStore('shows').put(body, meta.id);
    if (audio) tx.objectStore('audio').put(audio, meta.id);
  });
}

export function renameShow(meta: ShowMeta, title: string): Promise<unknown> {
  return run(['meta'], 'readwrite', (tx) => void tx.objectStore('meta').put({ ...meta, title }, meta.id));
}

export function deleteShow(id: string): Promise<unknown> {
  return run(['meta', 'shows', 'audio'], 'readwrite', (tx) => {
    for (const store of ['meta', 'shows', 'audio']) tx.objectStore(store).delete(id);
  });
}

/** A copy under a new id, titled "… copy". */
export async function duplicateShow(id: string): Promise<ShowMeta | undefined> {
  const show = await loadShow(id);
  if (!show) return undefined;
  const now = Date.now();
  const meta: ShowMeta = { ...show.meta, id: newShowId(), title: `${show.meta.title} copy`, createdAt: now, savedAt: now };
  const { project, range, drops, parts, view, doorsByHand } = show;
  await saveShow(meta, { project, range, ...(drops ? { drops } : {}), ...(parts ? { parts } : {}), ...(view ? { view } : {}), ...(doorsByHand ? { doorsByHand } : {}) }, show.audio);
  return meta;
}

/** "Just now", "5 min ago", "Yesterday", or a date. */
export function ago(time: number, now = Date.now()): string {
  const min = Math.round((now - time) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(time).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}
