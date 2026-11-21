// ============================================================================
// PURE GAME RULES: INVENTORY, CRAFTING, MINING, COMBAT & SURVIVAL MATH
// ============================================================================

import {
  AI_CONFIG,
  BLOCK_IDS,
  BLOCKS,
  FUEL_BURN_TIMES,
  ITEMS,
  MAX_STACK,
  RECIPES,
  SMELTING_RECIPES,
  WATER_LEVEL,
  isLandPlant,
  isLeavesBlock,
  isPlankItem,
  isSlabBlock,
  isStairBlock,
  isWaterLoggedPlant,
  type ArmorSlot,
  type BlockId,
  type GameMode,
  type RecipeDef,
  type ToolTier,
  type WeatherId,
  type WeatherParams,
} from './constants';
import { getOceanBlend, getTerrainHeight, hash2D } from './noise';

export interface BlockMeta {
  facing?: 'UP' | 'N' | 'S' | 'E' | 'W';
  lit?: boolean;
  open?: boolean;
  half?: 'bottom' | 'top' | 'double';
  chestHalf?: 'left' | 'right';
  bedPart?: 'head' | 'foot';
}

export interface TreasureTarget {
  x: number;
  z: number;
}

export interface InventorySlot {
  itemId: string;
  count: number;
  durability?: number;
  treasureTarget?: TreasureTarget;
}

export type SlotArray = (InventorySlot | null)[];

export interface ArmorSlots {
  helmet: InventorySlot | null;
  chestplate: InventorySlot | null;
  leggings: InventorySlot | null;
  boots: InventorySlot | null;
}

export const ARMOR_SLOT_ORDER: ArmorSlot[] = ['helmet', 'chestplate', 'leggings', 'boots'];

export function createInitialArmorSlots(): ArmorSlots {
  return { helmet: null, chestplate: null, leggings: null, boots: null };
}

export function cloneArmorSlots(armor: ArmorSlots): ArmorSlots {
  return {
    helmet: armor.helmet ? { ...armor.helmet } : null,
    chestplate: armor.chestplate ? { ...armor.chestplate } : null,
    leggings: armor.leggings ? { ...armor.leggings } : null,
    boots: armor.boots ? { ...armor.boots } : null,
  };
}

export function createInitialInventory(): SlotArray {
  return new Array(36).fill(null); // 0..8 = Hotbar, 9..35 = Main Inventory
}

export function cloneSlots(slots: SlotArray): SlotArray {
  return slots.map((s) =>
    s ? { ...s, ...(s.treasureTarget ? { treasureTarget: { ...s.treasureTarget } } : {}) } : null
  );
}

export function createSlotItem(
  itemId: string,
  count: number,
  durability?: number,
  treasureTarget?: TreasureTarget
): InventorySlot {
  const maxDur = ITEMS[itemId]?.maxDurability;
  const out: InventorySlot = { itemId, count };
  if (maxDur !== undefined) {
    out.durability = durability ?? maxDur;
  }
  if (treasureTarget) {
    out.treasureTarget = { ...treasureTarget };
  }
  return out;
}

export function getDurabilityInfo(
  slot: InventorySlot | null
): { current: number; max: number; ratio: number } | null {
  if (!slot) return null;
  const max = ITEMS[slot.itemId]?.maxDurability;
  if (!max) return null;
  const current = Math.max(0, Math.min(max, slot.durability ?? max));
  return { current, max, ratio: current / max };
}

export function damageToolInSlot(
  slots: SlotArray,
  slotIndex: number,
  amount = 1
): { slots: SlotArray; broken: boolean; brokenItemId: string | null } {
  const slot = slots[slotIndex];
  const def = slot ? ITEMS[slot.itemId] : null;
  if (!slot || !def?.maxDurability || amount <= 0) {
    return { slots, broken: false, brokenItemId: null };
  }
  const next = cloneSlots(slots);
  const curDur = slot.durability ?? def.maxDurability;
  const nextDur = curDur - amount;
  if (nextDur <= 0) {
    next[slotIndex] = null;
    return { slots: next, broken: true, brokenItemId: slot.itemId };
  }
  next[slotIndex] = { ...slot, durability: nextDur };
  return { slots: next, broken: false, brokenItemId: null };
}

export function canStackSlots(a: InventorySlot, b: InventorySlot): boolean {
  if (a.itemId !== b.itemId) return false;
  if (a.durability !== undefined || b.durability !== undefined) return false;
  if (a.treasureTarget || b.treasureTarget) return false;
  const maxStack = ITEMS[a.itemId]?.maxStack ?? MAX_STACK;
  return maxStack > 1;
}

export function extractDropFromSlot(
  slot: InventorySlot | null,
  dropWholeStack: boolean
): { dropped: InventorySlot | null; remaining: InventorySlot | null } {
  if (!slot || slot.count <= 0) {
    return { dropped: null, remaining: null };
  }
  const dropCount = dropWholeStack ? slot.count : 1;
  const remCount = slot.count - dropCount;
  const dropped = createSlotItem(slot.itemId, dropCount, slot.durability, slot.treasureTarget);
  const remaining =
    remCount > 0 ? createSlotItem(slot.itemId, remCount, slot.durability, slot.treasureTarget) : null;
  return { dropped, remaining };
}

export function addItemToInventory(
  slots: SlotArray,
  itemId: string,
  amount: number,
  durability?: number,
  treasureTarget?: TreasureTarget
): { slots: SlotArray; remaining: number } {
  const def = ITEMS[itemId];
  if (!def || amount <= 0) return { slots, remaining: amount };
  const next = cloneSlots(slots);
  const maxStack = def.maxStack || MAX_STACK;
  const probe = createSlotItem(itemId, 1, durability, treasureTarget);
  let rem = amount;

  // 1. Fill existing stacks
  for (let i = 0; i < next.length && rem > 0; i++) {
    const slot = next[i];
    if (slot && canStackSlots(slot, probe) && slot.count < maxStack) {
      const add = Math.min(rem, maxStack - slot.count);
      slot.count += add;
      rem -= add;
    }
  }

  // 2. Fill empty slots (hotbar 0..8 first, then 9..35)
  for (let i = 0; i < next.length && rem > 0; i++) {
    if (!next[i]) {
      const add = Math.min(rem, maxStack);
      next[i] = createSlotItem(itemId, add, durability, treasureTarget);
      rem -= add;
    }
  }

  return { slots: next, remaining: rem };
}

export function consumeItemFromSlot(slots: SlotArray, index: number, amount = 1): SlotArray {
  const next = cloneSlots(slots);
  const slot = next[index];
  if (!slot) return next;
  slot.count -= amount;
  if (slot.count <= 0) {
    next[index] = null;
  }
  return next;
}

/** Counts total quantity of a specific itemId across all inventory slots. */
export function countItemById(slots: SlotArray, itemId: string): number {
  let total = 0;
  for (const s of slots) {
    if (s && s.itemId === itemId && s.count > 0) {
      total += s.count;
    }
  }
  return total;
}

/** Consumes a given amount of itemId from inventory (hotbar/backpack). Returns unchanged slots if insufficient. */
export function consumeItemById(
  slots: SlotArray,
  itemId: string,
  amount = 1
): { slots: SlotArray; consumed: boolean } {
  if (amount <= 0) return { slots, consumed: true };
  if (countItemById(slots, itemId) < amount) {
    return { slots, consumed: false };
  }
  const next = cloneSlots(slots);
  let rem = amount;
  for (let i = 0; i < next.length && rem > 0; i++) {
    const s = next[i];
    if (s && s.itemId === itemId && s.count > 0) {
      const take = Math.min(rem, s.count);
      s.count -= take;
      rem -= take;
      if (s.count <= 0) next[i] = null;
    }
  }
  return { slots: next, consumed: true };
}

export function handleSlotInteraction(
  slots: SlotArray,
  cursor: InventorySlot | null,
  slotIndex: number,
  button: 'left' | 'right',
  shiftKey: boolean
): { slots: SlotArray; cursor: InventorySlot | null } {
  const next = cloneSlots(slots);
  const target = next[slotIndex];

  // Shift-click quick transfer between hotbar (0..8) and main inventory (9..35)
  if (shiftKey && target) {
    const isHotbar = slotIndex < 9;
    const start = isHotbar ? 9 : 0;
    const end = isHotbar ? 36 : 9;
    const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
    let rem = target.count;

    for (let i = start; i < end && rem > 0; i++) {
      const dst = next[i];
      if (dst && canStackSlots(dst, target) && dst.count < maxStack) {
        const add = Math.min(rem, maxStack - dst.count);
        dst.count += add;
        rem -= add;
      }
    }
    for (let i = start; i < end && rem > 0; i++) {
      if (!next[i]) {
        const add = Math.min(rem, maxStack);
        next[i] = createSlotItem(target.itemId, add, target.durability, target.treasureTarget);
        rem -= add;
      }
    }
    next[slotIndex] =
      rem > 0 ? createSlotItem(target.itemId, rem, target.durability, target.treasureTarget) : null;
    return { slots: next, cursor };
  }

  // Left click
  if (button === 'left') {
    if (!cursor && target) {
      next[slotIndex] = null;
      return { slots: next, cursor: { ...target } };
    }
    if (cursor && !target) {
      next[slotIndex] = { ...cursor };
      return { slots: next, cursor: null };
    }
    if (cursor && target) {
      if (canStackSlots(cursor, target)) {
        const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
        const space = maxStack - target.count;
        if (space > 0) {
          const move = Math.min(space, cursor.count);
          target.count += move;
          const rem = cursor.count - move;
          return { slots: next, cursor: rem > 0 ? { ...cursor, count: rem } : null };
        }
      }
      // Swap
      next[slotIndex] = { ...cursor };
      return { slots: next, cursor: { ...target } };
    }
    return { slots: next, cursor };
  }

  // Right click: split half or place 1
  if (button === 'right') {
    if (!cursor && target) {
      const take = Math.ceil(target.count / 2);
      const leave = target.count - take;
      next[slotIndex] = leave > 0 ? { ...target, count: leave } : null;
      return {
        slots: next,
        cursor: createSlotItem(target.itemId, take, target.durability, target.treasureTarget),
      };
    }
    if (cursor && !target) {
      next[slotIndex] = createSlotItem(cursor.itemId, 1, cursor.durability, cursor.treasureTarget);
      const rem = cursor.count - 1;
      return { slots: next, cursor: rem > 0 ? { ...cursor, count: rem } : null };
    }
    if (cursor && target && canStackSlots(cursor, target)) {
      const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
      if (target.count < maxStack) {
        target.count += 1;
        const rem = cursor.count - 1;
        return { slots: next, cursor: rem > 0 ? { ...cursor, count: rem } : null };
      }
    }
  }

  return { slots: next, cursor };
}

/** Shift-click quick transfer from a single 2x2 or 3x3 crafting grid slot directly into player inventory. */
export function quickTransferCraftGridSlot(
  craftGrid: SlotArray,
  playerSlots: SlotArray,
  gridIndex: number
): { craftGrid: SlotArray; playerSlots: SlotArray; moved: boolean } {
  const target = craftGrid[gridIndex];
  if (!target || target.count <= 0) {
    return { craftGrid, playerSlots, moved: false };
  }
  const added = addItemToInventory(
    playerSlots,
    target.itemId,
    target.count,
    target.durability,
    target.treasureTarget
  );
  if (added.remaining >= target.count) {
    return { craftGrid, playerSlots, moved: false };
  }
  const nextGrid = cloneSlots(craftGrid);
  nextGrid[gridIndex] =
    added.remaining > 0
      ? createSlotItem(target.itemId, added.remaining, target.durability, target.treasureTarget)
      : null;
  return { craftGrid: nextGrid, playerSlots: added.slots, moved: true };
}

/** Shift-click quick transfer between Chest (27 or 54 slots) and Player inventory (36 slots: hotbar + backpack). */
export function quickTransferChestSlot(
  chestSlots: SlotArray,
  playerSlots: SlotArray,
  source: 'chest' | 'player',
  index: number
): { chestSlots: SlotArray; playerSlots: SlotArray; moved: boolean } {
  const chestCapacity = chestSlots.length >= 54 ? 54 : 27;
  const normalizedChest: SlotArray = Array.from({ length: chestCapacity }, (_, i) => {
    const s = chestSlots[i];
    return s ? { ...s, ...(s.treasureTarget ? { treasureTarget: { ...s.treasureTarget } } : {}) } : null;
  });

  if (source === 'chest') {
    const target = normalizedChest[index];
    if (!target || target.count <= 0) {
      return { chestSlots, playerSlots, moved: false };
    }
    const added = addItemToInventory(
      playerSlots,
      target.itemId,
      target.count,
      target.durability,
      target.treasureTarget
    );
    if (added.remaining >= target.count) {
      return { chestSlots, playerSlots, moved: false };
    }
    normalizedChest[index] =
      added.remaining > 0
        ? createSlotItem(target.itemId, added.remaining, target.durability, target.treasureTarget)
        : null;
    return { chestSlots: normalizedChest, playerSlots: added.slots, moved: true };
  }

  // source === 'player' -> transfer into chest
  const target = playerSlots[index];
  if (!target || target.count <= 0) {
    return { chestSlots, playerSlots, moved: false };
  }
  const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;
  let rem = target.count;

  for (let i = 0; i < normalizedChest.length && rem > 0; i++) {
    const cur = normalizedChest[i];
    if (cur && canStackSlots(cur, target) && cur.count < maxStack) {
      const move = Math.min(rem, maxStack - cur.count);
      normalizedChest[i] = { ...cur, count: cur.count + move };
      rem -= move;
    }
  }
  for (let i = 0; i < normalizedChest.length && rem > 0; i++) {
    if (!normalizedChest[i]) {
      const move = Math.min(rem, maxStack);
      normalizedChest[i] = createSlotItem(target.itemId, move, target.durability, target.treasureTarget);
      rem -= move;
    }
  }

  if (rem >= target.count) {
    return { chestSlots, playerSlots, moved: false };
  }
  const nextPlayer = cloneSlots(playerSlots);
  nextPlayer[index] =
    rem > 0 ? createSlotItem(target.itemId, rem, target.durability, target.treasureTarget) : null;
  return { chestSlots: normalizedChest, playerSlots: nextPlayer, moved: true };
}

