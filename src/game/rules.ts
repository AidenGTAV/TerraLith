// ============================================================================
// PURE GAME RULES: INVENTORY, CRAFTING, MINING, COMBAT & SURVIVAL MATH
// ============================================================================

import {
  BLOCKS,
  FUEL_BURN_TIMES,
  ITEMS,
  MAX_STACK,
  RECIPES,
  SMELTING_RECIPES,
  type BlockId,
  type RecipeDef,
} from './constants';

export interface InventorySlot {
  itemId: string;
  count: number;
  durability?: number;
}

export type SlotArray = (InventorySlot | null)[];

export function createInitialInventory(): SlotArray {
  return new Array(36).fill(null); // 0..8 = Hotbar, 9..35 = Main Inventory
}

export function cloneSlots(slots: SlotArray): SlotArray {
  return slots.map((s) => (s ? { ...s } : null));
}

export function createSlotItem(itemId: string, count: number, durability?: number): InventorySlot {
  const maxDur = ITEMS[itemId]?.maxDurability;
  if (maxDur !== undefined) {
    return { itemId, count, durability: durability ?? maxDur };
  }
  return { itemId, count };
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

export function addItemToInventory(
  slots: SlotArray,
  itemId: string,
  amount: number,
  durability?: number
): { slots: SlotArray; remaining: number } {
  const def = ITEMS[itemId];
  if (!def || amount <= 0) return { slots, remaining: amount };
  const next = cloneSlots(slots);
  const maxStack = def.maxStack || MAX_STACK;
  let rem = amount;

  // 1. Fill existing stacks
  for (let i = 0; i < next.length && rem > 0; i++) {
    const slot = next[i];
    if (slot && slot.itemId === itemId && slot.count < maxStack) {
      const add = Math.min(rem, maxStack - slot.count);
      slot.count += add;
      rem -= add;
    }
  }

  // 2. Fill empty slots (hotbar 0..8 first, then 9..35)
  for (let i = 0; i < next.length && rem > 0; i++) {
    if (!next[i]) {
      const add = Math.min(rem, maxStack);
      next[i] = createSlotItem(itemId, add, durability);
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
      if (dst && dst.itemId === target.itemId && dst.count < maxStack) {
        const add = Math.min(rem, maxStack - dst.count);
        dst.count += add;
        rem -= add;
      }
    }
    for (let i = start; i < end && rem > 0; i++) {
      if (!next[i]) {
        const add = Math.min(rem, maxStack);
        next[i] = createSlotItem(target.itemId, add, target.durability);
        rem -= add;
      }
    }
    next[slotIndex] = rem > 0 ? createSlotItem(target.itemId, rem, target.durability) : null;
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
      if (cursor.itemId === target.itemId) {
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
      return { slots: next, cursor: createSlotItem(target.itemId, take, target.durability) };
    }
    if (cursor && !target) {
      next[slotIndex] = createSlotItem(cursor.itemId, 1, cursor.durability);
      const rem = cursor.count - 1;
      return { slots: next, cursor: rem > 0 ? { ...cursor, count: rem } : null };
    }
    if (cursor && target && cursor.itemId === target.itemId) {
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

// Match a 2x2 or 3x3 crafting grid against RECIPES
export function matchCraftingRecipe(
  grid: (InventorySlot | null)[],
  gridSize: 2 | 3 = 2
): RecipeDef | null {
  const counts: Record<string, number> = {};
  let total = 0;
  for (const cell of grid) {
    if (cell && cell.count > 0) {
      counts[cell.itemId] = (counts[cell.itemId] || 0) + 1;
      total++;
    }
  }
  if (total === 0) return null;

  const trimmed = trimGridPattern(grid, gridSize);

  for (const recipe of RECIPES) {
    if (recipe.requiresTable && gridSize < 3) continue;

    if (recipe.shapeless && recipe.ingredients) {
      const keys = Object.keys(recipe.ingredients);
      const countKeys = Object.keys(counts);
      if (keys.length !== countKeys.length) continue;
      let match = true;
      for (const k of keys) {
        if (counts[k] !== recipe.ingredients[k]) {
          match = false;
          break;
        }
      }
      if (match) return recipe;
    } else if (trimmed) {
      if (trimmed.cols !== recipe.patternCols || trimmed.rows !== recipe.patternRows) continue;
      const exactMatch = recipe.pattern.every((expected, i) => trimmed.cells[i] === expected);
      if (exactMatch) return recipe;

      // Horizontal mirror across recipe rows
      let mirrorMatch = true;
      for (let r = 0; r < recipe.patternRows && mirrorMatch; r++) {
        for (let c = 0; c < recipe.patternCols; c++) {
          const mirroredIdx = r * recipe.patternCols + (recipe.patternCols - 1 - c);
          if (trimmed.cells[r * recipe.patternCols + c] !== recipe.pattern[mirroredIdx]) {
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

export function canCraftQuickRecipe(slots: SlotArray, recipe: RecipeDef): boolean {
  if (!recipe.ingredients) return false;
  for (const [itemId, req] of Object.entries(recipe.ingredients)) {
    let have = 0;
    for (const s of slots) {
      if (s && s.itemId === itemId) have += s.count;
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
      if (s && s.itemId === itemId) {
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
    (block.materialClass === 'grass' || block.materialClass === 'dirt' || block.materialClass === 'sand')
  ) {
    speedMult = tool.miningMultiplier ?? 2.4;
  } else if (tool?.toolKind === 'sword' && (block.materialClass === 'leaf' || block.materialClass === 'plant')) {
    speedMult = 2.5;
  }
  return block.hardness / speedMult;
}

export function getBlockDrop(blockId: BlockId, heldItemId: string | null): string | null {
  const block = BLOCKS[blockId];
  if (!block || !block.drop) return null;
  if (block.requiredTool === 'pickaxe') {
    const tool = heldItemId ? ITEMS[heldItemId] : null;
    if (tool?.toolKind !== 'pickaxe') return null;
  }
  return block.drop;
}

export function getMeleeDamage(heldItemId: string | null, targetKind: 'zombie' | 'animal'): number {
  const item = heldItemId ? ITEMS[heldItemId] : null;
  if (!item || !item.attackDamage) return 1.5; // bare fist
  if (targetKind === 'zombie') {
    if (item.toolKind === 'sword') return item.attackDamage + 2; // Sword bonus vs zombies (§9)
    if (item.toolKind === 'pickaxe') return Math.max(1.5, item.attackDamage - 1); // Pickaxe reduced vs zombies (§9)
  }
  return item.attackDamage;
}

export interface SurvivalTickInput {
  health: number; // 0..20 (10 hearts * 2)
  hunger: number; // 0..20 (10 drumsticks * 2)
  dt: number;
  sprinting: boolean;
  jumping: boolean;
}

export function stepSurvivalVitals(state: SurvivalTickInput): { health: number; hunger: number; starvedTick: boolean } {
  let { health, hunger } = state;
  const drainRate = 0.015 + (state.sprinting ? 0.065 : 0) + (state.jumping ? 0.04 : 0);
  hunger = Math.max(0, hunger - drainRate * state.dt);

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

  return { health, hunger, starvedTick };
}

export function canSprintWithHunger(hunger: number, isCreative: boolean): boolean {
  if (isCreative) return true;
  return hunger >= 6; // 3 full points (= 6 half-drumsticks out of 20)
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
