import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_IDS,
  ITEMS,
  PLACEABLE_BLOCK_IDS,
  RECIPES,
  QUALITY_PRESETS,
  WATER_LEVEL,
  WEATHER_DEFS,
} from './constants';
import { getBiomeBlend, getBiomeName, getOceanBlend, getTerrainHeight, fbm2D, worley2D } from './noise';
import { injectSaveIntoStandaloneHtml } from './exportHtml';
import {
  addItemToInventory,
  applyArmorDamageReduction,
  canSprintWithHunger,
  computeArmorDefense,
  computeDayNightAtmosphere,
  craftFromGrid,
  createBoatPhysicsState,
  createFurnaceState,
  createInitialArmorSlots,
  createInitialInventory,
  damageEquippedArmor,
  damageToolInSlot,
  equipArmorFromSlot,
  executeQuickCraft,
  generateBuriedTreasureChestLoot,
  generateSunkenRuinChestLoot,
  getBlockDrop,
  getBuriedTreasureSiteForRuin,
  getDurabilityInfo,
  getMeleeDamage,
  getMiningDuration,
  getRuinSiteForRegion,
  handleArmorSlotClick,
  handleSlotInteraction,
  isValidFuel,
  MAX_AIR,
  matchCraftingRecipe,
  smootherstep01,
  stepBoatPhysics,
  stepDrowningVitals,
  stepFurnace,
  stepSurvivalVitals,
} from './rules';
import {
  getBiomeLabel,
  getBlockName,
  getItemName,
  getRecipeName,
  getUI,
  getWeatherLabel,
} from './i18n';
import {
  computePreferredStyle,
  createDefaultDirectorStats,
  createDefaultProfile,
  deleteSaveFromStorage,
  loadGameFromStorage,
  saveGameToStorage,
  type SaveGameData,
} from './storage';

test('exact 9 placeable blocks and all quality/weather presets exist', () => {
  assert.equal(PLACEABLE_BLOCK_IDS.length, 9);
  assert.equal(Object.keys(QUALITY_PRESETS).length, 4);
  assert.equal(Object.keys(WEATHER_DEFS).length, 8);
});

test('noise and worldgen are deterministic and bounded', () => {
  const h1 = getTerrainHeight(12, -34, 9999);
  const h2 = getTerrainHeight(12, -34, 9999);
  assert.equal(h1, h2);
  assert.ok(h1 >= 4 && h1 <= 96);

  const b = getBiomeBlend(120, -240, 9999);
  assert.ok(b >= 0 && b <= 1);

  const n = fbm2D(1.5, 2.5, 4, 2.0, 0.5, 1337, 8);
  assert.ok(n >= 0 && n <= 1);

  const w = worley2D(2.3, 4.1, 8, 777);
  assert.ok(w.f1 >= 0 && w.f2 >= w.f1);
});

test('inventory stack add, split, and shift-click transfer work cleanly', () => {
  let slots = createInitialInventory();
  const res = addItemToInventory(slots, 'wood', 70);
  assert.equal(res.remaining, 0);
  assert.equal(res.slots[0]?.itemId, 'wood');
  assert.equal(res.slots[0]?.count, 64);
  assert.equal(res.slots[1]?.count, 6);

  // Right-click split half
  const split = handleSlotInteraction(res.slots, null, 0, 'right', false);
  assert.equal(split.slots[0]?.count, 32);
  assert.equal(split.cursor?.count, 32);

  // Shift-click hotbar -> main inventory
  const shifted = handleSlotInteraction(res.slots, null, 1, 'left', true);
  assert.equal(shifted.slots[1], null);
  assert.equal(shifted.slots[9]?.itemId, 'wood');
  assert.equal(shifted.slots[9]?.count, 6);
});

