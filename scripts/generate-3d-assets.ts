import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type BodyMorphKey = 'slim' | 'regular' | 'curvy' | 'plus_size';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface MeshBuildInput {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  materialIndex: number;
  morphTargets?: Array<{
    name: string;
    positions: Float32Array;
    normals: Float32Array;
  }>;
}

interface MaterialDef {
  name: string;
  baseColorFactor: [number, number, number, number];
  metallicFactor: number;
  roughnessFactor: number;
  doubleSided?: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function gauss(x: number, center: number, width: number): number {
  const d = (x - center) / width;
  return Math.exp(-d * d);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export interface BodyShapeParams {
  hipScaleX: number;
  hipScaleZ: number;
  waistScale: number;
  bustProj: number;
  bustWidth: number;
  shoulderScale: number;
  limbScale: number;
  abdomenCurve: number;
  gluteProj: number;
}

export const BODY_PARAMS: Record<BodyMorphKey, BodyShapeParams> = {
  slim: {
    hipScaleX: 0.91,
    hipScaleZ: 0.90,
    waistScale: 0.89,
    bustProj: 0.86,
    bustWidth: 0.92,
    shoulderScale: 0.95,
    limbScale: 0.90,
    abdomenCurve: 0.65,
    gluteProj: 0.88,
  },
  regular: {
    hipScaleX: 1.0,
    hipScaleZ: 1.0,
    waistScale: 1.0,
    bustProj: 1.0,
    bustWidth: 1.0,
    shoulderScale: 1.0,
    limbScale: 1.0,
    abdomenCurve: 1.0,
    gluteProj: 1.0,
  },
  curvy: {
    hipScaleX: 1.11,
    hipScaleZ: 1.13,
    waistScale: 0.94,
    bustProj: 1.24,
    bustWidth: 1.06,
    shoulderScale: 1.01,
    limbScale: 1.08,
    abdomenCurve: 1.05,
    gluteProj: 1.22,
  },
  plus_size: {
    hipScaleX: 1.23,
    hipScaleZ: 1.24,
    waistScale: 1.27,
    bustProj: 1.35,
    bustWidth: 1.16,
    shoulderScale: 1.09,
    limbScale: 1.19,
    abdomenCurve: 1.60,
    gluteProj: 1.28,
  },
};

const N_TORSO = 64;
const N_HALF = N_TORSO / 2; // 32
const N_SADDLE = 6;
const N_LEG = N_HALF + N_SADDLE; // 38
const R_TORSO = 76;
const R_LEG = 52;

/**
 * Angle convention across the entire unified coordinate system:
 * phi = 0      -> Front midline (+Z)
 * phi = PI/2   -> Right side (+X)
 * phi = PI     -> Back midline (-Z)
 * phi = 3PI/2  -> Left side (-X)
 */
export function torsoRingY(rFrac: number, phi: number): number {
  const baseY = lerp(0.790, 1.706, rFrac);
  // Gentle curved bifurcation floor so pelvic seam follows inguinal & gluteal fold lines naturally
  const lateralRise = 0.016 * Math.pow(Math.abs(Math.sin(phi)), 1.6);
  const backRise = 0.008 * Math.pow(Math.max(0, -Math.cos(phi)), 2.0);
  const blendOut = smoothstep(0.18, 0.0, rFrac);
  return baseY + (lateralRise + backRise) * blendOut;
}

/**
 * Evaluates a smooth continuous point on the torso, pelvis, bust, neck, and mannequin head.
 */
export function evaluateTorsoPoint(y: number, phi: number, morph: BodyMorphKey): Vec3 {
  const p = BODY_PARAMS[morph];
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);

  // Smooth anatomical profile [y, rx, rz, zOffset] without abrupt lower-hip shelf
  const stations: Array<[number, number, number, number]> = [
    [0.775, 0.157, 0.087, -0.004], // pelvic floor / upper thigh join
    [0.825, 0.163, 0.097, -0.006], // trochanter / lower hip
    [0.885, 0.165, 0.104, -0.007], // full hip / gluteal apex
    [0.960, 0.146, 0.095, 0.002],  // upper iliac crest
    [1.060, 0.110, 0.079, 0.007],  // natural waist
    [1.160, 0.129, 0.089, 0.004],  // underbust ribcage
    [1.250, 0.141, 0.095, 0.005],  // mid bust ribcage
    [1.340, 0.146, 0.091, 0.002],  // upper chest
    [1.396, 0.156, 0.072, -0.005], // smooth sculpted shoulder line (tucks cleanly into deltoid)
    [1.448, 0.080, 0.055, -0.003], // trapezius / base of neck
    [1.485, 0.048, 0.048, 0.000],  // mid neck
    [1.522, 0.046, 0.047, 0.002],  // upper neck
    [1.545, 0.056, 0.068, 0.011],  // jawline / chin
    [1.592, 0.071, 0.088, 0.007],  // cheekbones
    [1.642, 0.074, 0.091, 0.002],  // brow / cranium mid
    [1.686, 0.054, 0.066, -0.002], // upper cranium
    [1.706, 0.002, 0.002, -0.003], // crown apex
  ];

  let idx = 0;
  while (idx < stations.length - 2 && y > stations[idx + 1][0]) {
    idx++;
  }
  const s0 = stations[idx];
  const s1 = stations[Math.min(idx + 1, stations.length - 1)];
  const rawT = s1[0] === s0[0] ? 0 : clamp((y - s0[0]) / (s1[0] - s0[0]), 0, 1);
  const t = rawT * rawT * (3 - 2 * rawT);

  let rx = lerp(s0[1], s1[1], t);
  let rz = lerp(s0[2], s1[2], t);
  const zOff = lerp(s0[3], s1[3], t);

  // Broad overlapping anatomical zones so waist-to-hip-to-thigh transitions smoothly
  const hipMask = gauss(y, 0.875, 0.145);
  const waistMask = gauss(y, 1.06, 0.085);
  const chestMask = gauss(y, 1.26, 0.11);
  const shoulderMask = gauss(y, 1.40, 0.06);

  rx *=
    1 +
    (p.hipScaleX - 1) * hipMask +
    (p.waistScale - 1) * waistMask +
    (p.bustWidth - 1) * chestMask +
    (p.shoulderScale - 1) * shoulderMask;
  rz *=
    1 +
    (p.hipScaleZ - 1) * hipMask +
    (p.waistScale - 1) * waistMask +
    (p.bustWidth - 1) * 0.45 * chestMask;

  // Lower pelvis transition into figure-8 thighs (gentle anterior groin & gluteal fold)
  const pelvisPinchMask = smoothstep(0.91, 0.785, y);
  const frontPinch = Math.exp(-Math.pow(wrapAngleDiff(phi, 0) / 0.34, 2));
  const backPinch = Math.exp(-Math.pow(wrapAngleDiff(phi, Math.PI) / 0.34, 2));
  const groinContourZ = 0.015 * pelvisPinchMask * frontPinch;
  const gluteFoldZ = 0.014 * pelvisPinchMask * backPinch;

  // Rounded bilateral gluteal volume (-Z around y ≈ 0.88m) tapering smoothly into upper thigh
  const backDiff = wrapAngleDiff(phi, Math.PI);
  const gluteY = gauss(y, 0.880, 0.085) * smoothstep(0.74, 0.84, y);
  const gluteLobes = Math.exp(-Math.pow((Math.abs(backDiff) - 0.39) / 0.40, 2));
  const gluteBulge = 0.036 * p.gluteProj * gluteY * gluteLobes * smoothstep(1.22, 0.14, Math.abs(backDiff));

  // Subtle lumbar & gluteal cleft furrow
  const spineY = smoothstep(0.81, 0.96, y) * smoothstep(1.42, 1.30, y);
  const cleftY = gauss(y, 0.87, 0.068);
  const backFurrow =
    (0.012 * spineY + 0.012 * cleftY * p.gluteProj) * Math.exp(-Math.pow(backDiff / 0.21, 2));

  // Gentle lower abdomen curve (+Z around y ≈ 0.955m)
  const frontDiff = wrapAngleDiff(phi, 0);
  const bellyMask = gauss(y, 0.95, 0.09) * Math.exp(-Math.pow(frontDiff / 0.68, 2));
  const bellyBulge = 0.011 * p.abdomenCurve * bellyMask;

  // Sculpted female bust (+Z around y ≈ 1.248m, phi ≈ ±0.44 rad)
  const bustVert = gauss(y, 1.248, 0.056) * smoothstep(1.155, 1.20, y) * smoothstep(1.375, 1.29, y);
  const rightBreast = Math.exp(-Math.pow(wrapAngleDiff(phi, 0.44) / 0.34, 2));
  const leftBreast = Math.exp(-Math.pow(wrapAngleDiff(phi, -0.44) / 0.34, 2));
  const bustBulge = 0.054 * p.bustProj * bustVert * (leftBreast + rightBreast);
  const sternumDip = 0.008 * bustVert * Math.exp(-Math.pow(frontDiff / 0.14, 2));

  // Subtle mannequin facial contour
  const faceMask = gauss(y, 1.59, 0.032) * Math.exp(-Math.pow(frontDiff / 0.22, 2));
  const faceRidge = 0.009 * faceMask;

  let x = rx * sinP;
  let z = rz * cosP + zOff;

  if (cosP >= 0) {
    z += bellyBulge + bustBulge - sternumDip + faceRidge - groinContourZ;
  } else {
    z -= gluteBulge - backFurrow - gluteFoldZ;
  }
  x += sinP * (0.008 * p.bustProj * bustVert * (leftBreast + rightBreast));

  return { x, y, z };
}

/**
 * Perineal saddle bridge vertices connecting front (phi=0) to back (phi=PI) at x=0.
 */
function evaluateSaddleVertex(b: number, morph: BodyMorphKey): Vec3 {
  const t = b / N_SADDLE;
  const frontPt = evaluateTorsoPoint(torsoRingY(0, 0), 0, morph);
  const backPt = evaluateTorsoPoint(torsoRingY(0, Math.PI), Math.PI, morph);
  const archDip = 0.017 * Math.sin(t * Math.PI);
  return {
    x: 0,
    y: lerp(frontPt.y, backPt.y, t) - archDip,
    z: lerp(frontPt.z, backPt.z, t),
  };
}

/**
 * Evaluates a point along a single anatomical leg from bifurcation (u = 1) down to sole (u = 0).
 */
export function evaluateLegRingVertex(
  side: -1 | 1,
  u: number,
  s: number,
  morph: BodyMorphKey,
): Vec3 {
  const p = BODY_PARAMS[morph];

  let topPt: Vec3;
  if (s <= N_HALF) {
    const k = side > 0 ? s : (N_HALF + s) % N_TORSO;
    const phi = (k / N_TORSO) * Math.PI * 2;
    topPt = evaluateTorsoPoint(torsoRingY(0, phi), phi, morph);
  } else {
    const b = side > 0 ? N_SADDLE - (s - N_HALF) : s - N_HALF;
    topPt = evaluateSaddleVertex(b, morph);
  }

  const flatY = lerp(0.044, 0.788, u);
  const rimBlend = smoothstep(0.82, 1.0, u);
  const y = lerp(flatY, topPt.y, rimBlend);

  const hipCenterX = side * (0.088 * p.hipScaleX);
  const kneeCenterX = side * (0.072 * (0.55 + 0.45 * p.hipScaleX));
  const ankleCenterX = side * 0.068;

  const cx =
    u > 0.52
      ? lerp(kneeCenterX, hipCenterX, smoothstep(0.52, 0.96, u))
      : lerp(ankleCenterX, kneeCenterX, smoothstep(0.06, 0.52, u));

  const thighForwardZ = 0.008 * gauss(u, 0.72, 0.14);
  const kneeZ = 0.005 * gauss(u, 0.52, 0.08);
  const calfBackZ = -0.015 * gauss(u, 0.33, 0.12);
  const cz = thighForwardZ + kneeZ + calfBackZ;

  let legAngle: number;
  if (s <= N_HALF) {
    const frac = s / N_HALF;
    legAngle = side > 0 ? frac * Math.PI : Math.PI + frac * Math.PI;
  } else {
    const frac = (s - N_HALF) / N_SADDLE;
    legAngle = side > 0 ? Math.PI + frac * Math.PI : frac * Math.PI;
  }

  const sinA = Math.sin(legAngle);
  const cosA = Math.cos(legAngle);

  const limbWidthFactor = 0.35 + 0.65 * p.limbScale;
  let rx = 0.033;
  let rz = 0.036;
  let footZOffset = 0;

  if (u <= 0.085) {
    const ankleFactor = smoothstep(0.0, 0.085, u);
    const footT = 1 - ankleFactor;
    const toeContour = cosA > 0 ? Math.pow(cosA, 0.85) : 0;
    const heelContour = cosA < 0 ? Math.pow(-cosA, 0.9) : 0;
    const widthProfile = 0.031 + 0.011 * footT * (0.6 + 0.4 * Math.max(0, cosA));
    rx = widthProfile * (0.75 + 0.25 * p.limbScale);
    rz = lerp(0.034, 0.048, footT) * (0.75 + 0.25 * p.limbScale);
    footZOffset = footT * (0.082 * toeContour - 0.014 * heelContour);
  } else {
    const calf = 0.019 * gauss(u, 0.34, 0.115);
    const knee = 0.008 * gauss(u, 0.52, 0.065);
    const upperThigh = 0.043 * smoothstep(0.46, 0.98, u);
    const base = lerp(0.031, 0.041, smoothstep(0.08, 0.95, u));

    const innerSide = Math.max(0, -side * sinA);
    const innerClear = 0.008 * innerSide * gauss(u, 0.88, 0.10);

    rx = (base + calf * 0.78 + knee + upperThigh * 0.86) * limbWidthFactor - innerClear;
    rz = (base + calf * 1.02 + knee * 1.05 + upperThigh * 0.92) * limbWidthFactor;
  }

  const toeTurn = (1 - smoothstep(0.0, 0.16, u)) * side * 0.09;
  const rawX = rx * sinA;
  const rawZ = rz * cosA + footZOffset;
  const rotX = rawX * Math.cos(toeTurn) + rawZ * Math.sin(toeTurn);
  const rotZ = -rawX * Math.sin(toeTurn) + rawZ * Math.cos(toeTurn);

  const idealPt: Vec3 = {
    x: cx + rotX,
    y,
    z: cz + rotZ,
  };

  // Smooth long blend so outer trochanter-to-thigh curve has C1 continuity (no horizontal shelf)
  const bifBlend = smoothstep(0.76, 1.0, u);
  let blendedX = lerp(idealPt.x, topPt.x, bifBlend);
  const blendedZ = lerp(idealPt.z, topPt.z, bifBlend);

  if (u < 0.98) {
    const minMidlineGap = 0.012 * smoothstep(0.985, 0.88, u);
    if (side > 0 && blendedX < minMidlineGap) blendedX = minMidlineGap;
    if (side < 0 && blendedX > -minMidlineGap) blendedX = -minMidlineGap;
  }

  return { x: blendedX, y, z: blendedZ };
}

/**
 * Volume-preserving Taubin smoothing constrained strictly to a vertical band & optional symmetry locks.
 * Eliminates any geometric crease across the pelvic bifurcation seam while keeping volume & symmetry exact.
 */
function applyBandTaubinSmoothing(
  verts: Vec3[],
  tri: number[],
  weightMask: number[],
  midlineLocked: boolean[],
  iterations: number,
  lambda = 0.45,
  mu = -0.43,
) {
  const neighbors: Array<Set<number>> = Array.from({ length: verts.length }, () => new Set<number>());
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i], b = tri[i + 1], c = tri[i + 2];
    neighbors[a].add(b); neighbors[a].add(c);
    neighbors[b].add(a); neighbors[b].add(c);
    neighbors[c].add(a); neighbors[c].add(b);
  }

  const stepPass = (factor: number) => {
    const next: Vec3[] = verts.map((v) => ({ ...v }));
    for (let i = 0; i < verts.length; i++) {
      const w = weightMask[i];
      if (w <= 0 || neighbors[i].size === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (const nb of neighbors[i]) {
        ax += verts[nb].x;
        ay += verts[nb].y;
        az += verts[nb].z;
      }
      const n = neighbors[i].size;
      ax /= n; ay /= n; az /= n;
      const f = factor * w;
      next[i].x = midlineLocked[i] ? 0 : verts[i].x + (ax - verts[i].x) * f;
      next[i].y = verts[i].y + (ay - verts[i].y) * f;
      next[i].z = verts[i].z + (az - verts[i].z) * f;
    }
    for (let i = 0; i < verts.length; i++) {
      verts[i] = next[i];
    }
  };

  for (let it = 0; it < iterations; it++) {
    stepPass(lambda);
    stepPass(mu);
  }
}

