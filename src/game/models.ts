// ============================================================================
// HIGH-DETAIL VOXEL MODELS: ITEMS (3D + OFFSCREEN ICONS), ANIMALS (22-34 BOXES), ZOMBIES (26+ BOXES)
// ============================================================================

import * as THREE from 'three';
import { BLOCK_IDS, BLOCKS, ITEMS, type ArmorTier, type BlockId } from './constants';
import { clamp, directionalStreaks, fbm2D, hash2D, smoothstep, speckle, worley2D } from './noise';
import { getTileUVRect, type PBRAtlasSet } from './textures';

import { type BirdSpecies } from './birds';

export type AnimalSpecies = 'pig' | 'cow' | 'sheep' | 'chicken';
export type FishSpecies = 'cod' | 'salmon' | 'clownfish' | 'pufferfish';
export type { BirdSpecies };

export interface CreatureRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Object3D;
  headPivot: THREE.Group;
  jawPivot: THREE.Object3D | null;
  eyelids: THREE.Object3D[];
  tailPivot: THREE.Object3D | null;
  ears: THREE.Object3D[];
  legs: Array<{ hip: THREE.Group; knee: THREE.Group | null }>;
  arms: Array<{ shoulder: THREE.Group; elbow: THREE.Group | null }>;
  wingPivots: THREE.Object3D[];
  boxCount: number;
  materials: THREE.MeshStandardMaterial[];
}

// Helper to create procedural PBR CanvasTexture pair (albedo + bump/roughness) for creature/item parts
function makeProceduralPBRMaps(
  size: number,
  painter: (u: number, v: number) => { r: number; g: number; b: number; rough: number; metal: number; h: number }
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture; metalnessMap: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const cA = document.createElement('canvas');
  const cR = document.createElement('canvas');
  const cM = document.createElement('canvas');
  const cB = document.createElement('canvas');
  for (const c of [cA, cR, cM, cB]) {
    c.width = size;
    c.height = size;
  }
  const ctxA = cA.getContext('2d')!;
  const ctxR = cR.getContext('2d')!;
  const ctxM = cM.getContext('2d')!;
  const ctxB = cB.getContext('2d')!;

  const iA = ctxA.createImageData(size, size);
  const iR = ctxR.createImageData(size, size);
  const iM = ctxM.createImageData(size, size);
  const iB = ctxB.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = painter((x + 0.5) / size, 1 - (y + 0.5) / size);
      const idx = (y * size + x) * 4;
      iA.data[idx] = clamp(Math.round(p.r), 0, 255);
      iA.data[idx + 1] = clamp(Math.round(p.g), 0, 255);
      iA.data[idx + 2] = clamp(Math.round(p.b), 0, 255);
      iA.data[idx + 3] = 255;

      const rB = clamp(Math.round(p.rough * 255), 0, 255);
      iR.data[idx] = rB; iR.data[idx + 1] = rB; iR.data[idx + 2] = rB; iR.data[idx + 3] = 255;

      const mB = clamp(Math.round(p.metal * 255), 0, 255);
      iM.data[idx] = mB; iM.data[idx + 1] = mB; iM.data[idx + 2] = mB; iM.data[idx + 3] = 255;

      const hB = clamp(Math.round(p.h * 255), 0, 255);
      iB.data[idx] = hB; iB.data[idx + 1] = hB; iB.data[idx + 2] = hB; iB.data[idx + 3] = 255;
    }
  }

  ctxA.putImageData(iA, 0, 0);
  ctxR.putImageData(iR, 0, 0);
  ctxM.putImageData(iM, 0, 0);
  ctxB.putImageData(iB, 0, 0);

  const mk = (c: HTMLCanvasElement, color: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.needsUpdate = true;
    return t;
  };

  return {
    map: mk(cA, true),
    roughnessMap: mk(cR, false),
    metalnessMap: mk(cM, false),
    bumpMap: mk(cB, false),
  };
}

function makeMaterialFromMaps(
  maps: ReturnType<typeof makeProceduralPBRMaps>,
  opts: Partial<THREE.MeshStandardMaterialParameters> = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: maps.map,
    roughnessMap: maps.roughnessMap,
    metalnessMap: maps.metalnessMap,
    bumpMap: maps.bumpMap,
    bumpScale: 0.025,
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 0.95,
    ...opts,
  });
}

// Shared material library for Items & Creatures (created once, zero leak)
let cachedMaterialLib: ReturnType<typeof buildSharedMaterialLib> | null = null;

