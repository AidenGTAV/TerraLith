import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCK_IDS,
  BLOCKS,
  CHUNK_HEIGHT,
  DEFAULT_AUDIO_VOLUMES,
  DEFAULT_KEY_BINDINGS,
  DEFAULT_SETTINGS,
  FLOWER_BLOCK_IDS,
  ITEMS,
  PLACEABLE_BLOCK_IDS,
  RECIPES,
  QUALITY_PRESETS,
  TILE_INDEX,
  WATER_LEVEL,
  WEATHER_DEFS,
  isFlowerBlock,
  isLandPlant,
  isWaterLoggedPlant,
} from './constants';
import { getBiomeBlend, getBiomeName, getOceanBlend, getTerrainHeight, fbm2D, worley2D } from './noise';
import { injectSaveIntoStandaloneHtml } from './exportHtml';
import {
  addItemToInventory,
  applyArmorDamageReduction,
  BOW_FULL_DRAW_SEC,
  CACTUS_CONTACT_DAMAGE,
  CACTUS_INSET,
  canPlaceBlockAt,
  canSprintWithHunger,
  canStackSlots,
  clampWeatherIntensity,
  computeAnimalWaterMotion,
  computeArmorDamageReductionPercent,
  computeArmorDefense,
  computeBowShotParams,
  computeDayNightAtmosphere,
  computeHostileNightCap,
  computeSunDirection,
  consumeItemById,
  SNOW_SWEEP_ORDER,
  UNDERWATER_BREATH_DURATION_SEC,
  countInventoryItems,
  countItemById,
  craftFromGrid,
  createBoatPhysicsState,
  createFurnaceState,
  createInitialArmorSlots,
  createInitialInventory,
  createSlotItem,
  damageEquippedArmor,
  damageToolInSlot,
  DEFAULT_WEATHER_INTENSITY,
  doesPlayerAabbOverlapBlock,
  EAT_BITE_INTERVAL_SEC,
  EAT_DURATION_SEC,
  equipArmorFromSlot,
  executeQuickCraft,
  extractDropFromSlot,
  findTouchingCactus,
  generateBuriedTreasureChestLoot,
  generateSunkenRuinChestLoot,
  getBlockDrop,
  getBuriedTreasureSiteForRuin,
  getDurabilityInfo,
  canSnowAccumulateOn,
  getMeleeDamage,
  getMiningDuration,
  getRuinSiteForRegion,
  getSnowLayerHeight,
  getVitalIconState,
  getWeatherIntensityFactor,
  handleArmorSlotClick,
  handleSlotInteraction,
  hasSneakGroundSupport,
  HUNGER_BASE_DRAIN_PER_SEC,
  isCactusSupportedOn,
  isEdibleNow,
  isLandPlantSupportedOn,
  isSnowLayerSupportedOn,
  isTorchSupportedOn,
  isValidFuel,
  isWaterLoggedPlantSupportedOn,
  MAX_AIR,
  matchCraftingRecipe,
  pickWeatherIntensity,
  quickTransferChestSlot,
  quickTransferCraftGridSlot,
  quickTransferFurnaceSlot,
  resolveSneakAxisMove,
  returnGridItemsToInventory,
  scaleWeatherParamsByIntensity,
  SNOW_MAX_LAYERS,
  SNOW_NATURAL_MAX_LAYERS,
  smootherstep01,
  stepBoatPhysics,
  stepBowDraw,
  stepDrowningVitals,
  stepEatingProgress,
  stepFurnace,
  stepSnowLayerGrowth,
  stepSnowLayerMelt,
  stepSurvivalVitals,
} from './rules';
import { stepArrowKinematics } from './projectiles';
import {
  getBiomeLabel,
  getBlockName,
  getItemName,
  getRecipeName,
  getUI,
  getWeatherLabel,
} from './i18n';
import {
  buildWorldJsonFilename,
  computePreferredStyle,
  createDefaultDirectorStats,
  createDefaultProfile,
  createWorldRecord,
  deleteSaveFromStorage,
  deleteWorldFromStorage,
  loadGameFromStorage,
  loadGlobalSettings,
  loadWorldsFromStorage,
  parseImportedWorldJson,
  parseWorldSeed,
  saveGameToStorage,
  saveGlobalSettings,
  serializeWorldToJson,
  updateWorldMetadata,
  upsertWorldInStorage,
  type SavedBoat,
  type SavedMob,
  type SaveGameData,
} from './storage';
import {
  formatBoatHint,
  formatKeyCode,
  formatMainMenuControlsHint,
  formatMovementKeys,
  formatPointerLockPrompt,
  isActionHeldInSet,
  matchesAction,
  matchesInventoryCloseKey,
  matchesInventoryToggleKey,
  normalizeKeyBindings,
  rebindAction,
} from './keybindings';

test('exact 9 placeable blocks and all quality/weather presets exist', () => {
  assert.equal(PLACEABLE_BLOCK_IDS.length, 9);
  assert.equal(Object.keys(QUALITY_PRESETS).length, 4);
  assert.equal(Object.keys(WEATHER_DEFS).length, 8);
});

test('noise and worldgen are deterministic and bounded', () => {
  const h1 = getTerrainHeight(12, -34, 9999);
  const h2 = getTerrainHeight(12, -34, 9999);
  assert.equal(h1, h2);
  assert.ok(h1 >= 4 && h1 <= CHUNK_HEIGHT - 16);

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
      audioVolumes: { ...DEFAULT_AUDIO_VOLUMES },
      language: 'de',
      keyBindings: { ...DEFAULT_KEY_BINDINGS },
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
      audioVolumes: { ...DEFAULT_AUDIO_VOLUMES },
      language: 'de',
      keyBindings: { ...DEFAULT_KEY_BINDINGS },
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

test('stepDrowningVitals drains oxygen underwater over 24s, deals lethal drowning ticks, and recovers above water', () => {
  // Drain breath from MAX_AIR while submerged
  let air = MAX_AIR;
  let drownTimer = 0;
  let health = 20;

  // After 12s underwater, player still has ~half their breath remaining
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
  assert.ok(air >= 4.8 && air <= 5.2, `Expected ~half air after 12s underwater, got ${air}`);
  assert.equal(health, 20);

  // Remaining 12s (total UNDERWATER_BREATH_DURATION_SEC = 24s) depletes oxygen cleanly
  for (let i = 12; i < UNDERWATER_BREATH_DURATION_SEC; i++) {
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
  assert.ok(air <= 0.01, `Expected air depleted after ${UNDERWATER_BREATH_DURATION_SEC}s underwater, got ${air}`);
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
  assert.equal(de.weatherStagePrefix, 'Stufe');
  assert.equal(en.weatherStagePrefix, 'Lv.');
  assert.equal('weatherSetting' in de, false);
  assert.equal('weatherSetting' in en, false);
  assert.equal('weatherIntensityLabel' in de, false);
  assert.equal('weatherIntensityLabel' in en, false);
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

test('all 7 flower varieties have valid blocks, atlas tiles, drops, DE/EN i18n, and clustered worldgen', async () => {
  const { VoxelWorld, pickMeadowFlower } = await import('./world');
  const maxAtlasTiles = 36;
  const tileSet = new Set<number>();

  assert.equal(FLOWER_BLOCK_IDS.length, 7);
  assert.equal(isLandPlant(BLOCK_IDS.TALL_GRASS), true);
  assert.equal(isLandPlant(BLOCK_IDS.STONE), false);
  assert.equal(isFlowerBlock(BLOCK_IDS.TALL_GRASS), false);

  for (const bid of FLOWER_BLOCK_IDS) {
    const bdef = BLOCKS[bid];
    assert.ok(bdef, `Missing BlockDef for flower ${bid}`);
    assert.equal(bdef.crossBillboard, true);
    assert.equal(bdef.solid, false);
    assert.equal(bdef.transparent, true);
    assert.equal(bdef.materialClass, 'plant');
    assert.ok(!bdef.tintTop, `Flower ${bdef.key} must not apply green foliage tint`);
    assert.ok(bdef.tileTop >= 0 && bdef.tileTop < maxAtlasTiles, `Tile index ${bdef.tileTop} exceeds 6x6 atlas`);
    assert.equal(tileSet.has(bdef.tileTop), false, `Duplicate tile index ${bdef.tileTop} for ${bdef.key}`);
    tileSet.add(bdef.tileTop);

    assert.equal(isFlowerBlock(bid), true);
    assert.equal(isLandPlant(bid), true);

    const dropId = getBlockDrop(bid, null);
    assert.equal(dropId, bdef.key);
    const idef = ITEMS[dropId!];
    assert.ok(idef, `Missing ItemDef for ${dropId}`);
    assert.equal(idef.blockId, bid);
    assert.equal(idef.category, 'block');

    const deName = getItemName(idef.id, 'de');
    const enName = getItemName(idef.id, 'en');
    assert.ok(deName.length > 0 && enName.length > 0);
    assert.equal(getBlockName(bid, 'en'), enName);
  }

  assert.equal(TILE_INDEX.BLUEBELL, 33);

  // Worldgen generates multiple distinct flower varieties around spawn meadows and breaks unsupported flowers
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  const foundFlowers = new Set<number>();
  let samplePos: { x: number; y: number; z: number } | null = null;

  for (let cz = -3; cz <= 3; cz++) {
    for (let cx = -3; cx <= 3; cx++) {
      world.generateChunkData(cx, cz);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const wx = cx * 16 + lx;
          const wz = cz * 16 + lz;
          for (let y = WATER_LEVEL + 1; y < CHUNK_HEIGHT - 1; y++) {
            const bid = world.getBlock(wx, y, wz);
            if (isFlowerBlock(bid)) {
              foundFlowers.add(bid);
              if (!samplePos) samplePos = { x: wx, y, z: wz };
            }
          }
        }
      }
    }
  }

  assert.ok(
    foundFlowers.size >= 5,
    `Expected at least 5 distinct flower varieties across chunks, found ${foundFlowers.size}`
  );
  assert.ok(samplePos, 'Expected at least one flower block in generated chunks');

  // Verify pickMeadowFlower covers all 7 species deterministically across sampled coordinates
  const pickedSet = new Set<number>();
  for (let i = 0; i < 200; i++) {
    pickedSet.add(pickMeadowFlower(i * 11, i * 17, 0.1, 424242));
  }
  assert.equal(pickedSet.size, 7);

  // Breaking supporting block underneath a flower clears the unsupported flower cleanly
  world.setBlock(samplePos.x, samplePos.y - 1, samplePos.z, BLOCK_IDS.AIR, true, false);
  assert.equal(world.getBlock(samplePos.x, samplePos.y, samplePos.z), BLOCK_IDS.AIR);
});

test('desert cacti have valid atlas tiles, inset contact detection, desert worldgen, and support cascading', async () => {
  const { VoxelWorld } = await import('./world');
  const cactusDef = BLOCKS[BLOCK_IDS.CACTUS];
  assert.ok(cactusDef);
  assert.equal(cactusDef.key, 'cactus');
  assert.equal(cactusDef.solid, true);
  assert.equal(cactusDef.transparent, true);
  assert.equal(TILE_INDEX.CACTUS_SIDE, 34);
  assert.equal(TILE_INDEX.CACTUS_TOP, 35);
  assert.equal(getBlockDrop(BLOCK_IDS.CACTUS, null), 'cactus');
  assert.equal(ITEMS.cactus.blockId, BLOCK_IDS.CACTUS);
  assert.equal(getBlockName(BLOCK_IDS.CACTUS, 'de'), 'Kaktus');
  assert.equal(getBlockName(BLOCK_IDS.CACTUS, 'en'), 'Cactus');
  assert.equal(PLACEABLE_BLOCK_IDS.length, 9);

  // Support rules: only sand or another cactus
  assert.equal(isCactusSupportedOn(BLOCK_IDS.SAND), true);
  assert.equal(isCactusSupportedOn(BLOCK_IDS.CACTUS), true);
  assert.equal(isCactusSupportedOn(BLOCK_IDS.GRASS_BLOCK), false);
  assert.equal(isCactusSupportedOn(BLOCK_IDS.DIRT), false);
  assert.equal(isCactusSupportedOn(BLOCK_IDS.STONE), false);
  assert.equal(isCactusSupportedOn(BLOCK_IDS.AIR), false);

  // Contact & inset collision math
  const radius = 0.32;
  const height = 1.8;
  const singleCactusAt = (wx: number, wy: number, wz: number) =>
    wx === 10 && wy === 27 && wz === 10 ? BLOCK_IDS.CACTUS : BLOCK_IDS.AIR;

  // Player stopped against the inset west edge (x = 10 + 0.0625 - 0.32 = 9.7425) -> no solid penetration, yet contact triggers!
  const edgeX = 10 + CACTUS_INSET - radius;
  assert.equal(doesPlayerAabbOverlapBlock(edgeX, 27, 10.5, radius, height, 10, 27, 10, BLOCK_IDS.CACTUS, 0), false);
  const sideHit = findTouchingCactus(edgeX, 27, 10.5, radius, height, singleCactusAt);
  assert.deepEqual(sideHit, { wx: 10, wy: 27, wz: 10 });
  assert.ok(CACTUS_CONTACT_DAMAGE >= 2);

  // Standing on top of cactus triggers contact damage too
  const topHit = findTouchingCactus(10.5, 28.0, 10.5, radius, height, singleCactusAt);
  assert.deepEqual(topHit, { wx: 10, wy: 27, wz: 10 });

  // Player walking 0.2m clear of cactus does not take damage
  const clearHit = findTouchingCactus(9.5, 27, 10.5, radius, height, singleCactusAt);
  assert.equal(clearHit, null);

  // Desert worldgen spawns spaced 1..3 block tall cacti on SAND
  const seed = 424242;
  const world = new VoxelWorld(seed, null as never, null as never, null as never, null as never);
  let desertCx = 0;
  let desertCz = 0;
  let foundDesert = false;
  for (let rad = 80; rad <= 360 && !foundDesert; rad += 16) {
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const tx = Math.round(Math.cos(ang) * rad);
      const tz = Math.round(Math.sin(ang) * rad);
      if (getBiomeBlend(tx, tz, seed) > 0.68 && getOceanBlend(tx, tz, seed) < 0.14) {
        desertCx = Math.floor(tx / 16);
        desertCz = Math.floor(tz / 16);
        foundDesert = true;
        break;
      }
    }
  }
  assert.ok(foundDesert, 'Expected to locate a desert biome chunk');

  const cactusBases: Array<{ x: number; y: number; z: number; h: number }> = [];
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const cx = desertCx + dx;
      const cz = desertCz + dz;
      world.generateChunkData(cx, cz);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const wx = cx * 16 + lx;
          const wz = cz * 16 + lz;
          for (let y = WATER_LEVEL + 1; y < CHUNK_HEIGHT - 1; y++) {
            if (world.getBlock(wx, y, wz) === BLOCK_IDS.CACTUS && world.getBlock(wx, y - 1, wz) !== BLOCK_IDS.CACTUS) {
              assert.equal(world.getBlock(wx, y - 1, wz), BLOCK_IDS.SAND);
              let h = 1;
              while (world.getBlock(wx, y + h, wz) === BLOCK_IDS.CACTUS) h++;
              assert.ok(h >= 1 && h <= 3, `Expected cactus height 1..3, got ${h}`);
              // Never spawn directly adjacent to another cactus horizontally
              assert.notEqual(world.getBlock(wx + 1, y, wz), BLOCK_IDS.CACTUS);
              assert.notEqual(world.getBlock(wx - 1, y, wz), BLOCK_IDS.CACTUS);
              assert.notEqual(world.getBlock(wx, y, wz + 1), BLOCK_IDS.CACTUS);
              assert.notEqual(world.getBlock(wx, y, wz - 1), BLOCK_IDS.CACTUS);
              cactusBases.push({ x: wx, y, z: wz, h });
            }
          }
        }
      }
    }
  }

  assert.ok(cactusBases.length >= 2, `Expected multiple desert cacti, found ${cactusBases.length}`);

  // Breaking supporting sand below cactus clears all stacked cactus blocks above
  const sampleCactus = cactusBases.find((c) => c.h >= 2) ?? cactusBases[0];
  world.setBlock(sampleCactus.x, sampleCactus.y - 1, sampleCactus.z, BLOCK_IDS.AIR, true, false);
  for (let dy = 0; dy < sampleCactus.h; dy++) {
    assert.equal(world.getBlock(sampleCactus.x, sampleCactus.y + dy, sampleCactus.z), BLOCK_IDS.AIR);
  }
});