interface GeneratedBodyGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  torsoRingStart: number[];
  saddleIdx: number[];
  verts: Vec3[];
}

function generateManifoldBodyForMorph(morph: BodyMorphKey): GeneratedBodyGeometry {
  const verts: Vec3[] = [];
  const uvs: [number, number][] = [];
  const midlineLocked: boolean[] = [];

  const torsoRingStart: number[] = [];
  for (let r = 0; r <= R_TORSO; r++) {
    const rFrac = r / R_TORSO;
    torsoRingStart.push(verts.length);
    for (let k = 0; k < N_TORSO; k++) {
      const phi = (k / N_TORSO) * Math.PI * 2;
      const y = torsoRingY(rFrac, phi);
      verts.push(evaluateTorsoPoint(y, phi, morph));
      uvs.push([k / N_TORSO, 0.45 + 0.55 * rFrac]);
      midlineLocked.push(k === 0 || k === N_HALF);
    }
  }

  const crownCenterIdx = verts.length;
  verts.push({ x: 0, y: 1.708, z: -0.003 });
  uvs.push([0.5, 1.0]);
  midlineLocked.push(true);

  const saddleIdx: number[] = [];
  for (let b = 1; b < N_SADDLE; b++) {
    saddleIdx.push(verts.length);
    verts.push(evaluateSaddleVertex(b, morph));
    uvs.push([0.5, 0.45]);
    midlineLocked.push(true);
  }

  const rightTopRing: number[] = [];
  for (let k = 0; k <= N_HALF; k++) rightTopRing.push(torsoRingStart[0] + k);
  for (let i = saddleIdx.length - 1; i >= 0; i--) rightTopRing.push(saddleIdx[i]);

  const leftTopRing: number[] = [];
  for (let k = N_HALF; k < N_TORSO; k++) leftTopRing.push(torsoRingStart[0] + k);
  leftTopRing.push(torsoRingStart[0] + 0);
  for (let i = 0; i < saddleIdx.length; i++) leftTopRing.push(saddleIdx[i]);

  const rightLegRings: number[][] = [rightTopRing];
  for (let rl = 1; rl <= R_LEG; rl++) {
    const u = 1 - rl / R_LEG;
    const rowIndices: number[] = [];
    for (let s = 0; s < N_LEG; s++) {
      rowIndices.push(verts.length);
      verts.push(evaluateLegRingVertex(1, u, s, morph));
      uvs.push([s / N_LEG, 0.45 * u]);
      midlineLocked.push(false);
    }
    rightLegRings.push(rowIndices);
  }
  const rightSoleIdx = verts.length;
  const rightSoleRing = rightLegRings[R_LEG];
  verts.push({
    x: rightSoleRing.reduce((acc, idx) => acc + verts[idx].x, 0) / N_LEG,
    y: 0.044,
    z: rightSoleRing.reduce((acc, idx) => acc + verts[idx].z, 0) / N_LEG,
  });
  uvs.push([0.5, 0]);
  midlineLocked.push(false);

  const leftLegRings: number[][] = [leftTopRing];
  for (let rl = 1; rl <= R_LEG; rl++) {
    const u = 1 - rl / R_LEG;
    const rowIndices: number[] = [];
    for (let s = 0; s < N_LEG; s++) {
      rowIndices.push(verts.length);
      verts.push(evaluateLegRingVertex(-1, u, s, morph));
      uvs.push([s / N_LEG, 0.45 * u]);
      midlineLocked.push(false);
    }
    leftLegRings.push(rowIndices);
  }
  const leftSoleIdx = verts.length;
  const leftSoleRing = leftLegRings[R_LEG];
  verts.push({
    x: leftSoleRing.reduce((acc, idx) => acc + verts[idx].x, 0) / N_LEG,
    y: 0.044,
    z: leftSoleRing.reduce((acc, idx) => acc + verts[idx].z, 0) / N_LEG,
  });
  uvs.push([0.5, 0]);
  midlineLocked.push(false);

  const tri: number[] = [];
  for (let r = 0; r < R_TORSO; r++) {
    const r0 = torsoRingStart[r];
    const r1 = torsoRingStart[r + 1];
    for (let k = 0; k < N_TORSO; k++) {
      const kNext = (k + 1) % N_TORSO;
      const a = r0 + k;
      const b = r0 + kNext;
      const c = r1 + k;
      const d = r1 + kNext;
      tri.push(a, b, d);
      tri.push(a, d, c);
    }
  }
  const topStart = torsoRingStart[R_TORSO];
  for (let k = 0; k < N_TORSO; k++) {
    const kNext = (k + 1) % N_TORSO;
    tri.push(crownCenterIdx, topStart + k, topStart + kNext);
  }

  for (const legRings of [rightLegRings, leftLegRings]) {
    for (let rl = 0; rl < R_LEG; rl++) {
      const topRow = legRings[rl];
      const botRow = legRings[rl + 1];
      for (let s = 0; s < N_LEG; s++) {
        const sNext = (s + 1) % N_LEG;
        const t0 = topRow[s];
        const t1 = topRow[sNext];
        const b0 = botRow[s];
        const b1 = botRow[sNext];
        tri.push(b0, b1, t1);
        tri.push(b0, t1, t0);
      }
    }
  }

  for (let s = 0; s < N_LEG; s++) {
    const sNext = (s + 1) % N_LEG;
    tri.push(rightSoleIdx, rightSoleRing[sNext], rightSoleRing[s]);
    tri.push(leftSoleIdx, leftSoleRing[sNext], leftSoleRing[s]);
  }

  // Smooth the pelvic bifurcation band (y ∈ [0.65, 0.92]) with volume-preserving Taubin smoothing
  // so hips, gluteal folds, groin, and upper thighs flow as one seamless anatomical surface.
  const smoothWeights = verts.map((v) => {
    const band = smoothstep(0.65, 0.76, v.y) * smoothstep(0.92, 0.82, v.y);
    return band;
  });
  applyBandTaubinSmoothing(verts, tri, smoothWeights, midlineLocked, 16, 0.50, -0.485);

  const positions = new Float32Array(verts.length * 3);
  const uvBuf = new Float32Array(verts.length * 2);
  for (let i = 0; i < verts.length; i++) {
    positions[i * 3] = verts[i].x;
    positions[i * 3 + 1] = verts[i].y;
    positions[i * 3 + 2] = verts[i].z;
    uvBuf[i * 2] = uvs[i][0];
    uvBuf[i * 2 + 1] = uvs[i][1];
  }

  const indices = new Uint32Array(tri);
  const normals = computeAreaWeightedNormals(positions, indices);
  return { positions, normals, uvs: uvBuf, indices, torsoRingStart, saddleIdx, verts };
}