function buildSharedMaterialLib() {
  // Handle wood with grain & wear
  const toolWoodMaps = makeProceduralPBRMaps(32, (u, v) => {
    const grain = directionalStreaks(u, v, 0.05, 4, 20, 201, 8);
    const wear = smoothstep(0.3, 0.7, fbm2D(u * 6, v * 6, 2, 2, 0.5, 209));
    return {
      r: 122 + grain * 42 - wear * 18,
      g: 84 + grain * 30 - wear * 12,
      b: 48 + grain * 18 - wear * 8,
      rough: 0.68 - wear * 0.22,
      metal: 0,
      h: 0.4 + grain * 0.35,
    };
  });

  // Carved pale-oak timber for wooden tool heads & blades
  const toolWoodBladeMaps = makeProceduralPBRMaps(32, (u, v) => {
    const grain = directionalStreaks(u, v, 0.12, 4, 22, 241, 8);
    const bevel = Math.min(u, 1 - u, v, 1 - v) < 0.14 ? 18 : 0;
    return {
      r: 194 + grain * 36 + bevel,
      g: 146 + grain * 28 + bevel * 0.8,
      b: 84 + grain * 18 + bevel * 0.5,
      rough: 0.54 - grain * 0.12,
      metal: 0,
      h: 0.52 + grain * 0.32,
    };
  });

  // Warm explorer skin for first-person hand & forearm
  const playerSkinMaps = makeProceduralPBRMaps(32, (u, v) => {
    const pore = fbm2D(u * 7, v * 7, 3, 2, 0.5, 271);
    const fine = speckle(u, v, 20, 0.85, 283);
    return {
      r: 222 + pore * 18 - fine * 8,
      g: 168 + pore * 14 - fine * 6,
      b: 128 + pore * 12 - fine * 5,
      rough: 0.72 - pore * 0.1,
      metal: 0,
      h: 0.5 + pore * 0.18,
    };
  });

  // Explorer sleeve fabric with subtle weave
  const playerSleeveMaps = makeProceduralPBRMaps(32, (u, v) => {
    const weave = (Math.sin(u * 80) * Math.sin(v * 80)) * 0.5 + 0.5;
    const tone = fbm2D(u * 5, v * 5, 2, 2, 0.5, 293);
    return {
      r: 44 + weave * 14 + tone * 12,
      g: 74 + weave * 18 + tone * 14,
      b: 102 + weave * 20 + tone * 16,
      rough: 0.86,
      metal: 0,
      h: 0.45 + weave * 0.25,
    };
  });

  // Forged tool stone/iron head with grind marks, scratches & micro-rust on edges
  const toolMetalMaps = makeProceduralPBRMaps(32, (u, v) => {
    const brush = directionalStreaks(u, v, 0.35, 3, 28, 307, 10);
    const scratch = speckle(u, v, 24, 0.85, 317);
    const edgeRust = (Math.min(u, 1 - u, v, 1 - v) < 0.12 ? 1 : 0) * fbm2D(u * 12, v * 12, 2, 2, 0.5, 331);
    return {
      r: 148 + brush * 34 + scratch * 38 + edgeRust * 48,
      g: 152 + brush * 34 + scratch * 38 - edgeRust * 18,
      b: 162 + brush * 36 + scratch * 40 - edgeRust * 42,
      rough: clamp(0.28 + brush * 0.22 - scratch * 0.14 + edgeRust * 0.35, 0.14, 0.68),
      metal: clamp(0.92 - edgeRust * 0.45, 0.35, 0.95),
      h: 0.55 + brush * 0.22 - scratch * 0.18,
    };
  });

  // Raw meat (marbled muscle fibers + moist sheen)
  const meatMaps = makeProceduralPBRMaps(32, (u, v) => {
    const fiber = directionalStreaks(u, v, 0.4, 5, 22, 401, 8);
    const fat = smoothstep(0.66, 0.82, fbm2D(u * 8, v * 8, 3, 2, 0.5, 419));
    return {
      r: 175 + fiber * 36 + fat * 48,
      g: 58 + fiber * 16 + fat * 150,
      b: 62 + fiber * 14 + fat * 140,
      rough: clamp(0.22 + fat * 0.18, 0.12, 0.48),
      metal: 0,
      h: 0.45 + fiber * 0.3 + fat * 0.15,
    };
  });

  // Cooked golden-brown roasted meat with dark sear grill marks
  const cookedMeatMaps = makeProceduralPBRMaps(32, (u, v) => {
    const fiber = directionalStreaks(u, v, 0.35, 5, 22, 431, 8);
    const sear = Math.sin((u + v * 0.4) * 26.0) > 0.72 ? 1.0 : 0.0;
    const glaze = smoothstep(0.55, 0.85, fbm2D(u * 7, v * 7, 3, 2, 0.5, 449));
    return {
      r: (162 + fiber * 32 + glaze * 28) * (sear ? 0.55 : 1.0),
      g: (92 + fiber * 22 + glaze * 24) * (sear ? 0.48 : 1.0),
      b: (42 + fiber * 12 + glaze * 10) * (sear ? 0.42 : 1.0),
      rough: clamp(0.32 - glaze * 0.16 + sear * 0.25, 0.16, 0.72),
      metal: 0,
      h: 0.52 + fiber * 0.28 - sear * 0.14,
    };
  });

  // Charcoal chunk with crisp high-contrast faceted bevel highlights
  const charcoalMaps = makeProceduralPBRMaps(32, (u, v) => {
    const crack = Math.abs(fbm2D(u * 7, v * 7, 3, 2, 0.5, 467) - 0.5) * 2;
    const edgeHi = Math.min(u, 1 - u, v, 1 - v) < 0.15 ? 48 : 0;
    const glint = speckle(u, v, 18, 0.84, 479) * 32;
    const tone = 48 + crack * 46 + edgeHi + glint;
    return {
      r: tone,
      g: tone + 2,
      b: tone + 8,
      rough: clamp(0.68 - edgeHi * 0.004 - glint * 0.01, 0.28, 0.88),
      metal: 0.18,
      h: 0.42 + crack * 0.4,
    };
  });

  // Leather (pores & scars)
  const leatherMaps = makeProceduralPBRMaps(32, (u, v) => {
    const pore = worley2D(u * 12, v * 12, 12, 503);
    const tone = fbm2D(u * 6, v * 6, 3, 2, 0.5, 521);
    return {
      r: 132 + tone * 34 - (pore.f1 < 0.18 ? 22 : 0),
      g: 76 + tone * 22 - (pore.f1 < 0.18 ? 14 : 0),
      b: 42 + tone * 14 - (pore.f1 < 0.18 ? 8 : 0),
      rough: 0.62 - tone * 0.15,
      metal: 0,
      h: 0.5 + tone * 0.2 - (pore.f1 < 0.18 ? 0.25 : 0),
    };
  });

  // Wool (felted curls)
  const woolMaps = makeProceduralPBRMaps(32, (u, v) => {
    const curl = worley2D(u * 8, v * 8, 8, 607);
    const shade = 0.82 + 0.18 * (1 - curl.f1);
    return {
      r: 236 * shade,
      g: 232 * shade,
      b: 224 * shade,
      rough: 0.94,
      metal: 0,
      h: 0.35 + (1 - curl.f1) * 0.55,
    };
  });

  // Feather (barbs)
  const featherMaps = makeProceduralPBRMaps(32, (u, v) => {
    const barb = directionalStreaks(u, v, 0.65, 6, 30, 709, 10);
    const shaft = Math.abs(u - 0.5) < 0.06 ? 1 : 0;
    return {
      r: shaft ? 242 : 225 + barb * 24,
      g: shaft ? 240 : 222 + barb * 24,
      b: shaft ? 236 : 218 + barb * 22,
      rough: 0.58,
      metal: 0,
      h: shaft ? 0.85 : 0.4 + barb * 0.35,
    };
  });

  // Egg shell (calcium pores + warm speckles)
  const eggMaps = makeProceduralPBRMaps(32, (u, v) => {
    const spec = speckle(u, v, 18, 0.78, 809);
    const pore = fbm2D(u * 18, v * 18, 2, 2, 0.5, 823);
    return {
      r: 238 - spec * 32 - pore * 12,
      g: 222 - spec * 38 - pore * 12,
      b: 196 - spec * 44 - pore * 14,
      rough: 0.48 + pore * 0.14,
      metal: 0,
      h: 0.5 + pore * 0.15,
    };
  });

  // Pig skin (bristle hairs & subtle folds)
  const pigMaps = makeProceduralPBRMaps(32, (u, v) => {
    const bristle = directionalStreaks(u, v, 0.2, 6, 28, 901, 10);
    const fold = fbm2D(u * 5, v * 5, 3, 2, 0.5, 911);
    return {
      r: 236 - fold * 24 + bristle * 14,
      g: 158 - fold * 22 + bristle * 10,
      b: 156 - fold * 20 + bristle * 10,
      rough: 0.68 - fold * 0.1,
      metal: 0,
      h: 0.48 + bristle * 0.25 + fold * 0.15,
    };
  });

  // Cow hide (black & white coat patches with hair strands)
  const cowMaps = makeProceduralPBRMaps(32, (u, v) => {
    const patch = fbm2D(u * 3.5, v * 3.5, 3, 2.0, 0.5, 1009, 4);
    const strand = directionalStreaks(u, v, 0.1, 6, 30, 1019, 10);
    const isDark = patch > 0.52;
    const base = isDark ? 42 : 232;
    return {
      r: base + strand * 18,
      g: base - (isDark ? 4 : 6) + strand * 18,
      b: base - (isDark ? 6 : 12) + strand * 16,
      rough: 0.74 - strand * 0.1,
      metal: 0,
      h: 0.45 + strand * 0.35,
    };
  });

  // Chicken plumage (warm cream/ochre feather pattern)
  const chickenMaps = makeProceduralPBRMaps(32, (u, v) => {
    const plum = worley2D(u * 7, v * 10, 7, 1103);
    const barb = directionalStreaks(u, v, 0.0, 6, 24, 1117, 10);
    const shade = 0.85 + 0.15 * (1 - plum.f1);
    return {
      r: 242 * shade + barb * 10,
      g: 234 * shade + barb * 8,
      b: 214 * shade,
      rough: 0.68,
      metal: 0,
      h: 0.45 + (1 - plum.f1) * 0.35,
    };
  });

  // Zombie rotting mottled skin (veins, bruising, pores)
  const zombieSkinMaps = makeProceduralPBRMaps(32, (u, v) => {
    const blotch = fbm2D(u * 5, v * 5, 3, 2, 0.55, 1201, 5);
    const vein = smoothstep(0.75, 0.92, 1 - Math.abs(fbm2D(u * 10, v * 10, 2, 2, 0.5, 1217) - 0.5) * 2);
    const pore = speckle(u, v, 24, 0.8, 1231);
    return {
      r: 78 + blotch * 38 - vein * 28 - pore * 16,
      g: 118 + blotch * 42 - vein * 34 - pore * 12,
      b: 68 + blotch * 22 + vein * 18 - pore * 12,
      rough: 0.72 - vein * 0.18,
      metal: 0,
      h: 0.45 + blotch * 0.25 - pore * 0.2,
    };
  });

  // Zombie torn dirty cloth
  const zombieClothMaps = makeProceduralPBRMaps(32, (u, v) => {
    const weave = (Math.sin(u * 90) * Math.sin(v * 90)) * 0.5 + 0.5;
    const dirt = smoothstep(0.55, 0.8, fbm2D(u * 6, v * 6, 3, 2, 0.5, 1301));
    const tear = speckle(u, v, 12, 0.86, 1319);
    return {
      r: (54 + weave * 18) * (1 - dirt * 0.3) + tear * 25,
      g: (88 + weave * 22) * (1 - dirt * 0.35) + tear * 18,
      b: (106 + weave * 24) * (1 - dirt * 0.45),
      rough: 0.92,
      metal: 0,
      h: 0.45 + weave * 0.25 - tear * 0.3,
    };
  });

  // Cod scales (olive-slate dorsal fading to silver-cream flank)
  const fishCodMaps = makeProceduralPBRMaps(32, (u, v) => {
    const scale = Math.sin(u * 38) * Math.sin(v * 38) * 0.5 + 0.5;
    const dorsal = smoothstep(0.35, 0.78, v);
    const mottling = fbm2D(u * 8, v * 8, 2, 2, 0.5, 1409) * 22;
    return {
      r: THREE.MathUtils.lerp(202, 114, dorsal) + scale * 16 + mottling * 0.5,
      g: THREE.MathUtils.lerp(194, 118, dorsal) + scale * 16 + mottling * 0.5,
      b: THREE.MathUtils.lerp(168, 92, dorsal) + scale * 14,
      rough: 0.34 - scale * 0.08,
      metal: 0.28,
      h: 0.45 + scale * 0.35,
    };
  });

  // Salmon scales (blue-teal back, warm rose-silver side, dark spots)
  const fishSalmonMaps = makeProceduralPBRMaps(32, (u, v) => {
    const scale = Math.sin(u * 42) * Math.sin(v * 42) * 0.5 + 0.5;
    const dorsal = smoothstep(0.45, 0.85, v);
    const spot = speckle(u, v, 14, 0.82, 1433);
    const rBase = THREE.MathUtils.lerp(218, 56, dorsal) - spot * 72;
    const gBase = THREE.MathUtils.lerp(136, 98, dorsal) - spot * 48;
    const bBase = THREE.MathUtils.lerp(132, 108, dorsal) - spot * 42;
    return {
      r: rBase + scale * 14,
      g: gBase + scale * 14,
      b: bBase + scale * 14,
      rough: 0.30 - scale * 0.08,
      metal: 0.30,
      h: 0.48 + scale * 0.32,
    };
  });

  // Clownfish scales (vivid reef orange with crisp white vertical bands)
  const fishClownMaps = makeProceduralPBRMaps(32, (u, v) => {
    const scale = Math.sin(u * 36) * Math.sin(v * 36) * 0.5 + 0.5;
    const inBand = (u > 0.24 && u < 0.38) || (u > 0.64 && u < 0.78);
    const bandEdge = (Math.abs(u - 0.24) < 0.035 || Math.abs(u - 0.38) < 0.035 || Math.abs(u - 0.64) < 0.035 || Math.abs(u - 0.78) < 0.035);
    if (inBand) {
      return { r: 244, g: 244, b: 248, rough: 0.32, metal: 0.1, h: 0.62 };
    }
    if (bandEdge) {
      return { r: 28, g: 26, b: 30, rough: 0.42, metal: 0.05, h: 0.45 };
    }
    return {
      r: 246 + scale * 8,
      g: 108 + scale * 22 - (1 - v) * 14,
      b: 28 + scale * 10,
      rough: 0.34,
      metal: 0.12,
      h: 0.5 + scale * 0.3,
    };
  });

  // Pufferfish skin (golden-tan back, cream belly, dark speckles)
  const fishPufferMaps = makeProceduralPBRMaps(32, (u, v) => {
    const belly = smoothstep(0.45, 0.15, v);
    const spot = speckle(u, v, 12, 0.74, 1471) * (1 - belly);
    return {
      r: THREE.MathUtils.lerp(228, 244, belly) - spot * 115,
      g: THREE.MathUtils.lerp(186, 232, belly) - spot * 95,
      b: THREE.MathUtils.lerp(82, 186, belly) - spot * 48,
      rough: 0.52,
      metal: 0.05,
      h: 0.45 + spot * 0.38,
    };
  });

  // Cooked fish fillet
  const fishCookedMaps = makeProceduralPBRMaps(32, (u, v) => {
    const flake = directionalStreaks(u, v, 0.25, 4, 24, 1511, 8);
    const sear = Math.sin((u + v * 0.3) * 24) > 0.75 ? 1.0 : 0.0;
    return {
      r: (218 + flake * 28) * (sear ? 0.68 : 1.0),
      g: (158 + flake * 26) * (sear ? 0.62 : 1.0),
      b: (96 + flake * 18) * (sear ? 0.56 : 1.0),
      rough: 0.38 + sear * 0.25,
      metal: 0.0,
      h: 0.5 + flake * 0.32,
    };
  });

  // Dolphin sleek wet blue-slate dorsal skin
  const dolphinBackMaps = makeProceduralPBRMaps(32, (u, v) => {
    const sheen = fbm2D(u * 6, v * 6, 2, 2.0, 0.5, 1601);
    const streak = directionalStreaks(u, v, 0.0, 4, 14, 1613, 8);
    return {
      r: 72 + sheen * 24 + streak * 10,
      g: 112 + sheen * 28 + streak * 12,
      b: 146 + sheen * 32 + streak * 14,
      rough: 0.22 - sheen * 0.06,
      metal: 0.08,
      h: 0.52 + sheen * 0.25,
    };
  });

  // Dolphin pale silver-pearl belly
  const dolphinBellyMaps = makeProceduralPBRMaps(32, (u, v) => {
    const sheen = fbm2D(u * 5, v * 5, 2, 2.0, 0.5, 1627);
    return {
      r: 206 + sheen * 24,
      g: 220 + sheen * 20,
      b: 232 + sheen * 18,
      rough: 0.24,
      metal: 0.05,
      h: 0.55 + sheen * 0.18,
    };
  });

  // Caulking & planked oak hull for Wooden Boat
  const boatOakMaps = makeProceduralPBRMaps(32, (u, v) => {
    const plank = Math.abs((v * 4) % 1 - 0.5) > 0.45 ? 1 : 0;
    const grain = directionalStreaks(u, v, 0.02, 4, 24, 1709, 8);
    return {
      r: (166 + grain * 36) * (plank ? 0.52 : 1.0),
      g: (116 + grain * 26) * (plank ? 0.52 : 1.0),
      b: (66 + grain * 16) * (plank ? 0.54 : 1.0),
      rough: 0.62 - grain * 0.1,
      metal: 0.0,
      h: plank ? 0.22 : 0.55 + grain * 0.3,
    };
  });

  // Leaf Armor (lush layered oak leaves with midrib veins)
  const armorLeafMaps = makeProceduralPBRMaps(32, (u, v) => {
    const vein = Math.abs(((u * 3 + v * 0.5) % 1) - 0.5) < 0.08 ? 1 : 0;
    const mottling = fbm2D(u * 8, v * 8, 3, 2, 0.5, 1801);
    return {
      r: 46 + mottling * 34 + vein * 18,
      g: 128 + mottling * 46 + vein * 24,
      b: 44 + mottling * 22 + vein * 10,
      rough: 0.72 - vein * 0.12,
      metal: 0.0,
      h: 0.45 + mottling * 0.3 + vein * 0.2,
    };
  });

  // Stick Armor (bound seasoned hardwood slats with rope seams)
  const armorStickMaps = makeProceduralPBRMaps(32, (u, v) => {
    const slat = Math.abs(((u * 5) % 1) - 0.5) > 0.42 ? 1 : 0;
    const lash = Math.abs(v - 0.25) < 0.06 || Math.abs(v - 0.75) < 0.06 ? 1 : 0;
    const grain = directionalStreaks(u, v, 0, 2, 18, 1823, 8);
    if (lash) {
      return { r: 174, g: 146, b: 96, rough: 0.85, metal: 0, h: 0.78 };
    }
    return {
      r: (146 + grain * 36) * (slat ? 0.56 : 1.0),
      g: (96 + grain * 24) * (slat ? 0.56 : 1.0),
      b: (52 + grain * 14) * (slat ? 0.56 : 1.0),
      rough: 0.62,
      metal: 0,
      h: slat ? 0.22 : 0.6 + grain * 0.25,
    };
  });

  // Leather Armor (dark saddle-stitched hide with warm patina)
  const armorLeatherMaps = makeProceduralPBRMaps(32, (u, v) => {
    const seam = (u < 0.1 || u > 0.9 || v < 0.1 || v > 0.9) && ((Math.floor(u * 16) + Math.floor(v * 16)) % 2 === 0);
    const wear = fbm2D(u * 7, v * 7, 3, 2, 0.5, 1847);
    if (seam) {
      return { r: 198, g: 162, b: 108, rough: 0.72, metal: 0, h: 0.75 };
    }
    return {
      r: 124 + wear * 34,
      g: 68 + wear * 24,
      b: 36 + wear * 14,
      rough: 0.52 - wear * 0.12,
      metal: 0.04,
      h: 0.48 + wear * 0.26,
    };
  });

  // Stone Armor (carved slate-granite plate with chamfered highlights)
  const armorStoneMaps = makeProceduralPBRMaps(32, (u, v) => {
    const gran = fbm2D(u * 10, v * 10, 3, 2, 0.5, 1871);
    const bevel = Math.min(u, 1 - u, v, 1 - v) < 0.12 ? 28 : 0;
    const speck = speckle(u, v, 20, 0.8, 1889) * 26;
    return {
      r: 122 + gran * 36 + bevel - speck * 0.4,
      g: 128 + gran * 36 + bevel - speck * 0.4,
      b: 138 + gran * 38 + bevel - speck * 0.2,
      rough: clamp(0.42 - bevel * 0.004 + gran * 0.14, 0.26, 0.72),
      metal: 0.22,
      h: 0.55 + gran * 0.24 + bevel * 0.006,
    };
  });

  // Forged brushed steel/iron plate (bright silver-steel sheen with crisp chamfer bevels)
  const armorIronMaps = makeProceduralPBRMaps(32, (u, v) => {
    const brush = directionalStreaks(u, v, 0.22, 4, 30, 3407, 10);
    const bevel = Math.min(u, 1 - u, v, 1 - v) < 0.12 ? 32 : 0;
    const micro = speckle(u, v, 24, 0.85, 3433) * 20;
    const rivet =
      (Math.hypot(u - 0.14, v - 0.14) < 0.06 ||
        Math.hypot(u - 0.86, v - 0.14) < 0.06 ||
        Math.hypot(u - 0.14, v - 0.86) < 0.06 ||
        Math.hypot(u - 0.86, v - 0.86) < 0.06)
        ? 22
        : 0;
    return {
      r: 196 + brush * 24 + bevel + micro * 0.4 + rivet,
      g: 204 + brush * 24 + bevel + micro * 0.4 + rivet,
      b: 216 + brush * 26 + bevel + micro * 0.5 + rivet,
      rough: clamp(0.24 + brush * 0.12 - bevel * 0.003, 0.12, 0.44),
      metal: clamp(0.92 - brush * 0.05, 0.78, 0.96),
      h: 0.58 + brush * 0.18 + bevel * 0.006 + rivet * 0.01,
    };
  });

  // Parchment scroll texture with X mark for Treasure Map
  const parchmentMaps = makeProceduralPBRMaps(32, (u, v) => {
    const fiber = fbm2D(u * 9, v * 9, 3, 2, 0.5, 1907);
    const border = Math.min(u, 1 - u, v, 1 - v) < 0.08;
    const d1 = Math.abs(u - v);
    const d2 = Math.abs(u - (1 - v));
    const isX = u > 0.3 && u < 0.7 && v > 0.3 && v < 0.7 && (d1 < 0.065 || d2 < 0.065);
    if (isX) {
      return { r: 196, g: 38, b: 32, rough: 0.78, metal: 0, h: 0.56 };
    }
    return {
      r: (224 + fiber * 22) * (border ? 0.78 : 1.0),
      g: (198 + fiber * 18) * (border ? 0.74 : 1.0),
      b: (146 + fiber * 16) * (border ? 0.68 : 1.0),
      rough: 0.82,
      metal: 0,
      h: 0.48 + fiber * 0.2,
    };
  });

  // Sharp chipped dark flint with glassy conchoidal ridge highlights
  const flintMaps = makeProceduralPBRMaps(32, (u, v) => {
    const chip = fbm2D(u * 9, v * 9, 3, 2.0, 0.52, 2609);
    const edgeHi = Math.min(u, 1 - u, v, 1 - v) < 0.14 ? 32 : 0;
    const ridge = Math.abs(fbm2D(u * 6, v * 10, 2, 2.0, 0.5, 2621) - 0.5) < 0.08 ? 22 : 0;
    const base = 36 + chip * 38 + edgeHi + ridge;
    return {
      r: base,
      g: base + 3,
      b: base + 10,
      rough: clamp(0.36 - edgeHi * 0.004 + chip * 0.14, 0.18, 0.62),
      metal: 0.24,
      h: 0.45 + chip * 0.38 + ridge * 0.01,
    };
  });

  // Weathered ivory skeleton bone with subtle porous pitting and hairline fractures
  const skeletonBoneMaps = makeProceduralPBRMaps(32, (u, v) => {
    const tone = fbm2D(u * 7, v * 7, 3, 2.0, 0.5, 2707);
    const crack = Math.abs(fbm2D(u * 12, v * 12, 2, 2.0, 0.5, 2719) - 0.5) < 0.032 ? 1 : 0;
    const pore = speckle(u, v, 22, 0.82, 2731);
    const shade = (212 + tone * 28 - pore * 18) * (crack ? 0.72 : 1.0);
    return {
      r: shade,
      g: shade - 5,
      b: shade - 18,
      rough: clamp(0.64 - tone * 0.12 + pore * 0.12, 0.42, 0.85),
      metal: 0.0,
      h: 0.54 + tone * 0.22 - crack * 0.28 - pore * 0.12,
    };
  });

  // Rich polished dark walnut wood for sculpted recurve bow riser & laminations
  const bowRiserWoodMaps = makeProceduralPBRMaps(32, (u, v) => {
    const grain = directionalStreaks(u, v, 0.08, 5, 24, 2801, 8);
    const tone = fbm2D(u * 6, v * 6, 2, 2.0, 0.5, 2819);
    return {
      r: 82 + grain * 34 + tone * 14,
      g: 46 + grain * 22 + tone * 10,
      b: 24 + grain * 12 + tone * 6,
      rough: clamp(0.46 - grain * 0.12, 0.28, 0.64),
      metal: 0.02,
      h: 0.48 + grain * 0.34,
    };
  });

  // Faceted gleaming anthracite coal chunk (richer/darker sheen than charcoal)
  const coalMaps = makeProceduralPBRMaps(32, (u, v) => {
    const facet = Math.abs(fbm2D(u * 8, v * 8, 3, 2.0, 0.5, 2903) - 0.5) * 2;
    const edgeHi = Math.min(u, 1 - u, v, 1 - v) < 0.14 ? 42 : 0;
    const glint = speckle(u, v, 20, 0.82, 2917) * 48;
    const tone = 24 + facet * 34 + edgeHi + glint;
    return {
      r: tone,
      g: tone + 2,
      b: tone + 8,
      rough: clamp(0.36 - glint * 0.004, 0.14, 0.62),
      metal: 0.32,
      h: 0.46 + facet * 0.4,
    };
  });

  return {
    toolWood: makeMaterialFromMaps(toolWoodMaps),
    toolWoodBlade: makeMaterialFromMaps(toolWoodBladeMaps),
    playerSkin: makeMaterialFromMaps(playerSkinMaps),
    playerSleeve: makeMaterialFromMaps(playerSleeveMaps),
    toolMetal: makeMaterialFromMaps(toolMetalMaps),
    meat: makeMaterialFromMaps(meatMaps),
    cookedMeat: makeMaterialFromMaps(cookedMeatMaps),
    charcoal: makeMaterialFromMaps(charcoalMaps),
    leather: makeMaterialFromMaps(leatherMaps),
    wool: makeMaterialFromMaps(woolMaps),
    feather: makeMaterialFromMaps(featherMaps),
    egg: makeMaterialFromMaps(eggMaps),
    pig: makeMaterialFromMaps(pigMaps),
    cow: makeMaterialFromMaps(cowMaps),
    chicken: makeMaterialFromMaps(chickenMaps),
    zombieSkin: makeMaterialFromMaps(zombieSkinMaps),
    zombieCloth: makeMaterialFromMaps(zombieClothMaps),
    fishCod: makeMaterialFromMaps(fishCodMaps),
    fishSalmon: makeMaterialFromMaps(fishSalmonMaps),
    fishClownfish: makeMaterialFromMaps(fishClownMaps),
    fishPufferfish: makeMaterialFromMaps(fishPufferMaps),
    fishCooked: makeMaterialFromMaps(fishCookedMaps),
    dolphinBack: makeMaterialFromMaps(dolphinBackMaps),
    dolphinBelly: makeMaterialFromMaps(dolphinBellyMaps),
    boatOak: makeMaterialFromMaps(boatOakMaps),
    armorLeaf: makeMaterialFromMaps(armorLeafMaps),
    armorStick: makeMaterialFromMaps(armorStickMaps),
    armorLeather: makeMaterialFromMaps(armorLeatherMaps),
    armorStone: makeMaterialFromMaps(armorStoneMaps),
    armorIron: makeMaterialFromMaps(armorIronMaps, { envMapIntensity: 1.25 }),
    bucketWater: new THREE.MeshStandardMaterial({
      color: 0x2694d4,
      emissive: 0x0b3a5c,
      emissiveIntensity: 0.25,
      roughness: 0.12,
      metalness: 0.08,
      envMapIntensity: 1.3,
    }),
    parchment: makeMaterialFromMaps(parchmentMaps),
    flint: makeMaterialFromMaps(flintMaps),
    skeletonBone: makeMaterialFromMaps(skeletonBoneMaps),
    bowRiserWood: makeMaterialFromMaps(bowRiserWoodMaps),
    coal: makeMaterialFromMaps(coalMaps),
    bowString: new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.72, metalness: 0.0 }),
    torchFlame: new THREE.MeshStandardMaterial({
      color: 0xffb732,
      emissive: 0xff7b00,
      emissiveIntensity: 1.7,
      roughness: 0.25,
      metalness: 0.0,
    }),
    torchCore: new THREE.MeshStandardMaterial({
      color: 0xfff8d6,
      emissive: 0xffe066,
      emissiveIntensity: 2.1,
      roughness: 0.15,
      metalness: 0.0,
    }),
    skeletonEye: new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.0,
    }),
    gold: new THREE.MeshStandardMaterial({ color: 0xf6c431, roughness: 0.26, metalness: 0.85, envMapIntensity: 1.15 }),
    aquamarine: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.42,
      roughness: 0.22,
      metalness: 0.24,
      envMapIntensity: 1.2,
    }),
    playerHair: new THREE.MeshStandardMaterial({ color: 0x3b2618, roughness: 0.82, metalness: 0.0 }),
    playerPants: new THREE.MeshStandardMaterial({ color: 0x2d3f54, roughness: 0.86, metalness: 0.0 }),
    playerEyeBlue: new THREE.MeshStandardMaterial({ color: 0x2c7ab8, roughness: 0.28, metalness: 0.05 }),
    fishFin: new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.45, metalness: 0.08 }),
    fishSalmonBelly: new THREE.MeshStandardMaterial({ color: 0xe6847c, roughness: 0.35, metalness: 0.15 }),
    darkDetail: new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.65, metalness: 0.05 }),
    eyeWhite: new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.25, metalness: 0.0 }),
    zombieEye: new THREE.MeshStandardMaterial({ color: 0xb91c1c, emissive: 0x7f1d1d, emissiveIntensity: 0.75, roughness: 0.3 }),
    pinkAccent: new THREE.MeshStandardMaterial({ color: 0xe68894, roughness: 0.6, metalness: 0.0 }),
    combRed: new THREE.MeshStandardMaterial({ color: 0xc82333, roughness: 0.55, metalness: 0.0 }),
    beakGold: new THREE.MeshStandardMaterial({ color: 0xe09f2d, roughness: 0.45, metalness: 0.05 }),
    hoofDark: new THREE.MeshStandardMaterial({ color: 0x2f2a26, roughness: 0.52, metalness: 0.05 }),
    boneTooth: new THREE.MeshStandardMaterial({ color: 0xd9d2b8, roughness: 0.42, metalness: 0.0 }),
    turtleShell: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        // Hexagonal-like scute mosaic in olive-emerald & warm amber
        const gx = u * 4;
        const gy = v * 4 + (Math.floor(gx) % 2) * 0.5;
        const cx = Math.abs((gx % 1) - 0.5);
        const cy = Math.abs((gy % 1) - 0.5);
        const border = Math.max(cx, cy) > 0.41 ? 1.0 : 0.0;
        const grain = fbm2D(u * 10, v * 10, 3, 2.0, 0.5, 2111);
        const amber = fbm2D(u * 5, v * 5, 2, 2.0, 0.5, 2137) > 0.56 ? 1.0 : 0.0;
        return {
          r: (56 + grain * 28 + amber * 44) * (border ? 0.62 : 1.0),
          g: (106 + grain * 38 + amber * 22) * (border ? 0.64 : 1.0),
          b: (54 + grain * 18) * (border ? 0.62 : 1.0),
          rough: border ? 0.64 : 0.34 - grain * 0.06,
          metal: 0.04,
          h: border ? 0.25 : 0.68 + grain * 0.2,
        };
      })
    ),
    turtleSkin: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const scale = fbm2D(u * 11, v * 11, 3, 2.0, 0.5, 2203);
        const spot = speckle(u, v, 10, 0.72, 2221);
        return {
          r: 68 + scale * 24 - spot * 22,
          g: 122 + scale * 32 - spot * 28,
          b: 86 + scale * 22 - spot * 18,
          rough: 0.48 - scale * 0.08,
          metal: 0.02,
          h: 0.48 + scale * 0.28,
        };
      })
    ),
    turtlePlastron: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const grain = fbm2D(u * 6, v * 6, 2, 2.0, 0.5, 2269);
        const ridge = Math.abs((v * 4) % 1 - 0.5) > 0.46 ? 1 : 0;
        return {
          r: (218 + grain * 20) * (ridge ? 0.86 : 1.0),
          g: (196 + grain * 18) * (ridge ? 0.86 : 1.0),
          b: (132 + grain * 18) * (ridge ? 0.86 : 1.0),
          rough: 0.54,
          metal: 0.0,
          h: ridge ? 0.35 : 0.58 + grain * 0.16,
        };
      })
    ),
    turtleEgg: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const speck = speckle(u, v, 14, 0.78, 2311);
        const pore = fbm2D(u * 9, v * 9, 2, 2.0, 0.5, 2333);
        return {
          r: 238 - speck * 36 + pore * 10,
          g: 232 - speck * 30 + pore * 10,
          b: 212 - speck * 38 + pore * 8,
          rough: 0.62,
          metal: 0.0,
          h: 0.52 + pore * 0.16 - speck * 0.14,
        };
      })
    ),
    turtleSandNest: new THREE.MeshStandardMaterial({ color: 0xdcc38a, roughness: 0.92, metalness: 0.0 }),
    seagullWhite: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const feather = directionalStreaks(u, v, 0.25, 4, 14, 2411);
        const soft = fbm2D(u * 8, v * 8, 2, 2.0, 0.5, 2417);
        return {
          r: 238 + feather * 12 + soft * 6,
          g: 241 + feather * 11 + soft * 5,
          b: 245 + feather * 9 + soft * 4,
          rough: 0.58 - feather * 0.08,
          metal: 0.0,
          h: 0.55 + feather * 0.22,
        };
      })
    ),
    seagullSlate: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const feather = directionalStreaks(u, v, 0.2, 4, 16, 2441);
        const mottling = fbm2D(u * 9, v * 9, 2, 2.0, 0.5, 2447);
        return {
          r: 132 + feather * 18 + mottling * 14,
          g: 146 + feather * 18 + mottling * 14,
          b: 162 + feather * 18 + mottling * 16,
          rough: 0.62 - feather * 0.08,
          metal: 0.02,
          h: 0.52 + feather * 0.25,
        };
      })
    ),
    songbirdBack: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const feather = directionalStreaks(u, v, 0.15, 4, 16, 2503);
        const grain = fbm2D(u * 10, v * 10, 3, 2.0, 0.5, 2521);
        return {
          r: 108 + feather * 20 + grain * 18,
          g: 84 + feather * 16 + grain * 15,
          b: 58 + feather * 12 + grain * 10,
          rough: 0.66 - feather * 0.08,
          metal: 0.0,
          h: 0.5 + feather * 0.24,
        };
      })
    ),
    songbirdBreast: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const feather = directionalStreaks(u, v, 0.05, 4, 14, 2551);
        const glow = fbm2D(u * 7, v * 7, 2, 2.0, 0.5, 2557);
        return {
          r: 204 + feather * 18 + glow * 16,
          g: 108 + feather * 14 + glow * 12,
          b: 52 + feather * 10 + glow * 8,
          rough: 0.7 - feather * 0.06,
          metal: 0.0,
          h: 0.52 + feather * 0.18,
        };
      })
    ),
    armorGold: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const brush = directionalStreaks(u, v, 0.25, 4, 26, 2609, 10);
        const glint = speckle(u, v, 24, 0.78, 2621);
        return {
          r: 238 + brush * 16 + glint * 12,
          g: 188 + brush * 22 + glint * 18,
          b: 54 + brush * 18 + glint * 34,
          rough: clamp(0.22 + brush * 0.10 - glint * 0.08, 0.08, 0.38),
          metal: 0.94,
          h: 0.55 + brush * 0.2,
        };
      })
    ),
    armorDiamond: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const facet = worley2D(u * 6, v * 6, 6, 2657);
        const glint = speckle(u, v, 28, 0.74, 2671);
        const edge = clamp((facet.f2 - facet.f1) * 2.2, 0, 1);
        return {
          r: 62 + edge * 54 + glint * 92,
          g: 214 + edge * 28 + glint * 38,
          b: 232 + edge * 18 + glint * 22,
          rough: clamp(0.14 + (1 - edge) * 0.10 - glint * 0.06, 0.06, 0.28),
          metal: 0.42,
          h: 0.58 + edge * 0.28,
        };
      }),
      { emissive: new THREE.Color(0x0a3b48), emissiveIntensity: 0.28 }
    ),
    diamondGem: new THREE.MeshStandardMaterial({
      color: 0x5ef2ff,
      emissive: 0x0e6e82,
      emissiveIntensity: 0.45,
      roughness: 0.10,
      metalness: 0.32,
      envMapIntensity: 1.35,
    }),
    spiderChitin: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const bristle = directionalStreaks(u, v, 0.25, 4, 18, 2701, 8);
        const speck = speckle(u, v, 16, 0.78, 2719);
        const base = 36 + bristle * 20 - speck * 10;
        return {
          r: base + 6,
          g: base + 2,
          b: base + 8,
          rough: clamp(0.46 - bristle * 0.12, 0.26, 0.66),
          metal: 0.14,
          h: 0.5 + bristle * 0.26,
        };
      })
    ),
    spiderEye: new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0x991b1b,
      emissiveIntensity: 0.85,
      roughness: 0.18,
      metalness: 0.08,
    }),
    creeperSkin: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const px = Math.floor(u * 8);
        const py = Math.floor(v * 8);
        const cell = hash2D(px, py, 2801);
        const fine = fbm2D(u * 12, v * 12, 2, 2.0, 0.5, 2819);
        const shade = cell > 0.72 ? 1.18 : cell < 0.24 ? 0.74 : 0.96;
        return {
          r: (78 + fine * 28) * shade,
          g: (158 + fine * 36) * shade,
          b: (66 + fine * 22) * shade,
          rough: 0.86,
          metal: 0.0,
          h: 0.45 + cell * 0.35,
        };
      })
    ),
    creeperFace: new THREE.MeshStandardMaterial({
      color: 0x121814,
      roughness: 0.92,
      metalness: 0.0,
    }),
    wolfFur: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const hair = directionalStreaks(u, v, 0.12, 4, 18, 2903, 8);
        const soft = fbm2D(u * 8, v * 8, 3, 2.0, 0.5, 2927);
        return {
          r: 196 + hair * 24 + soft * 14,
          g: 192 + hair * 22 + soft * 14,
          b: 186 + hair * 22 + soft * 14,
          rough: 0.84,
          metal: 0.0,
          h: 0.5 + hair * 0.3,
        };
      })
    ),
    wolfDark: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const hair = directionalStreaks(u, v, 0.12, 4, 18, 2953, 8);
        return {
          r: 112 + hair * 22,
          g: 108 + hair * 20,
          b: 104 + hair * 20,
          rough: 0.86,
          metal: 0.0,
          h: 0.48 + hair * 0.28,
        };
      })
    ),
    wolfCollar: new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.55,
      metalness: 0.08,
    }),
    wolfAngryEye: new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xb91c1c,
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.0,
    }),
    bedBlanket: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const weave = ((Math.floor(u * 16) + Math.floor(v * 16)) & 1) ? 10 : -6;
        return {
          r: 186 + weave,
          g: 42 + weave * 0.4,
          b: 46 + weave * 0.4,
          rough: 0.9,
          metal: 0.0,
          h: 0.52 + weave * 0.015,
        };
      })
    ),
    bedPillow: new THREE.MeshStandardMaterial({ color: 0xf4f0e8, roughness: 0.88, metalness: 0.0 }),
    gunpowder: makeMaterialFromMaps(
      makeProceduralPBRMaps(32, (u, v) => {
        const grain = speckle(u, v, 20, 0.52, 3011);
        const base = 76 + grain * 42;
        return { r: base, g: base + 2, b: base + 4, rough: 0.92, metal: 0.08, h: 0.45 + grain * 0.4 };
      })
    ),
    lilyPad: new THREE.MeshStandardMaterial({ color: 0x3b7a38, roughness: 0.62, metalness: 0.0 }),
    vineLeaf: new THREE.MeshStandardMaterial({ color: 0x456e35, roughness: 0.78, metalness: 0.0 }),
  };
}

