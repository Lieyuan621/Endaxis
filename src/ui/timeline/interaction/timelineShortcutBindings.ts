import { preferenceFields } from '../../../data/browserPreferences';
import type { OperationType } from '../../../core/game-data/operatorDefinition';

export type ShortcutSlot = 0 | 1;
type KeyPair = readonly [string | null, string | null];

export const TRACK_SHORTCUTS = {
  track1: ['F1', null],
  track2: ['F2', null],
  track3: ['F3', null],
  track4: ['F4', null],
  previousTrack: ['Shift+Tab', null],
  nextTrack: ['Tab', null],
} as const;

export const SKILL_SHORTCUTS = {
  basicAttack: ['1', null],
  battleSkill: ['2', null],
  comboSkill: ['3', null],
  ultimate: ['4', null],
  plungingAttack: ['5', null],
  finisher: ['6', null],
} as const satisfies Partial<Record<OperationType, KeyPair>>;
export type SkillShortcutId = keyof typeof SKILL_SHORTCUTS;

export const EDIT_SHORTCUTS = {
  delete: ['Delete', 'Backspace'],
  nudgeLeft: ['A', 'ArrowLeft'],
  nudgeRight: ['D', 'ArrowRight'],
  selectTrackItems: ['Ctrl+L', null],
  toggleCursorGuide: ['Ctrl+G', null],
  toggleBoxSelect: ['Ctrl+B', null],
  toggleSnapPrecision: ['Alt+S', null],
  toggleConnectionTool: ['Alt+L', null],
} as const;

export const DEFAULT_SHORTCUTS = {
  ...TRACK_SHORTCUTS,
  ...SKILL_SHORTCUTS,
  ...EDIT_SHORTCUTS,
} as const satisfies Record<string, KeyPair>;

const FIXED_SHORTCUTS = {
  undo: ['Ctrl+Z'],
  redo: ['Ctrl+Y', 'Ctrl+Shift+Z'],
  copy: ['Ctrl+C'],
  cut: ['Ctrl+X'],
  paste: ['Ctrl+V'],
  selectAll: ['Ctrl+A'],
  cancelPlacement: ['Escape'],
} as const;

export type ShortcutId = keyof typeof DEFAULT_SHORTCUTS;
export type FixedShortcutId = keyof typeof FIXED_SHORTCUTS;
export type ShortcutBindings = Record<ShortcutId, KeyPair>;
const editableIds = Object.keys(DEFAULT_SHORTCUTS) as ShortcutId[];
export const FIXED_SHORTCUT_IDS = Object.keys(FIXED_SHORTCUTS) as FixedShortcutId[];

const keyLabels: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
};
export function formatShortcut(key: string): string {
  return key
    .split('+')
    .map(part => keyLabels[part] ?? part)
    .join(' + ');
}

export function shortcutLabel(
  bindings: ShortcutBindings,
  id: ShortcutId | FixedShortcutId,
): string {
  const pair = isFixedShortcut(id) ? FIXED_SHORTCUTS[id] : bindings[id];
  return pair.flatMap(key => (key ? [formatShortcut(key)] : [])).join(' / ');
}

function isFixedShortcut(id: ShortcutId | FixedShortcutId): id is FixedShortcutId {
  return Object.hasOwn(FIXED_SHORTCUTS, id);
}

// 录入和执行共用同一表示。数字行按物理位置识别，小键盘开启 NumLock 时沿用对应数字。
export function shortcutFromEvent(event: KeyboardEvent): string | null {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph'))
    return null;
  const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
  if (['Control', 'Meta', 'Alt', 'Shift'].includes(key)) return null;
  const digit = /^Digit(\d)$/.exec(code);
  const base = digit?.[1] ?? (key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key);
  // 保留已有的 Cmd 编辑快捷键，不把其他系统 Command 组合映射为 Ctrl。
  if (metaKey && (ctrlKey || altKey || !(shiftKey ? base === 'Z' : /^[ACLVXYZ]$/.test(base))))
    return null;
  return [ctrlKey || metaKey ? 'Ctrl' : '', altKey ? 'Alt' : '', shiftKey ? 'Shift' : '', base]
    .filter(Boolean)
    .join('+');
}

function fixedShortcut(key: string) {
  return FIXED_SHORTCUT_IDS.find(id => FIXED_SHORTCUTS[id].some(value => value === key));
}