function buildManifoldBodyMesh(
  name: string,
  materialIndex: number,
  cachedMorphs: Record<BodyMorphKey, GeneratedBodyGeometry>,
): MeshBuildInput {
  const base = cachedMorphs.regular;
  const morphDefs: Array<{ key: BodyMorphKey; label: string }> = [
    { key: 'slim', label: 'Slim' },
    { key: 'curvy', label: 'Curvy' },
    { key: 'plus_size', label: 'PlusSize' },
  ];

  const morphTargets = morphDefs.map(({ key, label }) => {
    const target = cachedMorphs[key];
    const posDelta = new Float32Array(base.positions.length);
    const normDelta = new Float32Array(base.normals.length);
    for (let i = 0; i < base.positions.length; i++) {
      posDelta[i] = target.positions[i] - base.positions[i];
      normDelta[i] = target.normals[i] - base.normals[i];
    }
    return { name: label, positions: posDelta, normals: normDelta };
  });

  return {
    name,
    positions: base.positions,
    normals: base.normals,
    uvs: base.uvs,
    indices: base.indices,
    materialIndex,
    morphTargets,
  };
}

/**
 * Samples the EXACT post-smoothed mannequin torso surface + outward normal by bilinearly
 * interpolating the actual MannequinBody vertex ring table (guaranteeing zero penetration!).
 */