test('crafting recipes enforce 2x2 vs 3x3 Crafting Table patterns accurately', () => {
  const grid = [
    { itemId: 'wood', count: 2 },
    null,
    null,
    null,
  ];
  const recipe = matchCraftingRecipe(grid, 2);
  assert.equal(recipe?.id, 'planks_from_wood');

  const crafted = craftFromGrid(grid, 2);
  assert.equal(crafted.output?.itemId, 'planks');
  assert.equal(crafted.output?.count, 4);
  assert.equal(crafted.grid[0]?.count, 1);

  // Crafting table fits in 2x2 inventory
  const tableGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(tableGrid, 2)?.id, 'craft_crafting_table');

  // 2x2 inventory rejects requiresTable tools (sword / pickaxe)
  const smallSword = [
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(smallSword, 2), null);

  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'stone', 3).slots;
  slots = addItemToInventory(slots, 'sticks', 2).slots;
  const pickRecipe = RECIPES.find((r) => r.id === 'craft_pickaxe')!;
  const quick = executeQuickCraft(slots, pickRecipe);
  assert.equal(quick.crafted, true);
  assert.equal(quick.slots.some((s) => s?.itemId === 'pickaxe'), true);

  // 3x3 Crafting Table recipes: pickaxe, axe (and mirror), shovel, sword, furnace
  const woodPickGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodPickGrid, 3)?.id, 'craft_wooden_pickaxe');

  const woodAxeGrid = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'planks', count: 1 },
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodAxeGrid, 3)?.id, 'craft_wooden_axe');

  const woodAxeMirror = [
    null,
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodAxeMirror, 3)?.id, 'craft_wooden_axe');

  const woodShovelGrid = [
    null,
    { itemId: 'planks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
  ];
  assert.equal(matchCraftingRecipe(woodShovelGrid, 3)?.id, 'craft_wooden_shovel');

  const stoneShovelGrid = [
    { itemId: 'stone', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
    { itemId: 'sticks', count: 1 },
    null,
    null,
  ];
  assert.equal(matchCraftingRecipe(stoneShovelGrid, 3)?.id, 'craft_shovel');

  const furnaceGrid = [
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    null,
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
    { itemId: 'stone', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(furnaceGrid, 3)?.id, 'craft_furnace');
});

test('wooden tools and shovels accelerate mining, drops, and combat appropriately', () => {
  assert.ok(ITEMS.wooden_pickaxe && ITEMS.wooden_axe && ITEMS.wooden_shovel && ITEMS.wooden_sword);
  assert.ok(ITEMS.shovel && ITEMS.crafting_table && ITEMS.furnace && ITEMS.charcoal);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'axe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'wooden_axe'), null);
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'wooden_pickaxe'), 'stone');
  assert.equal(getBlockDrop(BLOCK_IDS.STONE, 'pickaxe'), 'stone');
  assert.equal(getBlockDrop(BLOCK_IDS.FURNACE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.FURNACE, 'wooden_pickaxe'), 'furnace');

  const bareTime = getMiningDuration(BLOCK_IDS.STONE, null, false);
  const woodPickTime = getMiningDuration(BLOCK_IDS.STONE, 'wooden_pickaxe', false);
  const pickTime = getMiningDuration(BLOCK_IDS.STONE, 'pickaxe', false);
  assert.ok(woodPickTime < bareTime / 2);
  assert.ok(pickTime <= woodPickTime);

  const bareWoodTime = getMiningDuration(BLOCK_IDS.WOOD, null, false);
  const woodAxeTime = getMiningDuration(BLOCK_IDS.WOOD, 'wooden_axe', false);
  assert.ok(woodAxeTime < bareWoodTime * 0.6);

  const bareDirtTime = getMiningDuration(BLOCK_IDS.DIRT, null, false);
  const woodShovelTime = getMiningDuration(BLOCK_IDS.DIRT, 'wooden_shovel', false);
  const stoneShovelTime = getMiningDuration(BLOCK_IDS.DIRT, 'shovel', false);
  assert.ok(woodShovelTime < bareDirtTime * 0.5);
  assert.ok(stoneShovelTime < woodShovelTime * 0.65);

  const bareGravelTime = getMiningDuration(BLOCK_IDS.GRAVEL, null, false);
  assert.ok(getMiningDuration(BLOCK_IDS.GRAVEL, 'shovel', false) < bareGravelTime * 0.3);

  assert.ok(getMeleeDamage('sword', 'zombie') > getMeleeDamage('wooden_sword', 'zombie'));
  assert.ok(getMeleeDamage('wooden_sword', 'zombie') > getMeleeDamage('wooden_pickaxe', 'zombie'));
  assert.ok(getMeleeDamage('sword', 'zombie') > getMeleeDamage('pickaxe', 'zombie'));

  assert.equal(canSprintWithHunger(5, false), false);
  assert.equal(canSprintWithHunger(6, false), true);
  assert.equal(canSprintWithHunger(0, true), true);

  // Starvation stops at 1 HP (half heart)
  const starved = stepSurvivalVitals({
    health: 1.2,
    hunger: 0,
    dt: 5,
    sprinting: false,
    jumping: false,
  });
  assert.equal(starved.health, 1);
  assert.equal(starved.starvedTick, true);

  // Regeneration at high hunger
  const healed = stepSurvivalVitals({
    health: 16,
    hunger: 19,
    dt: 2,
    sprinting: false,
    jumping: false,
  });
  assert.ok(healed.health > 16);
});

