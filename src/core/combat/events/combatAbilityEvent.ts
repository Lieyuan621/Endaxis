import type { ActionBlackboard } from '../actions/actionBlackboard';
import type { BeforeBuffImmunityEvent } from '../buffs/buffApplicationEvents';
import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import type {
  SkillInterruptReason,
  AbilityEntityFinishReason,
} from '../../../../packages/game-data-contract/src/conditions';
import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';
import type {
  DamageTag,
  DamageType,
  InflictionElement,
  PhysicalInflictionType,
  SpGainKind,
  SpGainSource,
} from '../../game-data/operatorDefinition';
import type { BuffApplicationHandle, BuffAppliedEvent } from '../buffs/buffOperationExecutor';
import type { CombatBuff } from '../buffs/combatBuffs';
import type { HealthDamageEventPayload } from '../damage/healthDamage';
import type { ElementalInflictionEventPayload } from '../infliction/elementalInflictionOperationExecutor';
import type {
  AbilityEntityPair,
  AbilityOriginPayload,
  BuffFinishReason,
  CombatSkillCastInfo,
  EnemyPartTransferInfo,
  SkillCastEventData,
} from '../state/foundationState';
import type { AbilityEventFromMap } from './abilityEventDispatcher';
import type { BuffFrameEndPayloadState } from '../state/environmentState';

/** 仅返回事件实际携带的目标；无目标事件不得补造敌人或自身。 */
export function abilityEventTargetId(event: CombatAbilityEvent): string | undefined {
  return 'targetId' in event.payload ? event.payload.targetId : undefined;
}
export function abilityEventSourceId(event: CombatAbilityEvent): string {
  return event.payload.sourceId;
}

/** 实际 AbilitySystem 的只读 reset 端口；不是另一个可配置事件。 */
export interface AbilityResetReference {
  /** 运行时对象身份，用于保存回收订阅的目标；事件查询不应把它当作伤害目标。 */
  readonly instanceId: number;
  onReset(callback: () => void): { readonly registrationId: number; dispose(): void };
}

/** 出生实例的只读生命周期端口；reset不是可配置的公共事件。 */
export interface AbilityEntitySpawnedPayload extends AbilityOriginPayload {
  readonly entity: AbilityResetReference;
}

/** 原生 163 的发射来源、原始施法信息和实际投射物对象；不伪造逻辑实体 ID。 */
export interface ProjectileLaunchedPayload {
  readonly sourceId: string;
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  readonly entity: AbilityResetReference;
}

/** 投射物命中闪避角色前的原生上下文；它不等同于伤害包。 */
export interface ProjectileHitAbilityEventPayload extends AbilityOriginPayload {
  readonly isInPerfectDodgeCooldown: boolean;
  readonly ignoreImmuneLevel: number;
}

export interface AbilityPhysicalInflictionPayload extends AbilityOriginPayload {
  readonly isExtra?: boolean;
  readonly type?: PhysicalInflictionType;
  readonly attachBuffToCurrentSkill?: (buff: BuffApplicationHandle) => void;
}

export interface AbilityKnockDownPayload extends AbilityOriginPayload {
  readonly fromAirborne: boolean;
}

export interface AbilitySpellInflictionPayload extends AbilityOriginPayload {
  readonly element?: InflictionElement;
}

export interface AbilitySpellBurstPayload extends AbilityOriginPayload {
  readonly burstType: string;
}

/** 运行时实例的事件读取端口；仍传同一对象，不复制黑板或携带容器操作权限。 */
export type EventBuffInstance = Pick<
  CombatBuff<string>,
  'instanceId' | 'blackboard' | 'isFinished' | 'runtimeState'
>;

/** 输出后携带实际实例；跟踪者只取得身份读取与回收订阅权限。 */
export interface AbilityOutputBuffPayload extends BuffAppliedEvent {
  readonly buff: EventBuffInstance &
    Pick<CombatBuff<string>, 'affixSkillCastId' | 'skillCastInfo'> & {
      onRecycled(callback: () => void): { readonly registrationId: number; dispose(): void };
    };
}

export interface AbilityFinishedBuffPayload extends AbilityOriginPayload {
  readonly buff: EventBuffInstance;
  readonly buffId: string;
  readonly buffTags: readonly GameplayTag[];
  readonly reason: BuffFinishReason;
}