function sampleSmoothedBodySurface(
  body: GeneratedBodyGeometry,
  y: number,
  phi: number,
  offset: number,
): Vec3 {
  // Normalize phi into [0, 2PI)
  let pNorm = phi % (Math.PI * 2);
  if (pNorm < 0) pNorm += Math.PI * 2;
  const kFloat = (pNorm / (Math.PI * 2)) * N_TORSO;
  const k0 = Math.floor(kFloat) % N_TORSO;
  const k1 = (k0 + 1) % N_TORSO;
  const kt = kFloat - Math.floor(kFloat);

  // Locate vertical bracket in torso rings along phi
  const getRingSample = (r: number) => {
    const base = body.torsoRingStart[r];
    const v0 = body.verts[base + k0];
    const v1 = body.verts[base + k1];
    const n0x = body.normals[(base + k0) * 3];
    const n0y = body.normals[(base + k0) * 3 + 1];
    const n0z = body.normals[(base + k0) * 3 + 2];
    const n1x = body.normals[(base + k1) * 3];
    const n1y = body.normals[(base + k1) * 3 + 1];
    const n1z = body.normals[(base + k1) * 3 + 2];
    return {
      x: lerp(v0.x, v1.x, kt),
      y: lerp(v0.y, v1.y, kt),
      z: lerp(v0.z, v1.z, kt),
      nx: lerp(n0x, n1x, kt),
      ny: lerp(n0y, n1y, kt),
      nz: lerp(n0z, n1z, kt),
    };
  };

  let rLow = 0;
  let sLow = getRingSample(0);
  if (y <= sLow.y) {
    const nLen = Math.hypot(sLow.nx, sLow.ny, sLow.nz) || 1;
    return {
      x: sLow.x + (sLow.nx / nLen) * offset,
      y: sLow.y + (sLow.ny / nLen) * offset,
      z: sLow.z + (sLow.nz / nLen) * offset,
    };
  }

  for (let r = 0; r < R_TORSO; r++) {
    const sNext = getRingSample(r + 1);
    if (y <= sNext.y || r === R_TORSO - 1) {
      const span = sNext.y - sLow.y;
      const vt = span > 1e-6 ? clamp((y - sLow.y) / span, 0, 1) : 0;
      const nx = lerp(sLow.nx, sNext.nx, vt);
      const ny = lerp(sLow.ny, sNext.ny, vt);
      const nz = lerp(sLow.nz, sNext.nz, vt);
      const nLen = Math.hypot(nx, ny, nz) || 1;
      return {
        x: lerp(sLow.x, sNext.x, vt) + (nx / nLen) * offset,
        y: lerp(sLow.y, sNext.y, vt) + (ny / nLen) * offset,
        z: lerp(sLow.z, sNext.z, vt) + (nz / nLen) * offset,
      };
    }
    rLow = r + 1;
    sLow = sNext;
    void rLow;
  }

  const nLen = Math.hypot(sLow.nx, sLow.ny, sLow.nz) || 1;
  return {
    x: sLow.x + (sLow.nx / nLen) * offset,
    y: sLow.y + (sLow.ny / nLen) * offset,
    z: sLow.z + (sLow.nz / nLen) * offset,
  };
}

function pushOutsideBody(body: GeneratedBodyGeometry, pt: Vec3, minClearance: number): Vec3 {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < body.verts.length; i++) {
    const v = body.verts[i];
    const dx = pt.x - v.x;
    const dy = pt.y - v.y;
    const dz = pt.z - v.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }
  const v = body.verts[bestIdx];
  const nx = body.normals[bestIdx * 3];
  const ny = body.normals[bestIdx * 3 + 1];
  const nz = body.normals[bestIdx * 3 + 2];
  const signed = (pt.x - v.x) * nx + (pt.y - v.y) * ny + (pt.z - v.z) * nz;
  if (signed >= minClearance) return pt;
  const push = minClearance - signed;
  return {
    x: pt.x + nx * push,
    y: pt.y + ny * push,
    z: pt.z + nz * push,
  };
}

function computeAreaWeightedNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;

    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

function buildLoftedTube(
  name: string,
  materialIndex: number,
  ringsFn: (morph: BodyMorphKey) => Array<Vec3[]>,
  capBottom = false,
  capTop = false,
): MeshBuildInput {
  const ringsByMorph: Record<BodyMorphKey, Array<Vec3[]>> = {
    regular: ringsFn('regular'),
    slim: ringsFn('slim'),
    curvy: ringsFn('curvy'),
    plus_size: ringsFn('plus_size'),
  };

  const ringCount = ringsByMorph.regular.length;
  const segCount = ringsByMorph.regular[0].length;

  function flattenGeometry(rings: Array<Vec3[]>) {
    const vertsPerRing = segCount + 1;
    const baseVertCount = ringCount * vertsPerRing + (capBottom ? 1 : 0) + (capTop ? 1 : 0);
    const positions = new Float32Array(baseVertCount * 3);
    const uvs = new Float32Array(baseVertCount * 2);

    let vCursor = 0;
    for (let r = 0; r < ringCount; r++) {
      const vCoord = r / Math.max(1, ringCount - 1);
      for (let s = 0; s <= segCount; s++) {
        const pt = rings[r][s % segCount];
        positions[vCursor * 3] = pt.x;
        positions[vCursor * 3 + 1] = pt.y;
        positions[vCursor * 3 + 2] = pt.z;
        uvs[vCursor * 2] = s / segCount;
        uvs[vCursor * 2 + 1] = vCoord;
        vCursor++;
      }
    }

    const bottomCenterIdx = capBottom ? vCursor++ : -1;
    if (capBottom) {
      const firstRing = rings[0];
      let cx = 0, cy = 0, cz = 0;
      for (const p of firstRing) {
        cx += p.x; cy += p.y; cz += p.z;
      }
      positions[bottomCenterIdx * 3] = cx / firstRing.length;
      positions[bottomCenterIdx * 3 + 1] = cy / firstRing.length;
      positions[bottomCenterIdx * 3 + 2] = cz / firstRing.length;
      uvs[bottomCenterIdx * 2] = 0.5;
      uvs[bottomCenterIdx * 2 + 1] = 0;
    }

    const topCenterIdx = capTop ? vCursor++ : -1;
    if (capTop) {
      const lastRing = rings[ringCount - 1];
      let cx = 0, cy = 0, cz = 0;
      for (const p of lastRing) {
        cx += p.x; cy += p.y; cz += p.z;
      }
      positions[topCenterIdx * 3] = cx / lastRing.length;
      positions[topCenterIdx * 3 + 1] = cy / lastRing.length;
      positions[topCenterIdx * 3 + 2] = cz / lastRing.length;
      uvs[topCenterIdx * 2] = 0.5;
      uvs[topCenterIdx * 2 + 1] = 1;
    }

    const indicesList: number[] = [];
    for (let r = 0; r < ringCount - 1; r++) {
      for (let s = 0; s < segCount; s++) {
        const a = r * vertsPerRing + s;
        const b = a + 1;
        const c = (r + 1) * vertsPerRing + s;
        const d = c + 1;
        indicesList.push(a, b, d);
        indicesList.push(a, d, c);
      }
    }
    if (capBottom && bottomCenterIdx >= 0) {
      for (let s = 0; s < segCount; s++) {
        indicesList.push(bottomCenterIdx, s + 1, s);
      }
    }
    if (capTop && topCenterIdx >= 0) {
      const topStart = (ringCount - 1) * vertsPerRing;
      for (let s = 0; s < segCount; s++) {
        indicesList.push(topCenterIdx, topStart + s, topStart + s + 1);
      }
    }

    const indices = new Uint32Array(indicesList);
    const normals = computeTubeSmoothNormals(positions, indices, ringCount, vertsPerRing, segCount);
    return { positions, normals, uvs, indices };
  }

  const base = flattenGeometry(ringsByMorph.regular);
  const morphTargetNames: Array<{ key: BodyMorphKey; label: string }> = [
    { key: 'slim', label: 'Slim' },
    { key: 'curvy', label: 'Curvy' },
    { key: 'plus_size', label: 'PlusSize' },
  ];

  const morphTargets = morphTargetNames.map(({ key, label }) => {
    const target = flattenGeometry(ringsByMorph[key]);
    const posDelta = new Float32Array(base.positions.length);
    const normDelta = new Float32Array(base.normals.length);
    for (let i = 0; i < base.positions.length; i++) {
      posDelta[i] = target.positions[i] - base.positions[i];
      normDelta[i] = target.normals[i] - base.normals[i];
    }
    return { name: label, positions: posDelta, normals: normDelta };
  });

  return {
    name,
    positions: base.positions,
    normals: base.normals,
    uvs: base.uvs,
    indices: base.indices,
    materialIndex,
    morphTargets,
  };
}

