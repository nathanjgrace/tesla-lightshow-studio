// Well-known songs by genre, for "Surprise me": a pick is looked up in the
// music catalog like any search, so only titles and artists live here. Chosen
// for a clear beat and a recognizable sound, which is what makes a light show
// read.

export interface SongPick {
  artist: string;
  title: string;
}

export const GENRES = {
  pop: {
    label: 'Pop',
    songs: [
      ['Dua Lipa', 'Levitating'],
      ['The Weeknd', 'Blinding Lights'],
      ['Taylor Swift', 'Shake It Off'],
      ['Mark Ronson', 'Uptown Funk'],
      ['Lady Gaga', 'Bad Romance'],
      ['Katy Perry', 'Firework'],
      ['Harry Styles', 'As It Was'],
      ['Pharrell Williams', 'Happy'],
      ['Carly Rae Jepsen', 'Call Me Maybe'],
      ['Justin Timberlake', "Can't Stop the Feeling!"],
    ],
  },
  rock: {
    label: 'Rock',
    songs: [
      ['Queen', "Don't Stop Me Now"],
      ['AC/DC', 'Thunderstruck'],
      ['Guns N’ Roses', "Sweet Child O' Mine"],
      ['The Killers', 'Mr. Brightside'],
      ['Survivor', 'Eye of the Tiger'],
      ['Journey', "Don't Stop Believin'"],
      ['Bon Jovi', "Livin' on a Prayer"],
      ['The White Stripes', 'Seven Nation Army'],
      ['Van Halen', 'Jump'],
      ['Imagine Dragons', 'Believer'],
    ],
  },
  electronic: {
    label: 'Electronic',
    songs: [
      ['Daft Punk', 'One More Time'],
      ['Avicii', 'Levels'],
      ['Darude', 'Sandstorm'],
      ['Swedish House Mafia', "Don't You Worry Child"],
      ['Calvin Harris', 'Summer'],
      ['Zedd', 'Clarity'],
      ['Martin Garrix', 'Animals'],
      ['deadmau5', 'Strobe'],
      ['Eiffel 65', 'Blue (Da Ba Dee)'],
      ['Daft Punk', 'Harder, Better, Faster, Stronger'],
    ],
  },
  hiphop: {
    label: 'Hip-hop',
    songs: [
      ['Eminem', 'Lose Yourself'],
      ['OutKast', 'Hey Ya!'],
      ['Kanye West', 'Stronger'],
      ['Macklemore & Ryan Lewis', "Can't Hold Us"],
      ['Black Eyed Peas', 'I Gotta Feeling'],
      ['Missy Elliott', 'Get Ur Freak On'],
      ['Run-D.M.C.', "It's Tricky"],
      ['MC Hammer', "U Can't Touch This"],
      ['Kendrick Lamar', 'HUMBLE.'],
      ['Coolio', "Gangsta's Paradise"],
    ],
  },
  latin: {
    label: 'Latin',
    songs: [
      ['Luis Fonsi', 'Despacito'],
      ['Shakira', "Hips Don't Lie"],
      ['Marc Anthony', 'Vivir Mi Vida'],
      ['Celia Cruz', 'La Vida Es un Carnaval'],
      ['Ricky Martin', "Livin' la Vida Loca"],
      ['Daddy Yankee', 'Gasolina'],
      ['Gipsy Kings', 'Bamboléo'],
      ['Santana', 'Smooth'],
      ['Enrique Iglesias', 'Bailando'],
      ['J Balvin', 'Mi Gente'],
    ],
  },
  dance: {
    label: 'Disco and funk',
    songs: [
      ['Earth, Wind & Fire', 'September'],
      ['Bee Gees', "Stayin' Alive"],
      ['Michael Jackson', 'Billie Jean'],
      ['ABBA', 'Dancing Queen'],
      ['Gloria Gaynor', 'I Will Survive'],
      ['Stevie Wonder', 'Superstition'],
      ['Daft Punk', 'Get Lucky'],
      ['Chic', 'Le Freak'],
      ['Wild Cherry', 'Play That Funky Music'],
      ['KC and the Sunshine Band', "That's the Way (I Like It)"],
    ],
  },
  eighties: {
    label: '80s',
    songs: [
      ['a-ha', 'Take On Me'],
      ['Rick Astley', 'Never Gonna Give You Up'],
      ['Eurythmics', 'Sweet Dreams (Are Made of This)'],
      ['Michael Jackson', 'Beat It'],
      ['Whitney Houston', 'I Wanna Dance with Somebody'],
      ['Kenny Loggins', 'Footloose'],
      ['Europe', 'The Final Countdown'],
      ['Toto', 'Africa'],
      ['Cyndi Lauper', 'Girls Just Want to Have Fun'],
      ['Wham!', 'Wake Me Up Before You Go-Go'],
    ],
  },
  country: {
    label: 'Country',
    songs: [
      ['Dolly Parton', '9 to 5'],
      ['Johnny Cash', 'Ring of Fire'],
      ['Shania Twain', "Man! I Feel Like a Woman!"],
      ['Luke Combs', 'Fast Car'],
      ['Garth Brooks', 'Friends in Low Places'],
      ['Carrie Underwood', 'Before He Cheats'],
      ['Billy Ray Cyrus', 'Achy Breaky Heart'],
      ['John Denver', 'Take Me Home, Country Roads'],
      ['Morgan Wallen', 'Last Night'],
      ['Brooks & Dunn', "Boot Scootin' Boogie"],
    ],
  },
  holiday: {
    label: 'Holiday',
    songs: [
      ['Mariah Carey', 'All I Want for Christmas Is You'],
      ['Trans-Siberian Orchestra', 'Wizards in Winter'],
      ['Wham!', 'Last Christmas'],
      ['Brenda Lee', "Rockin' Around the Christmas Tree"],
      ['Bobby Helms', 'Jingle Bell Rock'],
      ['Trans-Siberian Orchestra', 'Christmas Eve / Sarajevo 12/24'],
      ['José Feliciano', 'Feliz Navidad'],
      ['Michael Bublé', "It's Beginning to Look a Lot Like Christmas"],
    ],
  },
} as const satisfies Record<string, { label: string; songs: readonly (readonly [string, string])[] }>;

export type GenreId = keyof typeof GENRES;
export const GENRE_IDS = Object.keys(GENRES) as GenreId[];

/**
 * A song from a genre (or from all of them), chosen by `random` (0..1). Songs
 * in `skip` ("artist - title") aren't picked again until the genre runs out.
 */
export function pickSong(genre: GenreId | 'any', random: number, skip: ReadonlySet<string> = new Set()): SongPick {
  const pool = (genre === 'any' ? GENRE_IDS : [genre]).flatMap((g) => GENRES[g].songs.map(([artist, title]) => ({ artist, title })));
  const fresh = pool.filter((s) => !skip.has(pickKey(s)));
  const from = fresh.length ? fresh : pool;
  return from[Math.min(from.length - 1, Math.floor(Math.max(0, random) * from.length))]!;
}

export const pickKey = (s: SongPick) => `${s.artist} - ${s.title}`;