test('snow layers have valid block/item/tile metadata, fractional AABB heights, growth, melting, and world persistence', async () => {
  const { VoxelWorld } = await import('./world');
  const snowDef = BLOCKS[BLOCK_IDS.SNOW_LAYER];
  assert.ok(snowDef);
  assert.equal(snowDef.key, 'snow_layer');
  assert.equal(snowDef.solid, true);
  assert.equal(snowDef.transparent, true);
  assert.equal(snowDef.materialClass, 'snow');
  assert.equal(TILE_INDEX.SNOW, 36);
  assert.equal(ITEMS.snow_layer.blockId, BLOCK_IDS.SNOW_LAYER);
  assert.equal(getBlockDrop(BLOCK_IDS.SNOW_LAYER, null), 'snow_layer');
  assert.equal(getBlockName(BLOCK_IDS.SNOW_LAYER, 'de'), 'Schneeschicht');
  assert.equal(getBlockName(BLOCK_IDS.SNOW_LAYER, 'en'), 'Snow Layer');
  assert.equal(PLACEABLE_BLOCK_IDS.length, 9);

  // Shovels clear snow layers noticeably faster than bare hand
  assert.ok(getMiningDuration(BLOCK_IDS.SNOW_LAYER, 'shovel', false) < getMiningDuration(BLOCK_IDS.SNOW_LAYER, null, false) * 0.4);

  // Fractional height curve (1/8 to 8/8)
  assert.equal(SNOW_MAX_LAYERS, 8);
  assert.equal(SNOW_NATURAL_MAX_LAYERS, 6);
  assert.equal(getSnowLayerHeight(1), 0.125);
  assert.equal(getSnowLayerHeight(4), 0.5);
  assert.equal(getSnowLayerHeight(8), 1.0);

  // Accumulation eligibility: meadows/stone/sand(coast) yes, hot desert sand/water/cactus no
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.GRASS_BLOCK, 0.1), true);
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.SAND, 0.2), true);
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.SAND, 0.9), false);
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.WATER, 0.0), false);
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.CACTUS, 0.0), false);
  assert.equal(isSnowLayerSupportedOn(BLOCK_IDS.GRASS_BLOCK), true);
  assert.equal(isSnowLayerSupportedOn(BLOCK_IDS.AIR), false);
  assert.equal(isSnowLayerSupportedOn(BLOCK_IDS.WATER), false);

  // Growth steps 0 -> 1 -> ... -> SNOW_NATURAL_MAX_LAYERS (6), then caps
  let bid: number = BLOCK_IDS.AIR;
  let layers = 0;
  for (let i = 1; i <= SNOW_NATURAL_MAX_LAYERS; i++) {
    const g = stepSnowLayerGrowth(bid, layers, BLOCK_IDS.GRASS_BLOCK, 0.1);
    assert.equal(g.changed, true);
    assert.equal(g.nextBlockId, BLOCK_IDS.SNOW_LAYER);
    assert.equal(g.nextLayers, i);
    bid = g.nextBlockId;
    layers = g.nextLayers;
  }
  const capped = stepSnowLayerGrowth(bid, layers, BLOCK_IDS.GRASS_BLOCK, 0.1);
  assert.equal(capped.changed, false);
  assert.equal(capped.nextLayers, SNOW_NATURAL_MAX_LAYERS);

  // Melting steps down cleanly 3 -> 2 -> 1 -> AIR
  const m1 = stepSnowLayerMelt(BLOCK_IDS.SNOW_LAYER, 3);
  assert.equal(m1.changed, true);
  assert.equal(m1.nextBlockId, BLOCK_IDS.SNOW_LAYER);
  assert.equal(m1.nextLayers, 2);
  const mLast = stepSnowLayerMelt(BLOCK_IDS.SNOW_LAYER, 1);
  assert.equal(mLast.changed, true);
  assert.equal(mLast.nextBlockId, BLOCK_IDS.AIR);
  assert.equal(mLast.nextLayers, 0);

  // Fractional AABB overlap respects layer thickness (2 layers = 0.25m)
  assert.equal(doesPlayerAabbOverlapBlock(10.5, 27.24, 10.5, 0.32, 1.8, 10, 27, 10, BLOCK_IDS.SNOW_LAYER, 0, 2), true);
  assert.equal(doesPlayerAabbOverlapBlock(10.5, 27.26, 10.5, 0.32, 1.8, 10, 27, 10, BLOCK_IDS.SNOW_LAYER, 0, 2), false);

  // VoxelWorld deposits snow at surface, increments layers, supports breaking below, and round-trips export/load
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  // Clear a known flat sky-exposed spot at (2, *, 2)
  const groundTop = Math.floor(world.getSurfaceY(2.5, 2.5) - 0.01);
  if (world.getBlock(2, groundTop + 1, 2) !== BLOCK_IDS.AIR) {
    world.setBlock(2, groundTop + 1, 2, BLOCK_IDS.AIR, true, false);
  }
  const baseId = world.getBlock(2, groundTop, 2);
  if (baseId === BLOCK_IDS.AIR || baseId === BLOCK_IDS.WATER) {
    world.setBlock(2, groundTop, 2, BLOCK_IDS.GRASS_BLOCK, true, false);
  }
  assert.equal(world.depositSnowAt(2, 2), true);
  assert.equal(world.getBlock(2, groundTop + 1, 2), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(2, groundTop + 1, 2), 1);
  assert.ok(Math.abs(world.getSurfaceY(2.5, 2.5) - (groundTop + 1 + 0.125)) < 1e-6);

  assert.equal(world.depositSnowAt(2, 2), true);
  assert.equal(world.getSnowLayers(2, groundTop + 1, 2), 2);
  assert.ok(Math.abs(world.getSurfaceY(2.5, 2.5) - (groundTop + 1 + 0.25)) < 1e-6);

  // Export & reload preserves snow layer depth
  const exportedLayers = world.exportSnowLayers();
  const world2 = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  world2.loadDiffs(world.exportDiffs());
  world2.loadSnowLayers(exportedLayers);
  world2.generateChunkData(0, 0);
  assert.equal(world2.getBlock(2, groundTop + 1, 2), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world2.getSnowLayers(2, groundTop + 1, 2), 2);

  // Breaking supporting block underneath clears snow layer cleanly
  world2.setBlock(2, groundTop, 2, BLOCK_IDS.AIR, true, false);
  assert.equal(world2.getBlock(2, groundTop + 1, 2), BLOCK_IDS.AIR);
  assert.equal(world2.getSnowLayers(2, groundTop + 1, 2), 0);
});

test('realistic held-to-eat state machine requires sustained hold, triggers chewing bites, and resets on cancel', () => {
  assert.ok(EAT_DURATION_SEC >= 1.2 && EAT_DURATION_SEC <= 2.5);
  assert.ok(EAT_BITE_INTERVAL_SEC > 0.15 && EAT_BITE_INTERVAL_SEC < EAT_DURATION_SEC);

  assert.equal(isEdibleNow('cooked_beef', 12, false), true);
  assert.equal(isEdibleNow('cooked_beef', 20, false), false);
  assert.equal(isEdibleNow('cooked_beef', 20, true), true);
  assert.equal(isEdibleNow('golden_apple', 20, false), true); // healRestore allows eating at full hunger
  assert.equal(isEdibleNow('stone', 10, false), false);
  assert.equal(isEdibleNow(null, 10, false), false);

  let state = { progress: 0, biteTimer: 0 };
  let bites = 0;
  let completed = false;

  // Brief click (0.2s) does NOT complete eating
  for (let i = 0; i < 4; i++) {
    const res = stepEatingProgress(state, true, 0.05);
    state = { progress: res.progress, biteTimer: res.biteTimer };
    if (res.biteTriggered) bites++;
    if (res.completed) completed = true;
  }
  assert.equal(completed, false);
  assert.ok(state.progress > 0 && state.progress < 0.25);
  assert.ok(bites >= 1);

  // Releasing RMB cancels progress cleanly
  const cancelled = stepEatingProgress(state, false, 0.05);
  assert.equal(cancelled.progress, 0);
  assert.equal(cancelled.biteTimer, 0);
  assert.equal(cancelled.completed, false);

  // Holding full duration completes eating cleanly and fires multiple chew bites
  state = { progress: 0, biteTimer: 0 };
  bites = 0;
  for (let i = 0; i < 40; i++) {
    const res = stepEatingProgress(state, true, 0.05);
    state = { progress: res.progress, biteTimer: res.biteTimer };
    if (res.biteTriggered) bites++;
    if (res.completed) {
      completed = true;
      break;
    }
  }
  assert.equal(completed, true);
  assert.equal(state.progress, 0);
  assert.ok(bites >= 4, `Expected multiple chew bites over ${EAT_DURATION_SEC}s, got ${bites}`);
});

