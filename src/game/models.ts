// ============================================================================
// HIGH-DETAIL VOXEL MODELS: ITEMS (3D + OFFSCREEN ICONS), ANIMALS (22-34 BOXES), ZOMBIES (26+ BOXES)
// ============================================================================

import * as THREE from 'three';
import { BLOCKS, ITEMS, type BlockId } from './constants';
import { clamp, directionalStreaks, fbm2D, hash2D, smoothstep, speckle, worley2D } from './noise';
import { getTileUVRect, type PBRAtlasSet } from './textures';

export type AnimalSpecies = 'pig' | 'cow' | 'sheep' | 'chicken';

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
    darkDetail: new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.65, metalness: 0.05 }),
    eyeWhite: new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.25, metalness: 0.0 }),
    zombieEye: new THREE.MeshStandardMaterial({ color: 0xb91c1c, emissive: 0x7f1d1d, emissiveIntensity: 0.75, roughness: 0.3 }),
    pinkAccent: new THREE.MeshStandardMaterial({ color: 0xe68894, roughness: 0.6, metalness: 0.0 }),
    combRed: new THREE.MeshStandardMaterial({ color: 0xc82333, roughness: 0.55, metalness: 0.0 }),
    beakGold: new THREE.MeshStandardMaterial({ color: 0xe09f2d, roughness: 0.45, metalness: 0.05 }),
    hoofDark: new THREE.MeshStandardMaterial({ color: 0x2f2a26, roughness: 0.52, metalness: 0.05 }),
    boneTooth: new THREE.MeshStandardMaterial({ color: 0xd9d2b8, roughness: 0.42, metalness: 0.0 }),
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

  // 1. Placeable Block Mini-Voxel
  if (def?.blockId !== undefined) {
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

    const geo = new THREE.BoxGeometry(0.38, 0.38, 0.38);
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
      roughness: 0.9,
      metalness: 0.05,
      color: bdef.tintTop && bdef.id === 6 ? 0x76b852 : 0xffffff,
      alphaTest: bdef.transparent ? 0.5 : 0,
      envMapIntensity: 0.85,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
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
    case 'pickaxe': {
      const headMat = itemId === 'wooden_pickaxe' ? lib.toolWoodBlade : lib.toolMetal;
      // Handle + grip + pick head aligned along Z so prongs face forward (-Z) when held
      addPart(0.058, 0.54, 0.058, 0, -0.04, 0, lib.toolWood);
      addPart(0.08, 0.075, 0.08, 0, 0.21, 0, lib.leather);
      addPart(0.092, 0.095, 0.092, 0, 0.23, 0, headMat);
      addPart(0.068, 0.068, 0.21, 0, 0.21, -0.12, headMat, -0.24, 0, 0);
      addPart(0.068, 0.068, 0.21, 0, 0.21, 0.12, headMat, 0.24, 0, 0);
      addPart(0.046, 0.044, 0.095, 0, 0.16, -0.23, headMat, -0.45, 0, 0);
      addPart(0.046, 0.044, 0.095, 0, 0.16, 0.23, headMat, 0.45, 0, 0);
      break;
    }
    case 'wooden_axe':
    case 'axe': {
      const headMat = itemId === 'wooden_axe' ? lib.toolWoodBlade : lib.toolMetal;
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
    case 'shovel': {
      const bladeMat = itemId === 'wooden_shovel' ? lib.toolWoodBlade : lib.toolMetal;
      addPart(0.056, 0.52, 0.056, 0, -0.06, 0, lib.toolWood); // Shaft
      addPart(0.078, 0.08, 0.078, 0, -0.26, 0, lib.leather); // Leather grip
      addPart(0.085, 0.06, 0.085, 0, 0.14, 0, bladeMat); // Socket collar
      addPart(0.18, 0.18, 0.046, 0, 0.24, 0, bladeMat); // Main spade scoop
      addPart(0.13, 0.07, 0.036, 0, 0.34, 0, bladeMat); // Tapered tip
      addPart(0.08, 0.04, 0.03, 0, 0.39, 0, bladeMat); // Pointed edge
      break;
    }
    case 'wooden_sword':
    case 'sword': {
      const bladeMat = itemId === 'wooden_sword' ? lib.toolWoodBlade : lib.toolMetal;
      addPart(0.058, 0.16, 0.058, 0, -0.22, 0, lib.leather); // Grip
      addPart(0.088, 0.05, 0.088, 0, -0.31, 0, bladeMat); // Pommel
      addPart(0.078, 0.048, 0.23, 0, -0.13, 0, bladeMat); // Crossguard
      addPart(0.034, 0.37, 0.084, 0, 0.08, 0, bladeMat); // Blade body facing forward/back
      addPart(0.024, 0.11, 0.052, 0, 0.30, 0, bladeMat); // Tapered tip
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
    default: {
      addPart(0.25, 0.25, 0.25, 0, 0, 0, lib.toolMetal);
    }
  }

  return group;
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
