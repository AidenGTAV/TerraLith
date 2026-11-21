// ============================================================================
// ACTION-BASED KEYBINDINGS: DEFAULTS, CONFLICT SWAPPING, MATCHING, FORMATTING
// ============================================================================

import {
  DEFAULT_KEY_BINDINGS,
  type KeyAction,
  type KeyBindings,
  type Language,
} from './constants';

export const KEY_ACTION_ORDER: KeyAction[] = [
  'moveForward',
  'moveBackward',
  'moveLeft',
  'moveRight',
  'jump',
  'sprint',
  'sneak',
  'inventory',
  'dropItem',
  'openChat',
  'togglePerspective',
  'toggleMute',
  'toggleHud',
  'screenshot',
  'toggleDebug',
  'cycleQuality',
  'toggleAiDebug',
];

export const UNBINDABLE_KEY_CODES = new Set<string>(['Escape']);

const MODIFIER_MIRROR: Record<string, string> = {
  ShiftLeft: 'ShiftRight',
  ShiftRight: 'ShiftLeft',
  ControlLeft: 'ControlRight',
  ControlRight: 'ControlLeft',
  AltLeft: 'AltRight',
  AltRight: 'AltLeft',
};

const ARROW_FALLBACK: Partial<Record<KeyAction, string>> = {
  moveForward: 'ArrowUp',
  moveBackward: 'ArrowDown',
  moveLeft: 'ArrowLeft',
  moveRight: 'ArrowRight',
};

/** Merges partial or legacy keybinding maps safely onto DEFAULT_KEY_BINDINGS. */
export function normalizeKeyBindings(raw?: Partial<Record<string, string>> | null): KeyBindings {
  const next: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  if (!raw || typeof raw !== 'object') return next;
  for (const action of KEY_ACTION_ORDER) {
    const candidate = raw[action];
    if (typeof candidate === 'string' && candidate.trim().length > 0 && !UNBINDABLE_KEY_CODES.has(candidate)) {
      next[action] = candidate.trim();
    }
  }
  return next;
}

/** Checks whether a specific KeyboardEvent.code triggers the given action. */
export function matchesAction(code: string, action: KeyAction, bindings: KeyBindings): boolean {
  const bound = bindings[action];
  if (code === bound) return true;

  // Accept mirror modifier (e.g. ControlRight when bound to ControlLeft) unless explicitly bound elsewhere
  const mirror = MODIFIER_MIRROR[bound];
  if (mirror && code === mirror) {
    const mirrorBoundElsewhere = KEY_ACTION_ORDER.some((a) => a !== action && bindings[a] === mirror);
    if (!mirrorBoundElsewhere) return true;
  }

  // Keep Arrow keys as secondary fallback for movement when not explicitly bound to another action
  const arrowFallback = ARROW_FALLBACK[action];
  if (arrowFallback && code === arrowFallback) {
    const arrowBoundElsewhere = KEY_ACTION_ORDER.some((a) => a !== action && bindings[a] === arrowFallback);
    if (!arrowBoundElsewhere) return true;
  }

  return false;
}

/** Checks whether any currently pressed key in `heldKeys` satisfies `action`. */
export function isActionHeldInSet(heldKeys: Set<string>, action: KeyAction, bindings: KeyBindings): boolean {
  const bound = bindings[action];
  if (heldKeys.has(bound)) return true;

  const mirror = MODIFIER_MIRROR[bound];
  if (mirror && heldKeys.has(mirror)) {
    const mirrorBoundElsewhere = KEY_ACTION_ORDER.some((a) => a !== action && bindings[a] === mirror);
    if (!mirrorBoundElsewhere) return true;
  }

  const arrowFallback = ARROW_FALLBACK[action];
  if (arrowFallback && heldKeys.has(arrowFallback)) {
    const arrowBoundElsewhere = KEY_ACTION_ORDER.some((a) => a !== action && bindings[a] === arrowFallback);
    if (!arrowBoundElsewhere) return true;
  }

  return false;
}

/** Rebinds `action` to `newCode`, automatically swapping if `newCode` is already bound elsewhere. */
export function rebindAction(
  bindings: KeyBindings,
  action: KeyAction,
  newCode: string
): { bindings: KeyBindings; swappedWith: KeyAction | null; rejected: boolean } {
  if (!newCode || UNBINDABLE_KEY_CODES.has(newCode)) {
    return { bindings, swappedWith: null, rejected: true };
  }
  if (bindings[action] === newCode) {
    return { bindings, swappedWith: null, rejected: false };
  }

  const next: KeyBindings = { ...bindings };
  const conflict = KEY_ACTION_ORDER.find((other) => other !== action && bindings[other] === newCode) ?? null;
  if (conflict) {
    next[conflict] = bindings[action];
  }
  next[action] = newCode;
  return { bindings: next, swappedWith: conflict, rejected: false };
}

