import { describe, expect, it } from 'vitest';
import { GENRE_IDS, GENRES, pickKey, pickSong } from './songPicks';

describe('pickSong', () => {
  it('has a good handful of songs in every genre, none listed twice', () => {
    for (const g of GENRE_IDS) {
      const keys = GENRES[g].songs.map(([artist, title]) => `${artist} - ${title}`);
      expect(keys.length, g).toBeGreaterThanOrEqual(8);
      expect(new Set(keys).size, g).toBe(keys.length);
    }
  });

  it('picks from the chosen genre, by the random number', () => {
    expect(pickSong('rock', 0)).toEqual({ artist: 'Queen', title: "Don't Stop Me Now" });
    const last = GENRES.rock.songs[GENRES.rock.songs.length - 1]!;
    expect(pickSong('rock', 0.9999)).toEqual({ artist: last[0], title: last[1] });
    expect(pickSong('rock', 1)).toEqual({ artist: last[0], title: last[1] });
    for (let i = 0; i < 20; i++) expect(GENRES.latin.songs.some(([, t]) => t === pickSong('latin', i / 20).title)).toBe(true);
  });

  it("doesn't repeat until the genre runs out", () => {
    const seen = new Set<string>();
    for (let i = 0; i < GENRES.holiday.songs.length; i++) {
      const s = pickSong('holiday', 0.5, seen);
      expect(seen.has(pickKey(s))).toBe(false);
      seen.add(pickKey(s));
    }
    // All used up: it starts over rather than failing.
    expect(pickSong('holiday', 0.5, seen).title).toBeTruthy();
  });

  it('draws from every genre for "any"', () => {
    const genres = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = pickSong('any', i / 200);
      genres.add(GENRE_IDS.find((g) => GENRES[g].songs.some(([a, t]) => a === s.artist && t === s.title))!);
    }
    expect(genres.size).toBe(GENRE_IDS.length);
  });
});