export function getSharedMaterialLib() {
  if (!cachedMaterialLib) cachedMaterialLib = buildSharedMaterialLib();
  return cachedMaterialLib;
}

// ============================================================================
// ITEM 3D VOXEL MODELS (for World Drops, First-Person Hand & 3D Inventory Icons)
// ============================================================================

export function createItemModel(itemId: string, atlas: PBRAtlasSet): THREE.Group {
  const def = ITEMS[itemId];
  const lib = getSharedMaterialLib();
  const group = new THREE.Group();

  // 1. Placeable Block Mini-Voxel (custom non-cube blocks use sculpted 3D models below)
  const customBlockItems = new Set([
    'torch',
    'wooden_door',
    'wooden_fence',
    'fence_gate',
    'ladder',
    'wooden_stairs',
    'stone_stairs',
    'wooden_slab',
    'stone_slab',
    'stalactite',
    'bed',
    'lily_pad',
    'vine',
  ]);
  if (def?.blockId !== undefined && !customBlockItems.has(itemId)) {
    const bdef = BLOCKS[def.blockId as BlockId];
    if (bdef?.crossBillboard) {
      const rect = getTileUVRect(bdef.tileTop, atlas);
      const geo = new THREE.PlaneGeometry(0.46, 0.46);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(
          i,
          THREE.MathUtils.lerp(rect.u0, rect.u1, uv.getX(i)),
          THREE.MathUtils.lerp(rect.v1, rect.v0, uv.getY(i))
        );
      }
      const mat = new THREE.MeshStandardMaterial({
        map: atlas.albedo,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        color: bdef.tintTop ? 0x82c956 : 0xffffff,
        roughness: 0.68,
      });
      const p1 = new THREE.Mesh(geo, mat);
      p1.rotation.y = Math.PI * 0.25;
      const p2 = new THREE.Mesh(geo, mat);
      p2.rotation.y = -Math.PI * 0.25;
      group.add(p1, p2);
      return group;
    }

    const isCactus = bdef.id === BLOCK_IDS.CACTUS;
    const isSnowLayer = bdef.id === BLOCK_IDS.SNOW_LAYER;
    const isGlass = bdef.id === BLOCK_IDS.GLASS;
    const geo = new THREE.BoxGeometry(isCactus ? 0.32 : 0.38, isSnowLayer ? 0.14 : 0.38, isCactus ? 0.32 : 0.38);
    // Map face UVs cleanly to top/side/bottom/front tiles (+Z face = 4 shows front if present)
    const uvAttr = geo.attributes.uv;
    const frontTile = bdef.tileFront ?? bdef.tileSide;
    const faceTiles = [bdef.tileSide, bdef.tileSide, bdef.tileTop, bdef.tileBottom, frontTile, bdef.tileSide];
    for (let f = 0; f < 6; f++) {
      const rect = getTileUVRect(faceTiles[f], atlas);
      for (let k = 0; k < 4; k++) {
        const vi = f * 4 + k;
        const u = uvAttr.getX(vi);
        const v = uvAttr.getY(vi);
        uvAttr.setXY(
          vi,
          THREE.MathUtils.lerp(rect.u0, rect.u1, u),
          THREE.MathUtils.lerp(rect.v1, rect.v0, v)
        );
      }
    }
    const mat = new THREE.MeshStandardMaterial({
      map: atlas.albedo,
      normalMap: atlas.normal,
      roughnessMap: atlas.orm,
      roughness: isGlass ? 0.18 : 0.9,
      metalness: isGlass ? 0.12 : 0.05,
      color: bdef.tintTop && bdef.id === 6 ? 0x76b852 : 0xffffff,
      alphaTest: bdef.transparent ? 0.5 : 0,
      side: isGlass ? THREE.DoubleSide : THREE.FrontSide,
      envMapIntensity: 0.85,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = !isGlass;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  }

  // 2. Non-block Items: Tools, Materials, Foods (all multi-part PBR Voxel Models)
  const addPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  switch (itemId) {
    case 'planks': {
      addPart(0.42, 0.08, 0.36, 0, -0.08, 0, lib.toolWood);
      addPart(0.42, 0.08, 0.36, 0.02, 0.01, -0.01, lib.toolWood, 0, 0.14, 0);
      addPart(0.42, 0.08, 0.36, -0.01, 0.10, 0.01, lib.toolWood, 0, -0.08, 0);
      break;
    }
    case 'sticks': {
      addPart(0.055, 0.48, 0.055, -0.06, 0, 0, lib.toolWood, 0, 0, 0.18);
      addPart(0.055, 0.48, 0.055, 0.06, 0.02, 0.02, lib.toolWood, 0.08, 0, -0.14);
      break;
    }
    case 'wooden_pickaxe':
    case 'pickaxe':
    case 'iron_pickaxe':
    case 'gold_pickaxe':
    case 'diamond_pickaxe': {
      const headMat =
        itemId === 'wooden_pickaxe'
          ? lib.toolWoodBlade
          : itemId === 'iron_pickaxe'
          ? lib.armorIron
          : itemId === 'gold_pickaxe'
          ? lib.armorGold
          : itemId === 'diamond_pickaxe'
          ? lib.armorDiamond
          : lib.toolMetal;
      const collarMat =
        itemId === 'iron_pickaxe' || itemId === 'diamond_pickaxe'
          ? lib.toolMetal
          : itemId === 'gold_pickaxe'
          ? lib.gold
          : lib.leather;
      // Handle + grip + pick head aligned along Z so prongs face forward (-Z) when held
      addPart(0.058, 0.54, 0.058, 0, -0.04, 0, lib.toolWood);
      addPart(0.08, 0.075, 0.08, 0, 0.21, 0, collarMat);
      addPart(0.092, 0.095, 0.092, 0, 0.23, 0, headMat);
      addPart(0.068, 0.068, 0.21, 0, 0.21, -0.12, headMat, -0.24, 0, 0);
      addPart(0.068, 0.068, 0.21, 0, 0.21, 0.12, headMat, 0.24, 0, 0);
      addPart(0.046, 0.044, 0.095, 0, 0.16, -0.23, headMat, -0.45, 0, 0);
      addPart(0.046, 0.044, 0.095, 0, 0.16, 0.23, headMat, 0.45, 0, 0);
      break;
    }
    case 'wooden_axe':
    case 'axe':
    case 'iron_axe':
    case 'gold_axe':
    case 'diamond_axe': {
      const headMat =
        itemId === 'wooden_axe'
          ? lib.toolWoodBlade
          : itemId === 'iron_axe'
          ? lib.armorIron
          : itemId === 'gold_axe'
          ? lib.armorGold
          : itemId === 'diamond_axe'
          ? lib.armorDiamond
          : lib.toolMetal;
      // Cutting edge strictly points forward (-Z) away from the player toward the block!
      addPart(0.058, 0.54, 0.058, 0, -0.04, 0, lib.toolWood);
      addPart(0.078, 0.085, 0.078, 0, -0.25, 0, lib.leather);
      addPart(0.084, 0.12, 0.10, 0, 0.18, -0.04, headMat); // Socket & poll
      addPart(0.064, 0.10, 0.06, 0, 0.18, 0.045, headMat); // Back poll
      addPart(0.052, 0.185, 0.14, 0, 0.18, -0.13, headMat); // Cheek
      addPart(0.026, 0.23, 0.048, 0, 0.17, -0.215, headMat); // Honed cutting edge facing -Z
      break;
    }
    case 'wooden_shovel':
    case 'shovel':
    case 'iron_shovel':
    case 'gold_shovel':
    case 'diamond_shovel': {
      const bladeMat =
        itemId === 'wooden_shovel'
          ? lib.toolWoodBlade
          : itemId === 'iron_shovel'
          ? lib.armorIron
          : itemId === 'gold_shovel'
          ? lib.armorGold
          : itemId === 'diamond_shovel'
          ? lib.armorDiamond
          : lib.toolMetal;
      addPart(0.056, 0.52, 0.056, 0, -0.06, 0, lib.toolWood); // Shaft
      addPart(0.078, 0.08, 0.078, 0, -0.26, 0, lib.leather); // Leather grip
      addPart(0.085, 0.06, 0.085, 0, 0.14, 0, bladeMat); // Socket collar
      addPart(0.18, 0.18, 0.046, 0, 0.24, 0, bladeMat); // Main spade scoop
      addPart(0.13, 0.07, 0.036, 0, 0.34, 0, bladeMat); // Tapered tip
      addPart(0.08, 0.04, 0.03, 0, 0.39, 0, bladeMat); // Pointed edge
      break;
    }
    case 'wooden_sword':
    case 'sword':
    case 'iron_sword':
    case 'gold_sword':
    case 'diamond_sword': {
      const bladeMat =
        itemId === 'wooden_sword'
          ? lib.toolWoodBlade
          : itemId === 'iron_sword'
          ? lib.armorIron
          : itemId === 'gold_sword'
          ? lib.armorGold
          : itemId === 'diamond_sword'
          ? lib.armorDiamond
          : lib.toolMetal;
      const guardMat =
        itemId === 'iron_sword'
          ? lib.toolMetal
          : itemId === 'diamond_sword'
          ? lib.gold
          : bladeMat;
      addPart(0.058, 0.16, 0.058, 0, -0.22, 0, lib.leather); // Grip
      addPart(0.088, 0.05, 0.088, 0, -0.31, 0, guardMat); // Pommel
      addPart(0.078, 0.048, 0.23, 0, -0.13, 0, guardMat); // Crossguard
      addPart(0.034, 0.37, 0.084, 0, 0.08, 0, bladeMat); // Blade body facing forward/back
      addPart(0.024, 0.11, 0.052, 0, 0.30, 0, bladeMat); // Tapered tip
      break;
    }
    case 'iron_ingot':
    case 'gold_ingot': {
      const ingotMat = itemId === 'gold_ingot' ? lib.armorGold : lib.armorIron;
      const topMat = itemId === 'gold_ingot' ? lib.gold : lib.toolMetal;
      addPart(0.36, 0.09, 0.19, 0, -0.04, 0, ingotMat, 0.05, 0.24, 0.03);
      addPart(0.30, 0.06, 0.145, 0, 0.035, 0, ingotMat, 0.05, 0.24, 0.03);
      addPart(0.24, 0.025, 0.10, 0, 0.075, 0, topMat, 0.05, 0.24, 0.03);
      break;
    }
    case 'diamond': {
      // Faceted crystalline octahedron-style diamond gem
      addPart(0.24, 0.24, 0.14, 0, 0, 0, lib.diamondGem, 0, 0.18, Math.PI * 0.25);
      addPart(0.18, 0.30, 0.12, 0, 0.01, 0, lib.armorDiamond, 0, 0.18, 0);
      addPart(0.30, 0.16, 0.10, 0, -0.01, 0, lib.diamondGem, 0, 0.18, 0);
      break;
    }
    case 'shield': {
      // Sculpted oak & iron kite/heater shield facing forward (-Z)
      addPart(0.36, 0.48, 0.045, 0, 0.02, 0, lib.toolWood); // Oak plank board
      addPart(0.26, 0.10, 0.045, 0, -0.25, 0, lib.toolWood); // Tapered shield tip
      // Forged iron border rim
      addPart(0.40, 0.045, 0.06, 0, 0.26, 0, lib.armorIron); // Top rim
      addPart(0.045, 0.50, 0.06, -0.18, 0.02, 0, lib.armorIron); // Left rim
      addPart(0.045, 0.50, 0.06, 0.18, 0.02, 0, lib.armorIron); // Right rim
      addPart(0.30, 0.045, 0.06, 0, -0.29, 0, lib.armorIron); // Bottom rim
      // Central iron boss & cross brace on front (-Z)
      addPart(0.12, 0.12, 0.05, 0, 0.04, -0.025, lib.toolMetal);
      addPart(0.05, 0.05, 0.035, 0, 0.04, -0.05, lib.gold);
      // Rear leather grip handle (+Z)
      addPart(0.06, 0.16, 0.07, 0, 0.02, 0.05, lib.leather);
      break;
    }
    case 'wooden_door': {
      // Mini 2-panel timber door with upper window & brass handle
      addPart(0.26, 0.24, 0.05, 0, -0.14, 0, lib.toolWood);
      addPart(0.06, 0.24, 0.05, -0.10, 0.10, 0, lib.toolWood);
      addPart(0.06, 0.24, 0.05, 0.10, 0.10, 0, lib.toolWood);
      addPart(0.26, 0.06, 0.05, 0, 0.21, 0, lib.toolWood);
      addPart(0.26, 0.04, 0.05, 0, 0.08, 0, lib.toolWood);
      addPart(0.04, 0.04, 0.07, 0.08, -0.02, 0, lib.gold);
      addPart(0.27, 0.03, 0.058, 0, -0.20, 0, lib.toolMetal);
      break;
    }
    case 'wooden_fence': {
      addPart(0.09, 0.36, 0.09, -0.12, 0, 0, lib.toolWood);
      addPart(0.09, 0.36, 0.09, 0.12, 0, 0, lib.toolWood);
      addPart(0.36, 0.065, 0.05, 0, 0.09, 0, lib.toolWoodBlade);
      addPart(0.36, 0.065, 0.05, 0, -0.06, 0, lib.toolWoodBlade);
      break;
    }
    case 'fence_gate': {
      addPart(0.075, 0.34, 0.075, -0.16, 0, 0, lib.toolWood);
      addPart(0.075, 0.34, 0.075, 0.16, 0, 0, lib.toolWood);
      addPart(0.28, 0.07, 0.045, 0, 0.08, 0, lib.toolWoodBlade);
      addPart(0.28, 0.07, 0.045, 0, -0.07, 0, lib.toolWoodBlade);
      addPart(0.06, 0.22, 0.055, 0, 0.01, 0, lib.toolWood);
      break;
    }
    case 'ladder': {
      addPart(0.055, 0.44, 0.05, -0.12, 0, 0, lib.toolWood);
      addPart(0.055, 0.44, 0.05, 0.12, 0, 0, lib.toolWood);
      for (const ry of [-0.15, -0.05, 0.05, 0.15]) {
        addPart(0.22, 0.04, 0.04, 0, ry, 0, lib.toolWoodBlade);
      }
      break;
    }
    case 'wooden_stairs':
    case 'stone_stairs': {
      const m = itemId === 'stone_stairs' ? lib.armorStone : lib.toolWoodBlade;
      addPart(0.36, 0.17, 0.36, 0, -0.085, 0, m);
      addPart(0.36, 0.17, 0.18, 0, 0.085, -0.09, m);
      break;
    }
    case 'wooden_slab':
    case 'stone_slab': {
      const m = itemId === 'stone_slab' ? lib.armorStone : lib.toolWoodBlade;
      addPart(0.38, 0.18, 0.38, 0, -0.06, 0, m);
      break;
    }
    case 'stalactite': {
      addPart(0.24, 0.14, 0.24, 0, 0.14, 0, lib.armorStone);
      addPart(0.16, 0.15, 0.16, 0, 0.0, 0, lib.armorStone);
      addPart(0.08, 0.14, 0.08, 0, -0.14, 0, lib.armorStone);
      break;
    }
    case 'bucket':
    case 'water_bucket': {
      const hasWater = itemId === 'water_bucket';
      // Forged iron pail: tapered bottom, 4 walls, rolled top rim & arched bail handle
      addPart(0.22, 0.035, 0.22, 0, -0.145, 0, lib.toolMetal); // Base plate
      addPart(0.26, 0.26, 0.03, 0, -0.01, -0.125, lib.armorIron, -0.08, 0, 0); // Front wall
      addPart(0.26, 0.26, 0.03, 0, -0.01, 0.125, lib.armorIron, 0.08, 0, 0); // Back wall
      addPart(0.03, 0.26, 0.26, -0.125, -0.01, 0, lib.armorIron, 0, 0, 0.08); // Left wall
      addPart(0.03, 0.26, 0.26, 0.125, -0.01, 0, lib.armorIron, 0, 0, -0.08); // Right wall
      // Rolled steel rim + hoop band
      addPart(0.30, 0.035, 0.04, 0, 0.125, -0.14, lib.toolMetal);
      addPart(0.30, 0.035, 0.04, 0, 0.125, 0.14, lib.toolMetal);
      addPart(0.04, 0.035, 0.30, -0.14, 0.125, 0, lib.toolMetal);
      addPart(0.04, 0.035, 0.30, 0.14, 0.125, 0, lib.toolMetal);
      // Bail handle arch
      addPart(0.022, 0.12, 0.022, -0.145, 0.18, 0, lib.toolMetal, 0, 0, -0.15);
      addPart(0.022, 0.12, 0.022, 0.145, 0.18, 0, lib.toolMetal, 0, 0, 0.15);
      addPart(0.27, 0.024, 0.024, 0, 0.24, 0, lib.toolMetal);
      if (hasWater) {
        // Shimmering aqua water fill inside bucket
        addPart(0.23, 0.21, 0.23, 0, -0.005, 0, lib.bucketWater);
      }
      break;
    }
    case 'bow': {
      // Sculpted multi-segment laminated recurve hunter's bow (-Z forward arch, +Z bowstring)
      // Central dark-walnut ergonomic riser + stitched leather grip + brass/gold ferrules + arrow rest
      addPart(0.054, 0.17, 0.066, 0, 0, -0.125, lib.bowRiserWood); // Sculpted riser core
      addPart(0.062, 0.105, 0.074, 0, 0, -0.125, lib.leather); // Leather grip wrap
      addPart(0.068, 0.022, 0.078, 0, 0.064, -0.125, lib.gold); // Upper brass collar ferrule
      addPart(0.068, 0.022, 0.078, 0, -0.064, -0.125, lib.gold); // Lower brass collar ferrule
      addPart(0.044, 0.018, 0.056, -0.044, 0.048, -0.125, lib.toolWoodBlade); // Carved arrow rest shelf

      // Laminated gracefully curved upper & lower limbs (4 tapered segments each + horn recurve tips)
      for (const sy of [1, -1]) {
        // Segment 1: Inner fade limb (walnut + oak lamination)
        addPart(0.048, 0.115, 0.046, 0, sy * 0.125, -0.112, lib.bowRiserWood, sy * -0.18, 0, 0);
        addPart(0.036, 0.11, 0.018, 0, sy * 0.125, -0.136, lib.toolWoodBlade, sy * -0.18, 0, 0);
        // Segment 2: Mid flex limb
        addPart(0.042, 0.115, 0.038, 0, sy * 0.225, -0.082, lib.toolWood, sy * -0.42, 0, 0);
        addPart(0.032, 0.11, 0.014, 0, sy * 0.225, -0.102, lib.toolWoodBlade, sy * -0.42, 0, 0);
        // Segment 3: Outer sweeping limb
        addPart(0.035, 0.11, 0.030, 0, sy * 0.308, -0.024, lib.toolWoodBlade, sy * -0.72, 0, 0);
        // Brass decorative limb band
        addPart(0.042, 0.016, 0.038, 0, sy * 0.268, -0.056, lib.gold, sy * -0.56, 0, 0);
        // Segment 4: Recurve reflex tip curving slightly back forward + carved ivory horn nock
        addPart(0.028, 0.078, 0.026, 0, sy * 0.366, 0.034, lib.bowRiserWood, sy * -0.46, 0, 0);
        addPart(0.034, 0.038, 0.042, 0, sy * 0.398, 0.056, lib.boneTooth, sy * -0.35, 0, 0);
      }

      // Two-segment articulated bowstring (meets at nock point y=0, z=+0.068; flexes into V when drawn!)
      const stringUpper = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.39, 0.012), lib.bowString);
      stringUpper.position.set(0, 0.195, 0.068);
      group.add(stringUpper);

      const stringLower = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.39, 0.012), lib.bowString);
      stringLower.position.set(0, -0.195, 0.068);
      group.add(stringLower);

      // Nocked arrow resting across the shelf (visible & slides back smoothly during RMB draw!)
      const nockedArrow = new THREE.Group();
      nockedArrow.visible = false;
      nockedArrow.position.set(-0.038, 0.056, -0.12);
      const aPart = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        nockedArrow.add(m);
      };
      aPart(0.024, 0.024, 0.56, 0, 0, -0.02, lib.toolWood); // Shaft pointing -Z
      aPart(0.068, 0.028, 0.10, 0, 0, -0.30, lib.flint); // Flint head
      aPart(0.038, 0.022, 0.06, 0, 0, -0.36, lib.flint); // Sharp tip
      aPart(0.095, 0.012, 0.11, 0, 0, 0.21, lib.feather); // Horizontal fletching
      aPart(0.012, 0.095, 0.11, 0, 0, 0.21, lib.feather); // Vertical fletching
      group.add(nockedArrow);

      group.userData.bowParts = { stringUpper, stringLower, nockedArrow };
      break;
    }
    case 'coal': {
      // Glossy faceted anthracite coal nuggets
      addPart(0.26, 0.22, 0.24, 0, -0.02, 0, lib.coal, 0.18, 0.35, 0.12);
      addPart(0.20, 0.26, 0.18, 0.05, 0.06, 0.03, lib.coal, -0.22, 0.48, -0.16);
      addPart(0.17, 0.17, 0.22, -0.07, -0.03, -0.04, lib.coal, 0.32, -0.25, 0.28);
      addPart(0.12, 0.14, 0.12, 0.02, 0.15, -0.03, lib.coal, 0.1, 0.6, 0.2);
      break;
    }
    case 'torch': {
      // Sculpted wooden torch with forged iron collar & glowing multi-layer flame head
      addPart(0.09, 0.42, 0.09, 0, -0.10, 0, lib.toolWood); // Oak handle shaft
      addPart(0.11, 0.045, 0.11, 0, -0.28, 0, lib.leather); // Grip butt cap
      addPart(0.115, 0.065, 0.115, 0, 0.12, 0, lib.toolMetal); // Forged iron collar bracket
      addPart(0.105, 0.08, 0.105, 0, 0.18, 0, lib.coal); // Burning coal head base
      addPart(0.115, 0.115, 0.115, 0, 0.24, 0, lib.torchFlame); // Outer warm amber flame
      addPart(0.075, 0.135, 0.075, 0, 0.27, 0, lib.torchCore); // Bright inner flame tongue
      break;
    }
    case 'flint': {
      // Chipped faceted dark flint stone
      addPart(0.24, 0.22, 0.12, 0, -0.03, 0, lib.flint, 0.08, 0.18, 0.12);
      addPart(0.18, 0.24, 0.10, 0.03, 0.06, 0.01, lib.flint, -0.08, -0.12, -0.18);
      addPart(0.11, 0.14, 0.07, 0.06, 0.15, 0.0, lib.flint, 0, 0.1, -0.28);
      break;
    }
    case 'arrow': {
      // Flint-tipped wooden arrow with crossed white feather fletching
      addPart(0.034, 0.44, 0.034, 0, -0.02, 0, lib.toolWood); // Shaft
      addPart(0.085, 0.11, 0.032, 0, 0.23, 0, lib.flint); // Flint arrowhead body
      addPart(0.045, 0.07, 0.028, 0, 0.30, 0, lib.flint); // Sharp tip
      addPart(0.11, 0.12, 0.014, 0, -0.20, 0, lib.feather); // Fletching vane X
      addPart(0.014, 0.12, 0.11, 0, -0.20, 0, lib.feather); // Fletching vane Z
      break;
    }
    case 'charcoal': {
      addPart(0.28, 0.22, 0.24, 0, -0.02, 0, lib.charcoal, 0.15, 0.3, 0.1);
      addPart(0.22, 0.26, 0.18, 0.04, 0.05, 0.03, lib.charcoal, -0.2, 0.5, -0.15);
      addPart(0.16, 0.16, 0.22, -0.06, -0.04, -0.04, lib.charcoal, 0.3, -0.2, 0.25);
      break;
    }
    case 'raw_pork':
    case 'raw_beef':
    case 'raw_mutton':
    case 'raw_chicken':
    case 'cooked_pork':
    case 'cooked_beef':
    case 'cooked_mutton':
    case 'cooked_chicken': {
      const isCooked = itemId.startsWith('cooked_');
      const mMat = isCooked ? lib.cookedMeat : lib.meat;
      addPart(0.32, 0.12, 0.24, 0, 0, 0, mMat);
      addPart(0.22, 0.13, 0.16, 0.04, 0.01, 0.02, mMat);
      if (itemId === 'raw_chicken' || itemId === 'cooked_chicken') {
        addPart(0.07, 0.07, 0.18, 0, 0.01, -0.14, lib.boneTooth);
      } else {
        addPart(0.06, 0.13, 0.06, -0.11, 0.01, -0.05, lib.boneTooth);
      }
      break;
    }
    case 'leather': {
      addPart(0.36, 0.045, 0.28, 0, -0.02, 0, lib.leather, 0, 0.1, 0);
      addPart(0.26, 0.04, 0.20, 0.03, 0.02, 0.02, lib.leather, 0, -0.15, 0);
      break;
    }
    case 'wool': {
      addPart(0.34, 0.28, 0.34, 0, 0, 0, lib.wool);
      addPart(0.26, 0.32, 0.26, 0.02, 0.02, -0.02, lib.wool);
      break;
    }
    case 'feather': {
      addPart(0.03, 0.46, 0.03, 0, 0, 0, lib.boneTooth, 0, 0, -0.35);
      addPart(0.14, 0.30, 0.015, 0.04, 0.05, 0, lib.feather, 0, 0, -0.35);
      addPart(0.09, 0.20, 0.015, 0.09, 0.13, 0, lib.feather, 0, 0, -0.35);
      break;
    }
    case 'egg': {
      addPart(0.22, 0.28, 0.22, 0, 0, 0, lib.egg);
      addPart(0.16, 0.33, 0.16, 0, 0.02, 0, lib.egg);
      addPart(0.26, 0.18, 0.26, 0, -0.02, 0, lib.egg);
      break;
    }
    case 'raw_cod':
    case 'cooked_cod': {
      const fMat = itemId === 'cooked_cod' ? lib.fishCooked : lib.fishCod;
      addPart(0.14, 0.18, 0.36, 0, 0, 0.04, fMat);
      addPart(0.10, 0.14, 0.10, 0, 0, 0.24, fMat);
      addPart(0.03, 0.20, 0.14, 0, 0, -0.20, lib.fishFin);
      addPart(0.03, 0.09, 0.20, 0, 0.13, -0.02, lib.fishFin);
      break;
    }
    case 'raw_salmon':
    case 'cooked_salmon': {
      const fMat = itemId === 'cooked_salmon' ? lib.fishCooked : lib.fishSalmon;
      addPart(0.13, 0.17, 0.42, 0, 0, 0.03, fMat);
      addPart(0.09, 0.13, 0.11, 0, 0, 0.26, fMat);
      addPart(0.03, 0.10, 0.14, 0, 0.07, -0.24, lib.fishFin);
      addPart(0.03, 0.10, 0.14, 0, -0.07, -0.24, lib.fishFin);
      addPart(0.03, 0.08, 0.18, 0, 0.12, -0.04, lib.fishFin);
      break;
    }
    case 'clownfish': {
      addPart(0.12, 0.18, 0.28, 0, 0, 0.02, lib.fishClownfish);
      addPart(0.13, 0.18, 0.05, 0, 0, 0.04, lib.eyeWhite);
      addPart(0.13, 0.16, 0.045, 0, 0, -0.07, lib.eyeWhite);
      addPart(0.03, 0.14, 0.10, 0, 0, -0.17, lib.fishClownfish);
      addPart(0.03, 0.08, 0.14, 0, 0.12, -0.01, lib.fishClownfish);
      break;
    }
    case 'pufferfish': {
      addPart(0.24, 0.24, 0.26, 0, 0, 0, lib.fishPufferfish);
      addPart(0.04, 0.04, 0.04, 0.13, 0.06, 0.04, lib.boneTooth);
      addPart(0.04, 0.04, 0.04, -0.13, 0.06, 0.04, lib.boneTooth);
      addPart(0.04, 0.04, 0.04, 0, 0.13, 0, lib.boneTooth);
      addPart(0.03, 0.10, 0.09, 0, 0, -0.16, lib.fishFin);
      break;
    }
    case 'boat': {
      // Miniature oak rowing boat icon & held item model
      addPart(0.32, 0.04, 0.46, 0, -0.06, 0, lib.boatOak); // Floor
      addPart(0.045, 0.11, 0.46, -0.16, 0.01, 0, lib.boatOak); // Left gunwale
      addPart(0.045, 0.11, 0.46, 0.16, 0.01, 0, lib.boatOak); // Right gunwale
      addPart(0.32, 0.11, 0.05, 0, 0.01, 0.22, lib.boatOak); // Stern
      addPart(0.26, 0.11, 0.06, 0, 0.01, -0.23, lib.boatOak); // Tapered bow
      addPart(0.28, 0.035, 0.09, 0, 0.02, 0.02, lib.toolWoodBlade); // Bench seat
      addPart(0.24, 0.025, 0.035, -0.21, 0.07, 0.01, lib.toolWood, 0, 0.18, -0.22); // Left oar
      addPart(0.24, 0.025, 0.035, 0.21, 0.07, 0.01, lib.toolWood, 0, -0.18, 0.22); // Right oar
      break;
    }
    case 'treasure_map': {
      // Unrolled treasure parchment scroll with red X & wooden dowel handles
      addPart(0.36, 0.025, 0.40, 0, 0, 0, lib.parchment);
      addPart(0.42, 0.055, 0.055, 0, 0.01, -0.20, lib.toolWood);
      addPart(0.42, 0.055, 0.055, 0, 0.01, 0.20, lib.toolWood);
      addPart(0.03, 0.062, 0.062, -0.21, 0.01, 0.20, lib.gold);
      addPart(0.03, 0.062, 0.062, 0.21, 0.01, 0.20, lib.gold);
      break;
    }
    case 'ocean_gem': {
      // Faceted glowing aquamarine ocean relic in gold bezel
      addPart(0.24, 0.28, 0.18, 0, 0, 0, lib.aquamarine);
      addPart(0.16, 0.36, 0.14, 0, 0, 0, lib.aquamarine);
      addPart(0.30, 0.16, 0.14, 0, 0, 0, lib.aquamarine);
      addPart(0.10, 0.06, 0.20, 0, 0.16, 0, lib.gold);
      break;
    }
    case 'golden_apple': {
      // Gleaming faceted golden apple with stem & emerald leaf
      addPart(0.28, 0.26, 0.28, 0, -0.02, 0, lib.gold);
      addPart(0.22, 0.30, 0.22, 0, -0.01, 0, lib.gold);
      addPart(0.04, 0.11, 0.04, 0, 0.17, 0, lib.toolWood, 0.15, 0, -0.12);
      addPart(0.12, 0.03, 0.07, 0.07, 0.19, 0.02, lib.armorLeaf, 0.2, 0.3, 0.35);
      break;
    }
    case 'bed': {
      // Miniature 2-block oak frame bed with headboard, low footboard, crimson quilt, folded cuff & raised pillow
      addPart(0.30, 0.05, 0.56, 0, -0.065, 0, lib.toolWood); // Oak frame base
      for (const lx of [-0.125, 0.125]) {
        for (const lz of [-0.245, 0.245]) {
          addPart(0.05, 0.09, 0.05, lx, -0.125, lz, lib.toolWood); // 4 oak legs
        }
      }
      addPart(0.30, 0.20, 0.04, 0, 0.035, -0.265, lib.toolWood); // Tall oak headboard
      addPart(0.30, 0.11, 0.035, 0, -0.01, 0.265, lib.toolWood); // Low oak footboard
      addPart(0.28, 0.07, 0.50, 0, -0.01, 0, lib.bedPillow); // White linen mattress
      addPart(0.30, 0.065, 0.34, 0, 0.01, 0.08, lib.bedBlanket); // Crimson quilt
      addPart(0.295, 0.05, 0.06, 0, 0.02, -0.105, lib.bedPillow); // Folded white cuff
      addPart(0.22, 0.045, 0.105, 0, 0.045, -0.19, lib.bedPillow); // Plump pillow base
      addPart(0.17, 0.025, 0.075, 0, 0.075, -0.19, lib.bedPillow); // Pillow crown puff
      break;
    }
    case 'lily_pad': {
      // Flat notched marsh lily pad
      addPart(0.42, 0.035, 0.32, 0, 0, -0.05, lib.lilyPad);
      addPart(0.18, 0.035, 0.14, -0.12, 0, 0.15, lib.lilyPad);
      addPart(0.18, 0.035, 0.14, 0.12, 0, 0.15, lib.lilyPad);
      addPart(0.24, 0.04, 0.04, 0, 0.005, -0.04, lib.armorLeaf);
      break;
    }
    case 'vine': {
      // Hanging marsh vine strands
      addPart(0.06, 0.44, 0.03, -0.11, 0.01, 0, lib.vineLeaf);
      addPart(0.055, 0.38, 0.03, 0.01, 0.04, 0.01, lib.vineLeaf);
      addPart(0.06, 0.40, 0.03, 0.12, -0.02, -0.01, lib.vineLeaf);
      addPart(0.28, 0.055, 0.035, 0, 0.14, 0, lib.armorLeaf);
      addPart(0.24, 0.05, 0.035, 0.01, -0.05, 0, lib.armorLeaf);
      break;
    }
    case 'string': {
      // Spun white spider-silk loops
      addPart(0.28, 0.045, 0.045, 0, 0.11, 0, lib.bedPillow, 0, 0.1, 0.2);
      addPart(0.045, 0.26, 0.045, -0.11, -0.01, 0.01, lib.bedPillow, 0, 0, 0.12);
      addPart(0.045, 0.26, 0.045, 0.11, -0.01, -0.01, lib.bedPillow, 0, 0, -0.12);
      addPart(0.26, 0.045, 0.045, 0, -0.12, 0, lib.bedPillow, 0, -0.1, -0.18);
      addPart(0.16, 0.035, 0.035, 0.02, 0, 0.02, lib.bedPillow, 0.2, 0.3, 0.55);
      break;
    }
    case 'bone': {
      // Bleached femur shaft with double condyles
      addPart(0.075, 0.38, 0.075, 0, 0, 0, lib.boneTooth, 0, 0, -0.58);
      addPart(0.14, 0.085, 0.09, -0.12, 0.16, 0, lib.boneTooth, 0, 0, -0.58);
      addPart(0.14, 0.085, 0.09, 0.12, -0.16, 0, lib.boneTooth, 0, 0, -0.58);
      break;
    }
    case 'gunpowder': {
      // Faceted dark-grey explosive powder mound
      addPart(0.32, 0.10, 0.30, 0, -0.07, 0, lib.gunpowder, 0, 0.2, 0);
      addPart(0.22, 0.10, 0.22, 0.01, 0.01, -0.01, lib.gunpowder, 0, -0.35, 0);
      addPart(0.12, 0.08, 0.12, 0, 0.08, 0, lib.gunpowder, 0.1, 0.5, 0);
      break;
    }
    default: {
      if (def?.category === 'armor' && def.armorTier && def.armorSlot) {
        const tierMat =
          def.armorTier === 'leaf'
            ? lib.armorLeaf
            : def.armorTier === 'stick'
            ? lib.armorStick
            : def.armorTier === 'leather'
            ? lib.armorLeather
            : def.armorTier === 'iron'
            ? lib.armorIron
            : def.armorTier === 'gold'
            ? lib.armorGold
            : def.armorTier === 'diamond'
            ? lib.armorDiamond
            : lib.armorStone;
        const trimMat =
          def.armorTier === 'leaf'
            ? lib.toolWood
            : def.armorTier === 'stick'
            ? lib.leather
            : def.armorTier === 'leather' || def.armorTier === 'iron' || def.armorTier === 'diamond'
            ? lib.gold
            : def.armorTier === 'gold'
            ? lib.armorIron
            : lib.toolMetal;

        if (def.armorSlot === 'helmet') {
          addPart(0.32, 0.22, 0.32, 0, 0.03, 0, tierMat); // Crown
          addPart(0.35, 0.06, 0.35, 0, -0.05, 0, trimMat); // Brow/rim band
          addPart(0.06, 0.14, 0.24, -0.16, -0.06, 0.02, tierMat); // Cheek L
          addPart(0.06, 0.14, 0.24, 0.16, -0.06, 0.02, tierMat); // Cheek R
          if (def.armorTier === 'leaf') {
            addPart(0.14, 0.10, 0.04, 0.10, 0.16, 0.04, tierMat, 0.2, 0.2, -0.4); // Sprout leaf crest
          } else if (
            def.armorTier === 'stone' ||
            def.armorTier === 'iron' ||
            def.armorTier === 'gold' ||
            def.armorTier === 'diamond'
          ) {
            addPart(0.06, 0.16, 0.05, 0, -0.04, -0.17, trimMat); // Nose guard
            if (def.armorTier === 'iron' || def.armorTier === 'gold' || def.armorTier === 'diamond') {
              addPart(0.08, 0.09, 0.28, 0, 0.16, 0, trimMat); // Forged knight crest ridge
            }
          }
        } else if (def.armorSlot === 'chestplate') {
          addPart(0.30, 0.34, 0.18, 0, -0.01, 0, tierMat); // Torso plate
          addPart(0.13, 0.13, 0.20, -0.20, 0.11, 0, tierMat, 0, 0, 0.18); // Pauldron L
          addPart(0.13, 0.13, 0.20, 0.20, 0.11, 0, tierMat, 0, 0, -0.18); // Pauldron R
          addPart(0.32, 0.06, 0.20, 0, -0.13, 0, trimMat); // Waist belt
          addPart(0.08, 0.08, 0.03, 0, 0.04, -0.10, trimMat); // Chest emblem
        } else if (def.armorSlot === 'leggings') {
          addPart(0.30, 0.08, 0.18, 0, 0.14, 0, trimMat); // Waistband
          addPart(0.12, 0.28, 0.16, -0.085, -0.04, 0, tierMat); // Leg L
          addPart(0.12, 0.28, 0.16, 0.085, -0.04, 0, tierMat); // Leg R
          addPart(0.135, 0.07, 0.175, -0.085, -0.02, -0.01, trimMat); // Knee plate L
          addPart(0.135, 0.07, 0.175, 0.085, -0.02, -0.01, trimMat); // Knee plate R
        } else {
          // boots
          addPart(0.13, 0.16, 0.14, -0.095, -0.04, 0.02, tierMat); // Cuff L
          addPart(0.13, 0.16, 0.14, 0.095, -0.04, 0.02, tierMat); // Cuff R
          addPart(0.135, 0.07, 0.21, -0.095, -0.12, -0.02, trimMat); // Toe & sole L
          addPart(0.135, 0.07, 0.21, 0.095, -0.12, -0.02, trimMat); // Toe & sole R
        }
      } else {
        addPart(0.25, 0.25, 0.25, 0, 0, 0, lib.toolMetal);
      }
      break;
    }
  }

  return group;
}