test('storage round-trips save data cleanly using in-memory Storage mock', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: () => null,
    length: 0,
  } as unknown as Storage;

  const profile = createDefaultProfile();
  profile.blocksBuilt = 30;
  profile.highBuildingEvents = 8;
  assert.equal(computePreferredStyle(profile), 'builder');

  const data: SaveGameData = {
    version: 1,
    savedAt: '2026-11-17T12:00:00.000Z',
    seed: 424242,
    mode: 'survival',
    player: { x: 10, y: 30, z: -5, yaw: 1.2, pitch: -0.1, health: 18, hunger: 16, flying: false },
    hotbarIndex: 2,
    inventory: createInitialInventory(),
    timeOfDay: 0.35,
    weather: { current: 'rain', next: 'rain', transition: 0, wetness: 0.8, snowAmount: 0 },
    settings: {
      renderDistance: 5,
      fov: 80,
      dayLengthSeconds: 600,
      postProcessing: true,
      quality: 'Mittel',
      exposure: 1.1,
      shadowQuality: 'medium',
      cloudQuality: 'medium',
      cameraShake: true,
      masterVolume: 0.7,
      language: 'de',
    },
    chunkDiffs: [['0,0', [[1234, BLOCK_IDS.WOOD]]]],
    playerProfile: profile,
    directorStats: createDefaultDirectorStats(),
  };

  assert.equal(saveGameToStorage(data, mockStorage), true);
  const loaded = loadGameFromStorage(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.seed, 424242);
  assert.equal(loaded.chunkDiffs[0][1][0][1], BLOCK_IDS.WOOD);
  assert.equal(loaded.weather.current, 'rain');

  deleteSaveFromStorage(mockStorage);
  assert.equal(loadGameFromStorage(mockStorage), null);
});

test('tool durability initializes on craft/add, preserves on transfer, and breaks at zero', () => {
  assert.equal(ITEMS.wooden_pickaxe.maxDurability, 60);
  assert.equal(ITEMS.pickaxe.maxDurability, 132);

  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'wooden_pickaxe', 1).slots;
  assert.equal(slots[0]?.durability, 60);
  assert.deepEqual(getDurabilityInfo(slots[0]), { current: 60, max: 60, ratio: 1 });

  // Damage tool by 15 uses
  const d1 = damageToolInSlot(slots, 0, 15);
  assert.equal(d1.broken, false);
  assert.equal(d1.slots[0]?.durability, 45);
  assert.equal(getDurabilityInfo(d1.slots[0])?.current, 45);

  // Shift-click hotbar -> main inventory preserves exact durability
  const moved = handleSlotInteraction(d1.slots, null, 0, 'left', true);
  assert.equal(moved.slots[0], null);
  assert.equal(moved.slots[9]?.itemId, 'wooden_pickaxe');
  assert.equal(moved.slots[9]?.durability, 45);

  // Damage remaining 45 uses -> breaks cleanly and clears slot
  const d2 = damageToolInSlot(moved.slots, 9, 45);
  assert.equal(d2.broken, true);
  assert.equal(d2.brokenItemId, 'wooden_pickaxe');
  assert.equal(d2.slots[9], null);

  // Crafted tool in 3x3 Crafting Table starts at full maxDurability
  const crafted = craftFromGrid(
    [
      { itemId: 'stone', count: 1 },
      null,
      null,
      { itemId: 'stone', count: 1 },
      null,
      null,
      { itemId: 'sticks', count: 1 },
      null,
      null,
    ],
    3
  );
  assert.equal(crafted.output?.itemId, 'sword');
  assert.equal(crafted.output?.durability, 132);
});