interface AbilityBuffLayerPayload extends AbilityOriginPayload {
  readonly buff: EventBuffInstance | null;
  readonly buffId: string;
  readonly buffTags: readonly GameplayTag[];
  readonly blackboardValues?: Readonly<Record<string, string | number | null>>;
}

export interface AbilityConsumedBuffPayload extends AbilityBuffLayerPayload {
  readonly layers: number;
}

/** 帧末事件保留首条上下文，只有本帧同 Buff、同施法的变化量累加。 */
export interface AbilityBuffFrameEndPayload extends BuffFrameEndPayloadState {
  readonly buff: EventBuffInstance | null;
}

/** OnBuffEnhanceChanged 在 Buff owner 上广播，不具有动作目标。 */
export interface AbilityBuffEnhancePayload {
  readonly sourceId: string;
  /** 原生 BuffContext 保留实际实例，结束后仍可读取，不能重新查询活动 Buff。 */
  readonly buff: CombatBuff<string>;
  readonly buffId: string;
  readonly buffTags: readonly GameplayTag[];
  /** 正向为本次施加来源，负向为结束/减层来源；不回退 Buff 初始来源。 */
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  readonly layerCount: number;
  readonly reason?: BuffFinishReason;
}

export interface AbilitySkillPayload extends SkillCastEventData {
  readonly attachBuffToCurrentSkill?: (buff: BuffApplicationHandle) => void;
}

export interface AbilityHealPayload extends AbilityEntityPair {
  readonly requestedHealing: number;
  readonly actualHealing: number;
  readonly overhealing: number;
  readonly tags: readonly GameplayTag[];
}

export interface AbilityShieldPayload extends AbilityEntityPair {
  readonly gainedValue: number;
  readonly currentValue: number;
}

export interface AbilityCustomPayload extends AbilityEntityPair {
  readonly eventName: string;
  readonly eventParam: number;
}

/** OnObtainAtb 的来源/方式及请求量/实增量；skillSpGained 是历史契约名称，不限定 Skill/Gain。 */
export interface AbilitySpGainPayload {
  readonly sourceId: string;
  readonly source: SpGainSource;
  readonly gainKind: SpGainKind;
  readonly requestedAmount: number;
  readonly amount: number;
}

/** Buff.Reset 收集阶段共享即将创建的实例黑板和修改记录。 */
export interface CollectedBuffBlackboardPayload extends BuffAppliedEvent {
  readonly blackboard: ActionBlackboard;
  readonly modifiedKeys: Set<string>;
}
/** 每个公共事件只在此关联一种载荷；不按 Buff/技能/装备重新定义范围。 */
export interface AbilityEventPayloadMap {
  collectAddedBuffBlackboard: CollectedBuffBlackboardPayload;
  collectOutputBuffBlackboard: CollectedBuffBlackboardPayload;
  projectileLaunched: ProjectileLaunchedPayload;
  beforeHitByProjectile: ProjectileHitAbilityEventPayload;
  enterFight: AbilityOriginPayload;
  enemyEnterFight: Pick<AbilityOriginPayload, 'sourceId' | 'skillCastInfo'>;
  ownerSwitchToCenter: AbilityOriginPayload;
  ownerSwitchToGuard: AbilityOriginPayload;
  ownerHpZero: AbilityOriginPayload;
  beforeSetHpDirectly: AbilityOriginPayload;
  ownerDead: AbilityOriginPayload;
  hpChanged: AbilityOriginPayload;
  abilityEntitySpawned: AbilityEntitySpawnedPayload;
  soulDisabled: AbilityOriginPayload;
  abilityEntityFinished: AbilityOriginPayload & {
    readonly finishReason: AbilityEntityFinishReason;
  };
  abilityEntitySelfFinished: AbilityOriginPayload & {
    readonly finishReason: AbilityEntityFinishReason;
  };
  // 原生准备事件只提供元数据；伤害包在计算前通知后创建。
  beforeTakeDamage: HealthDamageEventPayload | ExternalOperatorHitPayload;
  beforeCalculateDamage: BeforeCalculateDamagePayload;
  beforeDamageAction: BeforeDamageActionPayload;
  beforeOutputDamage: HealthDamageEventPayload;
  takeDamage: HealthDamageEventPayload | ExternalOperatorHitPayload;
  takeCriticalDamage: HealthDamageEventPayload;
  outputDamage: HealthDamageEventPayload;
  outputCriticalDamage: HealthDamageEventPayload;
  beforeTakePhysicalInfliction: AbilityPhysicalInflictionPayload;
  afterTakePhysicalInfliction: AbilityPhysicalInflictionPayload;
  beforeOutputPhysicalInfliction: AbilityPhysicalInflictionPayload;
  afterOutputPhysicalInfliction: AbilityPhysicalInflictionPayload;
  beforeOutputKnockDown: AbilityKnockDownPayload;
  afterOutputKnockDown: AbilityKnockDownPayload;
  beforeOutputInfliction: ElementalInflictionEventPayload;
  afterOutputInfliction: ElementalInflictionEventPayload;
  beforeTakeSpellInfliction: AbilitySpellInflictionPayload;
  afterTakeSpellInfliction: AbilitySpellInflictionPayload;
  beforeTakeSpellAbnormal: AbilitySpellInflictionPayload;
  afterTakeSpellAbnormal: AbilitySpellInflictionPayload;
  squadTakeSpellAbnormal: AbilitySpellInflictionPayload;