/**
 * Shift-click quick transfer between Furnace (input, fuel, output) and Player inventory (hotbar + backpack).
 * From player slots: tries smeltable -> input, then valid fuel -> fuel, then falls back to hotbar <-> backpack.
 */
export function quickTransferFurnaceSlot(
  furnace: FurnaceState,
  playerSlots: SlotArray,
  source: 'player' | 'input' | 'fuel' | 'output',
  index = 0
): { furnace: FurnaceState; playerSlots: SlotArray; moved: boolean } {
  if (source !== 'player') {
    const current = furnace[source];
    if (!current || current.count <= 0) {
      return { furnace, playerSlots, moved: false };
    }
    const added = addItemToInventory(
      playerSlots,
      current.itemId,
      current.count,
      current.durability,
      current.treasureTarget
    );
    if (added.remaining >= current.count) {
      return { furnace, playerSlots, moved: false };
    }
    return {
      furnace: {
        ...furnace,
        [source]:
          added.remaining > 0
            ? createSlotItem(current.itemId, added.remaining, current.durability, current.treasureTarget)
            : null,
      },
      playerSlots: added.slots,
      moved: true,
    };
  }

  const target = playerSlots[index];
  if (!target || target.count <= 0) {
    return { furnace, playerSlots, moved: false };
  }

  const maxStack = ITEMS[target.itemId]?.maxStack ?? MAX_STACK;

  const tryMoveIntoChamber = (field: 'input' | 'fuel'): { furnace: FurnaceState; playerSlots: SlotArray; moved: boolean } | null => {
    const cur = furnace[field];
    if (!cur) {
      const nextSlots = cloneSlots(playerSlots);
      nextSlots[index] = null;
      return {
        furnace: {
          ...furnace,
          [field]: createSlotItem(target.itemId, target.count, target.durability, target.treasureTarget),
        },
        playerSlots: nextSlots,
        moved: true,
      };
    }
    if (canStackSlots(cur, target) && cur.count < maxStack) {
      const move = Math.min(target.count, maxStack - cur.count);
      const rem = target.count - move;
      const nextSlots = cloneSlots(playerSlots);
      nextSlots[index] =
        rem > 0 ? createSlotItem(target.itemId, rem, target.durability, target.treasureTarget) : null;
      return {
        furnace: {
          ...furnace,
          [field]: { ...cur, count: cur.count + move },
        },
        playerSlots: nextSlots,
        moved: true,
      };
    }
    return null;
  };

  if (SMELTING_RECIPES[target.itemId]) {
    const movedInput = tryMoveIntoChamber('input');
    if (movedInput) return movedInput;
  }

  if (isValidFuel(target.itemId)) {
    const movedFuel = tryMoveIntoChamber('fuel');
    if (movedFuel) return movedFuel;
  }

  // Fallback: shift-click between hotbar and backpack inside the furnace modal
  const fallback = handleSlotInteraction(playerSlots, null, index, 'left', true);
  const changed = fallback.slots.some((s, i) => {
    const prev = playerSlots[i];
    if (s === null && prev === null) return false;
    if (s === null || prev === null) return true;
    return s.itemId !== prev.itemId || s.count !== prev.count;
  });
  if (!changed) {
    return { furnace, playerSlots, moved: false };
  }
  return { furnace, playerSlots: fallback.slots, moved: true };
}

export function trimGridPattern(
  grid: (InventorySlot | null)[],
  gridSize: 2 | 3
): { cols: number; rows: number; cells: (string | null)[] } | null {
  let minR: number = gridSize;
  let maxR = -1;
  let minC: number = gridSize;
  let maxC = -1;
  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      const slot = grid[r * gridSize + c];
      if (slot && slot.count > 0) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  if (maxR < minR || maxC < minC) return null;
  const rows = maxR - minR + 1;
  const cols = maxC - minC + 1;
  const cells: (string | null)[] = [];
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      cells.push(grid[r * gridSize + c]?.itemId ?? null);
    }
  }
  return { cols, rows, cells };
}

export function normalizeRecipeIngredientId(itemId: string | null): string | null {
  if (!itemId) return null;
  return isPlankItem(itemId) ? 'planks' : itemId;
}

export function matchesRecipeIngredient(slotItemId: string, requiredItemId: string): boolean {
  if (slotItemId === requiredItemId) return true;
  return requiredItemId === 'planks' && isPlankItem(slotItemId);
}

// Match a 2x2 or 3x3 crafting grid against RECIPES
export function matchCraftingRecipe(
  grid: (InventorySlot | null)[],
  gridSize: 2 | 3 = 2
): RecipeDef | null {
  const counts: Record<string, number> = {};
  const normalizedCounts: Record<string, number> = {};
  let total = 0;
  for (const cell of grid) {
    if (cell && cell.count > 0) {
      counts[cell.itemId] = (counts[cell.itemId] || 0) + 1;
      const norm = normalizeRecipeIngredientId(cell.itemId) ?? cell.itemId;
      normalizedCounts[norm] = (normalizedCounts[norm] || 0) + 1;
      total++;
    }
  }
  if (total === 0) return null;

  const trimmed = trimGridPattern(grid, gridSize);
  const trimmedNorm = trimmed ? trimmed.cells.map((c) => normalizeRecipeIngredientId(c)) : null;

  for (const recipe of RECIPES) {
    if (recipe.requiresTable && gridSize < 3) continue;

    if (recipe.shapeless && recipe.ingredients) {
      const keys = Object.keys(recipe.ingredients);
      const useNorm = keys.includes('planks');
      const srcCounts = useNorm ? normalizedCounts : counts;
      const countKeys = Object.keys(srcCounts);
      if (keys.length !== countKeys.length) continue;
      let match = true;
      for (const k of keys) {
        if (srcCounts[k] !== recipe.ingredients[k]) {
          match = false;
          break;
        }
      }
      if (match) return recipe;
    } else if (trimmed && trimmedNorm) {
      if (trimmed.cols !== recipe.patternCols || trimmed.rows !== recipe.patternRows) continue;
      const useNorm = recipe.pattern.includes('planks');
      const cells = useNorm ? trimmedNorm : trimmed.cells;
      const exactMatch = recipe.pattern.every((expected, i) => cells[i] === expected);
      if (exactMatch) return recipe;

      // Horizontal mirror across recipe rows
      let mirrorMatch = true;
      for (let r = 0; r < recipe.patternRows && mirrorMatch; r++) {
        for (let c = 0; c < recipe.patternCols; c++) {
          const mirroredIdx = r * recipe.patternCols + (recipe.patternCols - 1 - c);
          if (cells[r * recipe.patternCols + c] !== recipe.pattern[mirroredIdx]) {
            mirrorMatch = false;
            break;
          }
        }
      }
      if (mirrorMatch) return recipe;
    }
  }
  return null;
}

export function craftFromGrid(
  grid: (InventorySlot | null)[],
  gridSize: 2 | 3 = 2
): {
  grid: (InventorySlot | null)[];
  output: InventorySlot | null;
} {
  const recipe = matchCraftingRecipe(grid, gridSize);
  if (!recipe) return { grid, output: null };
  const nextGrid = grid.map((cell) => {
    if (!cell) return null;
    if (cell.count <= 1) return null;
    return { ...cell, count: cell.count - 1 };
  });
  return {
    grid: nextGrid,
    output: createSlotItem(recipe.output.itemId, recipe.output.count),
  };
}

/** Aggregates total item counts per itemId across all inventory slots. */
export function countInventoryItems(slots: SlotArray): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of slots) {
    if (s && s.count > 0) {
      counts[s.itemId] = (counts[s.itemId] ?? 0) + s.count;
    }
  }
  return counts;
}

/** Returns all items from a crafting grid back into inventory, keeping unreturned remainders in-grid. */
export function returnGridItemsToInventory(
  slots: SlotArray,
  grid: (InventorySlot | null)[]
): { slots: SlotArray; grid: (InventorySlot | null)[]; returnedAny: boolean } {
  let nextSlots = cloneSlots(slots);
  let returnedAny = false;
  const nextGrid = grid.map((cell) => {
    if (!cell || cell.count <= 0) return null;
    const added = addItemToInventory(
      nextSlots,
      cell.itemId,
      cell.count,
      cell.durability,
      cell.treasureTarget
    );
    if (added.remaining < cell.count) {
      returnedAny = true;
      nextSlots = added.slots;
    }
    return added.remaining > 0 ? { ...cell, count: added.remaining } : null;
  });
  return { slots: nextSlots, grid: nextGrid, returnedAny };
}

export function canCraftQuickRecipe(slots: SlotArray, recipe: RecipeDef): boolean {
  if (!recipe.ingredients) return false;
  for (const [itemId, req] of Object.entries(recipe.ingredients)) {
    let have = 0;
    for (const s of slots) {
      if (s && matchesRecipeIngredient(s.itemId, itemId)) have += s.count;
    }
    if (have < req) return false;
  }
  return true;
}

export function executeQuickCraft(slots: SlotArray, recipe: RecipeDef): { slots: SlotArray; crafted: boolean } {
  if (!canCraftQuickRecipe(slots, recipe) || !recipe.ingredients) {
    return { slots, crafted: false };
  }
  const next = cloneSlots(slots);
  for (const [itemId, req] of Object.entries(recipe.ingredients)) {
    let rem = req;
    for (let i = 0; i < next.length && rem > 0; i++) {
      const s = next[i];
      if (s && matchesRecipeIngredient(s.itemId, itemId)) {
        const take = Math.min(rem, s.count);
        s.count -= take;
        rem -= take;
        if (s.count <= 0) next[i] = null;
      }
    }
  }
  const added = addItemToInventory(next, recipe.output.itemId, recipe.output.count);
  if (added.remaining > 0) {
    return { slots, crafted: false };
  }
  return { slots: added.slots, crafted: true };
}

// ============================================================================
// SURVIVAL RECIPE BOOK DISCOVERY & PERSISTENCE RULES
// ============================================================================

const VALID_RECIPE_ID_SET = new Set<string>(RECIPES.map((r) => r.id));

/** Returns the deduplicated ingredient item IDs required by a recipe. */
export function getRecipeIngredientIds(recipe: RecipeDef): string[] {
  const seen = new Set<string>();
  if (recipe.ingredients) {
    for (const itemId of Object.keys(recipe.ingredients)) {
      if (itemId) seen.add(itemId);
    }
  }
  for (const cell of recipe.pattern) {
    if (cell) seen.add(cell);
  }
  return Array.from(seen);
}

/** Sanitizes an arbitrary persisted unlocked-recipe list to valid, unique recipe IDs. */
export function sanitizeUnlockedRecipes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' && VALID_RECIPE_ID_SET.has(entry) && !seen.has(entry)) {
      seen.add(entry);
      out.push(entry);
    }
  }
  return out;
}

/** Extracts all distinct item IDs currently stored with count > 0 in a slot array. */
export function collectItemIdsFromSlots(slots: readonly (InventorySlot | null)[]): string[] {
  const seen = new Set<string>();
  for (const s of slots) {
    if (s && s.count > 0 && s.itemId) {
      seen.add(s.itemId);
    }
  }
  return Array.from(seen);
}

/** Extracts all distinct item IDs currently equipped in armor slots. */
export function collectItemIdsFromArmor(armor?: ArmorSlots | null): string[] {
  if (!armor) return [];
  const seen = new Set<string>();
  for (const key of ARMOR_SLOT_ORDER) {
    const piece = armor[key];
    if (piece && piece.count > 0 && piece.itemId) {
      seen.add(piece.itemId);
    }
  }
  return Array.from(seen);
}

/**
 * Computes which previously locked recipes become permanently unlocked
 * when the player obtains at least one ingredient (or directly crafts the recipe).
 */
export function computeNewlyUnlockedRecipes(
  currentUnlocked: Iterable<string>,
  acquiredItemIds: Iterable<string>,
  craftedRecipeIds?: Iterable<string>,
  recipes: readonly RecipeDef[] = RECIPES
): string[] {
  const already = new Set<string>(currentUnlocked);
  const items = new Set<string>();
  for (const id of acquiredItemIds) {
    if (id) {
      items.add(id);
      if (isPlankItem(id)) items.add('planks');
    }
  }
  const crafted = new Set<string>();
  if (craftedRecipeIds) {
    for (const rid of craftedRecipeIds) {
      if (rid) crafted.add(rid);
    }
  }
  if (items.size === 0 && crafted.size === 0) return [];

  const newlyUnlocked: string[] = [];
  for (const recipe of recipes) {
    if (already.has(recipe.id)) continue;
    if (crafted.has(recipe.id)) {
      newlyUnlocked.push(recipe.id);
      continue;
    }
    const ingredients = getRecipeIngredientIds(recipe);
    if (ingredients.some((ingId) => items.has(ingId))) {
      newlyUnlocked.push(recipe.id);
    }
  }
  return newlyUnlocked;
}

/** Pure helper returning the merged unlocked-recipe list alongside newly unlocked recipe IDs. */
export function mergeUnlockedRecipes(
  currentUnlocked: readonly string[],
  acquiredItemIds: Iterable<string>,
  craftedRecipeIds?: Iterable<string>,
  recipes: readonly RecipeDef[] = RECIPES
): { unlocked: string[]; newlyUnlocked: string[] } {
  const newlyUnlocked = computeNewlyUnlockedRecipes(
    currentUnlocked,
    acquiredItemIds,
    craftedRecipeIds,
    recipes
  );
  if (newlyUnlocked.length === 0) {
    return { unlocked: [...currentUnlocked], newlyUnlocked: [] };
  }
  return {
    unlocked: [...currentUnlocked, ...newlyUnlocked],
    newlyUnlocked,
  };
}

