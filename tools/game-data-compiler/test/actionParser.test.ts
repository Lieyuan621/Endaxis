import { expect, it } from 'vitest';
import { defineActionParser } from '../src/source/actionParser.ts';
import {
  parseSpellInflictionStartedEventSource,
  parseTriggerSpellBurstEventSource,
} from '../src/source/elementalInflictionActions.ts';
import { requireBoolean } from '../src/source/primitives.ts';
import { parseKnownNativeActionLeafSource } from '../src/source/actionLeaf.ts';
import { scalarFixture, targetFixture } from './sourceFixtures.ts';

const meta = {
  $type: 'Action',
  isEnable: true,
  priorityLevel: 'Default',
  priorityOffset: 0,
  serverActionIndex: 1,
};

it('字段改名保留黑板等级和原始报错路径，只校验的字段仍须存在', () => {
  const fields = {
    ...meta,
    $type: 'Beyond.Gameplay.Core.TriggerFakeBuffConsumeEvent+Data, Gameplay.Beyond',
    eventSource: targetFixture('Source'),
    buffOwner: targetFixture('Target'),
    buffId: 'buff_a',
    layerCount: scalarFixture(1, 'stacks'),
  };
  const parse = (value: unknown) =>
    parseKnownNativeActionLeafSource(value, 'skill', { stacks: [2, 3] });
  const action = { ...fields, eventType: 'Consume' };
  const leaf = parse(action);
  expect(leaf).toMatchObject({
    family: 'buffConsumeEvent',
    action: {
      source: { targetSource: 'Source' },
      owner: { targetSource: 'Target' },
      buffId: 'buff_a',
      layers: { value: 1, blackboardKey: 'stacks', levelValues: [2, 3] },
    },
  });
  expect(leaf.action).not.toHaveProperty('eventType');
  expect(() => parse({ ...action, layerCount: false })).toThrow('skill.layerCount');
  expect(() => parse({ ...action, eventType: 'Finish' })).toThrow('skill.eventType');
  expect(() => parse(fields)).toThrow('unexpected fields');
  expect(() => parse({ ...action, unknown: 1 })).toThrow('unexpected fields');
});

it('读取和校验不能重复声明同一原生字段', () => {
  expect(() =>
    defineActionParser('change', { show: requireBoolean }, { show: requireBoolean }),
  ).toThrow('duplicate native field');
});

it('异常事件接受 Burst，法术爆发事件要求明确属性', () => {
  expect(parseSpellInflictionStartedEventSource({ ...meta, type: 'Burst' }, 'start').element).toBe(
    'Burst',
  );
  expect(() =>
    parseTriggerSpellBurstEventSource({ ...meta, spellBurstType: 'Burst' }, 'trigger'),
  ).toThrow('trigger.spellBurstType');
});