/** Animates the articulated 3D bowstring (V-bend) and nocked arrow on a bow item model. */
export function updateBowDrawVisuals(
  bowHolder: THREE.Object3D,
  drawProgress: number,
  showArrow: boolean
): void {
  const bowModel = bowHolder.children[0];
  if (!bowModel) return;
  const parts = bowModel.userData?.bowParts as
    | { stringUpper: THREE.Mesh; stringLower: THREE.Mesh; nockedArrow: THREE.Group }
    | undefined;
  if (!parts) return;

  const p = clamp(drawProgress, 0, 1);
  const pullZ = p * 0.19; // Nock point pulls back along +Z
  const halfH = 0.39;
  const len = Math.hypot(halfH, pullZ);
  const scaleY = len / halfH;
  const tilt = Math.atan2(pullZ, halfH);

  parts.stringUpper.position.set(0, halfH * 0.5, 0.068 + pullZ * 0.5);
  parts.stringUpper.scale.set(1, scaleY, 1);
  parts.stringUpper.rotation.x = -tilt;

  parts.stringLower.position.set(0, -halfH * 0.5, 0.068 + pullZ * 0.5);
  parts.stringLower.scale.set(1, scaleY, 1);
  parts.stringLower.rotation.x = tilt;

  parts.nockedArrow.visible = showArrow;
  parts.nockedArrow.position.set(-0.038, 0.056, -0.10 + pullZ);
}

// ============================================================================
// SEAGULL & LAND SONGBIRD VOXEL PBR MODELS (+Z forward)
// ============================================================================