test('furnace cooks raw meat, burns wood to charcoal, and tracks fuel', () => {
  assert.equal(isValidFuel('charcoal'), true);
  assert.equal(isValidFuel('planks'), true);
  assert.equal(isValidFuel('stone'), false);

  let state = createFurnaceState('N');
  state.input = { itemId: 'raw_pork', count: 2 };
  state.fuel = { itemId: 'charcoal', count: 1 };

  // Step 4.1s -> 1 fuel consumed, 1 cooked pork produced, still lit
  const s1 = stepFurnace(state, 4.1);
  assert.equal(s1.litChanged, true);
  assert.equal(s1.isLit, true);
  assert.equal(s1.smeltedCount, 1);
  assert.equal(s1.state.fuel, null);
  assert.equal(s1.state.input?.count, 1);
  assert.equal(s1.state.output?.itemId, 'cooked_pork');
  assert.equal(s1.state.output?.count, 1);
  assert.ok(s1.state.burnRemaining > 30);

  // Step another 4.1s -> second raw pork finishes using remaining burn time
  const s2 = stepFurnace(s1.state, 4.1);
  assert.equal(s2.smeltedCount, 1);
  assert.equal(s2.state.input, null);
  assert.equal(s2.state.output?.count, 2);

  // Burn wood into charcoal using planks
  let charState = createFurnaceState('E');
  charState.input = { itemId: 'wood', count: 1 };
  charState.fuel = { itemId: 'planks', count: 1 };
  const sChar = stepFurnace(charState, 4.2);
  assert.equal(sChar.smeltedCount, 1);
  assert.equal(sChar.state.output?.itemId, 'charcoal');
  assert.equal(sChar.state.output?.count, 1);
});

test('scenic water basins dip below WATER_LEVEL while spawn plateau stays dry', () => {
  const seeds = [123456, 371058, 424242, 777111, 100001, 222333, 555666, 888999, 987654, 654321];
  for (const seed of seeds) {
    const spawnH = getTerrainHeight(0, 0, seed);
    assert.ok(spawnH >= WATER_LEVEL + 3, `Expected dry spawn >= ${WATER_LEVEL + 3} on seed ${seed}, got ${spawnH}`);
    const lakeH = getTerrainHeight(21, 15, seed);
    assert.ok(lakeH <= WATER_LEVEL - 2, `Expected deep scenic lake <= ${WATER_LEVEL - 2} on seed ${seed}, got ${lakeH}`);
  }
});

test('injectSaveIntoStandaloneHtml strips runtime external scripts like /_aistudio-iframe.js and escapes saves', () => {
  const baseHtml =
    '<!doctype html><html><head><script src="/_aistudio-iframe.js"></script><script type="module" src="/@vite/client"></script></head><body><div id="root"></div><!--TERRALITH_SAVE_HOOK--><script id="terralith-bundle">console.log(1);</script></body></html>';
  const save: SaveGameData = {
    version: 1,
    savedAt: '2026-11-17T12:00:00.000Z',
    seed: 12345,
    mode: 'creative',
    player: { x: 1, y: 28, z: 2, yaw: 0, pitch: 0, health: 20, hunger: 20, flying: false },
    hotbarIndex: 0,
    inventory: createInitialInventory(),
    timeOfDay: 0.3,
    weather: { current: 'sunny', next: 'sunny', transition: 0, wetness: 0, snowAmount: 0 },
    settings: {
      renderDistance: 5,
      fov: 75,
      dayLengthSeconds: 600,
      postProcessing: true,
      quality: 'Mittel',
      exposure: 1.0,
      shadowQuality: 'medium',
      cloudQuality: 'medium',
      cameraShake: true,
      masterVolume: 0.65,
      language: 'de',
    },
    chunkDiffs: [['</script><script>alert(1)</script>', [[10, 4]]]],
    playerProfile: createDefaultProfile(),
    directorStats: createDefaultDirectorStats(),
  };

  const exported = injectSaveIntoStandaloneHtml(baseHtml, save);
  assert.equal(exported.includes('_aistudio-iframe.js'), false);
  assert.equal(exported.includes('@vite/client'), false);
  assert.ok(exported.includes('window.__TERRALITH_EMBEDDED_SAVE__='));
  assert.equal(exported.includes('</script><script>alert(1)</script>'), false);
  assert.ok(exported.includes('\\u003c/script\\u003e'));

  // Re-exporting from already-exported HTML strips the prior save script cleanly
  const reExported = injectSaveIntoStandaloneHtml(exported, null);
  assert.equal(reExported.includes('terralith-embedded-save'), false);
  assert.equal(reExported.includes('_aistudio-iframe.js'), false);
  assert.ok(reExported.includes('terralith-bundle'));

  // Comment-stripped or proxy-injected standalone HTML never splices inside #terralith-bundle JS
  const proxyWrappedHtml =
    '<!doctype html><html><head><base href="https://example.invalid/"><script>window.__PROXY__=1;</script></head><body><div id="root"></div><script id="terralith-bundle">const fake="<!--TERRALITH_SAVE_HOOK--><script type=\\"module\\"";console.log(fake);</script><script src="/_aistudio-iframe.js"></script><script>window.__AFTER__=1;</script></body></html>';
  const cleanExport = injectSaveIntoStandaloneHtml(proxyWrappedHtml, save);
  assert.equal(cleanExport.includes('__PROXY__'), false);
  assert.equal(cleanExport.includes('__AFTER__'), false);
  assert.equal(cleanExport.includes('<base'), false);
  assert.equal(cleanExport.includes('_aistudio-iframe.js'), false);
  const bundleStart = cleanExport.indexOf('<script id="terralith-bundle">');
  const embeddedIdx = cleanExport.indexOf('<script id="terralith-embedded-save">');
  assert.ok(embeddedIdx >= 0 && bundleStart > embeddedIdx);

  // Storage helpers survive SecurityError when window.localStorage getter throws (e.g. strict file:// / opaque origin)
  const prevWin = (globalThis as unknown as { window?: unknown }).window;
  const fakeWin = {
    __TERRALITH_EMBEDDED_SAVE__: save,
  };
  Object.defineProperty(fakeWin, 'localStorage', {
    get() {
      throw new Error('SecurityError: access denied');
    },
  });
  (globalThis as unknown as { window?: unknown }).window = fakeWin;
  try {
    const loaded = loadGameFromStorage();
    assert.equal(loaded?.seed, 12345);
    assert.equal(saveGameToStorage(save), false);
    assert.doesNotThrow(() => deleteSaveFromStorage());
  } finally {
    if (prevWin === undefined) delete (globalThis as unknown as { window?: unknown }).window;
    else (globalThis as unknown as { window?: unknown }).window = prevWin;
  }

  // Verify fish food items & furnace smelting recipes for cod and salmon exist
  assert.ok(ITEMS.raw_cod && ITEMS.cooked_cod && ITEMS.raw_salmon && ITEMS.cooked_salmon && ITEMS.clownfish && ITEMS.pufferfish);
  let codFurnace = createFurnaceState('N');
  codFurnace.input = { itemId: 'raw_cod', count: 1 };
  codFurnace.fuel = { itemId: 'sticks', count: 1 };
  const cookedCod = stepFurnace(codFurnace, 4.1);
  assert.equal(cookedCod.state.output?.itemId, 'cooked_cod');

  let salmonFurnace = createFurnaceState('N');
  salmonFurnace.input = { itemId: 'raw_salmon', count: 1 };
  salmonFurnace.fuel = { itemId: 'sticks', count: 1 };
  const cookedSalmon = stepFurnace(salmonFurnace, 4.1);
  assert.equal(cookedSalmon.state.output?.itemId, 'cooked_salmon');
});