  beforeTakeInfliction: ElementalInflictionEventPayload;
  afterTakeInfliction: ElementalInflictionEventPayload;
  beforeOutputSpellBurst: AbilitySpellBurstPayload;
  outputHeal: AbilityHealPayload;
  receiveHeal: AbilityHealPayload;
  afterAddedShield: AbilityShieldPayload;
  poiseZero: AbilityOriginPayload;
  poiseKnotBreak: AbilityOriginPayload;
  beforeCastSkill: AbilitySkillPayload;
  afterSkillApplyCost: AbilitySkillPayload;
  skillEnd: AbilitySkillPayload;
  skillInterrupted: AbilitySkillPayload & {
    reason: SkillInterruptReason;
  };
  beforeOutputBuff: BuffAppliedEvent;
  beforeAddedBuffBeforeImmune: BeforeBuffImmunityEvent;
  beforeOutputBuffBeforeImmune: BeforeBuffImmunityEvent;
  beforeAddedBuff: BuffAppliedEvent;
  outputBuff: AbilityOutputBuffPayload;
  addedBuff: BuffAppliedEvent;
  finishedBuff: AbilityFinishedBuffPayload;
  buffEndsEarly: AbilityFinishedBuffPayload;
  buffEnhanceChanged: AbilityBuffEnhancePayload;
  afterOutputWeaknessTriggered: AbilityEntityPair;
  weaknessSet: { readonly sourceId: string };
  customAbilityEvent: AbilityCustomPayload;
  afterKillEntity: HealthDamageEventPayload;
  buffConsumed: AbilityConsumedBuffPayload;
  buffAbsorbed: AbilityConsumedBuffPayload;
  /** 原生帧末载荷是 BuffEnhanceChangedContext；层数变化在入队时聚合。 */
  buffAbsorbedFrameEnd: AbilityBuffFrameEndPayload;
  buffConsumedFrameEnd: AbilityBuffFrameEndPayload;
  skillSpGained: AbilitySpGainPayload;
  perfectDodge: AbilityOriginPayload;
}

/** 按事件名索引，保留 event 与 payload 的关联；新增公共事件必须补齐载荷定义。 */
export type CombatAbilityEvent<Event extends AbilityEvent = AbilityEvent> = AbilityEventFromMap<
  Event,
  AbilityEventPayloadMap
>;

/**
 * 仅读取当前响应的来源施法，独立于宿主或外层事件。载荷明确无来源时为 null，
 * 未发布事件或未提供此字段时为 undefined。
 */
export function abilityEventSkillCastInfo(
  event?: CombatAbilityEvent,
): CombatSkillCastInfo | null | undefined {
  return event && 'skillCastInfo' in event.payload ? event.payload.skillCastInfo : undefined;
}
/** 伤害动作与单元的原生准备通知；不提供伤害值修改接口。 */
export interface BeforeDamageActionPayload {
  readonly sourceId: string;
  readonly partTransferInfo?: EnemyPartTransferInfo;
  readonly tags: readonly DamageTag[];
  readonly gameplayTags: readonly GameplayTag[];
  readonly skillCastInfo: CombatSkillCastInfo | null;
}

export interface BeforeCalculateDamagePayload {
  readonly sourceId: string;
  readonly partTransferInfo?: EnemyPartTransferInfo;
  readonly tags: readonly DamageTag[];
  readonly gameplayTags: readonly GameplayTag[];
  readonly damageType: DamageType;
}

