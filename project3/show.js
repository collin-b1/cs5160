// show.js — the Level 4 light show. Plays assets/music.mp3 on a loop and works
// out, for the current moment in the song, what every light and glow should do.
//
// Everything is driven by the song's beat position, read from the audio clock,
// so the lights stay locked to the music even if the page stutters.
//
// The choreography (24 beats = 8 bars of 3/4, in four 2-bar phrases):
//   melody notes  light a band of bulbs on the tree at a height set by the pitch,
//                 in a color set by the pitch: the tune climbs up and down the tree
//   bass notes    pulse the lamp in the chord's color, tint the sky, and send a
//                 ring of light rippling across the snow
//   phrase 1      the lamp stands still in front of the tree
//   phrase 2      the lamp circles the tree once
//   phrase 3      the lamp circles back the other way; background bulbs twinkle more and more
//   phrase 4      the closing bass notes fill the tree with light in three steps; the
//                 final chord lights the star and flashes the moon, then it all settles for the loop

// The notes of assets/music.mid: [beat, MIDI note number]. 119 BPM, 3/4 time.
// The top note at each moment is the melody, the low one the bass.
export const SONG = {
  secondsPerBeat: 0.504202,       // from the MIDI tempo: 504202 microseconds per beat
  loopBeats: 24,                  // 8 bars of 3 beats
  melody: [
    [0, 62], [1, 62], [1.5, 64], [2, 62], [2.5, 61], [3, 59], [4, 59], [5, 59],
    [6, 64], [7, 64], [7.5, 66], [8, 64], [8.5, 62], [9, 61], [10, 57], [11, 57],
    [12, 66], [13, 66], [13.5, 67], [14, 66], [14.5, 64], [15, 62], [16, 59], [17, 57],
    [17.5, 57], [18, 59], [19, 64], [20, 61], [21, 62], [23, 57],
  ],
  bass: [
    [0, 50], [3, 47], [6, 52], [9, 45], [12, 54], [15, 47], [17, 45], [18, 47], [20, 49], [21, 50],
  ],
};

const PHRASE_BEATS = 6;
const MELODY_LOW = 57;            // A3, the lowest melody note: the lowest branches
const MELODY_HIGH = 67;           // G4, the highest: near the top

// Heights are fractions of the tree's height, from the bottom of the pot (0) to
// the tip (1). The pot and trunk take up roughly the bottom fifth, so the show
// works over the branches above that.
const BRANCHES_BOTTOM = 0.22;
const BRANCHES_TOP = 0.88;

// One color per chord, chosen by the bass note's pitch class (0 = C ... 11 = B).
const CHORD_COLORS = {
  2: [1.0, 0.75, 0.2],            // D  gold (the home chord)
  11: [0.35, 0.45, 1.0],          // B  blue
  4: [0.25, 1.0, 0.45],           // E  green
  9: [1.0, 0.25, 0.2],            // A  red
  6: [0.2, 0.9, 1.0],             // F# cyan
  1: [1.0, 0.3, 0.9],             // C# magenta
};
const GOLD = [1.0, 0.8, 0.35];

// The lamp circles the tree at this radius and height; LAMP_ANGLE is its resting place.
const LAMP_RADIUS = 2.6;
const LAMP_HEIGHT = 2.4;
const LAMP_ANGLE = -0.4;
const LAMP_OVERHEAD = [0.0, 3.4, 0.4]; // where it moves for the finale

export class LightShow {
  constructor(musicUrl) {
    this.musicUrl = musicUrl;
    this.context = null;          // AudioContext, created on the first start() (needs a click)
    this.buffer = null;           // the decoded music
    this.source = null;           // the playing AudioBufferSourceNode, or null when stopped
    this.startTime = 0;           // audio clock time at which beat 0 played
  }

  get playing() {
    return this.source !== null;
  }

  /** Load the music (the first time only) and start it looping from the beginning. */
  async start() {
    // Browsers only allow audio after a user action, so this must run from a click.
    if (!this.context) this.context = new AudioContext();
    await this.context.resume();
    if (!this.buffer) {
      const response = await fetch(this.musicUrl);
      if (!response.ok) throw new Error(`Could not load "${this.musicUrl}" (HTTP ${response.status}).`);
      this.buffer = await this.context.decodeAudioData(await response.arrayBuffer());
    }

    // Loop exactly 24 beats. The MP3 file is a few milliseconds longer (encoder
    // padding), and looping on the beat grid keeps the loop seamless and in time.
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = Math.min(SONG.loopBeats * SONG.secondsPerBeat, this.buffer.duration);
    source.connect(this.context.destination);
    this.startTime = this.context.currentTime + 0.05;
    source.start(this.startTime);
    this.source = source;
  }

  stop() {
    if (!this.source) return;
    this.source.stop();
    this.source.disconnect();
    this.source = null;
  }

  /** Where the song is right now, in beats from 0 up to (not including) 24. */
  currentBeat() {
    // currentTime is when audio is handed to the system; the speakers play it a
    // little later. Subtracting that delay keeps the lights on what you hear.
    const latency = this.context.outputLatency || this.context.baseLatency || 0;
    const seconds = this.context.currentTime - this.startTime - latency;
    const beats = seconds / SONG.secondsPerBeat;
    return ((beats % SONG.loopBeats) + SONG.loopBeats) % SONG.loopBeats;
  }