/** Determines whether a recipe should be shown in the Recipe Book for the active game mode. */
export function isRecipeVisibleInBook(
  recipeId: string,
  mode: GameMode,
  unlockedRecipes: ReadonlySet<string> | readonly string[]
): boolean {
  if (mode === 'creative') return true;
  if (Array.isArray(unlockedRecipes)) {
    return unlockedRecipes.includes(recipeId);
  }
  return (unlockedRecipes as ReadonlySet<string>).has(recipeId);
}

// Mining time & drop rules (§2, §7, §11)
export function getMiningDuration(blockId: BlockId, heldItemId: string | null, isCreative: boolean): number {
  if (isCreative) return 0.05;
  const block = BLOCKS[blockId];
  if (!block || !isFinite(block.hardness)) return Infinity;
  const tool = heldItemId ? ITEMS[heldItemId] : null;
  let speedMult = 1.0;
  if (tool?.toolKind === 'pickaxe' && block.materialClass === 'stone') {
    speedMult = tool.miningMultiplier ?? 4.5;
  } else if (tool?.toolKind === 'axe' && block.materialClass === 'wood') {
    speedMult = tool.miningMultiplier ?? 3.4;
  } else if (
    tool?.toolKind === 'shovel' &&
    (block.materialClass === 'grass' ||
      block.materialClass === 'dirt' ||
      block.materialClass === 'sand' ||
      block.materialClass === 'snow')
  ) {
    speedMult = tool.miningMultiplier ?? 2.4;
  } else if (tool?.toolKind === 'sword' && (block.materialClass === 'leaf' || block.materialClass === 'plant')) {
    speedMult = 2.5;
  }
  return block.hardness / speedMult;
}

export const GRAVEL_FLINT_CHANCE_BASE = 0.35;
export const GRAVEL_FLINT_CHANCE_SHOVEL = 0.5;

const TOOL_TIER_RANK: Record<ToolTier, number> = {
  wood: 1,
  stone: 2,
  iron: 3,
  gold: 3,
  diamond: 4,
};

export function getBlockDrop(
  blockId: BlockId,
  heldItemId: string | null,
  rng: () => number = Math.random
): string | null {
  const block = BLOCKS[blockId];
  if (!block || !block.drop) return null;
  const tool = heldItemId ? ITEMS[heldItemId] : null;
  if (block.requiredTool === 'pickaxe') {
    if (tool?.toolKind !== 'pickaxe') return null;
    if (block.requiredToolTier) {
      const heldRank = tool.toolTier ? TOOL_TIER_RANK[tool.toolTier] : 0;
      if (heldRank < TOOL_TIER_RANK[block.requiredToolTier]) return null;
    }
  }
  if (blockId === BLOCK_IDS.GRAVEL) {
    const flintChance = tool?.toolKind === 'shovel' ? GRAVEL_FLINT_CHANCE_SHOVEL : GRAVEL_FLINT_CHANCE_BASE;
    if (rng() < flintChance) return 'flint';
  }
  return block.drop;
}

export function getMeleeDamage(
  heldItemId: string | null,
  targetKind: 'zombie' | 'skeleton' | 'spider' | 'creeper' | 'wolf' | 'animal' | 'fish' | 'dolphin' | 'turtle' | 'bird'
): number {
  const item = heldItemId ? ITEMS[heldItemId] : null;
  if (!item || !item.attackDamage) return 1.5; // bare fist
  if (targetKind === 'zombie' || targetKind === 'skeleton') {
    if (item.toolKind === 'sword') return item.attackDamage + 2; // Sword bonus vs undead (§9)
    if (item.toolKind === 'pickaxe') return Math.max(1.5, item.attackDamage - 1); // Pickaxe reduced vs undead (§9)
  }
  return item.attackDamage;
}

export interface SurvivalTickInput {
  health: number; // 0..20 (10 hearts * 2)
  hunger: number; // 0..20 (10 drumsticks * 2)
  saturation?: number; // optional food saturation buffer drained before hunger
  dt: number;
  sprinting: boolean;
  jumping: boolean;
}

export const HUNGER_BASE_DRAIN_PER_SEC = 0.0055;
export const HUNGER_SPRINT_DRAIN_PER_SEC = 0.022;
export const HUNGER_JUMP_DRAIN_PER_SEC = 0.014;

/** Maps continuous [0..20] health or hunger value to discrete 'full' | 'half' | 'empty' state for icon 0..9. */
export function getVitalIconState(
  value: number,
  iconIndex: number,
  rightToLeft = false
): 'full' | 'half' | 'empty' {
  const rounded = Math.round(Math.max(0, Math.min(20, value)));
  const slot = rightToLeft ? 9 - iconIndex : iconIndex;
  const pts = rounded - slot * 2;
  return pts >= 2 ? 'full' : pts >= 1 ? 'half' : 'empty';
}

export function stepSurvivalVitals(
  state: SurvivalTickInput
): { health: number; hunger: number; saturation: number; starvedTick: boolean } {
  let { health, hunger } = state;
  let saturation = Math.max(0, state.saturation ?? 0);
  const drainRate =
    HUNGER_BASE_DRAIN_PER_SEC +
    (state.sprinting ? HUNGER_SPRINT_DRAIN_PER_SEC : 0) +
    (state.jumping ? HUNGER_JUMP_DRAIN_PER_SEC : 0);
  const totalDrain = drainRate * Math.max(0, state.dt);

  if (saturation >= totalDrain) {
    saturation -= totalDrain;
  } else {
    const remDrain = totalDrain - saturation;
    saturation = 0;
    hunger = Math.max(0, hunger - remDrain);
  }

  // Full hunger (>= 18): slow natural regeneration
  if (hunger >= 18 && health < 20) {
    health = Math.min(20, health + 0.35 * state.dt);
  }

  // Empty hunger (<= 0): starvation down to 1 half-heart (1 HP)
  let starvedTick = false;
  if (hunger <= 0 && health > 1) {
    health = Math.max(1, health - 0.5 * state.dt);
    starvedTick = true;
  }

  return { health, hunger, saturation, starvedTick };
}

export function canSprintWithHunger(hunger: number, isCreative: boolean): boolean {
  if (isCreative) return true;
  return hunger >= 6; // 3 full points (= 6 half-drumsticks out of 20)
}

export interface DrowningTickInput {
  air: number; // 0..10 (10 air bubbles)
  drownTimer: number; // accumulates seconds while out of air underwater
  health: number; // 0..20
  eyesUnderwater: boolean;
  isCreative: boolean;
  dt: number;
}

export interface DrowningTickResult {
  air: number;
  drownTimer: number;
  health: number;
  drownedHit: boolean;
}

export const MAX_AIR = 10;
export const UNDERWATER_BREATH_DURATION_SEC = 24;

export function stepDrowningVitals(state: DrowningTickInput): DrowningTickResult {
  let { air, drownTimer, health } = state;
  let drownedHit = false;

  if (state.isCreative || !state.eyesUnderwater) {
    // Rapidly catch breath when head surfaces (or in creative)
    air = Math.min(MAX_AIR, air + 4.0 * state.dt);
    drownTimer = 0;
    return { air, drownTimer, health, drownedHit };
  }

  if (air > 0) {
    // 24 seconds of breath underwater (10 bubbles over UNDERWATER_BREATH_DURATION_SEC)
    air = Math.max(0, air - (MAX_AIR / UNDERWATER_BREATH_DURATION_SEC) * state.dt);
    drownTimer = 0;
  } else {
    drownTimer += state.dt;
    if (drownTimer >= 1.0) {
      drownTimer -= 1.0;
      health = Math.max(0, health - 2); // 1 full heart per second once out of breath
      drownedHit = true;
    }
  }

  return { air, drownTimer, health, drownedHit };
}

// ============================================================================
// FURNACE SMELTING & COOKING SIMULATION
// ============================================================================

export type FurnaceFacing = 'N' | 'S' | 'E' | 'W';

export interface FurnaceState {
  input: InventorySlot | null;
  fuel: InventorySlot | null;
  output: InventorySlot | null;
  burnRemaining: number; // seconds remaining on current fuel piece
  burnDuration: number; // total burn duration of current fuel piece
  cookProgress: number; // seconds elapsed on current item
  cookDuration: number; // required cook time (default 4.0s)
  facing: FurnaceFacing;
}

export function createFurnaceState(facing: FurnaceFacing = 'S'): FurnaceState {
  return {
    input: null,
    fuel: null,
    output: null,
    burnRemaining: 0,
    burnDuration: 0,
    cookProgress: 0,
    cookDuration: 4.0,
    facing,
  };
}

export function isValidFuel(itemId: string | null | undefined): boolean {
  return Boolean(itemId && FUEL_BURN_TIMES[itemId] && FUEL_BURN_TIMES[itemId] > 0);
}

export function canSmeltInput(input: InventorySlot | null, output: InventorySlot | null): boolean {
  if (!input || input.count <= 0) return false;
  const recipe = SMELTING_RECIPES[input.itemId];
  if (!recipe) return false;
  if (!output) return true;
  if (output.itemId !== recipe.outputItemId) return false;
  const maxStack = ITEMS[recipe.outputItemId]?.maxStack ?? MAX_STACK;
  return output.count < maxStack;
}

export function stepFurnace(
  state: FurnaceState,
  dt: number
): { state: FurnaceState; litChanged: boolean; isLit: boolean; smeltedCount: number } {
  const wasLit = state.burnRemaining > 0;
  let input = state.input ? { ...state.input } : null;
  let fuel = state.fuel ? { ...state.fuel } : null;
  let output = state.output ? { ...state.output } : null;
  let burnRemaining = state.burnRemaining;
  let burnDuration = state.burnDuration;
  let cookProgress = state.cookProgress;
  let cookDuration = state.cookDuration;
  let smeltedCount = 0;

  // Determine how much of dt has active fire (before & after consuming fuel)
  let availableBurn = burnRemaining;
  if (availableBurn <= 0 && fuel && fuel.count > 0 && canSmeltInput(input, output)) {
    const fBurn = FUEL_BURN_TIMES[fuel.itemId] ?? 0;
    if (fBurn > 0) {
      availableBurn = fBurn;
      burnDuration = fBurn;
      fuel = fuel.count > 1 ? { ...fuel, count: fuel.count - 1 } : null;
    }
  }

  const activeCookDt = Math.min(dt, availableBurn);
  burnRemaining = Math.max(0, availableBurn - dt);
  if (burnRemaining <= 0) {
    burnDuration = 0;
  }

  const recipe = input ? SMELTING_RECIPES[input.itemId] : undefined;
  if (recipe && canSmeltInput(input, output)) {
    cookDuration = recipe.cookTimeSec;
    if (activeCookDt > 0) {
      cookProgress += activeCookDt;
      while (cookProgress >= cookDuration && input && canSmeltInput(input, output)) {
        cookProgress -= cookDuration;
        // Consume 1 input & produce 1 output
        input = input.count > 1 ? { ...input, count: input.count - 1 } : null;
        output = output
          ? { ...output, count: output.count + 1 }
          : createSlotItem(recipe.outputItemId, 1);
        smeltedCount++;

        // Ignite next fuel item if current burn ran out mid-loop
        if (burnRemaining <= 0 && fuel && fuel.count > 0 && canSmeltInput(input, output)) {
          const nextBurn = FUEL_BURN_TIMES[fuel.itemId] ?? 0;
          if (nextBurn > 0) {
            burnRemaining = nextBurn;
            burnDuration = nextBurn;
            fuel = fuel.count > 1 ? { ...fuel, count: fuel.count - 1 } : null;
          }
        }
        if (burnRemaining <= 0 && cookProgress > 0) {
          cookProgress = Math.max(0, cookProgress - dt * 0.5);
          break;
        }
      }
      if (!canSmeltInput(input, output)) {
        cookProgress = 0;
      }
    } else if (cookProgress > 0) {
      // Cool down slightly when unlit
      cookProgress = Math.max(0, cookProgress - dt * 1.2);
    }
  } else {
    cookProgress = 0;
  }

  const isLit = burnRemaining > 0;
  return {
    state: {
      input,
      fuel,
      output,
      burnRemaining,
      burnDuration,
      cookProgress,
      cookDuration,
      facing: state.facing,
    },
    litChanged: wasLit !== isLit,
    isLit,
    smeltedCount,
  };
}

// ============================================================================
// PADDLE-BOAT HYDRODYNAMICS & STEERING INERTIA
// ============================================================================

export interface BoatPhysicsState {
  velX: number;
  velZ: number;
  yaw: number;
  angularVel: number;
  steerImpulse: number; // smoothed paddle catch in [-1, 1] for turn delay
  driveImpulse: number; // smoothed paddle catch in [-1, 1] for thrust delay
  rowPhase: number;
  rollAngle: number;
  pitchAngle: number;
}

export interface BoatPhysicsInput {
  fwd: number; // -1..1 (W=+1, S=-1)
  turn: number; // -1..1 (A=+1 CCW left, D=-1 CW right)
  inWater: boolean;
  simTime: number;
  boatId: number;
  dt: number;
}

export interface BoatPhysicsResult {
  state: BoatPhysicsState;
  yawDelta: number;
  speed: number;
  strokeTriggered: boolean;
  leftOarActive: number;
  rightOarActive: number;
}

export function createBoatPhysicsState(yaw = 0): BoatPhysicsState {
  return {
    velX: 0,
    velZ: 0,
    yaw,
    angularVel: 0,
    steerImpulse: 0,
    driveImpulse: 0,
    rowPhase: 0,
    rollAngle: 0,
    pitchAngle: 0,
  };
}