test('sun direction wraps seamlessly across midnight 0.999 -> 0.001 with zero sudden jumps', () => {
  const beforeMidnight = computeSunDirection(0.999);
  const afterMidnight = computeSunDirection(0.001);
  const distMidnight = Math.hypot(
    beforeMidnight.x - afterMidnight.x,
    beforeMidnight.y - afterMidnight.y,
    beforeMidnight.z - afterMidnight.z
  );
  assert.ok(distMidnight < 0.02, `Sun direction jumped at midnight wraparound: ${distMidnight}`);

  // Also continuous across 0.249 -> 0.251 (sunrise) and 0.749 -> 0.751 (sunset)
  const preSet = computeSunDirection(0.749);
  const postSet = computeSunDirection(0.751);
  assert.ok(Math.hypot(preSet.x - postSet.x, preSet.y - postSet.y, preSet.z - postSet.z) < 0.02);
});

test('weather intensity levels 1..10 scale monotonically from weakest (1) to strongest (10)', () => {
  assert.equal(clampWeatherIntensity(0), 1);
  assert.equal(clampWeatherIntensity(-5), 1);
  assert.equal(clampWeatherIntensity(15), 10);
  assert.equal(clampWeatherIntensity(4.6), 5);
  assert.equal(clampWeatherIntensity(Number.NaN), DEFAULT_WEATHER_INTENSITY);

  let prevFactor = 0;
  for (let lv = 1; lv <= 10; lv++) {
    const f = getWeatherIntensityFactor(lv);
    assert.ok(f > prevFactor && f <= 1.0001, `Intensity factor must strictly increase at ${lv}`);
    prevFactor = f;
  }

  for (const wId of ['rain', 'snow', 'hail', 'thunderstorm', 'windy'] as const) {
    const base = WEATHER_DEFS[wId];
    const weak = scaleWeatherParamsByIntensity(base, 1);
    const mid = scaleWeatherParamsByIntensity(base, 5);
    const strong = scaleWeatherParamsByIntensity(base, 10);

    assert.ok(weak.windSpeed < mid.windSpeed && mid.windSpeed < strong.windSpeed);
    assert.ok(weak.cloudDensity <= mid.cloudDensity && mid.cloudDensity <= strong.cloudDensity);
    assert.ok(weak.lightMultiplier >= mid.lightMultiplier && mid.lightMultiplier >= strong.lightMultiplier);
    if (base.precipIntensity > 0) {
      assert.ok(weak.precipIntensity > 0 && weak.precipIntensity < mid.precipIntensity && mid.precipIntensity < strong.precipIntensity);
    }
    if (base.snowTarget > 0) {
      assert.ok(weak.snowTarget < mid.snowTarget && mid.snowTarget < strong.snowTarget);
    }
  }

  for (const wId of Object.keys(WEATHER_DEFS) as Array<keyof typeof WEATHER_DEFS>) {
    const picked = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const p = pickWeatherIntensity(wId, () => i / 20);
      assert.ok(Number.isInteger(p) && p >= 1 && p <= 10, `Invalid intensity ${p} for ${wId}`);
      if (wId === 'thunderstorm') assert.ok(p >= 6 && p <= 10);
      else if (wId === 'sunny' || wId === 'partly_cloudy') assert.ok(p >= 1 && p <= 8);
      else assert.ok(p >= 2 && p <= 10);
      picked.add(p);
    }
    assert.ok(picked.size > 1, `pickWeatherIntensity must vary randomly for ${wId}`);
  }
});