export function createBirdRig(species: BirdSpecies): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const wingPivots: THREE.Object3D[] = [];
  const legs: CreatureRig['legs'] = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const torso = new THREE.Group();
  torso.position.set(0, 0.14, 0);
  bodyPivot.add(torso);

  const headPivot = new THREE.Group();
  bodyPivot.add(headPivot);

  const tailPivot = new THREE.Group();
  bodyPivot.add(tailPivot);

  if (species === 'seagull') {
    // Sleek Coastal Seagull (+Z forward, wingspan ~1.36m)
    box(torso, 0.22, 0.17, 0.42, 0, 0, 0, lib.seagullWhite); // Streamlined chest & belly
    box(torso, 0.18, 0.10, 0.18, 0, 0.02, 0.21, lib.seagullWhite); // Chest taper
    box(torso, 0.20, 0.055, 0.30, 0, 0.08, -0.02, lib.seagullSlate); // Slate-grey mantle

    // Head & Hooked Yellow Beak with Red Spot
    headPivot.position.set(0, 0.20, 0.20);
    box(headPivot, 0.15, 0.14, 0.16, 0, 0.04, 0.04, lib.seagullWhite); // Head cranium
    box(headPivot, 0.055, 0.042, 0.13, 0, 0.015, 0.16, lib.beakGold); // Upper bill
    box(headPivot, 0.042, 0.024, 0.045, 0, -0.004, 0.205, lib.combRed); // Signature red gonys spot
    for (const sx of [-1, 1]) {
      box(headPivot, 0.02, 0.036, 0.036, sx * 0.078, 0.055, 0.07, lib.darkDetail);
      const lid = box(headPivot, 0.024, 0.04, 0.04, sx * 0.079, 0.075, 0.07, lib.seagullWhite);
      lid.scale.y = 0.05;
      eyelids.push(lid);
    }

    // Fanned White Tail with dark subterminal band
    tailPivot.position.set(0, 0.15, -0.21);
    box(tailPivot, 0.22, 0.03, 0.18, 0, 0, -0.08, lib.seagullWhite);
    box(tailPivot, 0.20, 0.032, 0.035, 0, 0.002, -0.15, lib.darkDetail);

    // Swept Multi-Segment Gull Wings (left index 0 = -X, right index 1 = +X)
    for (const sx of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(sx * 0.11, 0.18, 0.04);
      bodyPivot.add(wing);
      box(wing, 0.30, 0.038, 0.18, sx * 0.15, 0, -0.01, lib.seagullSlate, 0, sx * -0.08, 0);
      box(wing, 0.28, 0.032, 0.14, sx * 0.40, 0.008, -0.07, lib.seagullSlate, 0, sx * -0.28, 0);
      box(wing, 0.16, 0.026, 0.095, sx * 0.58, 0.012, -0.15, lib.darkDetail, 0, sx * -0.38, 0); // Black wingtips
      wingPivots.push(wing);
    }

    // Tucked orange webbed feet
    for (const sx of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 0.055, 0.06, -0.06);
      bodyPivot.add(hip);
      box(hip, 0.03, 0.09, 0.03, 0, -0.04, 0, lib.beakGold, 0.55, 0, 0);
      box(hip, 0.055, 0.018, 0.065, 0, -0.08, -0.03, lib.beakGold);
      legs.push({ hip, knee: null });
    }
  } else {
    // Agile Land Songbird (Robin/Thrush plumage, wingspan ~0.72m)
    box(torso, 0.15, 0.135, 0.23, 0, 0.01, 0, lib.songbirdBack); // Olive-chestnut dorsal body
    box(torso, 0.14, 0.105, 0.16, 0, -0.015, 0.045, lib.songbirdBreast); // Warm robin-amber breast

    // Rounded Songbird Head & Pointed Beak
    headPivot.position.set(0, 0.19, 0.105);
    box(headPivot, 0.13, 0.125, 0.13, 0, 0.04, 0.03, lib.songbirdBack);
    box(headPivot, 0.11, 0.055, 0.05, 0, 0.0, 0.075, lib.songbirdBreast); // Warm throat
    box(headPivot, 0.034, 0.028, 0.075, 0, 0.025, 0.125, lib.darkDetail); // Fine pointed beak
    for (const sx of [-1, 1]) {
      box(headPivot, 0.018, 0.032, 0.032, sx * 0.067, 0.052, 0.045, lib.darkDetail);
      box(headPivot, 0.01, 0.012, 0.012, sx * 0.07, 0.06, 0.052, lib.eyeWhite); // Bright eye glint
      const lid = box(headPivot, 0.022, 0.036, 0.036, sx * 0.068, 0.07, 0.045, lib.songbirdBack);
      lid.scale.y = 0.05;
      eyelids.push(lid);
    }

    // Slender Flicking Tail
    tailPivot.position.set(0, 0.15, -0.11);
    box(tailPivot, 0.085, 0.025, 0.17, 0, 0.01, -0.08, lib.songbirdBack, 0.18, 0, 0);

    // Feathered Woodland Wings with pale wingbar
    for (const sx of [-1, 1]) {
      const wing = new THREE.Group();
      wing.position.set(sx * 0.075, 0.16, 0.01);
      bodyPivot.add(wing);
      box(wing, 0.18, 0.032, 0.12, sx * 0.09, 0, -0.01, lib.songbirdBack, 0, sx * -0.1, 0);
      box(wing, 0.14, 0.034, 0.024, sx * 0.09, 0.004, 0.02, lib.wool, 0, sx * -0.1, 0); // Wingbar
      box(wing, 0.12, 0.026, 0.09, sx * 0.22, 0.004, -0.045, lib.darkDetail, 0, sx * -0.24, 0);
      wingPivots.push(wing);
    }

    // Slender perching legs
    for (const sx of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 0.04, 0.07, -0.01);
      bodyPivot.add(hip);
      box(hip, 0.022, 0.085, 0.022, 0, -0.04, 0, lib.hoofDark);
      box(hip, 0.04, 0.016, 0.05, 0, -0.085, 0.015, lib.hoofDark);
      legs.push({ hip, knee: null });
    }
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot: null,
    eyelids,
    tailPivot,
    ears: [],
    legs,
    arms: [],
    wingPivots,
    boxCount,
    materials,
  };
}


// Render offscreen 3D PBR Inventory Icons once using shared studio light & envMap (§11)
export function renderAllItemIcons(
  renderer: THREE.WebGLRenderer,
  atlas: PBRAtlasSet,
  envMap: THREE.Texture | null
): Record<string, string> {
  const icons: Record<string, string> = {};
  const size = 64;
  const rt = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
  });

  const scene = new THREE.Scene();
  if (envMap) scene.environment = envMap;

  const cam = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
  cam.position.set(0.85, 0.65, 1.05);
  cam.lookAt(0, 0, 0);

  const keyLight = new THREE.DirectionalLight(0xfff4e2, 2.4);
  keyLight.position.set(2, 3, 2);
  const fillLight = new THREE.HemisphereLight(0xaed4ff, 0x554433, 1.1);
  scene.add(keyLight, fillLight);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const pixelBuf = new Uint8Array(size * size * 4);
  const imgData = ctx.createImageData(size, size);

  const prevTarget = renderer.getRenderTarget();
  const prevClearAlpha = renderer.getClearAlpha();
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);

  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rt);

  for (const itemId of Object.keys(ITEMS)) {
    const model = createItemModel(itemId, atlas);
    const def = ITEMS[itemId];
    // Clean iconic presentation angle (tools show blade/head prominently to upper-left/front)
    if (def.toolKind === 'axe') {
      model.rotation.set(0.2, Math.PI * 0.48, -0.32);
    } else if (def.toolKind === 'pickaxe') {
      model.rotation.set(0.18, Math.PI * 0.42, -0.32);
    } else if (def.toolKind === 'shovel') {
      model.rotation.set(0.18, Math.PI * 0.42, -0.34);
    } else if (def.toolKind === 'sword') {
      model.rotation.set(0.15, Math.PI * 0.42, -0.4);
    } else if (def.toolKind === 'bow') {
      model.scale.setScalar(0.86);
      model.rotation.set(0.08, Math.PI * 0.44, -0.24);
    } else if (itemId === 'arrow') {
      model.rotation.set(0.12, 0.32, -0.62);
    } else if (itemId === 'torch') {
      model.scale.setScalar(0.95);
      model.rotation.set(0.12, 0.4, -0.18);
    } else {
      model.rotation.set(0.08, 0.45, 0);
    }
    scene.add(model);

    renderer.clear(true, true, true);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixelBuf);

    // Flip Y from WebGL bottom-up readPixels
    for (let y = 0; y < size; y++) {
      const srcY = size - 1 - y;
      for (let x = 0; x < size; x++) {
        const si = (srcY * size + x) * 4;
        const di = (y * size + x) * 4;
        imgData.data[di] = pixelBuf[si];
        imgData.data[di + 1] = pixelBuf[si + 1];
        imgData.data[di + 2] = pixelBuf[si + 2];
        imgData.data[di + 3] = pixelBuf[si + 3];
      }
    }
    ctx.putImageData(imgData, 0, 0);
    icons[itemId] = canvas.toDataURL('image/png');

    scene.remove(model);
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
  }

  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClearColor, prevClearAlpha);
  rt.dispose();
  return icons;
}

// Classic Minecraft-style first-person right arm pointing forward (-Z) into the world
export function createFirstPersonArmRig(): THREE.Group {
  const lib = getSharedMaterialLib();
  const arm = new THREE.Group();

  const part = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    arm.add(m);
    return m;
  };

  // Arm extends forward along -Z: proximal sleeve (+Z) -> skin forearm -> knuckles/fingers (-Z)
  part(0.21, 0.21, 0.56, 0, 0, -0.06, lib.playerSkin); // Main forearm & wrist
  part(0.235, 0.235, 0.26, 0, 0, 0.19, lib.playerSleeve); // Explorer sleeve near bottom-right corner
  part(0.245, 0.245, 0.045, 0, 0, 0.055, lib.leather); // Leather cuff trim
  // Fist/hand end at -Z pointing forward toward crosshair
  part(0.215, 0.20, 0.16, 0, 0.005, -0.39, lib.playerSkin); // Fist & palm
  part(0.058, 0.085, 0.14, -0.115, 0.045, -0.34, lib.playerSkin, 0.12, 0.1, 0); // Tucked inner thumb
  part(0.20, 0.05, 0.075, 0, 0.085, -0.45, lib.playerSkin, 0.25, 0, 0); // Knuckle ridge facing forward

  return arm;
}

// ============================================================================
// ANIMAL VOXEL MODELS (22-34 INDIVIDUAL BOXES EACH, FULL ARTICULATION)
// ============================================================================

export function createAnimalRig(species: AnimalSpecies, isBaby = false): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);
  if (isBaby) bodyPivot.scale.setScalar(0.58);

  const eyelids: THREE.Object3D[] = [];
  const ears: THREE.Object3D[] = [];
  const legs: Array<{ hip: THREE.Group; knee: THREE.Group | null }> = [];
  const wingPivots: THREE.Object3D[] = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.MeshStandardMaterial) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const headPivot = new THREE.Group();
  let jawPivot: THREE.Object3D | null = null;
  let tailPivot: THREE.Object3D | null = null;
  let torso: THREE.Object3D = new THREE.Group();

  if (species === 'pig') {
    const mat = lib.pig;
    torso = new THREE.Group();
    torso.position.set(0, 0.55, 0);
    bodyPivot.add(torso);
    // Torso (5 boxes: main barrel, arched spine, chest, haunch, belly)
    box(torso, 0.56, 0.44, 0.88, 0, 0, 0, mat);
    box(torso, 0.44, 0.08, 0.72, 0, 0.24, 0.02, mat);
    box(torso, 0.48, 0.38, 0.14, 0, -0.02, 0.46, mat);
    box(torso, 0.50, 0.36, 0.16, 0, 0.0, -0.44, mat);
    box(torso, 0.42, 0.06, 0.62, 0, -0.23, 0, lib.pinkAccent);

    // Neck + Head
    box(torso, 0.36, 0.32, 0.16, 0, 0.06, 0.52, mat);
    headPivot.position.set(0, 0.62, 0.56);
    bodyPivot.add(headPivot);
    box(headPivot, 0.44, 0.40, 0.44, 0, 0, 0.18, mat); // Cranium
    box(headPivot, 0.36, 0.12, 0.34, 0, 0.21, 0.16, mat); // Forehead brow
    // Snout + 2 Nostrils
    box(headPivot, 0.24, 0.16, 0.14, 0, -0.04, 0.43, lib.pinkAccent);
    box(headPivot, 0.045, 0.05, 0.03, -0.055, -0.03, 0.50, lib.darkDetail);
    box(headPivot, 0.045, 0.05, 0.03, 0.055, -0.03, 0.50, lib.darkDetail);
    // Movable Lower Jaw
    jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.14, 0.24);
    headPivot.add(jawPivot);
    box(jawPivot, 0.24, 0.08, 0.20, 0, -0.02, 0.10, lib.pinkAccent);
    // Eyes + Pupils + Eyelids (6 boxes)
    for (const sx of [-1, 1]) {
      box(headPivot, 0.03, 0.08, 0.08, sx * 0.22, 0.05, 0.28, lib.eyeWhite);
      box(headPivot, 0.035, 0.05, 0.05, sx * 0.225, 0.05, 0.29, lib.darkDetail);
      const lid = box(headPivot, 0.04, 0.09, 0.09, sx * 0.226, 0.11, 0.28, mat);
      lid.scale.y = 0.05;
      eyelids.push(lid);
      // Ear + Inner Ear
      const ear = new THREE.Group();
      ear.position.set(sx * 0.21, 0.14, 0.08);
      headPivot.add(ear);
      box(ear, 0.12, 0.16, 0.06, sx * 0.04, -0.02, 0.04, mat);
      box(ear, 0.08, 0.11, 0.03, sx * 0.05, -0.03, 0.065, lib.pinkAccent);
      ears.push(ear);
    }
    // Curly Tail (3 boxes)
    tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.66, -0.52);
    bodyPivot.add(tailPivot);
    box(tailPivot, 0.06, 0.06, 0.10, 0, 0, -0.04, lib.pinkAccent);
    box(tailPivot, 0.05, 0.10, 0.05, 0.03, 0.04, -0.10, lib.pinkAccent);
    box(tailPivot, 0.05, 0.05, 0.07, 0, 0.08, -0.08, lib.pinkAccent);
    // 4 Articulated Legs (upper + lower + hoof = 12 boxes)
    const legPos: [number, number][] = [[-0.17, 0.30], [0.17, 0.30], [-0.17, -0.30], [0.17, -0.30]];
    for (const [lx, lz] of legPos) {
      const hip = new THREE.Group();
      hip.position.set(lx, 0.36, lz);
      bodyPivot.add(hip);
      box(hip, 0.16, 0.18, 0.16, 0, -0.08, 0, mat);
      const knee = new THREE.Group();
      knee.position.set(0, -0.17, 0);
      hip.add(knee);
      box(knee, 0.13, 0.13, 0.13, 0, -0.06, 0, mat);
      box(knee, 0.14, 0.06, 0.15, 0, -0.15, 0.01, lib.hoofDark);
      legs.push({ hip, knee });
    }
  } else if (species === 'cow') {
    const mat = lib.cow;
    torso = new THREE.Group();
    torso.position.set(0, 0.88, 0);
    bodyPivot.add(torso);
    box(torso, 0.72, 0.62, 1.18, 0, 0, 0, mat);
    box(torso, 0.56, 0.10, 0.96, 0, 0.34, 0.02, mat); // Spine ridge
    box(torso, 0.62, 0.50, 0.18, 0, 0.02, 0.62, mat); // Brisket
    box(torso, 0.64, 0.48, 0.18, 0, 0.0, -0.60, mat); // Haunch
    box(torso, 0.28, 0.14, 0.30, 0, -0.34, -0.32, lib.pinkAccent); // Udder

    // Neck + Head
    box(torso, 0.42, 0.42, 0.22, 0, 0.14, 0.68, mat);
    headPivot.position.set(0, 1.06, 0.74);
    bodyPivot.add(headPivot);
    box(headPivot, 0.46, 0.44, 0.46, 0, 0, 0.22, mat);
    box(headPivot, 0.38, 0.20, 0.22, 0, -0.10, 0.48, lib.pinkAccent); // Muzzle
    box(headPivot, 0.05, 0.05, 0.03, -0.10, -0.07, 0.59, lib.darkDetail);
    box(headPivot, 0.05, 0.05, 0.03, 0.10, -0.07, 0.59, lib.darkDetail);
    jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.20, 0.28);
    headPivot.add(jawPivot);
    box(jawPivot, 0.30, 0.08, 0.26, 0, -0.02, 0.12, lib.pinkAccent);

    for (const sx of [-1, 1]) {
      box(headPivot, 0.03, 0.09, 0.09, sx * 0.23, 0.06, 0.30, lib.eyeWhite);
      box(headPivot, 0.035, 0.06, 0.06, sx * 0.235, 0.06, 0.31, lib.darkDetail);
      const lid = box(headPivot, 0.04, 0.09, 0.09, sx * 0.236, 0.12, 0.30, mat);
      lid.scale.y = 0.05;
      eyelids.push(lid);
      // Horns
      box(headPivot, 0.07, 0.16, 0.07, sx * 0.20, 0.26, 0.14, lib.boneTooth);
      // Ears
      const ear = new THREE.Group();
      ear.position.set(sx * 0.25, 0.12, 0.08);
      headPivot.add(ear);
      box(ear, 0.16, 0.09, 0.06, sx * 0.07, 0, 0, mat);
      box(ear, 0.10, 0.05, 0.03, sx * 0.07, 0, 0.025, lib.pinkAccent);
      ears.push(ear);
    }

    tailPivot = new THREE.Group();
    tailPivot.position.set(0, 1.08, -0.68);
    bodyPivot.add(tailPivot);
    box(tailPivot, 0.06, 0.38, 0.06, 0, -0.18, -0.04, mat);
    box(tailPivot, 0.09, 0.14, 0.09, 0, -0.40, -0.05, lib.darkDetail); // Tail tuft

    const legPos: [number, number][] = [[-0.22, 0.42], [0.22, 0.42], [-0.22, -0.42], [0.22, -0.42]];
    for (const [lx, lz] of legPos) {
      const hip = new THREE.Group();
      hip.position.set(lx, 0.56, lz);
      bodyPivot.add(hip);
      box(hip, 0.20, 0.28, 0.20, 0, -0.13, 0, mat);
      const knee = new THREE.Group();
      knee.position.set(0, -0.27, 0);
      hip.add(knee);
      box(knee, 0.16, 0.22, 0.16, 0, -0.11, 0, mat);
      box(knee, 0.18, 0.07, 0.18, 0, -0.24, 0.01, lib.hoofDark);
      legs.push({ hip, knee });
    }
  } else if (species === 'sheep') {
    const fleece = lib.wool;
    const faceMat = lib.boneTooth;
    torso = new THREE.Group();
    torso.position.set(0, 0.72, 0);
    bodyPivot.add(torso);
    // Fluffy layered wool body (6 boxes)
    box(torso, 0.66, 0.54, 0.94, 0, 0, 0, fleece);
    box(torso, 0.72, 0.42, 0.78, 0, 0.02, 0, fleece);
    box(torso, 0.54, 0.60, 0.80, 0, 0.03, 0, fleece);
    box(torso, 0.56, 0.46, 0.14, 0, 0.02, 0.48, fleece);
    box(torso, 0.58, 0.44, 0.14, 0, 0.02, -0.48, fleece);

    // Wool collar + Face
    box(torso, 0.42, 0.36, 0.22, 0, 0.16, 0.52, fleece);
    headPivot.position.set(0, 0.90, 0.56);
    bodyPivot.add(headPivot);
    box(headPivot, 0.34, 0.34, 0.38, 0, 0, 0.16, faceMat);
    box(headPivot, 0.38, 0.14, 0.30, 0, 0.16, 0.10, fleece); // Wool crown
    box(headPivot, 0.04, 0.04, 0.03, -0.06, -0.06, 0.35, lib.darkDetail);
    box(headPivot, 0.04, 0.04, 0.03, 0.06, -0.06, 0.35, lib.darkDetail);
    jawPivot = new THREE.Group();
    jawPivot.position.set(0, -0.15, 0.22);
    headPivot.add(jawPivot);
    box(jawPivot, 0.22, 0.07, 0.18, 0, -0.02, 0.08, faceMat);

    for (const sx of [-1, 1]) {
      box(headPivot, 0.03, 0.07, 0.07, sx * 0.17, 0.04, 0.24, lib.eyeWhite);
      box(headPivot, 0.035, 0.045, 0.045, sx * 0.175, 0.04, 0.25, lib.darkDetail);
      const lid = box(headPivot, 0.04, 0.08, 0.08, sx * 0.176, 0.10, 0.24, faceMat);
      lid.scale.y = 0.05;
      eyelids.push(lid);
      const ear = new THREE.Group();
      ear.position.set(sx * 0.18, 0.08, 0.06);
      headPivot.add(ear);
      box(ear, 0.14, 0.07, 0.05, sx * 0.06, -0.02, 0, faceMat);
      box(ear, 0.09, 0.04, 0.02, sx * 0.06, -0.02, 0.025, lib.pinkAccent);
      ears.push(ear);
    }

    tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.78, -0.54);
    bodyPivot.add(tailPivot);
    box(tailPivot, 0.14, 0.18, 0.12, 0, -0.05, -0.04, fleece);

    const legPos: [number, number][] = [[-0.18, 0.30], [0.18, 0.30], [-0.18, -0.30], [0.18, -0.30]];
    for (const [lx, lz] of legPos) {
      const hip = new THREE.Group();
      hip.position.set(lx, 0.44, lz);
      bodyPivot.add(hip);
      box(hip, 0.16, 0.20, 0.16, 0, -0.08, 0, fleece);
      const knee = new THREE.Group();
      knee.position.set(0, -0.19, 0);
      hip.add(knee);
      box(knee, 0.12, 0.18, 0.12, 0, -0.09, 0, faceMat);
      box(knee, 0.13, 0.06, 0.14, 0, -0.21, 0.01, lib.hoofDark);
      legs.push({ hip, knee });
    }
  } else {
    // Chicken (22+ boxes: body, breast, tail feathers, wings, neck, head, beak, jaw, comb, wattle, eyes/lids, legs + toes)
    const mat = lib.chicken;
    torso = new THREE.Group();
    torso.position.set(0, 0.40, 0);
    bodyPivot.add(torso);
    box(torso, 0.34, 0.30, 0.44, 0, 0, 0, mat);
    box(torso, 0.28, 0.22, 0.14, 0, -0.02, 0.24, mat); // Breast
    // Tail feathers
    tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.48, -0.22);
    bodyPivot.add(tailPivot);
    box(tailPivot, 0.16, 0.18, 0.14, 0, 0.06, -0.05, mat);
    box(tailPivot, 0.10, 0.20, 0.10, 0, 0.14, -0.08, lib.feather);

    // Wings
    for (const sx of [-1, 1]) {
      const w = new THREE.Group();
      w.position.set(sx * 0.18, 0.44, 0.02);
      bodyPivot.add(w);
      box(w, 0.06, 0.20, 0.32, sx * 0.02, -0.06, -0.04, mat);
      box(w, 0.04, 0.14, 0.22, sx * 0.03, -0.08, -0.08, lib.feather);
      wingPivots.push(w);
    }

    // Neck + Head
    box(torso, 0.16, 0.18, 0.16, 0, 0.16, 0.16, mat);
    headPivot.position.set(0, 0.60, 0.18);
    bodyPivot.add(headPivot);
    box(headPivot, 0.22, 0.22, 0.22, 0, 0.06, 0.04, mat);
    // Comb + Wattle
    box(headPivot, 0.05, 0.09, 0.14, 0, 0.20, 0.04, lib.combRed);
    box(headPivot, 0.06, 0.08, 0.05, 0, -0.06, 0.14, lib.combRed);
    // Upper beak + movable lower beak
    box(headPivot, 0.10, 0.05, 0.12, 0, 0.03, 0.18, lib.beakGold);
    jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.0, 0.14);
    headPivot.add(jawPivot);
    box(jawPivot, 0.08, 0.035, 0.10, 0, -0.01, 0.04, lib.beakGold);

    for (const sx of [-1, 1]) {
      box(headPivot, 0.025, 0.055, 0.055, sx * 0.11, 0.08, 0.10, lib.darkDetail);
      const lid = box(headPivot, 0.03, 0.06, 0.06, sx * 0.112, 0.12, 0.10, mat);
      lid.scale.y = 0.05;
      eyelids.push(lid);
    }

    // 2 Legs with claws
    for (const sx of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 0.09, 0.26, 0);
      bodyPivot.add(hip);
      box(hip, 0.05, 0.14, 0.05, 0, -0.06, 0, lib.beakGold);
      const knee = new THREE.Group();
      knee.position.set(0, -0.13, 0);
      hip.add(knee);
      box(knee, 0.04, 0.10, 0.04, 0, -0.05, 0, lib.beakGold);
      box(knee, 0.09, 0.03, 0.12, 0, -0.11, 0.04, lib.beakGold);
      legs.push({ hip, knee });
    }
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot,
    eyelids,
    tailPivot,
    ears,
    legs,
    arms: [],
    wingPivots,
    boxCount,
    materials,
  };
}