function computeTubeSmoothNormals(
  positions: Float32Array,
  indices: Uint32Array,
  ringCount: number,
  vertsPerRing: number,
  segCount: number,
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;

    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }

  for (let r = 0; r < ringCount; r++) {
    const first = r * vertsPerRing * 3;
    const last = (r * vertsPerRing + segCount) * 3;
    const sx = normals[first] + normals[last];
    const sy = normals[first + 1] + normals[last + 1];
    const sz = normals[first + 2] + normals[last + 2];
    normals[first] = normals[last] = sx;
    normals[first + 1] = normals[last + 1] = sy;
    normals[first + 2] = normals[last + 2] = sz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }
  return normals;
}

function createArmRings(side: -1 | 1, morph: BodyMorphKey): Array<Vec3[]> {
  const p = BODY_PARAMS[morph];
  const rings: Array<Vec3[]> = [];
  const segCount = 24;
  const rows = 38;

  for (let r = 0; r <= rows; r++) {
    const u = r / rows;
    const y = lerp(0.735, 1.396, u);

    const shoulderX = side * (0.148 * p.shoulderScale);
    const elbowX = side * (0.214 + 0.025 * (p.hipScaleX - 1));
    const wristX = side * (0.248 + 0.042 * (p.hipScaleX - 1));
    const handX = side * (0.254 + 0.042 * (p.hipScaleX - 1));

    // Gentle rounded deltoid cap tucking smoothly into torso shoulder socket
    const capTuck = smoothstep(0.93, 1.0, u);
    let cx: number;
    if (u > 0.56) {
      cx = lerp(elbowX, shoulderX, smoothstep(0.56, 0.94, u)) - side * 0.014 * capTuck;
    } else if (u > 0.17) {
      cx = lerp(wristX, elbowX, smoothstep(0.17, 0.56, u));
    } else {
      cx = lerp(handX, wristX, u / 0.17);
    }

    const cz = -0.018 * gauss(u, 0.62, 0.25) + 0.020 * smoothstep(0.45, 0.05, u);

    const armScale = 0.45 + 0.55 * p.limbScale;
    let rx = 0.030;
    let rz = 0.032;
    if (u < 0.16) {
      const ht = smoothstep(0.0, 0.16, u);
      rx = lerp(0.008, 0.019, Math.sin(ht * Math.PI * 0.75)) * armScale;
      rz = lerp(0.014, 0.033, Math.sin(ht * Math.PI * 0.75)) * armScale;
    } else {
      const deltoid = 0.024 * gauss(u, 0.90, 0.11);
      const bicep = 0.011 * gauss(u, 0.70, 0.15);
      const forearm = 0.009 * gauss(u, 0.42, 0.15);
      const base = lerp(0.022, 0.034, u);
      const capRound = 1 - 0.35 * capTuck;
      rx = (base + deltoid + bicep + forearm) * armScale * capRound;
      rz = (base + deltoid + bicep + forearm) * armScale * capRound;
    }

    const ring: Vec3[] = [];
    for (let s = 0; s < segCount; s++) {
      const angle = (s / segCount) * Math.PI * 2;
      ring.push({
        x: cx + rx * Math.sin(angle),
        y,
        z: cz + rz * Math.cos(angle),
      });
    }
    rings.push(ring);
  }
  return rings;
}

function buildAtelierPlinthMesh(): MeshBuildInput {
  const segCount = 48;
  const profile: Array<[number, number]> = [
    [0.0, 0.27],
    [0.024, 0.27],
    [0.032, 0.24],
    [0.044, 0.23],
  ];
  const rings: Array<Vec3[]> = profile.map(([y, radius]) => {
    const ring: Vec3[] = [];
    for (let s = 0; s < segCount; s++) {
      const theta = (s / segCount) * Math.PI * 2;
      ring.push({ x: radius * Math.sin(theta), y, z: radius * Math.cos(theta) });
    }
    return ring;
  });
  return buildLoftedTube('AtelierPlinth', 1, () => rings, true, true);
}

function buildBodyMorphCache(): Record<BodyMorphKey, GeneratedBodyGeometry> {
  return {
    regular: generateManifoldBodyForMorph('regular'),
    slim: generateManifoldBodyForMorph('slim'),
    curvy: generateManifoldBodyForMorph('curvy'),
    plus_size: generateManifoldBodyForMorph('plus_size'),
  };
}

export function buildFemaleMannequinGlbBuffer(
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry> = buildBodyMorphCache(),
): Buffer {
  const bodyMesh = buildManifoldBodyMesh('MannequinBody', 0, cachedBodies);
  const leftArmMesh = buildLoftedTube('MannequinLeftArm', 0, (m) => createArmRings(-1, m), true, true);
  const rightArmMesh = buildLoftedTube('MannequinRightArm', 0, (m) => createArmRings(1, m), true, true);
  const plinthMesh = buildAtelierPlinthMesh();

  const materials: MaterialDef[] = [
    {
      name: 'MannequinSkinMat',
      baseColorFactor: [0.918, 0.831, 0.765, 1.0],
      metallicFactor: 0.02,
      roughnessFactor: 0.56,
      doubleSided: false,
    },
    {
      name: 'AtelierPlinthMat',
      baseColorFactor: [0.78, 0.71, 0.61, 1.0],
      metallicFactor: 0.25,
      roughnessFactor: 0.42,
      doubleSided: false,
    },
  ];

  return encodeGlb([bodyMesh, leftArmMesh, rightArmMesh, plinthMesh], materials);
}

function buildStrapMesh(
  name: string,
  side: -1 | 1,
  materialIndex: number,
  yFront: number,
  yBack: number,
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry>,
): MeshBuildInput {
  const buildFor = (morph: BodyMorphKey): Array<Vec3[]> => {
    const p = BODY_PARAMS[morph];
    const body = cachedBodies[morph];
    const rows = 22;
    const segs = 12;
    const rings: Array<Vec3[]> = [];
    const strapHalfW = 0.0068;
    const strapHalfT = 0.0024;

    const frontAnchor = sampleSmoothedBodySurface(body, yFront, side * 0.44, 0.0052);
    const backAnchor = sampleSmoothedBodySurface(body, yBack, side * (Math.PI - 0.44), 0.0052);
    const midShoulderX = side * (0.100 * p.shoulderScale);

    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const shoulderCrest = Math.sin(t * Math.PI);
      const crestCurve = Math.pow(shoulderCrest, 1.35);

      const cx = lerp(frontAnchor.x, backAnchor.x, t) * (1 - crestCurve * 0.72) + midShoulderX * (crestCurve * 0.72);
      const cy = lerp(frontAnchor.y, backAnchor.y, t) * (1 - crestCurve) + 1.434 * crestCurve;
      const cz = lerp(frontAnchor.z, backAnchor.z, t);

      const ring: Vec3[] = [];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const rawPt: Vec3 = {
          x: cx + strapHalfW * Math.sin(a),
          y: cy + strapHalfT * Math.cos(a) * shoulderCrest,
          z: cz + strapHalfT * Math.cos(a) * (1 - shoulderCrest),
        };
        ring.push(pushOutsideBody(body, rawPt, 0.0046));
      }
      rings.push(ring);
    }
    return rings;
  };
  return buildLoftedTube(name, materialIndex, buildFor, true, true);
}

/**
 * 1) Draped Silk Sleepwear Camisole + Continuous Bifurcated Pajama Shorts Set (prod-2)
 */
