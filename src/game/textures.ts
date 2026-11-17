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
      // Leaf clusters with veins, ragged alpha-cutout gaps, autumn hints, SSS mask
      const cluster = worley2D(u * 7, v * 7, 7, 1201);
      const leafEdge = cluster.f1 + (meso - 0.5) * 0.22;
      const gap = smoothstep(0.42, 0.54, leafEdge);
      if (gap > 0.52) {
        a = 0;
        r = 45; g = 88; b = 34;
        h = 0.1;
        rough = 0.65;
        break;
      }
      const vein = ridgedNoise2D(u * 22, v * 22, 2, 1217, 22);
      const autumn = speckle(u, v, 8, 0.82, 1231);
      const shade = 0.7 + 0.3 * (1 - cluster.f1 * 1.3) + (cluster.cellId - 0.5) * 0.24;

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
  const gridCols = 6;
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

  const numTiles = 28;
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