export function stepBoatPhysics(state: BoatPhysicsState, input: BoatPhysicsInput): BoatPhysicsResult {
  const dt = Math.max(0, Math.min(0.1, input.dt));
  const inWater = input.inWater;
  const fwd = Math.max(-1, Math.min(1, input.fwd));
  const turn = Math.max(-1, Math.min(1, input.turn));

  // 1. Paddle-catch delay: oar must dip & bite water before peak torque/thrust builds
  const steerBlendRate = turn !== 0 ? (inWater ? 4.2 : 7.0) : inWater ? 7.5 : 10.0;
  const steerImpulse =
    state.steerImpulse + (turn - state.steerImpulse) * (1 - Math.exp(-steerBlendRate * dt));

  const driveBlendRate = fwd !== 0 ? (inWater ? 4.4 : 6.0) : 6.5;
  const driveImpulse =
    state.driveImpulse + (fwd - state.driveImpulse) * (1 - Math.exp(-driveBlendRate * dt));

  // 2. Stroke phase & water-dip detection
  const paddleEffort = Math.min(1, Math.max(Math.abs(driveImpulse), Math.abs(steerImpulse) * 0.9));
  const strokeRate = Math.abs(driveImpulse) > 0.15 ? 7.2 : 5.4;
  const nextRowPhase =
    paddleEffort > 0.08
      ? state.rowPhase + dt * strokeRate * (0.55 + 0.45 * paddleEffort)
      : state.rowPhase;
  const strokeTriggered =
    inWater &&
    paddleEffort > 0.22 &&
    Math.floor(state.rowPhase / Math.PI) !== Math.floor(nextRowPhase / Math.PI);

  // 3. Rotational inertia & damped yaw coasting
  const maxTurnRate = inWater ? 2.15 : 0.45;
  const torquePulse = 0.8 + 0.34 * Math.max(0, Math.sin(nextRowPhase));
  let angularVel = state.angularVel;
  if (Math.abs(turn) > 0.01 || Math.abs(steerImpulse) > 0.08) {
    const targetAngVel = steerImpulse * maxTurnRate * torquePulse;
    const angAccelRate = inWater ? 4.8 : 6.0;
    angularVel += (targetAngVel - angularVel) * (1 - Math.exp(-angAccelRate * dt));
  } else {
    angularVel *= Math.exp(-(inWater ? 3.2 : 6.5) * dt);
    if (Math.abs(angularVel) < 0.002) angularVel = 0;
  }

  const yawDelta = angularVel * dt;
  const yaw = state.yaw + yawDelta;

  // 4. Anisotropic hull hydrodynamics: forward glide + lateral keel drift
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);

  let vForward = state.velX * fx + state.velZ * fz;
  let vLateral = state.velX * rx + state.velZ * rz;

  const maxSpeed = inWater ? 10.6 : 2.1;
  const strokeSurge = 0.84 + 0.3 * Math.max(0, Math.sin(nextRowPhase));
  if (Math.abs(driveImpulse) > 0.04) {
    const speedMag = driveImpulse > 0 ? maxSpeed : maxSpeed * 0.48;
    const targetForward = driveImpulse * speedMag * strokeSurge;
    const forwardAccel = inWater ? 3.8 : 4.5;
    vForward += (targetForward - vForward) * Math.min(1, dt * forwardAccel);
  } else {
    vForward *= Math.exp(-(inWater ? 1.05 : 4.2) * dt);
  }

  // Keel resistance dampens lateral slip smoothly while allowing carving drift in turns
  vLateral *= Math.exp(-(inWater ? 3.8 : 7.5) * dt);

  const velX = fx * vForward + rx * vLateral;
  const velZ = fz * vForward + rz * vLateral;
  const speed = Math.hypot(velX, velZ);

  // 5. Differential left/right oar activity matching physical torque direction
  let leftOarActive = driveImpulse;
  let rightOarActive = driveImpulse;
  const absSteer = Math.abs(steerImpulse);
  if (absSteer > 0.1) {
    if (steerImpulse > 0) {
      // Turning Left (CCW): right oar drives forward, left oar feathers or counter-paddles
      const rightDrive = Math.max(0.65, Math.min(1, Math.max(driveImpulse, absSteer)));
      const leftFeather = driveImpulse > 0.25 ? 0.22 : -0.65 * absSteer;
      rightOarActive = rightOarActive + (rightDrive - rightOarActive) * Math.min(1, absSteer * 1.2);
      leftOarActive = leftOarActive + (leftFeather - leftOarActive) * Math.min(1, absSteer * 1.2);
    } else {
      // Turning Right (CW): left oar drives forward, right oar feathers or counter-paddles
      const leftDrive = Math.max(0.65, Math.min(1, Math.max(driveImpulse, absSteer)));
      const rightFeather = driveImpulse > 0.25 ? 0.22 : -0.65 * absSteer;
      leftOarActive = leftOarActive + (leftDrive - leftOarActive) * Math.min(1, absSteer * 1.2);
      rightOarActive = rightOarActive + (rightFeather - rightOarActive) * Math.min(1, absSteer * 1.2);
    }
  }

  // 6. Hull heel & stroke pitch response
  const waveRoll = inWater ? Math.sin(input.simTime * 1.9 + input.boatId) * 0.025 : 0;
  const targetRoll = Math.max(
    -0.18,
    Math.min(0.18, angularVel * 0.055 + Math.max(-0.06, Math.min(0.06, vLateral * 0.02)) + waveRoll)
  );
  const rollAngle = state.rollAngle + (targetRoll - state.rollAngle) * Math.min(1, dt * 6.5);

  const strokePitch = paddleEffort > 0.1 ? Math.sin(nextRowPhase) * 0.018 * paddleEffort : 0;
  const targetPitch = Math.max(-0.04, Math.min(0.075, vForward * 0.0045 + strokePitch));
  const pitchAngle = state.pitchAngle + (targetPitch - state.pitchAngle) * Math.min(1, dt * 6.0);

  return {
    state: {
      velX,
      velZ,
      yaw,
      angularVel,
      steerImpulse,
      driveImpulse,
      rowPhase: nextRowPhase,
      rollAngle,
    pitchAngle,
  },
  yawDelta,
  speed,
  strokeTriggered,
  leftOarActive,
  rightOarActive,
  };
}

// ============================================================================
// ARMOR DEFENSE, WEAR & EQUIPMENT INTERACTION
// ============================================================================

export function computeArmorDefense(armor: ArmorSlots): number {
  let total = 0;
  for (const key of ARMOR_SLOT_ORDER) {
    const slot = armor[key];
    if (slot) {
      total += ITEMS[slot.itemId]?.armorDefense ?? 0;
    }
  }
  return Math.max(0, Math.min(20, total));
}

export function computeArmorDamageReductionPercent(defensePoints: number): number {
  const clampedDef = Math.max(0, Math.min(20, defensePoints));
  return Math.round(Math.min(0.80, clampedDef * 0.04) * 100);
}

export function applyArmorDamageReduction(rawDamage: number, defensePoints: number): number {
  if (rawDamage <= 0) return 0;
  const clampedDef = Math.max(0, Math.min(20, defensePoints));
  // 4% reduction per defense point up to 80% max (Leaf=20%, Stick=28%, Leather=40%, Stone=56%, Gold=64%, Iron=72%, Diamond=80%)
  const reduction = Math.min(0.80, clampedDef * 0.04);
  return Math.max(0.25, Number((rawDamage * (1 - reduction)).toFixed(2)));
}

export function damageEquippedArmor(
  armor: ArmorSlots,
  amount = 1
): { armor: ArmorSlots; brokenItems: string[] } {
  if (amount <= 0) return { armor, brokenItems: [] };
  const next = cloneArmorSlots(armor);
  const brokenItems: string[] = [];
  for (const key of ARMOR_SLOT_ORDER) {
    const piece = next[key];
    if (!piece) continue;
    const maxDur = ITEMS[piece.itemId]?.maxDurability;
    if (!maxDur) continue;
    const cur = piece.durability ?? maxDur;
    const rem = cur - amount;
    if (rem <= 0) {
      brokenItems.push(piece.itemId);
      next[key] = null;
    } else {
      next[key] = { ...piece, durability: rem };
    }
  }
  return { armor: next, brokenItems };
}

export function handleArmorSlotClick(
  armor: ArmorSlots,
  armorKey: ArmorSlot,
  cursor: InventorySlot | null
): { armor: ArmorSlots; cursor: InventorySlot | null } {
  const next = cloneArmorSlots(armor);
  const equipped = next[armorKey];

  if (cursor) {
    const def = ITEMS[cursor.itemId];
    if (def?.category !== 'armor' || def.armorSlot !== armorKey) {
      return { armor, cursor };
    }
    next[armorKey] = { ...cursor, count: 1 };
    if (cursor.count > 1) {
      if (equipped) return { armor, cursor };
      return { armor: next, cursor: { ...cursor, count: cursor.count - 1 } };
    }
    return { armor: next, cursor: equipped ? { ...equipped } : null };
  }

  if (equipped) {
    next[armorKey] = null;
    return { armor: next, cursor: { ...equipped } };
  }
  return { armor: next, cursor };
}

export function equipArmorFromSlot(
  slots: SlotArray,
  armor: ArmorSlots,
  invIndex: number
): { slots: SlotArray; armor: ArmorSlots; equipped: boolean } {
  const src = slots[invIndex];
  if (!src) return { slots, armor, equipped: false };
  const def = ITEMS[src.itemId];
  if (def?.category !== 'armor' || !def.armorSlot) {
    return { slots, armor, equipped: false };
  }
  const nextSlots = cloneSlots(slots);
  const nextArmor = cloneArmorSlots(armor);
  const prevEquipped = nextArmor[def.armorSlot];

  nextArmor[def.armorSlot] = { ...src, count: 1 };
  if (src.count > 1) {
    if (prevEquipped) {
      const added = addItemToInventory(nextSlots, prevEquipped.itemId, 1, prevEquipped.durability);
      if (added.remaining > 0) return { slots, armor, equipped: false };
      nextSlots[invIndex] = { ...src, count: src.count - 1 };
      return { slots: added.slots, armor: nextArmor, equipped: true };
    }
    nextSlots[invIndex] = { ...src, count: src.count - 1 };
  } else {
    nextSlots[invIndex] = prevEquipped ? { ...prevEquipped } : null;
  }
  return { slots: nextSlots, armor: nextArmor, equipped: true };
}

// ============================================================================
// SUNKEN OCEAN RUIN & BURIED TREASURE DETERMINISTIC SYSTEM
// ============================================================================

export const SUNKEN_RUIN_REGION_SIZE = 160;

export interface RuinSite {
  rx: number;
  rz: number;
  x: number;
  floorY: number;
  z: number;
  chestX: number;
  chestY: number;
  chestZ: number;
  guaranteed: boolean;
}

export interface BuriedTreasureSite {
  x: number;
  y: number; // buried chest block Y
  z: number;
  surfaceY: number; // ground surface block Y above it
}

/**
 * Deterministic Sunken Ocean Ruin per region.
 * Region (0,0) always guarantees a picturesque ruin off the Western Ocean shore (~(-76, -6)).
 */
export function getRuinSiteForRegion(rx: number, rz: number, seed: number): RuinSite | null {
  let wx: number;
  let wz: number;
  const guaranteed = rx === 0 && rz === 0;
  if (guaranteed) {
    wx = -76;
    wz = -6;
  } else {
    const spawnRoll = hash2D(rx, rz, seed + 8191);
    if (spawnRoll > 0.42) return null; // rare ocean structure (~42% of deep ocean regions)
    wx = rx * SUNKEN_RUIN_REGION_SIZE + Math.floor((hash2D(rx, rz, seed + 8231) - 0.5) * 90);
    wz = rz * SUNKEN_RUIN_REGION_SIZE + Math.floor((hash2D(rx, rz, seed + 8263) - 0.5) * 90);
    // Avoid overlapping spawn or guaranteed west-bay ruin
    if (Math.hypot(wx, wz) < 55 || Math.hypot(wx - -76, wz - -6) < 60) return null;
  }

  const ocean = getOceanBlend(wx, wz, seed);
  const floorY = getTerrainHeight(wx, wz, seed);
  if (!guaranteed && (ocean < 0.58 || floorY > WATER_LEVEL - 4)) {
    return null;
  }
  const safeFloorY = Math.min(floorY, WATER_LEVEL - 4);
  return {
    rx,
    rz,
    x: wx,
    floorY: safeFloorY,
    z: wz,
    chestX: wx,
    chestY: safeFloorY + 1,
    chestZ: wz,
    guaranteed,
  };
}

/**
 * Finds a deterministic coastal / sandy shore buried treasure spot paired to a Sunken Ruin.
 * Always buried 2 blocks beneath sandy ground so the player must dig it up (ausbuddeln).
 */
export function getBuriedTreasureSiteForRuin(ruinX: number, ruinZ: number, seed: number): BuriedTreasureSite {
  const baseAngle = hash2D(ruinX, ruinZ, seed + 9011) * Math.PI * 2;
  let best: BuriedTreasureSite | null = null;
  let bestScore = Infinity;

  for (let dist = 54; dist <= 136; dist += 10) {
    for (let step = 0; step < 16; step++) {
      const ang = baseAngle + (step / 16) * Math.PI * 2;
      const cx = Math.round(ruinX + Math.cos(ang) * dist);
      const cz = Math.round(ruinZ + Math.sin(ang) * dist);
      // Avoid trees/spawn plateau directly at (0,0)
      if (Math.hypot(cx, cz) < 18) continue;
      const h = getTerrainHeight(cx, cz, seed);
      const ocean = getOceanBlend(cx, cz, seed);
      // Prefer sandy coast / shore heights right near sea level (+0..+3 above water)
      if (h >= WATER_LEVEL + 1 && h <= WATER_LEVEL + 4) {
        const coastBias = ocean > 0.12 && ocean < 0.58 ? 0 : 18;
        const distScore = Math.abs(dist - 76) + coastBias + Math.abs(h - (WATER_LEVEL + 2)) * 4;
        if (distScore < bestScore) {
          bestScore = distScore;
          best = {
            x: cx,
            y: Math.max(3, h - 2),
            z: cz,
            surfaceY: h,
          };
        }
      }
    }
    if (best && bestScore < 14) break;
  }

  if (best) return best;

  // Deterministic fallback along the sandy shoreline at x=-46
  const fx = ruinX < 0 ? -46 : ruinX + 42;
  const fz = ruinZ + 18;
  const fh = Math.max(WATER_LEVEL + 2, getTerrainHeight(fx, fz, seed));
  return {
    x: fx,
    y: fh - 2,
    z: fz,
    surfaceY: fh,
  };
}

