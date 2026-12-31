import { describe, expect, it, vi } from 'vitest';
import { handleTimelineEditorShortcut, nextShortcutSkillKey } from './timelineKeyboardShortcuts';
import { DEFAULT_SHORTCUTS, type ShortcutBindings } from './timelineShortcutBindings';

describe('快捷放置技能段', () => {
  const card = {
    entryKey: 'skill:base',
    skillGroupKey: 'skill',
    skills: ['first', 'second'].map(skillKey => ({ skillKey, timelineBlockFrames: 30 })),
  };

  it.each(['battleSkill', 'comboSkill', 'ultimate'] as const)(
    '%s 无推荐时从首段开始，整组排在最后',
    operationType => {
      const entry = { ...card, operationType };
      const { entryKey } = entry;
      expect(nextShortcutSkillKey(entry)).toBe('first');
      expect(nextShortcutSkillKey(entry, { entryKey, skillKey: 'first' })).toBe('second');
      expect(nextShortcutSkillKey(entry, { entryKey, skillKey: 'second' })).toBeUndefined();
      expect(nextShortcutSkillKey(entry, { entryKey, skillKey: undefined })).toBe('first');
      expect(nextShortcutSkillKey(entry, { entryKey: 'other', skillKey: 'first' })).toBe('first');
    },
  );

  it.each(['battleSkill', 'comboSkill', 'ultimate'] as const)(
    '%s 从推荐段开始，轮过全部单段后才选整组，再回到本轮起点',
    operationType => {
      const entry = {
        ...card,
        operationType,
        skills: [...card.skills, { skillKey: 'third', timelineBlockFrames: 30 }],
      };
      const press = (skillKey: string | undefined) =>
        nextShortcutSkillKey(entry, { entryKey: entry.entryKey, skillKey }, 'second');
      expect(nextShortcutSkillKey(entry, undefined, 'second')).toBe('second');
      expect(press('second')).toBe('third');
      expect(press('third')).toBe('first');
      expect(press('first')).toBeUndefined();
      expect(press(undefined)).toBe('second');
      expect(nextShortcutSkillKey(entry, { entryKey: 'other', skillKey: 'first' }, 'third')).toBe(
        'third',
      );
    },
  );

  it('推荐段不在当前卡片中时从首段开始，整组仍放在最后', () => {
    const entry = { ...card, operationType: 'battleSkill' } as const;
    expect(nextShortcutSkillKey(entry, undefined, 'missing')).toBe('first');
    expect(
      nextShortcutSkillKey(entry, { entryKey: entry.entryKey, skillKey: 'second' }, 'missing'),
    ).toBeUndefined();
  });

  it('普攻从整组开始，先选重击再倒序选到 A1，随后回到整组', () => {
    const attack = {
      ...card,
      operationType: 'basicAttack',
      skills: [...card.skills, { skillKey: 'heavy', timelineBlockFrames: 30 }],
    } as const;
    const { entryKey } = attack;
    expect(nextShortcutSkillKey(attack)).toBeUndefined();
    expect(nextShortcutSkillKey(attack, undefined, 'missing')).toBeUndefined();
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: undefined })).toBe('heavy');
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: 'heavy' })).toBe('second');
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: 'second' })).toBe('first');
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: 'first' })).toBeUndefined();
  });

  it('普攻指定段优先，其次整组，再倒序轮换剩余各段，不重复推荐段', () => {
    const attack = {
      ...card,
      operationType: 'basicAttack',
      skills: [...card.skills, { skillKey: 'heavy', timelineBlockFrames: 30 }],
    } as const;
    for (const first of ['heavy', 'second']) {
      const next = (skillKey?: string) =>
        nextShortcutSkillKey(attack, { entryKey: attack.entryKey, skillKey }, first);
      expect(nextShortcutSkillKey(attack, undefined, first)).toBe(first);
      expect(next(first)).toBeUndefined();
      expect(next()).toBe(first === 'heavy' ? 'second' : 'heavy');
      expect(next(next())).toBe('first');
      expect(next('first')).toBe(first);
    }
  });

  it('单段技能不进入轮换', () => {
    const { entryKey } = card;
    const single = {
      ...card,
      operationType: 'battleSkill',
      skills: card.skills.slice(0, 1),
    } as const;
    expect(nextShortcutSkillKey(single)).toBeUndefined();
    expect(nextShortcutSkillKey(single, undefined, 'first')).toBeUndefined();
    expect(nextShortcutSkillKey(single, { entryKey, skillKey: undefined })).toBeUndefined();
  });
});

