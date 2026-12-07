import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_MODES } from '../sim/GameMode';
import { createNeutralIntent } from '../sim/InputIntent';
import { Simulation } from '../sim/Simulation';
import { PRACTICE_STEPS, usePracticeStore } from '../store/practiceStore';
import { PracticeDirector } from './PracticeDirector';

const FLAT = { getGroundHeightAt: () => 0 };

function createPracticeSim() {
  const sim = new Simulation({
    seed: 123,
    mode: {
      ...GAME_MODES.single,
      progressionEnabled: false,
      enemyScaling: { base: 0, perExtraPlayer: 0, max: 0 },
    },
    terrain: FLAT,
    enemyCount: 0,
  });
  const p = sim.addPlayer('Trainee');
  return { sim, player: p };
}

describe('Offline Practice Mode', () => {
  beforeEach(() => {
    usePracticeStore.getState().stopPractice();
  });

  it('starts paused in intro with 0 enemies and advances to next intro after nextStep()', () => {
    usePracticeStore.getState().startPractice();
    const { sim, player } = createPracticeSim();
    const director = new PracticeDirector(sim, player.id);

    expect(usePracticeStore.getState().phase).toBe('intro');
    expect(sim.enemies.getAliveCount()).toBe(0);
    expect(sim.enemiesCanFire).toBe(false);

    usePracticeStore.getState().beginStep();
    expect(usePracticeStore.getState().phase).toBe('active');

    // Simulate yaw + pitch movement
    const dt = 1 / 60;
    const moveIntent = { ...createNeutralIntent(), yaw: 0.8, pitch: 0.7 };
    for (let i = 0; i < 45; i++) {
      const events = sim.step(dt, new Map([[player.id, moveIntent]]));
      director.onTick(dt, moveIntent, events, 'chase');
    }

    const afterMove = usePracticeStore.getState();
    expect(afterMove.stepCompleted).toBe(true);
    expect(afterMove.phase).toBe('active'); // Shows immediate Next Step button while still flying

    // Clicking Next Step immediately enters the next step's paused intro
    afterMove.nextStep();
    expect(usePracticeStore.getState().stepIndex).toBe(1);
    expect(usePracticeStore.getState().phase).toBe('intro');
    expect(usePracticeStore.getState().stepCompleted).toBe(false);
  });

  it('supports skipStep from intro and active, finishing cleanly after the last step', () => {
    usePracticeStore.getState().startPractice();
    for (let i = 0; i < PRACTICE_STEPS.length - 1; i++) {
      usePracticeStore.getState().skipStep();
      expect(usePracticeStore.getState().stepIndex).toBe(i + 1);
      expect(usePracticeStore.getState().phase).toBe('intro');
    }
    usePracticeStore.getState().skipStep();
    expect(usePracticeStore.getState().phase).toBe('finished');
  });

  it('spawns 0 enemies before combat steps, passive enemies in laser/missile/rear, and firing enemies only in evade', () => {
    usePracticeStore.getState().startPractice();
    const { sim, player } = createPracticeSim();
    const director = new PracticeDirector(sim, player.id);

    // Step 0..2 (movement, speed, camera): 0 enemies, cannot fire
    for (let idx = 0; idx <= 2; idx++) {
      director.syncForCurrentStep('chase');
      expect(sim.enemies.getAliveCount()).toBe(0);
      expect(sim.enemiesCanFire).toBe(false);
      usePracticeStore.getState().skipStep();
    }

    // Step 3..5 (laser, missile, rear): 3 passive enemies that do NOT fire
    for (let idx = 3; idx <= 5; idx++) {
      director.syncForCurrentStep('chase');
      expect(sim.enemies.getAliveCount()).toBe(3);
      expect(sim.enemiesCanFire).toBe(false);
      usePracticeStore.getState().skipStep();
    }

    // Step 6 (evade): 3 enemies and firing enabled
    director.syncForCurrentStep('chase');
    expect(sim.enemies.getAliveCount()).toBe(3);
    expect(sim.enemiesCanFire).toBe(true);
  });

  it('completes camera and laser steps accurately', () => {
    usePracticeStore.getState().startPractice();
    const { sim, player } = createPracticeSim();
    const director = new PracticeDirector(sim, player.id);

    // Skip to camera (index 2)
    usePracticeStore.getState().skipStep();
    usePracticeStore.getState().skipStep();
    usePracticeStore.getState().beginStep();
    director.onTick(1 / 60, createNeutralIntent(), [], 'chase');
    expect(usePracticeStore.getState().stepCompleted).toBe(false);
    director.onTick(1 / 60, createNeutralIntent(), [], 'cockpit');
    expect(usePracticeStore.getState().stepCompleted).toBe(true);

    // Advance to laser (index 3)
    usePracticeStore.getState().nextStep();
    usePracticeStore.getState().beginStep();
    director.syncForCurrentStep('cockpit');
    expect(sim.enemies.getAliveCount()).toBe(3);
    expect(sim.enemiesCanFire).toBe(false);

    const fireIntent = { ...createNeutralIntent(), fireCannon: true };
    for (let i = 0; i < 60; i++) {
      const events = sim.step(1 / 60, new Map([[player.id, fireIntent]]));
      director.onTick(1 / 60, fireIntent, events, 'cockpit');
    }
    expect(usePracticeStore.getState().stepCompleted).toBe(true);
  });
});