/** Human-readable localized label for a physical KeyboardEvent.code. */
export function formatKeyCode(code: string, lang: Language = 'de'): string {
  const de = lang !== 'en';
  if (code === 'ControlLeft') return de ? 'STRG' : 'Ctrl';
  if (code === 'ControlRight') return de ? 'STRG (R)' : 'R-Ctrl';
  if (code === 'ShiftLeft') return de ? 'SHIFT' : 'Shift';
  if (code === 'ShiftRight') return de ? 'SHIFT (R)' : 'R-Shift';
  if (code === 'AltLeft') return 'Alt';
  if (code === 'AltRight') return de ? 'AltGr' : 'R-Alt';
  if (code === 'Space') return de ? 'Leertaste' : 'Space';
  if (code === 'Tab') return 'Tab';
  if (code === 'CapsLock') return de ? 'Feststell' : 'Caps';
  if (code === 'Enter' || code === 'NumpadEnter') return 'Enter';
  if (code === 'Backspace') return de ? 'Rücktaste' : 'Backspace';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

/** Compact localized movement cluster label (e.g. "WASD", "ZQSD", or "↑/←/↓/→"). */
export function formatMovementKeys(bindings: KeyBindings, lang: Language = 'de'): string {
  const labels = [
    formatKeyCode(bindings.moveForward, lang),
    formatKeyCode(bindings.moveLeft, lang),
    formatKeyCode(bindings.moveBackward, lang),
    formatKeyCode(bindings.moveRight, lang),
  ];
  const allSingleChar = labels.every((l) => l.length === 1);
  return allSingleChar ? labels.join('') : labels.join('/');
}

/** Dynamic footer summary for the Main Menu based on current keybindings. */
export function formatMainMenuControlsHint(bindings: KeyBindings, lang: Language = 'de'): string {
  const persp = formatKeyCode(bindings.togglePerspective, lang);
  const inv = formatKeyCode(bindings.inventory, lang);
  const drop = formatKeyCode(bindings.dropItem, lang);
  const shot = formatKeyCode(bindings.screenshot, lang);
  const hud = formatKeyCode(bindings.toggleHud, lang);
  if (lang === 'en') {
    return `${persp} = 3D Camera · ${inv} = Inventory · ${drop} = Drop · ${shot} = Photo · ${hud} = HUD`;
  }
  return `${persp} = 3D-Kamera · ${inv} = Inventar · ${drop} = Wegwerfen · ${shot} = Foto · ${hud} = HUD`;
}

/** Dynamic pointer-lock banner text in the HUD based on current keybindings. */
export function formatPointerLockPrompt(bindings: KeyBindings, lang: Language = 'de'): string {
  const move = formatMovementKeys(bindings, lang);
  const drop = formatKeyCode(bindings.dropItem, lang);
  const persp = formatKeyCode(bindings.togglePerspective, lang);
  if (lang === 'en') {
    return `Click into the world for mouse look (${move} · LMB Mine · RMB Place · ${drop} Drop · ${persp} Camera)`;
  }
  return `Klicke in die Welt für Maus-Steuerung (${move} · LMB Abbau · RMB Platzieren · ${drop} Wegwerfen · ${persp} Kamera)`;
}

/** Dynamic boat riding HUD hint based on current movement & jump keybindings. */
export function formatBoatHint(bindings: KeyBindings, lang: Language = 'de'): string {
  const fwd = formatKeyCode(bindings.moveForward, lang);
  const back = formatKeyCode(bindings.moveBackward, lang);
  const left = formatKeyCode(bindings.moveLeft, lang);
  const right = formatKeyCode(bindings.moveRight, lang);
  const jump = formatKeyCode(bindings.jump, lang);
  if (lang === 'en') {
    return `In Boat (${fwd}/${back}/${left}/${right} · ${jump} = Dismount)`;
  }
  return `Im Boot (${fwd}/${back}/${left}/${right} · ${jump} = Aussteigen)`;
}

/** Checks whether pressing `code` should toggle/open the inventory without colliding with another binding. */
export function matchesInventoryToggleKey(code: string, bindings: KeyBindings): boolean {
  if (matchesAction(code, 'inventory', bindings)) return true;
  if (bindings.inventory === 'KeyE' && code === 'KeyI') {
    const keyIBoundElsewhere = KEY_ACTION_ORDER.some((a) => a !== 'inventory' && bindings[a] === 'KeyI');
    if (!keyIBoundElsewhere) return true;
  }
  return false;
}

/** Checks whether pressing `code` should close an open inventory/container modal. */
export function matchesInventoryCloseKey(code: string, bindings: KeyBindings): boolean {
  return code === 'Escape' || matchesInventoryToggleKey(code, bindings);
}