function keyboardEvent(key: string, modifiers: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key,
    code: '',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  } as KeyboardEvent;
}

function commands() {
  const command = () => vi.fn(() => true);
  return {
    undo: command(),
    redo: command(),
    copy: command(),
    cut: command(),
    selectAll: command(),
    selectTrackItems: command(),
    paste: command(),
    delete: command(),
    nudgeLeft: command(),
    nudgeRight: command(),
    toggleSnapPrecision: command(),
    toggleCursorGuide: command(),
    toggleBoxSelect: command(),
    toggleConnectionTool: command(),
    cycleTrack: vi.fn((_direction: -1 | 1) => true),
    selectTrack: vi.fn((_trackIndex: 0 | 1 | 2 | 3) => true),
    placeSkill: command(),
    cancelPlacement: command(),
  };
}

describe('handleTimelineEditorShortcut', () => {
  it('按住技能键或 Esc 不重复触发，方向键仍可持续微调', () => {
    const handlers = commands();
    handleTimelineEditorShortcut(keyboardEvent('2', { repeat: true }), handlers);
    handleTimelineEditorShortcut(keyboardEvent('Escape', { repeat: true }), handlers);
    handleTimelineEditorShortcut(keyboardEvent('ArrowRight', { repeat: true }), handlers);
    expect(handlers.placeSkill).not.toHaveBeenCalled();
    expect(handlers.cancelPlacement).not.toHaveBeenCalled();
    expect(handlers.nudgeRight).toHaveBeenCalledOnce();
  });

  it.each([
    ['Ctrl+L', keyboardEvent('l', { ctrlKey: true }), 'selectTrackItems'],
    ['Cmd+L', keyboardEvent('l', { metaKey: true }), 'selectTrackItems'],
    ['Ctrl+X', keyboardEvent('x', { ctrlKey: true }), 'cut'],
    ['Cmd+X', keyboardEvent('x', { metaKey: true }), 'cut'],
    ['Ctrl+A', keyboardEvent('a', { ctrlKey: true }), 'selectAll'],
    ['Cmd+A', keyboardEvent('a', { metaKey: true }), 'selectAll'],
    ['Ctrl+Z', keyboardEvent('z', { ctrlKey: true }), 'undo'],
    ['Cmd+Shift+Z', keyboardEvent('z', { metaKey: true, shiftKey: true }), 'redo'],
    ['Ctrl+Y', keyboardEvent('y', { ctrlKey: true }), 'redo'],
    ['Delete', keyboardEvent('Delete'), 'delete'],
    ['Backspace', keyboardEvent('Backspace'), 'delete'],
    ['ArrowLeft', keyboardEvent('ArrowLeft'), 'nudgeLeft'],
    ['D', keyboardEvent('d'), 'nudgeRight'],
    ['Alt+S', keyboardEvent('s', { altKey: true }), 'toggleSnapPrecision'],
    ['Ctrl+G', keyboardEvent('g', { ctrlKey: true }), 'toggleCursorGuide'],
    ['Ctrl+B', keyboardEvent('b', { ctrlKey: true }), 'toggleBoxSelect'],
    ['Alt+L', keyboardEvent('l', { altKey: true }), 'toggleConnectionTool'],
    ['Tab', keyboardEvent('Tab'), 'cycleTrack'],
    ['Shift+Tab', keyboardEvent('Tab', { shiftKey: true }), 'cycleTrack'],
    ['F3', keyboardEvent('F3'), 'selectTrack'],
    ['5', keyboardEvent('5'), 'placeSkill'],
    ['Escape', keyboardEvent('Escape'), 'cancelPlacement'],
  ])('maps %s to the expected editor command', (_name, event, commandName) => {
    const handlers = commands();

    expect(handleTimelineEditorShortcut(event, handlers)).toBe(true);
    expect(handlers[commandName as keyof typeof handlers]).toHaveBeenCalledOnce();
  });

  it('passes the expected direction to track cycling', () => {
    const handlers = commands();

    handleTimelineEditorShortcut(keyboardEvent('Tab'), handlers);
    handleTimelineEditorShortcut(keyboardEvent('Tab', { shiftKey: true }), handlers);

    expect(handlers.cycleTrack).toHaveBeenNthCalledWith(1, 1);
    expect(handlers.cycleTrack).toHaveBeenNthCalledWith(2, -1);
  });

  it('passes zero-based track indices and the selected skill type', () => {
    const handlers = commands();

    handleTimelineEditorShortcut(keyboardEvent('F4'), handlers);
    handleTimelineEditorShortcut(keyboardEvent('6'), handlers);

    expect(handlers.selectTrack).toHaveBeenCalledWith(3);
    expect(handlers.placeSkill).toHaveBeenCalledWith('finisher');
  });

  it('uses the physical digit row for skill placement across keyboard layouts', () => {
    const handlers = commands();

    handleTimelineEditorShortcut(keyboardEvent('&', { code: 'Digit1' }), handlers);

    expect(handlers.placeSkill).toHaveBeenCalledWith('basicAttack');
  });

  it('places a dive on 5 and does not claim the rest of the digit row', () => {
    const handlers = commands();
    expect(handleTimelineEditorShortcut(keyboardEvent('5'), handlers)).toBe(true);
    expect(handlers.placeSkill).toHaveBeenCalledWith('plungingAttack');
    expect(handleTimelineEditorShortcut(keyboardEvent('7', { code: 'Digit7' }), handlers)).toBe(
      false,
    );
    expect(handleTimelineEditorShortcut(keyboardEvent('0'), handlers)).toBe(false);
    expect(handlers.placeSkill).toHaveBeenCalledOnce();
  });
  it('does not claim unsupported modifier combinations', () => {
    const handlers = commands();

    expect(handleTimelineEditorShortcut(keyboardEvent('a', { altKey: true }), handlers)).toBe(
      false,
    );
    expect(
      handleTimelineEditorShortcut(keyboardEvent('Delete', { shiftKey: true }), handlers),
    ).toBe(false);
    expect(
      handleTimelineEditorShortcut(keyboardEvent('c', { ctrlKey: true, shiftKey: true }), handlers),
    ).toBe(false);
    expect(Object.values(handlers).every(handler => handler.mock.calls.length === 0)).toBe(true);
  });

  it('returns false when a valid shortcut has no applicable editor command', () => {
    const handlers = commands();
    handlers.undo.mockReturnValue(false);

    expect(handleTimelineEditorShortcut(keyboardEvent('z', { ctrlKey: true }), handlers)).toBe(
      false,
    );
  });
});