test('stepDrowningVitals drains oxygen underwater, deals lethal drowning ticks, and recovers above water', () => {
  // Drain breath from MAX_AIR while submerged
  let air = MAX_AIR;
  let drownTimer = 0;
  let health = 20;

  for (let i = 0; i < 12; i++) {
    const res = stepDrowningVitals({
      air,
      drownTimer,
      health,
      eyesUnderwater: true,
      isCreative: false,
      dt: 1.0,
    });
    air = res.air;
    drownTimer = res.drownTimer;
    health = res.health;
    assert.equal(res.drownedHit, false);
  }
  assert.ok(air <= 0.01, `Expected air depleted after 12s underwater, got ${air}`);
  assert.equal(health, 20);

  // Next 1.1s underwater out of air deals 2 HP drowning damage
  const dmg1 = stepDrowningVitals({
    air: 0,
    drownTimer,
    health,
    eyesUnderwater: true,
    isCreative: false,
    dt: 1.1,
  });
  assert.equal(dmg1.drownedHit, true);
  assert.equal(dmg1.health, 18);

  // Surfacing restores air quickly and resets drownTimer
  const recovered = stepDrowningVitals({
    air: 1.0,
    drownTimer: 0.7,
    health: dmg1.health,
    eyesUnderwater: false,
    isCreative: false,
    dt: 1.5,
  });
  assert.equal(recovered.drownTimer, 0);
  assert.equal(recovered.drownedHit, false);
  assert.ok(recovered.air > 6.5);

  // Creative mode never depletes air or takes drowning damage
  const creative = stepDrowningVitals({
    air: 2.0,
    drownTimer: 0.5,
    health: 20,
    eyesUnderwater: true,
    isCreative: true,
    dt: 1.0,
  });
  assert.ok(creative.air > 5.0);
  assert.equal(creative.health, 20);
  assert.equal(creative.drownedHit, false);
});