test('snow accumulates and melts both on tree canopies and on terrain beneath trees, while opaque roofs block snow', async () => {
  const { VoxelWorld } = await import('./world');
  const world = new VoxelWorld(777777, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);

  // Column (6, *, 6): synthetic open tree canopy above grassy ground
  const bx = 6;
  const bz = 6;
  const groundY = WATER_LEVEL + 24;
  for (let y = groundY + 1; y < CHUNK_HEIGHT - 1; y++) {
    world.setBlock(bx, y, bz, BLOCK_IDS.AIR, true, false);
  }
  world.setBlock(bx, groundY, bz, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(bx, groundY + 4, bz, BLOCK_IDS.LEAVES, true, false); // Leaf canopy at y=30

  // Deposit snow twice -> canopy tops get snow (<=2 layers) AND ground underneath gets snow layer
  assert.equal(world.depositSnowAt(bx, bz), true);
  assert.equal(world.getBlock(bx, groundY + 5, bz), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(bx, groundY + 5, bz), 1);
  assert.equal(world.getBlock(bx, groundY + 1, bz), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(bx, groundY + 1, bz), 1);

  assert.equal(world.depositSnowAt(bx, bz), true);
  assert.equal(world.depositSnowAt(bx, bz), true);
  // Leaves cap gently at 2 layers while ground under tree grows up to 3 layers
  assert.equal(world.getSnowLayers(bx, groundY + 5, bz), 2);
  assert.equal(world.getSnowLayers(bx, groundY + 1, bz), 3);

  // Column (7, *, 6): opaque stone roof at y=30 keeps ground cave interior dry & snow-free
  const rx = 7;
  for (let y = groundY + 1; y < CHUNK_HEIGHT - 1; y++) {
    world.setBlock(rx, y, bz, BLOCK_IDS.AIR, true, false);
  }
  world.setBlock(rx, groundY, bz, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(rx, groundY + 4, bz, BLOCK_IDS.STONE, true, false);
  assert.equal(world.depositSnowAt(rx, bz), true);
  assert.equal(world.getBlock(rx, groundY + 5, bz), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getBlock(rx, groundY + 1, bz), BLOCK_IDS.AIR);

  // seedSnowAround also seeds snow under trees cleanly
  const cx = 8;
  for (let y = groundY + 1; y <= groundY + 12; y++) {
    world.setBlock(cx, y, bz, BLOCK_IDS.AIR, true, false);
  }
  world.setBlock(cx, groundY, bz, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(cx, groundY + 4, bz, BLOCK_IDS.LEAVES, true, false);
  world.seedSnowAround(cx, bz, 3, 4);
  assert.equal(world.getBlock(cx, groundY + 1, bz), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(cx, groundY + 1, bz), 3);
  assert.equal(world.getSnowLayers(cx, groundY + 5, bz), 2);
});

test('inventory aggregation, craft-grid return, and armor damage reduction percent helpers work reliably', () => {
  let inv = createInitialInventory();
  inv[0] = { itemId: 'planks', count: 5 };
  inv[12] = { itemId: 'planks', count: 3 };
  inv[13] = { itemId: 'sticks', count: 2 };
  const counts = countInventoryItems(inv);
  assert.equal(counts.planks, 8);
  assert.equal(counts.sticks, 2);

  // Returning craft grid items restores stackable counts and leaves grid empty when space exists
  const grid = [
    { itemId: 'planks', count: 2 },
    null,
    { itemId: 'sticks', count: 4 },
    null,
  ];
  const returned = returnGridItemsToInventory(inv, grid);
  assert.equal(returned.returnedAny, true);
  assert.deepEqual(returned.grid, [null, null, null, null]);
  assert.equal(countInventoryItems(returned.slots).planks, 10);
  assert.equal(countInventoryItems(returned.slots).sticks, 6);

  // When inventory is full of non-stackables, unreturnable grid items remain safely in grid
  const fullInv = createInitialInventory().map(() => ({ itemId: 'wooden_pickaxe', count: 1, durability: 60 }));
  const blocked = returnGridItemsToInventory(fullInv, [{ itemId: 'stone', count: 3 }, null]);
  assert.equal(blocked.returnedAny, false);
  assert.equal(blocked.grid[0]?.count, 3);

  // Damage reduction percentage matches applyArmorDamageReduction formula (4% per point, capped at 80% for Diamond Armor)
  assert.equal(computeArmorDamageReductionPercent(0), 0);
  assert.equal(computeArmorDamageReductionPercent(5), 20);
  assert.equal(computeArmorDamageReductionPercent(10), 40);
  assert.equal(computeArmorDamageReductionPercent(14), 56);
  assert.equal(computeArmorDamageReductionPercent(18), 72);
  assert.equal(computeArmorDamageReductionPercent(20), 80);
});

test('flowers and land plants cannot be built on flowers, tall grass, air, or invalid surfaces', async () => {
  const { VoxelWorld } = await import('./world');

  assert.equal(isLandPlantSupportedOn(BLOCK_IDS.GRASS_BLOCK), true);
  assert.equal(isLandPlantSupportedOn(BLOCK_IDS.DIRT), true);
  for (const invalidBelow of [
    BLOCK_IDS.AIR,
    BLOCK_IDS.WATER,
    BLOCK_IDS.STONE,
    BLOCK_IDS.SAND,
    BLOCK_IDS.GRAVEL,
    BLOCK_IDS.WOOD,
    BLOCK_IDS.LEAVES,
    BLOCK_IDS.TALL_GRASS,
    BLOCK_IDS.CACTUS,
    BLOCK_IDS.SNOW_LAYER,
    BLOCK_IDS.SEAGRASS,
    BLOCK_IDS.CORAL_RED,
    ...FLOWER_BLOCK_IDS,
  ]) {
    assert.equal(
      isLandPlantSupportedOn(invalidBelow),
      false,
      `Expected block ${invalidBelow} not to support land plants`
    );
  }

  // Every flower variety and tall grass can be placed into AIR on grass/dirt, or replacing a single thin snow layer on grass/dirt
  for (const plantId of [...FLOWER_BLOCK_IDS, BLOCK_IDS.TALL_GRASS]) {
    assert.equal(canPlaceBlockAt(plantId, BLOCK_IDS.AIR, BLOCK_IDS.GRASS_BLOCK, false), true);
    assert.equal(canPlaceBlockAt(plantId, BLOCK_IDS.AIR, BLOCK_IDS.DIRT, false), true);
    assert.equal(canPlaceBlockAt(plantId, BLOCK_IDS.SNOW_LAYER, BLOCK_IDS.GRASS_BLOCK, true), true);
    assert.equal(canPlaceBlockAt(plantId, BLOCK_IDS.SNOW_LAYER, BLOCK_IDS.STONE, true), false);

    // Never place a flower/plant on top of any flower or tall grass or invalid block
    for (const targetBelow of [...FLOWER_BLOCK_IDS, BLOCK_IDS.TALL_GRASS, BLOCK_IDS.AIR, BLOCK_IDS.WATER, BLOCK_IDS.STONE, BLOCK_IDS.SNOW_LAYER]) {
      assert.equal(
        canPlaceBlockAt(plantId, BLOCK_IDS.AIR, targetBelow, false),
        false,
        `Expected plant ${plantId} not to be placeable above ${targetBelow}`
      );
    }

    // Never overwrite an existing flower, tall grass, or water block when placing a flower/plant
    for (const existingTarget of [...FLOWER_BLOCK_IDS, BLOCK_IDS.TALL_GRASS, BLOCK_IDS.WATER, BLOCK_IDS.STONE]) {
      assert.equal(
        canPlaceBlockAt(plantId, existingTarget, BLOCK_IDS.GRASS_BLOCK, false),
        false,
        `Expected plant ${plantId} not to overwrite ${existingTarget}`
      );
    }
  }

  // Waterlogged plants require water in target cell and solid seabed below
  assert.equal(isWaterLoggedPlantSupportedOn(BLOCK_IDS.SAND), true);
  assert.equal(isWaterLoggedPlantSupportedOn(BLOCK_IDS.GRAVEL), true);
  assert.equal(isWaterLoggedPlantSupportedOn(BLOCK_IDS.ROSE), false);
  for (const aquaticId of [BLOCK_IDS.SEAGRASS, BLOCK_IDS.CORAL_RED, BLOCK_IDS.CORAL_BLUE, BLOCK_IDS.CORAL_GOLD]) {
    assert.equal(isWaterLoggedPlant(aquaticId), true);
    assert.equal(canPlaceBlockAt(aquaticId, BLOCK_IDS.WATER, BLOCK_IDS.SAND, false), true);
    assert.equal(canPlaceBlockAt(aquaticId, BLOCK_IDS.AIR, BLOCK_IDS.SAND, false), false);
    assert.equal(canPlaceBlockAt(aquaticId, BLOCK_IDS.WATER, BLOCK_IDS.ROSE, false), false);
    assert.equal(canPlaceBlockAt(aquaticId, BLOCK_IDS.WATER, BLOCK_IDS.SEAGRASS, false), false);
  }

  // Replacing supporting block beneath a flower with a non-supporting block clears the flower cleanly
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  const bx = 4;
  const bz = 4;
  const groundY = 30;
  world.setBlock(bx, groundY, bz, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(bx, groundY + 1, bz, BLOCK_IDS.ROSE, true, true);
  assert.equal(world.getBlock(bx, groundY + 1, bz), BLOCK_IDS.ROSE);
  world.setBlock(bx, groundY, bz, BLOCK_IDS.STONE, true, false);
  assert.equal(world.getBlock(bx, groundY + 1, bz), BLOCK_IDS.AIR);
});

test('flint drops from gravel, bow and arrows craft in 3x3 Werkbank, and bow ballistics work reliably', () => {
  assert.ok(ITEMS.flint && ITEMS.arrow && ITEMS.bow);
  assert.equal(ITEMS.bow.toolKind, 'bow');
  assert.equal(ITEMS.bow.maxDurability, 160);

  // Bilingual DE/EN names & UI labels
  assert.equal(getItemName('bow', 'de'), 'Bogen');
  assert.equal(getItemName('bow', 'en'), 'Bow');
  assert.equal(getItemName('arrow', 'de'), 'Pfeil');
  assert.equal(getItemName('arrow', 'en'), 'Arrow');
  assert.equal(getItemName('flint', 'de'), 'Flint');
  assert.equal(getItemName('flint', 'en'), 'Flint');
  assert.ok(getUI('de').toastNoArrows.length > 0 && getUI('en').toastNoArrows.length > 0);

  // Gravel drops Flint deterministically based on RNG & gets boosted with Shovel
  assert.equal(getBlockDrop(BLOCK_IDS.GRAVEL, null, () => 0.1), 'flint');
  assert.equal(getBlockDrop(BLOCK_IDS.GRAVEL, null, () => 0.42), 'gravel');
  assert.equal(getBlockDrop(BLOCK_IDS.GRAVEL, 'shovel', () => 0.42), 'flint');
  assert.equal(getBlockDrop(BLOCK_IDS.GRAVEL, 'wooden_shovel', () => 0.48), 'flint');
  assert.equal(getBlockDrop(BLOCK_IDS.GRAVEL, 'shovel', () => 0.75), 'gravel');

  // Arrow recipe: Flint + Stick + Feather vertical -> 4x Arrow (3x3 table required)
  const arrowGrid = [
    null, { itemId: 'flint', count: 1 }, null,
    null, { itemId: 'sticks', count: 1 }, null,
    null, { itemId: 'feather', count: 1 }, null,
  ];
  const matchedArrow = matchCraftingRecipe(arrowGrid, 3);
  assert.equal(matchedArrow?.id, 'craft_arrow');
  const craftedArrow = craftFromGrid(arrowGrid, 3);
  assert.equal(craftedArrow.output?.itemId, 'arrow');
  assert.equal(craftedArrow.output?.count, 4);

  // Bow recipe: 3x Sticks + 3x String (normal and mirrored) -> 1x Bow
  const bowGrid = [
    null, { itemId: 'sticks', count: 1 }, { itemId: 'string', count: 1 },
    { itemId: 'sticks', count: 1 }, null, { itemId: 'string', count: 1 },
    null, { itemId: 'sticks', count: 1 }, { itemId: 'string', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(bowGrid, 3)?.id, 'craft_bow');

  const bowGridMirrored = [
    { itemId: 'string', count: 1 }, { itemId: 'sticks', count: 1 }, null,
    { itemId: 'string', count: 1 }, null, { itemId: 'sticks', count: 1 },
    { itemId: 'string', count: 1 }, { itemId: 'sticks', count: 1 }, null,
  ];
  assert.equal(matchCraftingRecipe(bowGridMirrored, 3)?.id, 'craft_bow');

  // Quick-craft bow & arrows, then consume arrows cleanly
  let slots = createInitialInventory();
  slots = addItemToInventory(slots, 'sticks', 4).slots;
  slots = addItemToInventory(slots, 'string', 3).slots;
  slots = addItemToInventory(slots, 'flint', 1).slots;
  slots = addItemToInventory(slots, 'feather', 1).slots;

  const bowRec = RECIPES.find((r) => r.id === 'craft_bow')!;
  const arrRec = RECIPES.find((r) => r.id === 'craft_arrow')!;
  const qBow = executeQuickCraft(slots, bowRec);
  assert.equal(qBow.crafted, true);
  const qArr = executeQuickCraft(qBow.slots, arrRec);
  assert.equal(qArr.crafted, true);
  assert.equal(countItemById(qArr.slots, 'arrow'), 4);

  const afterShot = consumeItemById(qArr.slots, 'arrow', 1);
  assert.equal(afterShot.consumed, true);
  assert.equal(countItemById(afterShot.slots, 'arrow'), 3);
  assert.equal(consumeItemById(afterShot.slots, 'arrow', 10).consumed, false);

  // Bow draw state machine & velocity/damage scaling
  let prog = 0;
  let ready = false;
  for (let i = 0; i < 11; i++) {
    const res = stepBowDraw(prog, true, true, BOW_FULL_DRAW_SEC / 10);
    prog = res.progress;
    ready = res.readyToFire;
  }
  assert.equal(prog, 1);
  assert.equal(ready, true);
  assert.equal(stepBowDraw(0.5, true, false, 0.1).progress, 0);

  const weakShot = computeBowShotParams(0.2);
  const fullShot = computeBowShotParams(1.0);
  assert.ok(fullShot.speed > weakShot.speed * 1.5);
  assert.ok(fullShot.damage >= 9.5 && fullShot.crit === true);
  assert.equal(weakShot.crit, false);

  // Arrow projectile kinematics: gravity pulls arrow downward; water slows horizontal velocity faster
  const airStep = stepArrowKinematics({ x: 0, y: 10, z: 0 }, { x: 25, y: 2, z: 0 }, 0.05, false);
  assert.ok(airStep.pos.x > 1.0 && airStep.vel.y < 2);
  const waterStep = stepArrowKinematics({ x: 0, y: 10, z: 0 }, { x: 25, y: 0, z: 0 }, 0.05, true);
  assert.ok(waterStep.vel.x < airStep.vel.x);

  // Sword bonus applies to skeletons too; night cap is moderated
  assert.ok(getMeleeDamage('sword', 'skeleton') > getMeleeDamage('wooden_sword', 'skeleton'));
  assert.ok(computeHostileNightCap(0.5, true, 1.0) <= 6);
  assert.ok(computeHostileNightCap(1.0, true, 1.0) <= 7);
  assert.equal(computeHostileNightCap(1.0, false, 1.0), 1);
});

test('hunger bar first drumstick fills completely after eating, saturation buffers drain, and drain is moderated', () => {
  // Regression test: previously hunger = 19.9997 right after eating caused i=0 drumstick to stay "half"
  assert.equal(getVitalIconState(20, 0, true), 'full');
  assert.equal(getVitalIconState(19.999, 0, true), 'full');
  assert.equal(getVitalIconState(19.6, 0, true), 'full');
  assert.equal(getVitalIconState(19.2, 0, true), 'half');
  assert.equal(getVitalIconState(18.0, 0, true), 'empty');
  assert.equal(getVitalIconState(18.0, 1, true), 'full');
  assert.equal(getVitalIconState(0, 9, true), 'empty');

  // Health bar (left-to-right) also fills cleanly at 19.99
  assert.equal(getVitalIconState(19.99, 9, false), 'full');
  assert.equal(getVitalIconState(19.0, 9, false), 'half');

  // Eating check aligns with rounded HUD state (20 = full, 19 = edible)
  assert.equal(isEdibleNow('cooked_beef', 19.95, false), false);
  assert.equal(isEdibleNow('cooked_beef', 19.2, false), true);

  // Moderated base hunger drain (< 0.01/sec -> >30 minutes to starve while idle)
  assert.ok(HUNGER_BASE_DRAIN_PER_SEC < 0.008);

  // Saturation absorbs hunger drain cleanly right after eating so hunger stays at 20
  const buffered = stepSurvivalVitals({
    health: 20,
    hunger: 20,
    saturation: 2.0,
    sprinting: true,
    jumping: false,
    dt: 5.0,
  });
  assert.equal(buffered.hunger, 20);
  assert.ok(buffered.saturation < 2.0 && buffered.saturation > 1.5);

  // Without saturation, hunger drains slowly
  const unbuffered = stepSurvivalVitals({
    health: 20,
    hunger: 20,
    saturation: 0,
    sprinting: false,
    jumping: false,
    dt: 10.0,
  });
  assert.ok(unbuffered.hunger > 19.9 && unbuffered.hunger < 20);
});

test('coal ore worldgen, coal fuel, torch crafting (2x2 & 3x3), and floor/wall torch support work reliably', async () => {
  const { VoxelWorld } = await import('./world');

  // Block & item definitions + DE/EN i18n
  assert.ok(BLOCKS[BLOCK_IDS.COAL_ORE] && BLOCKS[BLOCK_IDS.TORCH]);
  assert.ok(ITEMS.coal_ore && ITEMS.coal && ITEMS.torch);
  assert.equal(getItemName('coal_ore', 'de'), 'Kohleerz');
  assert.equal(getItemName('coal_ore', 'en'), 'Coal Ore');
  assert.equal(getItemName('coal', 'de'), 'Kohle');
  assert.equal(getItemName('coal', 'en'), 'Coal');
  assert.equal(getItemName('torch', 'de'), 'Fackel');
  assert.equal(getItemName('torch', 'en'), 'Torch');

  // Coal Ore requires pickaxe and drops coal; Coal burns as furnace fuel
  assert.equal(getBlockDrop(BLOCK_IDS.COAL_ORE, null), null);
  assert.equal(getBlockDrop(BLOCK_IDS.COAL_ORE, 'wooden_pickaxe'), 'coal');
  assert.equal(getBlockDrop(BLOCK_IDS.COAL_ORE, 'pickaxe'), 'coal');
  assert.equal(getBlockDrop(BLOCK_IDS.TORCH, null), 'torch');
  assert.equal(isValidFuel('coal'), true);

  // Both coal + sticks and charcoal + sticks craft 4x Torch in 2x2 inventory AND 3x3 crafting table
  const coalTorch2x2 = [
    { itemId: 'coal', count: 1 }, null,
    { itemId: 'sticks', count: 1 }, null,
  ];
  assert.equal(matchCraftingRecipe(coalTorch2x2, 2)?.id, 'craft_torch_coal');
  const craftedCoalTorch = craftFromGrid(coalTorch2x2, 2);
  assert.equal(craftedCoalTorch.output?.itemId, 'torch');
  assert.equal(craftedCoalTorch.output?.count, 4);

  const charcoalTorch2x2 = [
    null, { itemId: 'charcoal', count: 1 },
    null, { itemId: 'sticks', count: 1 },
  ];
  assert.equal(matchCraftingRecipe(charcoalTorch2x2, 2)?.id, 'craft_torch_charcoal');

  // Support rules & placement checks
  assert.equal(isTorchSupportedOn(BLOCK_IDS.STONE), true);
  assert.equal(isTorchSupportedOn(BLOCK_IDS.COAL_ORE), true);
  assert.equal(isTorchSupportedOn(BLOCK_IDS.TORCH), false);
  assert.equal(isTorchSupportedOn(BLOCK_IDS.LEAVES), false);
  assert.equal(isTorchSupportedOn(BLOCK_IDS.WATER), false);
  assert.equal(canPlaceBlockAt(BLOCK_IDS.TORCH, BLOCK_IDS.AIR, BLOCK_IDS.STONE), true);
  assert.equal(canPlaceBlockAt(BLOCK_IDS.TORCH, BLOCK_IDS.AIR, BLOCK_IDS.AIR), false);
  assert.equal(canSnowAccumulateOn(BLOCK_IDS.COAL_ORE), true);

  // Worldgen spawns Coal Ore veins underground + floor/wall torch cascading & persistence
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  let coalOreCount = 0;
  for (let cz = -1; cz <= 1; cz++) {
    for (let cx = -1; cx <= 1; cx++) {
      world.generateChunkData(cx, cz);
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          const wx = cx * 16 + lx;
          const wz = cz * 16 + lz;
          for (let y = 2; y < 56; y++) {
            if (world.getBlock(wx, y, wz) === BLOCK_IDS.COAL_ORE) coalOreCount++;
          }
        }
      }
    }
  }
  assert.ok(coalOreCount >= 40, `Expected underground Coal Ore veins, found only ${coalOreCount}`);

  // Floor torch & wall torch placement, tracking, export, and support-break cascade
  const bx = 4;
  const by = 45;
  const bz = 4;
  world.setBlock(bx, by, bz, BLOCK_IDS.STONE, true, true);
  world.setBlock(bx, by + 1, bz, BLOCK_IDS.AIR, true, false);
  world.setBlock(bx + 1, by, bz, BLOCK_IDS.AIR, true, false);

  world.blockMeta.set(`${bx},${by + 1},${bz}`, { facing: 'UP' });
  world.setBlock(bx, by + 1, bz, BLOCK_IDS.TORCH, true, true);
  world.blockMeta.set(`${bx + 1},${by},${bz}`, { facing: 'E' });
  world.setBlock(bx + 1, by, bz, BLOCK_IDS.TORCH, true, true);

  assert.equal(world.torchPositions.has(`${bx},${by + 1},${bz}`), true);
  assert.equal(world.torchPositions.has(`${bx + 1},${by},${bz}`), true);
  const exported = world.exportTorchFacings();
  assert.ok(exported.some(([k, f]) => k === `${bx + 1},${by},${bz}` && f === 'E'));

  // Breaking the supporting stone block cascades and removes both the floor torch above and the wall torch on +X
  world.setBlock(bx, by, bz, BLOCK_IDS.AIR, true, true);
  assert.equal(world.getBlock(bx, by + 1, bz), BLOCK_IDS.AIR);
  assert.equal(world.getBlock(bx + 1, by, bz), BLOCK_IDS.AIR);
  assert.equal(world.torchPositions.has(`${bx},${by + 1},${bz}`), false);
  assert.equal(world.torchPositions.has(`${bx + 1},${by},${bz}`), false);
});

test('multi-world manager supports seed parsing, create/edit/delete, persistence, and legacy save migration', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };

  // Deterministic numeric & text seed parsing
  assert.equal(parseWorldSeed('424242').seed, 424242);
  assert.equal(parseWorldSeed('-98765').seed, 98765);
  const textSeedA = parseWorldSeed('Dracheninsel');
  const textSeedB = parseWorldSeed('Dracheninsel');
  assert.equal(textSeedA.seed, textSeedB.seed);
  assert.equal(textSeedA.seedInput, 'Dracheninsel');
  assert.ok(textSeedA.seed > 0);
  assert.notEqual(textSeedA.seed, parseWorldSeed('Bergdorf').seed);

  // Create & save two worlds
  const w1 = createWorldRecord({ name: 'Meine Insel', seedInput: 'Dracheninsel', mode: 'survival' });
  const w2 = createWorldRecord({ name: 'Kreativ-Stadt', seedInput: '777123', mode: 'creative' });
  upsertWorldInStorage(w1, mockStorage);
  const afterCreate = upsertWorldInStorage(w2, mockStorage);
  assert.equal(afterCreate.length, 2);

  const loaded = loadWorldsFromStorage(mockStorage);
  assert.equal(loaded.length, 2);
  assert.ok(loaded.some((w) => w.name === 'Meine Insel' && w.seedInput === 'Dracheninsel' && w.mode === 'survival'));
  assert.ok(loaded.some((w) => w.name === 'Kreativ-Stadt' && w.seed === 777123 && w.mode === 'creative'));

  // Edit world name & mode (keeping seed immutable)
  const afterEdit = updateWorldMetadata(w1.id, { name: 'Drachenreich', mode: 'creative' }, mockStorage);
  const edited = afterEdit.find((w) => w.id === w1.id)!;
  assert.equal(edited.name, 'Drachenreich');
  assert.equal(edited.mode, 'creative');
  assert.equal(edited.seed, w1.seed);
  assert.equal(edited.seedInput, 'Dracheninsel');

  // Delete one world, then delete the last world
  const afterDeleteOne = deleteWorldFromStorage(w2.id, mockStorage);
  assert.equal(afterDeleteOne.length, 1);
  assert.equal(afterDeleteOne[0].id, w1.id);

  const afterDeleteAll = deleteWorldFromStorage(w1.id, mockStorage);
  assert.equal(afterDeleteAll.length, 0);

  // Legacy single-save migration into multi-world list
  store.clear();
  const legacySave: SaveGameData = {
    version: 1,
    savedAt: '2026-11-19T12:00:00.000Z',
    seed: 555333,
    mode: 'survival',
    player: { x: 2, y: 30, z: 2, yaw: 0, pitch: 0, health: 20, hunger: 20, flying: false },
    hotbarIndex: 0,
    inventory: createInitialInventory(),
    timeOfDay: 0.3,
    weather: { current: 'sunny', next: 'sunny', transition: 0, wetness: 0, snowAmount: 0 },
    settings: { ...DEFAULT_SETTINGS },
    chunkDiffs: [],
    playerProfile: createDefaultProfile(),
    directorStats: createDefaultDirectorStats(),
  };
  saveGameToStorage(legacySave, mockStorage);
  const migrated = loadWorldsFromStorage(mockStorage, 'de');
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].seed, 555333);
  assert.equal(migrated[0].mode, 'survival');
  assert.ok(migrated[0].save && migrated[0].save.seed === 555333);

  // DE & EN UI strings for world manager exist
  const de = getUI('de');
  const en = getUI('en');
  assert.equal(de.worldsMenuButton, 'Welten verwalten');
  assert.equal(en.worldsMenuButton, 'Manage Worlds');
  assert.ok(de.worldSeedLabel.length > 0 && en.worldSeedLabel.length > 0);
});

