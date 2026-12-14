import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type BodyMorphKey = 'slim' | 'regular' | 'curvy' | 'plus_size';

interface Vec3 {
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

interface BodyShapeParams {
  hipScaleX: number;
  hipScaleZ: number;
  waistScale: number;
  bustProj: number;
  bustWidth: number;
  shoulderScale: number;
  limbScale: number;
  abdomenCurve: number;
}

const BODY_PARAMS: Record<BodyMorphKey, BodyShapeParams> = {
  slim: {
    hipScaleX: 0.90,
    hipScaleZ: 0.90,
    waistScale: 0.89,
    bustProj: 0.86,
    bustWidth: 0.92,
    shoulderScale: 0.95,
    limbScale: 0.89,
    abdomenCurve: 0.65,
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
  },
  curvy: {
    hipScaleX: 1.11,
    hipScaleZ: 1.13,
    waistScale: 0.95,
    bustProj: 1.24,
    bustWidth: 1.06,
    shoulderScale: 1.01,
    limbScale: 1.07,
    abdomenCurve: 1.05,
  },
  plus_size: {
    hipScaleX: 1.24,
    hipScaleZ: 1.26,
    waistScale: 1.28,
    bustProj: 1.36,
    bustWidth: 1.16,
    shoulderScale: 1.10,
    limbScale: 1.21,
    abdomenCurve: 1.65,
  },
};

/**
 * Evaluates a smooth continuous female torso, pelvis, bust, neck, and sculpted mannequin head.
 * theta = 0 -> +X (right side), theta = PI/2 -> +Z (front), theta = PI -> -X, theta = 3PI/2 -> -Z (back)
 */
export function evaluateTorsoPoint(y: number, theta: number, morph: BodyMorphKey): Vec3 {
  const p = BODY_PARAMS[morph];
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Base vertical keyframes [y, rx, rz, zOffset]
  const stations: Array<[number, number, number, number]> = [
    [0.77, 0.032, 0.040, -0.004], // pelvis base convergence
    [0.80, 0.130, 0.088, 0.000],  // lower hip
    [0.87, 0.166, 0.106, -0.006], // full hip / glutes
    [0.95, 0.149, 0.095, 0.003],  // upper iliac crest
    [1.06, 0.109, 0.077, 0.006],  // natural waist
    [1.16, 0.129, 0.089, 0.004],  // underbust ribcage
    [1.25, 0.141, 0.096, 0.005],  // mid bust ribcage
    [1.34, 0.148, 0.092, 0.002],  // upper chest
    [1.41, 0.178, 0.074, -0.006], // shoulder line
    [1.45, 0.082, 0.056, -0.004], // base of neck / trapezius
    [1.48, 0.048, 0.048, 0.000],  // mid neck
    [1.52, 0.046, 0.047, 0.002],  // upper neck
    [1.54, 0.056, 0.068, 0.012],  // jawline / chin
    [1.59, 0.071, 0.088, 0.008],  // cheekbones
    [1.64, 0.074, 0.091, 0.002],  // brow / cranium mid
    [1.685, 0.056, 0.068, -0.002],// upper cranium
    [1.705, 0.003, 0.003, -0.003],// crown apex
  ];

  // Smooth Catmull-like / piecewise cubic interpolation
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
  let zOff = lerp(s0[3], s1[3], t);

  // Morph scaling by anatomical height zones
  const hipMask = gauss(y, 0.88, 0.11);
  const waistMask = gauss(y, 1.06, 0.08);
  const chestMask = gauss(y, 1.26, 0.11);
  const shoulderMask = gauss(y, 1.40, 0.06);

  rx *= 1 + (p.hipScaleX - 1) * hipMask + (p.waistScale - 1) * waistMask + (p.bustWidth - 1) * chestMask + (p.shoulderScale - 1) * shoulderMask;
  rz *= 1 + (p.hipScaleZ - 1) * hipMask + (p.waistScale - 1) * waistMask + (p.bustWidth - 1) * 0.45 * chestMask;

  // Gluteal bilobed projection (-Z at y ≈ 0.87m)
  const backAngle = Math.PI * 1.5;
  const backDiff = wrapAngleDiff(theta, backAngle);
  const gluteY = gauss(y, 0.87, 0.068);
  const gluteLeftRight = Math.exp(-Math.pow((Math.abs(backDiff) - 0.36) / 0.36, 2));
  const gluteBulge = 0.034 * p.hipScaleZ * gluteY * gluteLeftRight * smoothstep(1.1, 0.15, Math.abs(backDiff));

  // Spinal furrow down the back (+depression along exact back center)
  const spineY = smoothstep(0.84, 0.96, y) * smoothstep(1.42, 1.32, y);
  const spineCrease = 0.013 * spineY * Math.exp(-Math.pow(backDiff / 0.24, 2));

  // Gentle lower abdomen softness (+Z around y ≈ 0.96m)
  const frontAngle = Math.PI * 0.5;
  const frontDiff = wrapAngleDiff(theta, frontAngle);
  const bellyMask = gauss(y, 0.96, 0.085) * Math.exp(-Math.pow(frontDiff / 0.72, 2));
  const bellyBulge = 0.012 * p.abdomenCurve * bellyMask;

  // Bilateral sculpted bust contour (+Z around y ≈ 1.245m, theta ≈ PI/2 ± 0.42 rad)
  const bustVert = gauss(y, 1.248, 0.056) * smoothstep(1.155, 1.20, y) * smoothstep(1.375, 1.29, y);
  const leftBreast = Math.exp(-Math.pow(wrapAngleDiff(theta, frontAngle - 0.44) / 0.34, 2));
  const rightBreast = Math.exp(-Math.pow(wrapAngleDiff(theta, frontAngle + 0.44) / 0.34, 2));
  const bustBulge = 0.054 * p.bustProj * bustVert * (leftBreast + rightBreast);

  // Subtle sternum valley between breasts
  const sternumDip = 0.008 * bustVert * Math.exp(-Math.pow(frontDiff / 0.14, 2));

  // Subtle mannequin facial nose/chin ridge on head front
  const faceMask = gauss(y, 1.59, 0.032) * Math.exp(-Math.pow(frontDiff / 0.22, 2));
  const faceRidge = 0.009 * faceMask;

  let x = rx * cosT;
  let z = rz * sinT + zOff;

  // Apply radial normal projections cleanly
  z += sinT >= 0 ? bellyBulge + bustBulge - sternumDip + faceRidge : -(gluteBulge - spineCrease);
  // Slight lateral widening of bust outer contour
  x += cosT * (0.008 * p.bustProj * bustVert * (leftBreast + rightBreast));

  return { x, y, z };
}

function buildLoftedTube(
  name: string,
  materialIndex: number,
  ringsFn: (morph: BodyMorphKey) => Array<Vec3[]>,
  capBottom = false,
  capTop = false,
): MeshBuildInput {
  const morphKeys: BodyMorphKey[] = ['regular', 'slim', 'curvy', 'plus_size'];
  const ringsByMorph: Record<BodyMorphKey, Array<Vec3[]>> = {
    regular: ringsFn('regular'),
    slim: ringsFn('slim'),
    curvy: ringsFn('curvy'),
    plus_size: ringsFn('plus_size'),
  };

  const ringCount = ringsByMorph.regular.length;
  const segCount = ringsByMorph.regular[0].length;

  function flattenGeometry(rings: Array<Vec3[]>) {
    const vertsPerRing = segCount + 1; // duplicated seam vertex for clean UVs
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
        cx += p.x;
        cy += p.y;
        cz += p.z;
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
        cx += p.x;
        cy += p.y;
        cz += p.z;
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
    const normals = computeSmoothNormals(positions, indices, ringCount, vertsPerRing, segCount);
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

  // Reference morphKeys to satisfy strict unused warnings if any
  void morphKeys;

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

function computeSmoothNormals(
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

  // Seam weld normals across s = 0 and s = segCount for continuous smooth shading
  for (let r = 0; r < ringCount; r++) {
    const first = (r * vertsPerRing) * 3;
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

function createLegRings(side: -1 | 1, morph: BodyMorphKey): Array<Vec3[]> {
  const p = BODY_PARAMS[morph];
  const rings: Array<Vec3[]> = [];
  const segCount = 32;
  const rows = 44;

  for (let r = 0; r <= rows; r++) {
    const u = r / rows; // 0 = sole/foot (y=0.045), 1 = hip socket (y=0.87)
    const y = lerp(0.045, 0.87, u);

    // Leg centerline curve (slight natural stance)
    const hipX = side * (0.088 + (p.hipScaleX - 1) * 0.015);
    const ankleX = side * 0.068;
    const cx = lerp(ankleX, hipX, smoothstep(0.06, 0.95, u)) - side * 0.006 * gauss(u, 0.5, 0.25);
    const calfShiftZ = -0.012 * gauss(u, 0.34, 0.12);
    const kneeShiftZ = 0.008 * gauss(u, 0.54, 0.08);
    const cz = calfShiftZ + kneeShiftZ;

    // Anatomical radii profile
    let rx = 0.036;
    let rz = 0.038;
    if (u < 0.06) {
      // Foot/instep forward flare
      const footT = 1 - u / 0.06;
      rx = lerp(0.035, 0.042, footT);
      rz = lerp(0.037, 0.072, footT);
    } else {
      const thigh = 0.082 * smoothstep(0.45, 0.98, u);
      const calf = 0.022 * gauss(u, 0.33, 0.12);
      const knee = 0.006 * gauss(u, 0.54, 0.07);
      const base = lerp(0.034, 0.046, u);
      rx = (base + thigh * 0.68 + calf * 0.72 + knee) * (0.35 + 0.65 * p.limbScale);
      rz = (base + thigh * 0.72 + calf + knee) * (0.35 + 0.65 * p.limbScale);
    }

    const ring: Vec3[] = [];
    for (let s = 0; s < segCount; s++) {
      const theta = (s / segCount) * Math.PI * 2;
      const footZ = u < 0.06 ? Math.max(0, Math.sin(theta)) * 0.045 * (1 - u / 0.06) : 0;
      ring.push({
        x: cx + rx * Math.cos(theta),
        y,
        z: cz + rz * Math.sin(theta) + footZ,
      });
    }
    rings.push(ring);
  }
  return rings;
}

function createArmRings(side: -1 | 1, morph: BodyMorphKey): Array<Vec3[]> {
  const p = BODY_PARAMS[morph];
  const rings: Array<Vec3[]> = [];
  const segCount = 24;
  const rows = 36;

  for (let r = 0; r <= rows; r++) {
    const u = r / rows; // 0 = fingertips (y=0.73), 1 = shoulder socket (y=1.40)
    const y = lerp(0.73, 1.405, u);

    const shoulderX = side * (0.168 * p.shoulderScale);
    const wristX = side * (0.268 + (p.hipScaleX - 1) * 0.018);
    const handX = side * (0.278 + (p.hipScaleX - 1) * 0.018);

    const cx =
      u > 0.18
        ? lerp(wristX, shoulderX, smoothstep(0.18, 1.0, u))
        : lerp(handX, wristX, u / 0.18);

    const cz = -0.016 * gauss(u, 0.62, 0.25) + 0.022 * smoothstep(0.45, 0.05, u);

    const armScale = 0.45 + 0.55 * p.limbScale;
    let rx = 0.032;
    let rz = 0.032;
    if (u < 0.16) {
      // Stylized boutique hand
      const ht = smoothstep(0.0, 0.16, u);
      rx = lerp(0.008, 0.020, Math.sin(ht * Math.PI * 0.75)) * armScale;
      rz = lerp(0.014, 0.034, Math.sin(ht * Math.PI * 0.75)) * armScale;
    } else {
      const deltoid = 0.021 * gauss(u, 0.94, 0.12);
      const bicep = 0.012 * gauss(u, 0.72, 0.15);
      const forearm = 0.009 * gauss(u, 0.42, 0.15);
      const base = lerp(0.023, 0.036, u);
      rx = (base + deltoid + bicep + forearm) * armScale;
      rz = (base + deltoid + bicep + forearm) * armScale;
    }

    const ring: Vec3[] = [];
    for (let s = 0; s < segCount; s++) {
      const theta = (s / segCount) * Math.PI * 2;
      ring.push({
        x: cx + rx * Math.cos(theta),
        y,
        z: cz + rz * Math.sin(theta),
      });
    }
    rings.push(ring);
  }
  return rings;
}

function buildAtelierPlinthMesh(): MeshBuildInput {
  const segCount = 48;
  const profile: Array<[number, number]> = [
    [0.0, 0.26],
    [0.025, 0.26],
    [0.032, 0.23],
    [0.044, 0.22],
  ];
  const rings: Array<Vec3[]> = profile.map(([y, radius]) => {
    const ring: Vec3[] = [];
    for (let s = 0; s < segCount; s++) {
      const theta = (s / segCount) * Math.PI * 2;
      ring.push({ x: radius * Math.cos(theta), y, z: radius * Math.sin(theta) });
    }
    return ring;
  });
  return buildLoftedTube('AtelierPlinth', 1, () => rings, true, true);
}

export function buildFemaleMannequinGlbBuffer(): Buffer {
  const torsoMesh = buildLoftedTube(
    'MannequinTorso',
    0,
    (morph) => {
      const segs = 64;
      const rows = 88;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const y = lerp(0.77, 1.705, r / rows);
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          ring.push(evaluateTorsoPoint(y, (s / segs) * Math.PI * 2, morph));
        }
        rings.push(ring);
      }
      return rings;
    },
    true,
    true,
  );

  const leftLegMesh = buildLoftedTube('MannequinLeftLeg', 0, (m) => createLegRings(-1, m), true, true);
  const rightLegMesh = buildLoftedTube('MannequinRightLeg', 0, (m) => createLegRings(1, m), true, true);
  const leftArmMesh = buildLoftedTube('MannequinLeftArm', 0, (m) => createArmRings(-1, m), true, true);
  const rightArmMesh = buildLoftedTube('MannequinRightArm', 0, (m) => createArmRings(1, m), true, true);
  const plinthMesh = buildAtelierPlinthMesh();

  const materials: MaterialDef[] = [
    {
      name: 'MannequinSkinMat',
      baseColorFactor: [0.918, 0.831, 0.765, 1.0], // Warm ivory-bisque #EAD4C3
      metallicFactor: 0.02,
      roughnessFactor: 0.56,
      doubleSided: false,
    },
    {
      name: 'AtelierPlinthMat',
      baseColorFactor: [0.78, 0.71, 0.61, 1.0], // Travertine / brushed brass tone
      metallicFactor: 0.25,
      roughnessFactor: 0.42,
      doubleSided: false,
    },
  ];

  return encodeGlb([torsoMesh, leftLegMesh, rightLegMesh, leftArmMesh, rightArmMesh, plinthMesh], materials);
}

function buildStrapMesh(name: string, side: -1 | 1, materialIndex: number, yStart: number, yEnd: number): MeshBuildInput {
  const buildFor = (morph: BodyMorphKey): Array<Vec3[]> => {
    const p = BODY_PARAMS[morph];
    const rows = 20;
    const segs = 12;
    const rings: Array<Vec3[]> = [];
    const strapHalfW = 0.0075;
    const strapHalfT = 0.0028;

    for (let r = 0; r <= rows; r++) {
      const t = r / rows; // 0 = front chest, 0.5 = shoulder crest, 1 = upper back
      const arcAngle = lerp(Math.PI * 0.40, Math.PI * 1.60, t);
      const chestH = lerp(yStart, 1.425, Math.sin(t * Math.PI));
      const y = lerp(yStart, yEnd, t) * 0.2 + chestH * 0.8;

      const latTheta = side > 0 ? Math.PI * 0.5 - 0.42 : Math.PI * 0.5 + 0.42;
      const shoulderCrest = Math.sin(t * Math.PI);
      const basePt = evaluateTorsoPoint(Math.min(1.41, Math.max(yStart, y)), side > 0 ? 0.56 : Math.PI - 0.56, morph);
      const cx = side * lerp(0.088 * p.bustWidth, 0.118 * p.shoulderScale, shoulderCrest);
      const cz = lerp(basePt.z + 0.012, -Math.abs(basePt.z) - 0.012, smoothstep(0.15, 0.85, t)) * (1 - 0.15 * Math.cos(arcAngle));
      const cy = lerp(yStart, 1.432, shoulderCrest);
      void latTheta;

      const ring: Vec3[] = [];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        ring.push({
          x: cx + strapHalfW * Math.cos(a),
          y: cy + strapHalfT * Math.sin(a) * (1 - shoulderCrest) + strapHalfT * Math.sin(a),
          z: cz + strapHalfT * Math.sin(a),
        });
      }
      rings.push(ring);
    }
    return rings;
  };
  return buildLoftedTube(name, materialIndex, buildFor, true, true);
}

/**
 * 1) Draped Silk Sleepwear Camisole + Pajama Shorts Set (for Céline Mulberry Silk Set)
 */
export function buildSilkSleepwearSetGlbBuffer(): Buffer {
  const camisoleMesh = buildLoftedTube(
    'Garment_CamisoleTop',
    0,
    (morph) => {
      const segs = 64;
      const rows = 40;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows; // 0 = flared hem (y=0.94), 1 = V-neck top edge (y=1.31)
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          const frontProximity = Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 0.5) / 0.42, 2));
          const backProximity = Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 1.5) / 0.55, 2));
          // Sculpted V-neckline dip on front + scooped back
          const topY = 1.305 - 0.055 * frontProximity - 0.040 * backProximity;
          const botY = 0.945 - 0.010 * Math.cos(theta * 2);
          const y = lerp(botY, topY, u);

          const body = evaluateTorsoPoint(y, theta, morph);
          // Graceful bias-cut flare below bust/waist with subtle silk drape ripples
          const flare = 0.008 + 0.020 * smoothstep(0.72, 0.0, u);
          const drapeWave = 0.0038 * Math.sin(9 * theta + u * 2.2) * smoothstep(0.65, 0.0, u);
          const radialLen = Math.hypot(body.x, body.z) || 0.01;
          const scale = (radialLen + flare + drapeWave) / radialLen;
          ring.push({ x: body.x * scale, y, z: body.z * scale });
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_StrapLeft', -1, 0, 1.29, 1.26);
  const strapRight = buildStrapMesh('Garment_StrapRight', 1, 0, 1.29, 1.26);

  // Matching silk sleep shorts (gathered waist + flared short legs)
  const buildShortLeg = (side: -1 | 1) =>
    buildLoftedTube(
      side < 0 ? 'Garment_ShortsLeftLeg' : 'Garment_ShortsRightLeg',
      0,
      (morph) => {
        const legRings = createLegRings(side, morph);
        // Slice upper thigh portion (y = 0.72..0.88) and flare outward like draped silk shorts
        const outRings: Array<Vec3[]> = [];
        for (let r = 28; r <= 44; r++) {
          const u = (r - 28) / (44 - 28); // 0 = short cuff, 1 = hip join
          const src = legRings[r];
          const cuffFlare = 0.018 * (1 - u) + 0.008;
          let cx = 0, cz = 0;
          for (const pt of src) {
            cx += pt.x;
            cz += pt.z;
          }
          cx /= src.length;
          cz /= src.length;
          outRings.push(
            src.map((pt, sIdx) => {
              const theta = (sIdx / src.length) * Math.PI * 2;
              const dx = pt.x - cx;
              const dz = pt.z - cz;
              const rLen = Math.hypot(dx, dz) || 0.01;
              const fold = 0.0035 * Math.sin(7 * theta) * (1 - u);
              const sc = (rLen + cuffFlare + fold) / rLen;
              return { x: cx + dx * sc, y: pt.y, z: cz + dz * sc };
            }),
          );
        }
        return outRings;
      },
      false,
      false,
    );

  const shortsWaist = buildLoftedTube(
    'Garment_ShortsWaistband',
    1,
    (morph) => {
      const segs = 64;
      const rows = 14;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const y = lerp(0.86, 1.035, u);
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          const body = evaluateTorsoPoint(y, theta, morph);
          const rLen = Math.hypot(body.x, body.z) || 0.01;
          const ease = u > 0.85 ? 0.004 : 0.010 + 0.0025 * Math.sin(14 * theta) * (1 - u);
          const sc = (rLen + ease) / rLen;
          ring.push({ x: body.x * sc, y, z: body.z * sc });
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
      baseColorFactor: [0.937, 0.902, 0.847, 1.0], // Champagne ivory #EFE6D8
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

  return encodeGlb(
    [camisoleMesh, strapLeft, strapRight, shortsWaist, buildShortLeg(-1), buildShortLeg(1)],
    materials,
  );
}

/**
 * 2) Lace Bralette (for Madeline Dusty Rose Lace Bralette)
 */
export function buildLaceBraletteGlbBuffer(): Buffer {
  const braletteMesh = buildLoftedTube(
    'Garment_LaceBralette',
    0,
    (morph) => {
      const segs = 64;
      const rows = 28;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows; // 0 = scalloped rib underband, 1 = bust cup upper edge
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          const leftCup = Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 0.5 - 0.44) / 0.34, 2));
          const rightCup = Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 0.5 + 0.44) / 0.34, 2));
          const cupPeak = Math.max(leftCup, rightCup);

          const topY = lerp(1.195, 1.325, cupPeak); // back band stays sleek at 1.195, front cups rise to 1.325
          const botY = 1.158 - 0.004 * Math.abs(Math.sin(18 * theta)); // subtle lace scallop edge
          const y = lerp(botY, topY, u);

          const body = evaluateTorsoPoint(y, theta, morph);
          const rLen = Math.hypot(body.x, body.z) || 0.01;
          const thickness = 0.0045 + 0.0015 * Math.sin(16 * theta) * (1 - u);
          const sc = (rLen + thickness) / rLen;
          ring.push({ x: body.x * sc, y, z: body.z * sc });
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_BraletteStrapL', -1, 0, 1.315, 1.195);
  const strapRight = buildStrapMesh('Garment_BraletteStrapR', 1, 0, 1.315, 1.195);

  const claspMesh = buildLoftedTube(
    'Garment_RoseGoldClasp',
    1,
    (morph) => {
      const pt = evaluateTorsoPoint(1.205, Math.PI * 0.5, morph);
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= 6; r++) {
        const y = pt.y - 0.008 + (r / 6) * 0.016;
        const ring: Vec3[] = [];
        for (let s = 0; s < 12; s++) {
          const a = (s / 12) * Math.PI * 2;
          ring.push({
            x: 0.007 * Math.cos(a),
            y,
            z: pt.z + 0.007 + 0.003 * Math.sin(a),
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
      baseColorFactor: [0.784, 0.608, 0.608, 1.0], // Dusty Rose #C89B9B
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
 * 3) Architectural Mesh & Satin Bodysuit (for Narin Noir Bodysuit)
 */
export function buildArchitecturalBodysuitGlbBuffer(): Buffer {
  const bodysuitMesh = buildLoftedTube(
    'Garment_BodysuitMesh',
    0,
    (morph) => {
      const segs = 64;
      const rows = 44;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const u = r / rows;
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          const frontCup =
            Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 0.5 - 0.42) / 0.35, 2)) +
            Math.exp(-Math.pow(wrapAngleDiff(theta, Math.PI * 0.5 + 0.42) / 0.35, 2));
          const sideHighCut = Math.exp(-Math.pow(Math.cos(theta) / 0.55, 2));
          const topY = lerp(1.22, 1.32, Math.min(1, frontCup));
          const botY = lerp(0.805, 0.895, sideHighCut); // contoured high-cut hip line
          const y = lerp(botY, topY, u);

          const body = evaluateTorsoPoint(y, theta, morph);
          const rLen = Math.hypot(body.x, body.z) || 0.01;
          const sc = (rLen + 0.0042) / rLen;
          ring.push({ x: body.x * sc, y, z: body.z * sc });
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const waistTrim = buildLoftedTube(
    'Garment_SatinWaistTrim',
    1,
    (morph) => {
      const segs = 64;
      const rows = 8;
      const rings: Array<Vec3[]> = [];
      for (let r = 0; r <= rows; r++) {
        const y = lerp(1.045, 1.078, r / rows);
        const ring: Vec3[] = [];
        for (let s = 0; s < segs; s++) {
          const theta = (s / segs) * Math.PI * 2;
          const body = evaluateTorsoPoint(y, theta, morph);
          const rLen = Math.hypot(body.x, body.z) || 0.01;
          const sc = (rLen + 0.0068) / rLen;
          ring.push({ x: body.x * sc, y, z: body.z * sc });
        }
        rings.push(ring);
      }
      return rings;
    },
    false,
    false,
  );

  const strapLeft = buildStrapMesh('Garment_BodysuitStrapL', -1, 1, 1.31, 1.22);
  const strapRight = buildStrapMesh('Garment_BodysuitStrapR', 1, 1, 1.31, 1.22);

  const materials: MaterialDef[] = [
    {
      name: 'EspressoMeshMain',
      baseColorFactor: [0.173, 0.141, 0.133, 1.0], // Dark espresso #2C2422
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

  return encodeGlb([bodysuitMesh, waistTrim, strapLeft, strapRight], materials);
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
      componentType: 5126, // FLOAT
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
      componentType: 5125, // UNSIGNED_INT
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
      generator: 'NARIN-3D-AssetBuilder-1.0',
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

  // Header
  out.writeUInt32LE(0x46546c67, 0); // 'glTF'
  out.writeUInt32LE(2, 4);          // version 2
  out.writeUInt32LE(totalLength, 8);

  // JSON Chunk
  out.writeUInt32LE(jsonChunkData.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonChunkData.copy(out, 20);

  // BIN Chunk
  const binHeaderOffset = 20 + jsonChunkData.length;
  out.writeUInt32LE(binChunkData.length, binHeaderOffset);
  out.writeUInt32LE(0x004e4942, binHeaderOffset + 4); // 'BIN\0'
  binChunkData.copy(out, binHeaderOffset + 8);

  return out;
}

export function ensureDefault3dAssets(rootDir = process.cwd()) {
  const mannequinsDir = path.resolve(rootDir, 'storage/3d/mannequins');
  const garmentsDir = path.resolve(rootDir, 'storage/3d/garments');
  fs.mkdirSync(mannequinsDir, { recursive: true });
  fs.mkdirSync(garmentsDir, { recursive: true });

  const specs = [
    {
      relPath: 'mannequins/narin-female-mannequin-v1.glb',
      build: buildFemaleMannequinGlbBuffer,
    },
    {
      relPath: 'garments/silk-sleepwear-set.glb',
      build: buildSilkSleepwearSetGlbBuffer,
    },
    {
      relPath: 'garments/lace-bralette-madeline.glb',
      build: buildLaceBraletteGlbBuffer,
    },
    {
      relPath: 'garments/architectural-bodysuit-noir.glb',
      build: buildArchitecturalBodysuitGlbBuffer,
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

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isEntry) {
  const summary = ensureDefault3dAssets();
  console.log('Generated Narin 3D GLB Assets:');
  for (const row of summary) {
    console.log(`  - ${row.relPath} (${row.bytes} bytes, sha256=${row.sha256.slice(0, 12)}...)`);
  }
}
