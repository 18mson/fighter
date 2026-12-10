import { describe, expect, it } from 'vitest';
import { RESCUE_MAX_VOLUME, comboPitch, rescueJetRate, rescueJetVolume } from './SoundEngine';

describe('comboPitch', () => {
  it('rises with the combo and caps at 1.5', () => {
    expect(comboPitch(0)).toBe(1);
    expect(comboPitch(1)).toBe(1);
    expect(comboPitch(2)).toBeGreaterThan(comboPitch(1));
    expect(comboPitch(5)).toBeGreaterThan(comboPitch(2));
    expect(comboPitch(99)).toBe(1.5);
  });
});

describe('rescue jet volume by distance', () => {
  it('is loudest up close and fades as the jet pulls away', () => {
    expect(rescueJetVolume(0)).toBe(RESCUE_MAX_VOLUME);
    expect(rescueJetVolume(40)).toBeGreaterThan(rescueJetVolume(120));
    expect(rescueJetVolume(120)).toBeGreaterThan(rescueJetVolume(300));
    expect(rescueJetVolume(300)).toBeGreaterThan(rescueJetVolume(900));
    expect(rescueJetVolume(900)).toBeLessThan(0.15);
  });

  it('out-louds the player engine at flypast distances', () => {
    // Player cruise engine sits around 0.47 pre-master (0.65 boosting);
    // the rescue jet must clearly exceed that once it is close.
    expect(rescueJetVolume(90)).toBeGreaterThan(0.85);
    expect(rescueJetVolume(300)).toBeGreaterThan(0.5);
  });

  it('never exceeds the cap or goes negative', () => {
    for (const d of [-50, 0, 10, 150, 5000]) {
      const v = rescueJetVolume(d);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(RESCUE_MAX_VOLUME);
    }
  });
});

describe('rescue jet playback rate', () => {
  it('sounds like boost at jet speeds, faster jet = higher pitch', () => {
    expect(rescueJetRate(220, 0)).toBeGreaterThan(rescueJetRate(55, 0));
    expect(rescueJetRate(220, 0)).toBeGreaterThanOrEqual(1.2);
  });

  it('doppler: approaching rises, departing falls', () => {
    expect(rescueJetRate(120, 120)).toBeGreaterThan(rescueJetRate(120, 0));
    expect(rescueJetRate(120, -120)).toBeLessThan(rescueJetRate(120, 0));
  });

  it('stays within sane bounds', () => {
    expect(rescueJetRate(9999, 9999)).toBeLessThanOrEqual(1.55);
    expect(rescueJetRate(-10, -9999)).toBeGreaterThanOrEqual(0.85);
  });
});
