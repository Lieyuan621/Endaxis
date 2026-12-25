import { describe, expect, it } from 'vitest';
import {
  canBindShortcut,
  DEFAULT_SHORTCUTS,
  planShortcutChange,
  shortcutLabel,
  shortcutOverrides,
  type ShortcutBindings,
} from './timelineShortcutBindings';

describe('时间轴快捷键设置', () => {
  it('只保存改动，保留显式解绑，忽略不存在和无效的命令', () => {
    expect(shortcutOverrides(DEFAULT_SHORTCUTS)).toEqual({});
    expect(
      shortcutOverrides({
        ...DEFAULT_SHORTCUTS,
        nextTrack: [null, null],
        delete: ['X', 'Shift+Q'],
        unknown: ['Z', null],
        battleSkill: ['Ctrl+Z', null],
        comboSkill: 'Q',
      }),
    ).toEqual({ nextTrack: [null, null], delete: ['X', 'Shift+Q'] });
  });

  it('不能让损坏的本地偏好把已有按键重复分配给删除', () => {
    expect(shortcutOverrides({ delete: ['A', 'Backspace'] })).toEqual({});
    expect(shortcutOverrides({ delete: ['X', 'X'] })).toEqual({});
  });

  it('录入已占用的键时交换对应的槽位，取消不会更改原表', () => {
    const plan = planShortcutChange(DEFAULT_SHORTCUTS, 'battleSkill', 0, 'Backspace');
    expect(plan.conflicts).toEqual([{ id: 'delete', slot: 1, key: 'Backspace' }]);
    expect(DEFAULT_SHORTCUTS.delete).toEqual(['Delete', 'Backspace']);
    expect(plan.bindings.delete).toEqual(['Delete', '2']);
    expect(plan.bindings.battleSkill).toEqual(['Backspace', null]);
    expect(shortcutOverrides(plan.bindings)).toEqual({
      delete: ['Delete', '2'],
      battleSkill: ['Backspace', null],
    });
  });

  it('重置双键时展示两个冲突，交换后没有重复键', () => {
    const modified: ShortcutBindings = {
      ...DEFAULT_SHORTCUTS,
      delete: ['X', null],
      battleSkill: ['2', 'Delete'],
      comboSkill: ['Backspace', null],
    };
    const plan = planShortcutChange(modified, 'delete', 'reset');
    expect(plan.conflicts.map(item => item.id)).toEqual(['battleSkill', 'comboSkill']);
    expect(plan.bindings.delete).toEqual(DEFAULT_SHORTCUTS.delete);
    expect(shortcutOverrides(plan.bindings)).toEqual({
      battleSkill: ['2', 'X'],
      comboSkill: [null, null],
    });
  });

  it('标签只列出生效的键，组合键、方向键和固定键使用相同格式', () => {
    expect(shortcutLabel(DEFAULT_SHORTCUTS, 'nudgeLeft')).toBe('A / ←');
    expect(shortcutLabel(DEFAULT_SHORTCUTS, 'redo')).toBe('Ctrl + Y / Ctrl + Shift + Z');
    expect(shortcutLabel({ ...DEFAULT_SHORTCUTS, delete: [null, null] }, 'delete')).toBe('');
  });

  it('恢复双键时只提示原本被其他操作占用的键', () => {
    const plan = planShortcutChange(
      {
        ...DEFAULT_SHORTCUTS,
        delete: ['Backspace', 'X'],
        track1: ['Delete', null],
      },
      'delete',
      'reset',
    );
    expect(plan.conflicts).toEqual([{ id: 'track1', slot: 0, key: 'Delete' }]);
    expect(plan.bindings.delete).toEqual(DEFAULT_SHORTCUTS.delete);
    expect(plan.bindings.track1).toEqual(['X', null]);
  });

  it.each([
    'Ctrl+W',
    'Ctrl+T',
    'Alt+F4',
    'Ctrl+C',
    'Ctrl+Shift+Z',
    'Ctrl+A',
    'Escape',
    'Shift',
    'F5',
    'Ctrl+1',
  ])('拒绝保留键 %s', key => {
    expect(canBindShortcut(key)).toBe(false);
  });
});