test('keybindings default to ControlLeft for sneak and ShiftLeft for sprint, support conflict swapping and persistence', () => {
  // User-requested defaults: STRG = Sneak, SHIFT = Sprint
  assert.equal(DEFAULT_KEY_BINDINGS.sneak, 'ControlLeft');
  assert.equal(DEFAULT_KEY_BINDINGS.sprint, 'ShiftLeft');
  assert.equal(formatKeyCode(DEFAULT_KEY_BINDINGS.sneak, 'de'), 'STRG');
  assert.equal(formatKeyCode(DEFAULT_KEY_BINDINGS.sneak, 'en'), 'Ctrl');
  assert.equal(formatKeyCode(DEFAULT_KEY_BINDINGS.sprint, 'de'), 'SHIFT');
  assert.equal(formatKeyCode(DEFAULT_KEY_BINDINGS.sprint, 'en'), 'Shift');
  assert.equal(formatKeyCode('Space', 'de'), 'Leertaste');

  // Modifier mirroring works when right side is unbound
  assert.equal(matchesAction('ControlLeft', 'sneak', DEFAULT_KEY_BINDINGS), true);
  assert.equal(matchesAction('ControlRight', 'sneak', DEFAULT_KEY_BINDINGS), true);
  assert.equal(matchesAction('ShiftLeft', 'sprint', DEFAULT_KEY_BINDINGS), true);
  assert.equal(matchesAction('ShiftRight', 'sprint', DEFAULT_KEY_BINDINGS), true);
  assert.equal(isActionHeldInSet(new Set(['ControlLeft']), 'sneak', DEFAULT_KEY_BINDINGS), true);
  assert.equal(isActionHeldInSet(new Set(['ShiftLeft']), 'sprint', DEFAULT_KEY_BINDINGS), true);

  // Escape is reserved and cannot be bound
  const escAttempt = rebindAction(DEFAULT_KEY_BINDINGS, 'jump', 'Escape');
  assert.equal(escAttempt.rejected, true);
  assert.equal(escAttempt.bindings.jump, 'Space');

  // Rebinding to an already-used key swaps cleanly so no action becomes unbound
  const swapped = rebindAction(DEFAULT_KEY_BINDINGS, 'sneak', 'ShiftLeft');
  assert.equal(swapped.rejected, false);
  assert.equal(swapped.swappedWith, 'sprint');
  assert.equal(swapped.bindings.sneak, 'ShiftLeft');
  assert.equal(swapped.bindings.sprint, 'ControlLeft');

  // Custom keybinding (e.g. KeyC for sneak) & normalization
  const custom = rebindAction(DEFAULT_KEY_BINDINGS, 'sneak', 'KeyC');
  assert.equal(custom.swappedWith, null);
  assert.equal(custom.bindings.sneak, 'KeyC');
  assert.equal(matchesAction('KeyC', 'sneak', custom.bindings), true);
  assert.equal(matchesAction('ControlLeft', 'sneak', custom.bindings), false);

  // Normalize fills missing actions with defaults
  const hydrated = normalizeKeyBindings({ inventory: 'Tab' });
  assert.equal(hydrated.inventory, 'Tab');
  assert.equal(hydrated.sneak, 'ControlLeft');
  assert.equal(hydrated.sprint, 'ShiftLeft');

  // Persist & reload via saveGlobalSettings / loadGlobalSettings
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  saveGlobalSettings({ ...DEFAULT_SETTINGS, keyBindings: custom.bindings }, mockStorage);
  const reloaded = loadGlobalSettings(mockStorage);
  assert.ok(reloaded);
  assert.equal(reloaded.keyBindings.sneak, 'KeyC');
  assert.equal(reloaded.keyBindings.sprint, 'ShiftLeft');
});

test('sneak edge guard stops player at block ledges, supports crouch-bridging overhang, and allows parallel edge sliding', () => {
  // Single elevated bridge strip: blocks at x in [0, 1], y = 20, z in [0, 2]
  const bridgeTop = (bx: number, by: number, bz: number): number | null => {
    if (by === 20 && bx >= 0 && bx <= 1 && bz >= 0 && bz <= 2) return 21.0;
    return null;
  };
  const radius = 0.32;

  // Standing in center of bridge (x=1.5, y=21.0, z=1.5) is supported
  assert.equal(hasSneakGroundSupport(1.5, 21.0, 1.5, radius, bridgeTop), true);

  // Moving far past the east ledge (+X beyond 2.0 + radius) must be clamped & blocked
  const eastMove = resolveSneakAxisMove({
    curX: 1.5,
    curY: 21.0,
    curZ: 1.5,
    targetX: 2.7,
    targetZ: 1.5,
    radius,
    sampleSolidTopY: bridgeTop,
  });
  assert.equal(eastMove.blocked, true);
  assert.ok(eastMove.x > 2.0, `Expected crouch overhang beyond x=2.0, got ${eastMove.x}`);
  assert.equal(hasSneakGroundSupport(eastMove.x, 21.0, 1.5, radius, bridgeTop), true);

  // Even while leaning over the east edge, sliding parallel along Z stays allowed until Z hits the north/south edge
  const parallelSlide = resolveSneakAxisMove({
    curX: eastMove.x,
    curY: 21.0,
    curZ: 1.5,
    targetX: eastMove.x,
    targetZ: 1.9,
    radius,
    sampleSolidTopY: bridgeTop,
  });
  assert.equal(parallelSlide.blocked, false);
  assert.ok(Math.abs(parallelSlide.z - 1.9) < 1e-6);

  // Pushing past the south ledge (+Z beyond 3.0 + radius) blocks cleanly
  const southBlock = resolveSneakAxisMove({
    curX: eastMove.x,
    curY: 21.0,
    curZ: 2.8,
    targetX: eastMove.x,
    targetZ: 3.7,
    radius,
    sampleSolidTopY: bridgeTop,
  });
  assert.equal(southBlock.blocked, true);
  assert.equal(hasSneakGroundSupport(eastMove.x, 21.0, southBlock.z, radius, bridgeTop), true);

  // Fractional snow layer support (e.g., 4 layers = 0.5m high at y=21 -> top at 21.5)
  const snowBridgeTop = (bx: number, by: number, bz: number): number | null => {
    if (by === 20 && bx === 0 && bz === 0) return 21.0;
    if (by === 21 && bx === 0 && bz === 0) return 21.5;
    return null;
  };
  assert.equal(hasSneakGroundSupport(0.5, 21.5, 0.5, radius, snowBridgeTop), true);
  const snowLedge = resolveSneakAxisMove({
    curX: 0.5,
    curY: 21.5,
    curZ: 0.5,
    targetX: 1.5,
    targetZ: 0.5,
    radius,
    sampleSolidTopY: snowBridgeTop,
  });
  assert.equal(snowLedge.blocked, true);
  assert.equal(hasSneakGroundSupport(snowLedge.x, 21.5, 0.5, radius, snowBridgeTop), true);

  // If already unsupported (mid-air edge case), edge guard does not freeze the player
  const airMove = resolveSneakAxisMove({
    curX: 10.5,
    curY: 25.0,
    curZ: 10.5,
    targetX: 11.0,
    targetZ: 10.5,
    radius,
    sampleSolidTopY: bridgeTop,
  });
  assert.equal(airMove.blocked, false);
  assert.equal(airMove.x, 11.0);
});

