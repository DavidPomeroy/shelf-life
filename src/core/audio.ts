/**
 * Procedural sound effects.
 *
 * Every cue is synthesised at play time from oscillators and short bursts of
 * filtered noise, so the game ships no audio assets and nothing has to be
 * loaded before the first take. The context is created on the first user
 * gesture (pointer lock) because browsers refuse to start audio outside one,
 * and every entry point is a no-op if it cannot be created: a missing or
 * blocked audio stack must never break gameplay.
 */

/** Level of the whole mix. The cues below are balanced against this. */
const MASTER_LEVEL = 0.7;

/** Seconds of white noise generated once and reused by every percussive cue. */
const NOISE_SECONDS = 0.5;

/** Below this rumble level the cage roll is silent rather than a faint hum. */
const ROLL_SILENCE = 0.015;

/** Quickest a cue can reach its peak. Long enough not to click. */
const MIN_ATTACK = 0.004;

/** Exponential ramps cannot reach zero, so envelopes start and end here. */
const SILENCE = 0.0001;

interface ToneSpec {
  readonly type: OscillatorType;
  /** Starting frequency in Hz. */
  readonly from: number;
  /** Optional glide target, ramped exponentially over `duration`. */
  readonly to?: number;
  readonly duration: number;
  readonly peak: number;
  readonly attack?: number;
  /** Softens harsh waveforms such as `square`. */
  readonly lowpass?: number;
}

interface NoiseSpec {
  readonly filter: BiquadFilterType;
  readonly frequency: number;
  readonly q?: number;
  readonly duration: number;
  readonly peak: number;
}

/** The looping rumble under a dragged cage. Built once, then only re-tuned. */
interface RollVoice {
  readonly source: AudioBufferSourceNode;
  readonly filter: BiquadFilterNode;
  readonly gain: GainNode;
}

export class Audio {
  private static inst: Audio | null = null;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noise: AudioBuffer | null = null;
  private roll: RollVoice | null = null;
  /** Level the roll is currently heading for, so per-frame calls can bail out. */
  private rollTarget = 0;
  /** Reused time-domain buffer for `peakLevel()`. */
  private probe = new Float32Array(0);
  /** Set when WebAudio is unavailable, so we stop retrying on every cue. */
  private unavailable = false;

  /** Creates the engine and opens the audio context. Call from a user gesture. */
  static init(): void {
    Audio.inst ??= new Audio();
    Audio.inst.open();
  }

  /** Called when pointer lock is gained: that click is the user gesture. */
  static boot(): void {
    Audio.init();
  }

  /**
   * The audio engine. Never undefined: gameplay calls this every time stock is
   * taken or placed, and a missing sound must not break the interaction.
   */
  static get instance(): Audio {
    Audio.inst ??= new Audio();
    return Audio.inst;
  }

