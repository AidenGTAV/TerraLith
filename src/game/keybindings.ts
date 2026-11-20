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
