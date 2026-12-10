/**
 * Rebindable control model: every gameplay/system action owns up to three
 * keyboard slots (primary + alternatives) and up to three gamepad buttons.
 * Pause is deliberately NOT an action here: Escape (keyboard) and Start
 * (gamepad) are reserved and always toggle pause.
 */

export type BindableActionId =
  | 'pitchUp' | 'pitchDown' | 'yawLeft' | 'yawRight'
  | 'boost' | 'brake' | 'fireCannon' | 'fireMissile' | 'evade' | 'rearMissile' | 'emp' | 'repair'
  | 'cameraCycle' | 'weather' | 'qualityToggle' | 'mute' | 'mouseSteer' | 'rerollSeed';

export type BindActionGroup = 'Flight' | 'Weapons' | 'System';

export interface BindableActionDef {
  id: BindableActionId;
  label: string;
  group: BindActionGroup;
  /** Current shipped defaults (all slots). */
  keyboardDefaults: string[];
  /** Gamepad button indices; undefined = not gamepad-bindable. */
  gamepadDefaults?: number[];
}

/** Order matters for conflict resolution: earlier actions win contested keys. */
export const BINDABLE_ACTIONS: readonly BindableActionDef[] = [
  { id: 'pitchUp', label: 'Pitch Up', group: 'Flight', keyboardDefaults: ['KeyW', 'ArrowUp'] },
  { id: 'pitchDown', label: 'Pitch Down', group: 'Flight', keyboardDefaults: ['KeyS', 'ArrowDown'] },
  { id: 'yawLeft', label: 'Turn Left', group: 'Flight', keyboardDefaults: ['KeyA', 'ArrowLeft'] },
  { id: 'yawRight', label: 'Turn Right', group: 'Flight', keyboardDefaults: ['KeyD', 'ArrowRight'] },
  { id: 'boost', label: 'Boost', group: 'Flight', keyboardDefaults: ['ShiftLeft', 'ShiftRight'], gamepadDefaults: [6, 3] },
  { id: 'brake', label: 'Air Brake', group: 'Flight', keyboardDefaults: ['KeyB'], gamepadDefaults: [12] },
  { id: 'fireCannon', label: 'Fire Cannon', group: 'Weapons', keyboardDefaults: ['Space'], gamepadDefaults: [7, 0] },
  { id: 'fireMissile', label: 'Fire Missile', group: 'Weapons', keyboardDefaults: ['KeyF', 'KeyR', 'KeyI'], gamepadDefaults: [5, 1] },
  { id: 'evade', label: 'Evade / Barrel Roll', group: 'Weapons', keyboardDefaults: ['KeyX', 'KeyM'], gamepadDefaults: [4, 2] },
  { id: 'rearMissile', label: 'Rear Counter-Missile', group: 'Weapons', keyboardDefaults: ['KeyZ', 'KeyL'], gamepadDefaults: [13, 10] },
  { id: 'emp', label: 'EMP Flare', group: 'Weapons', keyboardDefaults: ['KeyQ', 'KeyJ'], gamepadDefaults: [14] },
  { id: 'repair', label: 'Repair Drone', group: 'Weapons', keyboardDefaults: ['KeyE', 'KeyK'], gamepadDefaults: [15] },
  { id: 'cameraCycle', label: 'Cycle Camera', group: 'System', keyboardDefaults: ['KeyV'] },
  { id: 'weather', label: 'Cycle Weather', group: 'System', keyboardDefaults: ['KeyT'] },
  { id: 'qualityToggle', label: 'Cycle Quality', group: 'System', keyboardDefaults: ['KeyP'] },
  { id: 'mute', label: 'Mute / Unmute', group: 'System', keyboardDefaults: ['KeyN'] },
  { id: 'mouseSteer', label: 'Toggle Mouse Steering', group: 'System', keyboardDefaults: ['KeyU'] },
  // KeyR stays with fireMissile (earlier action wins); bind this if you want island reroll back.
  { id: 'rerollSeed', label: 'New Island Seed (offline)', group: 'System', keyboardDefaults: [] },
];

export const MAX_BIND_SLOTS = 3;

/** Keyboard codes that can never be bound (Escape cancels capture / toggles pause). */
export const RESERVED_KEY_CODES: ReadonlySet<string> = new Set(['Escape', 'F12']);
/** Gamepad button reserved for pause (Start / Menu). */
export const RESERVED_GAMEPAD_BUTTON = 9;

export type KeyBindingsMap = Partial<Record<BindableActionId, string[]>>;
export type GamepadBindingsMap = Partial<Record<BindableActionId, number[]>>;

export interface AllBindings {
  keyboard: KeyBindingsMap;
  gamepad: GamepadBindingsMap;
}

function cloneDefaults(): AllBindings {
  const keyboard: KeyBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) keyboard[def.id] = [...def.keyboardDefaults];
  const gamepad: GamepadBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) {
    if (def.gamepadDefaults) gamepad[def.id] = [...def.gamepadDefaults];
  }
  return { keyboard, gamepad };
}

export function defaultBindings(): AllBindings {
  return cloneDefaults();
}

const KEY_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;