test('boats, mobs, world thumbnails, and JSON world export/import round-trip cleanly with quota fallback', () => {
  const store = new Map<string, string>();
  let quotaFailFirst = false;
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (k: string) => store.get(k) ?? null,
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k);
    },
    setItem: (k: string, v: string) => {
      if (quotaFailFirst && v.includes('data:image/jpeg;base64,')) {
        quotaFailFirst = false;
        throw new Error('QuotaExceededError');
      }
      store.set(k, v);
    },
  };

  const sampleThumb = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const boats: SavedBoat[] = [
    { x: 18.5, y: 24.1, z: 12.25, yaw: 1.57 },
    { x: -4.2, y: 24.0, z: 8.75, yaw: -0.5 },
  ];
  const mobs: SavedMob[] = [
    { kind: 'animal', species: 'cow', x: 6.5, y: 28, z: 4.5, yaw: 0.9, hp: 11, age: 84, playerFamiliarity: 0.45 },
    { kind: 'skeleton', species: 'skeleton', x: -12, y: 27, z: 9, yaw: 2.1, hp: 14, skeletonWeapon: 'bow' },
    {
      kind: 'turtle',
      species: 'turtle',
      x: 24,
      y: 25,
      z: 19,
      yaw: 0.2,
      hp: 16,
      homeBeach: [24, 25, 19],
      hasEggClutch: true,
    },
    { kind: 'bird', species: 'seagull', x: 15, y: 38, z: 10, yaw: 1.1, hp: 6 },
  ];

  const baseSave: SaveGameData = {
    version: 1,
    worldId: 'world_alpha',
    worldName: 'Nordküste',
    seedInput: 'NORD-2026',
    savedAt: '2026-11-18T12:00:00.000Z',
    seed: 123456,
    mode: 'survival',
    player: { x: 2.5, y: 29, z: -3.5, yaw: 0.4, pitch: -0.1, health: 18, hunger: 17, flying: false },
    hotbarIndex: 2,
    inventory: createInitialInventory(),
    armor: createInitialArmorSlots(),
    timeOfDay: 0.35,
    weather: { current: 'sunny', next: 'sunny', transition: 0, wetness: 0, snowAmount: 0 },
    settings: DEFAULT_SETTINGS,
    chunkDiffs: [['0,0', [[10, BLOCK_IDS.WOOD]]]],
    boats,
    mobs,
    playerProfile: createDefaultProfile(),
    directorStats: createDefaultDirectorStats(),
  };

  const record = createWorldRecord({
    id: 'world_alpha',
    name: 'Nordküste',
    seedInput: 'NORD-2026',
    mode: 'survival',
    thumbnail: sampleThumb,
    save: baseSave,
  });

  // Persist & reload from storage
  upsertWorldInStorage(record, mockStorage);
  const loaded = loadWorldsFromStorage(mockStorage, 'de');
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].thumbnail, sampleThumb);
  assert.equal(loaded[0].save?.boats?.length, 2);
  assert.equal(loaded[0].save?.boats?.[0].x, 18.5);
  assert.equal(loaded[0].save?.mobs?.length, 4);
  assert.equal(loaded[0].save?.mobs?.[1].skeletonWeapon, 'bow');
  assert.equal(loaded[0].save?.mobs?.[2].hasEggClutch, true);
  assert.deepEqual(loaded[0].save?.mobs?.[2].homeBeach, [24, 25, 19]);

  // JSON export -> import produces fresh world ID and preserves boats, mobs, diffs, and thumbnail
  const filename = buildWorldJsonFilename(loaded[0].name);
  assert.ok(filename.endsWith('.terralith.json'));
  const jsonText = serializeWorldToJson(loaded[0]);
  const imported = parseImportedWorldJson(jsonText, 'de');
  assert.equal(imported.ok, true);
  assert.ok(imported.world);
  assert.notEqual(imported.world.id, loaded[0].id);
  assert.equal(imported.world.name, 'Nordküste');
  assert.equal(imported.world.seed, loaded[0].seed);
  assert.equal(imported.world.thumbnail, sampleThumb);
  assert.equal(imported.world.save?.boats?.length, 2);
  assert.equal(imported.world.save?.mobs?.length, 4);

  // Invalid JSON is rejected cleanly
  assert.equal(parseImportedWorldJson('{bad json', 'en').ok, false);
  assert.equal(parseImportedWorldJson('{"hello":"world"}', 'en').ok, false);

  // QuotaExceededError fallback strips thumbnails so saving still succeeds
  quotaFailFirst = true;
  const afterQuota = upsertWorldInStorage(imported.world, mockStorage);
  assert.equal(afterQuota.length, 2);
});

test('chunkCore and VoxelWorld WebWorker pipeline generate, mesh, and discard stale worker results', async () => {
  const { generateChunkBlocks, buildChunkMeshBuffers } = await import('./chunkCore');
  const { VoxelWorld } = await import('./world');

  // Pure worker generation produces deterministic terrain & sky heights
  const genA = generateChunkBlocks(0, 0, 424242, []);
  const genB = generateChunkBlocks(0, 0, 424242, []);
  assert.equal(genA.blocks.length, 16 * CHUNK_HEIGHT * 16);
  assert.equal(genA.skyTop.length, 16 * 16);
  assert.deepEqual(genA.blocks, genB.blocks);

  // Mock worker pool that queues requests so we can drive async completions deterministically
  const pendingGen: Array<{ cx: number; cz: number; seed: number; diffs?: Array<[number, number]> }> = [];
  const pendingMesh: Array<{ input: import('./chunkCore').ChunkMeshInput; chunkVersion: number }> = [];
  let callbacks: import('./chunkWorkerClient').ChunkWorkerCallbacks = {
    onGenerated: () => {},
    onMeshed: () => {},
  };

  const mockPool: import('./chunkWorkerClient').ChunkWorkerPoolLike = {
    isActive: true,
    get totalInflight() {
      return pendingGen.length + pendingMesh.length;
    },
    setCallbacks(cb) {
      callbacks = cb;
    },
    submitGenerate(cx, cz, seed, diffs) {
      pendingGen.push({ cx, cz, seed, diffs });
      return true;
    },
    submitMesh(input, chunkVersion) {
      pendingMesh.push({ input, chunkVersion });
      return true;
    },
    dispose() {},
  };

  const fakeAtlas = { tileSize: 256, pad: 4, gridCols: 6, atlasPx: 1584 } as never;
  const world = new VoxelWorld(424242, fakeAtlas, null as never, null as never, null as never, mockPool);
  assert.equal(world.isWorkerEnabled, true);

  // Stream around (0, 0) with radius 1 -> schedules async worker generation
  world.updateStreaming(0.5, 0.5, 1, 20);
  assert.ok(pendingGen.length > 0, 'Expected worker generate requests to be queued');

  let jobId = 1;
  // Complete all queued generation jobs
  while (pendingGen.length > 0) {
    const req = pendingGen.shift()!;
    const res = generateChunkBlocks(req.cx, req.cz, req.seed, req.diffs);
    callbacks.onGenerated({
      type: 'generated',
      jobId: jobId++,
      cx: req.cx,
      cz: req.cz,
      seed: req.seed,
      blocks: res.blocks,
      skyTop: res.skyTop,
      generatedChests: res.generatedChests,
    });
  }

  // Next streaming tick queues off-thread mesh builds
  world.updateStreaming(0.5, 0.5, 1, 20);
  assert.ok(pendingMesh.length > 0, 'Expected worker mesh requests to be queued');

  // Take first mesh request, mutate its chunk before worker responds -> stale response must be ignored!
  const staleJob = pendingMesh.shift()!;
  const staleRes = buildChunkMeshBuffers(staleJob.input);
  const wx = staleJob.input.cx * 16 + 4;
  const wz = staleJob.input.cz * 16 + 4;
  world.setBlock(wx, 45, wz, BLOCK_IDS.STONE, true, false);
  const chunk = world.getChunk(staleJob.input.cx, staleJob.input.cz)!;
  const versionAfterEdit = chunk.version;
  assert.ok(versionAfterEdit > staleJob.chunkVersion);

  // Deliver stale mesh result -> chunk stays dirty because version is outdated
  callbacks.onMeshed({
    type: 'meshed',
    jobId: jobId++,
    cx: staleJob.input.cx,
    cz: staleJob.input.cz,
    chunkVersion: staleJob.chunkVersion,
    result: staleRes,
  });
  assert.equal(chunk.dirty, true);

  // Complete a fresh mesh request cleanly
  const freshJob = pendingMesh.shift();
  assert.ok(freshJob, 'Expected another queued chunk mesh job');
  const freshRes = buildChunkMeshBuffers(freshJob.input);
  assert.ok(freshRes.opaque && freshRes.opaque.pos.length > 0, 'Expected non-empty terrain geometry buffers');
  callbacks.onMeshed({
    type: 'meshed',
    jobId: jobId++,
    cx: freshJob.input.cx,
    cz: freshJob.input.cz,
    chunkVersion: freshJob.chunkVersion,
    result: freshRes,
  });
  const freshChunk = world.getChunk(freshJob.input.cx, freshJob.input.cz)!;
  assert.equal(freshChunk.dirty, false);
  assert.ok(freshChunk.opaqueMesh !== null);
});

test('computeAnimalWaterMotion stabilizes buoyancy, swims actively, and preserves water knockback', () => {
  // 1. Knockback preservation: hitting an animal in water pushes it clearly across the water
  let velX = 6.8;
  let velY = 2.4;
  let velZ = 0;
  let posX = 0;
  let posY = WATER_LEVEL + 0.35;
  let kbTimer = 0.52;
  for (let i = 0; i < 15; i++) {
    const step = computeAnimalWaterMotion({
      posY,
      waterSurfaceY: WATER_LEVEL + 0.88,
      velX,
      velY,
      velZ,
      desiredVx: -1.5,
      desiredVz: 0,
      knockbackTimer: kbTimer,
      dt: 0.033,
    });
    velX = step.velX;
    velY = step.velY;
    velZ = step.velZ;
    kbTimer = step.knockbackTimer;
    posX += velX * 0.033;
    posY += velY * 0.033;
  }
  assert.ok(posX > 1.4, `Expected visible water knockback travel > 1.4m, got ${posX.toFixed(2)}m`);
  assert.ok(kbTimer < 0.05, `Expected knockback timer to decay smoothly, got ${kbTimer}`);

  // 2. Active swimming & damped buoyancy: after knockback ends, animal converges to swim speed & steady float height
  for (let i = 0; i < 60; i++) {
    const step = computeAnimalWaterMotion({
      posY,
      waterSurfaceY: WATER_LEVEL + 0.88,
      velX,
      velY,
      velZ,
      desiredVx: 0,
      desiredVz: 2.0,
      knockbackTimer: 0,
      submergeOffset: 0.44,
      dt: 0.033,
    });
    velX = step.velX;
    velY = step.velY;
    velZ = step.velZ;
    posY += velY * 0.033;
  }
  assert.ok(velZ > 1.85, `Expected animal to actively swim toward desiredVz=2.0, got ${velZ.toFixed(2)}`);
  assert.ok(
    Math.abs(posY - (WATER_LEVEL + 0.44)) < 0.08,
    `Expected damped buoyancy near waterline ${WATER_LEVEL + 0.44}, got ${posY.toFixed(3)}`
  );
  assert.ok(Math.abs(velY) < 0.25, `Expected no violent vertical splashing/bobbing, got velY=${velY.toFixed(3)}`);
});