// ============================================================================
// ZOMBIE VOXEL MODEL (26+ BOXES: ROTTING SKIN, TORN CLOTH LAYER, ARTICULATION)
// ============================================================================

export function createZombieRig(variantSeed: number): CreatureRig {
  const lib = getSharedMaterialLib();
  const skin = lib.zombieSkin;
  const cloth = lib.zombieCloth;

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const legs: Array<{ hip: THREE.Group; knee: THREE.Group | null }> = [];
  const arms: Array<{ shoulder: THREE.Group; elbow: THREE.Group | null }> = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (parent: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.MeshStandardMaterial) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  // Variations per zombie instance
  const hunch = (variantSeed % 3 === 0) ? 0.18 : 0.06;
  const missingLeftHand = variantSeed % 5 === 1;
  const crookedJaw = (variantSeed % 4 === 2) ? 0.14 : 0.02;

  const torso = new THREE.Group();
  torso.position.set(0, 0.78, 0);
  torso.rotation.x = hunch;
  bodyPivot.add(torso);

  // Inner torso + rib hints + torn outer shirt layer + tattered hem
  box(torso, 0.48, 0.68, 0.24, 0, 0.34, 0, skin); // Rotting core
  box(torso, 0.52, 0.54, 0.28, 0, 0.38, 0, cloth); // Torn shirt body
  box(torso, 0.18, 0.14, 0.29, -0.10, 0.42, 0.01, lib.darkDetail); // Exposed rib wound
  box(torso, 0.53, 0.10, 0.29, 0, 0.07, 0, cloth); // Frayed hem
  box(torso, 0.48, 0.14, 0.26, 0, 0.02, 0, cloth); // Waist/trousers

  // Neck + Detailed Head (eye sockets, eyes, crooked jaw, teeth)
  box(torso, 0.18, 0.12, 0.18, 0, 0.72, 0.02, skin);
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.78, 0.03);
  torso.add(headPivot);

  box(headPivot, 0.44, 0.36, 0.44, 0, 0.24, 0, skin); // Upper skull
  box(headPivot, 0.46, 0.10, 0.46, 0, 0.40, 0, lib.darkDetail); // Matted dark hair/scalp
  // Eye sockets + glowing red/dull eyes + eyelids
  for (const sx of [-1, 1]) {
    box(headPivot, 0.12, 0.09, 0.04, sx * 0.11, 0.25, 0.21, lib.darkDetail);
    box(headPivot, 0.06, 0.05, 0.05, sx * 0.11, 0.25, 0.215, lib.zombieEye);
    const lid = box(headPivot, 0.12, 0.09, 0.05, sx * 0.11, 0.29, 0.218, skin);
    lid.scale.y = 0.15;
    eyelids.push(lid);
  }
  // Movable crooked lower jaw + teeth
  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, 0.08, 0.04);
  jawPivot.rotation.z = crookedJaw;
  headPivot.add(jawPivot);
  box(jawPivot, 0.34, 0.10, 0.36, 0, -0.02, 0.02, skin);
  box(jawPivot, 0.05, 0.05, 0.03, -0.08, 0.04, 0.19, lib.boneTooth);
  box(jawPivot, 0.05, 0.05, 0.03, 0.02, 0.04, 0.19, lib.boneTooth);
  box(jawPivot, 0.05, 0.05, 0.03, 0.09, 0.04, 0.19, lib.boneTooth);

  // Separated Upper/Lower Arms + Splayed Fingers
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? -1 : 1;
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * 0.34, 0.62, 0);
    torso.add(shoulder);
    box(shoulder, 0.18, 0.26, 0.18, 0, -0.12, 0, cloth); // Torn sleeve
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.26, 0);
    shoulder.add(elbow);
    box(elbow, 0.15, 0.28, 0.15, 0, -0.14, 0, skin); // Bare forearm
    if (!(i === 0 && missingLeftHand)) {
      box(elbow, 0.13, 0.10, 0.13, 0, -0.32, 0, skin); // Palm
      box(elbow, 0.04, 0.09, 0.04, -0.04, -0.39, 0.03, skin); // Thumb/fingers
      box(elbow, 0.04, 0.10, 0.04, 0.03, -0.40, 0.02, skin);
    }
    arms.push({ shoulder, elbow });
  }

  // Articulated Knees & Feet
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * 0.13, 0.76, 0);
    bodyPivot.add(hip);
    box(hip, 0.20, 0.36, 0.20, 0, -0.18, 0, cloth); // Thigh
    const knee = new THREE.Group();
    knee.position.set(0, -0.36, 0);
    hip.add(knee);
    box(knee, 0.17, 0.32, 0.17, 0, -0.16, 0, skin); // Bare shin
    box(knee, 0.19, 0.09, 0.26, 0, -0.35, 0.04, lib.hoofDark); // Boot/foot
    legs.push({ hip, knee });
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot,
    eyelids,
    tailPivot: null,
    ears: [],
    legs,
    arms,
    wingPivots: [],
    boxCount,
    materials,
  };
}

// ============================================================================
// 3D FLYING / STUCK ARROW PROJECTILE MESH (+Z points forward along velocity)
// ============================================================================

export function createArrowProjectileMesh(): THREE.Group {
  const lib = getSharedMaterialLib();
  const group = new THREE.Group();

  const part = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    group.add(m);
    return m;
  };

  // Wooden shaft along Z (-0.30 to +0.26)
  part(0.036, 0.036, 0.56, 0, 0, -0.02, lib.toolWood);
  // Sharp chipped flint arrowhead at +Z tip
  part(0.095, 0.042, 0.12, 0, 0, 0.28, lib.flint);
  part(0.052, 0.034, 0.075, 0, 0, 0.36, lib.flint);
  // Crossed white feather fletching at -Z tail
  part(0.13, 0.016, 0.14, 0, 0, -0.25, lib.feather);
  part(0.016, 0.13, 0.14, 0, 0, -0.25, lib.feather);

  return group;
}

// ============================================================================
// SKELETON VOXEL MODEL (28+ BOXES: RIBCAGE, SPINE, SKULL + BOW OR SWORD)
// ============================================================================

export type SkeletonWeapon = 'bow' | 'sword';

export function createSkeletonRig(variantSeed: number, weapon: SkeletonWeapon): CreatureRig {
  const lib = getSharedMaterialLib();
  const bone = lib.skeletonBone;

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const legs: Array<{ hip: THREE.Group; knee: THREE.Group | null }> = [];
  const arms: Array<{ shoulder: THREE.Group; elbow: THREE.Group | null }> = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    trackFlash = true,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (trackFlash && !materials.includes(mat)) materials.push(mat);
    return m;
  };

  const torso = new THREE.Group();
  torso.position.set(0, 0.78, 0);
  torso.rotation.x = variantSeed % 3 === 0 ? 0.09 : 0.04;
  bodyPivot.add(torso);

  // Pelvis + Central Spine + Sternum + Collarbone + 4 Articulated Rib Pairs
  box(torso, 0.36, 0.10, 0.18, 0, 0.05, 0, bone); // Pelvis
  box(torso, 0.10, 0.62, 0.10, 0, 0.36, -0.02, bone); // Vertebral column
  box(torso, 0.10, 0.34, 0.06, 0, 0.44, 0.10, bone); // Front sternum
  box(torso, 0.50, 0.065, 0.10, 0, 0.63, 0, bone); // Clavicle / shoulder bar
  for (let r = 0; r < 4; r++) {
    const ry = 0.28 + r * 0.095;
    const rw = r === 0 ? 0.36 : 0.42;
    box(torso, rw, 0.046, 0.055, 0, ry, 0.09, bone); // Front rib arch
    box(torso, 0.055, 0.046, 0.18, -rw * 0.5, ry, 0.02, bone); // Right rib side
    box(torso, 0.055, 0.046, 0.18, rw * 0.5, ry, 0.02, bone); // Left rib side
  }

  // Leather belt & optional archer quiver strapped across the back (-Z)
  box(torso, 0.38, 0.065, 0.20, 0, 0.08, 0, lib.leather);
  if (weapon === 'bow') {
    const quiver = new THREE.Group();
    quiver.position.set(0.05, 0.44, -0.14);
    quiver.rotation.z = 0.32;
    torso.add(quiver);
    box(quiver, 0.13, 0.42, 0.11, 0, 0, 0, lib.leather);
    box(quiver, 0.026, 0.14, 0.026, -0.025, 0.25, 0, lib.feather);
    box(quiver, 0.026, 0.14, 0.026, 0.025, 0.26, 0.015, lib.feather);
  }

  // Cervical Spine + Detailed Hollow-Socket Skull + Hinged Jaw
  box(torso, 0.10, 0.12, 0.10, 0, 0.72, 0, bone);
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.78, 0.02);
  torso.add(headPivot);

  box(headPivot, 0.42, 0.32, 0.42, 0, 0.24, 0, bone); // Cranium
  box(headPivot, 0.44, 0.075, 0.43, 0, 0.34, 0.01, bone); // Brow ridge
  box(headPivot, 0.07, 0.08, 0.04, 0, 0.16, 0.205, lib.darkDetail); // Nasal cavity
  for (const sx of [-1, 1]) {
    box(headPivot, 0.115, 0.095, 0.05, sx * 0.105, 0.24, 0.202, lib.darkDetail); // Hollow socket
    box(headPivot, 0.048, 0.045, 0.03, sx * 0.105, 0.24, 0.218, lib.skeletonEye, false); // Faint pale eye glint
    box(headPivot, 0.11, 0.06, 0.05, sx * 0.12, 0.15, 0.195, bone); // Cheekbone
  }

  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, 0.09, 0.03);
  headPivot.add(jawPivot);
  box(jawPivot, 0.30, 0.085, 0.32, 0, -0.02, 0.02, bone);
  for (const tx of [-0.08, -0.025, 0.03, 0.085]) {
    box(jawPivot, 0.038, 0.042, 0.028, tx, 0.038, 0.175, lib.boneTooth);
  }

  // Slender Bony Arms + Equipped 3D Bow or Stone Sword on Right Hand (i === 0, sx = -1)
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? -1 : 1;
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * 0.29, 0.61, 0);
    torso.add(shoulder);
    box(shoulder, 0.10, 0.28, 0.10, 0, -0.14, 0, bone); // Humerus
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.28, 0);
    shoulder.add(elbow);
    box(elbow, 0.088, 0.28, 0.088, 0, -0.14, 0, bone); // Radius/Ulna
    box(elbow, 0.09, 0.08, 0.09, 0, -0.30, 0.01, bone); // Bony hand

    if (i === 0) {
      const weaponHolder = new THREE.Group();
      weaponHolder.position.set(0, -0.30, 0.08);
      elbow.add(weaponHolder);

      if (weapon === 'bow') {
        // High-detail sculpted recurve bow pointing forward (+Z) when skeleton aims
        box(weaponHolder, 0.048, 0.16, 0.06, 0, 0, 0.13, lib.bowRiserWood);
        box(weaponHolder, 0.056, 0.10, 0.068, 0, 0, 0.13, lib.leather);
        box(weaponHolder, 0.062, 0.02, 0.072, 0, 0.062, 0.13, lib.gold);
        box(weaponHolder, 0.062, 0.02, 0.072, 0, -0.062, 0.13, lib.gold);
        for (const sy of [1, -1]) {
          box(weaponHolder, 0.044, 0.12, 0.044, 0, sy * 0.125, 0.115, lib.bowRiserWood, true, sy * 0.18, 0, 0);
          box(weaponHolder, 0.038, 0.12, 0.036, 0, sy * 0.225, 0.082, lib.toolWood, true, sy * 0.42, 0, 0);
          box(weaponHolder, 0.032, 0.11, 0.028, 0, sy * 0.308, 0.022, lib.toolWoodBlade, true, sy * 0.72, 0, 0);
          box(weaponHolder, 0.03, 0.05, 0.038, 0, sy * 0.382, -0.052, lib.boneTooth, true, sy * 0.38, 0, 0);
        }
        box(weaponHolder, 0.014, 0.74, 0.014, 0, 0, -0.062, lib.bowString);
        // Nocked arrow pointing +Z
        box(weaponHolder, 0.024, 0.024, 0.50, 0, 0.03, 0.14, lib.toolWood);
        box(weaponHolder, 0.068, 0.028, 0.095, 0, 0.03, 0.40, lib.flint);
        box(weaponHolder, 0.085, 0.014, 0.10, 0, 0.03, -0.08, lib.feather);
      } else {
        // 3D Stone Sword extending forward (+Z) from bony hand
        weaponHolder.rotation.x = Math.PI * 0.42;
        box(weaponHolder, 0.052, 0.16, 0.052, 0, -0.08, 0, lib.leather); // Grip
        box(weaponHolder, 0.075, 0.045, 0.075, 0, -0.17, 0, lib.toolMetal); // Pommel
        box(weaponHolder, 0.07, 0.045, 0.22, 0, 0.02, 0, lib.toolMetal); // Crossguard
        box(weaponHolder, 0.032, 0.42, 0.08, 0, 0.25, 0, lib.toolMetal); // Stone blade
        box(weaponHolder, 0.024, 0.12, 0.052, 0, 0.50, 0, lib.toolMetal); // Tip
      }
    }

    arms.push({ shoulder, elbow });
  }

  // Slender Articulated Skeletal Legs
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sx * 0.12, 0.76, 0);
    bodyPivot.add(hip);
    box(hip, 0.105, 0.36, 0.105, 0, -0.18, 0, bone); // Femur
    const knee = new THREE.Group();
    knee.position.set(0, -0.36, 0);
    hip.add(knee);
    box(knee, 0.11, 0.075, 0.115, 0, 0, 0.01, bone); // Patella / knee joint
    box(knee, 0.092, 0.34, 0.092, 0, -0.17, 0, bone); // Tibia
    box(knee, 0.13, 0.07, 0.22, 0, -0.36, 0.04, bone); // Bony foot
    legs.push({ hip, knee });
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot,
    eyelids,
    tailPivot: null,
    ears: [],
    legs,
    arms,
    wingPivots: [],
    boxCount,
    materials,
  };
}

// ============================================================================
// SWIMMING VOXEL FISH MODELS (Kabeljau, Lachs, Clownfisch, Kugelfisch)
// ============================================================================

export function createFishRig(species: FishSpecies): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const wingPivots: THREE.Object3D[] = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const torso = new THREE.Group();
  bodyPivot.add(torso);
  const headPivot = new THREE.Group();
  bodyPivot.add(headPivot);
  const tailPivot = new THREE.Group();
  bodyPivot.add(tailPivot);

  if (species === 'cod') {
    const mat = lib.fishCod;
    // Sleek olive-silver Cod body (+Z forward)
    box(torso, 0.18, 0.23, 0.40, 0, 0, 0, mat);
    box(torso, 0.14, 0.16, 0.12, 0, -0.01, -0.24, mat); // Tail peduncle
    box(torso, 0.035, 0.11, 0.22, 0, 0.15, -0.03, lib.fishFin); // Dorsal fin
    box(torso, 0.03, 0.07, 0.12, 0, -0.14, -0.08, lib.fishFin); // Anal fin
    // Head + barbels
    headPivot.position.set(0, 0, 0.22);
    box(headPivot, 0.16, 0.19, 0.14, 0, 0, 0.05, mat);
    box(headPivot, 0.12, 0.12, 0.08, 0, -0.02, 0.13, mat); // Snout
    box(headPivot, 0.02, 0.05, 0.02, -0.03, -0.09, 0.14, lib.beakGold); // Chin barbel
    box(headPivot, 0.02, 0.05, 0.02, 0.03, -0.09, 0.14, lib.beakGold);
    for (const sx of [-1, 1]) {
      box(headPivot, 0.025, 0.05, 0.05, sx * 0.082, 0.03, 0.06, lib.eyeWhite);
      box(headPivot, 0.03, 0.03, 0.03, sx * 0.086, 0.03, 0.065, lib.darkDetail);
      const fin = new THREE.Group();
      fin.position.set(sx * 0.095, -0.03, 0.06);
      bodyPivot.add(fin);
      box(fin, 0.11, 0.06, 0.09, sx * 0.04, 0, -0.02, lib.fishFin);
      wingPivots.push(fin);
    }
    // Tail fin
    tailPivot.position.set(0, 0, -0.28);
    box(tailPivot, 0.03, 0.24, 0.16, 0, 0, -0.08, lib.fishFin);
  } else if (species === 'salmon') {
    const mat = lib.fishSalmon;
    // Longer streamlined Salmon with rose flank & forked V-tail
    box(torso, 0.16, 0.22, 0.48, 0, 0, 0, mat);
    box(torso, 0.17, 0.11, 0.38, 0, -0.04, 0.0, lib.fishSalmonBelly);
    box(torso, 0.12, 0.14, 0.14, 0, 0, -0.29, mat);
    box(torso, 0.03, 0.11, 0.20, 0, 0.15, 0.02, lib.fishFin); // Dorsal
    box(torso, 0.025, 0.06, 0.07, 0, 0.12, -0.20, lib.fishFin); // Adipose fin
    headPivot.position.set(0, 0, 0.26);
    box(headPivot, 0.14, 0.17, 0.14, 0, 0, 0.05, mat);
    box(headPivot, 0.10, 0.10, 0.09, 0, -0.02, 0.14, mat);
    for (const sx of [-1, 1]) {
      box(headPivot, 0.025, 0.045, 0.045, sx * 0.072, 0.03, 0.07, lib.eyeWhite);
      box(headPivot, 0.03, 0.028, 0.028, sx * 0.076, 0.03, 0.075, lib.darkDetail);
      const fin = new THREE.Group();
      fin.position.set(sx * 0.088, -0.04, 0.09);
      bodyPivot.add(fin);
      box(fin, 0.12, 0.055, 0.10, sx * 0.05, 0, -0.02, lib.fishFin);
      wingPivots.push(fin);
    }
    tailPivot.position.set(0, 0, -0.34);
    box(tailPivot, 0.028, 0.12, 0.15, 0, 0.08, -0.08, lib.fishFin);
    box(tailPivot, 0.028, 0.12, 0.15, 0, -0.08, -0.08, lib.fishFin);
  } else if (species === 'clownfish') {
    const mat = lib.fishClownfish;
    // Vivid Reef Clownfish with crisp white vertical bands
    box(torso, 0.14, 0.22, 0.30, 0, 0, 0, mat);
    box(torso, 0.15, 0.225, 0.055, 0, 0, 0.05, lib.eyeWhite); // Mid white band
    box(torso, 0.145, 0.20, 0.045, 0, 0, -0.09, lib.eyeWhite); // Rear white band
    box(torso, 0.03, 0.11, 0.18, 0, 0.14, 0.0, mat); // Rounded dorsal
    box(torso, 0.03, 0.06, 0.10, 0, -0.12, -0.05, mat);
    headPivot.position.set(0, 0, 0.16);
    box(headPivot, 0.13, 0.18, 0.11, 0, 0, 0.04, mat);
    for (const sx of [-1, 1]) {
      box(headPivot, 0.025, 0.05, 0.05, sx * 0.068, 0.03, 0.05, lib.eyeWhite);
      box(headPivot, 0.03, 0.03, 0.03, sx * 0.072, 0.03, 0.055, lib.darkDetail);
      const fin = new THREE.Group();
      fin.position.set(sx * 0.078, -0.02, 0.04);
      bodyPivot.add(fin);
      box(fin, 0.10, 0.08, 0.08, sx * 0.04, 0, -0.01, mat);
      wingPivots.push(fin);
    }
    tailPivot.position.set(0, 0, -0.17);
    box(tailPivot, 0.028, 0.18, 0.12, 0, 0, -0.06, mat);
  } else {
    // Pufferfish (Kugelfisch): round golden-cream body with spines & fluttering fins
    const mat = lib.fishPufferfish;
    box(torso, 0.26, 0.25, 0.28, 0, 0, 0, mat);
    box(torso, 0.20, 0.20, 0.31, 0, 0, 0, mat);
    box(torso, 0.03, 0.08, 0.10, 0, 0.15, -0.04, lib.fishFin); // Tiny dorsal
    // Cute spines around body
    for (const [sx, sy, sz] of [
      [-0.15, 0.05, 0.06], [0.15, 0.05, 0.06],
      [-0.15, -0.05, -0.06], [0.15, -0.05, -0.06],
      [0, 0.145, 0.06], [0, -0.145, 0.02],
      [-0.08, 0.14, -0.07], [0.08, 0.14, -0.07],
    ]) {
      box(torso, 0.035, 0.035, 0.035, sx, sy, sz, lib.boneTooth);
    }
    headPivot.position.set(0, 0, 0.14);
    box(headPivot, 0.08, 0.05, 0.04, 0, -0.04, 0.04, lib.pinkAccent); // Pouty mouth
    for (const sx of [-1, 1]) {
      box(headPivot, 0.03, 0.065, 0.065, sx * 0.12, 0.04, -0.01, lib.eyeWhite);
      box(headPivot, 0.035, 0.04, 0.04, sx * 0.125, 0.04, 0.0, lib.darkDetail);
      const fin = new THREE.Group();
      fin.position.set(sx * 0.135, 0.0, 0.0);
      bodyPivot.add(fin);
      box(fin, 0.09, 0.07, 0.07, sx * 0.04, 0, 0, lib.fishFin);
      wingPivots.push(fin);
    }
    tailPivot.position.set(0, 0, -0.16);
    box(tailPivot, 0.026, 0.12, 0.10, 0, 0, -0.05, lib.fishFin);
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot: null,
    eyelids,
    tailPivot,
    ears: [],
    legs: [],
    arms: [],
    wingPivots,
    boxCount,
    materials,
  };
}

