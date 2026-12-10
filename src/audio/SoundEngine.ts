import type { AircraftState } from '../types';

export interface SpatialAudio {
  distance: number;
  pan: number;
}

/** Explosion playback pitch for a kill combo: rises with the chain, capped. */
export function comboPitch(comboCount: number): number {
  return Math.min(1.5, 1 + Math.max(0, comboCount - 1) * 0.07);
}

/** Distance (world units) at which the rescue jet reaches half its peak volume. */
export const RESCUE_VOLUME_REF_DISTANCE = 320;
export const RESCUE_MAX_VOLUME = 1.0;

/** Rescue-jet loudness by distance: near a flypast is loud, far away it fades out. */
export function rescueJetVolume(distance: number): number {
  const d = Math.max(0, distance);
  return RESCUE_MAX_VOLUME / (1 + (d / RESCUE_VOLUME_REF_DISTANCE) ** 2);
}

/** Minimum approach volume so the incoming jet is never silent while closing in. */
export const RESCUE_VOLUME_FLOOR = 0.18;

/** Effective rescue-jet gain: distance curve with a floor, times the phase scale. */
export function rescueEffectiveVolume(distance: number, gainScale = 1): number {
  const scale = Math.max(0, Math.min(1, gainScale));
  return Math.max(rescueJetVolume(distance), RESCUE_VOLUME_FLOOR) * scale;
}

function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Phase gain over the ejection timeline: full until canopy closing, then an
 * eased fade to RESCUE_DEPARTURE_FLOOR as the jet accelerates away, so the
 * departure recedes even though the chase camera follows the jet.
 */
export const RESCUE_DEPARTURE_FLOOR = 0.22;
export function rescueGainScale(elapsedSec: number, closingEndSec: number, totalSec: number): number {
  if (elapsedSec <= closingEndSec) return 1;
  const span = Math.max(0.01, totalSec - closingEndSec);
  const t = smoothstep01((elapsedSec - closingEndSec) / span);
  return 1 + (RESCUE_DEPARTURE_FLOOR - 1) * t;
}

/**
 * Playback rate for the rescue jet loop: faster jets sound like the player's
 * boost, with a small doppler shift from the closing speed (positive = approaching).
 */
