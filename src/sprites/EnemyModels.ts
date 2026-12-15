import type { FlameConfig } from '../engine/SpriteStack';
import { Sculpt, makeVoxelAtlas, type Shape } from './VoxelKit';
import type { GeneratedSpriteAtlas } from './AircraftSprite';
import {
  AEGIS_PALETTE,
  BOSS_PALETTE,
  DRONE_PALETTE,
  ENEMY_PALETTE,
  GUNSHIP_PALETTE,
  LANCER_PALETTE,
  LASER_GUNNER_PALETTE,
  STRIKER_PALETTE,
  WARDER_PALETTE,
  WEAVER_PALETTE,
  type AircraftPalette,
} from './SpritePalette';
import type { EnemyKindId } from '../sim/enemies/EnemyKinds';
import type { BossId } from '../sim/boss/BossDefs';

/**
 * Bespoke voxel silhouettes for every enemy kind (Fase 1 of
 * docs/enemy-redesign-plan.md). Pure shape functions in the VoxelKit frame
 * (X right, F forward/nose, Z up; 64x64x24) so they are testable headlessly
 * like CarrierModel. Reference mapping:
 * - interceptor: flat delta arrowhead (reference 5)
 * - striker: twin engine nacelles + wingtip guns (reference 1)
 * - laser_gunner: giant sail fin / sensor array (reference 2)
 * - lancer: twin mega engine cylinders + dorsal turret + underwing pods (reference 3)
 * - aegis: ball cockpit with two hex shield panels (reference 4)
 * - warder: slab-armored bastion derived from references 3+4, kept squat and frontal
 * - drone: center eye with four fan pods, no wings at all
 * Bosses bulwark/specter get grander variants (heavy slab / crescent delta).
 */

type Prim = (X: number, F: number, Z: number) => string | null;
type WingColor = (t: number, X: number, F: number, Z: number, fFront: number, fBack: number) => string;

/** Swept wing: chord lerps from root to tip, for |X| in [rootX, span]. */
function wingPrim(
  span: number,
  rootX: number,
  rootFront: number,
  rootBack: number,
  tipFront: number,
  tipBack: number,
  zCenter: number,
  halfThick: number,
  col: WingColor
): Prim {
  return (X, F, Z) => {
    const u = Math.abs(X);
    if (u < rootX || u > span) return null;
    if (Math.abs(Z - zCenter) > halfThick) return null;
    const t = (u - rootX) / Math.max(1, span - rootX);
    const fFront = rootFront + (tipFront - rootFront) * t;
    const fBack = rootBack + (tipBack - rootBack) * t;
    if (F < fBack || F > fFront) return null;
    return col(t, X, F, Z, fFront, fBack);
  };
}

/** Vertical fin: chord lerps from root (zBottom) to tip (zTop), thin in X. */
function finPrim(
  rootFront: number,
  rootBack: number,
  tipFront: number,
  tipBack: number,
  zBottom: number,
  zTop: number,
  halfThickX: number,
  col: (tZ: number, F: number, Z: number) => string
): Prim {
  return (X, F, Z) => {
    if (Math.abs(X) > halfThickX || Z < zBottom || Z > zTop) return null;
    const t = (Z - zBottom) / Math.max(1, zTop - zBottom);
    const fFront = rootFront + (tipFront - rootFront) * t;
    const fBack = rootBack + (tipBack - rootBack) * t;
    if (F < fBack || F > fFront) return null;
    return col(t, F, Z);
  };
}

function canopyCol(p: AircraftPalette): (X: number, F: number, Z: number) => string {
  return (_X, _F, Z) => (Z >= 3.4 ? p.canopyHighlight : Z >= 1.6 ? p.canopyMain : p.canopyDark);
}

function interceptorShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Flat delta wing (reference 5): one triangle from nose sides to squared rear tips.
  s.add(wingPrim(26, 2, 14, -20, -6, -22, 0, 1.1, (t, _X, F, _Z, fFront) => {
    if (t > 0.78) return p.hullLight;
    if (F >= fFront - 1.6 && t > 0.15) return p.accentOrange;
    return p.hullMid;
  }));
  s.ell(0, 2, 0, 3.2, 24, 2.6, p.hullMid);
  s.ell(0, 22, 0, 2.2, 9, 1.8, p.hullLight);
  s.box(-0.7, 0.7, 26, 31, -0.7, 0.7, p.hullDark); // nose spike
  s.box(-1, 1, -14, 10, 2.2, 3.2, p.hullLight); // spine
  s.ell(0, 14, 2.2, 1.9, 5, 1.8, canopyCol(p));
  // Small canted rear fins with red tips.
  s.box(4.2, 5.4, -21, -11, 0.8, 5.5, p.hullDark, true);
  s.box(4.2, 5.4, -13, -11, 4.2, 5.5, p.accentRed, true);
  // Single central engine.
  s.ell(0, -21, 0, 2.4, 2.2, 2.0, p.engineDark);
  s.cylF(0, 0, 1.5, -23, -20, p.engineRim);
  return s.shape();
}

function strikerShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  s.add(wingPrim(24, 3, 2, -14, -4, -15, 0, 1.0, (t, _X, F, _Z, fFront) => {
    if (F >= fFront - 1.4 && t > 0.1) return p.accentOrange;
    return t > 0.8 ? p.hullLight : p.hullMid;
  }));
  s.ell(0, 4, 0, 3.6, 22, 3.0, p.hullMid);
  s.ell(0, 20, 0, 2.2, 8, 1.9, p.hullLight);
  s.box(-0.6, 0.6, 26, 30, -0.6, 0.6, p.hullDark);
  s.ell(0, 15, 2.4, 2.0, 5.5, 2.0, canopyCol(p));
  // Twin engine nacelles (reference 1): big side cylinders with dark intakes.
  s.cylF(13, 0, 4.6, -26, 6, (_X, F, Z) => (F > 4.5 ? p.engineDark : Z > 3 ? p.hullLight : p.hullMid), true);
  s.cylF(13, 0, 3.4, 5, 7, p.engineDark, true);
  s.cylF(13, 0, 1.2, 6, 8.5, p.engineRim, true);
  s.cylF(13, 0, 3.2, -28, -25, p.engineDark, true);
  // Wingtip gun barrels, long and thin, pointing forward from the tips.
  s.cylF(23, 0.5, 0.95, -2, 17, p.hullDark, true);
  s.cylF(23, 0.5, 1.25, 16, 18.5, p.accentOrange, true);
  // Gatling pod under the nose.
  s.cylF(0, -3.2, 1.7, 8, 20, p.hullDark);
  s.cylF(0, -3.2, 1.0, 19, 22, p.engineRim);
  // Low rear tailplane with accent tips.
  s.add(wingPrim(11, 3, -16, -21, -19, -23, 0, 0.8, (t) => (t > 0.75 ? p.accentRed : p.hullDark)));
  return s.shape();
}

function laserGunnerShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  s.add(wingPrim(17, 3, -2, -12, -6, -13, 0, 1.0, (t) => (t > 0.8 ? p.accentRed : p.hullMid)));
  s.ell(0, 2, 0, 4.4, 17, 3.6, p.hullMid);
  s.ell(0, 15, 0, 3.2, 7, 2.8, p.hullLight);
  s.box(-2.6, 2.6, 19, 21.5, -2.2, 2.2, p.hullDark);
  // Giant sail fin (reference 2): tall, swept back, the kind's silhouette signature.
  s.add(finPrim(-4, -16, -11, -17, 2, 11.5, 1.3, (_t, F, Z) => {
    if (F < -13.5) return p.accentRed;
    if (Z > 10) return p.hullLight;
    return p.hullMid;
  }));
  s.box(-1.6, 1.6, -16, -11, 10.6, 11.6, p.accentOrange);
  // Capacitor pods on both flanks; front faces glow (emissive accent).
  s.cylF(8.5, 0.5, 3.2, -14, 12, (_X, F) => (F > 9.5 ? p.accentRed : p.hullDark), true);
  s.cylF(8.5, 0.5, 2.2, -16, -13, p.engineDark, true);
  // Twin emitter barrels flanking a central sensor lens.
  s.cylF(2.2, 0, 1.1, 18, 25, p.hullDark, true);
  s.cylF(2.2, 0, 1.4, 24, 26, p.canopyMain, true);
  s.ell(0, 20, 0, 1.7, 2.2, 1.7, p.canopyMain);
  s.box(-1.3, 1.3, 21, 22, -1.3, 1.3, p.canopyHighlight);
  s.ell(0, 10, 3, 2.2, 4.5, 1.8, canopyCol(p));
  // Single central engine at the tail.
  s.cylF(0, 0, 2.6, -18, -13, p.engineDark);
  s.cylF(0, 0, 1.6, -19.5, -17, p.engineRim);
  return s.shape();
}

function lancerShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  s.add(wingPrim(30, 6, 6, -10, 0, -11, 0, 1.4, (t, _X, F, _Z, fFront) => {
    if (t > 0.85) return p.accentRed;
    if (F >= fFront - 1.8 && t > 0.1) return p.hullLight;
    return p.hullMid;
  }));
  s.ell(0, 2, 0, 6.5, 20, 4.2, p.hullMid);
  s.ell(0, 20, 0, 5, 7, 3.6, p.hullMid);
  s.box(-3.5, 3.5, 24, 26, -2.4, 2.4, p.hullDark);
  s.ell(0, 16, 3.4, 3.4, 5.5, 2.2, canopyCol(p));
  // Twin mega engine cylinders (reference 3), banded, high on the flanks.
  s.cylF(14, 3.5, 6.2, -28, 10, (_X, F, Z) => {
    if (F < -24) return p.engineDark;
    if (Math.round(F) % 9 === 0) return p.hullDark;
    return Z > 7 ? p.hullLight : p.hullMid;
  }, true);
  s.cylF(14, 3.5, 4.6, 9, 12, p.engineDark, true);
  s.cylF(14, 3.5, 1.6, 11, 13, p.engineRim, true);
  // Dorsal launcher turret with four tubes (salvo battery made visible).
  s.box(-5, 5, -2, 10, 5.5, 9.5, p.hullDark);
  s.cylF(2.2, 7.5, 1.5, 8, 17, p.engineDark, true);
  s.cylF(2.2, 7.5, 1.7, 16, 18, p.accentOrange, true);
  // Underwing missile pods with light tips, two per side reading as one block.
  s.box(12, 20, -8, -1, -6.5, -3.2, p.hullDark, true);
  s.box(12, 20, -1, 2, -6, -3.8, p.accentRed, true);
  s.box(15, 16.5, -8, 2, -6.8, -3, p.accentOrange, true);
  // Winglets and belly keel.
  s.box(27, 30, -11, -7, 0, 2.6, p.hullDark, true);
  s.box(-2, 2, -16, 10, -5, -3.2, p.hullDark);
  return s.shape();
}

function aegisShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Hex shield panels (reference 4): vertical plates in the F-Z plane at each flank.
  const panel: Prim = (X, F, Z) => {
    const u = Math.abs(X);
    if (u < 15.4 || u > 18.6) return null;
    if (Math.abs(F) > 12.5 || Math.abs(Z) > 10.5) return null;
    if (Math.abs(F) + Math.abs(Z) > 19) return null; // corner cuts -> hexagon
    const edge = Math.abs(F) > 10.8 || Math.abs(Z) > 9.2 || Math.abs(F) + Math.abs(Z) > 17.4;
    if (edge) return p.accentRed;
    if (Math.abs(Z) < 1 || Math.abs(F) < 1) return p.hullMid; // cross struts
    return p.hullDark;
  };
  s.add(panel);
  s.box(5, 16, -1.8, 1.8, -1, 1, p.hullDark, true); // panel struts to hull
  s.ell(0, 2, 0, 6, 13, 5, p.hullMid);
  s.ell(0, 12, 0, 4, 6, 3.4, p.hullLight);
  s.box(-2, 2, 16, 18, -1.6, 1.6, p.canopyMain); // face sensor
  s.ell(0, 8, 4.2, 2.6, 4.5, 2.0, canopyCol(p));
  s.box(-1, 1, -12, -6, 4, 8, p.hullDark);
  s.box(-1.4, 1.4, -11, -7, 7.4, 8.4, p.accentRed);
  s.cylF(4.5, 0, 2.6, -16, -9, p.engineDark, true);
  s.cylF(4.5, 0, 1.7, -17.5, -15, p.engineRim, true);
  return s.shape();
}

function warderShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  s.add(wingPrim(19, 6, 4, -8, 1, -9, 0, 1.6, (t) => (t > 0.8 ? p.accentRed : p.hullDark)));
  // Squat armored block hull.
  s.box(-7, 7, -14, 14, -4.5, 4.5, (_X, _F, Z) => (Z > 3 ? p.hullMid : p.hullDark));
  s.box(-6, 6, 14, 19, -4, 4, p.hullMid);
  // Frontal slab plate: bright steel face, cyan emissive edge band (signature).
  s.box(-8.5, 8.5, 18, 21, -5.5, 5.5, (X, _F, Z) =>
    Math.abs(X) > 6.5 || Math.abs(Z) > 4 ? p.accentRed : p.hullLight
  );
  s.box(-1.6, 1.6, 20.8, 21.6, -1.2, 1.2, p.canopyMain); // sensor eye in the slab
  // Shoulder turrets with forward barrels.
  s.box(6, 10, 8, 16, 4, 8, p.hullDark, true);
  s.cylF(8, 6, 1.1, 15, 23, p.hullDark, true);
  s.cylF(8, 6, 1.3, 22, 24, p.accentRed, true);
  // Dorsal block with vent slats and side skirts.
  s.box(-4, 4, -10, 4, 4.5, 7.5, p.hullMid);
  s.box(-4.2, 4.2, -8, -6, 4.8, 7.2, p.hullDark);
  s.box(7, 9, -12, 10, -4.5, -1, p.hullMid, true);
  // Rear plate and twin engines.
  s.box(-7, 7, -15, -13, -4, 4, p.hullDark);
  s.cylF(4, 0, 2.8, -18, -13, p.engineDark, true);
  s.cylF(4, 0, 1.8, -19, -17, p.engineRim, true);
  return s.shape();
}

function droneShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Four fan pods at the corners (two mirrored pairs), center eye core, no wings.
  s.cylZ(7, 4.5, 3.2, -2, 2, p.hullDark, true);
  s.cylZ(7, -4.5, 3.2, -2, 2, p.hullDark, true);
  s.cylZ(7, 4.5, 2.2, 1.8, 2.6, p.engineDark, true);
  s.cylZ(7, -4.5, 2.2, 1.8, 2.6, p.engineDark, true);
  s.cylZ(7, 4.5, 1.1, 2.4, 3.2, p.accentRed, true);
  s.cylZ(7, -4.5, 1.1, 2.4, 3.2, p.accentRed, true);
  s.ell(0, 0, 0, 3.4, 5, 3, p.hullMid);
  s.ell(0, 4.5, -1, 1.8, 1.6, 1.8, p.canopyMain); // eye sensor, emissive
  s.box(-0.6, 0.6, -8, -4, 2, 5, p.hullDark);
  s.cylZ(0, 3, 1.1, -4, -1, p.engineRim); // underside gun nub
  s.box(-2.4, 2.4, -5, -3, -2.8, -1.4, p.hullLight);
  return s.shape();
}

function gunshipShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Wide flat wing, shorter chord than the lancer: stocky bruiser, not artillery.
  s.add(wingPrim(31, 8, 6, -8, 2, -9, 0, 1.5, (t, _X, F, _Z, fFront) => {
    if (t > 0.85) return p.accentRed;
    if (F >= fFront - 1.6 && t > 0.1) return p.hullLight;
    if (Math.round(F) % 9 === 0) return p.hullDark;
    return p.hullMid;
  }));
  s.ell(0, 0, 0, 9, 19, 3.8, p.hullMid);
  // Blunt slab nose with hazard edge band.
  s.box(-7, 7, 17, 23, -3, 3, (X) => (Math.abs(X) > 5.5 ? p.accentOrange : p.hullLight));
  s.ell(0, 13, 3, 4.5, 5, 1.8, canopyCol(p));
  // Quad engine cylinders in two side pairs (outer pair larger).
  s.cylF(19, 2.5, 3.4, -20, 6, (_X, F, Z) => (F < -16 ? p.engineDark : Z > 4.5 ? p.hullLight : p.hullMid), true);
  s.cylF(19, 2.5, 2.4, 5, 7, p.engineDark, true);
  s.cylF(19, 2.5, 1.2, 6, 8, p.engineRim, true);
  s.cylF(8, 3.5, 3.0, -18, 4, (_X, F, Z) => (F < -14 ? p.engineDark : Z > 5 ? p.hullLight : p.hullMid), true);
  s.cylF(8, 3.5, 2.1, 3, 5, p.engineDark, true);
  // Dorsal twin-cannon turret (reference 3): the fan battery made visible.
  s.box(-6, 6, -4, 6, 4, 7, p.hullDark);
  s.ell(0, 1, 7, 4.5, 5, 2, p.hullMid);
  s.cylF(2.2, 8, 1.3, 6, 22, p.hullDark, true);
  s.cylF(2.2, 8, 1.6, 20, 23, p.accentOrange, true);
  // Underwing pods with light tips and rear deck.
  s.box(14, 23, -7, 0, -6, -3, p.hullDark, true);
  s.box(14, 23, 0, 2.5, -5.6, -3.6, p.accentRed, true);
  s.box(-8, 8, -18, -10, 3, 5.5, p.hullDark);
  // Angled tail fins and a belly turret nub.
  s.box(16, 20, -14, -8, 1, 6, p.hullDark, true);
  s.box(16, 20, -14, -8, 5, 6.2, p.accentRed, true);
  s.cylZ(0, 6, 2.5, -6, -3, p.hullDark);
  return s.shape();
}

function weaverShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Crescent wing: tips swept aft and narrow.
  s.add(wingPrim(27, 3, 8, -10, -8, -16, 0, 0.9, (t, _X, F, _Z, fFront) => {
    if (F >= fFront - 1.4 && t > 0.2) return p.accentRed;
    return t > 0.85 ? p.accentOrange : p.hullMid;
  }));
  s.ell(0, 2, 0, 4, 13, 2.8, p.hullMid);
  s.ell(0, 13, 0, 2.6, 6, 2, p.hullLight);
  // Twin ring engines on the flanks: thick ducts with dark intakes and hubs.
  s.cylF(13, 0, 5.2, -12, 6, (_X, F) => (F > 4 ? p.hullDark : p.hullMid), true);
  s.cylF(13, 0, 3.6, 5, 7, p.engineDark, true);
  s.cylF(13, 0, 1.4, 6, 8, p.engineRim, true);
  s.cylF(13, 0, 3.4, -14, -11, p.engineDark, true);
  // Rotor discs capping each ring.
  s.cylZ(13, 1, 3.8, 5.2, 6.1, p.hullDark, true);
  // Sensor eyes under the nose instead of a canopy.
  s.ell(2.8, 12, -1.5, 1.4, 2, 1.4, p.canopyMain, true);
  s.ell(0, 8, 2.6, 1.8, 3, 1.4, canopyCol(p));
  // Swept twin tail fins with teal tips, central rear engine.
  s.box(4, 5, -12, -6, 1, 6, p.hullDark, true);
  s.box(4, 5, -8, -6, 5, 6.2, p.accentRed, true);
  s.cylF(0, 0, 2.2, -14, -10, p.engineDark);
  return s.shape();
}

function bulwarkShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  s.add(wingPrim(30, 7, 8, -12, 0, -13, 0, 1.8, (t, _X, F, _Z, fFront) => {
    if (t > 0.85) return p.accentRed;
    if (F >= fFront - 2 && t > 0.1) return p.hullLight;
    return p.hullDark;
  }));
  s.ell(0, 0, 0, 8, 22, 5, p.hullMid);
  // Grand frontal slab like the warder, scaled up: the boss reads as a wall.
  s.box(-7.5, 7.5, 19, 23, -5, 5, (X, _F, Z) =>
    Math.abs(X) > 5.8 || Math.abs(Z) > 3.4 ? p.accentRed : p.hullLight
  );
  s.box(-6, 6, 15, 19, -4.2, 4.2, p.hullDark);
  s.ell(0, 14, 4.6, 3, 6, 2, canopyCol(p));
  // Mega engine cylinders (reference 3) with intake hubs.
  s.cylF(15, 3, 7, -29, 10, (_X, F, Z) => {
    if (F < -25) return p.engineDark;
    if (Math.round(F) % 9 === 0) return p.hullShadow;
    return Z > 7.5 ? p.hullLight : p.hullMid;
  }, true);
  s.cylF(15, 3, 5.2, 9, 12, p.engineDark, true);
  s.cylF(15, 3, 1.9, 11, 13.5, p.engineRim, true);
  s.cylF(15, 3, 5.4, -31, -28, p.engineDark, true);
  // Dorsal turret dome with twin barrels.
  s.cylZ(0, -2, 5.5, 5, 9, p.hullDark);
  s.ell(0, -2, 8.6, 4.2, 4.2, 2.2, p.hullMid);
  s.cylF(2, 8, 1.4, 6, 20, p.hullDark, true);
  s.cylF(2, 8, 1.7, 19, 21, p.accentRed, true);
  // Shoulder blocks and underwing pods with light tips.
  s.box(8, 13, 10, 20, 4, 8, p.hullMid, true);
  s.box(13, 21, -9, -2, -6.5, -3.2, p.hullDark, true);
  s.box(13, 21, -2, 1, -6, -3.8, p.accentOrange, true);
  return s.shape();
}

function specterShape(p: AircraftPalette): Shape {
  const s = new Sculpt();
  // Crescent delta: tips swept far aft and narrow, unlike the interceptor triangle.
  s.add(wingPrim(28, 2, 12, -18, -15, -24, 0, 0.9, (t, _X, F, _Z, fFront) => {
    if (F >= fFront - 1.4 && t > 0.2) return p.accentRed;
    return t > 0.85 ? p.hullLight : p.hullMid;
  }));
  s.ell(0, 4, 0, 3.0, 24, 2.4, p.hullMid);
  s.ell(0, 24, 0, 1.8, 7, 1.5, p.hullLight);
  s.box(-0.6, 0.6, 28, 31.4, -0.6, 0.6, p.hullDark);
  s.ell(0, 16, 2.0, 1.7, 4.5, 1.6, canopyCol(p));
  // Tall canted rear fins and a ventral fin: reads as a claw from behind.
  s.box(5, 6, -20, -12, 1, 8, p.hullDark, true);
  s.box(5, 6, -14, -12, 6.8, 8.2, p.accentRed, true);
  s.box(-1, 1, -16, -8, -7, -2, p.hullDark);
  s.cylF(0, 0, 2.0, -24, -19, p.engineDark);
  s.cylF(0, 0, 1.3, -25.5, -23, p.engineRim);
  // Wingtip sensor pods, emissive.
  s.ell(26, -19, 0, 1.6, 3, 1.4, p.canopyMain, true);
  return s.shape();
}

export interface EnemyVisualDef {
  shape: Shape;
  palette: AircraftPalette;
  /** Palette hexes written emissive (ignore scene lighting). */
  emissive: readonly string[];
  flames: FlameConfig | false;
  flameLevel: number;
  bufSize?: number;
}

