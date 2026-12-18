import {
  SHOULDER_POS,
  armChain,
  bodyVecToWorld,
  solveArmAim,
  worldVecToBody,
  type LimbVec,
} from '../entities/IronManKinematics';
import type { MissileSystem } from '../entities/MissileSystem';
import type { Vector3 } from '../types';
import type { EntityId } from './ids';
import type { InputIntent } from './InputIntent';
import { findLockCandidate, findLockCandidates, type LockTarget, type LockTargetKind } from './LockOn';
import {
  assignMechArmTargets,
  MECH_AIM_TIME,
  MECH_BOOST_AIM_SLOWDOWN,
  MECH_HAND_COOLDOWN,
  mechTargetKey,
  type MechArmSide,
} from './MechArms';
import type { PlayerSim } from './PlayerSim';
import type { SimEvent } from './SimEvents';

export interface LockOnContext {
  missiles: MissileSystem;
  events: SimEvent[];
  collectTargets: (p: PlayerSim) => LockTarget[];
  lockSpeedMult?: number;
}

/** Steps jet single/salvo lock-on or mech dual-arm lock-on & launch for a player. */
export function stepPlayerLockOn(ctx: LockOnContext, p: PlayerSim, intent: InputIntent, dt: number): void {
  const lockDt = dt * (p.counterWindowTimer > 0 ? (ctx.lockSpeedMult ?? 1) : 1);
  if (p.character === 'mech-trooper') {
    stepMechLockOn(ctx, p, lockDt);
    stepMechArms(ctx, p, intent, dt);
    return;
  }
  const w = p.weapons;
  const mods = p.progression.modifiers;
  if (w.missileCooldown > 0) {
    p.resetLock();
    return;
  }
  if (mods.lockSlots >= 3) {
    stepSalvoLockOn(ctx, p, intent, lockDt);
    return;
  }

  const candidate = findLockCandidate(
    p.state.position,
    p.state.yaw,
    p.state.pitch,
    ctx.collectTargets(p)
  );
  const lockDuration = 1.0 * mods.lockTimeMul;
  if (candidate && candidate.id === w.lockTargetId && candidate.kind === w.lockTargetKind) {
    w.lockTimer = Math.min(lockDuration, w.lockTimer + lockDt);
    if (w.lockTimer >= lockDuration && intent.fireMissile) {
      ctx.missiles.launchPlayerMissile(
        p.state.position,
        p.state.yaw,
        p.state.pitch,
        candidate.id,
        p.state.speed,
        { ownerId: p.id, ownerTeam: p.team, targetKind: candidate.kind }
      );
      if (mods.missileCritSynergy) p.nextMissileCritCount += 1;
      ctx.events.push({
        type: 'missileLaunched',
        ownerId: p.id,
        enemy: false,
        position: { ...p.state.position },
      });
      p.resetLock();
      w.missileCooldown = 2.8 * mods.missileCooldownMul;
    }
  } else if (candidate) {
    w.lockTargetId = candidate.id;
    w.lockTargetKind = candidate.kind;
    w.lockTimer = Math.min(lockDuration, lockDt);
  } else {
    p.resetLock();
  }
}