  /**
   * Peak amplitude of the current output window, 0..1.
   *
   * Exists for the headless harness: it is the only way to prove from outside
   * the page that a cue reaches the output rather than merely starting an
   * oscillator into a disconnected graph.
   */
  peakLevel(): number {
    const analyser = this.analyser;
    if (!analyser) return 0;
    if (this.probe.length !== analyser.fftSize) {
      this.probe = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(this.probe);

    let peak = 0;
    for (let index = 0; index < this.probe.length; index += 1) {
      const level = Math.abs(this.probe[index] ?? 0);
      if (level > peak) peak = level;
    }
    return peak;
  }

  /** Short wooden clunk when taking stock from the cage. */
  playTakeStock(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // A cardboard-and-steel knock: a low body under a bright transient.
    this.tone(ctx, t, { type: 'sine', from: 190, to: 104, duration: 0.13, peak: 0.24 });
    this.noiseBurst(ctx, t, {
      filter: 'bandpass',
      frequency: 2400,
      q: 1.1,
      duration: 0.05,
      peak: 0.1,
    });
  }

  /** Pleasant two-note rise for a correct placement. */
  playPlaceCorrect(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // A fifth, the second note a beat later: reads as "yes" without a fanfare.
    this.tone(ctx, t, { type: 'sine', from: 1046.5, duration: 0.1, peak: 0.16 });
    this.tone(ctx, t + 0.075, { type: 'sine', from: 1568, duration: 0.3, peak: 0.18 });
  }

  /** Low buzz for the wrong product on a shelf. */
  playPlaceWrong(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Two detuned squares beat against each other: unpleasant, but short.
    this.tone(ctx, t, {
      type: 'square',
      from: 116,
      to: 92,
      duration: 0.3,
      peak: 0.08,
      attack: 0.008,
      lowpass: 1100,
    });
    this.tone(ctx, t, {
      type: 'square',
      from: 123,
      to: 97,
      duration: 0.3,
      peak: 0.06,
      attack: 0.008,
      lowpass: 1100,
    });
  }

  /** Soft cardboard thud for putting a pack into overstock. */
  playDepositOverstock(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    this.noiseBurst(ctx, t, { filter: 'lowpass', frequency: 420, duration: 0.18, peak: 0.16 });
    this.tone(ctx, t, { type: 'sine', from: 128, to: 68, duration: 0.19, peak: 0.12 });
  }

  /** A fresh cage landing where the empty one was. */
  playCageRestock(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // A low thunk for the weight, then a short rattle of wire and cardboard.
    this.tone(ctx, t, { type: 'sine', from: 108, to: 62, duration: 0.22, peak: 0.16 });
    this.noiseBurst(ctx, t + 0.02, {
      filter: 'bandpass',
      frequency: 1500,
      q: 0.7,
      duration: 0.28,
      peak: 0.08,
    });
  }

  /** A slot's last facing: a tick that climbs along the shelf run. */
  playSlotComplete(step = 0): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Twelve steps to the octave, so filling a bay plays a rising figure.
    const base = 784 * 2 ** (Math.min(Math.max(step, 0), 11) / 12);
    this.tone(ctx, t, { type: 'sine', from: base, duration: 0.09, peak: 0.1 });
    this.tone(ctx, t + 0.06, { type: 'sine', from: base * 1.5, duration: 0.16, peak: 0.12 });
  }