// ============================================================================
// DOLPHIN & WOODEN BOAT VOXEL MODELS
// ============================================================================

export function createDolphinRig(): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const wingPivots: THREE.Object3D[] = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const torso = new THREE.Group();
  bodyPivot.add(torso);
  const headPivot = new THREE.Group();
  bodyPivot.add(headPivot);
  const tailPivot = new THREE.Group();
  bodyPivot.add(tailPivot);

  // Streamlined Dolphin body (+Z forward)
  box(torso, 0.44, 0.36, 0.88, 0, 0.03, 0.0, lib.dolphinBack); // Upper slate-blue torso
  box(torso, 0.38, 0.14, 0.82, 0, -0.15, 0.02, lib.dolphinBelly); // Pale silver belly
  box(torso, 0.34, 0.28, 0.34, 0, 0.01, -0.56, lib.dolphinBack); // Rear peduncle taper
  box(torso, 0.26, 0.10, 0.30, 0, -0.11, -0.54, lib.dolphinBelly); // Rear belly taper
  // Curved swept dorsal fin
  box(torso, 0.075, 0.26, 0.24, 0, 0.30, -0.06, lib.dolphinBack, -0.26, 0, 0);
  box(torso, 0.06, 0.14, 0.14, 0, 0.42, -0.14, lib.dolphinBack, -0.34, 0, 0);

  // Rounded melon forehead + characteristic dolphin rostrum snout
  headPivot.position.set(0, 0.01, 0.44);
  box(headPivot, 0.40, 0.35, 0.34, 0, 0.03, 0.14, lib.dolphinBack);
  box(headPivot, 0.34, 0.12, 0.28, 0, -0.13, 0.14, lib.dolphinBelly);
  box(headPivot, 0.15, 0.11, 0.28, 0, -0.05, 0.40, lib.dolphinBack); // Upper rostrum
  box(headPivot, 0.13, 0.06, 0.24, 0, -0.10, 0.38, lib.dolphinBelly); // Lower rostrum
  // Expressive eyes
  for (const sx of [-1, 1]) {
    box(headPivot, 0.03, 0.06, 0.06, sx * 0.205, 0.04, 0.20, lib.eyeWhite);
    box(headPivot, 0.035, 0.04, 0.04, sx * 0.21, 0.04, 0.205, lib.darkDetail);
  }

  // Swept pectoral flippers (wingPivots)
  for (const sx of [-1, 1]) {
    const fin = new THREE.Group();
    fin.position.set(sx * 0.22, -0.09, 0.18);
    bodyPivot.add(fin);
    box(fin, 0.30, 0.055, 0.16, sx * 0.13, -0.04, -0.05, lib.dolphinBack, 0, sx * 0.32, sx * -0.25);
    wingPivots.push(fin);
  }

  // Horizontal cetacean tail fluke (animated up/down on tailPivot.rotation.x!)
  tailPivot.position.set(0, 0.0, -0.72);
  box(tailPivot, 0.22, 0.18, 0.26, 0, 0, -0.12, lib.dolphinBack); // Tail stem
  box(tailPivot, 0.64, 0.055, 0.22, 0, 0, -0.29, lib.dolphinBack); // Wide horizontal fluke

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot: null,
    eyelids,
    tailPivot,
    ears: [],
    legs: [],
    arms: [],
    wingPivots,
    boxCount,
    materials,
  };
}

export interface BoatRig {
  root: THREE.Group;
  hull: THREE.Group;
  leftOar: THREE.Group;
  rightOar: THREE.Group;
}

export function createBoatRig(): BoatRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const part = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Oak Boat Hull (oriented along -Z forward when yaw = 0 so player look matches bow)
  part(hull, 1.32, 0.12, 1.92, 0, 0.06, 0.02, lib.boatOak); // Bottom keel/floor
  part(hull, 1.06, 0.06, 1.72, 0, 0.13, 0.0, lib.toolWoodBlade); // Inner floorboards
  part(hull, 0.14, 0.44, 1.92, -0.66, 0.28, 0.02, lib.boatOak); // Port gunwale
  part(hull, 0.14, 0.44, 1.92, 0.66, 0.28, 0.02, lib.boatOak); // Starboard gunwale
  part(hull, 1.32, 0.44, 0.16, 0, 0.28, 0.94, lib.boatOak); // Stern transom (+Z)
  part(hull, 1.08, 0.44, 0.20, 0, 0.28, -0.94, lib.boatOak); // Forward bow (-Z)
  part(hull, 0.72, 0.42, 0.18, 0, 0.29, -1.08, lib.boatOak); // Pointed prow tip
  part(hull, 1.18, 0.08, 0.34, 0, 0.30, 0.14, lib.toolWoodBlade); // Rower bench seat
  part(hull, 1.18, 0.08, 0.24, 0, 0.30, -0.44, lib.toolWoodBlade); // Forward thwart

  // Oarlocks
  part(hull, 0.08, 0.10, 0.10, -0.71, 0.52, -0.02, lib.toolMetal);
  part(hull, 0.08, 0.10, 0.10, 0.71, 0.52, -0.02, lib.toolMetal);

  // Left & Right articulated oars
  const leftOar = new THREE.Group();
  leftOar.position.set(-0.72, 0.52, -0.02);
  hull.add(leftOar);
  part(leftOar, 0.98, 0.06, 0.06, -0.34, 0, 0, lib.toolWood, 0, 0, 0.22); // Shaft
  part(leftOar, 0.42, 0.03, 0.17, -0.90, -0.12, 0, lib.toolWoodBlade, 0.2, 0, 0.22); // Paddle blade

  const rightOar = new THREE.Group();
  rightOar.position.set(0.72, 0.52, -0.02);
  hull.add(rightOar);
  part(rightOar, 0.98, 0.06, 0.06, 0.34, 0, 0, lib.toolWood, 0, 0, -0.22); // Shaft
  part(rightOar, 0.42, 0.03, 0.17, 0.90, -0.12, 0, lib.toolWoodBlade, 0.2, 0, -0.22); // Paddle blade

  return { root, hull, leftOar, rightOar };
}

// ============================================================================
// ARTICULATED 3D PLAYER CHARACTER RIG (F5 Views + 4 Craftable Armor Sets)
// ============================================================================

export interface ArmorTierMeshes {
  leaf: THREE.Group;
  stick: THREE.Group;
  leather: THREE.Group;
  stone: THREE.Group;
  iron: THREE.Group;
  gold: THREE.Group;
  diamond: THREE.Group;
}

export interface PlayerCharacterRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Group;
  headPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  heldItemAnchor: THREE.Group;
  armorGroups: {
    helmet: ArmorTierMeshes;
    chestplate: ArmorTierMeshes;
    leftPauldron: ArmorTierMeshes;
    rightPauldron: ArmorTierMeshes;
    leftLegging: ArmorTierMeshes;
    rightLegging: ArmorTierMeshes;
    leftBoot: ArmorTierMeshes;
    rightBoot: ArmorTierMeshes;
  };
  materials: THREE.MeshStandardMaterial[];
}

export function createPlayerCharacterRig(): PlayerCharacterRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const materials: THREE.MeshStandardMaterial[] = [];
  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  // Note: Character faces local -Z (matching camera & boat bow orientation)
  // --- TORSO (hip height 0.72 -> shoulder 1.38) ---
  const torso = new THREE.Group();
  torso.position.set(0, 0.72, 0);
  bodyPivot.add(torso);
  box(torso, 0.44, 0.62, 0.24, 0, 0.31, 0, lib.playerSleeve); // Main explorer tunic
  box(torso, 0.455, 0.08, 0.255, 0, 0.06, 0, lib.leather); // Leather adventurer belt
  box(torso, 0.09, 0.085, 0.03, 0, 0.06, -0.132, lib.gold); // Brass belt buckle
  box(torso, 0.18, 0.10, 0.03, 0, 0.56, -0.115, lib.playerSkin); // Front neck collar V
  // Rolled explorer satchel / bedroll across back (+Z)
  box(torso, 0.34, 0.28, 0.12, 0, 0.34, 0.16, lib.leather);
  box(torso, 0.38, 0.10, 0.10, 0, 0.18, 0.17, lib.wool);

  // --- HEAD (neck y=1.36, head height 0.42 -> total ~1.80) ---
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.36, 0);
  bodyPivot.add(headPivot);
  box(headPivot, 0.40, 0.40, 0.40, 0, 0.22, 0, lib.playerSkin); // Head cranium
  // Layered sculpted hair cap, bangs & sideburns
  box(headPivot, 0.425, 0.12, 0.425, 0, 0.39, 0.005, lib.playerHair);
  box(headPivot, 0.425, 0.28, 0.12, 0, 0.26, 0.16, lib.playerHair); // Back hair
  box(headPivot, 0.14, 0.07, 0.04, -0.12, 0.34, -0.205, lib.playerHair); // Forehead lock L
  box(headPivot, 0.18, 0.06, 0.04, 0.08, 0.35, -0.205, lib.playerHair); // Forehead lock R
  // Facial features on -Z front face
  for (const sx of [-1, 1]) {
    box(headPivot, 0.085, 0.055, 0.02, sx * 0.09, 0.22, -0.202, lib.eyeWhite);
    box(headPivot, 0.048, 0.052, 0.025, sx * 0.085, 0.22, -0.204, lib.playerEyeBlue);
    box(headPivot, 0.095, 0.026, 0.025, sx * 0.09, 0.268, -0.205, lib.playerHair); // Brow
    box(headPivot, 0.04, 0.08, 0.06, sx * 0.21, 0.21, 0.0, lib.playerSkin); // Ears
  }
  box(headPivot, 0.06, 0.06, 0.04, 0, 0.16, -0.21, lib.playerSkin); // Nose bridge
  box(headPivot, 0.11, 0.025, 0.02, 0, 0.095, -0.203, lib.leather); // Determined mouth line

  // --- ARMS (shoulder at y=1.30, length 0.62 down) ---
  const buildArm = (side: -1 | 1): THREE.Group => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.30, 1.30, 0);
    bodyPivot.add(arm);
    box(arm, 0.17, 0.28, 0.18, 0, -0.14, 0, lib.playerSleeve); // Upper sleeve
    box(arm, 0.18, 0.04, 0.19, 0, -0.28, 0, lib.leather); // Leather sleeve cuff
    box(arm, 0.155, 0.30, 0.16, 0, -0.44, 0, lib.playerSkin); // Forearm & fist
    return arm;
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  const heldItemAnchor = new THREE.Group();
  heldItemAnchor.position.set(0, -0.54, -0.09);
  rightArm.add(heldItemAnchor);

  // --- LEGS (hip at y=0.72, length 0.72 down to y=0.0) ---
  const buildLeg = (side: -1 | 1): THREE.Group => {
    const leg = new THREE.Group();
    leg.position.set(side * 0.115, 0.72, 0);
    bodyPivot.add(leg);
    box(leg, 0.19, 0.52, 0.20, 0, -0.26, 0, lib.playerPants); // Trousers
    box(leg, 0.20, 0.20, 0.22, 0, -0.62, -0.01, lib.hoofDark); // Base explorer shoes
    return leg;
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // --- MULTI-PART 3D ARMOR SETS ATTACHED TO BODY RIG ---
  const makeTierMap = (
    parent: THREE.Object3D,
    builder: (tier: ArmorTier, tierMat: THREE.MeshStandardMaterial, trimMat: THREE.MeshStandardMaterial, g: THREE.Group) => void
  ): ArmorTierMeshes => {
    const buildOne = (tier: ArmorTier): THREE.Group => {
      const g = new THREE.Group();
      g.visible = false;
      parent.add(g);
      const tierMat =
        tier === 'leaf'
          ? lib.armorLeaf
          : tier === 'stick'
          ? lib.armorStick
          : tier === 'leather'
          ? lib.armorLeather
          : tier === 'iron'
          ? lib.armorIron
          : tier === 'gold'
          ? lib.armorGold
          : tier === 'diamond'
          ? lib.armorDiamond
          : lib.armorStone;
      const trimMat =
        tier === 'leaf'
          ? lib.toolWood
          : tier === 'stick'
          ? lib.leather
          : tier === 'leather' || tier === 'iron' || tier === 'diamond'
          ? lib.gold
          : tier === 'gold'
          ? lib.armorIron
          : lib.toolMetal;
      builder(tier, tierMat, trimMat, g);
      return g;
    };
    return {
      leaf: buildOne('leaf'),
      stick: buildOne('stick'),
      leather: buildOne('leather'),
      stone: buildOne('stone'),
      iron: buildOne('iron'),
      gold: buildOne('gold'),
      diamond: buildOne('diamond'),
    };
  };

  // 1. Helmets (distinct silhouettes!)
  const helmet = makeTierMap(headPivot, (tier, mat, trim, g) => {
    box(g, 0.45, 0.15, 0.45, 0, 0.37, 0, mat); // Crown cap
    box(g, 0.46, 0.055, 0.46, 0, 0.29, 0, trim); // Brow band
    box(g, 0.055, 0.22, 0.34, -0.21, 0.20, 0.04, mat); // Left cheek plate
    box(g, 0.055, 0.22, 0.34, 0.21, 0.20, 0.04, mat); // Right cheek plate
    box(g, 0.44, 0.22, 0.06, 0, 0.20, 0.20, mat); // Back neck guard
    if (tier === 'leaf') {
      box(g, 0.16, 0.14, 0.05, 0.12, 0.46, -0.05, mat, 0.15, 0.2, -0.42); // Forest leaf plume
      box(g, 0.12, 0.09, 0.04, -0.10, 0.44, -0.08, mat, 0.1, -0.2, 0.35);
    } else if (tier === 'stick') {
      box(g, 0.08, 0.16, 0.08, -0.20, 0.42, -0.08, mat, 0, 0, 0.25); // Timber horn crest L
      box(g, 0.08, 0.16, 0.08, 0.20, 0.42, -0.08, mat, 0, 0, -0.25); // Timber horn crest R
      box(g, 0.46, 0.04, 0.14, 0, 0.28, -0.21, mat); // Front visor slat
    } else if (tier === 'leather') {
      box(g, 0.44, 0.04, 0.14, 0, 0.29, -0.24, mat); // Ranger cap brim
      box(g, 0.08, 0.06, 0.03, 0, 0.29, -0.235, trim); // Brass buckle crest
    } else if (tier === 'iron' || tier === 'gold' || tier === 'diamond') {
      // Knight helm with T-visor nasal guard & regal comb crest
      box(g, 0.065, 0.20, 0.055, 0, 0.20, -0.228, mat); // Forged nasal guard
      box(g, 0.46, 0.04, 0.10, 0, 0.275, -0.215, trim); // Brow visor lip
      box(g, 0.10, 0.13, 0.42, 0, 0.46, 0.01, trim); // Knightly comb crest
      if (tier === 'diamond') {
        box(g, 0.08, 0.14, 0.08, -0.22, 0.42, -0.04, lib.diamondGem, 0, 0, 0.28); // Crystal crown wing L
        box(g, 0.08, 0.14, 0.08, 0.22, 0.42, -0.04, lib.diamondGem, 0, 0, -0.28); // Crystal crown wing R
      }
    } else {
      // Stone visored knight helm
      box(g, 0.07, 0.18, 0.05, 0, 0.21, -0.225, trim); // Center nasal guard
      box(g, 0.12, 0.12, 0.38, 0, 0.45, 0.02, trim); // Carved stone ridge crest
    }
  });

  // 2. Chestplates
  const chestplate = makeTierMap(torso, (tier, mat, trim, g) => {
    box(g, 0.47, 0.44, 0.275, 0, 0.37, 0, mat); // Main armored cuirass
    box(g, 0.485, 0.09, 0.285, 0, 0.12, 0, trim); // Waist belt armor
    box(g, 0.11, 0.10, 0.04, 0, 0.40, -0.145, trim); // Chest medallion/crest
    if (tier === 'leaf') {
      box(g, 0.42, 0.14, 0.05, 0, 0.50, -0.14, mat); // Leafy mantle collar
      box(g, 0.44, 0.18, 0.05, 0, 0.52, 0.14, mat); // Back foliage capelet
    } else if (tier === 'stick') {
      for (const sx of [-0.14, 0, 0.14]) {
        box(g, 0.085, 0.46, 0.29, sx, 0.37, 0, mat); // Raised vertical wood slats
      }
    } else if (tier === 'leather') {
      box(g, 0.08, 0.52, 0.29, 0.04, 0.36, 0, trim, 0, 0, 0.46); // Diagonal brass-buckled bandolier
    } else if (tier === 'iron' || tier === 'gold' || tier === 'diamond') {
      box(g, 0.40, 0.28, 0.305, 0, 0.43, 0, mat); // Layered breastplate
      box(g, 0.46, 0.06, 0.30, 0, 0.54, 0, trim); // Forged gorget collar
      box(g, 0.14, 0.13, 0.045, 0, 0.44, -0.16, tier === 'diamond' ? lib.diamondGem : trim); // Chest emblem
    } else {
      box(g, 0.36, 0.26, 0.30, 0, 0.43, 0, mat); // Extra heavy upper granite pectoral
      box(g, 0.14, 0.12, 0.04, 0, 0.44, -0.155, trim); // Iron chest emblem
    }
  });

  // 3. Shoulder Pauldrons & Bracers on Arms
  const makePauldron = (armGroup: THREE.Group, side: -1 | 1) =>
    makeTierMap(armGroup, (tier, mat, trim, g) => {
      box(g, 0.21, 0.17, 0.22, side * 0.015, -0.06, 0, mat, 0, 0, side * -0.08); // Shoulder pauldron
      box(g, 0.22, 0.045, 0.23, side * 0.015, -0.14, 0, trim); // Pauldron rim
      box(g, 0.185, 0.16, 0.19, 0, -0.38, 0, mat); // Forearm bracer
      if (tier === 'stone' || tier === 'iron' || tier === 'gold' || tier === 'diamond') {
        box(g, 0.23, 0.09, 0.24, side * 0.025, -0.02, 0, trim); // Heavy armored shoulder ridge
      }
    });
  const leftPauldron = makePauldron(leftArm, -1);
  const rightPauldron = makePauldron(rightArm, 1);

  // 4. Leggings on Thighs
  const makeLegging = (legGroup: THREE.Group) =>
    makeTierMap(legGroup, (_tier, mat, trim, g) => {
      box(g, 0.22, 0.34, 0.23, 0, -0.22, 0, mat); // Thigh armor plate
      box(g, 0.23, 0.08, 0.24, 0, -0.36, -0.01, trim); // Knee guard
    });
  const leftLegging = makeLegging(leftLeg);
  const rightLegging = makeLegging(rightLeg);

  // 5. Boots on Ankles/Feet
  const makeBoot = (legGroup: THREE.Group) =>
    makeTierMap(legGroup, (_tier, mat, trim, g) => {
      box(g, 0.225, 0.20, 0.24, 0, -0.58, 0, mat); // Shin cuff
      box(g, 0.23, 0.09, 0.29, 0, -0.68, -0.03, trim); // Reinforced sole & toe cap
    });
  const leftBoot = makeBoot(leftLeg);
  const rightBoot = makeBoot(rightLeg);

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    heldItemAnchor,
    armorGroups: {
      helmet,
      chestplate,
      leftPauldron,
      rightPauldron,
      leftLegging,
      rightLegging,
      leftBoot,
      rightBoot,
    },
    materials,
  };
}

export function updatePlayerArmorVisuals(
  rig: PlayerCharacterRig,
  equipped: {
    helmet: { itemId: string } | null;
    chestplate: { itemId: string } | null;
    leggings: { itemId: string } | null;
    boots: { itemId: string } | null;
  }
): void {
  const tiers: ArmorTier[] = ['leaf', 'stick', 'leather', 'stone', 'iron', 'gold', 'diamond'];
  const getTier = (slot: { itemId: string } | null): ArmorTier | null => {
    if (!slot) return null;
    return ITEMS[slot.itemId]?.armorTier ?? null;
  };

  const hTier = getTier(equipped.helmet);
  const cTier = getTier(equipped.chestplate);
  const lTier = getTier(equipped.leggings);
  const bTier = getTier(equipped.boots);

  for (const t of tiers) {
    rig.armorGroups.helmet[t].visible = hTier === t;
    rig.armorGroups.chestplate[t].visible = cTier === t;
    rig.armorGroups.leftPauldron[t].visible = cTier === t;
    rig.armorGroups.rightPauldron[t].visible = cTier === t;
    rig.armorGroups.leftLegging[t].visible = lTier === t;
    rig.armorGroups.rightLegging[t].visible = lTier === t;
    rig.armorGroups.leftBoot[t].visible = bTier === t;
    rig.armorGroups.rightBoot[t].visible = bTier === t;
  }
}

export interface PlayerPreviewRenderOpts {
  armor: {
    helmet: { itemId: string } | null;
    chestplate: { itemId: string } | null;
    leggings: { itemId: string } | null;
    boots: { itemId: string } | null;
  };
  heldItemId: string | null;
  yawRad: number;
  pitchRad: number;
  animTimeSec: number;
}