  /** The show's state for this moment, or null when it isn't playing. */
  frame() {
    return this.playing ? showAt(this.currentBeat()) : null;
  }
}

/**
 * Everything the show controls, at beat b of the loop. Heights are 0..1 from the
 * bottom of the tree to the top; main.js turns them into world coordinates.
 */
export function showAt(b) {
  const melody = latestNote(SONG.melody, b);
  const bass = latestNote(SONG.bass, b);
  // Envelopes: 1 when a note starts, fading away as it ages (age is in beats).
  const melodyPulse = Math.exp(-melody.age * 3.0);
  const bassPulse = Math.exp(-bass.age * 1.5);
  const chordColor = CHORD_COLORS[bass.midi % 12] ?? GOLD;
  const phrase = Math.floor(b / PHRASE_BEATS);

  // The final chord (beat 21) sets off a flash that fades over the last bars,
  // and everything eases back during the last beat so the loop starts clean.
  const finale = b >= 21 ? Math.exp(-(b - 21) * 1.2) : 0;
  const settle = 1 - smoothstep(23.2, 24, b);

  // --- Lamp (the spotlight) ---
  let angle = LAMP_ANGLE;
  if (phrase === 1) angle += (2 * Math.PI * (b - 6)) / PHRASE_BEATS;  // one lap
  if (phrase === 2) angle -= (2 * Math.PI * (b - 12)) / PHRASE_BEATS; // one lap back
  const orbit = [LAMP_RADIUS * Math.sin(angle), LAMP_HEIGHT, LAMP_RADIUS * Math.cos(angle)];
  // During the finale it glides overhead and widens, then glides back.
  const overhead = phrase === 3 ? smoothstep(18, 19, b) * (1 - smoothstep(22.5, 24, b)) : 0;
  const lamp = {
    position: mix(orbit, LAMP_OVERHEAD, overhead),
    target: [0, 0, 0],
    color: chordColor,
    intensity: 0.5 + 1.6 * bassPulse + 1.0 * finale,
    innerAngleDeg: lerp(14, 22, overhead),
    outerAngleDeg: lerp(24, 38, overhead),
  };

  // --- Tree bulbs ---
  // Background twinkle: dim all show long, swelling through phrase 3.
  let twinkle = 0.12;
  if (phrase === 2) twinkle += 0.5 * ((b - 12) / PHRASE_BEATS);
  if (phrase === 3) twinkle = lerp(0.62, 0.12, smoothstep(21, 24, b));

  // Finale fill: the bass notes on beats 18, 20 and 21 light the branches from
  // the bottom up, a third at a time (1.05: a little past the tip, so all of it).
  const branches = (k) => lerp(BRANCHES_BOTTOM, 1.05, k);
  let fill = 0;
  for (const [beat, height] of [[18, branches(1 / 3)], [20, branches(2 / 3)], [21, branches(1)]]) {
    if (b >= beat) fill = lerp(fill, height, smoothstep(beat, beat + 0.3, b));
  }

  const pitch = (melody.midi - MELODY_LOW) / (MELODY_HIGH - MELODY_LOW); // 0..1
  return {
    lamp,
    melodyHeight: lerp(BRANCHES_BOTTOM + 0.05, BRANCHES_TOP, pitch),
    melodyColor: pitchColor(melody.midi),
    melodyPulse,
    twinkle,
    fill: fill * settle,
    star: Math.max(0.25 * bassPulse, (0.35 + 0.65 * finale) * (b >= 21 ? settle : 0)),
    moonBoost: 0.9 * finale,
    skyTint: add(scale(chordColor, 0.18 * bassPulse), scale(GOLD, 0.25 * finale)),
    ripple: {
      radius: 0.3 + 3.2 * bass.age * SONG.secondsPerBeat,   // grows ~3 units a second
      color: chordColor,
      strength: 0.8 * Math.exp(-bass.age * SONG.secondsPerBeat * 1.6),
    },
  };
}

/** The most recent note at or before beat b, and how many beats ago it started. */
function latestNote(notes, b) {
  for (let i = notes.length - 1; i >= 0; i--) {
    if (notes[i][0] <= b) return { midi: notes[i][1], age: b - notes[i][0] };
  }
  // Before the first note: the last note of the previous time through the loop.
  const [beat, midi] = notes[notes.length - 1];
  return { midi, age: b + SONG.loopBeats - beat };
}

/** A bright color for a pitch: the 12 pitch classes go once around the color wheel. */
function pitchColor(midi) {
  const hue = (midi % 12) / 12;
  const channel = (n) => {
    const k = (n + hue * 6) % 6;
    return 1 - Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [channel(5), channel(3), channel(1)];
}

function lerp(a, b, k) { return a + (b - a) * k; }
function mix(a, b, k) { return a.map((v, i) => lerp(v, b[i], k)); }
function scale(a, k) { return a.map((v) => v * k); }
function add(a, b) { return a.map((v, i) => v + b[i]); }
function smoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}