function sanitizeSlots(
  stored: unknown,
  fallback: readonly string[],
  isValid: (value: string) => boolean,
  used: Set<string>
): string[] {
  const source = Array.isArray(stored) ? stored : null;
  const candidates = source ?? [...fallback];
  const out: string[] = [];
  for (const value of candidates) {
    if (out.length >= MAX_BIND_SLOTS) break;
    if (typeof value !== 'string' || !isValid(value)) continue;
    const key = value;
    if (used.has(key)) continue;
    used.add(key);
    out.push(value);
  }
  return out;
}

export function sanitizeKeyBindings(raw: unknown): KeyBindingsMap {
  const source = (raw ?? {}) as Record<string, unknown>;
  const used = new Set<string>(RESERVED_KEY_CODES);
  const out: KeyBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) {
    out[def.id] = sanitizeSlots(
      source[def.id],
      def.keyboardDefaults,
      (v) => KEY_CODE_PATTERN.test(v) && v.length <= 24,
      used
    );
  }
  // Defaults resolve conflicts by action order (rerollSeed loses KeyR to fireMissile).
  return out;
}

export function sanitizeGamepadBindings(raw: unknown): GamepadBindingsMap {
  const source = (raw ?? {}) as Record<string, unknown>;
  const used = new Set<number>([RESERVED_GAMEPAD_BUTTON]);
  const out: GamepadBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) {
    if (!def.gamepadDefaults) continue;
    const stored = source[def.id];
    const candidates = Array.isArray(stored) ? stored : [...def.gamepadDefaults];
    const slots: number[] = [];
    for (const value of candidates) {
      if (slots.length >= MAX_BIND_SLOTS) break;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 17) continue;
      if (used.has(value)) continue;
      used.add(value);
      slots.push(value);
    }
    out[def.id] = slots;
  }
  return out;
}

export function sanitizeAllBindings(keyRaw: unknown, padRaw: unknown): AllBindings {
  return { keyboard: sanitizeKeyBindings(keyRaw), gamepad: sanitizeGamepadBindings(padRaw) };
}

/**
 * Returns a new map with `code` assigned to (action, slot). Empty string marks
 * a cleared slot (the UI renders it as an empty chip); the code is removed
 * from every other slot of every action to keep bindings conflict-free.
 */
export function setKeyboardSlot(
  map: KeyBindingsMap,
  action: BindableActionId,
  slot: number,
  code: string | null
): KeyBindingsMap {
  const next: KeyBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) {
    let slots = [...(map[def.id] ?? [])];
    if (code !== null && def.id !== action) {
      slots = slots.map((v) => (v === code ? '' : v));
    }
    next[def.id] = slots;
  }
  const target = [...(next[action] ?? [])];
  while (target.length <= slot) target.push('');
  if (code !== null) {
    for (let i = 0; i < target.length; i++) {
      if (i !== slot && target[i] === code) target[i] = '';
    }
  }
  target[slot] = code ?? '';
  next[action] = target;
  return next;
}

export function setGamepadSlot(
  map: GamepadBindingsMap,
  action: BindableActionId,
  slot: number,
  button: number | null
): GamepadBindingsMap {
  const next: GamepadBindingsMap = {};
  for (const def of BINDABLE_ACTIONS) {
    if (!def.gamepadDefaults) continue;
    let slots = [...(map[def.id] ?? [])];
    if (button !== null && def.id !== action) {
      slots = slots.map((v) => (v === button ? -1 : v));
    }
    next[def.id] = slots;
  }
  const target = [...(next[action] ?? [])];
  while (target.length <= slot) target.push(-1);
  target[slot] = button ?? -1;
  next[action] = target;
  return next;
}

/** Compact a slot array (drop empty slots) — used before persist/read. */
export function compactKeySlots(slots: readonly string[]): string[] {
  return slots.filter((v) => v !== '').slice(0, MAX_BIND_SLOTS);
}

export function actionsForKeyCode(map: KeyBindingsMap, code: string): BindableActionId[] {
  return BINDABLE_ACTIONS.filter((d) => (map[d.id] ?? []).includes(code)).map((d) => d.id);
}

const KEY_LABELS: Record<string, string> = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'Alt',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  CapsLock: 'Caps',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: '⌫',
  Delete: 'Del',
  Insert: 'Ins',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Semicolon: ';',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Quote: "'",
};

export function formatKeyLabel(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code]!;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num${code.slice(6)}`;
  return code;
}

const GAMEPAD_LABELS: Record<number, string> = {
  0: 'A / ✕',
  1: 'B / ◯',
  2: 'X / ▢',
  3: 'Y / △',
  4: 'LB / L1',
  5: 'RB / R1',
  6: 'LT / L2',
  7: 'RT / R2',
  8: 'Back',
  9: 'Start',
  10: 'L3',
  11: 'R3',
  12: 'D-Pad ↑',
  13: 'D-Pad ↓',
  14: 'D-Pad ←',
  15: 'D-Pad →',
};

export function formatGamepadButton(index: number): string {
  return GAMEPAD_LABELS[index] ?? `Btn ${index}`;
}

/** First bound key label for an action (for HUD hints), or '—' when unbound. */
export function primaryKeyLabel(map: KeyBindingsMap, action: BindableActionId): string {
  const code = (map[action] ?? []).find((v) => v !== '');
  return code ? formatKeyLabel(code) : '—';
}
