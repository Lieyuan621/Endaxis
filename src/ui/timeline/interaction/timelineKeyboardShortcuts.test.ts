import { describe, expect, it, vi } from 'vitest';
import { handleTimelineEditorShortcut, nextShortcutSkillKey } from './timelineKeyboardShortcuts';

describe('快捷放置技能段', () => {
  const card = {
    entryKey: 'skill:base',
    skillGroupKey: 'skill',
    skills: ['first', 'second'].map(skillKey => ({ skillKey, timelineBlockFrames: 30 })),
  };

  it.each(['battleSkill', 'comboSkill', 'ultimate'] as const)(
    '%s 先逐段再整组，换卡从头开始',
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

  it('普攻保留整组优先，单段技能不进入轮换', () => {
    const attack = { ...card, operationType: 'basicAttack' } as const;
    const { entryKey } = attack;
    expect(nextShortcutSkillKey(attack)).toBeUndefined();
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: undefined })).toBe('first');
    expect(nextShortcutSkillKey(attack, { entryKey, skillKey: 'second' })).toBeUndefined();
    const single = {
      ...card,
      operationType: 'battleSkill',
      skills: card.skills.slice(0, 1),
    } as const;
    expect(nextShortcutSkillKey(single)).toBeUndefined();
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
  it('按住技能键不轮换，方向键仍可持续微调', () => {
    const handlers = commands();
    handleTimelineEditorShortcut(keyboardEvent('2', { repeat: true }), handlers);
    handleTimelineEditorShortcut(keyboardEvent('ArrowRight', { repeat: true }), handlers);
    expect(handlers.placeSkill).not.toHaveBeenCalled();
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