/** Salvo Lock (jet, director): three sticky marking slots filling in parallel; one volley launches all ready missiles. */
function stepSalvoLockOn(ctx: LockOnContext, p: PlayerSim, intent: InputIntent, dt: number): void {
  const w = p.weapons;
  const mods = p.progression.modifiers;
  const lockDuration = 1.0 * mods.lockTimeMul;
  const candidates = findLockCandidates(p.state.position, p.state.yaw, p.state.pitch, ctx.collectTargets(p));
  interface Slot {
    id: EntityId;
    kind: LockTargetKind;
    timer: number;
  }
  const slots: Slot[] = [
    { id: w.lockTargetId, kind: w.lockTargetKind, timer: w.lockTimer },
    { id: w.lock2TargetId, kind: w.lock2TargetKind, timer: w.lock2Timer ?? 0 },
    { id: w.lock3TargetId ?? -1, kind: w.lock3TargetKind, timer: w.lock3Timer ?? 0 },
  ];
  const used = new Set<string>();
  for (const slot of slots) {
    if (slot.id < 0) continue;
    if (candidates.some((c) => c.id === slot.id && c.kind === slot.kind)) {
      slot.timer = Math.min(lockDuration, slot.timer + dt);
      used.add(`${slot.kind}:${slot.id}`);
    } else {
      slot.id = -1;
      slot.timer = 0;
    }
  }
  for (const slot of slots) {
    if (slot.id >= 0) continue;
    const c = candidates.find((cand) => !used.has(`${cand.kind}:${cand.id}`));
    if (c) {
      slot.id = c.id;
      slot.kind = c.kind;
      slot.timer = Math.min(lockDuration, dt);
      used.add(`${c.kind}:${c.id}`);
    }
  }
  w.lockTargetId = slots[0].id;
  w.lockTargetKind = slots[0].kind;
  w.lockTimer = slots[0].timer;
  w.lock2TargetId = slots[1].id;
  w.lock2TargetKind = slots[1].kind;
  w.lock2Timer = slots[1].timer;
  w.lock3TargetId = slots[2].id;
  w.lock3TargetKind = slots[2].kind;
  w.lock3Timer = slots[2].timer;

  if (!intent.fireMissile) return;
  const ready = slots.filter((s) => s.id >= 0 && s.timer >= lockDuration);
  if (ready.length === 0) return;
  for (const slot of ready) {
    ctx.missiles.launchPlayerMissile(p.state.position, p.state.yaw, p.state.pitch, slot.id, p.state.speed, {
      ownerId: p.id,
      ownerTeam: p.team,
      targetKind: slot.kind,
    });
    if (mods.missileCritSynergy) p.nextMissileCritCount += 1;
    ctx.events.push({
      type: 'missileLaunched',
      ownerId: p.id,
      enemy: false,
      position: { ...p.state.position },
    });
  }
  p.resetLock();
  w.missileCooldown = 2.8 * mods.missileCooldownMul;
}

/** Mech dual marking: two sticky slots filling in parallel from cone candidates. */
function stepMechLockOn(ctx: LockOnContext, p: PlayerSim, dt: number): void {
  const w = p.weapons;
  const mods = p.progression.modifiers;
  const lockDuration = 1.0 * mods.lockTimeMul;
  const candidates = findLockCandidates(p.state.position, p.state.yaw, p.state.pitch, ctx.collectTargets(p));
  interface Slot {
    id: EntityId;
    kind: LockTargetKind;
    timer: number;
  }
  const slots: Slot[] = [
    { id: w.lockTargetId, kind: w.lockTargetKind, timer: w.lockTimer },
    { id: w.lock2TargetId, kind: w.lock2TargetKind, timer: w.lock2Timer },
  ];
  const used = new Set<string>();
  for (const slot of slots) {
    if (slot.id < 0) continue;
    const hit = candidates.find((c) => c.id === slot.id && c.kind === slot.kind);
    if (hit) {
      slot.timer = Math.min(lockDuration, slot.timer + dt);
      used.add(`${slot.kind}:${slot.id}`);
    } else {
      slot.id = -1;
      slot.timer = 0;
    }
  }
  for (const slot of slots) {
    if (slot.id >= 0) continue;
    const c = candidates.find((cand) => !used.has(`${cand.kind}:${cand.id}`));
    if (c) {
      slot.id = c.id;
      slot.kind = c.kind;
      slot.timer = Math.min(lockDuration, dt);
      used.add(`${c.kind}:${c.id}`);
    }
  }
  w.lockTargetId = slots[0].id;
  w.lockTargetKind = slots[0].kind;
  w.lockTimer = slots[0].timer;
  w.lock2TargetId = slots[1].id;
  w.lock2TargetKind = slots[1].kind;
  w.lock2Timer = slots[1].timer;
}

/**
 * Mech missile hands: assign free hands to fully marked targets, aim each arm
 * with two-link IK, and launch from the hand when aim completes.
 */