test('craft_boat recipe matches U-shape of 5 wood planks in 3x3 Werkbank and supports quick-craft', () => {
  assert.ok(ITEMS.boat);
  assert.equal(ITEMS.boat.category, 'vehicle');
  assert.equal(ITEMS.boat.maxStack, 1);

  const boatGrid3x3 = [
    { itemId: 'planks', count: 1 },
    null,
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    null,
    null,
    null,
  ];
  assert.equal(matchCraftingRecipe(boatGrid3x3, 3)?.id, 'craft_boat');

  // Cannot craft 3-wide boat in 2x2 personal inventory grid
  const tooSmallGrid2x2 = [
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
    { itemId: 'planks', count: 1 },
  ];
  assert.notEqual(matchCraftingRecipe(tooSmallGrid2x2, 2)?.id, 'craft_boat');

  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'planks', 5).slots;
  const boatRecipe = RECIPES.find((r) => r.id === 'craft_boat')!;
  const crafted = executeQuickCraft(slots, boatRecipe);
  assert.equal(crafted.crafted, true);
  assert.equal(crafted.slots.some((s) => s?.itemId === 'boat'), true);
});

test('ocean biome forms deep ocean seafloor offshore while spawn (0,0) and scenic lake stay safe', () => {
  const seeds = [123456, 371058, 424242, 777111, 987654];
  for (const seed of seeds) {
    assert.ok(getOceanBlend(0, 0, seed) < 0.05);
    assert.ok(getOceanBlend(21, 15, seed) < 0.05);

    const oceanBlend = getOceanBlend(-90, 0, seed);
    assert.ok(oceanBlend > 0.7, `Expected strong ocean blend at (-90, 0), got ${oceanBlend}`);
    assert.equal(getBiomeName(0.2, oceanBlend), 'Ozean');
    assert.equal(getBiomeName(0.2, 0.35), 'Küste');

    const seafloor = getTerrainHeight(-90, 0, seed);
    assert.ok(seafloor < WATER_LEVEL - 4, `Expected deep ocean seafloor < ${WATER_LEVEL - 4} at (-90, 0), got ${seafloor}`);
  }
});

test('stepBoatPhysics produces authentic paddle-catch turn delay, coast-out inertia, and differential oars', () => {
  let state = createBoatPhysicsState(0);

  // 1. Initial left turn frame has gentle paddle-catch onset rather than instant full turn speed
  const firstStep = stepBoatPhysics(state, { fwd: 0, turn: 1, inWater: true, simTime: 0.05, boatId: 1, dt: 0.05 });
  const initialAngRate = firstStep.state.angularVel;
  assert.ok(initialAngRate > 0 && initialAngRate < 0.35, `Expected gentle initial catch angularVel, got ${initialAngRate}`);

  // Sustained left turn builds higher angular velocity & engages right oar strongly vs left oar
  state = firstStep.state;
  let lastRes = firstStep;
  for (let i = 1; i < 14; i++) {
    lastRes = stepBoatPhysics(state, { fwd: 0, turn: 1, inWater: true, simTime: i * 0.05, boatId: 1, dt: 0.05 });
    state = lastRes.state;
  }
  assert.ok(state.angularVel > initialAngRate * 3, `Expected angularVel ramp-up, got ${state.angularVel}`);
  assert.ok(lastRes.rightOarActive > 0.5 && lastRes.leftOarActive < lastRes.rightOarActive);

  // 2. Reversing turn (left -> right) experiences realistic cross-over delay before turning right
  const reverseStep1 = stepBoatPhysics(state, { fwd: 0, turn: -1, inWater: true, simTime: 0.75, boatId: 1, dt: 0.05 });
  assert.ok(reverseStep1.state.angularVel > 0, 'Expected boat to still carry slight left momentum on first frame of reversing');

  // 3. Releasing turn lets the boat coast/glide smoothly instead of snapping angularVel to zero
  const coastStep = stepBoatPhysics(state, { fwd: 0, turn: 0, inWater: true, simTime: 0.8, boatId: 1, dt: 0.05 });
  assert.ok(coastStep.state.angularVel > 0.5 && coastStep.state.angularVel < state.angularVel);

  // 4. Forward rowing accelerates and glides smoothly on release
  let forwardState = createBoatPhysicsState(0);
  let sawStroke = false;
  for (let i = 0; i < 20; i++) {
    const r = stepBoatPhysics(forwardState, { fwd: 1, turn: 0, inWater: true, simTime: i * 0.05, boatId: 2, dt: 0.05 });
    forwardState = r.state;
    if (r.strokeTriggered) sawStroke = true;
  }
  assert.equal(sawStroke, true);
  const peakSpeed = Math.hypot(forwardState.velX, forwardState.velZ);
  assert.ok(peakSpeed > 6.5, `Expected strong rowing cruise speed, got ${peakSpeed}`);

  const afterRelease = stepBoatPhysics(forwardState, { fwd: 0, turn: 0, inWater: true, simTime: 1.05, boatId: 2, dt: 0.1 });
  const glideSpeed = afterRelease.speed;
  assert.ok(glideSpeed > peakSpeed * 0.75 && glideSpeed < peakSpeed, `Expected smooth water glide, got ${glideSpeed}`);
});

