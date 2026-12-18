export interface SfxContext {
  ctx: AudioContext;
  masterGain: GainNode;
  noiseBuffer: AudioBuffer | null;
  connectOneShot: (gain: GainNode) => void;
}

/** Plays a single oscillator frequency sweep connected to masterGain. */
export function playSynthTone(
  sfx: SfxContext,
  type: OscillatorType,
  fromHz: number,
  toHz: number,
  startAt: number,
  durationSec: number,
  peakGain: number
): void {
  const { ctx, masterGain } = sfx;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, fromHz), startAt);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), startAt + durationSec);
  gain.gain.setValueAtTime(0.001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, startAt + durationSec);
  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(startAt);
  osc.stop(startAt + durationSec + 0.02);
}

/** Avionics-style lock confirmation: three short radar pulses, then a steady higher tone. */
export function synthLockSnap(sfx: SfxContext): void {
  const now = sfx.ctx.currentTime;
  playSynthTone(sfx, 'sine', 1250, 1250, now, 0.045, 0.12);
  playSynthTone(sfx, 'sine', 1250, 1250, now + 0.07, 0.045, 0.12);
  playSynthTone(sfx, 'sine', 1250, 1250, now + 0.14, 0.045, 0.12);
  playSynthTone(sfx, 'sine', 1568, 1568, now + 0.21, 0.16, 0.17);
}

/** Air-rush sweep as the rescue jet streaks past at rendezvous / departure. */
export function synthRescueFlyby(sfx: SfxContext, departing: boolean): void {
  if (!sfx.noiseBuffer) return;
  const now = sfx.ctx.currentTime;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;
  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  const dur = departing ? 0.9 : 0.55;
  if (departing) {
    filter.frequency.setValueAtTime(1800, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + dur);
  } else {
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(2300, now + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(700, now + dur);
  }
  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(departing ? 0.3 : 0.38, now + dur * 0.4);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  src.connect(filter);
  filter.connect(gain);
  sfx.connectOneShot(gain);
  src.start(now);
  src.stop(now + dur + 0.02);
  playSynthTone(sfx, 'sine', departing ? 95 : 70, departing ? 48 : 110, now, dur * 0.7, 0.18);
}

/** Air whoosh with a low thump when afterburner ignites. */
export function synthBoostIgnite(sfx: SfxContext): void {
  if (!sfx.noiseBuffer) return;
  const now = sfx.ctx.currentTime;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;
  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(280, now);
  filter.frequency.exponentialRampToValueAtTime(950, now + 0.22);
  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(sfx.masterGain);
  src.start(now);
  src.stop(now + 0.31);
  playSynthTone(sfx, 'sine', 85, 46, now, 0.28, 0.3);
}

/** Rising three-note chord when a buff is taken / level rises. */
export function synthBuffChord(sfx: SfxContext): void {
  const now = sfx.ctx.currentTime;
  playSynthTone(sfx, 'sine', 523, 523, now, 0.32, 0.12);
  playSynthTone(sfx, 'sine', 659, 659, now + 0.06, 0.32, 0.12);
  playSynthTone(sfx, 'sine', 784, 784, now + 0.12, 0.4, 0.14);
}

/** Double low thump, scheduled roughly once a second at critical hull. */
export function synthHeartbeat(sfx: SfxContext, intensity = 1): void {
  const now = sfx.ctx.currentTime;
  const k = 0.35 + 0.65 * Math.min(1, Math.max(0, intensity));
  playSynthTone(sfx, 'sine', 62, 40, now, 0.14, 0.4 * k);
  playSynthTone(sfx, 'sine', 58, 38, now + 0.18, 0.12, 0.28 * k);
}

/** Soft low-passed exhale when the hull recovers out of the danger zone. */
export function synthRelief(sfx: SfxContext): void {
  if (!sfx.noiseBuffer) return;
  const now = sfx.ctx.currentTime;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;
  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1400, now);
  filter.frequency.exponentialRampToValueAtTime(260, now + 0.7);
  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.12);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(sfx.masterGain);
  src.start(now);
  src.stop(now + 0.78);
}

/** Quick rising charge chirp when a perfect evade refills hull HP. */
export function synthPerfectHeal(sfx: SfxContext): void {
  const now = sfx.ctx.currentTime;
  playSynthTone(sfx, 'sine', 520, 1180, now, 0.22, 0.16);
}

/** Deep thump layered under the evade whoosh when the roll was perfect. */
export function synthPerfectEvade(sfx: SfxContext, chain = 1): void {
  const now = sfx.ctx.currentTime;
  const steps = Math.max(0, Math.min(4, Math.floor(chain) - 1));
  const mult = Math.pow(2, (steps * 2) / 12);
  playSynthTone(sfx, 'triangle', 120 * mult, 42 * mult, now, 0.34, 0.5);
}

/** Bass thump + Doppler noise sweep when slow-mo releases back to normal speed. */
export function synthPerfectRelease(sfx: SfxContext): void {
  const now = sfx.ctx.currentTime;
  playSynthTone(sfx, 'sine', 55, 36, now, 0.22, 0.42);
  if (!sfx.noiseBuffer) return;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;
  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(380, now);
  filter.frequency.exponentialRampToValueAtTime(2100, now + 0.11);
  filter.frequency.exponentialRampToValueAtTime(320, now + 0.24);
  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.24, now + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(sfx.masterGain);
  src.start(now);
  src.stop(now + 0.26);
}

/** Short rising blip signalling the 2s counter window is active. */
export function synthCounterReady(sfx: SfxContext): void {
  const now = sfx.ctx.currentTime;
  playSynthTone(sfx, 'sine', 740, 1180, now, 0.11, 0.14);
}

/** Short doppler-ish streak as a dodged missile passes, panned to its side. */
export function synthMissilePass(sfx: SfxContext, side: number): void {
  if (!sfx.noiseBuffer) return;
  const now = sfx.ctx.currentTime;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;
  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(500, now);
  filter.frequency.exponentialRampToValueAtTime(2400, now + 0.12);
  filter.frequency.exponentialRampToValueAtTime(300, now + 0.24);
  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.22, now + 0.1);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
  const panner = sfx.ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, side));
  src.connect(filter);
  filter.connect(gain);
  gain.connect(panner);
  panner.connect(sfx.masterGain);
  src.start(now);
  src.stop(now + 0.26);
}

/** Descending noise sweep for barrel-roll evade / EMP activation. */
export function synthEvadeWhoosh(sfx: SfxContext): void {
  if (!sfx.noiseBuffer) return;
  const now = sfx.ctx.currentTime;
  const src = sfx.ctx.createBufferSource();
  src.buffer = sfx.noiseBuffer;

  const filter = sfx.ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1200, now);
  filter.frequency.exponentialRampToValueAtTime(220, now + 0.35);

  const gain = sfx.ctx.createGain();
  gain.gain.setValueAtTime(0.28, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(sfx.masterGain);
  src.start(now);
  src.stop(now + 0.37);
}