export const ENEMY_VISUALS: Record<EnemyKindId, EnemyVisualDef> = {
  interceptor: {
    shape: interceptorShape(ENEMY_PALETTE),
    palette: ENEMY_PALETTE,
    emissive: [],
    flames: { xs: [0], tailF: -24, vz: 0 },
    flameLevel: 1,
  },
  striker: {
    shape: strikerShape(STRIKER_PALETTE),
    palette: STRIKER_PALETTE,
    emissive: [],
    flames: { xs: [-13, 13], tailF: -29, vz: 0 },
    flameLevel: 1,
  },
  laser_gunner: {
    shape: laserGunnerShape(LASER_GUNNER_PALETTE),
    palette: LASER_GUNNER_PALETTE,
    emissive: [LASER_GUNNER_PALETTE.canopyMain, LASER_GUNNER_PALETTE.canopyHighlight, LASER_GUNNER_PALETTE.accentRed],
    flames: { xs: [0], tailF: -20, vz: 0 },
    flameLevel: 1,
  },
  lancer: {
    shape: lancerShape(LANCER_PALETTE),
    palette: LANCER_PALETTE,
    emissive: [LANCER_PALETTE.accentOrange],
    flames: { xs: [-14, 14], tailF: -29, vz: 3.5 },
    flameLevel: 1,
    bufSize: 384,
  },
  aegis: {
    shape: aegisShape(AEGIS_PALETTE),
    palette: AEGIS_PALETTE,
    emissive: [AEGIS_PALETTE.accentRed, AEGIS_PALETTE.canopyMain],
    flames: { xs: [-4.5, 4.5], tailF: -18, vz: 0 },
    flameLevel: 1,
    bufSize: 384,
  },
  warder: {
    shape: warderShape(WARDER_PALETTE),
    palette: WARDER_PALETTE,
    emissive: [WARDER_PALETTE.accentRed],
    flames: { xs: [-4, 4], tailF: -20, vz: 0 },
    flameLevel: 1,
  },
  drone: {
    shape: droneShape(DRONE_PALETTE),
    palette: DRONE_PALETTE,
    emissive: [DRONE_PALETTE.canopyMain, DRONE_PALETTE.canopyHighlight],
    flames: false,
    flameLevel: 0,
  },
  gunship: {
    shape: gunshipShape(GUNSHIP_PALETTE),
    palette: GUNSHIP_PALETTE,
    emissive: [GUNSHIP_PALETTE.accentOrange],
    flames: { xs: [-19, -8, 8, 19], tailF: -21, vz: 3 },
    flameLevel: 1,
    bufSize: 384,
  },
  weaver: {
    shape: weaverShape(WEAVER_PALETTE),
    palette: WEAVER_PALETTE,
    emissive: [WEAVER_PALETTE.canopyMain],
    flames: { xs: [-13, 0, 13], tailF: -15, vz: 0 },
    flameLevel: 1,
  },
};

/** Bosses with bespoke silhouettes. Carrier and Iron Man keep their own models. */
export const BOSS_VISUALS: Partial<Record<BossId, EnemyVisualDef>> = {
  bulwark: {
    shape: bulwarkShape(BOSS_PALETTE),
    palette: BOSS_PALETTE,
    emissive: [BOSS_PALETTE.accentRed],
    flames: { xs: [-15, 15], tailF: -31, vz: 3 },
    flameLevel: 1,
    bufSize: 512,
  },
  specter: {
    shape: specterShape(BOSS_PALETTE),
    palette: BOSS_PALETTE,
    emissive: [BOSS_PALETTE.canopyMain],
    flames: { xs: [0], tailF: -26, vz: 0 },
    flameLevel: 1,
    bufSize: 384,
  },
};

export function createEnemyAtlas(kind: EnemyKindId): GeneratedSpriteAtlas {
  const def = ENEMY_VISUALS[kind];
  return makeVoxelAtlas(`enemy-${kind}-v2`, def.shape, { emissive: new Set(def.emissive) });
}

export function createBossEnemyAtlas(bossId: BossId): GeneratedSpriteAtlas | null {
  const def = BOSS_VISUALS[bossId];
  if (!def) return null;
  return makeVoxelAtlas(`boss-${bossId}-v2`, def.shape, { emissive: new Set(def.emissive) });
}