describe('自定义排轴快捷键', () => {
  function setup(overrides: Partial<ShortcutBindings>) {
    const bindings = { ...DEFAULT_SHORTCUTS, ...overrides };
    const handlers = commands();
    const press = (key: string, modifiers?: Partial<KeyboardEvent>) =>
      handleTimelineEditorShortcut(keyboardEvent(key, modifiers), handlers, bindings);
    return { handlers, press };
  }

  it('主键和备用组合键都能放置同一技能，解绑的数字行和小键盘不再触发', () => {
    const { handlers, press } = setup({ battleSkill: ['W', 'Shift+Q'] });
    press('w');
    press('Q', { shiftKey: true });
    press('w', { repeat: true });
    expect(press('q')).toBe(false);
    expect(press('2', { code: 'Digit2' })).toBe(false);
    expect(press('2', { code: 'Numpad2' })).toBe(false);
    expect(handlers.placeSkill.mock.calls).toEqual([['battleSkill'], ['battleSkill']]);
  });

  it('用数字选轨时兼容非美式数字行和小键盘，切轨仍区分方向', () => {
    const { handlers, press } = setup({
      track1: ['7', null],
      nextTrack: ['J', null],
      previousTrack: ['K', null],
    });
    press('è', { code: 'Digit7' });
    press('7', { code: 'Numpad7' });
    press('j');
    press('k');
    expect(handlers.selectTrack.mock.calls).toEqual([[0], [0]]);
    expect(handlers.cycleTrack.mock.calls).toEqual([[1], [-1]]);
    expect(press('F1')).toBe(false);
    expect(press('Tab')).toBe(false);
  });

  it('长按删除只执行一次，Ctrl+X 仍可剪切，长按微调仍可连续移动', () => {
    const { handlers, press } = setup({ delete: ['X', null], nudgeLeft: ['J', null] });
    press('x');
    press('x', { repeat: true });
    press('x', { ctrlKey: true });
    press('j');
    press('j', { repeat: true });
    expect(handlers.delete).toHaveBeenCalledOnce();
    expect(handlers.cut).toHaveBeenCalledOnce();
    expect(handlers.nudgeLeft).toHaveBeenCalledTimes(2);
    expect(press('Delete')).toBe(false);
    expect(press('Backspace')).toBe(false);
  });

  it('两个键位都清空后不会回退到默认键', () => {
    const { handlers, press } = setup({ nudgeRight: [null, null] });
    expect(press('d')).toBe(false);
    expect(press('ArrowRight')).toBe(false);
    expect(handlers.nudgeRight).not.toHaveBeenCalled();
  });
});