test('snow covers flowers and tall grass, accumulates uniformly across distant loaded chunks, and restores plants on melt', async () => {
  // Verify Bayer sweep permutation visits every 0..255 column exactly once
  assert.equal(SNOW_SWEEP_ORDER.length, 256);
  const seenCols = new Set<number>(SNOW_SWEEP_ORDER);
  assert.equal(seenCols.size, 256);

  // Pure rule: snow can land on TALL_GRASS and flowers
  const grassStep = stepSnowLayerGrowth(BLOCK_IDS.TALL_GRASS, 0, BLOCK_IDS.GRASS_BLOCK, 0);
  assert.equal(grassStep.changed, true);
  assert.equal(grassStep.nextBlockId, BLOCK_IDS.SNOW_LAYER);
  assert.equal(grassStep.nextLayers, 1);

  const roseStep = stepSnowLayerGrowth(BLOCK_IDS.ROSE, 0, BLOCK_IDS.GRASS_BLOCK, 0);
  assert.equal(roseStep.changed, true);
  assert.equal(roseStep.nextBlockId, BLOCK_IDS.SNOW_LAYER);
  assert.equal(roseStep.nextLayers, 1);

  // World-wide uniform accumulation across both near chunk (0,0) and distant chunk (4,4) (64+ blocks away!)
  const { VoxelWorld } = await import('./world');
  const world = new VoxelWorld(424242, null as never, null as never, null as never, null as never);
  world.generateChunkData(0, 0);
  world.generateChunkData(4, 4);

  // Place tall grass and flower in open sky in chunk (0,0) and flat grass in distant chunk (4,4)
  const testY = WATER_LEVEL + 28;
  for (let y = testY + 1; y < CHUNK_HEIGHT - 1; y++) {
    world.setBlock(4, y, 4, BLOCK_IDS.AIR, true, false);
    world.setBlock(5, y, 4, BLOCK_IDS.AIR, true, false);
    world.setBlock(68, y, 68, BLOCK_IDS.AIR, true, false);
    world.setBlock(69, y, 68, BLOCK_IDS.AIR, true, false);
  }
  world.setBlock(4, testY, 4, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(4, testY + 1, 4, BLOCK_IDS.TALL_GRASS, true, false);
  world.setBlock(5, testY, 4, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(5, testY + 1, 4, BLOCK_IDS.ROSE, true, false);
  world.setBlock(68, testY, 68, BLOCK_IDS.GRASS_BLOCK, true, false);
  world.setBlock(69, testY, 68, BLOCK_IDS.GRASS_BLOCK, true, false);

  // Sweep 256 columns (1 complete uniform pass) with player at (0, 0)
  for (let i = 0; i < 32; i++) {
    world.stepSnowAccumulation(0, 0, 8);
  }

  // Both near plants AND distant chunk (68, 68) must have exactly layer 1 snow!
  assert.equal(world.getBlock(4, testY + 1, 4), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(4, testY + 1, 4), 1);
  assert.equal(world.getBlock(5, testY + 1, 4), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(5, testY + 1, 4), 1);
  assert.equal(world.getBlock(68, testY + 1, 68), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(68, testY + 1, 68), 1);
  assert.equal(world.getBlock(69, testY + 1, 68), BLOCK_IDS.SNOW_LAYER);
  assert.equal(world.getSnowLayers(69, testY + 1, 68), 1);

  // Melting 1 full sweep restores the buried TALL_GRASS and ROSE underneath cleanly!
  for (let i = 0; i < 32; i++) {
    world.stepSnowMelting(0, 0, 8);
  }
  assert.equal(world.getBlock(4, testY + 1, 4), BLOCK_IDS.TALL_GRASS);
  assert.equal(world.getBlock(5, testY + 1, 4), BLOCK_IDS.ROSE);
  assert.equal(world.getBlock(68, testY + 1, 68), BLOCK_IDS.AIR);
});

test('treasure map cartographic projection bounds, clamping, and compass heading alignment are accurate', async () => {
  const {
    computeTreasureMapBounds,
    projectWorldToMapUv,
    playerYawToMapRotationRad,
  } = await import('./treasureMap');

  const bounds = computeTreasureMapBounds(120, -84, 224);
  assert.equal(bounds.maxX - bounds.minX, 224);
  assert.equal(bounds.maxZ - bounds.minZ, 224);

  // Target X sits comfortably inside the inner map area
  const tProj = projectWorldToMapUv(120.5, -83.5, bounds);
  assert.equal(tProj.outOfBounds, false);
  assert.ok(tProj.u > 0.2 && tProj.u < 0.8, `Expected target U inside map, got ${tProj.u}`);
  assert.ok(tProj.v > 0.2 && tProj.v < 0.8, `Expected target V inside map, got ${tProj.v}`);

  // Player far outside map bounds gets flagged and clamped cleanly to the chart border
  const farProj = projectWorldToMapUv(bounds.maxX + 400, bounds.minZ - 300, bounds);
  assert.equal(farProj.outOfBounds, true);
  assert.ok(farProj.clampedU >= 0.9 && farProj.clampedU <= 0.96);
  assert.ok(farProj.clampedV >= 0.04 && farProj.clampedV <= 0.1);

  // Cardinal compass headings match North-up map coordinates
  assert.equal(playerYawToMapRotationRad(0), 0); // Facing North (-Z) -> Up
  assert.ok(Math.abs(playerYawToMapRotationRad(-Math.PI / 2) - Math.PI / 2) < 1e-6); // Facing East (+X) -> Right
  assert.ok(Math.abs(playerYawToMapRotationRad(Math.PI / 2) + Math.PI / 2) < 1e-6); // Facing West (-X) -> Left
});

test('Shift+Click quick transfers work cleanly across hotbar, backpack, crafting grid, chest, and furnace', () => {
  // 1. canStackSlots prevents merging tools or treasure maps while allowing normal stacks
  assert.equal(canStackSlots(createSlotItem('wood', 10), createSlotItem('wood', 5)), true);
  assert.equal(canStackSlots(createSlotItem('pickaxe', 1, 80), createSlotItem('pickaxe', 1, 80)), false);
  assert.equal(
    canStackSlots(
      createSlotItem('treasure_map', 1, undefined, { x: 10, z: 20 }),
      createSlotItem('treasure_map', 1, undefined, { x: 10, z: 20 })
    ),
    false
  );

  // 2. Crafting grid -> player inventory quick transfer (with partial stack merge)
  let player = createInitialInventory();
  player[0] = createSlotItem('planks', 60);
  const grid = [createSlotItem('planks', 10), null, null, null];
  const fromCraft = quickTransferCraftGridSlot(grid, player, 0);
  assert.equal(fromCraft.moved, true);
  assert.equal(fromCraft.craftGrid[0], null);
  assert.equal(fromCraft.playerSlots[0]?.count, 64);
  assert.equal(fromCraft.playerSlots[1]?.itemId, 'planks');
  assert.equal(fromCraft.playerSlots[1]?.count, 6);

  // 3. Chest <-> Player quick transfer (including empty chest normalization & metadata preservation)
  let chest = new Array(27).fill(null);
  let bag = createInitialInventory();
  bag[0] = createSlotItem('wood', 40);
  bag[9] = createSlotItem('pickaxe', 1, 42);
  bag[10] = createSlotItem('treasure_map', 1, undefined, { x: 120, z: -45 });

  // Hotbar -> Chest
  const toChest1 = quickTransferChestSlot(chest, bag, 'player', 0);
  assert.equal(toChest1.moved, true);
  assert.equal(toChest1.playerSlots[0], null);
  assert.equal(toChest1.chestSlots[0]?.itemId, 'wood');
  assert.equal(toChest1.chestSlots[0]?.count, 40);

  // Backpack durable tool & treasure map -> Chest
  const toChest2 = quickTransferChestSlot(toChest1.chestSlots, toChest1.playerSlots, 'player', 9);
  assert.equal(toChest2.moved, true);
  assert.equal(toChest2.chestSlots[1]?.durability, 42);

  const toChest3 = quickTransferChestSlot(toChest2.chestSlots, toChest2.playerSlots, 'player', 10);
  assert.equal(toChest3.moved, true);
  assert.deepEqual(toChest3.chestSlots[2]?.treasureTarget, { x: 120, z: -45 });

  // Chest -> Player preserves durability & treasureTarget
  const backMap = quickTransferChestSlot(toChest3.chestSlots, toChest3.playerSlots, 'chest', 2);
  assert.equal(backMap.moved, true);
  assert.equal(backMap.chestSlots[2], null);
  assert.deepEqual(backMap.playerSlots[0]?.treasureTarget, { x: 120, z: -45 });

  // Full chest leaves player stack untouched
  const fullChest = Array.from({ length: 27 }, () => createSlotItem('stone', 64));
  const blocked = quickTransferChestSlot(fullChest, bag, 'player', 0);
  assert.equal(blocked.moved, false);
  assert.equal(blocked.playerSlots[0]?.count, 40);

  // 4. Furnace <-> Player quick transfer:
  //    - smeltable ore -> input
  //    - coal -> fuel
  //    - wood -> input first, then fuel when input is already occupied
  //    - non-smeltable/non-fuel -> falls back to hotbar <-> backpack
  let furnace = createFurnaceState('N');
  let fPlayer = createInitialInventory();
  fPlayer[0] = createSlotItem('iron_ore', 8);
  fPlayer[1] = createSlotItem('coal', 4);
  fPlayer[2] = createSlotItem('wood', 12);
  fPlayer[3] = createSlotItem('stone', 16);

  // Iron ore -> furnace input
  const f1 = quickTransferFurnaceSlot(furnace, fPlayer, 'player', 0);
  assert.equal(f1.moved, true);
  assert.equal(f1.furnace.input?.itemId, 'iron_ore');
  assert.equal(f1.furnace.input?.count, 8);
  assert.equal(f1.playerSlots[0], null);

  // Wood while input holds iron_ore -> routes smartly to fuel!
  const f2 = quickTransferFurnaceSlot(f1.furnace, f1.playerSlots, 'player', 2);
  assert.equal(f2.moved, true);
  assert.equal(f2.furnace.fuel?.itemId, 'wood');
  assert.equal(f2.furnace.fuel?.count, 12);
  assert.equal(f2.playerSlots[2], null);

  // Non-smeltable stone -> falls back to hotbar (3) -> backpack (9)
  const f3 = quickTransferFurnaceSlot(f2.furnace, f2.playerSlots, 'player', 3);
  assert.equal(f3.moved, true);
  assert.equal(f3.playerSlots[3], null);
  assert.equal(f3.playerSlots[9]?.itemId, 'stone');
  assert.equal(f3.playerSlots[9]?.count, 16);

  // Empty furnace: wood goes to input first (to smelt into charcoal)
  const fWoodEmpty = quickTransferFurnaceSlot(createFurnaceState('S'), fPlayer, 'player', 2);
  assert.equal(fWoodEmpty.moved, true);
  assert.equal(fWoodEmpty.furnace.input?.itemId, 'wood');
  assert.equal(fWoodEmpty.furnace.fuel, null);

  // Furnace output & input -> player inventory
  const litFurnace = { ...f3.furnace, output: createSlotItem('iron_ingot', 5) };
  const fOut = quickTransferFurnaceSlot(litFurnace, f3.playerSlots, 'output');
  assert.equal(fOut.moved, true);
  assert.equal(fOut.furnace.output, null);
  assert.equal(fOut.playerSlots[0]?.itemId, 'iron_ingot');
  assert.equal(fOut.playerSlots[0]?.count, 5);

  const fIn = quickTransferFurnaceSlot(fOut.furnace, fOut.playerSlots, 'input');
  assert.equal(fIn.moved, true);
  assert.equal(fIn.furnace.input, null);
  assert.equal(fIn.playerSlots.some((s) => s?.itemId === 'iron_ore' && s.count === 8), true);
});

test('extractDropFromSlot splits single items and whole stacks while preserving durability and treasureTarget', () => {
  const stack = createSlotItem('wood', 5);
  const dropOne = extractDropFromSlot(stack, false);
  assert.equal(dropOne.dropped?.itemId, 'wood');
  assert.equal(dropOne.dropped?.count, 1);
  assert.equal(dropOne.remaining?.count, 4);

  const dropAll = extractDropFromSlot(dropOne.remaining, true);
  assert.equal(dropAll.dropped?.count, 4);
  assert.equal(dropAll.remaining, null);

  const damagedPick = createSlotItem('iron_pickaxe', 1, 77);
  const dropPick = extractDropFromSlot(damagedPick, false);
  assert.equal(dropPick.dropped?.durability, 77);
  assert.equal(dropPick.remaining, null);

  const map = createSlotItem('treasure_map', 1, undefined, { x: -32, z: 98 });
  const dropMap = extractDropFromSlot(map, false);
  assert.deepEqual(dropMap.dropped?.treasureTarget, { x: -32, z: 98 });
  assert.equal(dropMap.remaining, null);

  const empty = extractDropFromSlot(null, false);
  assert.equal(empty.dropped, null);
  assert.equal(empty.remaining, null);
});

test('dynamic HUD, MainMenu, and boat keybinding hints adapt automatically to custom bindings and languages', () => {
  // Default DE & EN hints reflect actual DEFAULT_KEY_BINDINGS (including F1 for HUD and Q for Drop)
  assert.equal(formatMovementKeys(DEFAULT_KEY_BINDINGS, 'de'), 'WASD');
  assert.equal(
    formatMainMenuControlsHint(DEFAULT_KEY_BINDINGS, 'de'),
    'F5 = 3D-Kamera · E = Inventar · Q = Wegwerfen · F2 = Foto · F1 = HUD'
  );
  assert.equal(
    formatMainMenuControlsHint(DEFAULT_KEY_BINDINGS, 'en'),
    'F5 = 3D Camera · E = Inventory · Q = Drop · F2 = Photo · F1 = HUD'
  );
  assert.ok(formatPointerLockPrompt(DEFAULT_KEY_BINDINGS, 'de').includes('WASD'));
  assert.ok(formatPointerLockPrompt(DEFAULT_KEY_BINDINGS, 'de').includes('Q Wegwerfen'));
  assert.ok(formatPointerLockPrompt(DEFAULT_KEY_BINDINGS, 'de').includes('F5 Kamera'));
  assert.equal(formatBoatHint(DEFAULT_KEY_BINDINGS, 'de'), 'Im Boot (W/S/A/D · Leertaste = Aussteigen)');
  assert.equal(formatBoatHint(DEFAULT_KEY_BINDINGS, 'en'), 'In Boat (W/S/A/D · Space = Dismount)');

  // Custom AZERTY + rebound inventory/drop/camera/hud/jump keys propagate everywhere
  let custom = { ...DEFAULT_KEY_BINDINGS };
  custom = rebindAction(custom, 'moveForward', 'KeyZ').bindings;
  custom = rebindAction(custom, 'moveLeft', 'KeyQ').bindings; // swaps with dropItem!
  custom = rebindAction(custom, 'dropItem', 'KeyG').bindings;
  custom = rebindAction(custom, 'inventory', 'Tab').bindings;
  custom = rebindAction(custom, 'togglePerspective', 'KeyV').bindings;
  custom = rebindAction(custom, 'toggleHud', 'KeyH').bindings;
  custom = rebindAction(custom, 'jump', 'KeyF').bindings;

  assert.equal(formatMovementKeys(custom, 'de'), 'ZQSD');
  assert.equal(
    formatMainMenuControlsHint(custom, 'de'),
    'V = 3D-Kamera · Tab = Inventar · G = Wegwerfen · F2 = Foto · H = HUD'
  );
  assert.equal(
    formatPointerLockPrompt(custom, 'en'),
    'Click into the world for mouse look (ZQSD · LMB Mine · RMB Place · G Drop · V Camera)'
  );
  assert.equal(formatBoatHint(custom, 'de'), 'Im Boot (Z/S/Q/D · F = Aussteigen)');

  // Multi-character movement keys join cleanly with slashes
  const arrowMove = {
    ...DEFAULT_KEY_BINDINGS,
    moveForward: 'Numpad8',
    moveLeft: 'Numpad4',
    moveBackward: 'Numpad2',
    moveRight: 'Numpad6',
  };
  assert.equal(formatMovementKeys(arrowMove, 'en'), 'Num 8/Num 4/Num 2/Num 6');

  // matchesInventoryToggleKey / CloseKey respect KeyI fallback ONLY when unbound elsewhere
  assert.equal(matchesInventoryToggleKey('KeyE', DEFAULT_KEY_BINDINGS), true);
  assert.equal(matchesInventoryToggleKey('KeyI', DEFAULT_KEY_BINDINGS), true);
  assert.equal(matchesInventoryCloseKey('Escape', custom), true);
  assert.equal(matchesInventoryCloseKey('Tab', custom), true);
  assert.equal(matchesInventoryCloseKey('KeyI', custom), false);

  const dropOnI = rebindAction(DEFAULT_KEY_BINDINGS, 'dropItem', 'KeyI').bindings;
  assert.equal(matchesInventoryToggleKey('KeyI', dropOnI), false);
  assert.equal(matchesInventoryCloseKey('KeyI', dropOnI), false);
});

test('Survival recipe book unlocks permanently on first ingredient, Creative shows all, and saves persist unlocks', async () => {
  const {
    collectItemIdsFromArmor,
    collectItemIdsFromSlots,
    computeNewlyUnlockedRecipes,
    getRecipeIngredientIds,
    isRecipeVisibleInBook,
    mergeUnlockedRecipes,
    sanitizeUnlockedRecipes,
  } = await import('./rules');
  const { formatRecipesUnlockedToast } = await import('./i18n');

  // Every defined recipe has at least one extractable ingredient
  assert.ok(RECIPES.length > 0);
  for (const r of RECIPES) {
    assert.ok(
      getRecipeIngredientIds(r).length > 0,
      `Recipe ${r.id} must have at least one ingredient`
    );
  }

  // Creative always shows all recipes even with an empty unlocked list; Survival hides them
  for (const r of RECIPES) {
    assert.equal(isRecipeVisibleInBook(r.id, 'creative', []), true);
    assert.equal(isRecipeVisibleInBook(r.id, 'survival', []), false);
  }

  // Picking up wood unlocks planks_from_wood (and nothing unrelated like furnace)
  const step1 = mergeUnlockedRecipes([], ['wood']);
  assert.ok(step1.newlyUnlocked.includes('planks_from_wood'));
  assert.ok(!step1.newlyUnlocked.includes('craft_furnace'));
  assert.equal(isRecipeVisibleInBook('planks_from_wood', 'survival', step1.unlocked), true);
  assert.equal(isRecipeVisibleInBook('craft_furnace', 'survival', step1.unlocked), false);

  // Acquiring wood again does not re-trigger already unlocked recipes
  const repeatWood = mergeUnlockedRecipes(step1.unlocked, ['wood']);
  assert.deepEqual(repeatWood.newlyUnlocked, []);
  assert.deepEqual(repeatWood.unlocked, step1.unlocked);

  // Crafting planks unlocks planks-based recipes (sticks, crafting_table, boat, wooden_pickaxe)
  const step2 = mergeUnlockedRecipes(step1.unlocked, ['planks'], ['planks_from_wood']);
  assert.ok(step2.newlyUnlocked.includes('sticks_from_planks'));
  assert.ok(step2.newlyUnlocked.includes('craft_crafting_table'));
  assert.ok(step2.newlyUnlocked.includes('craft_boat'));
  assert.ok(step2.newlyUnlocked.includes('craft_wooden_pickaxe'));
  assert.ok(!step2.newlyUnlocked.includes('planks_from_wood')); // already unlocked

  // Even after all items are removed from inventory, unlocked recipes remain visible
  const emptyInv = createInitialInventory();
  assert.deepEqual(collectItemIdsFromSlots(emptyInv), []);
  const afterClear = mergeUnlockedRecipes(step2.unlocked, collectItemIdsFromSlots(emptyInv));
  assert.deepEqual(afterClear.unlocked, step2.unlocked);
  assert.equal(isRecipeVisibleInBook('craft_crafting_table', 'survival', afterClear.unlocked), true);

  // Armor item extraction works cleanly
  const armor = createInitialArmorSlots();
  armor.helmet = { itemId: 'iron_helmet', count: 1, durability: 165 };
  assert.deepEqual(collectItemIdsFromArmor(armor), ['iron_helmet']);

  // Sanitization strips unknown IDs and duplicates
  assert.deepEqual(
    sanitizeUnlockedRecipes(['planks_from_wood', 'invalid_recipe_xyz', 'planks_from_wood', 42, 'craft_furnace']),
    ['planks_from_wood', 'craft_furnace']
  );

  // Direct manual crafting unlocks the recipe even if ingredients weren't passed
  assert.deepEqual(computeNewlyUnlockedRecipes([], [], ['craft_furnace']), ['craft_furnace']);

  // Localized toast formatting for 0, 1, 2, and 3+ recipes
  assert.equal(formatRecipesUnlockedToast([], 'de'), null);
  assert.equal(formatRecipesUnlockedToast(['craft_crafting_table'], 'de'), 'Neues Rezept freigeschaltet: Werkbank');
  assert.equal(formatRecipesUnlockedToast(['craft_crafting_table'], 'en'), 'New recipe unlocked: Crafting Table');
  const multiDe = formatRecipesUnlockedToast(['sticks_from_planks', 'craft_crafting_table', 'craft_boat'], 'de');
  assert.ok(multiDe && multiDe.startsWith('+3 neue Rezepte freigeschaltet:') && multiDe.endsWith('…'));
  const multiEn = formatRecipesUnlockedToast(['sticks_from_planks', 'craft_crafting_table'], 'en');
  assert.ok(multiEn && multiEn.startsWith('+2 new recipes unlocked:') && !multiEn.endsWith('…'));

  // World storage & JSON export/import persist unlockedRecipes cleanly while keeping legacy saves undefined
  const mem = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return mem.size;
    },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => {
      mem.delete(k);
    },
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  const savedWorld = createWorldRecord({
    id: 'w_recipe_test',
    name: 'Survival Recipes',
    seedInput: '777',
    mode: 'survival',
    save: {
      version: 1,
      worldId: 'w_recipe_test',
      worldName: 'Survival Recipes',
      seedInput: '777',
      savedAt: '2026-11-21T12:00:00.000Z',
      seed: 777,
      mode: 'survival',
      player: { x: 0, y: 30, z: 0, yaw: 0, pitch: 0, health: 20, hunger: 20, flying: false },
      hotbarIndex: 0,
      inventory: createInitialInventory(),
      armor: createInitialArmorSlots(),
      unlockedRecipes: ['planks_from_wood', 'craft_crafting_table', 'bogus_id'],
      timeOfDay: 0.3,
      weather: { current: 'sunny', next: 'sunny', transition: 0, wetness: 0, snowAmount: 0 },
      settings: DEFAULT_SETTINGS,
      chunkDiffs: [],
      playerProfile: createDefaultProfile(),
      directorStats: createDefaultDirectorStats(),
    },
  });

  upsertWorldInStorage(savedWorld, mockStorage);
  const reloaded = loadWorldsFromStorage(mockStorage, 'de');
  assert.deepEqual(reloaded[0].save?.unlockedRecipes, ['planks_from_wood', 'craft_crafting_table']);

  const exported = serializeWorldToJson(reloaded[0]);
  const imported = parseImportedWorldJson(exported, 'de');
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.deepEqual(imported.world.save?.unlockedRecipes, ['planks_from_wood', 'craft_crafting_table']);
  }

  // Legacy save without unlockedRecipes preserves undefined so engine can backfill on load
  const legacyWorld = createWorldRecord({
    id: 'w_legacy_recipes',
    name: 'Legacy Survival',
    seedInput: '888',
    mode: 'survival',
    save: {
      version: 1,
      worldId: 'w_legacy_recipes',
      worldName: 'Legacy Survival',
      seedInput: '888',
      savedAt: '2026-11-20T12:00:00.000Z',
      seed: 888,
      mode: 'survival',
      player: { x: 0, y: 30, z: 0, yaw: 0, pitch: 0, health: 20, hunger: 20, flying: false },
      hotbarIndex: 0,
      inventory: createInitialInventory(),
      armor: createInitialArmorSlots(),
      timeOfDay: 0.3,
      weather: { current: 'sunny', next: 'sunny', transition: 0, wetness: 0, snowAmount: 0 },
      settings: DEFAULT_SETTINGS,
      chunkDiffs: [],
      playerProfile: createDefaultProfile(),
      directorStats: createDefaultDirectorStats(),
    },
  });
  upsertWorldInStorage(legacyWorld, mockStorage);
  const reloadedLegacy = loadWorldsFromStorage(mockStorage, 'de').find((w) => w.id === 'w_legacy_recipes');
  assert.equal(reloadedLegacy?.save?.unlockedRecipes, undefined);
});







