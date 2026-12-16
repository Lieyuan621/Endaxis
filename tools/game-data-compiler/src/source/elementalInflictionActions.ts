import { defineActionParser } from './actionParser.ts';
import {
  requireActionRecord,
  requireBoolean,
  requireInteger,
  stringChoice,
  requireNativeEnum,
  requireString,
} from './primitives.ts';
import { parseTargetReferenceSource } from './target.ts';
import { parseScalarSource } from './scalar.ts';

const SPELL_ELEMENTS = ['Fire', 'Pulse', 'Cryst', 'Natural'] as const;
const readSpellElement = stringChoice(SPELL_ELEMENTS, 'element');
const readAbnormalElement = stringChoice([...SPELL_ELEMENTS, 'Burst'], 'element');
export type ElementalInflictionTypeSource = (typeof SPELL_ELEMENTS)[number];

export const parseTriggerSpellBurstEventSource = defineActionParser('triggerSpellBurstEvent', {
  element: ['spellBurstType', readSpellElement],
});

/** OnBuffAfterTryEnhanced 发布 ON_SPELL_INFLICTION(31)；动作本身不改变附着层数。 */
export const parseSpellInflictionStartedEventSource = defineActionParser(
  'spellInflictionStartedEvent',
  {
    element: ['type', readAbnormalElement],
  },
);

export const parseForceTriggerWeaknessEventSource = defineActionParser(
  'forceTriggerWeaknessEvent',
  { attacker: parseTargetReferenceSource, defender: parseTargetReferenceSource },
);

/** 发布到 GameLevelEvent/BattleRecorder 的异常状态开始/结束事实，不直接改变战斗状态。 */
export const parseSpellAbnormalLifecycleEventSource = defineActionParser(
  'spellAbnormalLifecycleEvent',
  {
    isStart: requireBoolean,
    abnormalType: readAbnormalElement,
  },
);

export type ForceTriggerWeaknessEventSource = ReturnType<
  typeof parseForceTriggerWeaknessEventSource
>;
export type SpellAbnormalLifecycleEventSource = ReturnType<
  typeof parseSpellAbnormalLifecycleEventSource
>;
export type SpellInflictionStartedEventSource = ReturnType<
  typeof parseSpellInflictionStartedEventSource
>;
export type TriggerSpellBurstEventSource = ReturnType<typeof parseTriggerSpellBurstEventSource>;

// EnergyShardType 是 0 起始的独立枚举，不是含 Physical 的 DamageType，也不是异常类型枚举。
// Enum=4 是原生成员，但不是 ForceSpellStatusAction 可施加的法术状态。
const ENERGY_SHARD_TYPES = new Map([
  [0, 'Fire'],
  [1, 'Pulse'],
  [2, 'Cryst'],
  [3, 'Natural'],
  [4, 'Enum'],
] as const);

function statusElement(value: unknown, path: string) {
  const element = requireNativeEnum(value, ENERGY_SHARD_TYPES, path);
  if (element === 'Enum')
    throw new Error(`${path}: unsupported element ${JSON.stringify(element)}`);
  return element;
}

const participants = { source: parseTargetReferenceSource, target: parseTargetReferenceSource };

export const parseForcedElementalStatusActionSource = defineActionParser('forcedElementalStatus', {
  ...participants,
  statusElement: ['spellStatusType', statusElement],
  consumedLayers: ['consumedLayer', parseScalarSource],
  statusCount: ['count', parseScalarSource],
  consumedElement: ['consumedType', parseScalarSource],
  isExtra: requireBoolean,
});
export type ForcedElementalStatusActionSource = ReturnType<
  typeof parseForcedElementalStatusActionSource
>;

export const parseElementalInflictionActionSource = defineActionParser('elementalInfliction', {
  ...participants,
  element: ['inflictionType', stringChoice(SPELL_ELEMENTS, 'elemental infliction')],
  isExtra: requireBoolean,
});
export type ElementalInflictionActionSource = ReturnType<
  typeof parseElementalInflictionActionSource
> & {
  readonly inverseReaction?: boolean;
};

/** 角色侧元素异常独立于敌人的附着和反应状态。能否省略由投影层结合参与者判断。 */
export const parseCharacterSpellInflictionActionSource = defineActionParser(
  'characterSpellInfliction',
  {
    ...participants,
    element: ['inflictionType', stringChoice(SPELL_ELEMENTS, 'character spell infliction')],
    directToTriggered: ['directToTriggerred', requireBoolean],
    count: [
      'inflictionCount',
      (value: unknown, path: string) => {
        const count = requireInteger(value, path);
        if (count < 0) throw new Error(`${path}: expected non-negative integer`);
        return count;
      },
    ],
    countBlackboardKey: ['inflictionCountBlackboardKey', requireString],
    useCountBlackboardKey: ['useInflictionCountBlackboardKey', requireBoolean],
    ignoreImmuneLevel: stringChoice(['Default', 'IgnoreWeakImmune']),
    ignoreAddingCooldown: requireBoolean,
  },
);
export type CharacterSpellInflictionActionSource = ReturnType<
  typeof parseCharacterSpellInflictionActionSource
>;

export function parseCharacterInflictionEventSource(value: unknown, path: string) {
  const action = requireActionRecord(value, ['eventType', 'eventSource', 'inflictionType'], path);
  const event = (
    [
      ['OnCharAfterTakeSpellInfliction', 'afterTakeSpellInfliction'],
      ['OnCharBeforeTakeSpellAbnormal', 'beforeTakeSpellAbnormal'],
      ['OnCharAfterTakeSpellAbnormal', 'afterTakeSpellAbnormal'],
    ] as const
  ).find(([name]) => name === action.eventType)?.[1];
  if (event === undefined)
    throw new Error(`${path}.eventType: unsupported character infliction event`);
  const element = (
    [
      ['Fire', 'heat'],
      ['Pulse', 'electric'],
      ['Cryst', 'cryo'],
      ['Natural', 'nature'],
    ] as const
  ).find(([name]) => name === action.inflictionType)?.[1];
  if (element === undefined)
    throw new Error(`${path}.inflictionType: unsupported character infliction element`);
  return {
    event,
    element,
    source: parseTargetReferenceSource(action.eventSource, `${path}.eventSource`),
  };
}
