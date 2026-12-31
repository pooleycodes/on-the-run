import { LOOPS } from './recordings';

/** Seconds to fade a sound that is cut short, which avoids a click. */
const FADE = 0.015;

/** Plays one thing at a time, like a Director sound channel. */
export class Channel {
  private readonly level: GainNode;
  private readonly panner: StereoPannerNode;
  private playing: { fade: GainNode; sources: AudioBufferSourceNode[] } | null = null;
  private endsAt = 0;

  constructor(
    private context: AudioContext,
    private buffers: Map<string, AudioBuffer>,
    output: AudioNode,
  ) {
    this.level = context.createGain();
    this.panner = context.createStereoPanner();
    this.level.connect(this.panner).connect(output);
  }

  get isBusy() {
    return this.context.currentTime < this.endsAt;
  }

  /** Plays recordings one after the other. The last repeats if it is one that loops. */
  play(names: string[], from = 0) {
    this.stop();
    const fade = this.context.createGain();
    fade.connect(this.level);
    const sources: AudioBufferSourceNode[] = [];
    let at = this.context.currentTime;
    for (const [i, name] of names.entries()) {
      const buffer = this.buffers.get(name)!;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(fade);
      const offset = i === 0 ? from : 0;
      source.start(at, offset);
      at += buffer.duration - offset;
      if (i === names.length - 1 && name in LOOPS) {
        source.loop = true;
        source.loopStart = LOOPS[name].from;
        source.loopEnd = buffer.duration;
        at = Infinity;
      }
      sources.push(source);
    }
    this.playing = { fade, sources };
    this.endsAt = at;
  }

  stop() {
    if (!this.playing) return;
    const { fade, sources } = this.playing;
    const now = this.context.currentTime;
    fade.gain.setValueAtTime(1, now);
    fade.gain.linearRampToValueAtTime(0, now + FADE);
    for (const source of sources) source.stop(now + FADE);
    this.playing = null;
    this.endsAt = 0;
  }

  /** `volume` from 0 to 1, `pan` from -1 (left) to 1 (right). */
  place(volume: number, pan: number) {
    const now = this.context.currentTime;
    this.level.gain.setTargetAtTime(volume, now, 0.03);
    this.panner.pan.setTargetAtTime(pan, now, 0.03);
  }
}