/** 极限闪避标记声明的可闪避受击：只通知监听器，不写入生命或伤害结果。 */
export interface ExternalOperatorHitPayload {
  readonly external: true;
  readonly sourceId: string;
  readonly targetId: string;
  readonly damageType?: DamageType;
  readonly tags: readonly DamageTag[];
  readonly result?: never;
  readonly skillCastInfo?: never;
}

/**
 * 发布者保留载荷及其可写端口。条件与动作只按事件名收窄类型，读取同一个发布对象。
 * 手工标记只有 kind，不参与事件匹配。此处只接收内部已校验的数据。
 */
type AbilityEventCandidate = CombatAbilityEvent | { readonly kind: string; readonly event?: never };

function readAbilityEvent<Name extends AbilityEvent>(...names: Name[]) {
  const accepted: readonly AbilityEvent[] = names;
  function matches(value?: AbilityEventCandidate): value is CombatAbilityEvent<Name> {
    return value?.event !== undefined && accepted.includes(value.event);
  }
  return (value?: AbilityEventCandidate) => (matches(value) ? value : undefined);
}

export const skillAbilityEvent = readAbilityEvent(
  'beforeCastSkill',
  'afterSkillApplyCost',
  'skillEnd',
  'skillInterrupted',
);
export const lifecycleAbilityEvent = readAbilityEvent(
  'enterFight',
  'enemyEnterFight',
  'ownerSwitchToCenter',
  'ownerSwitchToGuard',
  'ownerHpZero',
  'beforeSetHpDirectly',
  'ownerDead',
  'hpChanged',
  'abilityEntitySpawned',
  'abilityEntityFinished',
  'abilityEntitySelfFinished',
  'soulDisabled',
);

export const damageAbilityEvent = readAbilityEvent(
  'beforeDamageAction',
  'beforeCalculateDamage',
  'beforeOutputDamage',
  'beforeTakeDamage',
  'takeDamage',
  'takeCriticalDamage',
  'outputDamage',
  'outputCriticalDamage',
);
const healEvents = ['outputHeal', 'receiveHeal'] as const;
export type HealAbilityEvent = CombatAbilityEvent<(typeof healEvents)[number]>;
export const healAbilityEvent = readAbilityEvent(...healEvents);
export const shieldAbilityEvent = readAbilityEvent('afterAddedShield');
export const killAbilityEvent = readAbilityEvent('afterKillEntity');
export const customAbilityEvent = readAbilityEvent('customAbilityEvent');
export const weaknessAbilityEvent = readAbilityEvent('weaknessSet', 'afterOutputWeaknessTriggered');
export const poiseAbilityEvent = readAbilityEvent('poiseZero', 'poiseKnotBreak');
export const spGainAbilityEvent = readAbilityEvent('skillSpGained');

// 角色承术允许缺少元素，与敌人附着、物理异常、独立击倒通知分开读取。
export const characterInflictionAbilityEvent = readAbilityEvent(
  'beforeTakeSpellInfliction',
  'afterTakeSpellInfliction',
  'beforeTakeSpellAbnormal',
  'afterTakeSpellAbnormal',
  'squadTakeSpellAbnormal',
);
export const inflictionAbilityEvent = readAbilityEvent(
  'beforeOutputInfliction',
  'beforeTakeInfliction',
  'afterOutputInfliction',
  'afterTakeInfliction',
);
export const spellBurstAbilityEvent = readAbilityEvent('beforeOutputSpellBurst');
export const physicalAbilityEvent = readAbilityEvent(
  'beforeTakePhysicalInfliction',
  'beforeOutputPhysicalInfliction',
  'afterTakePhysicalInfliction',
  'afterOutputPhysicalInfliction',
);
export const knockDownAbilityEvent = readAbilityEvent(
  'beforeOutputKnockDown',
  'afterOutputKnockDown',
);

export const buffAbilityEvent = readAbilityEvent(
  'beforeOutputBuffBeforeImmune',
  'beforeAddedBuffBeforeImmune',
  'beforeOutputBuff',
  'beforeAddedBuff',
  'addedBuff',
  'outputBuff',
  'collectAddedBuffBlackboard',
  'collectOutputBuffBlackboard',
  'finishedBuff',
  'buffEndsEarly',
  'buffConsumed',
  'buffAbsorbed',
  'buffEnhanceChanged',
  'buffAbsorbedFrameEnd',
  'buffConsumedFrameEnd',
);
export const buffEnhanceAbilityEvent = readAbilityEvent('buffEnhanceChanged');
