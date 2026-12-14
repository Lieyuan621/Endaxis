/** 生成器和应用共用的数据读取校验。只检查传入值，不加载游戏资料或战斗运行状态。 */
import type { CombatBuffPresentation } from '../../../packages/game-data-contract/src/buffs.ts';
import type { GameplayTag } from '../../../packages/game-data-contract/src/gameplayTags.ts';
import {
  OPERATOR_PASSIVE_ABILITY_EVENTS,
  type OperatorPassiveAbilityEvent,
} from '../../../packages/game-data-contract/src/operators.ts';
import type { ImageRef } from '../../../packages/game-data-contract/src/primitives';
import type { SkillSettingResources } from '../../../packages/game-data-contract/src/skillSettingResources.ts';

/** 判断外部值是否是受支持的干员被动事件名。 */
export function isOperatorPassiveAbilityEvent(
  event: unknown,
): event is OperatorPassiveAbilityEvent {
  return (OPERATOR_PASSIVE_ABILITY_EVENTS as readonly unknown[]).includes(event);
}

/** 验证一个外部值是否是格式正确的可读标签路径。 */
export function assertGameplayTag(value: unknown): asserts value is GameplayTag {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.split('/').some(segment => !segment || !/[\p{L}_]/u.test(segment)) ||
    /^(?:unknown|unresolved)(?:[:/]|$)/i.test(value)
  ) {
    throw new Error(`GameplayTag 必须是可读路径：${JSON.stringify(value)}`);
  }
}

/**
 * 检查并读取一份 `SkillSetting.resources` 数据。
 * 只接受上面列出的非负有限数值，额外字段也会被视为数据版本不匹配。
 */
export function parseSkillSettingResources(value: unknown): SkillSettingResources {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('SkillSetting.resources: expected object');
  const row = value as Record<string, unknown>;
  const keys = [
    'comboSkillPendingInterval',
    'atbRecoverInterval',
    'atbGainEfficiency',
    'atbConsumedDefaultUspGainSelf',
    'atbConsumedDefaultUspGainOther',
  ] as const;
  if (Object.keys(row).some(key => !keys.includes(key as (typeof keys)[number])))
    throw new Error('SkillSetting.resources: unknown field');
  const read = (key: (typeof keys)[number]) => {
    const n = row[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0)
      throw new Error(`SkillSetting.resources.${key}: expected non-negative finite number`);
    return n;
  };
  return {
    comboSkillPendingInterval: read('comboSkillPendingInterval'),
    atbRecoverInterval: read('atbRecoverInterval'),
    atbGainEfficiency: read('atbGainEfficiency'),
    atbConsumedDefaultUspGainSelf: read('atbConsumedDefaultUspGainSelf'),
    atbConsumedDefaultUspGainOther: read('atbConsumedDefaultUspGainOther'),
  };
}
/** 图片身份的语法校验；是否存在由应用资源目录或候选发布校验负责。 */
export function isImageRef(value: unknown): value is ImageRef {
  return (
    typeof value === 'string' &&
    /^[a-z][a-z0-9_-]*:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(value)
  );
}

const BUFF_PRESENTATION_FIELDS: Readonly<Record<string, 'string' | 'boolean'>> = {
  nameKey: 'string',
  icon: 'string',
  visible: 'boolean',
  showInHeadBarCommon: 'boolean',
  showInHeadBarAttached: 'boolean',
  showInSquadIcon: 'boolean',
  iconStyleInSquad: 'string',
  abnormalColorType: 'string',
} satisfies {
  [K in keyof Required<CombatBuffPresentation>]: Required<CombatBuffPresentation>[K] extends string
    ? 'string'
    : 'boolean';
};

/** 编辑校验收集每个字段的问题，载入运行时定义时遇到第一处错误就停止。 */
export function readBuffPresentation(
  input: Readonly<Record<string, unknown>>,
  path: string,
  report: (path: string, message: string) => void,
): CombatBuffPresentation {
  const result: Record<string, string | boolean> = {};
  for (const [key, value] of Object.entries(input)) {
    const field = `${path}.${key}`;
    if (!Object.hasOwn(BUFF_PRESENTATION_FIELDS, key)) {
      report(field, 'unknown Buff presentation field');
    } else if (value !== undefined) {
      if (BUFF_PRESENTATION_FIELDS[key] === 'string') {
        if (typeof value === 'string' && value.length > 0) result[key] = value;
        else report(field, 'expected a non-empty string');
      } else if (typeof value === 'boolean') result[key] = value;
      else report(field, 'expected a boolean');
    }
  }
  return result;
}

/** 配置、定义校验和发射求值共用。上一时点与结束帧只在已知时参与比较。 */
export function projectileFrameIssue(
  frame: number,
  previous = -1,
  endFrame = Infinity,
): string | undefined {
  if (!Number.isSafeInteger(frame) || frame < 0)
    return 'expected a non-negative safe integer frame';
  if (frame <= previous) return 'expected strictly increasing callback frames';
  if (frame > endFrame) return 'callback occurs after projectile end';
}