/**
 * Offscreen 3D preview renderer reusing the main WebGLRenderer and shared PBR materials
 * so the inventory character card matches in-game armor and held items with zero second WebGL context.
 */
export class PlayerPreviewRenderer {
  private readonly width = 192;
  private readonly height = 264;
  private readonly rt: THREE.WebGLRenderTarget;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rig: PlayerCharacterRig;
  private readonly pixelBuf: Uint8Array;
  private readonly scratchCanvas: HTMLCanvasElement;
  private readonly scratchCtx: CanvasRenderingContext2D;
  private readonly imgData: ImageData;
  private currentHeldItemKey = '__uninit__';

  constructor() {
    this.rt = new THREE.WebGLRenderTarget(this.width, this.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, this.width / this.height, 0.1, 20);
    this.camera.position.set(0, 1.0, 5.05);
    this.camera.lookAt(0, 0.78, 0);

    // 3-point studio lighting: warm key, sky/ground fill, cool cyan rim
    const keyLight = new THREE.DirectionalLight(0xfff4e2, 2.3);
    keyLight.position.set(2.2, 3.6, 3.2);
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rimLight.position.set(-2.6, 2.4, -2.5);
    const fillLight = new THREE.HemisphereLight(0xbbe0ff, 0x5c4b37, 1.15);
    this.scene.add(keyLight, rimLight, fillLight);

    this.rig = createPlayerCharacterRig();
    this.scene.add(this.rig.root);

    this.pixelBuf = new Uint8Array(this.width * this.height * 4);
    this.scratchCanvas = document.createElement('canvas');
    this.scratchCanvas.width = this.width;
    this.scratchCanvas.height = this.height;
    this.scratchCtx = this.scratchCanvas.getContext('2d')!;
    this.imgData = this.scratchCtx.createImageData(this.width, this.height);
  }

  private syncHeldItem(heldItemId: string | null, atlas: PBRAtlasSet): void {
    const key = heldItemId ?? '__empty__';
    if (key === this.currentHeldItemKey) return;
    this.currentHeldItemKey = key;

    const anchor = this.rig.heldItemAnchor;
    while (anchor.children.length > 0) {
      const child = anchor.children[0];
      anchor.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
    }

    if (heldItemId && ITEMS[heldItemId]) {
      const model = createItemModel(heldItemId, atlas);
      const def = ITEMS[heldItemId];
      if (def.category === 'tool') {
        model.scale.setScalar(0.92);
        model.rotation.set(-Math.PI * 0.44, 0, 0);
        model.position.set(0, -0.04, -0.14);
      } else {
        model.scale.setScalar(0.68);
        model.rotation.set(-0.4, 0.35, 0);
        model.position.set(0, -0.02, -0.09);
      }
      anchor.add(model);
    }
  }

  public renderToCanvas(
    renderer: THREE.WebGLRenderer,
    atlas: PBRAtlasSet,
    envMap: THREE.Texture | null,
    targetCanvas: HTMLCanvasElement,
    opts: PlayerPreviewRenderOpts
  ): void {
    if (this.scene.environment !== envMap) {
      this.scene.environment = envMap;
    }

    updatePlayerArmorVisuals(this.rig, opts.armor);
    this.syncHeldItem(opts.heldItemId, atlas);

    // Character faces local -Z; rotate PI so it faces +Z toward preview camera
    const t = opts.animTimeSec;
    this.rig.root.rotation.set(0, Math.PI + opts.yawRad, 0);
    this.rig.bodyPivot.position.y = Math.sin(t * 2.1) * 0.012;
    this.rig.headPivot.rotation.set(
      clamp(opts.pitchRad, -0.35, 0.35) + Math.sin(t * 1.4) * 0.02,
      Math.sin(t * 0.9) * 0.06,
      0
    );
    this.rig.leftArm.rotation.set(Math.sin(t * 1.8) * 0.05, 0, 0.06);
    this.rig.rightArm.rotation.set(
      (opts.heldItemId ? -0.22 : 0) - Math.sin(t * 1.8) * 0.05,
      0,
      -0.06
    );
    this.rig.leftLeg.rotation.set(0, 0, 0);
    this.rig.rightLeg.rotation.set(0, 0, 0);

    const prevTarget = renderer.getRenderTarget();
    const prevClearAlpha = renderer.getClearAlpha();
    const prevClearColor = new THREE.Color();
    renderer.getClearColor(prevClearColor);

    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.rt);
    renderer.clear(true, true, true);
    renderer.render(this.scene, this.camera);
    renderer.readRenderTargetPixels(this.rt, 0, 0, this.width, this.height, this.pixelBuf);

    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);

    // Flip Y from WebGL bottom-up readPixels
    const w = this.width;
    const h = this.height;
    const src = this.pixelBuf;
    const dst = this.imgData.data;
    for (let y = 0; y < h; y++) {
      const rowSrc = (h - 1 - y) * w * 4;
      const rowDst = y * w * 4;
      for (let x = 0; x < w * 4; x += 4) {
        dst[rowDst + x] = src[rowSrc + x];
        dst[rowDst + x + 1] = src[rowSrc + x + 1];
        dst[rowDst + x + 2] = src[rowSrc + x + 2];
        dst[rowDst + x + 3] = src[rowSrc + x + 3];
      }
    }
    this.scratchCtx.putImageData(this.imgData, 0, 0);

    if (targetCanvas.width !== w || targetCanvas.height !== h) {
      targetCanvas.width = w;
      targetCanvas.height = h;
    }
    const targetCtx = targetCanvas.getContext('2d');
    if (targetCtx) {
      targetCtx.clearRect(0, 0, w, h);
      targetCtx.drawImage(this.scratchCanvas, 0, 0);
    }
  }

  public dispose(): void {
    this.rig.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
    this.rt.dispose();
  }
}

// ============================================================================
// SEA TURTLE & EGG CLUTCH VOXEL PBR MODELS
// ============================================================================

export function createTurtleRig(isBaby = false): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const eyelids: THREE.Object3D[] = [];
  const wingPivots: THREE.Object3D[] = []; // Front sweeping sea-turtle flippers
  const arms: CreatureRig['arms'] = []; // Rear paddle flippers
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    if (!materials.includes(mat)) materials.push(mat);
    return m;
  };

  const torso = new THREE.Group();
  torso.position.set(0, 0.22, 0);
  bodyPivot.add(torso);

  // Domed Sea Turtle Carapace + Warm Plastron Belly (+Z forward)
  box(torso, 0.72, 0.20, 0.84, 0, 0.02, 0, lib.turtleShell); // Main shell
  box(torso, 0.54, 0.10, 0.66, 0, 0.14, -0.02, lib.turtleShell); // Upper dorsal scutes dome
  box(torso, 0.34, 0.05, 0.44, 0, 0.20, -0.03, lib.turtleShell); // Center ridge scutes
  box(torso, 0.80, 0.08, 0.90, 0, -0.04, 0, lib.turtleShell); // Carapace outer rim
  box(torso, 0.62, 0.09, 0.76, 0, -0.10, 0.01, lib.turtlePlastron); // Cream plastron belly

  // Articulated Neck + Head
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.20, 0.43);
  bodyPivot.add(headPivot);
  box(headPivot, 0.18, 0.15, 0.14, 0, -0.01, 0.05, lib.turtleSkin); // Neck
  box(headPivot, 0.24, 0.20, 0.26, 0, 0.02, 0.18, lib.turtleSkin); // Head cranium
  box(headPivot, 0.16, 0.08, 0.10, 0, -0.02, 0.32, lib.turtlePlastron); // Beak/snout accent

  for (const sx of [-1, 1]) {
    box(headPivot, 0.03, 0.06, 0.06, sx * 0.122, 0.05, 0.22, lib.eyeWhite);
    box(headPivot, 0.035, 0.04, 0.04, sx * 0.126, 0.05, 0.23, lib.darkDetail);
    const lid = box(headPivot, 0.04, 0.065, 0.065, sx * 0.127, 0.09, 0.22, lib.turtleSkin);
    lid.scale.y = 0.05;
    eyelids.push(lid);
  }

  // Short Rear Tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.16, -0.44);
  bodyPivot.add(tailPivot);
  box(tailPivot, 0.10, 0.08, 0.18, 0, -0.02, -0.07, lib.turtleSkin);

  // Front Swept Pectoral Flippers (wingPivots)
  for (const sx of [-1, 1]) {
    const flipper = new THREE.Group();
    flipper.position.set(sx * 0.36, 0.16, 0.24);
    bodyPivot.add(flipper);
    box(flipper, 0.42, 0.065, 0.18, sx * 0.20, -0.02, -0.04, lib.turtleSkin, 0, sx * 0.24, sx * -0.08);
    box(flipper, 0.22, 0.05, 0.12, sx * 0.40, -0.03, -0.10, lib.turtleSkin, 0, sx * 0.36, sx * -0.12);
    wingPivots.push(flipper);
  }

  // Rear Paddle Flippers (arms)
  for (const sx of [-1, 1]) {
    const rear = new THREE.Group();
    rear.position.set(sx * 0.26, 0.15, -0.34);
    bodyPivot.add(rear);
    box(rear, 0.22, 0.055, 0.16, sx * 0.09, -0.02, -0.10, lib.turtleSkin, 0, sx * -0.35, 0);
    arms.push({ shoulder: rear, elbow: null });
  }

  if (isBaby) {
    root.scale.setScalar(0.42);
    headPivot.scale.setScalar(1.24);
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot: null,
    eyelids,
    tailPivot,
    ears: [],
    legs: [],
    arms,
    wingPivots,
    boxCount,
    materials,
  };
}

export function createTurtleEggClutchMesh(eggCount: number): THREE.Group {
  const lib = getSharedMaterialLib();
  const group = new THREE.Group();

  // Subtle excavated sandy nest basin
  const mound = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.055, 0.72), lib.turtleSandNest);
  mound.position.set(0, 0.025, 0);
  mound.receiveShadow = true;
  group.add(mound);

  const offsets: Array<[number, number, number, number, number]> = [
    [-0.12, 0.12, -0.08, 0.14, 0.22],
    [0.13, 0.13, 0.06, -0.18, -0.15],
    [-0.02, 0.11, 0.15, 0.16, -0.24],
  ];

  const count = Math.max(1, Math.min(3, eggCount));
  for (let i = 0; i < count; i++) {
    const [ex, ey, ez, rx, rz] = offsets[i];
    const egg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.21, 0.16), lib.turtleEgg);
    egg.position.set(ex, ey, ez);
    egg.rotation.set(rx, i * 0.9, rz);
    egg.castShadow = true;
    egg.receiveShadow = true;
    group.add(egg);
  }

  return group;
}

// ============================================================================
// SPIDER, CREEPER & WOLF VOXEL PBR RIGS (+Z forward)
// ============================================================================

export function createSpiderRig(): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const legs: CreatureRig['legs'] = [];
  let boxCount = 0;
  const materials: THREE.MeshStandardMaterial[] = [];

  // Per-instance chitin material so hit-flash doesn't tint other spiders
  const chitinMat = lib.spiderChitin.clone();
  materials.push(chitinMat);
  root.userData.ownsMaterials = true;

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    return m;
  };

  // Cephalothorax + large bulbous rear abdomen
  const torso = new THREE.Group();
  torso.position.set(0, 0.42, 0);
  bodyPivot.add(torso);
  box(torso, 0.44, 0.30, 0.44, 0, 0, 0.08, chitinMat); // Cephalothorax
  box(torso, 0.68, 0.46, 0.78, 0, 0.08, -0.52, chitinMat); // Bulbous rear abdomen
  box(torso, 0.46, 0.12, 0.54, 0, 0.33, -0.52, chitinMat); // Dorsal ridge
  box(torso, 0.18, 0.06, 0.24, 0, 0.38, -0.44, lib.combRed); // Subtle red dorsal marking

  // Head + 6 glowing crimson eyes + twin fangs
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.42, 0.36);
  bodyPivot.add(headPivot);
  box(headPivot, 0.46, 0.34, 0.42, 0, 0.02, 0.16, chitinMat);
  // 4 large central eyes + 2 outer eyes
  box(headPivot, 0.08, 0.08, 0.04, -0.10, 0.08, 0.375, lib.spiderEye);
  box(headPivot, 0.08, 0.08, 0.04, 0.10, 0.08, 0.375, lib.spiderEye);
  box(headPivot, 0.055, 0.055, 0.04, -0.19, 0.11, 0.36, lib.spiderEye);
  box(headPivot, 0.055, 0.055, 0.04, 0.19, 0.11, 0.36, lib.spiderEye);
  box(headPivot, 0.05, 0.05, 0.04, -0.08, -0.02, 0.375, lib.spiderEye);
  box(headPivot, 0.05, 0.05, 0.04, 0.08, -0.02, 0.375, lib.spiderEye);
  // Mandibles / chelicerae
  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, -0.08, 0.36);
  headPivot.add(jawPivot);
  box(jawPivot, 0.08, 0.13, 0.09, -0.10, -0.04, 0.04, lib.darkDetail, 0.25, 0, 0.1);
  box(jawPivot, 0.08, 0.13, 0.09, 0.10, -0.04, 0.04, lib.darkDetail, 0.25, 0, -0.1);

  // 8 articulated splayed arachnid legs (4 left, 4 right)
  const zOffsets = [0.24, 0.08, -0.08, -0.24];
  const yawAngles = [0.58, 0.22, -0.22, -0.58];
  for (let i = 0; i < 4; i++) {
    for (const sx of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(sx * 0.22, 0.40, zOffsets[i]);
      hip.rotation.y = sx * yawAngles[i];
      bodyPivot.add(hip);
      // Upper femur angling outward & slightly upward
      box(hip, 0.44, 0.085, 0.085, sx * 0.22, 0.07, 0, chitinMat, 0, 0, sx * 0.28);
      // Lower tibia/tarsus angling down to ground
      const knee = new THREE.Group();
      knee.position.set(sx * 0.42, 0.14, 0);
      hip.add(knee);
      box(knee, 0.56, 0.07, 0.07, sx * 0.14, -0.24, 0, chitinMat, 0, 0, sx * -1.04);
      legs.push({ hip, knee });
    }
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot,
    eyelids: [],
    tailPivot: null,
    ears: [],
    legs,
    arms: [],
    wingPivots: [],
    boxCount,
    materials,
  };
}

export function createCreeperRig(): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Clone per-instance materials so Creeper fuse white-flash only affects THIS creeper
  const skinMat = lib.creeperSkin.clone();
  const faceMat = lib.creeperFace.clone();
  const materials: THREE.MeshStandardMaterial[] = [skinMat, faceMat];
  root.userData.ownsMaterials = true;

  const legs: CreatureRig['legs'] = [];
  let boxCount = 0;

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    return m;
  };

  // Upright slender mottled torso
  const torso = new THREE.Group();
  torso.position.set(0, 0.80, 0);
  bodyPivot.add(torso);
  box(torso, 0.48, 0.78, 0.28, 0, 0, 0, skinMat);

  // Iconic boxy head with sunken frowning face (+Z forward)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.20, 0);
  bodyPivot.add(headPivot);
  box(headPivot, 0.50, 0.50, 0.50, 0, 0.25, 0, skinMat);
  // Eyes
  box(headPivot, 0.11, 0.11, 0.03, -0.11, 0.30, 0.255, faceMat);
  box(headPivot, 0.11, 0.11, 0.03, 0.11, 0.30, 0.255, faceMat);
  // Classic Creeper frown mouth (inverted T / mustache + corners)
  box(headPivot, 0.12, 0.14, 0.03, 0, 0.19, 0.255, faceMat);
  box(headPivot, 0.24, 0.075, 0.03, 0, 0.14, 0.255, faceMat);
  box(headPivot, 0.065, 0.10, 0.03, -0.10, 0.08, 0.255, faceMat);
  box(headPivot, 0.065, 0.10, 0.03, 0.10, 0.08, 0.255, faceMat);

  // 4 short sturdy feet (2 front, 2 back)
  const footPos: [number, number][] = [
    [-0.14, 0.20],
    [0.14, 0.20],
    [-0.14, -0.20],
    [0.14, -0.20],
  ];
  for (const [fx, fz] of footPos) {
    const hip = new THREE.Group();
    hip.position.set(fx, 0.42, fz);
    bodyPivot.add(hip);
    box(hip, 0.22, 0.42, 0.22, 0, -0.21, 0, skinMat);
    legs.push({ hip, knee: null });
  }

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot: null,
    eyelids: [],
    tailPivot: null,
    ears: [],
    legs,
    arms: [],
    wingPivots: [],
    boxCount,
    materials,
  };
}

export interface WolfRigVisuals {
  collarGroup: THREE.Group;
  calmEyesGroup: THREE.Group;
  angryEyesGroup: THREE.Group;
}

export function createWolfRig(isBaby = false, tamed = false): CreatureRig {
  const lib = getSharedMaterialLib();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);
  if (isBaby) bodyPivot.scale.setScalar(0.56);

  const furMat = lib.wolfFur.clone();
  const darkMat = lib.wolfDark.clone();
  const materials: THREE.MeshStandardMaterial[] = [furMat, darkMat];
  root.userData.ownsMaterials = true;

  const eyelids: THREE.Object3D[] = [];
  const ears: THREE.Object3D[] = [];
  const legs: CreatureRig['legs'] = [];
  let boxCount = 0;

  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    boxCount++;
    return m;
  };

  // Sleek wolf torso + thick furry neck mane
  const torso = new THREE.Group();
  torso.position.set(0, 0.56, 0);
  bodyPivot.add(torso);
  box(torso, 0.40, 0.36, 0.62, 0, 0, -0.06, furMat); // Main body
  box(torso, 0.48, 0.42, 0.34, 0, 0.04, 0.28, furMat); // Fluffy chest ruff / mane
  box(torso, 0.32, 0.06, 0.54, 0, 0.20, -0.08, darkMat); // Darker dorsal saddle stripe

  // Red tamed collar around neck
  const collarGroup = new THREE.Group();
  collarGroup.position.set(0, 0.05, 0.44);
  collarGroup.visible = tamed;
  torso.add(collarGroup);
  box(collarGroup, 0.44, 0.38, 0.09, 0, 0, 0, lib.wolfCollar);
  box(collarGroup, 0.09, 0.09, 0.04, 0, -0.20, 0.04, lib.gold); // Brass tag

  // Head + Snout + Ears + Calm/Angry Eyes
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.62, 0.48);
  bodyPivot.add(headPivot);
  box(headPivot, 0.38, 0.36, 0.36, 0, 0.04, 0.14, furMat); // Cranium
  box(headPivot, 0.20, 0.16, 0.22, 0, -0.04, 0.38, furMat); // Snout
  box(headPivot, 0.09, 0.065, 0.06, 0, 0.01, 0.49, lib.darkDetail); // Wet black nose

  const jawPivot = new THREE.Group();
  jawPivot.position.set(0, -0.10, 0.26);
  headPivot.add(jawPivot);
  box(jawPivot, 0.16, 0.06, 0.20, 0, -0.02, 0.10, darkMat);

  const calmEyesGroup = new THREE.Group();
  const angryEyesGroup = new THREE.Group();
  angryEyesGroup.visible = false;
  headPivot.add(calmEyesGroup, angryEyesGroup);

  for (const sx of [-1, 1]) {
    // Calm eyes
    box(calmEyesGroup, 0.065, 0.065, 0.03, sx * 0.11, 0.09, 0.325, lib.eyeWhite);
    box(calmEyesGroup, 0.04, 0.045, 0.035, sx * 0.10, 0.09, 0.33, lib.darkDetail);
    // Angry glowing red eyes + furrowed brow
    box(angryEyesGroup, 0.07, 0.065, 0.035, sx * 0.11, 0.09, 0.328, lib.wolfAngryEye);
    box(angryEyesGroup, 0.11, 0.035, 0.04, sx * 0.11, 0.145, 0.33, darkMat, 0, 0, sx * -0.25);

    const lid = box(headPivot, 0.075, 0.07, 0.035, sx * 0.11, 0.13, 0.332, furMat);
    lid.scale.y = 0.05;
    eyelids.push(lid);

    // Pointed triangular-voxel ears
    const ear = new THREE.Group();
    ear.position.set(sx * 0.13, 0.22, 0.08);
    headPivot.add(ear);
    box(ear, 0.10, 0.14, 0.06, 0, 0.06, 0, furMat);
    box(ear, 0.06, 0.09, 0.03, 0, 0.05, 0.025, darkMat);
    ears.push(ear);
  }

  // Fluffy bushy tail (vertical angle reflects wolf health!)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.64, -0.38);
  bodyPivot.add(tailPivot);
  box(tailPivot, 0.13, 0.13, 0.42, 0, -0.04, -0.20, furMat, -0.35, 0, 0);
  box(tailPivot, 0.11, 0.11, 0.14, 0, -0.11, -0.40, darkMat, -0.35, 0, 0);

  // 4 agile canine legs
  const legPos: [number, number][] = [
    [-0.14, 0.28],
    [0.14, 0.28],
    [-0.14, -0.26],
    [0.14, -0.26],
  ];
  for (const [lx, lz] of legPos) {
    const hip = new THREE.Group();
    hip.position.set(lx, 0.40, lz);
    bodyPivot.add(hip);
    box(hip, 0.12, 0.24, 0.12, 0, -0.12, 0, furMat);
    const knee = new THREE.Group();
    knee.position.set(0, -0.23, 0);
    hip.add(knee);
    box(knee, 0.10, 0.17, 0.10, 0, -0.08, 0, darkMat);
    legs.push({ hip, knee });
  }

  root.userData.wolfVisuals = { collarGroup, calmEyesGroup, angryEyesGroup } as WolfRigVisuals;

  return {
    root,
    bodyPivot,
    torso,
    headPivot,
    jawPivot,
    eyelids,
    tailPivot,
    ears,
    legs,
    arms: [],
    wingPivots: [],
    boxCount,
    materials,
  };
}