  /** A whole bay full: a triad, clearly bigger than a slot tick. */
  playBayComplete(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      this.tone(ctx, t + index * 0.07, {
        type: 'triangle',
        from: frequency,
        duration: 0.32,
        peak: 0.14,
      });
    });
  }

  /** A run cleared: the biggest cue in the loop, with a little dust on top. */
  playRunComplete(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      const last = index === 3;
      this.tone(ctx, t + index * 0.1, {
        type: 'triangle',
        from: frequency,
        duration: last ? 0.6 : 0.3,
        peak: last ? 0.18 : 0.15,
      });
    });

    this.noiseBurst(ctx, t, { filter: 'bandpass', frequency: 3000, q: 0.8, duration: 0.12, peak: 0.05 });
  }

  /**
   * Low rumble while the cage is dragged. Called every frame of a drag, so it
   * re-tunes one persistent voice instead of building a new cue each time.
   */
  playCageRoll(speed: number): void {
    const level = Math.min(0.3, Math.max(0, speed) * 0.07);
    if (level < ROLL_SILENCE) {
      this.stopCageRoll();
      return;
    }
    // Speed changes continuously; only touch the graph when it matters.
    if (Math.abs(level - this.rollTarget) < 0.01) return;

    const ctx = this.open();
    const master = this.master;
    if (!ctx || !master) return;

    let roll = this.roll;
    if (!roll) {
      roll = this.startRoll(ctx, master);
      this.roll = roll;
    }

    const t = ctx.currentTime;
    roll.gain.gain.setTargetAtTime(level, t, 0.08);
    roll.filter.frequency.setTargetAtTime(130 + speed * 55, t, 0.08);
    this.rollTarget = level;
  }

  /** Fades the rumble out and tears its voice down. */
  stopCageRoll(): void {
    this.rollTarget = 0;
    const roll = this.roll;
    const ctx = this.ctx;
    if (!roll || !ctx) return;

    // Null the voice first: a second stop would call `stop` twice on the source.
    this.roll = null;
    const t = ctx.currentTime;
    roll.gain.gain.cancelScheduledValues(t);
    roll.gain.gain.setTargetAtTime(0, t, 0.05);
    roll.source.stop(t + 0.25);
    roll.source.onended = () => {
      roll.source.disconnect();
      roll.filter.disconnect();
      roll.gain.disconnect();
    };
  }

  /** Descending fanfare when the shift ends. */
  playShiftEnd(): void {
    const ctx = this.open();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Four falling notes; the last one is held so the shift reads as over.
    const notes = [784, 659.25, 523.25, 392];
    notes.forEach((frequency, index) => {
      const last = index === notes.length - 1;
      this.tone(ctx, t + index * 0.17, {
        type: 'triangle',
        from: frequency,
        duration: last ? 0.7 : 0.28,
        peak: 0.13,
        attack: 0.012,
      });
    });
  }

  dispose(): void {
    this.stopCageRoll();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.analyser = null;
    this.noise = null;
    this.probe = new Float32Array(0);
    if (ctx) void Promise.resolve(ctx.close()).catch(() => {});
  }

  /**
   * Creates the context and the master chain. Idempotent, and returns null when
   * audio is impossible so every cue can bail out cheaply.
   */
  private open(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) {
      this.wake();
      return this.ctx;
    }

    const ctor: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!ctor) {
      this.unavailable = true;
      return null;
    }

    try {
      this.ctx = new ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = MASTER_LEVEL;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      // Master -> analyser -> destination, so `peakLevel` meters the real mix.
      this.master.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    } catch {
      // Autoplay refusal, context limit, no output device: play on in silence.
      this.unavailable = true;
      this.ctx = null;
      this.master = null;
      this.analyser = null;
      return null;
    }

    this.wake();
    return this.ctx;
  }

  /** Browsers open the context suspended; a gesture is what lifts that. */
  private wake(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'suspended') return;
    void Promise.resolve(ctx.resume()).catch(() => {});
  }

  /** One pitched note with an attack/decay envelope. */
  private tone(ctx: AudioContext, at: number, spec: ToneSpec): void {
    const master = this.master;
    if (!master) return;

    const start = Math.max(at, ctx.currentTime);
    const duration = Math.max(0.02, spec.duration);
    const attack = Math.min(Math.max(spec.attack ?? MIN_ATTACK, MIN_ATTACK), duration * 0.5);

    const osc = ctx.createOscillator();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.from, start);
    if (spec.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, spec.to), start + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(SILENCE, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(SILENCE * 2, spec.peak), start + attack);
    gain.gain.exponentialRampToValueAtTime(SILENCE, start + duration);

    let out: AudioNode = osc;
    if (spec.lowpass !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = spec.lowpass;
      filter.Q.value = 0.8;
      osc.connect(filter);
      out = filter;
    }
    out.connect(gain);
    gain.connect(master);

    osc.start(start);
    osc.stop(start + duration + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      if (out !== osc) out.disconnect();
    };
  }

  /** A burst of filtered noise: the percussive half of every physical sound. */
  private noiseBurst(ctx: AudioContext, at: number, spec: NoiseSpec): void {
    const master = this.master;
    if (!master) return;

    const start = Math.max(at, ctx.currentTime);
    const duration = Math.max(0.02, spec.duration);

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = spec.filter;
    filter.frequency.value = spec.frequency;
    filter.Q.value = spec.q ?? 0.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(SILENCE, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(SILENCE * 2, spec.peak), start + MIN_ATTACK);
    gain.gain.exponentialRampToValueAtTime(SILENCE, start + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    // Start at a random offset, so two clunks in a row are not identical.
    source.start(start, Math.random() * NOISE_SECONDS * 0.5);
    source.stop(start + duration + 0.02);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  /** Starts the looping rumble voice, silent until it is given a level. */
  private startRoll(ctx: AudioContext, master: GainNode): RollVoice {
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer(ctx);
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 140;
    filter.Q.value = 0.6;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    source.start();

    return { source, filter, gain };
  }

  /** White noise, generated once per context and shared by every cue. */
  private noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noise) return this.noise;

    const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      data[index] = Math.random() * 2 - 1;
    }
    this.noise = buffer;
    return buffer;
  }
}
