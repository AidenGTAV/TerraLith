// ============================================================================
// PROCEDURAL PBR TEXTURE ATLASES, 3D LUTs, MACRO NOISE & CLOUD MAPS
// ============================================================================

import * as THREE from 'three';
import { TILE_INDEX } from './constants';
import {
  bevelMask,
  clamp,
  crackNetwork,
  directionalStreaks,
  fbm2D,
  gradientRamp,
  hash2D,
  ridgedNoise2D,
  smoothstep,
  speckle,
  worley2D,
} from './noise';

export interface PBRAtlasSet {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  orm: THREE.CanvasTexture;
  height: THREE.CanvasTexture;
  tileSize: number;
  pad: number;
  gridCols: number;
  atlasPx: number;
  tileAvgColors: THREE.Color[];
  dispose: () => void;
}

interface PixelSample {
  r: number;
  g: number;
  b: number;
  a: number;
  h: number;
  ao: number;
  rough: number;
  metal: number;
}

function sampleTilePixel(tileIdx: number, u: number, v: number): PixelSample {
  // Base macro & micro layers shared across materials
  const macro = fbm2D(u * 4, v * 4, 3, 2.0, 0.5, 101 + tileIdx * 17, 4);
  const meso = fbm2D(u * 12, v * 12, 3, 2.1, 0.5, 203 + tileIdx * 29, 12);
  const micro = fbm2D(u * 32, v * 32, 2, 2.0, 0.5, 307 + tileIdx * 41, 32);
  const grain = hash2D(Math.floor(u * 128), Math.floor(v * 128), 409 + tileIdx * 53);
  const bev = bevelMask(u, v, 0.055);
  const bevAO = 0.78 + 0.22 * bev;

  let r = 128, g = 128, b = 128, a = 255;
  let h = 0.5;
  let ao = bevAO;
  let rough = 0.85;
  let metal = 0.0;

  switch (tileIdx) {
    case TILE_INDEX.GRASS_TOP: {
      // Dense curved grass blades with per-pixel color variance, tips, veins, soil gaps
      const bladeWarp = fbm2D(u * 10, v * 10, 2, 2.0, 0.5, 11, 10) * 0.14;
      const blades = directionalStreaks((u + bladeWarp) % 1, v, 0.25, 18, 42, 501, 18);
      const blades2 = directionalStreaks((u - bladeWarp + 1) % 1, v, -0.35, 16, 36, 509, 16);
      const bladeVal = Math.max(blades, blades2 * 0.92);
      const tipSpec = speckle(u, v, 24, 0.72, 521);
      const dryTip = speckle(u, v, 14, 0.78, 541);
      const vein = ridgedNoise2D(u * 28, v * 28, 2, 557, 28);

      // Neutralized grayscale-green so biome tinting produces rich emerald-to-savanna variation
      const baseCol = gradientRamp(bladeVal * 0.75 + meso * 0.25, [
        [0.0, [92, 118, 72]],
        [0.45, [145, 178, 108]],
        [0.85, [192, 218, 140]],
        [1.0, [225, 236, 165]],
      ]);
      r = baseCol[0] + tipSpec * 22 + dryTip * 28 - (1 - vein) * 8;
      g = baseCol[1] + tipSpec * 26 + dryTip * 12 - (1 - vein) * 6;
      b = baseCol[2] + tipSpec * 10 - dryTip * 18;
      h = 0.3 + bladeVal * 0.52 + micro * 0.14 + tipSpec * 0.08;
      ao = bevAO * (0.68 + 0.32 * smoothstep(0.25, 0.75, bladeVal));
      rough = clamp(0.88 - tipSpec * 0.18 + (1 - bladeVal) * 0.08, 0.5, 0.98);
      break;
    }

    case TILE_INDEX.GRASS_SIDE: {
      // Top ragged overhanging grass collar (v near 1 = top in UV) + root fibers + damp soil
      const overhangNoise = fbm2D(u * 10, 0.5, 3, 2.0, 0.55, 601, 10);
      const bladeHang = directionalStreaks(u, v, 0.0, 8, 48, 613, 16);
      const grassLine = 0.72 + (overhangNoise - 0.5) * 0.18 + (bladeHang - 0.5) * 0.14;
      const isGrass = v > grassLine;
      const nearOverhang = Math.abs(v - grassLine) < 0.07;

      if (isGrass) {
        const gShade = 0.75 + 0.25 * macro + (bladeHang - 0.5) * 0.35;
        r = 95 * gShade;
        g = 148 * gShade;
        b = 64 * gShade;
        h = 0.72 + bladeHang * 0.22;
        rough = 0.78;
        ao = bevAO * (v < grassLine + 0.04 ? 0.75 : 1.0);
      } else {
        // Dirt profile with pebbles, root fibers, and damp shadow under overhang
        const pebbles = worley2D(u * 10, v * 10, 10, 631);
        const isPebble = pebbles.f1 < 0.22;
        const roots = ridgedNoise2D(u * 16, v * 26, 2, 643, 16);
        const isRoot = v > grassLine - 0.26 && roots > 0.82;
        const dampBand = nearOverhang ? 0.65 : 1.0 - smoothstep(0.0, 0.18, grassLine - v) * 0.28;

        if (isRoot) {
          r = 128; g = 104; b = 74;
          h = 0.52;
          rough = 0.85;
        } else if (isPebble) {
          const pc = 108 + pebbles.cellId * 38;
          r = pc; g = pc * 0.95; b = pc * 0.88;
          h = 0.56 + (0.22 - pebbles.f1) * 0.6;
          rough = 0.68;
        } else {
          const dirtCol = gradientRamp(macro * 0.5 + meso * 0.35 + micro * 0.15, [
            [0.0, [74, 52, 34]],
            [0.5, [108, 76, 50]],
            [1.0, [132, 95, 64]],
          ]);
          r = dirtCol[0] * dampBand + (grain - 0.5) * 14;
          g = dirtCol[1] * dampBand + (grain - 0.5) * 10;
          b = dirtCol[2] * dampBand + (grain - 0.5) * 8;
          h = 0.32 + meso * 0.25 + micro * 0.12;
          rough = nearOverhang ? 0.58 : 0.92;
        }
        ao = bevAO * (nearOverhang ? 0.55 : 0.92);
      }
      break;
    }

    case TILE_INDEX.DIRT: {
      const pebbles = worley2D(u * 9, v * 9, 9, 701);
      const damp = smoothstep(0.55, 0.82, macro);
      const roots = ridgedNoise2D(u * 14, v * 14, 2, 719, 14);
      const leafFleck = speckle(u, v, 18, 0.84, 733);
      const isPebble = pebbles.f1 < 0.18;

      if (isPebble) {
        const shade = 95 + pebbles.cellId * 42;
        r = shade; g = shade * 0.96; b = shade * 0.9;
        h = 0.58 + (0.18 - pebbles.f1) * 0.8;
        rough = 0.66;
      } else {
        const dirtCol = gradientRamp(meso * 0.65 + micro * 0.35, [
          [0.0, [72, 48, 30]],
          [0.5, [106, 74, 48]],
          [1.0, [134, 96, 65]],
        ]);
        const dampDark = 1.0 - damp * 0.24;
        r = dirtCol[0] * dampDark + leafFleck * 18 + (roots > 0.86 ? 24 : 0) + (grain - 0.5) * 14;
        g = dirtCol[1] * dampDark + leafFleck * 12 + (roots > 0.86 ? 16 : 0) + (grain - 0.5) * 10;
        b = dirtCol[2] * dampDark - leafFleck * 6 + (grain - 0.5) * 8;
        h = 0.25 + meso * 0.32 + micro * 0.22 - damp * 0.08;
        rough = clamp(0.95 - damp * 0.25 - micro * 0.08, 0.55, 0.98);
      }
      ao = bevAO * (0.82 + 0.18 * meso);
      break;
    }

    case TILE_INDEX.SAND: {
      // Wind ripples + directional streaks + bright quartz specks
      const ripplePhase = (v * 6.0 + fbm2D(u * 3, v * 3, 2, 2, 0.5, 809, 3) * 1.4) * Math.PI * 2;
      const ripple = 0.5 + 0.5 * Math.sin(ripplePhase);
      const windStreak = directionalStreaks(u, v, 0.15, 6, 26, 821, 12);
      const quartz = speckle(u, v, 44, 0.82, 839);
      const darkMineral = speckle(u, v, 36, 0.86, 853);

      const sandCol = gradientRamp(ripple * 0.45 + macro * 0.35 + windStreak * 0.2, [
        [0.0, [188, 162, 114]],
        [0.5, [218, 194, 142]],
        [1.0, [238, 218, 168]],
      ]);
      r = sandCol[0] + quartz * 34 - darkMineral * 42 + (grain - 0.5) * 12;
      g = sandCol[1] + quartz * 32 - darkMineral * 38 + (grain - 0.5) * 10;
      b = sandCol[2] + quartz * 28 - darkMineral * 30 + (grain - 0.5) * 9;
      h = 0.35 + ripple * 0.36 + micro * 0.15 + quartz * 0.1;
      rough = clamp(0.84 - quartz * 0.55 + (1 - ripple) * 0.08, 0.22, 0.94);
      ao = bevAO * (0.86 + 0.14 * ripple);
      break;
    }

    case TILE_INDEX.STONE: {
      // Granite mineral speckles + crackNetwork + beveled fractures + subtle moss
      const cracks = crackNetwork(u, v, 5, 907);
      const mineralQuartz = speckle(u, v, 28, 0.74, 919);
      const mineralMica = speckle(u, v, 34, 0.78, 937);
      const moss = smoothstep(0.68, 0.85, macro) * smoothstep(0.35, 0.65, meso) * (1 - cracks);

      const baseTone = 104 + macro * 32 + meso * 24 + (micro - 0.5) * 18;
      r = baseTone + mineralQuartz * 44 - mineralMica * 42 - moss * 34;
      g = baseTone + mineralQuartz * 42 - mineralMica * 40 + moss * 14;
      b = baseTone + 4 + mineralQuartz * 40 - mineralMica * 36 - moss * 44;

      // Cracks darken sharply & lower height
      const crackDark = 1.0 - cracks * 0.62;
      r *= crackDark;
      g *= crackDark;
      b *= crackDark;

      h = clamp(0.55 + meso * 0.22 + micro * 0.12 - cracks * 0.45 + mineralQuartz * 0.08, 0.05, 0.98) * (0.88 + 0.12 * bev);
      ao = bevAO * (1.0 - cracks * 0.55);
      rough = clamp(0.76 - mineralQuartz * 0.28 + mineralMica * 0.12 + moss * 0.18 + cracks * 0.18, 0.35, 0.98);
      metal = mineralMica * 0.15;
      break;
    }

    case TILE_INDEX.WOOD_SIDE: {
      // Deep vertical bark furrows, moss in crevices, chipped bark, amber resin drops
      const warp = fbm2D(u * 4, v * 4, 2, 2, 0.5, 1009, 4) * 0.08;
      const bark = directionalStreaks((u + warp) % 1, v, Math.PI * 0.5, 4, 22, 1021, 16);
      const furrow = smoothstep(0.38, 0.18, bark);
      const flake = worley2D(u * 6, v * 12, 6, 1039);
      const moss = smoothstep(0.62, 0.82, macro) * furrow;
      const resin = speckle(u, v, 14, 0.91, 1051);

      const barkCol = gradientRamp(bark * 0.75 + micro * 0.25, [
        [0.0, [48, 32, 20]],
        [0.45, [92, 64, 42]],
        [0.85, [126, 90, 58]],
        [1.0, [145, 108, 72]],
      ]);
      r = barkCol[0] * (0.9 + 0.2 * flake.cellId) - moss * 16 + resin * 95;
      g = barkCol[1] * (0.9 + 0.2 * flake.cellId) + moss * 34 + resin * 48;
      b = barkCol[2] * (0.9 + 0.2 * flake.cellId) - moss * 10 - resin * 15;
      h = clamp(0.2 + bark * 0.62 + micro * 0.14 - furrow * 0.25 + resin * 0.18, 0.04, 0.98);
      ao = bevAO * (0.62 + 0.38 * bark);
      rough = resin > 0.3 ? 0.18 : clamp(0.92 - bark * 0.14, 0.65, 0.98);
      break;
    }

    case TILE_INDEX.WOOD_TOP: {
      // Concentric growth rings + pith + radial drying cracks + sapwood rim
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const ringWarp = fbm2D(u * 6, v * 6, 3, 2, 0.5, 1103, 6) * 0.05;
      const rDist = dist + ringWarp;
      const ring = 0.5 + 0.5 * Math.sin(rDist * 68.0);
      const sapwood = smoothstep(0.32, 0.44, dist);
      const barkRim = smoothstep(0.45, 0.495, dist);
      const radialCrack = Math.pow(Math.max(0, Math.sin(angle * 7 + fbm2D(u * 8, v * 8, 2, 2, 0.5, 1117, 8) * 1.5)), 18) * smoothstep(0.08, 0.42, dist);

      const heartCol = gradientRamp(ring * 0.8 + micro * 0.2, [
        [0.0, [118, 82, 46]],
        [0.5, [162, 118, 70]],
        [1.0, [188, 142, 88]],
      ]);
      r = heartCol[0] + sapwood * 36 - barkRim * 110 - radialCrack * 85;
      g = heartCol[1] + sapwood * 32 - barkRim * 82 - radialCrack * 68;
      b = heartCol[2] + sapwood * 24 - barkRim * 52 - radialCrack * 45;
      h = clamp(0.55 + ring * 0.18 + micro * 0.1 - radialCrack * 0.4 + barkRim * 0.15, 0.05, 0.95);
      ao = bevAO * (1.0 - radialCrack * 0.5);
      rough = clamp(0.76 - ring * 0.1 + barkRim * 0.18, 0.48, 0.95);
      break;
    }

    case TILE_INDEX.LEAVES: {
      // Dense leaf clusters with veins, subtle dappled cutout pinholes, autumn hints, SSS mask
      const cluster = worley2D(u * 8, v * 8, 8, 1201);
      const leafEdge = cluster.f1 + (meso - 0.5) * 0.16;
      const gap = smoothstep(0.56, 0.67, leafEdge);
      if (gap > 0.62) {
        a = 0;
        r = 45; g = 88; b = 34;
        h = 0.1;
        rough = 0.65;
        break;
      }
      const vein = ridgedNoise2D(u * 22, v * 22, 2, 1217, 22);
      const autumn = speckle(u, v, 8, 0.82, 1231);
      const shade = 0.72 + 0.28 * (1 - cluster.f1 * 1.15) + (cluster.cellId - 0.5) * 0.24;

      r = (86 + vein * 28 + autumn * 65) * shade;
      g = (146 + vein * 34 + autumn * 10) * shade;
      b = (64 + vein * 12 - autumn * 22) * shade;
      h = 0.45 + (1 - cluster.f1) * 0.42 + vein * 0.1;
      ao = bevAO * (0.72 + 0.28 * (1 - cluster.f1));
      rough = clamp(0.62 - vein * 0.18 + micro * 0.1, 0.35, 0.85);
      break;
    }

    case TILE_INDEX.TALL_GRASS: {
      // Individual curved vertical grass blades with cutout background & seed tips
      let bladeMask = 0;
      let bladeShade = 0.5;
      let bladeTip = 0;
      for (let i = 0; i < 11; i++) {
        const bx = 0.08 + (i / 10) * 0.84 + (hash2D(i, 1, 1301) - 0.5) * 0.06;
        const maxH = 0.52 + hash2D(i, 2, 1303) * 0.44;
        const curve = (hash2D(i, 3, 1307) - 0.5) * 0.22 * v * v;
        const halfW = 0.032 * (1.0 - v * 0.82);
        const dist = Math.abs(u - (bx + curve));
        if (v <= maxH && dist < halfW) {
          bladeMask = 1;
          bladeShade = 0.68 + 0.32 * (v / maxH) + (hash2D(i, 4, 1319) - 0.5) * 0.15;
          bladeTip = smoothstep(maxH - 0.14, maxH, v);
        }
      }
      if (bladeMask < 0.5) {
        a = 0;
        r = 80; g = 140; b = 60;
        break;
      }
      r = (118 + bladeTip * 68) * bladeShade;
      g = (176 + bladeTip * 46) * bladeShade;
      b = (84 + bladeTip * 18) * bladeShade;
      h = 0.5 + bladeTip * 0.3;
      rough = 0.65 - bladeTip * 0.18;
      ao = 0.65 + 0.35 * v;
      break;
    }

    case TILE_INDEX.ROSE: {
      // Thorny stem + serrated leaves + layered velvety crimson/pink petals + golden stamens + dewdrop glints
      const stemX = 0.5 + Math.sin(v * 5.0) * 0.025;
      const inStem = v < 0.64 && Math.abs(u - stemX) < 0.024;
      const leafL = v > 0.22 && v < 0.42 && Math.hypot((u - (stemX - 0.11)) * 1.1, (v - 0.32) * 1.9) < 0.1;
      const leafR = v > 0.34 && v < 0.54 && Math.hypot((u - (stemX + 0.11)) * 1.1, (v - 0.44) * 1.9) < 0.1;
      const thorn = v > 0.18 && v < 0.5 && Math.abs(v - 0.28) < 0.02 && u > stemX && u < stemX + 0.055;

      const fx = u - 0.5;
      const fy = (v - 0.73) * 1.15;
      const fDist = Math.hypot(fx, fy);
      const fAng = Math.atan2(fy, fx);
      const petalR = 0.21 + 0.035 * Math.cos(fAng * 5.0) + 0.015 * Math.sin(fAng * 10.0);
      const inFlower = fDist < petalR;

      if (!inStem && !leafL && !leafR && !thorn && !inFlower) {
        a = 0;
        r = 160; g = 30; b = 40;
        break;
      }
      if (inFlower) {
        const inner = smoothstep(0.16, 0.04, fDist);
        const stamen = fDist < 0.045;
        const dew = speckle(u, v, 32, 0.88, 1409);
        if (stamen) {
          r = 242; g = 196; b = 46;
          h = 0.85;
          rough = 0.55;
        } else {
          const petalShade = 0.82 + 0.18 * Math.sin(fAng * 5.0 + fDist * 18.0);
          r = (176 + inner * 64) * petalShade;
          g = (22 + inner * 68) * petalShade;
          b = (38 + inner * 74) * petalShade;
          h = 0.72 + inner * 0.22;
          rough = dew > 0.4 ? 0.08 : 0.72; // Dewdrop specular!
        }
      } else {
        r = thorn ? 96 : 52 + meso * 24;
        g = thorn ? 72 : 118 + meso * 32;
        b = thorn ? 48 : 42 + meso * 14;
        h = 0.55;
        rough = 0.58;
      }
      ao = 0.75 + 0.25 * v;
      break;
    }

    case TILE_INDEX.DANDELION: {
      // Hollow upright stem + jagged rosette leaves at base + bright fluffy sunny-yellow dandelion head
      const stemX = 0.5 + Math.sin(v * 3.8) * 0.018;
      const inStem = v < 0.62 && Math.abs(u - stemX) < 0.024;
      const leafL =
        v > 0.04 &&
        v < 0.34 &&
        Math.hypot((u - (stemX - 0.13 + v * 0.12)) * 1.15, (v - 0.16) * 2.1) <
          0.11 + 0.025 * Math.sin(v * 42.0);
      const leafR =
        v > 0.06 &&
        v < 0.36 &&
        Math.hypot((u - (stemX + 0.13 - v * 0.12)) * 1.15, (v - 0.18) * 2.1) <
          0.11 + 0.025 * Math.sin(v * 42.0);

      const fx = u - 0.5;
      const fy = (v - 0.68) * 1.12;
      const fDist = Math.hypot(fx, fy);
      const fAng = Math.atan2(fy, fx);
      const petalR = 0.225 + 0.032 * Math.cos(fAng * 12.0) + 0.015 * Math.sin(fAng * 24.0);
      const inFlower = fDist < petalR;
      const calyx = v > 0.49 && v < 0.57 && Math.abs(u - 0.5) < 0.085 * (1.0 - (0.57 - v) * 3.5);

      if (!inStem && !leafL && !leafR && !calyx && !inFlower) {
        a = 0;
        r = 240; g = 198; b = 36;
        break;
      }
      if (inFlower) {
        const inner = smoothstep(0.20, 0.04, fDist);
        const ray = 0.85 + 0.15 * Math.cos(fAng * 12.0 + fDist * 22.0);
        const centerWarm = fDist < 0.06 ? 0.88 : 1.0;
        r = (242 + inner * 13) * ray * centerWarm;
        g = (182 + inner * 48) * ray * (fDist < 0.06 ? 0.82 : 1.0);
        b = (18 + inner * 24) * ray;
        h = 0.7 + inner * 0.24;
        rough = 0.62 - inner * 0.14;
      } else {
        const shade = leafL || leafR ? 0.88 + meso * 0.2 : 0.95;
        r = (58 + meso * 22) * shade;
        g = (132 + meso * 32) * shade;
        b = (42 + meso * 16) * shade;
        h = 0.52;
        rough = 0.6;
      }
      ao = 0.72 + 0.28 * v;
      break;
    }

    case TILE_INDEX.CORNFLOWER: {
      // Slender silvery-green stem + narrow lance leaves + crisp fringed cobalt-blue florets + violet center
      const stemX = 0.5 + Math.sin(v * 4.5 + 0.6) * 0.022;
      const inStem = v < 0.68 && Math.abs(u - stemX) < 0.02;
      const leafL =
        v > 0.16 &&
        v < 0.44 &&
        Math.abs(u - (stemX - (v - 0.16) * 0.48)) < 0.026 * (1.0 - (v - 0.16) * 2.2);
      const leafR =
        v > 0.24 &&
        v < 0.52 &&
        Math.abs(u - (stemX + (v - 0.24) * 0.46)) < 0.026 * (1.0 - (v - 0.24) * 2.2);

      const fx = u - (stemX + 0.01);
      const fy = (v - 0.74) * 1.1;
      const fDist = Math.hypot(fx, fy);
      const fAng = Math.atan2(fy, fx);
      const fringe = 0.045 * Math.cos(fAng * 7.0) + 0.022 * Math.cos(fAng * 21.0);
      const petalR = 0.215 + fringe;
      const inFlower = fDist < petalR && fDist > 0.012;
      const core = fDist <= 0.065;

      if (!inStem && !leafL && !leafR && !inFlower && !core) {
        a = 0;
        r = 56; g = 108; b = 228;
        break;
      }
      if (core) {
        r = 52 + micro * 24;
        g = 46 + micro * 20;
        b = 148 + micro * 38;
        h = 0.88;
        rough = 0.68;
      } else if (inFlower) {
        const edgeGlow = smoothstep(0.06, 0.22, fDist);
        const ray = 0.84 + 0.16 * Math.sin(fAng * 7.0 + fDist * 26.0);
        r = (44 + edgeGlow * 54) * ray;
        g = (92 + edgeGlow * 68) * ray;
        b = (214 + edgeGlow * 38) * ray;
        h = 0.74 + edgeGlow * 0.18;
        rough = 0.54;
      } else {
        r = 68 + meso * 22;
        g = 128 + meso * 26;
        b = 76 + meso * 18;
        h = 0.54;
        rough = 0.58;
      }
      ao = 0.74 + 0.26 * v;
      break;
    }

    case TILE_INDEX.TULIP_ORANGE: {
      // Broad upright curving leaves + cupped tangerine-coral tulip chalice with sunlit golden rim
      const stemX = 0.5 + Math.sin(v * 3.2) * 0.014;
      const inStem = v < 0.56 && Math.abs(u - stemX) < 0.026;
      const leafL =
        v > 0.02 &&
        v < 0.48 &&
        Math.abs(u - (stemX - 0.055 - Math.sin(v * 3.8) * 0.09)) < 0.044 * (1.0 - v * 1.15);
      const leafR =
        v > 0.02 &&
        v < 0.44 &&
        Math.abs(u - (stemX + 0.055 + Math.sin(v * 3.6) * 0.085)) < 0.042 * (1.0 - v * 1.2);

      // Cupped tulip chalice between v=0.52 and v=0.90
      const cupT = clamp((v - 0.52) / 0.36, 0, 1);
      const cupHalfW = 0.06 + Math.sin(cupT * Math.PI * 0.72) * 0.135;
      const crownNotch =
        v > 0.78
          ? Math.abs(Math.sin((u - 0.5) * 26.0)) * 0.055 + (v - 0.78) * 0.3
          : 0;
      const inCup = v >= 0.52 && v <= 0.89 && Math.abs(u - 0.5) < cupHalfW - crownNotch * 0.18;

      if (!inStem && !leafL && !leafR && !inCup) {
        a = 0;
        r = 238; g = 110; b = 42;
        break;
      }
      if (inCup) {
        const lobe = Math.cos((u - 0.5) * 18.0) * 0.08;
        const rimWarm = smoothstep(0.55, 0.87, v);
        const baseDeep = smoothstep(0.64, 0.52, v);
        r = clamp(222 + rimWarm * 30 - baseDeep * 38 + lobe * 40, 0, 255);
        g = clamp(74 + rimWarm * 92 - baseDeep * 26 + lobe * 30, 0, 255);
        b = clamp(24 + rimWarm * 34 - baseDeep * 10, 0, 255);
        h = 0.75 + rimWarm * 0.18 + lobe * 0.15;
        rough = 0.46; // Waxy tulip sheen
      } else {
        const ridge = leafL || leafR ? 0.92 + meso * 0.16 : 0.88;
        r = (50 + meso * 18) * ridge;
        g = (126 + meso * 28) * ridge;
        b = (54 + meso * 16) * ridge;
        h = 0.56;
        rough = 0.52;
      }
      ao = 0.74 + 0.26 * v;
      break;
    }

    case TILE_INDEX.DAISY: {
      // Fresh green stem + 10 radiating white petals + textured golden-amber button center
      const stemX = 0.5 + Math.sin(v * 4.2 + 1.2) * 0.02;
      const inStem = v < 0.64 && Math.abs(u - stemX) < 0.022;
      const leafL = v > 0.16 && v < 0.36 && Math.hypot((u - (stemX - 0.10)) * 1.1, (v - 0.25) * 2.0) < 0.085;
      const leafR = v > 0.26 && v < 0.46 && Math.hypot((u - (stemX + 0.10)) * 1.1, (v - 0.35) * 2.0) < 0.085;

      const fx = u - 0.5;
      const fy = (v - 0.70) * 1.08;
      const fDist = Math.hypot(fx, fy);
      const fAng = Math.atan2(fy, fx);
      const petalWave = Math.pow(Math.abs(Math.cos(fAng * 5.0)), 0.65);
      const petalR = 0.12 + petalWave * 0.135;
      const inPetals = fDist < petalR && fDist >= 0.065;
      const inCenter = fDist < 0.072;

      if (!inStem && !leafL && !leafR && !inPetals && !inCenter) {
        a = 0;
        r = 246; g = 244; b = 236;
        break;
      }
      if (inCenter) {
        const dome = smoothstep(0.072, 0.0, fDist);
        r = 232 + dome * 22;
        g = 172 + dome * 42 + micro * 16;
        b = 26 + dome * 28;
        h = 0.86 + dome * 0.12;
        rough = 0.66;
      } else if (inPetals) {
        const tipBright = smoothstep(0.07, 0.24, fDist);
        const crease = 0.92 + 0.08 * Math.cos(fAng * 10.0);
        r = (232 + tipBright * 20) * crease;
        g = (232 + tipBright * 19) * crease;
        b = (224 + tipBright * 22) * crease;
        h = 0.72 + tipBright * 0.16;
        rough = 0.52;
      } else {
        r = 56 + meso * 20;
        g = 128 + meso * 28;
        b = 46 + meso * 14;
        h = 0.54;
        rough = 0.58;
      }
      ao = 0.75 + 0.25 * v;
      break;
    }

    case TILE_INDEX.LAVENDER: {
      // Silvery-sage basal tuft + 3 upright aromatic violet-purple flower spikes
      const stalks: [number, number, number][] = [
        [0.5, 0.89, 0.0],
        [0.36, 0.79, -0.05],
        [0.64, 0.81, 0.05],
      ];
      let hitStalk = false;
      let hitBud = false;
      let budShade = 0.9;
      let budWarm = 0.0;

      for (let i = 0; i < stalks.length; i++) {
        const [sx, topV, tilt] = stalks[i];
        const cx = sx + (v - 0.15) * tilt;
        if (v < topV - 0.06 && Math.abs(u - cx) < 0.017) {
          hitStalk = true;
        }
        // Tiered flower whorls along top half of each spike
        if (v >= 0.44 && v <= topV) {
          const tierPos = (v - 0.44) * 28.0 + i * 1.4;
          const whorl = Math.sin(tierPos * Math.PI);
          const taper = smoothstep(topV + 0.02, topV - 0.12, v);
          const dx = Math.abs(u - cx);
          const budW = (0.036 + Math.max(0, whorl) * 0.028) * (0.55 + 0.45 * taper);
          if (dx < budW && whorl > -0.35) {
            hitBud = true;
            budShade = 0.82 + 0.22 * (1.0 - dx / Math.max(0.01, budW));
            budWarm = smoothstep(0.45, topV, v);
          }
        }
      }
      // Silvery-sage narrow basal leaves
      const sageLeaf =
        v < 0.34 &&
        (Math.abs(u - (0.5 - v * 0.42)) < 0.022 ||
          Math.abs(u - (0.5 + v * 0.42)) < 0.022 ||
          Math.abs(u - 0.5) < 0.024);

      if (!hitBud && !hitStalk && !sageLeaf) {
        a = 0;
        r = 148; g = 98; b = 212;
        break;
      }
      if (hitBud) {
        r = (132 + budWarm * 42) * budShade;
        g = (82 + budWarm * 36) * budShade;
        b = (204 + budWarm * 38) * budShade;
        h = 0.78 + budWarm * 0.14;
        rough = 0.6;
      } else {
        r = 92 + meso * 18;
        g = 126 + meso * 22;
        b = 88 + meso * 16;
        h = 0.52;
        rough = 0.65;
      }
      ao = 0.72 + 0.28 * v;
      break;
    }

    case TILE_INDEX.BLUEBELL: {
      // Arching woodland stem + curving base blades + 3 nodding periwinkle-violet bell blossoms
      const archCurve = v < 0.75 ? Math.sin(v * 3.1) * 0.07 : 0.07 + (v - 0.75) * 0.25;
      const stemX = 0.42 + archCurve;
      const inStem = v < 0.84 && Math.abs(u - stemX) < 0.019;
      const leafL = v > 0.03 && v < 0.36 && Math.abs(u - (0.42 - v * 0.45)) < 0.03 * (1.0 - v * 1.4);
      const leafR = v > 0.03 && v < 0.30 && Math.abs(u - (0.46 + v * 0.42)) < 0.028 * (1.0 - v * 1.5);

      const bells: [number, number, number][] = [
        [0.56, 0.68, 0.078],
        [0.64, 0.52, 0.072],
        [0.44, 0.56, 0.068],
      ];
      let inBell = false;
      let bellRim = 0;
      let bellShade = 1.0;

      for (const [bx, by, sz] of bells) {
        const relY = by - v; // positive downward from bell crown
        if (relY >= -sz * 0.35 && relY <= sz * 1.25) {
          const t = clamp((relY + sz * 0.35) / (sz * 1.6), 0, 1);
          const halfW = sz * (0.42 + t * 0.68) + (t > 0.75 ? Math.sin((u - bx) * 58) * 0.012 : 0);
          const dx = Math.abs(u - bx);
          if (dx < halfW) {
            inBell = true;
            bellRim = smoothstep(0.68, 1.0, t);
            bellShade = 0.85 + 0.18 * (1.0 - dx / Math.max(0.01, halfW));
          }
        }
      }

      if (!inBell && !inStem && !leafL && !leafR) {
        a = 0;
        r = 96; g = 114; b = 232;
        break;
      }
      if (inBell) {
        r = (88 + bellRim * 58) * bellShade;
        g = (106 + bellRim * 64) * bellShade;
        b = (224 + bellRim * 26) * bellShade;
        h = 0.76 + (1.0 - bellRim) * 0.16;
        rough = 0.48;
      } else {
        r = 46 + meso * 18;
        g = 122 + meso * 26;
        b = 54 + meso * 16;
        h = 0.52;
        rough = 0.56;
      }
      ao = 0.72 + 0.28 * v;
      break;
    }

    case TILE_INDEX.GRAVEL: {
      // Multi-scale rounded river pebbles + sand matrix + damp dark edges + shiny wet pebbles
      const wLarge = worley2D(u * 5, v * 5, 5, 1501);
      const wSmall = worley2D(u * 11, v * 11, 11, 1523);
      const pebL = smoothstep(0.42, 0.26, wLarge.f1);
      const pebS = smoothstep(0.42, 0.24, wSmall.f1);
      const useL = pebL >= pebS;
      const pebMask = Math.max(pebL, pebS);
      const cid = useL ? wLarge.cellId : wSmall.cellId;
      const edgeDark = smoothstep(0.0, 0.18, pebMask);
      const shiny = cid > 0.72 ? 1.0 : 0.0;

      const pebCol = gradientRamp(cid, [
        [0.0, [92, 88, 84]],
        [0.35, [128, 122, 114]],
        [0.7, [154, 148, 140]],
        [1.0, [176, 170, 162]],
      ]);
      const matrixR = 104 + micro * 24;
      const matrixG = 96 + micro * 20;
      const matrixB = 84 + micro * 18;

      r = (matrixR + (pebCol[0] - matrixR) * pebMask) * (0.72 + 0.28 * edgeDark);
      g = (matrixG + (pebCol[1] - matrixG) * pebMask) * (0.72 + 0.28 * edgeDark);
      b = (matrixB + (pebCol[2] - matrixB) * pebMask) * (0.72 + 0.28 * edgeDark);
      h = clamp(0.18 + pebMask * 0.68 + micro * 0.08, 0.05, 0.98);
      ao = bevAO * (0.6 + 0.4 * edgeDark);
      rough = clamp(0.86 - shiny * 0.48 - pebMask * 0.16, 0.28, 0.96);
      break;
    }

    case TILE_INDEX.BEDROCK: {
      const cracks = crackNetwork(u, v, 6, 1601);
      const ridge = ridgedNoise2D(u * 10, v * 10, 3, 1613, 10);
      const tone = 34 + ridge * 38 + micro * 16 - cracks * 22;
      r = tone; g = tone * 0.98; b = tone * 1.04;
      h = clamp(0.4 + ridge * 0.4 - cracks * 0.35, 0.05, 0.95);
      ao = bevAO * (1.0 - cracks * 0.5);
      rough = 0.85;
      break;
    }

    case TILE_INDEX.PLANKS: {
      const plankRow = Math.floor(v * 4);
      const plankV = (v * 4) % 1;
      const seam = Math.min(plankV, 1 - plankV) < 0.055 || Math.abs(((u + plankRow * 0.37) % 1) - 0.5) < 0.015;
      const woodGrain = directionalStreaks(u + plankRow * 0.23, v, 0.0, 4, 24, 1701 + plankRow * 13, 12);
      const nail =
        Math.hypot(u - 0.12, plankV - 0.5) < 0.04 ||
        Math.hypot(u - 0.88, plankV - 0.5) < 0.04;

      if (nail) {
        r = 128; g = 132; b = 138;
        h = 0.75;
        rough = 0.35;
        metal = 0.9;
      } else {
        const tone = 0.85 + 0.15 * hash2D(plankRow, 1, 1721);
        r = (164 + woodGrain * 42) * tone * (seam ? 0.42 : 1.0);
        g = (118 + woodGrain * 34) * tone * (seam ? 0.42 : 1.0);
        b = (72 + woodGrain * 22) * tone * (seam ? 0.42 : 1.0);
        h = seam ? 0.15 : 0.52 + woodGrain * 0.22;
        ao = bevAO * (seam ? 0.55 : 0.95);
        rough = seam ? 0.92 : 0.68 - woodGrain * 0.12;
      }
      break;
    }

    case TILE_INDEX.CRAFTING_TOP: {
      // Rich workbench tabletop: chamfered hardwood rim + inlaid 3x3 dark crafting grid
      const inBorder = u < 0.12 || u > 0.88 || v < 0.12 || v > 0.88;
      const woodGrain = directionalStreaks(u, v, 0.05, 4, 24, 1801, 10);
      if (inBorder) {
        r = 148 + woodGrain * 34;
        g = 98 + woodGrain * 24;
        b = 54 + woodGrain * 16;
        h = 0.68 + woodGrain * 0.15;
        rough = 0.64;
      } else {
        const gu = (u - 0.12) / 0.76;
        const gv = (v - 0.12) / 0.76;
        const cellU = (gu * 3) % 1;
        const cellV = (gv * 3) % 1;
        const isGridLine = Math.min(cellU, 1 - cellU) < 0.09 || Math.min(cellV, 1 - cellV) < 0.09;
        const peg = Math.hypot(cellU - 0.5, cellV - 0.5) < 0.11;
        if (isGridLine) {
          r = 72; g = 46; b = 26;
          h = 0.24;
          ao = bevAO * 0.6;
          rough = 0.88;
        } else {
          r = (182 + woodGrain * 28) * (peg ? 0.88 : 1.0);
          g = (134 + woodGrain * 22) * (peg ? 0.88 : 1.0);
          b = (82 + woodGrain * 14) * (peg ? 0.88 : 1.0);
          h = peg ? 0.48 : 0.58 + woodGrain * 0.14;
          rough = 0.62;
        }
      }
      break;
    }

    case TILE_INDEX.CRAFTING_SIDE: {
      // Workbench side: timber frame + plank backing + hanging metallic saw & hammer silhouettes
      const woodGrain = directionalStreaks(u, v, 0.0, 4, 22, 1847, 10);
      const isFrame = u < 0.11 || u > 0.89 || v > 0.86 || v < 0.10;
      const isSawBlade = u > 0.22 && u < 0.34 && v > 0.26 && v < 0.68;
      const isSawHandle = u > 0.19 && u < 0.37 && v >= 0.68 && v < 0.80;
      const isHammerHead = u > 0.56 && u < 0.78 && v > 0.62 && v < 0.75;
      const isHammerShaft = u > 0.64 && u < 0.70 && v > 0.26 && v <= 0.62;

      if (isFrame) {
        r = 122 + woodGrain * 26;
        g = 80 + woodGrain * 18;
        b = 44 + woodGrain * 12;
        h = 0.66;
        rough = 0.72;
      } else if (isSawBlade || isHammerHead) {
        const brush = directionalStreaks(u, v, 0.3, 3, 28, 1871, 10);
        r = 166 + brush * 34;
        g = 172 + brush * 34;
        b = 182 + brush * 36;
        h = 0.78;
        rough = 0.28;
        metal = 0.92;
      } else if (isSawHandle || isHammerShaft) {
        r = 112 + woodGrain * 20;
        g = 66 + woodGrain * 14;
        b = 34 + woodGrain * 8;
        h = 0.68;
        rough = 0.58;
      } else {
        const plankSeam = Math.min((v * 4) % 1, 1 - ((v * 4) % 1)) < 0.06;
        r = (168 + woodGrain * 30) * (plankSeam ? 0.55 : 1.0);
        g = (122 + woodGrain * 22) * (plankSeam ? 0.55 : 1.0);
        b = (74 + woodGrain * 14) * (plankSeam ? 0.55 : 1.0);
        h = plankSeam ? 0.26 : 0.48 + woodGrain * 0.12;
        rough = 0.74;
      }
      break;
    }

    case TILE_INDEX.FURNACE_TOP: {
      // Cobblestone frame with dark cast-iron grate / ash top
      const rim = u < 0.14 || u > 0.86 || v < 0.14 || v > 0.86;
      const cracks = crackNetwork(u, v, 5, 1901);
      if (rim) {
        const tone = 118 + macro * 26 + meso * 18 - cracks * 36;
        r = tone; g = tone; b = tone + 4;
        h = 0.68 - cracks * 0.25;
        rough = 0.76;
      } else {
        const grate = Math.abs(((u * 6) % 1) - 0.5) < 0.14 || Math.abs(((v * 6) % 1) - 0.5) < 0.14;
        const tone = grate ? 54 : 84 + meso * 24 - cracks * 22;
        r = tone; g = tone; b = tone + 3;
        h = grate ? 0.25 : 0.46;
        rough = grate ? 0.45 : 0.85;
        metal = grate ? 0.72 : 0.08;
      }
      break;
    }

    case TILE_INDEX.FURNACE_SIDE: {
      // Fitted masonry stone bricks with dark mortar joints
      const row = Math.floor(v * 4);
      const rowV = (v * 4) % 1;
      const colU = ((u * 2 + (row % 2) * 0.5) % 1);
      const mortar = Math.min(rowV, 1 - rowV) < 0.08 || Math.min(colU, 1 - colU) < 0.05;
      const cracks = crackNetwork(u, v, 5, 1933);
      if (mortar) {
        r = 68; g = 68; b = 72;
        h = 0.22;
        ao = bevAO * 0.65;
        rough = 0.92;
      } else {
        const blockHash = hash2D(Math.floor(u * 2 + (row % 2) * 0.5), row, 1949);
        const tone = 110 + blockHash * 28 + meso * 22 - cracks * 34;
        r = tone; g = tone; b = tone + 4;
        h = 0.6 + meso * 0.18 - cracks * 0.3;
        rough = 0.78;
      }
      break;
    }

    case TILE_INDEX.FURNACE_FRONT:
    case TILE_INDEX.FURNACE_FRONT_LIT: {
      const isLit = tileIdx === TILE_INDEX.FURNACE_FRONT_LIT;
      // Stone masonry shell around recessed upper firebox + lower ash grate
      const row = Math.floor(v * 4);
      const rowV = (v * 4) % 1;
      const colU = ((u * 2 + (row % 2) * 0.5) % 1);
      const mortar = Math.min(rowV, 1 - rowV) < 0.07 || Math.min(colU, 1 - colU) < 0.045;
      const inUpperFirebox = u > 0.24 && u < 0.76 && v > 0.42 && v < 0.78;
      const archLift = Math.hypot((u - 0.5) / 0.26, (v - 0.56) / 0.22) < 1.0 && v >= 0.42;
      const inFirebox = (u > 0.24 && u < 0.76 && v > 0.42 && v <= 0.58) || archLift;
      const inAshTray = u > 0.28 && u < 0.72 && v > 0.14 && v < 0.28;
      const fireboxRim = !inFirebox && u > 0.19 && u < 0.81 && v > 0.37 && v < 0.83 && !inUpperFirebox;

      if (inFirebox) {
        if (isLit) {
          const emberWave = fbm2D(u * 12, v * 12, 3, 2.0, 0.5, 1987, 12);
          const hotCore = smoothstep(0.32, 0.05, Math.hypot((u - 0.5) * 1.1, (v - 0.52) * 1.4));
          const flame = clamp(emberWave * 0.7 + hotCore * 0.65, 0, 1);
          const glowCol = gradientRamp(flame, [
            [0.0, [95, 22, 8]],
            [0.45, [225, 76, 14]],
            [0.8, [255, 168, 36]],
            [1.0, [255, 236, 145]],
          ]);
          r = glowCol[0]; g = glowCol[1]; b = glowCol[2];
          h = 0.12 + flame * 0.2;
          rough = 0.25;
          ao = 1.0;
        } else {
          const soot = meso * 24;
          r = 24 + soot; g = 22 + soot; b = 26 + soot;
          h = 0.08;
          ao = 0.45;
          rough = 0.94;
        }
      } else if (inAshTray) {
        if (isLit && v > 0.20) {
          r = 165; g = 62; b = 18;
          h = 0.18;
          rough = 0.55;
        } else {
          r = 34 + micro * 16; g = 34 + micro * 16; b = 38 + micro * 16;
          h = 0.12;
          ao = 0.55;
          rough = 0.92;
        }
      } else {
        const tone = (mortar ? 68 : 114 + meso * 26) * (fireboxRim ? 0.92 : 1.0);
        const warmBounce = isLit ? Math.max(0, 1.0 - Math.hypot(u - 0.5, v - 0.55) * 2.2) : 0;
        r = tone + warmBounce * 75;
        g = tone + warmBounce * 28;
        b = tone + 4 - warmBounce * 8;
        h = mortar ? 0.24 : 0.64 + meso * 0.16;
        rough = 0.76;
      }
      break;
    }

    case TILE_INDEX.SEAGRASS: {
      // Lush undulating emerald-teal ribbon seagrass blades with glowing midribs
      let bladeMask = 0;
      let bladeShade = 0.65;
      let tipGlow = 0;
      let midrib = 0;
      for (let i = 0; i < 8; i++) {
        const bx = 0.10 + (i / 7) * 0.80 + (hash2D(i, 1, 2101) - 0.5) * 0.06;
        const maxH = 0.62 + hash2D(i, 2, 2111) * 0.34;
        const wave = Math.sin(v * 7.5 + i * 1.4) * 0.065 * v;
        const drift = (hash2D(i, 3, 2129) - 0.5) * 0.14 * v * v;
        const halfW = 0.048 * (1.0 - v * 0.52);
        const cx = bx + wave + drift;
        const dist = Math.abs(u - cx);
        if (v <= maxH && dist < halfW) {
          bladeMask = 1;
          const vNorm = v / maxH;
          bladeShade = 0.62 + 0.38 * vNorm + (hash2D(i, 4, 2137) - 0.5) * 0.14;
          tipGlow = smoothstep(maxH - 0.18, maxH, v);
          midrib = dist < halfW * 0.28 ? 1.0 : 0.0;
        }
      }
      if (bladeMask < 0.5) {
        a = 0;
        r = 34; g = 132; b = 96;
        break;
      }
      r = (32 + tipGlow * 62 + midrib * 16) * bladeShade;
      g = (152 + tipGlow * 68 + midrib * 28) * bladeShade;
      b = (98 + tipGlow * 42 + midrib * 12) * bladeShade;
      h = 0.48 + tipGlow * 0.25 + midrib * 0.12;
      rough = 0.42 - midrib * 0.08;
      ao = 0.68 + 0.32 * v;
      break;
    }

    case TILE_INDEX.CORAL_RED: {
      // Branching Crimson/Coral-Orange Fire Coral fan with bright living tips
      const segments: Array<[number, number, number, number, number]> = [
        [0.50, 0.00, 0.50, 0.30, 0.070],
        [0.50, 0.28, 0.28, 0.58, 0.055],
        [0.50, 0.28, 0.72, 0.56, 0.055],
        [0.28, 0.56, 0.16, 0.84, 0.042],
        [0.28, 0.56, 0.38, 0.88, 0.042],
        [0.72, 0.54, 0.60, 0.86, 0.042],
        [0.72, 0.54, 0.84, 0.82, 0.042],
        [0.50, 0.34, 0.50, 0.72, 0.046],
        [0.50, 0.70, 0.46, 0.92, 0.036],
      ];
      let hitD = 999;
      let hitW = 0.05;
      for (const [x1, y1, x2, y2, w] of segments) {
        const vx = x2 - x1;
        const vy = y2 - y1;
        const len2 = vx * vx + vy * vy;
        const t = clamp(((u - x1) * vx + (v - y1) * vy) / Math.max(1e-5, len2), 0, 1);
        const px = x1 + vx * t;
        const py = y1 + vy * t;
        const d = Math.hypot(u - px, v - py) + (meso - 0.5) * 0.02;
        if (d < w && d < hitD) {
          hitD = d;
          hitW = w;
        }
      }
      if (hitD > hitW) {
        a = 0;
        r = 210; g = 55; b = 75;
        break;
      }
      const pore = worley2D(u * 18, v * 18, 18, 2207);
      const tipLight = smoothstep(0.45, 0.9, v);
      const edgeRim = clamp(1.0 - hitD / hitW, 0, 1);
      r = 198 + tipLight * 54 + (1 - pore.f1) * 18;
      g = 38 + tipLight * 96 + (1 - pore.f1) * 14;
      b = 64 + tipLight * 52 + (1 - pore.f1) * 16;
      h = 0.45 + edgeRim * 0.45 - (pore.f1 < 0.25 ? 0.12 : 0);
      rough = 0.52;
      ao = 0.72 + 0.28 * v;
      break;
    }

    case TILE_INDEX.CORAL_BLUE: {
      // Upright Azure Organ-Pipe / Tube Coral cluster with glowing cyan polyp rims
      const tubes: Array<[number, number, number, number]> = [
        [0.20, 0.62, 0.085, 0.00],
        [0.36, 0.84, 0.092, 0.02],
        [0.52, 0.94, 0.098, 0.00],
        [0.68, 0.78, 0.088, 0.01],
        [0.83, 0.58, 0.078, 0.00],
      ];
      let inTube = false;
      let isRim = false;
      let isHollow = false;
      let shade = 0.8;
      for (const [cx, topH, hw, tilt] of tubes) {
        const tx = cx + tilt * v;
        const dx = Math.abs(u - tx);
        const rimDist = Math.hypot((u - tx) / hw, (v - topH) / (hw * 0.55));
        if (rimDist < 1.0) {
          inTube = true;
          if (rimDist < 0.58) isHollow = true;
          else isRim = true;
          shade = 1.0;
          break;
        }
        if (v <= topH && dx < hw) {
          inTube = true;
          shade = 0.68 + 0.32 * (1.0 - dx / hw);
          break;
        }
      }
      if (!inTube) {
        a = 0;
        r = 40; g = 140; b = 220;
        break;
      }
      const ridge = meso * 24;
      if (isHollow) {
        r = 16; g = 46; b = 92;
        h = 0.2;
        ao = 0.45;
      } else if (isRim) {
        r = 128; g = 236; b = 255;
        h = 0.92;
        ao = 1.0;
      } else {
        r = (36 + ridge * 0.6) * shade;
        g = (138 + ridge) * shade + v * 28;
        b = (232 + ridge * 0.5) * shade;
        h = 0.55 + shade * 0.3;
        ao = 0.72 + 0.28 * v;
      }
      rough = 0.44;
      break;
    }

    case TILE_INDEX.CORAL_GOLD: {
      // Golden-Amber Staghorn / Brain Fan Coral
      const branches: Array<[number, number, number, number, number]> = [
        [0.50, 0.00, 0.50, 0.26, 0.075],
        [0.50, 0.24, 0.24, 0.48, 0.056],
        [0.50, 0.24, 0.76, 0.46, 0.056],
        [0.24, 0.46, 0.14, 0.76, 0.044],
        [0.24, 0.46, 0.38, 0.78, 0.044],
        [0.76, 0.44, 0.62, 0.80, 0.044],
        [0.76, 0.44, 0.88, 0.72, 0.044],
        [0.38, 0.76, 0.46, 0.94, 0.036],
        [0.62, 0.78, 0.56, 0.93, 0.036],
      ];
      let hitD = 999;
      let hitW = 0.05;
      for (const [x1, y1, x2, y2, w] of branches) {
        const vx = x2 - x1;
        const vy = y2 - y1;
        const len2 = vx * vx + vy * vy;
        const t = clamp(((u - x1) * vx + (v - y1) * vy) / Math.max(1e-5, len2), 0, 1);
        const px = x1 + vx * t;
        const py = y1 + vy * t;
        const d = Math.hypot(u - px, v - py) + (micro - 0.5) * 0.022;
        if (d < w && d < hitD) {
          hitD = d;
          hitW = w;
        }
      }
      if (hitD > hitW) {
        a = 0;
        r = 232; g = 175; b = 45;
        break;
      }
      const polyp = speckle(u, v, 24, 0.76, 2311);
      const tipLight = smoothstep(0.42, 0.92, v);
      const edgeRim = clamp(1.0 - hitD / hitW, 0, 1);
      r = 216 + tipLight * 38 + polyp * 24;
      g = 138 + tipLight * 82 + polyp * 20;
      b = 22 + tipLight * 68 + polyp * 14;
      h = 0.46 + edgeRim * 0.42 + polyp * 0.08;
      rough = 0.48;
      ao = 0.74 + 0.26 * v;
      break;
    }

    case TILE_INDEX.RUIN_BRICK: {
      // Weathered ocean stone masonry with cyan-moss mortar seams & carved relief
      const brickRow = Math.floor(v * 4.0);
      const offsetU = (brickRow % 2) * 0.5;
      const bu = (u * 2.0 + offsetU) % 1.0;
      const bv = (v * 4.0) % 1.0;
      const mortar = Math.min(Math.min(bu, 1 - bu) * 2.0, Math.min(bv, 1 - bv)) < 0.085 ? 1.0 : 0.0;
      const moss = smoothstep(0.56, 0.76, fbm2D(u * 8, v * 8, 3, 2, 0.5, 6101, 8));
      const grain = fbm2D(u * 14, v * 14, 3, 2, 0.5, 6113, 14);
      const cracks = crackNetwork(u, v, 7, 6121);
      r = 72 + grain * 42 - cracks * 22;
      g = 94 + grain * 44 - cracks * 18;
      b = 104 + grain * 42 - cracks * 14;
      if (moss > 0.1) {
        r = r * (1 - moss * 0.48) + 46 * moss * 0.48;
        g = g * (1 - moss * 0.48) + 124 * moss * 0.48;
        b = b * (1 - moss * 0.48) + 92 * moss * 0.48;
      }
      if (mortar > 0.5) {
        r *= 0.62; g *= 0.68; b *= 0.72;
      }
      h = mortar > 0.5 ? 0.16 : 0.62 + grain * 0.24 - cracks * 0.22;
      ao = mortar > 0.5 ? 0.52 : 0.84 + 0.16 * bevelMask(bu, bv, 0.12);
      rough = mortar > 0.5 ? 0.94 : 0.78 - moss * 0.14;
      break;
    }

    case TILE_INDEX.RUIN_LANTERN: {
      // Glowing deep-sea aquamarine crystal framed in carved dark stone
      const dx = Math.abs(u - 0.5);
      const dy = Math.abs(v - 0.5);
      const edge = Math.max(dx, dy);
      const inFrame = edge > 0.39;
      const pulse = fbm2D(u * 7, v * 7, 3, 2, 0.5, 6203, 7);
      const centerGlow = 1.0 - smoothstep(0.08, 0.39, Math.hypot(u - 0.5, v - 0.5));
      if (inFrame) {
        const grain = fbm2D(u * 12, v * 12, 2, 2, 0.5, 6211, 12);
        r = 66 + grain * 32;
        g = 110 + grain * 36;
        b = 118 + grain * 34;
        h = 0.76 + grain * 0.14;
        rough = 0.58;
        ao = 0.85;
      } else {
        r = 128 + centerGlow * 96 + pulse * 28;
        g = 228 + centerGlow * 27 + pulse * 18;
        b = 226 + centerGlow * 29;
        h = 0.38 + centerGlow * 0.32 + pulse * 0.12;
        rough = 0.26;
        ao = 1.0;
      }
      break;
    }

    case TILE_INDEX.CHEST_TOP: {
      // Oak planks lid with iron corner bands
      const dx = Math.min(u, 1 - u);
      const dy = Math.min(v, 1 - v);
      const ironBand = dx < 0.12 || dy < 0.12 || Math.abs(u - 0.5) < 0.045;
      const woodGrain = directionalStreaks(u, v, 0, 2, 16, 6301, 16);
      const plankSeam = Math.abs(((v * 4) % 1) - 0.5) > 0.45 ? 0.68 : 1.0;
      if (ironBand) {
        const metalNoise = fbm2D(u * 12, v * 12, 2, 2, 0.5, 6311, 12);
        r = 78 + metalNoise * 36;
        g = 84 + metalNoise * 34;
        b = 92 + metalNoise * 34;
        h = 0.82 + metalNoise * 0.1;
        rough = 0.36;
        metal = 0.78;
        ao = 0.92;
      } else {
        r = (146 + woodGrain * 44) * plankSeam;
        g = (98 + woodGrain * 30) * plankSeam;
        b = (48 + woodGrain * 18) * plankSeam;
        h = 0.56 + woodGrain * 0.16;
        rough = 0.68;
        ao = 0.88 * bevelMask(u, v, 0.08);
      }
      break;
    }

    case TILE_INDEX.CHEST_SIDE: {
      // Oak plank chest wall with iron trim straps & horizontal lid seam
      const dx = Math.min(u, 1 - u);
      const dy = Math.min(v, 1 - v);
      const lidSeam = Math.abs(v - 0.66) < 0.032;
      const ironBand = dx < 0.11 || dy < 0.1;
      const woodGrain = directionalStreaks(u, v, 0, 2, 16, 6323, 16);
      if (lidSeam) {
        r = 38; g = 26; b = 16;
        h = 0.18; rough = 0.9; ao = 0.45;
      } else if (ironBand) {
        const mn = fbm2D(u * 12, v * 12, 2, 2, 0.5, 6329, 12);
        r = 76 + mn * 34; g = 82 + mn * 34; b = 90 + mn * 34;
        h = 0.8; rough = 0.36; metal = 0.78; ao = 0.9;
      } else {
        r = 142 + woodGrain * 42;
        g = 94 + woodGrain * 28;
        b = 46 + woodGrain * 16;
        h = 0.55 + woodGrain * 0.15;
        rough = 0.68;
        ao = 0.86;
      }
      break;
    }

    case TILE_INDEX.CHEST_FRONT: {
      // Chest front: iron rim + brass/gold clasp lock at center-top
      const dx = Math.min(u, 1 - u);
      const dy = Math.min(v, 1 - v);
      const isLock = Math.abs(u - 0.5) < 0.095 && v > 0.44 && v < 0.74;
      const lidSeam = Math.abs(v - 0.66) < 0.032 && !isLock;
      const ironBand = dx < 0.11 || dy < 0.1;
      const woodGrain = directionalStreaks(u, v, 0, 2, 16, 6343, 16);
      if (isLock) {
        const keyhole = Math.abs(u - 0.5) < 0.025 && v > 0.50 && v < 0.62;
        if (keyhole) {
          r = 28; g = 22; b = 16; h = 0.35; rough = 0.85;
        } else {
          r = 236; g = 186; b = 58; h = 0.94; rough = 0.24; metal = 0.88; ao = 1.0;
        }
      } else if (lidSeam) {
        r = 38; g = 26; b = 16;
        h = 0.18; rough = 0.9; ao = 0.45;
      } else if (ironBand) {
        const mn = fbm2D(u * 12, v * 12, 2, 2, 0.5, 6353, 12);
        r = 76 + mn * 34; g = 82 + mn * 34; b = 90 + mn * 34;
        h = 0.8; rough = 0.36; metal = 0.78; ao = 0.9;
      } else {
        r = 144 + woodGrain * 42;
        g = 96 + woodGrain * 28;
        b = 46 + woodGrain * 16;
        h = 0.55 + woodGrain * 0.15;
        rough = 0.68;
        ao = 0.86;
      }
      break;
    }

    case TILE_INDEX.CACTUS_SIDE: {
      // 4 bold vertical succulent ribs + deep shaded grooves + high-contrast ivory spines
      const ribPhase = u * 4.0;
      const ribIdx = Math.floor(ribPhase);
      const ribFrac = ribPhase - ribIdx; // 0..1 across one rib
      const ribWave = Math.cos((ribFrac - 0.5) * Math.PI * 2.0); // +1 crest, -1 groove
      const ribHeight = Math.pow(0.5 + 0.5 * ribWave, 0.72);
      const inGroove = ribFrac < 0.11 || ribFrac > 0.89;
      const skinSpeck = speckle(u, v, 24, 0.72, 6401);
      const horizBand = 0.5 + 0.5 * Math.sin(v * Math.PI * 8.0 + meso * 1.2);

      const cactusCol = gradientRamp(ribHeight * 0.72 + meso * 0.16 + horizBand * 0.12, [
        [0.0, [24, 68, 26]],
        [0.35, [46, 108, 40]],
        [0.72, [76, 152, 58]],
        [1.0, [112, 186, 78]],
      ]);
      const grooveMul = inGroove ? 0.64 : 1.0;
      r = (cactusCol[0] + skinSpeck * 18 + (grain - 0.5) * 10) * grooveMul;
      g = (cactusCol[1] + skinSpeck * 22 + (grain - 0.5) * 10) * grooveMul;
      b = (cactusCol[2] + skinSpeck * 10 + (grain - 0.5) * 8) * grooveMul;
      h = inGroove ? 0.16 : 0.34 + ribHeight * 0.48 + micro * 0.08;
      ao = bevAO * (inGroove ? 0.52 : 0.68 + 0.32 * ribHeight);
      rough = clamp(0.66 - ribHeight * 0.22 + (inGroove ? 0.18 : 0), 0.36, 0.92);

      // Bold staggered ivory spine clusters along rib crests (clearly visible at 16x16 and 64x64)
      const spineRows = 3.0;
      const vShift = (ribIdx % 2) * 0.38;
      const rowPhase = (v * spineRows + vShift) % 1.0;
      const du = (ribFrac - 0.5) * 0.25; // UV units in u
      const dv = (rowPhase - 0.5) / spineRows; // UV units in v
      const dAreole = Math.hypot(du, dv);
      const crossDiagA = Math.abs(du - dv) < 0.017 && dAreole < 0.068;
      const crossDiagB = Math.abs(du + dv) < 0.017 && dAreole < 0.068;
      const crossHoriz = Math.abs(dv) < 0.015 && Math.abs(du) < 0.072;

      if (dAreole < 0.024) {
        // Dark contrasting felt areole knot anchoring each spine cluster
        r = 52; g = 46; b = 30;
        h = 0.88;
        rough = 0.86;
        ao = 0.72;
      } else if (crossDiagA || crossDiagB || crossHoriz) {
        // Bright cream-ivory thorn needles
        const tip = smoothstep(0.02, 0.07, dAreole);
        r = 236 + tip * 19;
        g = 228 + tip * 22;
        b = 186 + tip * 32;
        h = 0.98;
        rough = 0.38;
        ao = 1.0;
      }
      break;
    }

    case TILE_INDEX.CACTUS_TOP: {
      // Top-down 8-rib star crown with wooly golden-tan apex & crisp radiating spines
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const ribStar = 0.5 + 0.5 * Math.cos(ang * 8.0);
      const ring = 0.5 + 0.5 * Math.sin(dist * 32.0);
      const rimEdge = smoothstep(0.42, 0.49, Math.max(Math.abs(dx), Math.abs(dy)));

      if (dist < 0.13) {
        // Wooly golden-beige apex tuft
        r = 178 + micro * 34;
        g = 158 + micro * 28;
        b = 104 + micro * 22;
        h = 0.80 + micro * 0.14;
        rough = 0.84;
        ao = 0.88;
      } else {
        const crownCol = gradientRamp(ribStar * 0.68 + ring * 0.18 + meso * 0.14, [
          [0.0, [28, 76, 30]],
          [0.5, [62, 136, 50]],
          [1.0, [108, 184, 78]],
        ]);
        r = crownCol[0] * (1.0 - rimEdge * 0.28);
        g = crownCol[1] * (1.0 - rimEdge * 0.24);
        b = crownCol[2] * (1.0 - rimEdge * 0.28);
        h = 0.34 + ribStar * 0.46 + ring * 0.12 - rimEdge * 0.18;
        rough = clamp(0.66 - ribStar * 0.22, 0.38, 0.88);
        ao = bevAO * (0.68 + 0.32 * ribStar);

        const onCrest = Math.abs(Math.sin(ang * 4.0)) < 0.16;
        const spineBand = onCrest && ((dist > 0.18 && dist < 0.28) || (dist > 0.34 && dist < 0.44));
        if (spineBand) {
          r = 238; g = 228; b = 188;
          h = 0.96;
          rough = 0.42;
          ao = 1.0;
        }
      }
      break;
    }

    case TILE_INDEX.SNOW: {
      // Crisp powdery crystalline snow with wind-sculpted drift ripples & glittering ice facets
      const driftWarp = fbm2D(u * 4, v * 4, 2, 2.0, 0.5, 711, 4) * 0.18;
      const drifts = directionalStreaks((u + driftWarp) % 1, v, 0.22, 6, 12, 733, 6);
      const powder = fbm2D(u * 18, v * 18, 3, 2.1, 0.52, 743, 18);
      const sparkle = speckle(u, v, 36, 0.84, 761);
      const val = clamp(drifts * 0.42 + powder * 0.43 + micro * 0.15, 0, 1);

      const snowCol = gradientRamp(val, [
        [0.0, [196, 218, 242]],
        [0.36, [224, 238, 252]],
        [0.74, [244, 249, 255]],
        [1.0, [254, 255, 255]],
      ]);
      r = snowCol[0] + sparkle * 10;
      g = snowCol[1] + sparkle * 8;
      b = snowCol[2] + sparkle * 4;
      h = 0.36 + drifts * 0.32 + powder * 0.20 + sparkle * 0.12;
      rough = sparkle > 0.35 ? 0.16 : clamp(0.76 - drifts * 0.22 + (grain - 0.5) * 0.08, 0.42, 0.88);
      ao = clamp(0.80 + val * 0.20, 0.74, 1.0) * (0.88 + 0.12 * bevAO);
      break;
    }

    case TILE_INDEX.COAL_ORE: {
      // Granite stone host rock studded with jagged glossy anthracite coal veins
      const cracks = crackNetwork(u, v, 5, 1103);
      const quartz = speckle(u, v, 24, 0.88, 1123);
      const strata = fbm2D(u * 6, v * 12, 3, 2.0, 0.5, 1151, 6);
      const stoneBase = 112 + macro * 26 + meso * 20 + strata * 16 - cracks * 38;

      // 6 distinct embedded anthracite coal pockets with faceted ridges
      const pockets: Array<[number, number, number, number]> = [
        [0.24, 0.74, 0.14, 0.10],
        [0.68, 0.78, 0.13, 0.09],
        [0.44, 0.54, 0.15, 0.11],
        [0.80, 0.44, 0.12, 0.10],
        [0.22, 0.30, 0.13, 0.10],
        [0.60, 0.22, 0.15, 0.10],
      ];
      let inCoal = false;
      let inRim = false;
      let coalFacet = 0;
      const warp = (fbm2D(u * 14, v * 14, 2, 2.0, 0.5, 3109, 14) - 0.5) * 0.08;
      for (const [px, py, rx, ry] of pockets) {
        const dx = (u - px + warp) / rx;
        const dy = (v - py - warp * 0.7) / ry;
        const d = Math.hypot(dx, dy);
        if (d < 0.88) {
          inCoal = true;
          coalFacet = clamp(1.0 - d, 0, 1);
          break;
        } else if (d < 1.08) {
          inRim = true;
        }
      }

      if (inCoal) {
        const glint = speckle(u, v, 28, 0.82, 3137) * 42;
        const facet = Math.abs(fbm2D(u * 18, v * 18, 2, 2.0, 0.5, 3163, 18) - 0.5) * 52;
        const cTone = 20 + coalFacet * 22 + facet + glint;
        r = cTone;
        g = cTone + 2;
        b = cTone + 6;
        h = 0.72 + coalFacet * 0.22;
        ao = bevAO * 0.86;
        rough = clamp(0.32 - glint * 0.004, 0.16, 0.52);
        metal = 0.28;
      } else {
        const rimDark = inRim ? 0.76 : 1.0;
        r = (stoneBase + quartz * 30) * rimDark;
        g = (stoneBase + quartz * 30) * rimDark;
        b = (stoneBase + 4 + quartz * 34) * rimDark;
        h = (0.54 + meso * 0.18 - cracks * 0.32) * (inRim ? 0.78 : 1.0);
        ao = bevAO * (inRim ? 0.74 : 1.0 - cracks * 0.32);
        rough = clamp(0.80 - quartz * 0.3, 0.42, 0.94);
      }
      break;
    }

    case TILE_INDEX.TORCH: {
      // Wooden shaft (bottom 62%), forged iron collar (62-72%), glowing ember/flame tip (72-100%)
      const woodGrain = directionalStreaks(u, v, 0.04, 4, 24, 3203, 8);
      if (v >= 0.74) {
        const core = smoothstep(0.45, 0.0, Math.abs(u - 0.5)) * smoothstep(0.74, 0.96, v);
        const ember = clamp(0.35 + meso * 0.4 + core * 0.55, 0, 1);
        const col = gradientRamp(ember, [
          [0.0, [160, 48, 12]],
          [0.45, [245, 132, 26]],
          [0.8, [255, 208, 68]],
          [1.0, [255, 250, 195]],
        ]);
        r = col[0];
        g = col[1];
        b = col[2];
        h = 0.78 + core * 0.2;
        ao = 1.0;
        rough = 0.25;
      } else if (v >= 0.64) {
        // Dark iron binding collar
        const iron = 58 + meso * 24;
        r = iron;
        g = iron + 2;
        b = iron + 6;
        h = 0.76;
        ao = 0.9;
        rough = 0.42;
        metal = 0.82;
      } else {
        // Seasoned oak handle
        r = 136 + woodGrain * 34;
        g = 90 + woodGrain * 24;
        b = 48 + woodGrain * 14;
        h = 0.55 + woodGrain * 0.2;
        ao = 0.92;
        rough = 0.68;
      }
      break;
    }

    case TILE_INDEX.IRON_ORE: {
      // Dense granite host rock inlaid with warm raw iron / ochre-metallic crystalline veins
      const cracks = ridgedNoise2D(u * 6, v * 6, 3, 1009, 6);
      const grain = fbm2D(u * 14, v * 14, 3, 2.0, 0.52, 1019, 14);
      const quartz = speckle(u, v, 24, 0.9, 1031);
      const stoneBase = 96 + (grain - 0.5) * 40 - cracks * 36;

      // Distinct raw-iron ore pockets (smaller, sharper, rarer-looking than coal veins)
      const ironPatches: ReadonlyArray<readonly [number, number, number, number]> = [
        [0.24, 0.72, 0.13, 0.085],
        [0.68, 0.76, 0.12, 0.08],
        [0.48, 0.48, 0.14, 0.09],
        [0.20, 0.30, 0.11, 0.075],
        [0.78, 0.32, 0.13, 0.085],
        [0.54, 0.16, 0.11, 0.07],
      ];
      let inOre = false;
      let inRim = false;
      let oreDepth = 0;
      const warpX = (fbm2D(u * 9, v * 9, 2, 2.0, 0.5, 3307, 9) - 0.5) * 0.065;
      const warpY = (fbm2D(u * 9 + 4, v * 9 + 4, 2, 2.0, 0.5, 3323, 9) - 0.5) * 0.065;
      for (const [px, py, rx, ry] of ironPatches) {
        const dx = (u + warpX - px) / rx;
        const dy = (v + warpY - py) / ry;
        const distSq = dx * dx + dy * dy;
        if (distSq < 1.0) {
          inOre = true;
          oreDepth = Math.max(oreDepth, 1.0 - Math.sqrt(distSq));
        } else if (distSq < 1.48) {
          inRim = true;
        }
      }

      if (inOre) {
        const glint = speckle(u, v, 28, 0.76, 3347);
        const facet = fbm2D(u * 18, v * 18, 2, 2.0, 0.5, 3359, 18);
        const rawWarmth = smoothstep(0.15, 0.85, oreDepth * 0.65 + facet * 0.55);
        const col = gradientRamp(rawWarmth, [
          [0.0, [118, 86, 68]],
          [0.42, [182, 138, 106]],
          [0.78, [224, 188, 152]],
          [1.0, [242, 224, 202]],
        ]);
        r = col[0] + glint * 28;
        g = col[1] + glint * 26;
        b = col[2] + glint * 24;
        h = 0.66 + oreDepth * 0.28 + glint * 0.06;
        ao = bevAO * (0.86 + oreDepth * 0.14);
        rough = clamp(0.36 - glint * 0.18 - oreDepth * 0.1, 0.14, 0.55);
        metal = clamp(0.68 + oreDepth * 0.24, 0.55, 0.94);
      } else {
        const rimDark = inRim ? 0.74 : 1.0;
        r = (stoneBase + quartz * 30) * rimDark;
        g = (stoneBase + quartz * 30) * rimDark;
        b = (stoneBase + 4 + quartz * 34) * rimDark;
        h = (0.54 + meso * 0.18 - cracks * 0.32) * (inRim ? 0.76 : 1.0);
        ao = bevAO * (inRim ? 0.72 : 1.0 - cracks * 0.32);
        rough = clamp(0.80 - quartz * 0.3, 0.42, 0.94);
      }
      break;
    }

    case TILE_INDEX.GOLD_ORE: {
      const cracks = crackNetwork(u, v, 5, 3407);
      const quartz = speckle(u, v, 28, 0.76, 3413);
      const stoneBase = (100 + macro * 26 + meso * 18 + (micro - 0.5) * 14) * (1.0 - cracks * 0.55);
      const goldPatches: [number, number, number, number][] = [
        [0.22, 0.78, 0.12, 0.08],
        [0.72, 0.70, 0.13, 0.085],
        [0.44, 0.52, 0.14, 0.08],
        [0.24, 0.28, 0.11, 0.075],
        [0.74, 0.24, 0.13, 0.08],
      ];
      let inOre = false;
      let inRim = false;
      let oreDepth = 0;
      const warpX = (fbm2D(u * 9, v * 9, 2, 2.0, 0.5, 3433, 9) - 0.5) * 0.06;
      const warpY = (fbm2D(u * 9 + 5, v * 9 + 3, 2, 2.0, 0.5, 3449, 9) - 0.5) * 0.06;
      for (const [px, py, rx, ry] of goldPatches) {
        const dx = (u + warpX - px) / rx;
        const dy = (v + warpY - py) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 < 1.0) {
          inOre = true;
          oreDepth = Math.max(oreDepth, 1.0 - Math.sqrt(d2));
        } else if (d2 < 1.48) {
          inRim = true;
        }
      }
      if (inOre) {
        const glint = speckle(u, v, 32, 0.72, 3461);
        const col = gradientRamp(smoothstep(0.1, 0.85, oreDepth * 0.7 + micro * 0.4), [
          [0.0, [168, 118, 26]],
          [0.45, [232, 182, 48]],
          [0.82, [252, 218, 92]],
          [1.0, [255, 245, 178]],
        ]);
        r = col[0] + glint * 24;
        g = col[1] + glint * 22;
        b = col[2] + glint * 18;
        h = 0.70 + oreDepth * 0.25 + glint * 0.05;
        ao = bevAO * (0.88 + oreDepth * 0.12);
        rough = clamp(0.24 - glint * 0.12 - oreDepth * 0.08, 0.08, 0.42);
        metal = clamp(0.84 + oreDepth * 0.14, 0.75, 0.98);
      } else {
        const rimDark = inRim ? 0.72 : 1.0;
        r = (stoneBase + quartz * 28) * rimDark;
        g = (stoneBase + quartz * 28) * rimDark;
        b = (stoneBase + 4 + quartz * 30) * rimDark;
        h = (0.52 + meso * 0.18 - cracks * 0.32) * (inRim ? 0.76 : 1.0);
        ao = bevAO * (inRim ? 0.70 : 1.0 - cracks * 0.34);
        rough = clamp(0.82 - quartz * 0.28, 0.44, 0.94);
      }
      break;
    }

    case TILE_INDEX.DIAMOND_ORE: {
      const cracks = crackNetwork(u, v, 5, 3511);
      const quartz = speckle(u, v, 30, 0.78, 3527);
      const stoneBase = (86 + macro * 24 + meso * 16 + (micro - 0.5) * 14) * (1.0 - cracks * 0.56);
      const gems: [number, number, number][] = [
        [0.24, 0.72, 0.105],
        [0.74, 0.74, 0.095],
        [0.50, 0.48, 0.115],
        [0.26, 0.24, 0.09],
        [0.72, 0.28, 0.10],
      ];
      let inGem = false;
      let inRim = false;
      let gemDepth = 0;
      for (const [gx, gy, gr] of gems) {
        // Faceted diamond rhombus shape
        const md = (Math.abs(u - gx) + Math.abs(v - gy)) / (gr * 1.32);
        if (md < 1.0) {
          inGem = true;
          gemDepth = Math.max(gemDepth, 1.0 - md);
        } else if (md < 1.32) {
          inRim = true;
        }
      }
      if (inGem) {
        const facet = speckle(u, v, 34, 0.66, 3541);
        const col = gradientRamp(smoothstep(0.05, 0.9, gemDepth * 0.75 + facet * 0.4), [
          [0.0, [22, 148, 178]],
          [0.45, [64, 218, 236]],
          [0.82, [154, 246, 252]],
          [1.0, [238, 254, 255]],
        ]);
        r = col[0] + facet * 28;
        g = col[1] + facet * 20;
        b = col[2] + facet * 12;
        h = 0.74 + gemDepth * 0.22;
        ao = 1.0;
        rough = clamp(0.14 - gemDepth * 0.06, 0.06, 0.28);
        metal = 0.35;
      } else {
        const rimDark = inRim ? 0.68 : 1.0;
        r = (stoneBase + quartz * 22) * rimDark;
        g = (stoneBase + 2 + quartz * 24) * rimDark;
        b = (stoneBase + 10 + quartz * 28) * rimDark;
        h = (0.50 + meso * 0.18 - cracks * 0.32) * (inRim ? 0.72 : 1.0);
        ao = bevAO * (inRim ? 0.66 : 1.0 - cracks * 0.35);
        rough = clamp(0.84 - quartz * 0.26, 0.48, 0.95);
      }
      break;
    }

    case TILE_INDEX.COBBLESTONE: {
      const cobble = worley2D(u * 4.5 + (macro - 0.5) * 0.35, v * 4.5 + (meso - 0.5) * 0.35, 5, 3607);
      const edge = cobble.f2 - cobble.f1;
      const mortar = 1.0 - smoothstep(0.04, 0.13, edge);
      const stoneShade = 84 + cobble.cellId * 52 + (micro - 0.5) * 18;
      const moss = smoothstep(0.74, 0.9, macro) * mortar * 0.45;
      r = (stoneShade * (1.0 - mortar * 0.55) - moss * 22) + (grain - 0.5) * 10;
      g = (stoneShade * (1.0 - mortar * 0.55) + moss * 26) + (grain - 0.5) * 10;
      b = ((stoneShade + 4) * (1.0 - mortar * 0.55) - moss * 26) + (grain - 0.5) * 10;
      h = clamp(0.68 * (1.0 - mortar * 0.72) + micro * 0.14, 0.06, 0.96);
      ao = bevAO * (1.0 - mortar * 0.62);
      rough = clamp(0.82 + mortar * 0.14 - (1 - mortar) * 0.1, 0.48, 0.98);
      break;
    }

    case TILE_INDEX.STONE_BRICKS: {
      const row = Math.floor(v * 4.0);
      const uOff = (u + (row % 2) * 0.5) % 1.0;
      const fx = (uOff * 2.0) % 1.0;
      const fy = (v * 4.0) % 1.0;
      const dX = Math.min(fx, 1.0 - fx);
      const dY = Math.min(fy, 1.0 - fy);
      const joint = 1.0 - smoothstep(0.025, 0.065, Math.min(dX * 1.4, dY));
      const brickId = hash2D(Math.floor(uOff * 2.0) + row * 7, row, 3671);
      const chip = crackNetwork(u, v, 6, 3691) * 0.35;
      const tone = 112 + (brickId - 0.5) * 28 + macro * 18 + (micro - 0.5) * 14;
      const mult = (1.0 - joint * 0.58) * (1.0 - chip * 0.4);
      r = tone * mult;
      g = (tone + 1) * mult;
      b = (tone + 5) * mult;
      h = clamp(0.72 * (1.0 - joint * 0.74) - chip * 0.25 + micro * 0.08, 0.05, 0.96);
      ao = bevAO * (1.0 - joint * 0.65);
      rough = clamp(0.74 + joint * 0.2, 0.45, 0.96);
      break;
    }

    case TILE_INDEX.GLASS: {
      const border = Math.min(u, 1.0 - u, v, 1.0 - v);
      const isFrame = border < 0.075;
      const isInnerRim = border >= 0.075 && border < 0.11;
      // Crisp diagonal glass specular glint streaks inside the clear pane
      const diag1 = Math.abs((u - 0.24) - (v - 0.72)) < 0.026 && u > 0.14 && u < 0.36;
      const diag2 = Math.abs((u - 0.68) - (v - 0.26)) < 0.022 && u > 0.60 && u < 0.78;
      if (isFrame) {
        r = 186 + (micro - 0.5) * 22;
        g = 216 + (micro - 0.5) * 20;
        b = 228 + (micro - 0.5) * 18;
        a = 255;
        h = 0.78;
        ao = 0.92;
        rough = 0.24;
        metal = 0.18;
      } else if (isInnerRim || diag1 || diag2) {
        r = 224;
        g = 246;
        b = 255;
        a = 255;
        h = 0.58;
        ao = 1.0;
        rough = 0.10;
        metal = 0.08;
      } else {
        r = 210;
        g = 238;
        b = 248;
        a = 0;
        h = 0.5;
        ao = 1.0;
        rough = 0.08;
      }
      break;
    }

    case TILE_INDEX.DOOR_BOTTOM:
    case TILE_INDEX.DOOR_TOP: {
      const isTop = tileIdx === TILE_INDEX.DOOR_TOP;
      const edge = Math.min(u, 1.0 - u, v, 1.0 - v);
      const grainW = directionalStreaks(u, v, Math.PI * 0.5, 4, 24, 3733 + tileIdx, 16);
      const plankSeam = Math.abs((u * 4.0) % 1.0 - 0.5) > 0.45 ? 1 : 0;
      const ironBand =
        (!isTop && Math.abs(v - 0.22) < 0.045) ||
        (isTop && Math.abs(v - 0.86) < 0.045);
      const knob = !isTop && Math.hypot(u - 0.82, v - 0.86) < 0.065;
      // Upper half has 2x2 framed window cutouts for sightline through closed doors
      const winX = (u > 0.18 && u < 0.45) || (u > 0.55 && u < 0.82);
      const winY = (v > 0.20 && v < 0.48) || (v > 0.56 && v < 0.78);
      if (isTop && winX && winY) {
        a = 0;
        r = 210; g = 235; b = 245;
        h = 0.5;
        rough = 0.12;
      } else if (knob) {
        r = 218; g = 182; b = 78;
        h = 0.92;
        rough = 0.22;
        metal = 0.88;
      } else if (ironBand) {
        r = 68; g = 72; b = 78;
        h = 0.82;
        rough = 0.42;
        metal = 0.84;
      } else {
        const frame = edge < 0.11;
        const woodShade = (frame ? 0.82 : 1.0) * (1.0 - plankSeam * 0.28);
        const wc = gradientRamp(grainW * 0.75 + micro * 0.25, [
          [0.0, [94, 62, 34]],
          [0.5, [142, 98, 56]],
          [1.0, [176, 128, 76]],
        ]);
        r = wc[0] * woodShade;
        g = wc[1] * woodShade;
        b = wc[2] * woodShade;
        h = frame ? 0.74 : 0.52 + grainW * 0.18 - plankSeam * 0.22;
        ao = bevAO * (1.0 - plankSeam * 0.38);
        rough = 0.76;
      }
      break;
    }

    case TILE_INDEX.LADDER: {
      const isRail = (u > 0.12 && u < 0.26) || (u > 0.74 && u < 0.88);
      const rungDist = Math.abs(((v * 4.0) % 1.0) - 0.5);
      const isRung = rungDist < 0.15 && u > 0.14 && u < 0.86;
      if (isRail || isRung) {
        const woodG = directionalStreaks(u, v, isRail ? Math.PI * 0.5 : 0, 4, 24, 3797, 16);
        const shade = isRail ? 0.92 : 1.06;
        r = (138 + woodG * 38) * shade;
        g = (96 + woodG * 28) * shade;
        b = (54 + woodG * 18) * shade;
        h = isRung ? 0.78 : 0.64;
        ao = 0.9;
        rough = 0.74;
      } else {
        a = 0;
        r = 0; g = 0; b = 0;
      }
      break;
    }

    case TILE_INDEX.STALACTITE: {
      const streaks = directionalStreaks(u, v, Math.PI * 0.5, 4, 18, 3847, 16);
      const wet = smoothstep(0.55, 0.85, macro);
      const col = gradientRamp(streaks * 0.65 + meso * 0.35, [
        [0.0, [96, 86, 76]],
        [0.5, [136, 124, 110]],
        [1.0, [172, 160, 144]],
      ]);
      r = col[0] * (1.0 - wet * 0.14);
      g = col[1] * (1.0 - wet * 0.12);
      b = col[2] * (1.0 - wet * 0.08);
      h = 0.45 + streaks * 0.42;
      ao = bevAO * (0.78 + 0.22 * streaks);
      rough = clamp(0.68 - wet * 0.34, 0.22, 0.86);
      break;
    }

    case TILE_INDEX.STORAGE_CHEST_TOP:
    case TILE_INDEX.STORAGE_CHEST_SIDE:
    case TILE_INDEX.STORAGE_CHEST_FRONT: {
      const border = Math.min(u, 1.0 - u, v, 1.0 - v);
      const isBand = border < 0.085 || (tileIdx !== TILE_INDEX.STORAGE_CHEST_TOP && Math.abs(v - 0.64) < 0.032);
      const isLatch =
        tileIdx === TILE_INDEX.STORAGE_CHEST_FRONT &&
        Math.abs(u - 0.5) < 0.085 &&
        v > 0.52 &&
        v < 0.72;
      const woodG = directionalStreaks(u, v, 0.0, 5, 22, 3911 + tileIdx, 16);
      const plankLine = Math.abs(((v * 4.0) % 1.0) - 0.5) > 0.45 ? 1 : 0;
      if (isLatch) {
        r = 186; g = 192; b = 202;
        h = 0.94;
        ao = 1.0;
        rough = 0.28;
        metal = 0.88;
      } else if (isBand) {
        r = 66 + micro * 18;
        g = 70 + micro * 18;
        b = 76 + micro * 20;
        h = 0.80;
        ao = 0.85;
        rough = 0.42;
        metal = 0.82;
      } else {
        const wc = gradientRamp(woodG * 0.7 + micro * 0.3, [
          [0.0, [118, 78, 42]],
          [0.5, [164, 114, 62]],
          [1.0, [196, 146, 86]],
        ]);
        const mult = 1.0 - plankLine * 0.24;
        r = wc[0] * mult;
        g = wc[1] * mult;
        b = wc[2] * mult;
        h = 0.52 + woodG * 0.22 - plankLine * 0.18;
        ao = bevAO * (1.0 - plankLine * 0.32);
        rough = 0.74;
      }
      break;
    }

    case TILE_INDEX.SPRUCE_WOOD_SIDE: {
      // Deep dark reddish-brown coniferous bark with vertical fissures & resin flecks
      const furrow = ridgedNoise2D(u * 10, v * 3.5, 3, 6101, 10);
      const streak = directionalStreaks(u, v, 0.04, 14, 28, 6113, 14);
      const scale = worley2D(u * 9, v * 5, 9, 6131);
      const t = clamp(furrow * 0.55 + streak * 0.3 + (1 - scale.f1) * 0.25, 0, 1);
      const col = gradientRamp(t, [
        [0.0, [34, 22, 14]],
        [0.45, [62, 41, 25]],
        [0.8, [84, 56, 35]],
        [1.0, [98, 68, 44]],
      ]);
      r = col[0]; g = col[1]; b = col[2];
      h = 0.22 + t * 0.7;
      ao = bevAO * (0.65 + 0.35 * t);
      rough = 0.88 - streak * 0.1;
      break;
    }

    case TILE_INDEX.SPRUCE_WOOD_TOP: {
      // Dark spruce growth rings with deep bark rim
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy);
      const warp = fbm2D(u * 8, v * 8, 2, 2.0, 0.5, 6203) * 0.04;
      const rd = dist + warp;
      if (rd > 0.43) {
        r = 52 + meso * 18;
        g = 35 + meso * 12;
        b = 22 + meso * 8;
        h = 0.65 + micro * 0.25;
        rough = 0.9;
      } else {
        const ring = Math.sin(rd * 58) * 0.5 + 0.5;
        const col = gradientRamp(ring * 0.65 + macro * 0.35, [
          [0.0, [110, 78, 48]],
          [0.5, [146, 108, 68]],
          [1.0, [172, 132, 86]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.45 + ring * 0.28;
        rough = 0.74;
      }
      break;
    }

    case TILE_INDEX.SPRUCE_LEAVES: {
      // Dense alpine pine needles (cutout alpha with dark evergreen depth)
      const cluster = worley2D(u * 8, v * 8, 8, 6301);
      const needle = directionalStreaks(u, v, 0.55, 16, 36, 6317, 16);
      const needle2 = directionalStreaks(u, v, -0.55, 16, 36, 6329, 16);
      const density = (1 - cluster.f1) * 0.6 + Math.max(needle, needle2) * 0.55 + macro * 0.25;
      if (density < 0.38) {
        a = 0;
        r = 26; g = 54; b = 36;
      } else {
        const shade = clamp((density - 0.35) * 1.45, 0, 1);
        const col = gradientRamp(shade, [
          [0.0, [28, 56, 38]],
          [0.45, [42, 78, 52]],
          [0.82, [58, 102, 68]],
          [1.0, [84, 124, 92]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.3 + shade * 0.6;
        ao = 0.65 + shade * 0.35;
        rough = 0.78;
      }
      break;
    }

    case TILE_INDEX.SPRUCE_PLANKS: {
      // Rich dark chocolate-walnut planks with crisp horizontal board seams
      const row = Math.floor(v * 4);
      const rv = (v * 4) % 1;
      const offset = (row % 2) * 0.5;
      const ru = (u + offset) % 1;
      const seamH = rv < 0.06 || rv > 0.94 ? 1 : 0;
      const seamV = ru < 0.035 || ru > 0.965 ? 1 : 0;
      const seam = Math.max(seamH, seamV);
      const woodGrain = directionalStreaks(ru, rv, 0.02, 4, 26, 6401 + row * 19, 8);
      const boardVar = hash2D(row, Math.floor((u + offset) * 2), 6421) * 0.16;
      const col = gradientRamp(clamp(woodGrain * 0.65 + macro * 0.2 + boardVar, 0, 1), [
        [0.0, [86, 56, 34]],
        [0.5, [112, 76, 46]],
        [1.0, [134, 94, 58]],
      ]);
      const mult = seam ? 0.52 : 1.0;
      r = col[0] * mult; g = col[1] * mult; b = col[2] * mult;
      h = seam ? 0.15 : 0.55 + woodGrain * 0.25;
      ao = bevAO * (seam ? 0.55 : 0.96);
      rough = 0.72 - woodGrain * 0.12;
      break;
    }

    case TILE_INDEX.BIRCH_WOOD_SIDE: {
      // Authentic peeling silver-ivory birch bark with naturally scattered horizontal dark lenticels & bark knots
      const paperBand = fbm2D(u * 4, v * 20, 3, 2.0, 0.52, 6503, 4);
      const finePeel = directionalStreaks(u, v, Math.PI * 0.5, 4, 34, 6521, 8);
      const warmTint = fbm2D(u * 3, v * 6, 2, 2.0, 0.5, 6547, 3);

      // Base papery white-silver bark with subtle cream/grey strata so no face looks flat
      const baseLum = 216 + paperBand * 24 + (finePeel - 0.5) * 14 - micro * 7;
      let br = baseLum + warmTint * 6;
      let bg = baseLum - 1 + warmTint * 3;
      let bb = baseLum - 7 - warmTint * 4;

      // Subtle horizontal peeling paper seam lines
      const peelEdge = smoothstep(0.76, 0.90, ridgedNoise2D(u * 4, v * 16, 2, 6563, 4));
      br -= peelEdge * 18;
      bg -= peelEdge * 19;
      bb -= peelEdge * 20;

      // Seamlessly tiling scattered horizontal dark charcoal-brown lenticels across 14 organic rows
      let slitMask = 0;
      let haloMask = 0;
      const rows = 14;
      const rowPos = v * rows;
      const baseRow = Math.floor(rowPos);

      for (let dr = -1; dr <= 1; dr++) {
        const rr = ((baseRow + dr) % rows + rows) % rows;
        const dashesInRow = 3;
        for (let k = 0; k < dashesInRow; k++) {
          const seedCell = rr * 31 + k * 97;
          const uCenter = hash2D(seedCell, 13, 6601);
          const vJitter = (hash2D(seedCell, 29, 6619) - 0.5) * 0.55;
          const vCenter = (baseRow + dr + 0.5 + vJitter) / rows;
          const isKnot = hash2D(seedCell, 47, 6637) > 0.86;
          const halfLen = isKnot
            ? 0.08 + hash2D(seedCell, 61, 6653) * 0.08
            : 0.045 + hash2D(seedCell, 73, 6673) * 0.105;
          const halfThick = isKnot
            ? 0.020 + hash2D(seedCell, 83, 6689) * 0.016
            : 0.008 + hash2D(seedCell, 97, 6703) * 0.009;

          // Shortest wrap-around horizontal distance in [0, 0.5]
          let du = u - uCenter;
          if (du > 0.5) du -= 1.0;
          if (du < -0.5) du += 1.0;
          const dv = v - vCenter + (meso - 0.5) * 0.008;

          const nx = du / halfLen;
          const ny = dv / halfThick;
          // Tapered diamond-oval lenticel silhouette
          const dist = Math.sqrt(nx * nx + ny * ny * 1.15);
          const roughnessEdge = (micro - 0.5) * 0.24;
          const core = 1.0 - smoothstep(0.55 + roughnessEdge, 1.02 + roughnessEdge, dist);
          const halo = 1.0 - smoothstep(0.85, 1.45, dist);
          const strength = isKnot ? 1.0 : 0.72 + hash2D(seedCell, 113, 6719) * 0.28;
          if (core * strength > slitMask) slitMask = core * strength;
          if (halo * (isKnot ? 0.65 : 0.35) > haloMask) haloMask = halo * (isKnot ? 0.65 : 0.35);
        }
      }

      // Apply soft warm-grey peeling halo around dark bark lenticels
      br = br * (1 - haloMask * 0.24) + haloMask * 0.24 * 145;
      bg = bg * (1 - haloMask * 0.26) + haloMask * 0.26 * 136;
      bb = bb * (1 - haloMask * 0.28) + haloMask * 0.28 * 122;

      // Apply crisp dark charcoal-espresso lenticels & knots
      const barkDark = clamp(slitMask, 0, 1);
      r = br * (1 - barkDark * 0.84) + barkDark * 0.84 * 46;
      g = bg * (1 - barkDark * 0.85) + barkDark * 0.85 * 40;
      b = bb * (1 - barkDark * 0.86) + barkDark * 0.86 * 35;

      h = 0.68 - barkDark * 0.42 - peelEdge * 0.10 + (finePeel - 0.5) * 0.08;
      ao = bevAO * (1 - barkDark * 0.36 - haloMask * 0.08);
      rough = clamp(0.72 + barkDark * 0.20 + peelEdge * 0.06, 0.5, 0.98);
      break;
    }

    case TILE_INDEX.BIRCH_WOOD_TOP: {
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy);
      const warp = fbm2D(u * 8, v * 8, 2, 2.0, 0.5, 6551) * 0.035;
      const rd = dist + warp;
      if (rd > 0.43) {
        const bark = 216 + meso * 24;
        r = bark; g = bark - 4; b = bark - 12;
        h = 0.64;
        rough = 0.72;
      } else {
        const ring = Math.sin(rd * 54) * 0.5 + 0.5;
        const col = gradientRamp(ring * 0.65 + macro * 0.35, [
          [0.0, [196, 174, 134]],
          [0.5, [218, 198, 158]],
          [1.0, [234, 218, 180]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.48 + ring * 0.22;
        rough = 0.68;
      }
      break;
    }

    case TILE_INDEX.BIRCH_LEAVES: {
      // Airy bright spring-green birch foliage with sunlit highlights
      const cluster = worley2D(u * 7, v * 7, 7, 6607);
      const leafTex = fbm2D(u * 14, v * 14, 3, 2.0, 0.5, 6619, 14);
      const density = (1 - cluster.f1) * 0.65 + leafTex * 0.52;
      if (density < 0.44) {
        a = 0;
        r = 90; g = 152; b = 62;
      } else {
        const shade = clamp((density - 0.4) * 1.65, 0, 1);
        const col = gradientRamp(shade, [
          [0.0, [84, 138, 56]],
          [0.5, [118, 178, 76]],
          [0.85, [154, 206, 98]],
          [1.0, [182, 224, 122]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.35 + shade * 0.55;
        ao = 0.72 + shade * 0.28;
        rough = 0.68;
      }
      break;
    }

    case TILE_INDEX.BIRCH_PLANKS: {
      // Bright Scandinavian pale honey-cream planks
      const row = Math.floor(v * 4);
      const rv = (v * 4) % 1;
      const offset = (row % 2) * 0.5;
      const ru = (u + offset) % 1;
      const seamH = rv < 0.055 || rv > 0.945 ? 1 : 0;
      const seamV = ru < 0.032 || ru > 0.968 ? 1 : 0;
      const seam = Math.max(seamH, seamV);
      const woodGrain = directionalStreaks(ru, rv, 0.015, 4, 24, 6701 + row * 17, 8);
      const boardVar = hash2D(row, Math.floor((u + offset) * 2), 6719) * 0.14;
      const col = gradientRamp(clamp(woodGrain * 0.6 + macro * 0.22 + boardVar, 0, 1), [
        [0.0, [186, 166, 126]],
        [0.5, [212, 194, 152]],
        [1.0, [230, 214, 174]],
      ]);
      const mult = seam ? 0.62 : 1.0;
      r = col[0] * mult; g = col[1] * mult; b = col[2] * mult;
      h = seam ? 0.18 : 0.56 + woodGrain * 0.22;
      ao = bevAO * (seam ? 0.62 : 0.98);
      rough = 0.64 - woodGrain * 0.1;
      break;
    }

    case TILE_INDEX.SWAMP_MUD: {
      // Moist dark peat-mud with subtle wet sheen puddles and organic roots
      const puddle = smoothstep(0.62, 0.78, macro);
      const clod = worley2D(u * 8, v * 8, 8, 6803);
      const peat = clamp(meso * 0.6 + (1 - clod.f1) * 0.4, 0, 1);
      const col = gradientRamp(peat, [
        [0.0, [48, 43, 35]],
        [0.5, [68, 61, 49]],
        [1.0, [86, 78, 62]],
      ]);
      r = col[0] * (1 - puddle * 0.18);
      g = col[1] * (1 - puddle * 0.15) + puddle * 6;
      b = col[2] * (1 - puddle * 0.12);
      h = 0.28 + peat * 0.48 - puddle * 0.2;
      ao = bevAO * (0.75 + 0.25 * peat);
      rough = 0.88 - puddle * 0.52;
      break;
    }

    case TILE_INDEX.LILY_PAD: {
      // Circular floating lily pad with classic V-notch & radial leaf veins
      const dx = u - 0.5;
      const dy = v - 0.5;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const edgeRipple = Math.sin(ang * 7) * 0.022 + Math.cos(ang * 11) * 0.014;
      const inNotch = dx > 0 && Math.abs(dy) < dx * 0.42;
      if (dist > 0.44 + edgeRipple || inNotch) {
        a = 0;
        r = 52; g = 112; b = 46;
      } else {
        const vein = Math.pow(Math.abs(Math.sin(ang * 9)), 8);
        const rim = smoothstep(0.36, 0.44, dist);
        const col = gradientRamp(clamp(0.45 + vein * 0.35 + macro * 0.25 - rim * 0.22, 0, 1), [
          [0.0, [44, 96, 40]],
          [0.5, [62, 128, 52]],
          [1.0, [94, 162, 72]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.55 + vein * 0.25 - rim * 0.12;
        ao = 0.85 + 0.15 * (1 - rim);
        rough = 0.48;
      }
      break;
    }

    case TILE_INDEX.VINE: {
      // Trailing swamp vines with hanging stem strands and small mossy leaves
      const strand1 = Math.abs(u - (0.22 + Math.sin(v * 9.5) * 0.05)) < 0.042;
      const strand2 = Math.abs(u - (0.55 + Math.cos(v * 8.0 + 1.2) * 0.06)) < 0.045;
      const strand3 = Math.abs(u - (0.82 + Math.sin(v * 11.0 + 2.4) * 0.045)) < 0.038;
      const leafBlob = worley2D(u * 9, v * 9, 9, 6911);
      const nearStrand =
        Math.abs(u - (0.22 + Math.sin(v * 9.5) * 0.05)) < 0.13 ||
        Math.abs(u - (0.55 + Math.cos(v * 8.0 + 1.2) * 0.06)) < 0.14 ||
        Math.abs(u - (0.82 + Math.sin(v * 11.0 + 2.4) * 0.045)) < 0.12;
      const isLeaf = nearStrand && leafBlob.f1 < 0.36 && v < 0.94;
      if (!strand1 && !strand2 && !strand3 && !isLeaf) {
        a = 0;
        r = 56; g = 88; b = 42;
      } else {
        const shade = clamp(meso * 0.65 + (isLeaf ? 0.35 : 0.1), 0, 1);
        const col = gradientRamp(shade, [
          [0.0, [48, 76, 36]],
          [0.5, [68, 104, 48]],
          [1.0, [94, 134, 62]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = isLeaf ? 0.68 : 0.46;
        ao = 0.82;
        rough = 0.72;
      }
      break;
    }

    case TILE_INDEX.BED_TOP_HEAD: {
      // Crisp quilted ivory-white cotton linen for mattress, folded sheet cuff, and 3D pillow
      const weave = (Math.sin(u * 130) * Math.sin(v * 130)) * 0.5 + 0.5;
      const softFold = fbm2D(u * 5, v * 5, 2, 2.0, 0.5, 6947, 5);
      const edgeShade = bevelMask(u, v, 0.09);
      const lum = 228 + softFold * 16 + weave * 7 - grain * 4 - (1 - edgeShade) * 14;
      r = lum;
      g = lum - 3;
      b = lum - 9;
      h = 0.56 + softFold * 0.24 + weave * 0.08;
      ao = 0.84 + edgeShade * 0.16;
      rough = 0.88;
      break;
    }

    case TILE_INDEX.BED_TOP_FOOT: {
      // Plush quilted crimson wool duvet with subtle diamond stitching & woven textile grain
      const weave = (Math.sin(u * 124) * Math.sin(v * 124)) * 0.5 + 0.5;
      const du = (u + v) * 3.0;
      const dv = (u - v + 2.0) * 3.0;
      const stitchA = Math.abs((du % 1) - 0.5);
      const stitchB = Math.abs((dv % 1) - 0.5);
      const stitch = stitchA > 0.455 || stitchB > 0.455 ? 0.16 : 0;
      const puff = clamp(1.0 - (stitchA * stitchA + stitchB * stitchB) * 1.4, 0, 1);
      const col = gradientRamp(clamp(weave * 0.32 + macro * 0.34 + puff * 0.34 - stitch, 0, 1), [
        [0.0, [132, 24, 28]],
        [0.45, [172, 34, 38]],
        [0.85, [198, 48, 48]],
        [1.0, [214, 62, 58]],
      ]);
      r = col[0];
      g = col[1];
      b = col[2];
      h = 0.48 + puff * 0.34 + weave * 0.08 - stitch * 0.4;
      ao = bevAO * (0.86 + puff * 0.14 - stitch * 0.65);
      rough = 0.9;
      break;
    }

    case TILE_INDEX.BED_SIDE: {
      // Upright bed profile (v = 1 is TOP, v = 0 is BOTTOM): crimson blanket top, white sheet trim, oak rail bottom
      const weave = (Math.sin(u * 110) * Math.sin(v * 110)) * 0.5 + 0.5;
      if (v > 0.52) {
        const col = gradientRamp(clamp(weave * 0.4 + macro * 0.45, 0, 1), [
          [0.0, [142, 26, 30]],
          [0.5, [178, 36, 40]],
          [1.0, [202, 50, 50]],
        ]);
        r = col[0]; g = col[1]; b = col[2];
        h = 0.60 + weave * 0.12;
        rough = 0.9;
      } else if (v > 0.34) {
        const lum = 226 + weave * 8;
        r = lum; g = lum - 3; b = lum - 9;
        h = 0.55;
        rough = 0.86;
      } else {
        const woodGrain = directionalStreaks(u, v, 0.02, 4, 24, 6971, 8);
        r = 128 + woodGrain * 34;
        g = 86 + woodGrain * 24;
        b = 48 + woodGrain * 14;
        h = 0.48 + woodGrain * 0.24;
        rough = 0.72;
      }
      break;
    }

    case TILE_INDEX.BED_END: {
      // Warm crafted oak bed frame / headboard carpentry with rich wood grain & soft beveled panel
      const isFrame = u < 0.11 || u > 0.89 || v < 0.12 || v > 0.88;
      const woodGrain = directionalStreaks(u, v, 0.02, 4, 26, 6997, 8);
      const col = gradientRamp(clamp(woodGrain * 0.65 + macro * 0.25 + meso * 0.1, 0, 1), [
        [0.0, [106, 68, 36]],
        [0.5, [138, 92, 50]],
        [1.0, [164, 114, 64]],
      ]);
      const mult = isFrame ? 0.86 : 1.0;
      r = col[0] * mult;
      g = col[1] * mult;
      b = col[2] * mult;
      h = isFrame ? 0.72 : 0.50 + woodGrain * 0.22;
      ao = bevAO * (isFrame ? 0.92 : 0.86);
      rough = 0.68 - woodGrain * 0.08;
      break;
    }
  }

  return {
    r: clamp(Math.round(r), 0, 255),
    g: clamp(Math.round(g), 0, 255),
    b: clamp(Math.round(b), 0, 255),
    a: clamp(Math.round(a), 0, 255),
    h: clamp(h, 0, 1),
    ao: clamp(ao, 0, 1),
    rough: clamp(rough, 0.05, 1),
    metal: clamp(metal, 0, 1),
  };
}

export function generatePBRAtlases(tileSize: number, maxAnisotropy: number): PBRAtlasSet {
  const pad = 4;
  const gridCols = 9;
  const slotSize = tileSize + pad * 2;
  const atlasPx = gridCols * slotSize;
  const ss = tileSize <= 64 ? 4 : 2; // 4x4 supersampling up to 64x64, 2x2 for 128x128 (256x256 effective)

  const cAlbedo = document.createElement('canvas');
  const cNormal = document.createElement('canvas');
  const cORM = document.createElement('canvas');
  const cHeight = document.createElement('canvas');
  for (const c of [cAlbedo, cNormal, cORM, cHeight]) {
    c.width = atlasPx;
    c.height = atlasPx;
  }

  const ctxA = cAlbedo.getContext('2d')!;
  const ctxN = cNormal.getContext('2d')!;
  const ctxO = cORM.getContext('2d')!;
  const ctxH = cHeight.getContext('2d')!;

  const imgA = ctxA.createImageData(atlasPx, atlasPx);
  const imgN = ctxN.createImageData(atlasPx, atlasPx);
  const imgO = ctxO.createImageData(atlasPx, atlasPx);
  const imgH = ctxH.createImageData(atlasPx, atlasPx);

  const numTiles = 67;
  const tileAvgColors: THREE.Color[] = [];
  const heightBuf = new Float32Array(tileSize * tileSize);

  for (let t = 0; t < numTiles; t++) {
    const col = t % gridCols;
    const row = Math.floor(t / gridCols);
    const ox = col * slotSize + pad;
    const oy = row * slotSize + pad;

    let sumR = 0, sumG = 0, sumB = 0, count = 0;

    // 1. Sample tile core with supersampling
    for (let y = 0; y < tileSize; y++) {
      for (let x = 0; x < tileSize; x++) {
        let sr = 0, sg = 0, sb = 0, sa = 0, sh = 0, sao = 0, srough = 0, smetal = 0;
        let opaqueSamples = 0;

        for (let sy = 0; sy < ss; sy++) {
          for (let sx = 0; sx < ss; sx++) {
            const u = (x + (sx + 0.5) / ss) / tileSize;
            const v = 1.0 - (y + (sy + 0.5) / ss) / tileSize;
            const p = sampleTilePixel(t, u, v);
            if (p.a > 127) {
              sr += p.r;
              sg += p.g;
              sb += p.b;
              opaqueSamples++;
            }
            sa += p.a;
            sh += p.h;
            sao += p.ao;
            srough += p.rough;
            smetal += p.metal;
          }
        }

        const totalSamples = ss * ss;
        const alphaOut = Math.round(sa / totalSamples);
        const rOut = opaqueSamples > 0 ? Math.round(sr / opaqueSamples) : 0;
        const gOut = opaqueSamples > 0 ? Math.round(sg / opaqueSamples) : 0;
        const bOut = opaqueSamples > 0 ? Math.round(sb / opaqueSamples) : 0;
        const hOut = sh / totalSamples;
        const aoOut = Math.round((sao / totalSamples) * 255);
        const roughOut = Math.round((srough / totalSamples) * 255);
        const metalOut = Math.round((smetal / totalSamples) * 255);

        heightBuf[y * tileSize + x] = hOut;

        if (alphaOut > 127) {
          sumR += rOut;
          sumG += gOut;
          sumB += bOut;
          count++;
        }

        const ax = ox + x;
        const ay = oy + y;
        const idx = (ay * atlasPx + ax) * 4;

        imgA.data[idx] = rOut;
        imgA.data[idx + 1] = gOut;
        imgA.data[idx + 2] = bOut;
        imgA.data[idx + 3] = alphaOut;

        imgO.data[idx] = aoOut; // R = Occlusion
        imgO.data[idx + 1] = roughOut; // G = Roughness
        imgO.data[idx + 2] = metalOut; // B = Metalness
        imgO.data[idx + 3] = 255;

        const hByte = Math.round(hOut * 255);
        imgH.data[idx] = hByte;
        imgH.data[idx + 1] = hByte;
        imgH.data[idx + 2] = hByte;
        imgH.data[idx + 3] = 255;
      }
    }

    tileAvgColors[t] = count > 0
      ? new THREE.Color(sumR / (count * 255), sumG / (count * 255), sumB / (count * 255))
      : new THREE.Color(0.5, 0.5, 0.5);

    // 2. Compute Normal Map via Sobel operator from heightBuf
    const strength = tileSize <= 16 ? 2.2 : 3.2;
    for (let y = 0; y < tileSize; y++) {
      for (let x = 0; x < tileSize; x++) {
        const xm = (x - 1 + tileSize) % tileSize;
        const xp = (x + 1) % tileSize;
        const ym = (y - 1 + tileSize) % tileSize;
        const yp = (y + 1) % tileSize;

        const tl = heightBuf[ym * tileSize + xm];
        const tc = heightBuf[ym * tileSize + x];
        const tr = heightBuf[ym * tileSize + xp];
        const ml = heightBuf[y * tileSize + xm];
        const mr = heightBuf[y * tileSize + xp];
        const bl = heightBuf[yp * tileSize + xm];
        const bc = heightBuf[yp * tileSize + x];
        const br = heightBuf[yp * tileSize + xp];

        const dX = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
        const dY = (bl + 2 * bc + br) - (tl + 2 * tc + tr);

        let nx = -dX * strength;
        let ny = dY * strength;
        let nz = 1.0;
        const len = Math.hypot(nx, ny, nz);
        nx /= len; ny /= len; nz /= len;

        const idx = ((oy + y) * atlasPx + (ox + x)) * 4;
        imgN.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        imgN.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        imgN.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        imgN.data[idx + 3] = 255;
      }
    }

    // 3. Edge-clamp 4px padding around tile to prevent mipmap bleeding
    const slotX0 = col * slotSize;
    const slotY0 = row * slotSize;
    for (const img of [imgA, imgN, imgO, imgH]) {
      for (let py = 0; py < slotSize; py++) {
        const sy = clamp(py - pad, 0, tileSize - 1);
        for (let px = 0; px < slotSize; px++) {
          if (px >= pad && px < pad + tileSize && py >= pad && py < pad + tileSize) continue;
          const sx = clamp(px - pad, 0, tileSize - 1);
          const srcIdx = ((oy + sy) * atlasPx + (ox + sx)) * 4;
          const dstIdx = ((slotY0 + py) * atlasPx + (slotX0 + px)) * 4;
          img.data[dstIdx] = img.data[srcIdx];
          img.data[dstIdx + 1] = img.data[srcIdx + 1];
          img.data[dstIdx + 2] = img.data[srcIdx + 2];
          img.data[dstIdx + 3] = img.data[srcIdx + 3];
        }
      }
    }
  }

  ctxA.putImageData(imgA, 0, 0);
  ctxN.putImageData(imgN, 0, 0);
  ctxO.putImageData(imgO, 0, 0);
  ctxH.putImageData(imgH, 0, 0);

  const mkTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(16, maxAnisotropy);
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const albedo = mkTex(cAlbedo, true);
  const normal = mkTex(cNormal, false);
  const orm = mkTex(cORM, false);
  const height = mkTex(cHeight, false);

  return {
    albedo,
    normal,
    orm,
    height,
    tileSize,
    pad,
    gridCols,
    atlasPx,
    tileAvgColors,
    dispose: () => {
      albedo.dispose();
      normal.dispose();
      orm.dispose();
      height.dispose();
    },
  };
}

// Compute UV rectangle in [0..1] inside padded atlas for a tile index
export function getTileUVRect(tileIdx: number, atlas: PBRAtlasSet): { u0: number; v0: number; u1: number; v1: number } {
  const col = tileIdx % atlas.gridCols;
  const row = Math.floor(tileIdx / atlas.gridCols);
  const slotSize = atlas.tileSize + atlas.pad * 2;
  const x0 = col * slotSize + atlas.pad;
  const y0 = row * slotSize + atlas.pad;
  return {
    u0: x0 / atlas.atlasPx,
    v0: y0 / atlas.atlasPx,
    u1: (x0 + atlas.tileSize) / atlas.atlasPx,
    v1: (y0 + atlas.tileSize) / atlas.atlasPx,
  };
}

// 256x256 World-Space Macro Variation Texture (breaks tiling repetition)
export function generateMacroNoiseTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n1 = fbm2D(u * 6, v * 6, 4, 2.0, 0.5, 4444, 6);
      const n2 = fbm2D(u * 14, v * 14, 3, 2.0, 0.5, 5555, 14);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(n1 * 255); // Albedo modulation
      data[idx + 1] = Math.round(n2 * 255); // Roughness modulation
      data[idx + 2] = Math.round((0.5 + 0.5 * Math.sin(u * Math.PI * 4 + n1 * 4)) * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// 512x512 Seamless Procedural Cloud Texture (density + gradient for self-shadowing)
export function generateCloudTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const base = fbm2D(u * 5, v * 5, 5, 2.05, 0.52, 8888, 5);
      const billow = 1.0 - worley2D(u * 6, v * 6, 6, 9999).f1;
      const density = clamp(base * 0.72 + billow * 0.35 - 0.1, 0, 1);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(density * 255);
      data[idx + 1] = Math.round(base * 255);
      data[idx + 2] = Math.round(billow * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// 10-Stage Mining Crack Atlas (10 tiles horizontally in 640x64)
export function generateCrackStagesTexture(): THREE.CanvasTexture {
  const stageSize = 64;
  const stages = 10;
  const canvas = document.createElement('canvas');
  canvas.width = stageSize * stages;
  canvas.height = stageSize;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let s = 0; s < stages; s++) {
    const ox = s * stageSize;
    const progress = (s + 1) / stages;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, stageSize, stageSize);
    ctx.clip();

    const branches = 4 + Math.floor(progress * 10);
    for (let b = 0; b < branches; b++) {
      let cx = ox + stageSize * 0.5;
      let cy = stageSize * 0.5;
      let angle = (b / branches) * Math.PI * 2 + hash2D(b, 1, 77) * 0.6;
      const steps = 3 + Math.floor(progress * 7);

      ctx.strokeStyle = `rgba(10, 10, 14, ${0.45 + progress * 0.48})`;
      ctx.lineWidth = 1.1 + progress * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < steps; k++) {
        angle += (hash2D(b * 13 + k, s, 88) - 0.5) * 1.15;
        const len = 3 + hash2D(k, b, 99) * 5;
        cx += Math.cos(angle) * len;
        cy += Math.sin(angle) * len;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Soft radial noisy sprite for GPU-instanced particles
export function generateParticleSprite(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const d = Math.hypot(dx, dy) * 2;
      const n = fbm2D((x / size) * 6, (y / size) * 6, 2, 2, 0.5, 313) * 0.25;
      const alpha = clamp(1.0 - smoothstep(0.3, 1.0, d + n), 0, 1);
      const idx = (y * size + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 255;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// Tapered motion-blurred vertical rain streak texture (bright lower droplet head fading upward)
export function generateRainStreakTexture(): THREE.CanvasTexture {
  const w = 32;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    // vy = 0 at top of canvas (trail tail), 1 at bottom of canvas (bright droplet tip)
    const vy = (y + 0.5) / h;
    // Asymmetric longitudinal falloff: soft upper motion tail, crisp bright leading droplet
    const headProfile = smoothstep(0.04, 0.86, vy) * (1.0 - smoothstep(0.89, 1.0, vy));
    const coreBoost = Math.exp(-Math.pow((vy - 0.85) / 0.13, 2));
    const widthScale = 0.48 + 0.52 * smoothstep(0.08, 0.88, vy);

    for (let x = 0; x < w; x++) {
      const dx = Math.abs((x + 0.5) / w - 0.5) * 2.0;
      const radial = Math.exp(-Math.pow(dx / (0.44 * widthScale), 2.0));
      const alpha = clamp((headProfile * 0.8 + coreBoost * 0.65) * radial, 0, 1);
      const idx = (y * w + x) * 4;
      // Bright cool-white core with crisp ice-blue trail edges
      const tint = clamp(coreBoost * radial, 0, 1);
      img.data[idx] = Math.round(218 + tint * 37);
      img.data[idx + 1] = Math.round(238 + tint * 17);
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// 2x2 Crystalline Snowflake Sprite Sheet (Dendritic Star, Hexagonal Plate, Fluffy Cluster, Micro-Flurry)
export function generateSnowflakeTexture(): THREE.CanvasTexture {
  const cell = 128;
  const size = cell * 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const drawGlow = (cx: number, cy: number, radius: number, peakAlpha: number) => {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, `rgba(255, 255, 255, ${peakAlpha})`);
    grad.addColorStop(0.45, `rgba(222, 240, 255, ${peakAlpha * 0.58})`);
    grad.addColorStop(1, 'rgba(195, 224, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  // Tile 0 (top-left): Crisp 6-fold dendritic star crystal with subtle cool ice aura
  {
    const cx = cell * 0.5;
    const cy = cell * 0.5;
    drawGlow(cx, cy, 52, 0.52);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.lineCap = 'round';
    for (let k = 0; k < 6; k++) {
      ctx.save();
      ctx.rotate((k * Math.PI) / 3);
      ctx.lineWidth = 5.4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -50);
      ctx.stroke();

      for (const [yOff, len, lw] of [
        [-16, 14, 3.8],
        [-30, 17, 3.4],
        [-42, 10, 2.8],
      ]) {
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(0, yOff);
        ctx.lineTo(-len * 0.72, yOff - len * 0.68);
        ctx.moveTo(0, yOff);
        ctx.lineTo(len * 0.72, yOff - len * 0.68);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
    drawGlow(cx, cy, 18, 0.96);
  }

  // Tile 1 (top-right): Hexagonal stellar plate crystal
  {
    const cx = cell * 1.5;
    const cy = cell * 0.5;
    drawGlow(cx, cy, 50, 0.58);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(250, 253, 255, 0.96)';
    ctx.fillStyle = 'rgba(225, 240, 255, 0.65)';
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      const px = Math.cos(a) * 38;
      const py = Math.sin(a) * 38;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = 3.6;
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 48, Math.sin(a) * 48);
      ctx.stroke();
    }
    ctx.restore();
    drawGlow(cx, cy, 22, 0.95);
  }

  // Tile 2 (bottom-left): Soft fluffy powder snow cluster
  {
    const cx = cell * 0.5;
    const cy = cell * 1.5;
    drawGlow(cx, cy, 50, 0.92);
    drawGlow(cx - 14, cy - 10, 32, 0.8);
    drawGlow(cx + 15, cy - 6, 30, 0.78);
    drawGlow(cx - 6, cy + 15, 32, 0.78);
    drawGlow(cx + 11, cy + 12, 28, 0.72);
  }

  // Tile 3 (bottom-right): Bright 6-point micro-flurry sparkle
  {
    const cx = cell * 1.5;
    const cy = cell * 1.5;
    drawGlow(cx, cy, 44, 0.8);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
    ctx.lineCap = 'round';
    ctx.lineWidth = 5.6;
    for (let k = 0; k < 3; k++) {
      ctx.save();
      ctx.rotate((k * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, -38);
      ctx.lineTo(0, 38);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    drawGlow(cx, cy, 20, 0.98);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Procedural 32^3 3D LUT Data3DTexture (§4.9)
export function generateColorLUT3D(mode: 'day' | 'night' | 'storm'): THREE.Data3DTexture {
  const size = 16; // 16^3 is compact, fast to sample with LinearFilter, smooth interpolation
  const data = new Uint8Array(size * size * size * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let rf = r / (size - 1);
        let gf = g / (size - 1);
        let bf = b / (size - 1);

        if (mode === 'day') {
          // Neutral-warm filmic contrast curve
          rf = Math.pow(rf, 0.96) * 1.03;
          gf = Math.pow(gf, 0.99) * 1.01;
          bf = Math.pow(bf, 1.03) * 0.97;
        } else if (mode === 'night') {
          // Cool blue-teal moonlight shadows, preserved highlights
          const lum = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
          rf = THREE.MathUtils.lerp(rf * 0.78, rf, lum);
          gf = THREE.MathUtils.lerp(gf * 0.94, gf, lum);
          bf = THREE.MathUtils.lerp(Math.min(1, bf * 1.18 + 0.02), bf, lum * 0.7);
        } else {
          // Storm: desaturated, subtle teal-slate cast
          const lum = 0.2126 * rf + 0.7152 * gf + 0.0722 * bf;
          rf = THREE.MathUtils.lerp(rf, lum * 0.88, 0.34);
          gf = THREE.MathUtils.lerp(gf, lum * 0.98, 0.28);
          bf = THREE.MathUtils.lerp(bf, lum * 1.02, 0.25);
        }

        const idx = ((b * size + g) * size + r) * 4;
        data[idx] = clamp(Math.round(rf * 255), 0, 255);
        data[idx + 1] = clamp(Math.round(gf * 255), 0, 255);
        data[idx + 2] = clamp(Math.round(bf * 255), 0, 255);
        data[idx + 3] = 255;
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