test('all 4 armor sets (leaf, stick, leather, stone) craft in 3x3 Werkbank, equip cleanly, and mitigate damage', () => {
  const materials = ['leaf', 'stick', 'leather', 'stone'] as const;
  const slotsNeeded = ['helmet', 'chestplate', 'leggings', 'boots'] as const;

  for (const mat of materials) {
    const ing = mat === 'leaf' ? 'leaves' : mat === 'stick' ? 'sticks' : mat;
    for (const part of slotsNeeded) {
      const id = `${mat}_${part}`;
      assert.ok(ITEMS[id], `Missing armor item ${id}`);
      assert.equal(ITEMS[id].category, 'armor');
      assert.equal(ITEMS[id].armorSlot, part);
      const recipe = RECIPES.find((r) => r.output.itemId === id);
      assert.ok(recipe && recipe.requiresTable, `Missing 3x3 recipe for ${id}`);
    }

    // Helmet 3x3 pattern works while 2x2 is rejected (3 wide)
    const helmGrid = [
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
      null,
      { itemId: ing, count: 1 },
      null,
      null,
      null,
    ];
    assert.equal(matchCraftingRecipe(helmGrid, 3)?.output.itemId, `${mat}_helmet`);

    // Boots 2x2 rejected (requiresTable = true)
    const bootsSmall = [
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
      { itemId: ing, count: 1 },
    ];
    assert.notEqual(matchCraftingRecipe(bootsSmall, 2)?.output.itemId, `${mat}_boots`);
  }

  // Equip full sets & verify progressive defense totals: leaf (5) < stick (7) < leather (10) < stone (14)
  const expectedTotals = { leaf: 5, stick: 7, leather: 10, stone: 14 };
  for (const mat of materials) {
    let armor = createInitialArmorSlots();
    let inv = createInitialInventory();
    for (const part of slotsNeeded) {
      inv = addItemToInventory(inv, `${mat}_${part}`, 1).slots;
    }
    for (let i = 0; i < 4; i++) {
      const res = equipArmorFromSlot(inv, armor, i);
      assert.equal(res.equipped, true);
      inv = res.slots;
      armor = res.armor;
    }
    const def = computeArmorDefense(armor);
    assert.equal(def, expectedTotals[mat]);
    const reduced = applyArmorDamageReduction(10, def);
    assert.ok(reduced < 10 && reduced > 2);
  }

  // Wrong slot rejection + unequip + wear breakdown
  let armor = createInitialArmorSlots();
  const chestCursor = { itemId: 'stone_chestplate', count: 1, durability: ITEMS.stone_chestplate.maxDurability };
  const wrongSlot = handleArmorSlotClick(armor, 'helmet', chestCursor);
  assert.equal(wrongSlot.armor.helmet, null);
  assert.equal(wrongSlot.cursor?.itemId, 'stone_chestplate');

  const equipped = handleArmorSlotClick(armor, 'chestplate', chestCursor);
  assert.equal(equipped.armor.chestplate?.itemId, 'stone_chestplate');
  assert.equal(equipped.cursor, null);

  // Wear down durability to breakage
  const worn = damageEquippedArmor(equipped.armor, ITEMS.stone_chestplate.maxDurability!);
  assert.deepEqual(worn.brokenItems, ['stone_chestplate']);
  assert.equal(worn.armor.chestplate, null);
});

test('sunken ocean ruin generates deterministically with treasure map leading to buried chest', () => {
  const seeds = [424242, 371058, 987654];
  for (const seed of seeds) {
    const ruin = getRuinSiteForRegion(0, 0, seed);
    assert.ok(ruin);
    assert.equal(ruin.guaranteed, true);
    assert.ok(ruin.chestY <= WATER_LEVEL - 3);

    const target = getBuriedTreasureSiteForRuin(ruin.x, ruin.z, seed);
    assert.ok(target.y <= target.surfaceY - 1);

    const ruinLoot = generateSunkenRuinChestLoot(ruin.x, ruin.z, seed);
    const mapItem = ruinLoot.find((s) => s?.itemId === 'treasure_map');
    assert.ok(mapItem);
    assert.deepEqual(mapItem.treasureTarget, { x: target.x, z: target.z });

    const buriedLoot = generateBuriedTreasureChestLoot(target.x, target.z, seed);
    assert.ok(buriedLoot.some((s) => s?.itemId === 'golden_apple'));
    assert.ok(buriedLoot.some((s) => s?.itemId === 'ocean_gem'));
    assert.ok(buriedLoot.some((s) => s?.itemId === 'sword' || s?.itemId === 'pickaxe'));
  }
});