export function rescueJetRate(jetSpeed: number, closingSpeed: number): number {
  const speed = Math.max(0, Math.min(260, jetSpeed));
  const closing = Math.max(-160, Math.min(160, closingSpeed));
  return Math.max(0.9, Math.min(1.55, 1.02 + (speed / 220) * 0.4 + closing * 0.0009));
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private engineSource: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private rescueSource: AudioBufferSourceNode | null = null;
  private rescueGain: GainNode | null = null;
  private rescueWindGain: GainNode | null = null;
  private rescuePanner: StereoPannerNode | null = null;
  private bossSource: AudioBufferSourceNode | null = null;
  private bossGain: GainNode | null = null;
  private bossWindGain: GainNode | null = null;
  private bossPanner: StereoPannerNode | null = null;
  private windGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private effects = new Map<string, AudioBuffer>();
  private muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.35;
    // Lowpass at the end of the master chain so slow-mo can muffle the world.
    this.masterFilter = this.ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 18000;
    this.masterGain.connect(this.masterFilter);
    this.masterFilter.connect(this.ctx.destination);
    void this.loadEffect('laser', '/audio/laser-fire.mp3');
    void this.loadEffect('rocket', '/audio/rocket-launch.mp3');
    void this.loadEffect('impact', '/audio/aircraft-impact.mp3');

    // Create reusable white noise buffer
    const sampleRate = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Player jet engine audio file
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(this.masterGain);
    void this.loadEngineAudio('/audio/rocket-boost-engine.ogg');

    // Wind / afterburner noise
    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 480;
    windFilter.Q.value = 0.7;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.04;

    const windSource = this.ctx.createBufferSource();
    windSource.buffer = this.noiseBuffer;
    windSource.loop = true;
    windSource.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSource.start();
  }

  private async loadEffect(name: string, url: string): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (this.ctx === ctx) this.effects.set(name, buffer);
    } catch (err) {
      console.warn(`Failed to load ${name} audio:`, err);
    }
  }

  private playEffect(name: string, spatial?: SpatialAudio, volume = 1, playbackRate = 1): boolean {
    if (!this.ctx || !this.masterGain || this.muted) return false;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const buffer = this.effects.get(name);
    if (!buffer) return false;
    const source = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    gain.gain.value = volume;
    source.connect(gain);
    this.connectOneShot(gain, spatial);
    source.start(this.ctx.currentTime);
    return true;
  }

  private async loadEngineAudio(url: string): Promise<void> {
    if (!this.ctx || !this.engineGain) return;
    try {
      const res = await fetch(url);
      const arrayBuf = await res.arrayBuffer();
      const buffer = await this.ctx.decodeAudioData(arrayBuf);
      if (!this.ctx || !this.engineGain) return;

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(this.engineGain);
      src.start(0);
      this.engineSource = src;

      // Second loop from the same engine recording for the rescue jet, silent
      // until setRescueJet() drives its gain/pan during the ejection sequence.
      const rescueSrc = this.ctx.createBufferSource();
      rescueSrc.buffer = buffer;
      rescueSrc.loop = true;
      this.rescueGain = this.ctx.createGain();
      this.rescueGain.gain.value = 0;
      this.rescuePanner = this.ctx.createStereoPanner();
      rescueSrc.connect(this.rescueGain);
      this.rescueGain.connect(this.rescuePanner);
      this.rescuePanner.connect(this.masterGain!);
      rescueSrc.start(0);
      this.rescueSource = rescueSrc;

      // Wind layer for the rescue jet, mirroring the player's own wind noise
      // so the flypast body matches gameplay loudness at the same distance.
      if (this.noiseBuffer) {
        const rescueWindFilter = this.ctx.createBiquadFilter();
        rescueWindFilter.type = 'bandpass';
        rescueWindFilter.frequency.value = 620;
        rescueWindFilter.Q.value = 0.8;
        this.rescueWindGain = this.ctx.createGain();
        this.rescueWindGain.gain.value = 0;
        const rescueWindSrc = this.ctx.createBufferSource();
        rescueWindSrc.buffer = this.noiseBuffer;
        rescueWindSrc.loop = true;
        rescueWindSrc.connect(rescueWindFilter);
        rescueWindFilter.connect(this.rescueWindGain);
        this.rescueWindGain.connect(this.rescuePanner);
        rescueWindSrc.start(0);
      }

      // Third loop from the same recording: the boss engine during its fight.
      const bossSrc = this.ctx.createBufferSource();
      bossSrc.buffer = buffer;
      bossSrc.loop = true;
      this.bossGain = this.ctx.createGain();
      this.bossGain.gain.value = 0;
      this.bossPanner = this.ctx.createStereoPanner();
      bossSrc.connect(this.bossGain);
      this.bossGain.connect(this.bossPanner);
      this.bossPanner.connect(this.masterGain!);
      bossSrc.start(0);
      this.bossSource = bossSrc;
      if (this.noiseBuffer) {
        const bossWindFilter = this.ctx.createBiquadFilter();
        bossWindFilter.type = 'bandpass';
        bossWindFilter.frequency.value = 700;
        bossWindFilter.Q.value = 0.8;
        this.bossWindGain = this.ctx.createGain();
        this.bossWindGain.gain.value = 0;
        const bossWindSrc = this.ctx.createBufferSource();
        bossWindSrc.buffer = this.noiseBuffer;
        bossWindSrc.loop = true;
        bossWindSrc.connect(bossWindFilter);
        bossWindFilter.connect(this.bossWindGain);
        this.bossWindGain.connect(this.bossPanner);
        bossWindSrc.start(0);
      }
    } catch (err) {
      console.warn('Failed to load engine audio:', err);
    }
  }

  private connectOneShot(gain: GainNode, spatial?: SpatialAudio): void {
    if (!this.ctx || !this.masterGain) return;
    if (!spatial) {
      gain.connect(this.masterGain);
      return;
    }
    const distanceGain = this.ctx.createGain();
    distanceGain.gain.value = 1 / (1 + (spatial.distance / 420) ** 2);
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, spatial.pan));
    gain.connect(distanceGain);
    distanceGain.connect(panner);
    panner.connect(this.masterGain);
  }

  /** Silences the looping engines while paused; update()/setRescueJet restore them on resume. */
  setPaused(paused: boolean): void {
    if (!this.ctx || !paused) return;
    const now = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0, now, 0.05);
    this.windGain?.gain.setTargetAtTime(0, now, 0.05);
    this.rescueGain?.gain.setTargetAtTime(0, now, 0.05);
    this.rescueWindGain?.gain.setTargetAtTime(0, now, 0.05);
    this.bossGain?.gain.setTargetAtTime(0, now, 0.05);
    this.bossWindGain?.gain.setTargetAtTime(0, now, 0.05);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.35, this.ctx.currentTime, 0.04);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  update(aircraft: AircraftState, isCrashed: boolean, dilationScale = 1): void {
    if (!this.ctx || !this.engineGain || !this.windGain) return;
    const now = this.ctx.currentTime;
    // Presentation slow-mo bends pitch down and muffles the master bus.
    const pitchBend = 0.55 + 0.45 * dilationScale;
    this.masterFilter?.frequency.setTargetAtTime(
      dilationScale >= 0.99 ? 18000 : 900 + 5100 * dilationScale,
      now,
      0.05
    );

    if (isCrashed) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const normSpeed = Math.max(0, Math.min(1.5, (aircraft.speed - 60) / 220));
    const playbackRate = (0.85 + normSpeed * 0.35 + (aircraft.isBoosting ? 0.2 : 0)) * pitchBend;
    const engVol = 0.22 + aircraft.throttle * 0.25 + (aircraft.isBoosting ? 0.18 : 0);
    const windVol = (0.02 + normSpeed * 0.09 + (aircraft.isBoosting ? 0.08 : 0)) * pitchBend;

    if (this.engineSource) {
      this.engineSource.playbackRate.setTargetAtTime(playbackRate, now, 0.08);
    }
    this.engineGain.gain.setTargetAtTime(engVol, now, 0.08);
    this.windGain.gain.setTargetAtTime(windVol, now, 0.08);
  }

  /**
   * Drives the rescue-jet loop during the ejection sequence: same engine sound
   * as the player's boost, louder as the jet closes in and quieter as it pulls
   * away, panned to its side of the listener. Pass null to fade it out.
   */
  setRescueJet(spatial: SpatialAudio | null, jetSpeed = 0, closingSpeed = 0, gainScale = 1): void {
    if (!this.ctx || !this.rescueGain || !this.rescueSource || !this.rescuePanner) return;
    const now = this.ctx.currentTime;
    if (!spatial) {
      this.rescueGain.gain.setTargetAtTime(0, now, 0.35);
      this.rescueWindGain?.gain.setTargetAtTime(0, now, 0.35);
      return;
    }
    // Longer time constants keep the swell gradual instead of jumping with
    // every camera-distance change during the swoop and phase transitions.
    const volume = rescueEffectiveVolume(spatial.distance, gainScale);
    this.rescueGain.gain.setTargetAtTime(volume, now, 0.28);
    this.rescueWindGain?.gain.setTargetAtTime(volume * 0.3, now, 0.28);
    this.rescuePanner.pan.setTargetAtTime(Math.max(-1, Math.min(1, spatial.pan)), now, 0.12);
    this.rescueSource.playbackRate.setTargetAtTime(rescueJetRate(jetSpeed, closingSpeed), now, 0.2);
  }

  /** Drives the boss engine loop by distance like the rescue jet. Null fades it out. */
  setBossEngine(spatial: SpatialAudio | null, bossSpeed = 0, closingSpeed = 0): void {
    if (!this.ctx || !this.bossGain || !this.bossSource || !this.bossPanner) return;
    const now = this.ctx.currentTime;
    if (!spatial) {
      this.bossGain.gain.setTargetAtTime(0, now, 0.35);
      this.bossWindGain?.gain.setTargetAtTime(0, now, 0.35);
      return;
    }
    const volume = rescueEffectiveVolume(spatial.distance, 1);
    this.bossGain.gain.setTargetAtTime(volume, now, 0.28);
    this.bossWindGain?.gain.setTargetAtTime(volume * 0.3, now, 0.28);
    this.bossPanner.pan.setTargetAtTime(Math.max(-1, Math.min(1, spatial.pan)), now, 0.12);
    this.bossSource.playbackRate.setTargetAtTime(rescueJetRate(bossSpeed, closingSpeed), now, 0.2);
  }

  /** Per-boss reveal sting: layered low synth tones at the entrance reveal beat. */
  playBossSting(bossId: string): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    switch (bossId) {
      case 'bulwark':
        this.tone('square', 65, 65, now, 1.2, 0.3);
        this.tone('square', 98, 98, now, 1.2, 0.2);
        this.tone('sine', 130, 98, now, 0.8, 0.15);
        break;
      case 'carrier':
        this.tone('sine', 49, 49, now, 1.6, 0.42);
        this.tone('sine', 73.5, 73.5, now, 1.6, 0.22);
        this.tone('sine', 98, 98, now, 1.2, 0.12);
        break;
      case 'specter':
        this.tone('sine', 880, 660, now, 0.7, 0.12);
        this.tone('sine', 1320, 990, now, 0.7, 0.07);
        this.tone('square', 220, 110, now, 0.5, 0.1);
        break;
      case 'final':
        this.tone('sawtooth', 110, 220, now, 1.0, 0.22);
        this.tone('sine', 165, 330, now, 1.0, 0.12);
        this.tone('square', 55, 55, now, 1.2, 0.28);
        break;
      default:
        this.tone('sine', 65, 65, now, 1.2, 0.3);
        break;
    }
  }

  playShoot(spatial?: SpatialAudio, volume = 0.7, rate = 1.08): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.playEffect('laser', spatial, volume, rate)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.09);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    this.connectOneShot(gain, spatial);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playExplosion(spatial?: SpatialAudio, rate = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const vol = spatial ? 0.85 : 1.1;
    if (this.playEffect('impact', spatial, vol, rate)) return;
    this.playSynthExplosion(spatial, spatial ? 0.42 : 0.55);
  }

  /** Instant, higher-volume crash impact synced to frame 0 for the local player's aircraft. */
  playPlayerCrash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;

    // Cut engine & wind immediately so they don't mask the impact transient
    this.engineGain?.gain.setTargetAtTime(0, now, 0.015);
    this.windGain?.gain.setTargetAtTime(0, now, 0.015);

    // Layer an immediate sub-bass punch at t=0 so destruction feels instant
    const osc = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.22);
    punchGain.gain.setValueAtTime(0.65, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(punchGain);
    punchGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);

    if (!this.playEffect('impact', undefined, 1.35)) {
      this.playSynthExplosion(undefined, 0.75);
    }
  }

  private playSynthExplosion(spatial: SpatialAudio | undefined, peakGain: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.55);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    src.connect(filter);
    filter.connect(gain);
    this.connectOneShot(gain, spatial);
    src.start(now);
    src.stop(now + 0.56);
  }

  playMissileLaunch(spatial?: SpatialAudio): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (this.playEffect('rocket', spatial, 0.9)) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.28);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    src.connect(filter);
    filter.connect(gain);
    this.connectOneShot(gain, spatial);
    src.start(now);
    src.stop(now + 0.31);
  }

  playWarningBeep(urgent: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 1180 : 820, now);

    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  private tone(
    type: OscillatorType,
    fromHz: number,
    toHz: number,
    startAt: number,
    durationSec: number,
    peakGain: number
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, fromHz), startAt);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), startAt + durationSec);
    gain.gain.setValueAtTime(0.001, startAt);
    gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + durationSec);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startAt);
    osc.stop(startAt + durationSec + 0.02);
  }

  /**
   * Avionics-style lock confirmation: three short radar pulses, then a steady
   * higher tone once the lock is solid.
   */
  playLockSnap(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('sine', 1250, 1250, now, 0.045, 0.12);
    this.tone('sine', 1250, 1250, now + 0.07, 0.045, 0.12);
    this.tone('sine', 1250, 1250, now + 0.14, 0.045, 0.12);
    this.tone('sine', 1568, 1568, now + 0.21, 0.16, 0.17);
  }

  /** Air-rush sweep as the rescue jet streaks past at rendezvous / departure. */
  playRescueFlyby(spatial?: SpatialAudio, departing = false): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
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
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(departing ? 0.3 : 0.38, now + dur * 0.4);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    this.connectOneShot(gain, spatial);
    src.start(now);
    src.stop(now + dur + 0.02);
    this.tone('sine', departing ? 95 : 70, departing ? 48 : 110, now, dur * 0.7, 0.18);
  }

  /** Air whoosh with a low thump when afterburner ignites. */
  playBoostIgnite(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(950, now + 0.22);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.31);
    this.tone('sine', 85, 46, now, 0.28, 0.3);
  }

  /** Rising three-note chord when a buff is taken / level rises. */
  playBuffChord(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('sine', 523, 523, now, 0.32, 0.12);
    this.tone('sine', 659, 659, now + 0.06, 0.32, 0.12);
    this.tone('sine', 784, 784, now + 0.12, 0.4, 0.14);
  }

  /** Double low thump, scheduled roughly once a second at critical hull. */
  playHeartbeat(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    this.tone('sine', 62, 40, now, 0.14, 0.4);
    this.tone('sine', 58, 38, now + 0.18, 0.12, 0.28);
  }

  /** Quick rising charge chirp when a perfect evade refills hull HP. */
  playPerfectHeal(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  /** Deep thump layered under the evade whoosh when the roll was perfect. */
  playPerfectEvade(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.3);
    punchGain.gain.setValueAtTime(0.5, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(punchGain);
    punchGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  /** Short doppler-ish streak as a dodged missile passes, panned to its side. */
  playMissilePass(side: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(500, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.24);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, side));
    src.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.26);
  }

  playEvadeWhoosh(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.35);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.37);
  }
}
