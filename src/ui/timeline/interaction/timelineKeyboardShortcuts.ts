import type { TrackIndex } from '../../../core/project/schema';
import type { TimelineSkillLibraryEntryViewModel } from '../timelineEditorViewModel';
import {
  DEFAULT_SHORTCUTS,
  resolveShortcut,
  type ShortcutBindings,
  type SkillShortcutId,
} from './timelineShortcutBindings';

/** 普攻将指定段提到整组前，其余段倒序。其他多段技能从推荐段开始正序轮换，最后选整组。 */
export function nextShortcutSkillKey(
  entry: TimelineSkillLibraryEntryViewModel,
  current?: { readonly entryKey: string; readonly skillKey: string | undefined },
  firstSkillKey?: string,
): string | undefined {
  const { operationType, skills } = entry;
  if (skills.length < 2) return undefined;
  if (operationType === 'basicAttack') {
    const reverse = skills.map(skill => skill.skillKey).reverse();
    const order =
      firstSkillKey && reverse.includes(firstSkillKey)
        ? [firstSkillKey, undefined, ...reverse.filter(key => key !== firstSkillKey)]
        : [undefined, ...reverse];
    const index = current?.entryKey === entry.entryKey ? order.indexOf(current.skillKey) : -1;
    return order[(index + 1) % order.length];
  }
  if (
    operationType !== 'battleSkill' &&
    operationType !== 'comboSkill' &&
    operationType !== 'ultimate'
  )
    return undefined;
  const first = skills.find(skill => skill.skillKey === firstSkillKey) ?? skills[0]!;
  if (current?.entryKey !== entry.entryKey || current.skillKey === undefined) return first.skillKey;
  const index = skills.findIndex(skill => skill.skillKey === current.skillKey);
  if (index === -1) return first.skillKey;
  const next = skills[(index + 1) % skills.length]!;
  return next.skillKey === first.skillKey ? undefined : next.skillKey;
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
  readonly nudgeLeft: (repeat: boolean) => boolean;
  readonly nudgeRight: (repeat: boolean) => boolean;
  readonly toggleSnapPrecision: () => boolean;
  readonly toggleCursorGuide: () => boolean;
  readonly toggleBoxSelect: () => boolean;
  readonly toggleConnectionTool: () => boolean;
  readonly cycleTrack: (direction: -1 | 1) => boolean;
  readonly selectTrack: (trackIndex: TrackIndex) => boolean;
  readonly placeSkill: (type: SkillShortcutId) => boolean;
  readonly cancelPlacement: () => boolean;
}

export function handleTimelineEditorShortcut(
  event: KeyboardEvent,
  commands: TimelineKeyboardCommands,
  bindings: ShortcutBindings = DEFAULT_SHORTCUTS,
): boolean {
  const id = resolveShortcut(event, bindings);
  switch (id) {
    case undefined:
      return false;
    case 'track1':
      return commands.selectTrack(0);
    case 'track2':
      return commands.selectTrack(1);
    case 'track3':
      return commands.selectTrack(2);
    case 'track4':
      return commands.selectTrack(3);
    case 'previousTrack':
      return commands.cycleTrack(-1);
    case 'nextTrack':
      return commands.cycleTrack(1);
    case 'basicAttack':
    case 'battleSkill':
    case 'comboSkill':
    case 'ultimate':
    case 'plungingAttack':
    case 'finisher':
      return !event.repeat && commands.placeSkill(id);
    case 'cancelPlacement':
    case 'delete':
      return !event.repeat && commands[id]();
    case 'nudgeLeft':
    case 'nudgeRight':
      return commands[id](event.repeat);
    default:
      return commands[id]();
  }
}