test('i18n provides complete German and English translations for UI, items, blocks, weather, and biomes', () => {
  const de = getUI('de');
  const en = getUI('en');
  assert.equal(de.newWorld, 'Neue Welt starten');
  assert.equal(en.newWorld, 'Start New World');
  assert.equal(getItemName('stone_chestplate', 'de'), 'Steinbrustpanzer');
  assert.equal(getItemName('stone_chestplate', 'en'), 'Stone Chestplate');
  assert.equal(getItemName('treasure_map', 'en'), 'Treasure Map');
  assert.equal(getBlockName(BLOCK_IDS.TREASURE_CHEST, 'en'), 'Treasure Chest');
  assert.equal(getRecipeName('craft_leaf_helmet', 'de'), 'Laubhelm');
  assert.equal(getRecipeName('craft_leaf_helmet', 'en'), 'Leaf Helmet');
  assert.equal(getWeatherLabel('thunderstorm', 'en'), 'Thunderstorm');
  assert.equal(getBiomeLabel('Ozean', 'en'), 'Ocean');
});

test('day-night atmosphere transitions smoothly across golden hour, twilight, and night with zero abrupt steps', () => {
  assert.equal(smootherstep01(0, 1, 0), 0);
  assert.equal(smootherstep01(0, 1, 0.5), 0.5);
  assert.equal(smootherstep01(0, 1, 1), 1);

  // Sample full 24h cycle in 400 tiny steps and ensure zero sudden jumps in any lighting/sky factor
  const samples = 400;
  let prev = computeDayNightAtmosphere(Math.sin((-0.25) * Math.PI * 2));
  let peakTwilight = 0;
  let peakGolden = 0;
  let maxDayDelta = 0;
  let maxHemiDelta = 0;

  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const sunAngle = (t - 0.25) * Math.PI * 2;
    const cur = computeDayNightAtmosphere(Math.sin(sunAngle));

    assert.ok(cur.dayFactor >= 0 && cur.dayFactor <= 1);
    assert.ok(cur.hemiIntensity >= 0.3 && cur.hemiIntensity <= 0.89);
    assert.ok(cur.envIntensity >= 0.24 && cur.envIntensity <= 1.0);

    maxDayDelta = Math.max(maxDayDelta, Math.abs(cur.dayFactor - prev.dayFactor));
    maxHemiDelta = Math.max(maxHemiDelta, Math.abs(cur.hemiIntensity - prev.hemiIntensity));
    peakTwilight = Math.max(peakTwilight, cur.twilightFactor);
    peakGolden = Math.max(peakGolden, cur.goldenHourFactor);
    prev = cur;
  }

  // Smooth C2 gradient ensures max per-step delta over 400 steps stays tiny (< 0.05)
  assert.ok(maxDayDelta < 0.05, `Expected silky dayFactor gradient, max delta was ${maxDayDelta}`);
  assert.ok(maxHemiDelta < 0.03, `Expected smooth ambient gradient, max delta was ${maxHemiDelta}`);
  assert.ok(peakGolden > 0.95 && peakTwilight > 0.95);

  // Noon vs Horizon vs Midnight verification
  const noon = computeDayNightAtmosphere(1.0);
  const horizon = computeDayNightAtmosphere(0.0);
  const midnight = computeDayNightAtmosphere(-1.0);

  assert.equal(noon.dayFactor, 1);
  assert.ok(noon.sunIntensity > 2.4 && noon.moonIntensity === 0);
  assert.ok(horizon.twilightFactor > 0.95 && horizon.dayFactor > 0.3 && horizon.dayFactor < 0.65);
  assert.ok(horizon.hemiIntensity > 0.55 && horizon.moonIntensity > 0.05);
  assert.equal(midnight.dayFactor, 0);
  assert.equal(midnight.sunIntensity, 0);
  assert.ok(midnight.moonIntensity > 0.4 && midnight.hemiIntensity >= 0.3);
});
