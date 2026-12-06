import { bandLevels, type Peaks } from '../core/waveform';

export type { Peaks };

const decoded = new WeakMap<Blob, Promise<AudioBuffer>>();

/** Decodes a song once; the waveform and the music analysis share it. */
export function decodeAudio(audio: Blob): Promise<AudioBuffer> {
  let p = decoded.get(audio);
  if (!p) {
    p = audio.arrayBuffer().then((bytes) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes));
    decoded.set(audio, p);
  }
  return p;
}

/** The song as one channel, for analysis. */
export async function monoSamples(audio: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const buffer = await decodeAudio(audio);
  const samples = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < samples.length; i++) samples[i]! += data[i]! / buffer.numberOfChannels;
  }
  return { samples, sampleRate: buffer.sampleRate };
}

/** The waveform's data: bass, mid and high loudness per 10 ms. */
export async function computePeaks(audio: Blob, bucketMs = 10): Promise<Peaks> {
  const buffer = await decodeAudio(audio);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return bandLevels(channels, buffer.sampleRate, bucketMs);
}

/** A song's length, for starting a blank show that matches it. */
export async function audioDurationMs(audio: Blob, name: string): Promise<number> {
  const context = new OfflineAudioContext(1, 1, 44100);
  try {
    const buffer = await context.decodeAudioData(await audio.arrayBuffer());
    return buffer.duration * 1000;
  } catch {
    const ext = name.split('.').pop()?.toUpperCase() ?? 'this';
    throw new Error(
      `This browser can't read ${ext} audio. Try an MP3 or WAV of the song, or open this page in Chrome, Edge or Safari (they read M4A/AAC too).`,
    );
  }
}