export function buildSilkSleepwearSetGlbBuffer(
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry> = buildBodyMorphCache(),
): Buffer {
  const camisoleMesh = buildLoftedTube(
    'Garment_CamisoleTop',
    0,
    (morph) => {
      const body = cachedBodies[morph];
      const segs = 64;
      const rows = 40;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const ring: Vec3[] = [];
        for (let k = 0; k < segs; k++) {
          const phi = (k / segs) * Math.PI * 2;
          const frontProximity = Math.exp(-Math.pow(wrapAngleDiff(phi, 0) / 0.42, 2));
          const backProximity = Math.exp(-Math.pow(wrapAngleDiff(phi, Math.PI) / 0.55, 2));
          const topY = 1.305 - 0.055 * frontProximity - 0.040 * backProximity;
          const botY = 0.945 - 0.008 * Math.cos(phi * 2);
          const y = lerp(botY, topY, u);

          const flare = 0.007 + 0.019 * smoothstep(0.72, 0.0, u);
          const drapeWave = 0.0035 * Math.sin(9 * phi + u * 2.2) * smoothstep(0.65, 0.0, u);
          ring.push(sampleSmoothedBodySurface(body, y, phi, flare + drapeWave));
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_StrapLeft', -1, 0, 1.29, 1.26, cachedBodies);
  const strapRight = buildStrapMesh('Garment_StrapRight', 1, 0, 1.29, 1.26, cachedBodies);

  const shortsMesh = buildBifurcatedShortsMesh('Garment_SilkShorts', 0, cachedBodies);
  const shortsWaist = buildLoftedTube(
    'Garment_ShortsWaistband',
    1,
    (morph) => {
      const body = cachedBodies[morph];
      const segs = 64;
      const rows = 10;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const y = lerp(0.995, 1.038, u);
        const ring: Vec3[] = [];
        for (let k = 0; k < segs; k++) {
          const phi = (k / segs) * Math.PI * 2;
          const ease = 0.0065 + 0.002 * Math.sin(16 * phi) * (1 - u);
          ring.push(sampleSmoothedBodySurface(body, y, phi, ease));
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const materials: MaterialDef[] = [
    {
      name: 'MulberrySilkMain',
      baseColorFactor: [0.937, 0.902, 0.847, 1.0],
      metallicFactor: 0.03,
      roughnessFactor: 0.28,
      doubleSided: true,
    },
    {
      name: 'MulberrySilkTrim',
      baseColorFactor: [0.89, 0.84, 0.78, 1.0],
      metallicFactor: 0.04,
      roughnessFactor: 0.32,
      doubleSided: true,
    },
  ];

  return encodeGlb([camisoleMesh, strapLeft, strapRight, shortsMesh, shortsWaist], materials);
}

/**
 * Continuous 1-piece bifurcated silk pajama shorts built directly on the smoothed body surface.
 */
function buildBifurcatedShortsMesh(
  name: string,
  materialIndex: number,
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry>,
): MeshBuildInput {
  const SHORTS_TORSO_ROWS = 16;
  const SHORTS_LEG_ROWS = 12;

  function buildForMorph(morph: BodyMorphKey) {
    const body = cachedBodies[morph];
    const verts: Vec3[] = [];
    const uvs: [number, number][] = [];
    const midlineLocked: boolean[] = [];

    const torsoRingStart: number[] = [];
    for (let r = 0; r <= SHORTS_TORSO_ROWS; r++) {
      const rFrac = r / SHORTS_TORSO_ROWS;
      const torsoSubFrac = lerp(0.0, 0.245, rFrac);
      torsoRingStart.push(verts.length);
      for (let k = 0; k < N_TORSO; k++) {
        const phi = (k / N_TORSO) * Math.PI * 2;
        const y = torsoRingY(torsoSubFrac, phi);
        const ease = lerp(0.013, 0.007, rFrac) + 0.0022 * Math.sin(10 * phi) * (1 - rFrac);
        verts.push(sampleSmoothedBodySurface(body, y, phi, ease));
        uvs.push([k / N_TORSO, 0.5 + 0.5 * rFrac]);
        midlineLocked.push(k === 0 || k === N_HALF);
      }
    }

    const saddleIdx: number[] = [];
    for (let b = 1; b < N_SADDLE; b++) {
      saddleIdx.push(verts.length);
      const bodySaddle = body.verts[body.saddleIdx[b - 1]];
      verts.push({
        x: 0,
        y: bodySaddle.y - 0.010,
        z: bodySaddle.z,
      });
      uvs.push([0.5, 0.5]);
      midlineLocked.push(true);
    }

    const rightTopRing: number[] = [];
    for (let k = 0; k <= N_HALF; k++) rightTopRing.push(torsoRingStart[0] + k);
    for (let i = saddleIdx.length - 1; i >= 0; i--) rightTopRing.push(saddleIdx[i]);

    const leftTopRing: number[] = [];
    for (let k = N_HALF; k < N_TORSO; k++) leftTopRing.push(torsoRingStart[0] + k);
    leftTopRing.push(torsoRingStart[0] + 0);
    for (let i = 0; i < saddleIdx.length; i++) leftTopRing.push(saddleIdx[i]);

    const buildShortLegRings = (side: -1 | 1, topRing: number[]) => {
      const legRings: number[][] = [topRing];
      for (let rl = 1; rl <= SHORTS_LEG_ROWS; rl++) {
        const legT = rl / SHORTS_LEG_ROWS;
        const u = lerp(1.0, 0.74, legT);
        const row: number[] = [];

        const pts: Vec3[] = [];
        for (let s = 0; s < N_LEG; s++) {
          pts.push(evaluateLegRingVertex(side, u, s, morph));
        }
        let cx = 0, cz = 0;
        for (const pt of pts) {
          cx += pt.x; cz += pt.z;
        }
        cx /= pts.length;
        cz /= pts.length;

        for (let s = 0; s < N_LEG; s++) {
          const pt = pts[s];
          const dx = pt.x - cx;
          const dz = pt.z - cz;
          const rad = Math.hypot(dx, dz) || 0.01;
          const flare = lerp(0.012, 0.025, legT) + 0.003 * Math.sin((s / N_LEG) * Math.PI * 12) * legT;
          let gx = cx + dx * ((rad + flare) / rad);
          const gz = cz + dz * ((rad + flare) / rad);
          const minGap = 0.004 * smoothstep(0.15, 0.9, legT);
          if (side > 0 && gx < minGap) gx = minGap;
          if (side < 0 && gx > -minGap) gx = -minGap;

          row.push(verts.length);
          verts.push({ x: gx, y: pt.y, z: gz });
          uvs.push([s / N_LEG, 0.5 * (1 - legT)]);
          midlineLocked.push(false);
        }
        legRings.push(row);
      }
      return legRings;
    };

    const rightLegRings = buildShortLegRings(1, rightTopRing);
    const leftLegRings = buildShortLegRings(-1, leftTopRing);

    const tri: number[] = [];
    for (let r = 0; r < SHORTS_TORSO_ROWS; r++) {
      const r0 = torsoRingStart[r];
      const r1 = torsoRingStart[r + 1];
      for (let k = 0; k < N_TORSO; k++) {
        const kNext = (k + 1) % N_TORSO;
        const a = r0 + k;
        const b = r0 + kNext;
        const c = r1 + k;
        const d = r1 + kNext;
        tri.push(a, b, d);
        tri.push(a, d, c);
      }
    }

    for (const legRings of [rightLegRings, leftLegRings]) {
      for (let rl = 0; rl < SHORTS_LEG_ROWS; rl++) {
        const topRow = legRings[rl];
        const botRow = legRings[rl + 1];
        for (let s = 0; s < N_LEG; s++) {
          const sNext = (s + 1) % N_LEG;
          tri.push(botRow[s], botRow[sNext], topRow[sNext]);
          tri.push(botRow[s], topRow[sNext], topRow[s]);
        }
      }
    }

    // Smooth the pelvic bifurcation band on shorts cleanly to match mannequin body
    const smoothWeights = verts.map((v) => smoothstep(0.66, 0.76, v.y) * smoothstep(0.92, 0.82, v.y));
    applyBandTaubinSmoothing(verts, tri, smoothWeights, midlineLocked, 14, 0.48, -0.465);

    const positions = new Float32Array(verts.length * 3);
    const uvBuf = new Float32Array(verts.length * 2);
    for (let i = 0; i < verts.length; i++) {
      positions[i * 3] = verts[i].x;
      positions[i * 3 + 1] = verts[i].y;
      positions[i * 3 + 2] = verts[i].z;
      uvBuf[i * 2] = uvs[i][0];
      uvBuf[i * 2 + 1] = uvs[i][1];
    }
    const indices = new Uint32Array(tri);
    const normals = computeAreaWeightedNormals(positions, indices);
    return { positions, normals, uvs: uvBuf, indices };
  }

  const base = buildForMorph('regular');
  const morphDefs: Array<{ key: BodyMorphKey; label: string }> = [
    { key: 'slim', label: 'Slim' },
    { key: 'curvy', label: 'Curvy' },
    { key: 'plus_size', label: 'PlusSize' },
  ];
  const morphTargets = morphDefs.map(({ key, label }) => {
    const target = buildForMorph(key);
    const posDelta = new Float32Array(base.positions.length);
    const normDelta = new Float32Array(base.normals.length);
    for (let i = 0; i < base.positions.length; i++) {
      posDelta[i] = target.positions[i] - base.positions[i];
      normDelta[i] = target.normals[i] - base.normals[i];
    }
    return { name: label, positions: posDelta, normals: normDelta };
  });

  return {
    name,
    positions: base.positions,
    normals: base.normals,
    uvs: base.uvs,
    indices: base.indices,
    materialIndex,
    morphTargets,
  };
}

/**
 * 2) Lace Bralette (prod-1)
 */
export function buildLaceBraletteGlbBuffer(
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry> = buildBodyMorphCache(),
): Buffer {
  const braletteMesh = buildLoftedTube(
    'Garment_LaceBralette',
    0,
    (morph) => {
      const body = cachedBodies[morph];
      const segs = 64;
      const rows = 28;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const ring: Vec3[] = [];
        for (let k = 0; k < segs; k++) {
          const phi = (k / segs) * Math.PI * 2;
          const rightCup = Math.exp(-Math.pow(wrapAngleDiff(phi, 0.44) / 0.34, 2));
          const leftCup = Math.exp(-Math.pow(wrapAngleDiff(phi, -0.44) / 0.34, 2));
          const cupPeak = Math.max(leftCup, rightCup);

          const topY = lerp(1.195, 1.325, cupPeak);
          const botY = 1.158 - 0.004 * Math.abs(Math.sin(18 * phi));
          const y = lerp(botY, topY, u);

          const thickness = 0.0045 + 0.0014 * Math.sin(16 * phi) * (1 - u);
          ring.push(sampleSmoothedBodySurface(body, y, phi, thickness));
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_BraletteStrapL', -1, 0, 1.315, 1.195, cachedBodies);
  const strapRight = buildStrapMesh('Garment_BraletteStrapR', 1, 0, 1.315, 1.195, cachedBodies);

  const claspMesh = buildLoftedTube(
    'Garment_RoseGoldClasp',
    1,
    (morph) => {
      const pt = sampleSmoothedBodySurface(cachedBodies[morph], 1.205, 0, 0.005);
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= 6; r++) {
        const y = pt.y - 0.008 + (r / 6) * 0.016;
        const ring: Vec3[] = [];
        for (let s = 0; s < 12; s++) {
          const a = (s / 12) * Math.PI * 2;
          ring.push({
            x: 0.007 * Math.sin(a),
            y,
            z: pt.z + 0.002 + 0.003 * Math.cos(a),
          });
        }
        rings.push(ring);
      }
      return rings;
    },
    true,
    true,
  );

  const materials: MaterialDef[] = [
    {
      name: 'FrenchLaceMain',
      baseColorFactor: [0.784, 0.608, 0.608, 1.0],
      metallicFactor: 0.02,
      roughnessFactor: 0.72,
      doubleSided: true,
    },
    {
      name: 'RoseGoldHardware',
      baseColorFactor: [0.85, 0.68, 0.58, 1.0],
      metallicFactor: 0.92,
      roughnessFactor: 0.18,
      doubleSided: false,
    },
  ];

  return encodeGlb([braletteMesh, strapLeft, strapRight, claspMesh], materials);
}

/**
 * 3) Architectural Mesh & Satin Bodysuit (prod-4)
 * Fitted directly onto the post-smoothed MannequinBody surface at +4.5mm normal offset,
 * with smooth French-cut leg openings, full pelvic/gluteal coverage, and a narrow anatomical
 * crotch gusset following the perineal saddle cleanly with zero penetration and zero protruding lumps.
 */
export function buildArchitecturalBodysuitGlbBuffer(
  cachedBodies: Record<BodyMorphKey, GeneratedBodyGeometry> = buildBodyMorphCache(),
): Buffer {
  function bodysuitBottomY(phi: number): number {
    // Smooth French-cut brief opening meeting the pelvic crease cleanly
    const hipCurve = Math.pow(Math.abs(Math.sin(phi)), 1.32);
    const isBack = Math.max(0, -Math.cos(phi));
    const centerBase = lerp(0.789, 0.797, isBack);
    return lerp(centerBase, 0.875, hipCurve);
  }

  const bodysuitMesh = buildLoftedTube(
    'Garment_BodysuitMesh',
    0,
    (morph) => {
      const body = cachedBodies[morph];
      const segs = 64;
      const rows = 44;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const ring: Vec3[] = [];
        for (let k = 0; k < segs; k++) {
          const phi = (k / segs) * Math.PI * 2;
          const rightCup = Math.exp(-Math.pow(wrapAngleDiff(phi, 0.42) / 0.35, 2));
          const leftCup = Math.exp(-Math.pow(wrapAngleDiff(phi, -0.42) / 0.35, 2));
          const frontCup = Math.min(1, rightCup + leftCup);
          const topY = lerp(1.215, 1.32, frontCup);
          const botY = bodysuitBottomY(phi);
          const y = lerp(botY, topY, u);

          ring.push(sampleSmoothedBodySurface(body, y, phi, 0.0046));
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  // Anatomical single-layer contoured crotch gusset blending flush into front/back brief curve
  // following the perineal saddle strictly outside MannequinBody with zero protruding keel.
  const gussetMesh = buildLoftedTube(
    'Garment_BodysuitGusset',
    0,
    (morph) => {
      const body = cachedBodies[morph];
      const frontPt = sampleSmoothedBodySurface(body, bodysuitBottomY(0) + 0.003, 0, 0.0042);
      const backPt = sampleSmoothedBodySurface(body, bodysuitBottomY(Math.PI) + 0.003, Math.PI, 0.0042);

      const spinePts: Vec3[] = [
        frontPt,
        ...body.saddleIdx.map((idx) => {
          const v = body.verts[idx];
          return { x: 0, y: v.y - 0.0030, z: v.z };
        }),
        backPt,
      ];

      const rows = 14;
      const segs = 10;
      const rings: Array<Vec3[]> = [];

      for (let r = 0; r <= rows; r++) {
        const t = r / rows;
        const fIdx = t * (spinePts.length - 1);
        const i0 = Math.min(spinePts.length - 2, Math.floor(fIdx));
        const fracT = fIdx - i0;
        const cy = lerp(spinePts[i0].y, spinePts[i0 + 1].y, fracT);
        const cz = lerp(spinePts[i0].z, spinePts[i0 + 1].z, fracT);

        // Smooth hourglass gusset blending continuously from front/back brief curve into saddle
        const halfW = lerp(0.017, 0.019, t) - 0.008 * Math.sin(t * Math.PI);
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const frac = s / (segs - 1);
          const x = lerp(-halfW, halfW, frac);
          const edgeLift = 0.0022 * Math.pow(Math.abs(x / Math.max(halfW, 1e-4)), 2);
          let pt = pushOutsideBody(body, { x, y: cy + edgeLift, z: cz }, 0.0030);
          pt = pushOutsideBody(body, pt, 0.0030);
          ring.push(pt);
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  // Flush satin leg-opening piping hugging the brief rim cleanly with zero outward bump artifacts
  const buildLegPiping = (side: -1 | 1) =>
    buildLoftedTube(
      side < 0 ? 'Garment_LegPipingL' : 'Garment_LegPipingR',
      1,
      (morph) => {
        const body = cachedBodies[morph];
        const rows = 28;
        const segs = 8;
        const rings: Array<Vec3[]> = [];
        for (let r = 0; r <= rows; r++) {
          const t = r / rows;
          const phi = side * lerp(0.12, Math.PI - 0.12, t);
          const y = bodysuitBottomY(phi);
          const center = sampleSmoothedBodySurface(body, y, phi, 0.0052);
          const radLen = Math.hypot(center.x, center.z) || 1;
          const rxDir = center.x / radLen;
          const rzDir = center.z / radLen;

          const ring: Vec3[] = [];
          for (let s = 0; s < segs; s++) {
            const a = (s / segs) * Math.PI * 2;
            const radialBump = 0.0007 * (1 + Math.sin(a));
            ring.push({
              x: center.x + rxDir * radialBump,
              y: center.y + 0.0014 * Math.cos(a),
              z: center.z + rzDir * radialBump,
            });
          }
          rings.push(ring);
        }
        return rings;
      },
      true,
      true,
    );

  const waistTrim = buildLoftedTube(
    'Garment_SatinWaistTrim',
    1,
    (morph) => {
      const body = cachedBodies[morph];
      const segs = 64;
      const rows = 8;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const y = lerp(1.045, 1.078, r / rows);
        const ring: Vec3[] = [];
        for (let k = 0; k < segs; k++) {
          const phi = (k / segs) * Math.PI * 2;
          ring.push(sampleSmoothedBodySurface(body, y, phi, 0.0068));
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_BodysuitStrapL', -1, 1, 1.31, 1.22, cachedBodies);
  const strapRight = buildStrapMesh('Garment_BodysuitStrapR', 1, 1, 1.31, 1.22, cachedBodies);

  const materials: MaterialDef[] = [
    {
      name: 'EspressoMeshMain',
      baseColorFactor: [0.173, 0.141, 0.133, 1.0],
      metallicFactor: 0.02,
      roughnessFactor: 0.62,
      doubleSided: true,
    },
    {
      name: 'EspressoSatinPiping',
      baseColorFactor: [0.14, 0.11, 0.105, 1.0],
      metallicFactor: 0.08,
      roughnessFactor: 0.24,
      doubleSided: true,
    },
  ];

  return encodeGlb(
    [
      bodysuitMesh,
      gussetMesh,
      buildLegPiping(-1),
      buildLegPiping(1),
      waistTrim,
      strapLeft,
      strapRight,
    ],
    materials,
  );
}

/**
 * Standard glTF 2.0 binary (.glb) encoder.
 */
function encodeGlb(meshes: MeshBuildInput[], materials: MaterialDef[]): Buffer {
  const chunks: Buffer[] = [];
  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const gltfMeshes: Array<Record<string, unknown>> = [];
  const gltfNodes: Array<Record<string, unknown>> = [];

  let byteOffset = 0;
  const appendBuffer = (typedArray: ArrayBufferView): number => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const aligned = pad > 0 ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    chunks.push(aligned);
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
    });
    byteOffset += aligned.length;
    return bvIdx;
  };

  const vec3MinMax = (arr: Float32Array) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < arr.length; i += 3) {
      if (arr[i] < min[0]) min[0] = arr[i];
      if (arr[i + 1] < min[1]) min[1] = arr[i + 1];
      if (arr[i + 2] < min[2]) min[2] = arr[i + 2];
      if (arr[i] > max[0]) max[0] = arr[i];
      if (arr[i + 1] > max[1]) max[1] = arr[i + 1];
      if (arr[i + 2] > max[2]) max[2] = arr[i + 2];
    }
    return { min, max };
  };

  meshes.forEach((m, idx) => {
    const posBv = appendBuffer(m.positions);
    const normBv = appendBuffer(m.normals);
    const uvBv = appendBuffer(m.uvs);
    const idxBv = appendBuffer(m.indices);

    const { min, max } = vec3MinMax(m.positions);
    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126,
      count: m.positions.length / 3,
      type: 'VEC3',
      min,
      max,
    });

    const normAcc = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: m.normals.length / 3,
      type: 'VEC3',
    });

    const uvAcc = accessors.length;
    accessors.push({
      bufferView: uvBv,
      componentType: 5126,
      count: m.uvs.length / 2,
      type: 'VEC2',
    });

    const idxAcc = accessors.length;
    accessors.push({
      bufferView: idxBv,
      componentType: 5125,
      count: m.indices.length,
      type: 'SCALAR',
    });

    const targets: Array<Record<string, number>> = [];
    const targetNames: string[] = [];
    if (m.morphTargets && m.morphTargets.length > 0) {
      for (const mt of m.morphTargets) {
        const mtPosBv = appendBuffer(mt.positions);
        const mtNormBv = appendBuffer(mt.normals);
        const mtBounds = vec3MinMax(mt.positions);

        const mtPosAcc = accessors.length;
        accessors.push({
          bufferView: mtPosBv,
          componentType: 5126,
          count: mt.positions.length / 3,
          type: 'VEC3',
          min: mtBounds.min,
          max: mtBounds.max,
        });
        const mtNormAcc = accessors.length;
        accessors.push({
          bufferView: mtNormBv,
          componentType: 5126,
          count: mt.normals.length / 3,
          type: 'VEC3',
        });

        targets.push({ POSITION: mtPosAcc, NORMAL: mtNormAcc });
        targetNames.push(mt.name);
      }
    }

    const primitive: Record<string, unknown> = {
      attributes: {
        POSITION: posAcc,
        NORMAL: normAcc,
        TEXCOORD_0: uvAcc,
      },
      indices: idxAcc,
      material: m.materialIndex,
    };
    if (targets.length > 0) {
      primitive.targets = targets;
    }

    const meshDef: Record<string, unknown> = {
      name: m.name,
      primitives: [primitive],
    };
    if (targetNames.length > 0) {
      meshDef.weights = targetNames.map(() => 0);
      meshDef.extras = { targetNames };
    }

    gltfMeshes.push(meshDef);
    gltfNodes.push({
      name: m.name,
      mesh: idx,
    });
  });

  const gltfJson = {
    asset: {
      version: '2.0',
      generator: 'NARIN-3D-AssetBuilder-2.1',
    },
    scene: 0,
    scenes: [{ name: 'NarinScene', nodes: gltfNodes.map((_, i) => i) }],
    nodes: gltfNodes,
    meshes: gltfMeshes,
    materials: materials.map((mat) => ({
      name: mat.name,
      pbrMetallicRoughness: {
        baseColorFactor: mat.baseColorFactor,
        metallicFactor: mat.metallicFactor,
        roughnessFactor: mat.roughnessFactor,
      },
      doubleSided: Boolean(mat.doubleSided),
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltfJson), 'utf-8');
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunkData = jsonPad > 0 ? Buffer.concat([jsonRaw, Buffer.from(' '.repeat(jsonPad))]) : jsonRaw;
  const binChunkData = Buffer.concat(chunks);

  const totalLength = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length;
  const out = Buffer.alloc(totalLength);

  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLength, 8);

  out.writeUInt32LE(jsonChunkData.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonChunkData.copy(out, 20);

  const binHeaderOffset = 20 + jsonChunkData.length;
  out.writeUInt32LE(binChunkData.length, binHeaderOffset);
  out.writeUInt32LE(0x004e4942, binHeaderOffset + 4);
  binChunkData.copy(out, binHeaderOffset + 8);

  return out;
}

export function ensureDefault3dAssets(rootDir = process.cwd()) {
  const mannequinsDir = path.resolve(rootDir, 'storage/3d/mannequins');
  const garmentsDir = path.resolve(rootDir, 'storage/3d/garments');
  fs.mkdirSync(mannequinsDir, { recursive: true });
  fs.mkdirSync(garmentsDir, { recursive: true });

  const cachedBodies = buildBodyMorphCache();

  const specs = [
    {
      relPath: 'mannequins/narin-female-mannequin-v1.glb',
      build: () => buildFemaleMannequinGlbBuffer(cachedBodies),
    },
    {
      relPath: 'garments/silk-sleepwear-set.glb',
      build: () => buildSilkSleepwearSetGlbBuffer(cachedBodies),
    },
    {
      relPath: 'garments/lace-bralette-madeline.glb',
      build: () => buildLaceBraletteGlbBuffer(cachedBodies),
    },
    {
      relPath: 'garments/architectural-bodysuit-noir.glb',
      build: () => buildArchitecturalBodysuitGlbBuffer(cachedBodies),
    },
  ];

  const report: Array<{ relPath: string; bytes: number; sha256: string }> = [];
  for (const item of specs) {
    const abs = path.resolve(rootDir, 'storage/3d', item.relPath);
    const buf = item.build();
    fs.writeFileSync(abs, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    report.push({ relPath: item.relPath, bytes: buf.length, sha256 });
  }
  return report;
}

const isEntry = (() => {
  if (!process.argv[1]) return false;
  const resolveReal = (p: string) => {
    const abs = path.resolve(p);
    try {
      return fs.realpathSync(abs);
    } catch {
      return abs;
    }
  };
  return resolveReal(process.argv[1]) === resolveReal(decodeURIComponent(new URL(import.meta.url).pathname));
})();
if (isEntry) {
  const summary = ensureDefault3dAssets();
  console.log('Generated Narin 3D GLB Assets:');
  for (const row of summary) {
    console.log(`  - ${row.relPath} (${row.bytes} bytes, sha256=${row.sha256.slice(0, 12)}...)`);
  }
}