export function createEmptyChestSlots(): SlotArray {
  return new Array(27).fill(null);
}

export function generateSunkenRuinChestLoot(ruinX: number, ruinZ: number, seed: number): SlotArray {
  const slots = createEmptyChestSlots();
  const target = getBuriedTreasureSiteForRuin(ruinX, ruinZ, seed);
  // Central slot holds the Treasure Map pointing to the buried chest
  slots[13] = createSlotItem('treasure_map', 1, undefined, { x: target.x, z: target.z });
  slots[4] = createSlotItem('ocean_gem', 1);
  slots[10] = createSlotItem('cooked_salmon', 2 + Math.floor(hash2D(ruinX, ruinZ, seed + 101) * 2));
  slots[16] = createSlotItem('charcoal', 3 + Math.floor(hash2D(ruinX, ruinZ, seed + 202) * 3));
  slots[22] = createSlotItem(hash2D(ruinX, ruinZ, seed + 303) > 0.5 ? 'leather' : 'planks', 3);
  return slots;
}

export function generateBuriedTreasureChestLoot(tx: number, tz: number, seed: number): SlotArray {
  const slots = createEmptyChestSlots();
  const rollA = hash2D(tx, tz, seed + 401);
  const rollB = hash2D(tx, tz, seed + 409);
  const rollC = hash2D(tx, tz, seed + 419);

  // Balanced, rewarding treasure (valuable relics + useful survival gear without breaking progression)
  slots[13] = createSlotItem('golden_apple', 1);
  slots[12] = createSlotItem('ocean_gem', 2 + Math.floor(rollA * 2));
  slots[14] = createSlotItem('leather', 4 + Math.floor(rollB * 3));
  slots[4] = createSlotItem(rollC > 0.5 ? 'sword' : 'pickaxe', 1);
  slots[10] = createSlotItem('cooked_salmon', 3 + Math.floor(rollA * 3));
  slots[16] = createSlotItem('charcoal', 4 + Math.floor(rollB * 4));
  slots[21] = createSlotItem('stone', 8 + Math.floor(rollC * 5));
  slots[23] = createSlotItem('planks', 8 + Math.floor(rollA * 6));
  return slots;
}

export function generateMineChestLoot(mx: number, mz: number, seed: number): SlotArray {
  const slots = createEmptyChestSlots();
  const rollA = hash2D(mx, mz, seed + 6401);
  const rollB = hash2D(mx, mz, seed + 6421);
  const rollC = hash2D(mx, mz, seed + 6449);

  slots[4] = createSlotItem('torch', 6 + Math.floor(rollA * 7));
  slots[12] = createSlotItem('iron_ingot', 2 + Math.floor(rollB * 4));
  slots[13] = createSlotItem(rollC > 0.72 ? 'diamond' : 'gold_ingot', rollC > 0.72 ? 1 : 2 + Math.floor(rollA * 3));
  slots[14] = createSlotItem('coal', 5 + Math.floor(rollC * 7));
  slots[10] = createSlotItem('planks', 8 + Math.floor(rollB * 9));
  slots[16] = createSlotItem('arrow', 6 + Math.floor(rollA * 9));
  slots[22] = createSlotItem(rollB > 0.55 ? 'iron_pickaxe' : 'cooked_beef', rollB > 0.55 ? 1 : 3);
  return slots;
}

// ============================================================================
// SMOOTH MULTI-STAGE DAY-NIGHT ATMOSPHERE CURVES
// ============================================================================