function stepMechArms(ctx: LockOnContext, p: PlayerSim, intent: InputIntent, dt: number): void {
  const w = p.weapons;
  const arms = w.mechArms;
  const sides: MechArmSide[] = ['left', 'right'];
  const signOf = (side: MechArmSide): -1 | 1 => (side === 'left' ? -1 : 1);
  for (const side of sides) arms[side].cooldown = Math.max(0, arms[side].cooldown - dt);

  const targetsByKey = new Map<string, LockTarget>();
  for (const t of ctx.collectTargets(p)) targetsByKey.set(mechTargetKey(t), t);

  const cancelAim = (side: MechArmSide): void => {
    arms[side].aimTimer = 0;
    arms[side].targetId = -1;
  };

  const relOf = (t: LockTarget) => ({
    x: t.position.x - p.state.position.x,
    y: t.position.y - p.state.position.y,
    z: t.position.z - p.state.position.z,
  });

  for (const side of sides) {
    const arm = arms[side];
    if (arm.targetId < 0) continue;
    const t = targetsByKey.get(`${arm.targetKind}:${arm.targetId}`);
    if (!t) {
      cancelAim(side);
      continue;
    }
    const rel = relOf(t);
    if (Math.hypot(rel.x, rel.y, rel.z) > 1150) {
      cancelAim(side);
      continue;
    }
    const body = worldVecToBody(rel, p.state.yaw, p.state.pitch, p.state.roll);
    if (body.f < -0.2) cancelAim(side);
  }

  const lockDuration = 1.0 * p.progression.modifiers.lockTimeMul;
  const marked: { id: EntityId; kind: LockTargetKind; pos: Vector3 }[] = [];
  for (const slot of [
    { id: w.lockTargetId, kind: w.lockTargetKind, timer: w.lockTimer },
    { id: w.lock2TargetId, kind: w.lock2TargetKind, timer: w.lock2Timer },
  ]) {
    if (slot.id < 0 || slot.timer < lockDuration) continue;
    const t = targetsByKey.get(`${slot.kind}:${slot.id}`);
    if (t) marked.push({ id: slot.id, kind: slot.kind, pos: t.position });
  }
  if (intent.fireMissile && marked.length > 0) {
    const hands = sides.map((side) => {
      const sign = signOf(side);
      const shoulderOff = bodyVecToWorld(
        { x: sign * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z },
        p.state.yaw,
        p.state.pitch,
        p.state.roll
      );
      const shoulderWorld = {
        x: p.state.position.x + shoulderOff.x,
        y: p.state.position.y + shoulderOff.y,
        z: p.state.position.z + shoulderOff.z,
      };
      const arm = arms[side];
      return {
        side,
        available: arm.cooldown <= 0 && arm.aimTimer <= 0 && arm.targetId < 0,
        aimingKey: arm.targetId >= 0 ? `${arm.targetKind}:${arm.targetId}` : null,
        costs: marked.map((m) => Math.hypot(m.pos.x - shoulderWorld.x, m.pos.y - shoulderWorld.y, m.pos.z - shoulderWorld.z)),
      };
    });
    const assignment = assignMechArmTargets(
      marked.map((m) => ({ id: m.id, kind: m.kind })),
      hands
    );
    for (const [side, idx] of assignment) {
      arms[side].targetId = marked[idx].id;
      arms[side].targetKind = marked[idx].kind;
    }
  }

  const rolling = p.state.barrelRollTimer > 0;
  for (const side of sides) {
    const arm = arms[side];
    if (arm.targetId < 0) continue;
    const t = targetsByKey.get(`${arm.targetKind}:${arm.targetId}`);
    if (!t) {
      cancelAim(side);
      continue;
    }
    const sign = signOf(side);
    const shoulder: LimbVec = { x: sign * SHOULDER_POS.x, f: SHOULDER_POS.f, z: SHOULDER_POS.z };
    const targetBody = worldVecToBody(relOf(t), p.state.yaw, p.state.pitch, p.state.roll);
    const joints = solveArmAim(shoulder, targetBody, sign);
    arm.joints = joints;
    if (!rolling) {
      const rate = p.state.isBoosting ? 1 / MECH_BOOST_AIM_SLOWDOWN : 1;
      arm.aimTimer += dt * rate;
    }
    if (!rolling && arm.aimTimer >= MECH_AIM_TIME) {
      const handBody = armChain(shoulder, sign, joints.pitch, joints.abduct, joints.elbow).hand;
      const handOff = bodyVecToWorld(handBody, p.state.yaw, p.state.pitch, p.state.roll);
      const VOX = 0.5;
      const handWorld = {
        x: p.state.position.x + handOff.x * VOX,
        y: p.state.position.y + handOff.y * VOX,
        z: p.state.position.z + handOff.z * VOX,
      };
      const dx = t.position.x - handWorld.x;
      const dy = t.position.y - handWorld.y;
      const dz = t.position.z - handWorld.z;
      ctx.missiles.launchPlayerMissile(
        handWorld,
        Math.atan2(dx, dy),
        Math.atan2(dz, Math.max(1, Math.hypot(dx, dy))),
        arm.targetId,
        p.state.speed,
        { ownerId: p.id, ownerTeam: p.team, targetKind: arm.targetKind, fromHand: true }
      );
      if (p.progression.modifiers.missileCritSynergy) p.nextMissileCritCount += 1;
      ctx.events.push({ type: 'missileLaunched', ownerId: p.id, enemy: false, position: { ...handWorld } });
      arm.cooldown = MECH_HAND_COOLDOWN;
      cancelAim(side);
    }
  }
}
