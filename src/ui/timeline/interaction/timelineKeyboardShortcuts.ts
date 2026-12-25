import type { OperationType } from '../../../core/game-data/operatorDefinition';
import type { TrackIndex } from '../../../core/project/schema';
import type { TimelineSkillLibraryEntryViewModel } from '../timelineEditorViewModel';

/** 编辑器数字行按键的顺序。帮助面板和按键分派使用同一份配置。 */
export const SKILL_SHORTCUTS = [
  'basicAttack',
  'battleSkill',
  'comboSkill',
  'ultimate',
  'plungingAttack',
  'finisher',
] as const satisfies readonly OperationType[];

/** 仅在当前技能卡内轮换。未拿起技能和已拿起整组（无 skillKey）是两种状态。 */
export function nextShortcutSkillKey(
  entry: TimelineSkillLibraryEntryViewModel,
  current?: { readonly entryKey: string; readonly skillKey: string | undefined },
): string | undefined {
  const { operationType, skills } = entry;
  if (skills.length < 2) return undefined;
  const segmentFirst =
    operationType === 'battleSkill' ||
    operationType === 'comboSkill' ||
    operationType === 'ultimate';
  if (!segmentFirst && operationType !== 'basicAttack') return undefined;
  if (current?.entryKey !== entry.entryKey) return segmentFirst ? skills[0]!.skillKey : undefined;
  if (current.skillKey === undefined) return skills[0]!.skillKey;
  const index = skills.findIndex(skill => skill.skillKey === current.skillKey);
  // 最后一段的下一项为整组，继续点按回到首段。
  return skills[index + 1]?.skillKey;
}

export type SelectionCommand = 'copy' | 'cut' | 'paste' | 'delete';

/**
 * 将时间轴编辑器支持的按键组合映射为命令，不读取项目、选择或 DOM 状态。
 * 焦点和浮层作用域由外层快捷键路由器判断；这里仅保证组合键语义可独立测试和扩展。
 */
export interface TimelineKeyboardCommands {
  readonly undo: () => boolean;
  readonly redo: () => boolean;
  readonly copy: () => boolean;
  readonly cut: () => boolean;
  readonly selectAll: () => boolean;
  readonly selectTrackItems: () => boolean;
  readonly paste: () => boolean;
  readonly delete: () => boolean;
  readonly nudgeLeft: () => boolean;
  readonly nudgeRight: () => boolean;
  readonly toggleSnapPrecision: () => boolean;
  readonly toggleCursorGuide: () => boolean;
  readonly toggleBoxSelect: () => boolean;
  readonly toggleConnectionTool: () => boolean;
  readonly cycleTrack: (direction: -1 | 1) => boolean;
  readonly selectTrack: (trackIndex: TrackIndex) => boolean;
  readonly placeSkill: (type: OperationType) => boolean;
  readonly cancelPlacement: () => boolean;
}

export function handleTimelineEditorShortcut(
  event: KeyboardEvent,
  commands: TimelineKeyboardCommands,
): boolean {
  const key = event.key.toLowerCase();
  const { altKey, ctrlKey, shiftKey, metaKey } = event;
  if (altKey) {
    if (ctrlKey || metaKey || shiftKey) return false;
    if (key === 'l') return commands.toggleConnectionTool();
    if (key === 's') return commands.toggleSnapPrecision();
    return false;
  }
  if (ctrlKey || metaKey) {
    if (key === 'z') return shiftKey ? commands.redo() : commands.undo();
    if (shiftKey) return false;
    if (!metaKey && key === 'g') return commands.toggleCursorGuide();
    if (!metaKey && key === 'b') return commands.toggleBoxSelect();
    if (key === 'a') return commands.selectAll();
    if (key === 'l') return commands.selectTrackItems();
    if (key === 'y') return commands.redo();
    if (key === 'c') return commands.copy();
    if (key === 'x') return commands.cut();
    if (key === 'v') return commands.paste();
    return false;
  }
  if (key === 'tab') return commands.cycleTrack(shiftKey ? -1 : 1);
  if (shiftKey) return false;
  if (key === 'escape') return commands.cancelPlacement();
  const fn = /^f([1-4])$/.exec(key);
  if (fn) return commands.selectTrack((Number(fn[1]) - 1) as TrackIndex);
  // 非美式键盘的数字行可能返回符号。优先按物理位置识别，保留数字键与小键盘输入。
  const byCode = /^Digit(\d)$/.exec(event.code);
  const skill =
    (byCode && SKILL_SHORTCUTS[Number(byCode[1]) - 1]) ??
    (/^\d$/.test(key) ? SKILL_SHORTCUTS[Number(key) - 1] : undefined);
  if (skill) return !event.repeat && commands.placeSkill(skill);
  if (key === 'delete' || key === 'backspace') return commands.delete();
  if (key === 'arrowleft' || key === 'a') return commands.nudgeLeft();
  if (key === 'arrowright' || key === 'd') return commands.nudgeRight();
  return false;
}