export function resolveShortcut(event: KeyboardEvent, bindings: ShortcutBindings) {
  const key = shortcutFromEvent(event);
  if (!key) return;
  return fixedShortcut(key) ?? editableIds.find(id => bindings[id].includes(key));
}

// 浏览器可能先于网页接管这些组合。保留编辑器原有的 F1–F4、Ctrl+L 等绑定。
const reservedKeys = new Set([
  'Ctrl+W',
  'Ctrl+T',
  'Ctrl+N',
  'Ctrl+R',
  'Ctrl+P',
  'Ctrl+S',
  'Ctrl+O',
  'Ctrl+F',
  'Ctrl+F4',
  'Ctrl+Shift+T',
  'Ctrl+Shift+N',
  'Ctrl+Shift+W',
  'Ctrl+Shift+R',
  'Ctrl+Shift+Delete',
  'Ctrl+Tab',
  'Ctrl+Shift+Tab',
  'Ctrl+PageUp',
  'Ctrl+PageDown',
  'Alt+F4',
  'Alt+D',
  'Alt+Tab',
  'Alt+Shift+Tab',
  'Alt+ArrowLeft',
  'Alt+ArrowRight',
  'Alt+Home',
  'F5',
  'F11',
  'F12',
  'Ctrl+F5',
  'Shift+F5',
]);
const supportedKey =
  /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Arrow(?:Left|Right|Up|Down)|Tab|Backspace|Delete|Space|Enter|Insert|Home|End|PageUp|PageDown|[.,;'/=\[\]\\\u0060-])$/;

export function canBindShortcut(key: string): boolean {
  return (
    supportedKey.test(key) &&
    !reservedKeys.has(key) &&
    !/^Ctrl\+\d$/.test(key) &&
    !fixedShortcut(key)
  );
}

function isKeyPair(row: unknown): row is KeyPair {
  return (
    Array.isArray(row) &&
    row.length === 2 &&
    row.every(key => key === null || (typeof key === 'string' && canBindShortcut(key)))
  );
}

/** 本地偏好只保存有差异的行。null 是主动解绑，未出现的行沿用默认值。 */
export function shortcutOverrides(raw: unknown): Partial<ShortcutBindings> {
  const fields = preferenceFields(raw);
  const changed: Partial<ShortcutBindings> = {};
  const seen = new Set<string>();
  for (const id of editableIds) {
    const row = fields[id];
    const defaults = DEFAULT_SHORTCUTS[id];
    const keys = isKeyPair(row) ? row : defaults;
    for (const key of keys) {
      if (key === null) continue;
      // 损坏或旧配置产生重复键时不能让同一按键意外触发删除等操作。
      if (seen.has(key)) return {};
      seen.add(key);
    }
    if (keys[0] !== defaults[0] || keys[1] !== defaults[1]) changed[id] = keys;
  }
  return changed;
}

/** 先计算完整结果，确认交换前不更改草稿。恢复单行也遵循相同的占用规则。 */
export function planShortcutChange(
  bindings: ShortcutBindings,
  id: ShortcutId,
  slot: ShortcutSlot | 'reset',
  key: string | null = null,
) {
  const next = { ...bindings };
  const conflicts: { id: ShortcutId; slot: ShortcutSlot; key: string }[] = [];
  function replace(action: ShortcutId, index: ShortcutSlot, value: string | null) {
    const [primary, secondary] = next[action];
    next[action] = index === 0 ? [value, secondary] : [primary, value];
  }
  for (const index of [0, 1] as const) {
    if (slot !== 'reset' && slot !== index) continue;
    const value = slot === 'reset' ? DEFAULT_SHORTCUTS[id][index] : key;
    const old = next[id][index];
    if (value === old) continue;
    if (value !== null) {
      const owner = editableIds.find(action => next[action].includes(value));
      if (owner) {
        const other = next[owner][0] === value ? 0 : 1;
        // 恢复双键时，第一次交换移出的键也可能正是第二个默认键。只提示原来的占用者。
        if (owner !== id && bindings[owner][other] === value)
          conflicts.push({ id: owner, slot: other, key: value });
        replace(owner, other, old);
      }
    }
    replace(id, index, value);
  }
  return { bindings: next, conflicts };
}