export function smootherstep01(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export interface DayNightAtmosphere {
  dayFactor: number;        // 0 = deep midnight, 1 = full daylight (wide -0.28..0.34 smootherstep)
  skyLuminance: number;     // ambient sky/hemi brightness bridge across dusk/dawn
  goldenHourFactor: number; // warm amber peak while sun is low above horizon (+0.12)
  twilightFactor: number;   // coral/indigo civil-nautical twilight peak around horizon (-0.02)
  sunIntensity: number;     // direct directional sunlight (0..2.45)
  moonIntensity: number;    // cool directional moonlight (0..0.46)
  hemiIntensity: number;    // hemisphere ambient light (0.30..0.88)
  envIntensity: number;     // PMREM IBL reflection multiplier (0.24..1.0)
}

export function computeSunDirection(timeOfDay: number): { x: number; y: number; z: number } {
  const wrapped = ((timeOfDay % 1) + 1) % 1;
  const sunAngle = (wrapped - 0.25) * Math.PI * 2;
  const rawX = Math.cos(sunAngle) * 0.75;
  const rawY = Math.sin(sunAngle);
  const rawZ = Math.sin(sunAngle) * 0.22 + 0.28;
  const len = Math.hypot(rawX, rawY, rawZ) || 1;
  return { x: rawX / len, y: rawY / len, z: rawZ / len };
}

/**
 * Computes C2-continuous lighting & atmosphere weights from sun elevation sin(angle) in [-1, 1].
 * Wide overlapping bands ensure Golden Hour -> Sunset -> Blue Hour -> Night fades gently with no sudden drops.
 */
export function computeDayNightAtmosphere(sunElev: number): DayNightAtmosphere {
  const dayFactor = smootherstep01(-0.34, 0.40, sunElev);
  const skyLuminance = smootherstep01(-0.38, 0.28, sunElev);
  const goldenHourFactor = Math.exp(-Math.pow((sunElev - 0.12) / 0.19, 2));
  const twilightFactor = Math.exp(-Math.pow((sunElev + 0.02) / 0.17, 2));

  // Sunlight warms & dims softly across sunElev [+0.48 -> -0.08]
  const sunStrength = smootherstep01(-0.08, 0.48, sunElev);
  const sunIntensity = 2.45 * sunStrength;

  // Moonlight rises smoothly through blue hour as sunlight wanes
  const moonPresence = smootherstep01(0.20, -0.28, sunElev);
  const moonIntensity = 0.46 * moonPresence;

  // Ambient fill bridges dusk & dawn so terrain never snaps into darkness
  const hemiIntensity = 0.30 + 0.58 * skyLuminance;
  const envIntensity = 0.24 + 0.76 * dayFactor;

  return {
    dayFactor,
    skyLuminance,
    goldenHourFactor,
    twilightFactor,
    sunIntensity,
    moonIntensity,
    hemiIntensity,
    envIntensity,
  };
}

// ============================================================================
// CACTUS SUPPORT & INSET CONTACT DAMAGE MATH
// ============================================================================

export const CACTUS_INSET = 0.0625;
export const CACTUS_CONTACT_DAMAGE = 2; // 1 full heart per prick
export const CACTUS_DAMAGE_COOLDOWN_SEC = 0.55;

export function isCactusSupportedOn(belowBlockId: number): boolean {
  return belowBlockId === BLOCK_IDS.SAND || belowBlockId === BLOCK_IDS.CACTUS;
}

/** Land plants (flowers and tall grass) only grow/stand on grass blocks, dirt, or swamp mud. */
export function isLandPlantSupportedOn(belowBlockId: number): boolean {
  return (
    belowBlockId === BLOCK_IDS.GRASS_BLOCK ||
    belowBlockId === BLOCK_IDS.DIRT ||
    belowBlockId === BLOCK_IDS.SWAMP_MUD
  );
}

/** Submerged aquatic plants require a solid seabed block (excluding snow layers and cacti). */
export function isWaterLoggedPlantSupportedOn(belowBlockId: number): boolean {
  const def = BLOCKS[belowBlockId];
  return Boolean(
    def?.solid &&
      belowBlockId !== BLOCK_IDS.CACTUS &&
      belowBlockId !== BLOCK_IDS.SNOW_LAYER
  );
}

/** Torches & wall ladders require a solid opaque floor or wall surface (excluding cacti, leaves & partial snow layers). */
export function isTorchSupportedOn(supportBlockId: number): boolean {
  const def = BLOCKS[supportBlockId];
  return Boolean(
    def?.solid &&
      !def.transparent &&
      supportBlockId !== BLOCK_IDS.CACTUS &&
      !isLeavesBlock(supportBlockId) &&
      supportBlockId !== BLOCK_IDS.SNOW_LAYER
  );
}

export function isLadderSupportedOn(supportBlockId: number): boolean {
  return isTorchSupportedOn(supportBlockId);
}

/** Doors require a solid floor block below the bottom half (excluding cacti, leaves & thin snow). */
export function isDoorSupportedOn(belowBlockId: number): boolean {
  const def = BLOCKS[belowBlockId];
  return Boolean(
    def?.solid &&
      belowBlockId !== BLOCK_IDS.CACTUS &&
      belowBlockId !== BLOCK_IDS.SNOW_LAYER &&
      belowBlockId !== BLOCK_IDS.WOODEN_DOOR &&
      belowBlockId !== BLOCK_IDS.WOODEN_FENCE &&
      belowBlockId !== BLOCK_IDS.FENCE_GATE
  );
}

/** Validates block placement rules against the target voxel and supporting block below it. */
export function canPlaceBlockAt(
  placeBlockId: BlockId,
  targetCurrentBlockId: number,
  belowBlockId: number,
  replaceThinSnow = false
): boolean {
  const blockDef = BLOCKS[placeBlockId];
  if (!blockDef || !blockDef.placeable) return false;

  const isAirOrThinSnow =
    targetCurrentBlockId === BLOCK_IDS.AIR ||
    (replaceThinSnow && targetCurrentBlockId === BLOCK_IDS.SNOW_LAYER);

  if (placeBlockId === BLOCK_IDS.TORCH) {
    return isTorchSupportedOn(belowBlockId) && isAirOrThinSnow;
  }

  if (placeBlockId === BLOCK_IDS.WOODEN_DOOR || placeBlockId === BLOCK_IDS.BED) {
    return isDoorSupportedOn(belowBlockId) && isAirOrThinSnow;
  }

  if (placeBlockId === BLOCK_IDS.LILY_PAD) {
    return belowBlockId === BLOCK_IDS.WATER && targetCurrentBlockId === BLOCK_IDS.AIR;
  }

  if (placeBlockId === BLOCK_IDS.VINE || placeBlockId === BLOCK_IDS.LADDER) {
    return isAirOrThinSnow;
  }

  if (isLandPlant(placeBlockId)) {
    return isLandPlantSupportedOn(belowBlockId) && isAirOrThinSnow;
  }

  if (isWaterLoggedPlant(placeBlockId)) {
    return isWaterLoggedPlantSupportedOn(belowBlockId) && targetCurrentBlockId === BLOCK_IDS.WATER;
  }

  if (placeBlockId === BLOCK_IDS.CACTUS) {
    return isCactusSupportedOn(belowBlockId) && isAirOrThinSnow;
  }

  if (placeBlockId === BLOCK_IDS.SNOW_LAYER) {
    return isSnowLayerSupportedOn(belowBlockId) && targetCurrentBlockId === BLOCK_IDS.AIR;
  }

  return (
    targetCurrentBlockId === BLOCK_IDS.AIR ||
    !BLOCKS[targetCurrentBlockId]?.solid ||
    (replaceThinSnow && targetCurrentBlockId === BLOCK_IDS.SNOW_LAYER)
  );
}

export const SNOW_MAX_LAYERS = 8;
export const SNOW_NATURAL_MAX_LAYERS = 6;

export function getSnowLayerHeight(layers: number): number {
  return Math.max(1, Math.min(SNOW_MAX_LAYERS, Math.round(layers))) / SNOW_MAX_LAYERS;
}

export function canSnowAccumulateOn(blockId: number, biomeBlend = 0): boolean {
  if (blockId === BLOCK_IDS.SAND && biomeBlend > 0.68) {
    // Hot desert dunes do not accumulate snow layers
    return false;
  }
  return (
    blockId === BLOCK_IDS.GRASS_BLOCK ||
    blockId === BLOCK_IDS.DIRT ||
    blockId === BLOCK_IDS.SWAMP_MUD ||
    blockId === BLOCK_IDS.STONE ||
    blockId === BLOCK_IDS.COAL_ORE ||
    blockId === BLOCK_IDS.IRON_ORE ||
    blockId === BLOCK_IDS.GOLD_ORE ||
    blockId === BLOCK_IDS.DIAMOND_ORE ||
    blockId === BLOCK_IDS.WOOD ||
    blockId === BLOCK_IDS.SPRUCE_WOOD ||
    blockId === BLOCK_IDS.BIRCH_WOOD ||
    blockId === BLOCK_IDS.PLANKS ||
    blockId === BLOCK_IDS.SPRUCE_PLANKS ||
    blockId === BLOCK_IDS.BIRCH_PLANKS ||
    blockId === BLOCK_IDS.COBBLESTONE ||
    blockId === BLOCK_IDS.STONE_BRICKS ||
    blockId === BLOCK_IDS.LEAVES ||
    blockId === BLOCK_IDS.SPRUCE_LEAVES ||
    blockId === BLOCK_IDS.BIRCH_LEAVES ||
    blockId === BLOCK_IDS.GRAVEL ||
    blockId === BLOCK_IDS.SAND ||
    blockId === BLOCK_IDS.RUIN_BRICK ||
    blockId === BLOCK_IDS.CRAFTING_TABLE ||
    blockId === BLOCK_IDS.FURNACE ||
    blockId === BLOCK_IDS.STORAGE_CHEST
  );
}

export function isSnowLayerSupportedOn(belowBlockId: number, biomeBlend = 0): boolean {
  return canSnowAccumulateOn(belowBlockId, biomeBlend);
}

// 16x16 shuffled column permutation (indices 0..255 => lx = idx & 15, lz = idx >> 4)
// Combined with per-chunk, per-epoch bijective scrambling so snow falls/melts organically
// without any visible Bayer/checkerboard grid pattern while still covering every column uniformly.
function buildShuffledSnowSweepOrder16(): Uint8Array {
  const out = new Uint8Array(256);
  for (let i = 0; i < 256; i++) out[i] = i;
  let state = 0x9e3779b9;
  for (let i = 255; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export const SNOW_SWEEP_ORDER: Readonly<Uint8Array> = buildShuffledSnowSweepOrder16();

/**
 * Pure bijective column selector for chunk (cx, cz) at sweep step `cursor` (0..255).
 * For any fixed (cx, cz, epoch, seed), sweeping cursor 0..255 visits every column 0..255
 * exactly once in an organic, chunk-unique pseudo-random order (zero repeating grid pattern).
 */
export function getChunkSnowSweepColumn(
  cx: number,
  cz: number,
  cursor: number,
  epoch = 0,
  seed = 0
): number {
  let h =
    (Math.imul(cx | 0, 374761393) ^
      Math.imul(cz | 0, 668265263) ^
      Math.imul(epoch | 0, 2246822519) ^
      Math.imul(seed | 0, 3266489917)) >>>
    0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;

  const offset = h & 255;
  // Odd stride guarantees gcd(stride, 256) === 1 -> exact bijection on 0..255
  const stride = (((h >>> 8) & 127) << 1) | 1;
  const xorMask = (h >>> 16) & 255;
  const permuted = SNOW_SWEEP_ORDER[(Math.imul(cursor & 255, stride) + offset) & 255];
  return SNOW_SWEEP_ORDER[(permuted ^ xorMask) & 255];
}

export function stepSnowLayerGrowth(
  topBlockId: number,
  currentLayers: number,
  belowBlockId: number,
  biomeBlend = 0,
  maxNaturalLayers = SNOW_NATURAL_MAX_LAYERS
): { nextBlockId: number; nextLayers: number; changed: boolean } {
  if (topBlockId === BLOCK_IDS.SNOW_LAYER) {
    const cap = Math.max(1, Math.min(SNOW_MAX_LAYERS, maxNaturalLayers));
    if (currentLayers >= cap) {
      return { nextBlockId: BLOCK_IDS.SNOW_LAYER, nextLayers: currentLayers, changed: false };
    }
    return {
      nextBlockId: BLOCK_IDS.SNOW_LAYER,
      nextLayers: Math.min(cap, Math.max(1, currentLayers) + 1),
      changed: true,
    };
  }
  if (
    (topBlockId === BLOCK_IDS.AIR || isLandPlant(topBlockId)) &&
    canSnowAccumulateOn(belowBlockId, biomeBlend)
  ) {
    return { nextBlockId: BLOCK_IDS.SNOW_LAYER, nextLayers: 1, changed: true };
  }
  return { nextBlockId: topBlockId, nextLayers: currentLayers, changed: false };
}

// ============================================================================
// ANIMAL / LAND MOB WATER SWIMMING & KNOCKBACK PHYSICS (PURE)
// ============================================================================

export interface AnimalWaterMotionInput {
  posY: number;
  waterSurfaceY: number;
  velX: number;
  velY: number;
  velZ: number;
  desiredVx: number;
  desiredVz: number;
  knockbackTimer: number;
  submergeOffset?: number;
  dt: number;
}

export interface AnimalWaterMotionResult {
  velX: number;
  velY: number;
  velZ: number;
  knockbackTimer: number;
}

export function computeAnimalWaterMotion(input: AnimalWaterMotionInput): AnimalWaterMotionResult {
  const dt = Math.max(0.001, Math.min(0.1, input.dt));
  const submergeOffset = input.submergeOffset ?? 0.42;
  const targetFloatY = input.waterSurfaceY - submergeOffset;
  const nextKnockbackTimer = Math.max(0, input.knockbackTimer - dt);

  // Horizontal swimming velocity: preserve knockback impulse cleanly while knocked back,
  // otherwise steer smoothly toward desired swim velocity
  let velX = input.velX;
  let velZ = input.velZ;
  if (input.knockbackTimer > 0) {
    const kbDrag = Math.exp(-2.0 * dt);
    const steerBlend = Math.min(1, dt * 0.9);
    velX = velX * kbDrag + (input.desiredVx * 0.4 - velX * kbDrag) * steerBlend;
    velZ = velZ * kbDrag + (input.desiredVz * 0.4 - velZ * kbDrag) * steerBlend;
  } else {
    const swimBlend = Math.min(1, dt * 6.5);
    velX = velX + (input.desiredVx - velX) * swimBlend;
    velZ = velZ + (input.desiredVz - velZ) * swimBlend;
  }

  // Smooth spring-damped buoyancy so animals float with their head above the waterline
  // instead of oscillating wildly up and down in place
  const depthError = targetFloatY - input.posY;
  const springAccel = depthError * 26.0 - input.velY * 7.2;
  const rawVelY = input.velY + springAccel * dt;
  const velY = Math.max(-3.6, Math.min(4.2, rawVelY));

  return {
    velX,
    velY,
    velZ,
    knockbackTimer: nextKnockbackTimer,
  };
}

// ============================================================================
// CREATURE SNOW-AWARE HORIZONTAL STEPPING & LEDGE CLIMBING (PURE)
// ============================================================================

export interface CreatureStepInput {
  posY: number;
  onGround: boolean;
  inWater: boolean;
  bodyHeight?: number;
  gravity?: number;
  /** Returns `{ topY, isSnow }` if cell `cellY` in the target column is solid, or `null` if passable. */
  sampleCell: (cellY: number) => { topY: number; isSnow: boolean } | null;
}

export interface CreatureStepResult {
  moved: boolean;
  nextY: number;
  jumpVelY: number | null;
}

export function resolveCreatureHorizontalStep(input: CreatureStepInput): CreatureStepResult {
  const posY = input.posY;
  const bodyHeight = input.bodyHeight ?? 1.15;
  const gravity = input.gravity ?? 24;
  const eps = 0.04;

  // Scan the target column for the lowest walkable surface that has full headroom
  let standY = posY;
  let landingIsSnow = false;
  let obstructed = false;

  const minCell = Math.floor(posY) - 1;
  const maxCell = Math.floor(posY + 2.2 + bodyHeight);

  // Check if any solid cell overlaps our current vertical span [posY + eps, posY + bodyHeight]
  const findOverlapTop = (baseY: number): { topY: number; isSnow: boolean } | null => {
    const spanBot = baseY + eps;
    const spanTop = baseY + bodyHeight;
    let highest: { topY: number; isSnow: boolean } | null = null;
    for (let cy = Math.max(minCell, Math.floor(spanBot) - 1); cy <= Math.min(maxCell, Math.floor(spanTop)); cy++) {
      const cell = input.sampleCell(cy);
      if (!cell) continue;
      if (cell.topY > spanBot && cy < spanTop) {
        if (!highest || cell.topY > highest.topY) {
          highest = cell;
        }
      }
    }
    return highest;
  };

  const initialHit = findOverlapTop(posY);
  if (!initialHit) {
    // Completely clear horizontally at current elevation
    return { moved: true, nextY: posY, jumpVelY: null };
  }

  // Climb upward across stacked solid/snow cells until headroom is clear or climb limit exceeded
  standY = initialHit.topY;
  landingIsSnow = initialHit.isSnow;
  for (let iter = 0; iter < 3; iter++) {
    const delta = standY - posY;
    if (delta > 1.82) {
      obstructed = true;
      break;
    }
    const nextHit = findOverlapTop(standY);
    if (!nextHit) {
      obstructed = false;
      break;
    }
    if (nextHit.topY <= standY + 0.001) {
      obstructed = true;
      break;
    }
    standY = nextHit.topY;
    landingIsSnow = nextHit.isSnow;
    obstructed = iter === 2;
  }

  if (obstructed || findOverlapTop(standY)) {
    return { moved: false, nextY: posY, jumpVelY: null };
  }

  const deltaY = standY - posY;
  // Smooth step-up for thin/medium snow layers (up to 5 layers = 0.625m) or mid-jump ledge top-out
  if (deltaY <= 0.635) {
    return { moved: true, nextY: Math.max(posY, standY), jumpVelY: null };
  }

  // Maximum climbable ledge: 1-block solid step (<= 1.38m), or 1-block step topped with deep snow (<= 1.78m)
  // Full 2-block solid walls (deltaY >= 2.0m) stay strictly blocked.
  const maxClimb = landingIsSnow ? 1.78 : 1.38;
  if (deltaY > maxClimb) {
    return { moved: false, nextY: posY, jumpVelY: null };
  }

  // Shore climb-out directly onto bank when swimming
  if (input.inWater && deltaY <= 1.15) {
    return { moved: true, nextY: Math.max(posY, standY + 0.02), jumpVelY: 2.4 };
  }

  // Initiate a clean jump sized to reach above the snow-covered ledge so mid-air step-up completes smoothly
  if (input.onGround || input.inWater) {
    const neededApex = Math.max(1.18, deltaY - 0.32 + 0.56);
    const rawVel = Math.sqrt(2 * gravity * neededApex);
    const jumpVelY = Math.max(input.inWater ? 6.6 : 7.3, Math.min(9.35, rawVel));
    return { moved: false, nextY: posY, jumpVelY };
  }

  return { moved: false, nextY: posY, jumpVelY: null };
}

export function stepSnowLayerMelt(
  topBlockId: number,
  currentLayers: number
): { nextBlockId: number; nextLayers: number; changed: boolean } {
  if (topBlockId !== BLOCK_IDS.SNOW_LAYER) {
    return { nextBlockId: topBlockId, nextLayers: 0, changed: false };
  }
  if (currentLayers <= 1) {
    return { nextBlockId: BLOCK_IDS.AIR, nextLayers: 0, changed: true };
  }
  return { nextBlockId: BLOCK_IDS.SNOW_LAYER, nextLayers: currentLayers - 1, changed: true };
}

function overlapsBox(
  pMinX: number,
  pMaxX: number,
  pMinY: number,
  pMaxY: number,
  pMinZ: number,
  pMaxZ: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): boolean {
  return (
    pMaxX > minX &&
    pMinX < maxX &&
    pMaxY > minY &&
    pMinY < maxY &&
    pMaxZ > minZ &&
    pMinZ < maxZ
  );
}

export type CardinalFacing = 'N' | 'S' | 'E' | 'W';

export function normalizeCardinalFacing(f?: string, fallback: CardinalFacing = 'N'): CardinalFacing {
  return f === 'N' || f === 'S' || f === 'E' || f === 'W' ? f : fallback;
}

export function oppositeCardinal(f: CardinalFacing): CardinalFacing {
  if (f === 'N') return 'S';
  if (f === 'S') return 'N';
  if (f === 'E') return 'W';
  return 'E';
}

export function cardinalToOffset(f: CardinalFacing): [number, number] {
  if (f === 'N') return [0, -1];
  if (f === 'S') return [0, 1];
  if (f === 'E') return [1, 0];
  return [-1, 0];
}

function isPerpendicularCardinal(a: CardinalFacing, b: CardinalFacing): boolean {
  return (a === 'N' || a === 'S') !== (b === 'N' || b === 'S');
}

function stairQuadrantBox(
  a: CardinalFacing,
  b: CardinalFacing
): [number, number, number, number, number, number] {
  const ns = a === 'N' || a === 'S' ? a : b;
  const ew = a === 'E' || a === 'W' ? a : b;
  const x0 = ew === 'E' ? 0.5 : 0;
  const x1 = ew === 'E' ? 1 : 0.5;
  const z0 = ns === 'S' ? 0.5 : 0;
  const z1 = ns === 'S' ? 1 : 0.5;
  return [x0, 0.5, z0, x1, 1, z1];
}

function stairHalfBox(facing: CardinalFacing): [number, number, number, number, number, number] {
  if (facing === 'S') return [0, 0.5, 0.5, 1, 1, 1];
  if (facing === 'E') return [0.5, 0.5, 0, 1, 1, 1];
  if (facing === 'W') return [0, 0.5, 0, 0.5, 1, 1];
  return [0, 0.5, 0, 1, 1, 0.5]; // N
}

export type StairConnectionKind = 'straight' | 'outer' | 'inner';

/**
 * Computes Minecraft-style auto-connecting corner stair upper-step sub-boxes
 * (straight, outer 1-quadrant corner, or inner 3-quadrant L-corner) purely from
 * this stair's facing and its 4 horizontal neighbors' stair facings.
 */
export function resolveConnectedStairUpperBoxes(
  rawFacing: string | undefined,
  getNeighborStairFacing: (dx: number, dz: number) => CardinalFacing | null
): { kind: StairConnectionKind; boxes: Array<[number, number, number, number, number, number]> } {
  const f = normalizeCardinalFacing(rawFacing, 'N');
  const [bdx, bdz] = cardinalToOffset(f);
  const backF = getNeighborStairFacing(bdx, bdz);
  if (backF && isPerpendicularCardinal(f, backF)) {
    const [sdx, sdz] = cardinalToOffset(oppositeCardinal(backF));
    if (getNeighborStairFacing(sdx, sdz) !== f) {
      return { kind: 'outer', boxes: [stairQuadrantBox(f, backF)] };
    }
  }

  const opp = oppositeCardinal(f);
  const [fdx, fdz] = cardinalToOffset(opp);
  const frontF = getNeighborStairFacing(fdx, fdz);
  if (frontF && isPerpendicularCardinal(f, frontF)) {
    const [sdx, sdz] = cardinalToOffset(frontF);
    if (getNeighborStairFacing(sdx, sdz) !== f) {
      return { kind: 'inner', boxes: [stairHalfBox(f), stairQuadrantBox(opp, frontF)] };
    }
  }

  return { kind: 'straight', boxes: [stairHalfBox(f)] };
}

/**
 * Offset [dx, dz] from one half of a Double Storage Chest to its connected partner.
 * Standing in front of the chest (looking into its front face), 'left' is on the viewer's left
 * and 'right' is on the viewer's right.
 */
export function getDoubleChestPartnerOffset(
  rawFacing: string | undefined,
  chestHalf: 'left' | 'right'
): [number, number] {
  const f = normalizeCardinalFacing(rawFacing, 'S');
  let dx = 0;
  let dz = 0;
  if (f === 'S') {
    dx = 1;
  } else if (f === 'N') {
    dx = -1;
  } else if (f === 'E') {
    dz = -1;
  } else {
    dz = 1;
  }
  return chestHalf === 'left' ? [dx, dz] : [-dx, -dz];
}

/** Returns local AABB box(es) [x0, y0, z0, x1, y1, z1] inside [0..1] (y1 may be 1.55 for fences). */
export function getBlockCollisionBoxes(
  blockId: number,
  snowLayers = 1,
  meta?: BlockMeta
): Array<[number, number, number, number, number, number]> {
  if (blockId === BLOCK_IDS.CACTUS) {
    return [[CACTUS_INSET, 0, CACTUS_INSET, 1 - CACTUS_INSET, 1, 1 - CACTUS_INSET]];
  }
  if (blockId === BLOCK_IDS.SNOW_LAYER) {
    return [[0, 0, 0, 1, getSnowLayerHeight(snowLayers), 1]];
  }
  if (isSlabBlock(blockId)) {
    if (meta?.half === 'double') return [[0, 0, 0, 1, 1, 1]];
    if (meta?.half === 'top') return [[0, 0.5, 0, 1, 1, 1]];
    return [[0, 0, 0, 1, 0.5, 1]];
  }
  if (isStairBlock(blockId)) {
    const facing = meta?.facing ?? 'N';
    const upper: [number, number, number, number, number, number] =
      facing === 'S'
        ? [0, 0.5, 0.5, 1, 1, 1]
        : facing === 'E'
        ? [0.5, 0.5, 0, 1, 1, 1]
        : facing === 'W'
        ? [0, 0.5, 0, 0.5, 1, 1]
        : [0, 0.5, 0, 1, 1, 0.5]; // N
    return [[0, 0, 0, 1, 0.5, 1], upper];
  }
  if (blockId === BLOCK_IDS.WOODEN_FENCE) {
    return [[0.18, 0, 0.18, 0.82, 1.55, 0.82]];
  }
  if (blockId === BLOCK_IDS.FENCE_GATE) {
    if (meta?.open) return [];
    const facing = meta?.facing ?? 'N';
    if (facing === 'E' || facing === 'W') {
      return [[0.35, 0, 0, 0.65, 1.55, 1]];
    }
    return [[0, 0, 0.35, 1, 1.55, 0.65]];
  }
  if (blockId === BLOCK_IDS.WOODEN_DOOR) {
    const facing = meta?.facing ?? 'S';
    const open = Boolean(meta?.open);
    // Effective slab edge: closed sits on facing edge; open swings 90deg onto side jamb
    const edge: 'N' | 'S' | 'E' | 'W' = !open
      ? facing === 'N' || facing === 'S' || facing === 'E' || facing === 'W'
        ? facing
        : 'S'
      : facing === 'S'
      ? 'W'
      : facing === 'N'
      ? 'E'
      : facing === 'E'
      ? 'S'
      : 'N';
    if (edge === 'S') return [[0, 0, 0.82, 1, 1, 1]];
    if (edge === 'N') return [[0, 0, 0, 1, 1, 0.18]];
    if (edge === 'E') return [[0.82, 0, 0, 1, 1, 1]];
    return [[0, 0, 0, 0.18, 1, 1]];
  }
  if (blockId === BLOCK_IDS.STALACTITE) {
    return [[0.22, 0, 0.22, 0.78, 1, 0.78]];
  }
  if (blockId === BLOCK_IDS.BED) {
    return [[0, 0, 0, 1, 0.5625, 1]];
  }
  if (blockId === BLOCK_IDS.LILY_PAD) {
    return [[0.06, 0, 0.06, 0.94, 0.06, 0.94]];
  }
  if (blockId === BLOCK_IDS.VINE) {
    return [];
  }
  return [[0, 0, 0, 1, 1, 1]];
}

export function doesPlayerAabbOverlapBlock(
  px: number,
  py: number,
  pz: number,
  radius: number,
  height: number,
  bx: number,
  by: number,
  bz: number,
  blockId: number,
  contactMargin = 0,
  snowLayers = 1,
  meta?: BlockMeta
): boolean {
  const pMinX = px - radius;
  const pMaxX = px + radius;
  const pMinY = py;
  const pMaxY = py + height - 0.05;
  const pMinZ = pz - radius;
  const pMaxZ = pz + radius;

  const boxes = getBlockCollisionBoxes(blockId, snowLayers, meta);
  for (let i = 0; i < boxes.length; i++) {
    const [x0, y0, z0, x1, y1, z1] = boxes[i];
    if (
      overlapsBox(
        pMinX,
        pMaxX,
        pMinY,
        pMaxY,
        pMinZ,
        pMaxZ,
        bx + x0 - contactMargin,
        bx + x1 + contactMargin,
        by + y0 - contactMargin,
        by + y1 + contactMargin,
        bz + z0 - contactMargin,
        bz + z1 + contactMargin
      )
    ) {
      return true;
    }
  }
  return false;
}

export function findTouchingCactus(
  px: number,
  py: number,
  pz: number,
  radius: number,
  height: number,
  getBlock: (wx: number, wy: number, wz: number) => number,
  contactMargin = 0.045
): { wx: number; wy: number; wz: number } | null {
  const minX = Math.floor(px - radius - contactMargin);
  const maxX = Math.floor(px + radius + contactMargin);
  const minY = Math.floor(py - contactMargin);
  const maxY = Math.floor(py + height - 0.05 + contactMargin);
  const minZ = Math.floor(pz - radius - contactMargin);
  const maxZ = Math.floor(pz + radius + contactMargin);

  for (let by = minY; by <= maxY; by++) {
    for (let bz = minZ; bz <= maxZ; bz++) {
      for (let bx = minX; bx <= maxX; bx++) {
        const bid = getBlock(bx, by, bz);
        if (
          bid === BLOCK_IDS.CACTUS &&
          doesPlayerAabbOverlapBlock(px, py, pz, radius, height, bx, by, bz, bid, contactMargin)
        ) {
          return { wx: bx, wy: by, wz: bz };
        }
      }
    }
  }
  return null;
}

// ============================================================================
// REALISTIC HELD-TO-EAT STATE MACHINE
// ============================================================================

export const EAT_DURATION_SEC = 1.6;
export const EAT_BITE_INTERVAL_SEC = 0.32;

export function isEdibleNow(
  itemId: string | null | undefined,
  hunger: number,
  isCreative: boolean
): boolean {
  if (!itemId) return false;
  const def = ITEMS[itemId];
  if (!def || def.category !== 'food' || !def.hungerRestore) return false;
  return Math.round(hunger) < 20 || (def.healRestore ?? 0) > 0 || isCreative;
}

export function stepEatingProgress(
  state: { progress: number; biteTimer: number },
  canEat: boolean,
  dt: number
): { progress: number; biteTimer: number; biteTriggered: boolean; completed: boolean } {
  if (!canEat || dt <= 0) {
    return {
      progress: canEat ? state.progress : 0,
      biteTimer: canEat ? state.biteTimer : 0,
      biteTriggered: false,
      completed: false,
    };
  }

  const startedNow = state.progress <= 0;
  const nextProgress = Math.min(1, state.progress + dt / EAT_DURATION_SEC);
  let nextBiteTimer = state.biteTimer + dt;
  let biteTriggered = startedNow;
  if (nextBiteTimer >= EAT_BITE_INTERVAL_SEC) {
    nextBiteTimer -= EAT_BITE_INTERVAL_SEC;
    biteTriggered = true;
  }

  if (nextProgress >= 1) {
    return {
      progress: 0,
      biteTimer: 0,
      biteTriggered: true,
      completed: true,
    };
  }

  return {
    progress: nextProgress,
    biteTimer: nextBiteTimer,
    biteTriggered,
    completed: false,
  };
}

// ============================================================================
// WEATHER INTENSITY LEVELS (1 = WEAKEST .. 10 = STRONGEST)
// ============================================================================

export const WEATHER_INTENSITY_MIN = 1;
export const WEATHER_INTENSITY_MAX = 10;
export const DEFAULT_WEATHER_INTENSITY = 5;

export function clampWeatherIntensity(level: number): number {
  if (!Number.isFinite(level)) return DEFAULT_WEATHER_INTENSITY;
  return Math.max(WEATHER_INTENSITY_MIN, Math.min(WEATHER_INTENSITY_MAX, Math.round(level)));
}

export function getWeatherIntensityFactor(level: number): number {
  const clamped = Number.isFinite(level)
    ? Math.max(WEATHER_INTENSITY_MIN, Math.min(WEATHER_INTENSITY_MAX, level))
    : DEFAULT_WEATHER_INTENSITY;
  const norm = (clamped - WEATHER_INTENSITY_MIN) / (WEATHER_INTENSITY_MAX - WEATHER_INTENSITY_MIN);
  return 0.18 + 0.82 * Math.pow(norm, 1.15);
}

export function pickWeatherIntensity(weatherId: WeatherId, rng: () => number = Math.random): number {
  const r = Math.max(0, Math.min(0.999999, rng()));
  if (weatherId === 'thunderstorm') {
    return 6 + Math.floor(r * 5); // 6..10
  }
  if (weatherId === 'sunny' || weatherId === 'partly_cloudy') {
    return 1 + Math.floor(r * 8); // 1..8
  }
  return 2 + Math.floor(r * 9); // 2..10
}

export function scaleWeatherParamsByIntensity(base: WeatherParams, intensityLevel: number): WeatherParams {
  const f = getWeatherIntensityFactor(intensityLevel);
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  return {
    ...base,
    cloudDensity: Math.max(0.08, Math.min(0.99, base.cloudDensity * (0.68 + 0.36 * f))),
    cloudSpeed: base.cloudSpeed * (0.55 + 0.78 * f),
    cloudDarkness: clamp01(base.cloudDarkness * (0.52 + 0.56 * f)),
    precipIntensity: base.precipIntensity > 0 ? Math.max(0.08, clamp01(base.precipIntensity * (0.20 + 0.95 * f))) : 0,
    lightMultiplier: 1.0 - (1.0 - base.lightMultiplier) * (0.52 + 0.56 * f),
    fogMultiplier: 1.0 + (base.fogMultiplier - 1.0) * (0.42 + 0.82 * f),
    windSpeed: base.windSpeed * (0.42 + 0.92 * f),
    wetnessTarget: base.wetnessTarget > 0 ? clamp01(base.wetnessTarget * (0.48 + 0.58 * f)) : 0,
    snowTarget: base.snowTarget > 0 ? clamp01(base.snowTarget * (0.48 + 0.58 * f)) : 0,
  };
}

// ============================================================================
// BOW DRAW STATE MACHINE & BALLISTIC SHOT PARAMETERS
// ============================================================================

export const BOW_FULL_DRAW_SEC = 0.85;
export const BOW_MIN_DRAW_SEC = 0.15;
export const BOW_MIN_CHARGE = BOW_MIN_DRAW_SEC / BOW_FULL_DRAW_SEC;

export function stepBowDraw(
  progress: number,
  isHolding: boolean,
  hasArrows: boolean,
  dt: number
): { progress: number; readyToFire: boolean } {
  if (!isHolding || !hasArrows) {
    return { progress: 0, readyToFire: false };
  }
  const safeDt = Math.max(0, dt);
  const next = Math.min(1, Math.max(0, progress) + safeDt / BOW_FULL_DRAW_SEC);
  return {
    progress: next,
    readyToFire: next >= BOW_MIN_CHARGE,
  };
}

export function computeBowShotParams(charge: number): {
  speed: number;
  damage: number;
  crit: boolean;
} {
  const c = Math.max(0, Math.min(1, charge));
  const curved = Math.pow(c, 0.85);
  const speed = 14 + curved * 22; // 14..36 m/s
  const crit = c >= 0.92;
  const rawDamage = 3 + curved * 6.5 + (crit ? 0.5 : 0); // 3..10 HP
  return {
    speed: Number(speed.toFixed(2)),
    damage: Number(rawDamage.toFixed(2)),
    crit,
  };
}

// ============================================================================
// CONTAINER DROP EXTRACTION (CHESTS & FURNACES ON DESTRUCTION)
// ============================================================================

/**
 * Extracts all non-empty item stacks from a container (chest or furnace) when
 * destroyed, preserving itemId, count, durability, and treasureTarget so no
 * stored contents ever vanish when the block is broken.
 */
export function extractContainerDropStacks(slots: SlotArray | null | undefined): InventorySlot[] {
  if (!slots || slots.length === 0) return [];
  const drops: InventorySlot[] = [];
  for (const slot of slots) {
    if (!slot || slot.count <= 0) continue;
    drops.push({
      itemId: slot.itemId,
      count: slot.count,
      ...(slot.durability !== undefined ? { durability: slot.durability } : {}),
      ...(slot.treasureTarget ? { treasureTarget: { ...slot.treasureTarget } } : {}),
    });
  }
  return drops;
}

// ============================================================================
// MODERATED NIGHT & DARK CAVE HOSTILE SPAWN CAP + CAVE SPAWN VALIDATOR
// ============================================================================

export const CAVE_SPAWN_MAX_BLOCK_LIGHT = 4;

export interface CaveSpawnWorldSampler {
  getBlock(wx: number, wy: number, wz: number): number;
  isWater(wx: number, wy: number, wz: number): boolean;
  isSkyExposed(wx: number, wy: number, wz: number): boolean;
  getBlockLight(wx: number, wy: number, wz: number): number;
}

export function isValidDarkCaveSpawn(
  world: CaveSpawnWorldSampler,
  bx: number,
  by: number,
  bz: number,
  surfaceY: number,
  maxBlockLight = CAVE_SPAWN_MAX_BLOCK_LIGHT
): boolean {
  if (by < 2 || by > surfaceY - 3) return false;
  // Must be truly sheltered underground (not open to sky)
  if (world.isSkyExposed(bx, by, bz) || world.isSkyExposed(bx, by + 1, bz)) return false;
  // Must be dark (torches / lanterns suppress spawns)
  if (world.getBlockLight(bx, by, bz) > maxBlockLight) return false;
  // Must stand on solid, walkable, non-hazardous ground
  const floorId = world.getBlock(bx, by - 1, bz);
  const floorDef = BLOCKS[floorId];
  if (
    !floorDef?.solid ||
    floorId === BLOCK_IDS.CACTUS ||
    floorId === BLOCK_IDS.LEAVES ||
    floorId === BLOCK_IDS.SNOW_LAYER ||
    floorId === BLOCK_IDS.STALACTITE ||
    world.isWater(bx, by - 1, bz)
  ) {
    return false;
  }
  // Needs 2 blocks of non-solid, non-water headroom for Zombie/Skeleton
  const feetId = world.getBlock(bx, by, bz);
  const headId = world.getBlock(bx, by + 1, bz);
  if (BLOCKS[feetId]?.solid || BLOCKS[headId]?.solid) return false;
  if (world.isWater(bx, by, bz) || world.isWater(bx, by + 1, bz)) return false;
  return true;
}

/**
 * Scans an underground column (bx, bz) near preferredY (expanding outward up to
 * searchHalfSpan) for a dark, dry, walkable cave floor where a Zombie or
 * Skeleton can safely spawn.
 */
export function findDarkCaveSpawnY(
  world: CaveSpawnWorldSampler,
  bx: number,
  bz: number,
  surfaceY: number,
  preferredY: number,
  searchHalfSpan = 28,
  maxBlockLight = CAVE_SPAWN_MAX_BLOCK_LIGHT
): number | null {
  const maxY = Math.floor(surfaceY) - 3;
  if (maxY < 2) return null;
  const centerY = Math.max(2, Math.min(maxY, Math.floor(preferredY)));

  for (let offset = 0; offset <= searchHalfSpan; offset++) {
    const candidates = offset === 0 ? [centerY] : [centerY - offset, centerY + offset];
    for (const cy of candidates) {
      if (cy < 2 || cy > maxY) continue;
      if (isValidDarkCaveSpawn(world, bx, cy, bz, surfaceY, maxBlockLight)) {
        return cy;
      }
    }
  }
  return null;
}

export function computeHostileNightCap(
  aggressionLevel: number,
  isNight: boolean,
  gpuScaleFactor: number,
  playerUnderground = false
): number {
  const agg = Math.max(0, Math.min(1, aggressionLevel));
  const scale = Math.max(0.4, Math.min(1, gpuScaleFactor));
  if (!isNight) {
    if (playerUnderground) {
      // Active hostile budget inside dark underground caves even during daytime (2..6)
      return Math.max(2, Math.min(AI_CONFIG.maxHostiles, Math.round((2 + agg * 4) * scale)));
    }
    return Math.max(1, Math.round(1 * scale));
  }
  // Moderated simultaneous cap: 3..7 hostiles at full GPU scale (down from 9..14)
  return Math.max(2, Math.min(AI_CONFIG.maxHostiles, Math.round((2 + agg * 5) * scale)));
}

// ============================================================================
// SNEAK EDGE PROTECTION (CROUCH-BRIDGING SAFE GUARD)
// ============================================================================

export type SolidTopSampler = (bx: number, by: number, bz: number) => number | null;

/**
 * Checks whether the player's horizontal AABB footprint at (x, y, z) has at
 * least one solid block top surface within [y - maxDrop, y + 0.08].
 * Allows natural crouch-bridging overhang up to the player hitbox edge without
 * letting the player step off ledges or high scaffolds.
 */
export function hasSneakGroundSupport(
  x: number,
  y: number,
  z: number,
  radius: number,
  sampleSolidTopY: SolidTopSampler,
  maxDrop = 0.65
): boolean {
  const safeR = Math.max(0.05, radius - 0.02);
  const minX = Math.floor(x - safeR);
  const maxX = Math.floor(x + safeR);
  const minZ = Math.floor(z - safeR);
  const maxZ = Math.floor(z + safeR);
  const minCheckY = Math.floor(y - maxDrop - 0.05);
  const maxCheckY = Math.floor(y + 0.05);

  for (let bx = minX; bx <= maxX; bx++) {
    for (let bz = minZ; bz <= maxZ; bz++) {
      for (let by = maxCheckY; by >= minCheckY; by--) {
        const topY = sampleSolidTopY(bx, by, bz);
        if (topY === null) continue;
        if (topY >= y - maxDrop && topY <= y + 0.08) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Clamps a single-axis horizontal move (from curPos to targetPos along X or Z)
 * so a sneaking player stops cleanly right at a ledge edge rather than falling.
 */
export function resolveSneakAxisMove(params: {
  curX: number;
  curY: number;
  curZ: number;
  targetX: number;
  targetZ: number;
  radius: number;
  sampleSolidTopY: SolidTopSampler;
  maxDrop?: number;
}): { x: number; z: number; blocked: boolean } {
  const { curX, curY, curZ, targetX, targetZ, radius, sampleSolidTopY, maxDrop = 0.65 } = params;

  if (hasSneakGroundSupport(targetX, curY, targetZ, radius, sampleSolidTopY, maxDrop)) {
    return { x: targetX, z: targetZ, blocked: false };
  }

  // If the player is already unsupported (e.g., pushed or standing mid-air), don't freeze them
  if (!hasSneakGroundSupport(curX, curY, curZ, radius, sampleSolidTopY, maxDrop)) {
    return { x: targetX, z: targetZ, blocked: false };
  }

  // Bisect between current supported position and unsupported target to stop snugly at the edge
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) * 0.5;
    const mx = curX + (targetX - curX) * mid;
    const mz = curZ + (targetZ - curZ) * mid;
    if (hasSneakGroundSupport(mx, curY, mz, radius, sampleSolidTopY, maxDrop)) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const safeFrac = lo * 0.96;
  return {
    x: curX + (targetX - curX) * safeFrac,
    z: curZ + (targetZ - curZ) * safeFrac,
    blocked: true,
  };
}

// ============================================================================
// LADDER CLIMBING PHYSICS & SHIELD BLOCKING MATH (PURE)
// ============================================================================

export const LADDER_CLIMB_UP_SPEED = 3.6;
export const LADDER_DESCEND_SPEED = -2.4;

export function stepLadderClimbVelocity(params: {
  climbingUp: boolean;
  holdingSneak: boolean;
  currentVy: number;
  dt: number;
}): number {
  const dt = Math.max(0.001, Math.min(0.1, params.dt));
  const targetVy = params.climbingUp
    ? LADDER_CLIMB_UP_SPEED
    : params.holdingSneak
    ? 0
    : LADDER_DESCEND_SPEED;
  return params.currentVy + (targetVy - params.currentVy) * Math.min(1, dt * 14);
}

export interface ShieldBlockInput {
  isBlocking: boolean;
  playerX: number;
  playerZ: number;
  playerForwardX: number;
  playerForwardZ: number;
  sourceX: number;
  sourceZ: number;
  rawDamage: number;
  attackKind: 'generic' | 'melee' | 'arrow' | 'cactus' | 'explosion';
}

export interface ShieldBlockResult {
  blocked: boolean;
  remainingDamage: number;
  durabilityCost: number;
  knockbackScale: number;
  staggerAttacker: boolean;
}

/**
 * Evaluates frontal shield defense against skeleton arrows, melee strikes, and Creeper blasts.
 * Frontal arc: dot(playerForwardXZ, dirToAttackerXZ) >= 0.15 (~162 deg coverage).
 * Environmental damage (cactus, fall/generic) bypasses the shield.
 */
export function evaluateShieldBlock(input: ShieldBlockInput): ShieldBlockResult {
  if (
    !input.isBlocking ||
    input.rawDamage <= 0 ||
    (input.attackKind !== 'arrow' && input.attackKind !== 'melee' && input.attackKind !== 'explosion')
  ) {
    return {
      blocked: false,
      remainingDamage: input.rawDamage,
      durabilityCost: 0,
      knockbackScale: 1.0,
      staggerAttacker: false,
    };
  }

  const dx = input.sourceX - input.playerX;
  const dz = input.sourceZ - input.playerZ;
  const dist = Math.hypot(dx, dz);
  const fLen = Math.hypot(input.playerForwardX, input.playerForwardZ);
  if (dist < 1e-4 || fLen < 1e-4) {
    return {
      blocked: false,
      remainingDamage: input.rawDamage,
      durabilityCost: 0,
      knockbackScale: 1.0,
      staggerAttacker: false,
    };
  }

  const dot = (dx / dist) * (input.playerForwardX / fLen) + (dz / dist) * (input.playerForwardZ / fLen);
  if (dot < 0.15) {
    return {
      blocked: false,
      remainingDamage: input.rawDamage,
      durabilityCost: 0,
      knockbackScale: 1.0,
      staggerAttacker: false,
    };
  }

  if (input.attackKind === 'explosion') {
    const reduced = Math.round(input.rawDamage * 0.25 * 2) / 2;
    return {
      blocked: true,
      remainingDamage: reduced,
      durabilityCost: Math.max(2, Math.ceil(input.rawDamage * 0.5)),
      knockbackScale: 0.4,
      staggerAttacker: false,
    };
  }

  const durabilityCost =
    input.attackKind === 'arrow' ? 1 : Math.max(1, Math.ceil(input.rawDamage * 0.5));

  return {
    blocked: true,
    remainingDamage: 0,
    durabilityCost,
    knockbackScale: input.attackKind === 'arrow' ? 0.18 : 0.32,
    staggerAttacker: input.attackKind === 'melee',
  };
}

// ============================================================================
// BED, SLEEP, SPIDER, CREEPER, WOLF & ANIMAL BREEDING RULES (PURE)
// ============================================================================

/**
 * Returns horizontal offset [dx, dz] from a bed block to its partner block.
 * `facing` points from the foot half toward the head half.
 */
export function getBedPartnerOffset(
  rawFacing: string | undefined,
  bedPart: 'head' | 'foot' = 'foot'
): [number, number] {
  const f = normalizeCardinalFacing(rawFacing, 'N');
  const [dx, dz] = cardinalToOffset(f);
  return bedPart === 'foot' ? [dx, dz] : [-dx, -dz];
}

export interface SleepEligibility {
  allowed: boolean;
  reason?: 'daytime' | 'monsters';
}

/**
 * Players may sleep at dusk/night (sun elevation <= 0.08) or during a thunderstorm,
 * provided no hostile mob is lurking nearby (within 8 blocks).
 */
export function canSleepNow(
  timeOfDay: number,
  weatherId: WeatherId,
  hasNearbyHostiles: boolean
): SleepEligibility {
  const sunElev = computeSunDirection(timeOfDay).y;
  const isNightOrDusk = sunElev <= 0.08;
  const isStorm = weatherId === 'thunderstorm';
  if (!isNightOrDusk && !isStorm) {
    return { allowed: false, reason: 'daytime' };
  }
  if (hasNearbyHostiles) {
    return { allowed: false, reason: 'monsters' };
  }
  return { allowed: true };
}

/**
 * Spiders are hostile in darkness (night or shaded caves) or after being provoked by the player.
 */
export function isSpiderHostileAt(
  sunElevation: number,
  provokedUntil: number,
  simTime: number,
  isShelteredDark = false
): boolean {
  return sunElevation <= 0.08 || isShelteredDark || provokedUntil > simTime;
}

/**
 * Distance-attenuated Creeper blast damage (0 at or beyond radius).
 */
export function computeExplosionDamage(
  distance: number,
  radius: number,
  maxDamage = 14
): number {
  if (radius <= 0 || distance >= radius) return 0;
  const norm = Math.max(0, 1 - Math.max(0, distance) / radius);
  return Math.round(maxDamage * Math.pow(norm, 1.35) * 2) / 2;
}

const NATURE_FLOWER_ITEMS = new Set<string>([
  'dandelion',
  'rose',
  'daisy',
  'cornflower',
  'tulip_orange',
  'bluebell',
  'lavender',
]);

const GRAZER_BREED_ITEMS = new Set<string>(['tall_grass', ...NATURE_FLOWER_ITEMS]);
const PIG_BREED_ITEMS = new Set<string>([...NATURE_FLOWER_ITEMS, 'apple', 'golden_apple']);

export function canFeedAnimalItem(
  species: 'pig' | 'sheep' | 'cow' | 'chicken' | string,
  itemId: string | null | undefined
): boolean {
  if (!itemId) return false;
  if (species === 'pig') return PIG_BREED_ITEMS.has(itemId);
  if (species === 'cow' || species === 'sheep' || species === 'chicken') {
    return GRAZER_BREED_ITEMS.has(itemId);
  }
  return false;
}

export function canTameWolfItem(itemId: string | null | undefined): boolean {
  return itemId === 'bone';
}

const WOLF_MEAT_HEAL: Record<string, number> = {
  raw_pork: 4,
  cooked_pork: 8,
  raw_beef: 4,
  cooked_beef: 8,
  raw_mutton: 4,
  cooked_mutton: 7,
  raw_chicken: 3,
  cooked_chicken: 6,
  rotten_flesh: 2,
};

export function getWolfMeatHealAmount(itemId: string | null | undefined): number {
  if (!itemId) return 0;
  return WOLF_MEAT_HEAL[itemId] ?? 0;
}






