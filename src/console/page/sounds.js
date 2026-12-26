// The sounds of the console, synthesized: no audio file.

/** Notes of each type of sound: frequency (Hz), start and length (s), and shape of the wave. */
const SOUNDS = {
  interpellation: { wave: 'triangle', notes: [[660, 0, 0.14], [990, 0.13, 0.14], [660, 0.32, 0.14], [990, 0.45, 0.25]] },
  owner: { wave: 'sine', notes: [[1175, 0, 0.5], [1760, 0.02, 0.35]] },
  raider: { wave: 'triangle', notes: [[523, 0, 0.12], [659, 0.1, 0.12], [784, 0.2, 0.12], [1047, 0.3, 0.4]] },
  outage: { wave: 'sawtooth', notes: [[196, 0, 0.35], [139, 0.35, 0.7]] },
};

/** Loudness of a note at full volume; notes overlap. */
const PEAK = 0.4;

/** Plays the sounds; `onChange` is called when the browser blocks or allows them. */
export function createSounds(onChange) {
  let audio;

  /** Asks the browser to allow the sounds, which it may only do during a click. */
  async function start() {
    if (!audio) {
      audio = new AudioContext();
      audio.addEventListener('statechange', onChange);
    }
    if (audio.state !== 'running') await audio.resume();
  }

  /** Plays a type of sound, at a volume from 0 to 1; nothing while blocked, or the sounds would pile up. */
  function play(type, volume) {
    if (audio?.state !== 'running') return;
    const { wave, notes } = SOUNDS[type];
    for (const [frequency, start, length] of notes) {
      const from = audio.currentTime + start;
      const oscillator = new OscillatorNode(audio, { type: wave, frequency });
      const gain = new GainNode(audio, { gain: 0 });
      gain.gain.setValueAtTime(0, from);
      gain.gain.linearRampToValueAtTime(PEAK * volume, from + 0.01);
      gain.gain.linearRampToValueAtTime(0, from + length);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(from);
      oscillator.stop(from + length);
    }
  }

  return { start, play, isRunning: () => audio?.state === 'running' };
}
