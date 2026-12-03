import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import type {
  OperatorPlayerActionModeDefinition,
  OperatorPlayerActionRoutes,
} from '../../game-data/operatorDefinition';
import type { AbilitySkillPayload } from '../events/combatAbilityEvent';
import type { CombatObjectRef } from '../receipt/combatReceipt';
import type { RuntimeSkillTransition } from '../skills/skillRuntime';
import type {
  BasicAttackMappingRegistration,
  BeforeSkillCastPreparation,
  RegisteredBasicAttackMapping,
} from '../state/abilityState';
import type { PostSkillCastRequest } from '../state/foundationState';
/**
 * 单个参战实体的 Buff、技能、延迟施放和 Action 帧阶段编排。
 * 技能顺序必须由定义编译结果显式传入；该层不负责推断队伍顺序、输入许可或目标选择。
 */
import type {
  NativeSkillType,
  PlayerSkillInput,
  SkillDefinition,
  SkillType,
} from '../../game-data/operatorDefinition';
import type { BuffApplicationHandle } from '../buffs/buffOperationExecutor';
import type { FrameRuntime } from '../runtime/combatSimulation';
import { SkillOperableBoundaryRuntime } from '../skills/skillOperableBoundaryRuntime';
import {
  advancePlungingAttackMotion,
  freeJumpHeight,
  createPlungingAttackMotion,
  type PlungingAttackMotionConfig,
} from '../skills/plungingAttackMotion';
import type { RuntimeSkillInterruptReason } from '../skills/skillRuntime';
import type { RuntimeSkillState, SkillOperableBoundaryFact } from '../state/abilityState';
import { createAbilitySystemState } from '../state/abilityState';
import type { CombatSkillCastInfo, SkillCastStartPreparation } from '../state/foundationState';
import { COMBAT_FRAME_INTERVAL, COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import { uniformAbilityTickDeltas, type AbilityTickDeltas } from '../time/timeDilationRuntime';
import {
  activateAbilityPlayerActionMode,
  finishAbilityBasicAttackMapping,
  finishAbilityPlayerActionMode,
  registerAbilityBasicAttackMapping,
  storePostSkillCastRequest,
  takeBeforeSkillCastPreparation,
  takePostSkillCastRequest,
} from './abilitySystemExecution';

export interface ResolvedPlayerAttack {
  readonly skillKey: string;
  /** 创建请求的登记及其撤销策略；基础映射没有运行时登记。 */
  readonly mapping?: BasicAttackMappingRegistration;
  readonly cacheTimeSeconds?: number;
}

type AttackCommandResolution =
  | ({ readonly status: 'resolved' } & ResolvedPlayerAttack)
  | { readonly status: 'unknown'; readonly reason: string };

/** AbilitySystem 编排技能所需的最小生命周期端口。 */
export interface AbilitySkillRuntime extends FrameRuntime {
  readonly skillId: string;
  /** 原生动作继承白名单使用的表内 Skill ID；缺省时与 skillId 相同。 */
  readonly transitionSkillId?: string;
  /** 文档中的技能释放身份；同技能多次放置时用于唯一寻址。 */
  readonly castId?: string;
  /** 玩家语义分类；实体内部技能只需 nativeSkillType，可以没有此字段。 */
  readonly skillType?: SkillType;
  readonly nativeSkillType?: NativeSkillType;
  readonly normalSkillSubType?: SkillDefinition['normalSkillSubType'];
  /** 场景技能块在宿主局部时钟中的可操作宽度；非场景测试运行时可省略。 */
  readonly timelineBlockFrames?: number;
  readonly timelineBlockFollowUpSkillId?: string;
  /** 原生普攻连段身份提交点。 */
  readonly offsetRecordFrame?: number;
  readonly dontInterruptCombo?: boolean;
  /** 正式块宽由技能实际执行和 canInterrupt 决定，静态宽度只供预览。 */
  readonly usesRuntimeOperableBoundary?: boolean;
  /** 当前技能首次产生玩家决策点时的局部帧。 */
  readonly reachedOperableBoundaryFrame?: number;
  /** 本帧实际执行的 AllowNextSkillAction 候选，由 AbilitySystem 按当前玩家路由筛选。 */
  readonly operableBoundaryCandidateFrame?: number;
  readonly operableBoundaryCandidateSkillIds?: readonly string[];
  takeOperableBoundaryCandidate?():
    { readonly frame: number; readonly skillIds: readonly string[] } | undefined;
  markOperableBoundaryReached?(frame?: number): void;
  readonly state: RuntimeSkillState;
  /** 当前技能局部整数执行帧；仅 casting 实例提供。 */
  readonly currentTimelineFrame?: number;
  /** 当前技能受 self-scaled 时间推进的精确局部帧累计。 */
  readonly passedFrames?: number;
  /** 原生当前技能可打断状态；只有读取 mustBeforeExclusiveTime 的切换路径才要求提供。 */
  readonly canInterrupt?: boolean;
  /** 实际执行且尚未结束的输入动作；undefined 仅供未接入动作宿主的运行时。 */
  readonly activeAllowedNextSkillIds?: readonly string[];
  readonly basicAttackMappings?: ReadonlyMap<number, RegisteredBasicAttackMapping>;
  /** 当前技能是否允许 Dash；包含 MarkCanDash 对本次施放打开的独立窗口。 */
  readonly canDash?: boolean;
  readonly skillCastInfo?: CombatSkillCastInfo;
  /** 当前或已预分配的本次释放编号；不读取 Buff/事件的普通来源。 */
  readonly processingSkillCastId?: number;
  /** 实体自动施放读取已有冷却账本；玩家轴上的强制执行不由此拒绝。 */
  readonly cooldown?: { readonly ready: boolean };
  canStart(): boolean;
  /** 本次启动前合并进动作黑板的运行时参数，例如连携候选携带的黑板。 */
  prepareStartBlackboard?(values: Readonly<Record<string, number>>): void;
  prepareAfterCastStart?(preparation: SkillCastStartPreparation): void;
  /** 装配层在施放前事件之前预分配的原生技能释放序号。 */
  prepareSkillCastId?(skillCastId: number): void;
  /** Prepare synchronous cast input only; queuing belongs to requestPostSkillCast. */
  prepareCastInput?(input: {
    readonly skipApplyCost: boolean;
    readonly inputTarget?: RuntimeTargetRef | null;
    readonly inputTargets?: readonly RuntimeTargetRef[];
    readonly allowMultiInputTarget?: boolean;
    readonly inheritedSkillCastInfo?: CombatSkillCastInfo;
    readonly producedBy?: CombatObjectRef;
  }): void;
  prepareForcedTimelineCast?(): void;
  attachBuffToCast?(skillCastId: number, buff: BuffApplicationHandle): void;
  attachInheritedBuff?(buff: BuffApplicationHandle): void;
  trySwitchToBuffCast?(
    currentSkill?: {
      readonly skillType: SkillType | undefined;
      readonly skillCastInfo: CombatSkillCastInfo;
      readonly canInterrupt: boolean;
    },
    beforeCastStart?: () => void,
    withProcessingSkill?: (execute: () => void) => void,
  ): boolean;
  tryStart(): boolean;
  interrupt(reason: RuntimeSkillInterruptReason, transition?: RuntimeSkillTransition): void;
  /** 时间膨胀启用后分别推进技能时间线和冷却。 */
  advance?(timelineDeltaSeconds: number, cooldownDeltaSeconds: number): void;
  readonly startedInCurrentFrame?: boolean;
}

/** Buff 运行时按定义为每个实例选择默认、全局或实体时钟。 */
export interface AbilityBuffRuntime extends FrameRuntime {
  advanceWithDeltas?(deltas: AbilityTickDeltas): void;
  recycleFinishedBuffs?(): void;
}

/** 同一技能多次放置时用 (skillId, castId) 唯一寻址；单元测试程序缺省为空。 */
export function abilitySkillKey(skill: Pick<AbilitySkillRuntime, 'skillId' | 'castId'>): string {
  return `${skill.skillId}\u0000${skill.castId ?? ''}`;
}

function fallbackNativeSkillType(skillType: SkillType): NativeSkillType {
  return skillType === 'basicAttack' || skillType === 'plungingAttack'
    ? 'attack'
    : skillType === 'finisher'
      ? 'breakingAttack'
      : skillType === 'battleSkill'
        ? 'normalSkill'
        : skillType === 'comboSkill'
          ? 'comboSkill'
          : 'ultimateSkill';
}

function nativeSkillInterruptPriority(skillType: NativeSkillType): number {
  return {
    passiveSkill: 0,
    attack: 1,
    breakingAttack: 2,
    normalSkill: 2,
    attachSkill: 4,
    dodge: 6,
    comboSkill: 5,
    ultimateSkill: 7,
    extraActiveSkill: 2,
  }[skillType];
}

export interface AbilitySystemRuntimeOptions {
  readonly plungingAttack?: {
    readonly startSkillId: string;
    readonly endSkillId: string;
    readonly motion: PlungingAttackMotionConfig;
    readonly jumpOffsetFrames: number;
    readonly startSkill: (skillId: string, castId: string | undefined) => boolean;
    readonly inputInterrupted: (castId: string) => void;
  };
  /** 真正进入施放时发布；待发布的数据保存在能力系统状态中。 */
  readonly emitBeforeSkillCast?: (payload: AbilitySkillPayload) => void;
  /** 原生 onPostSkillTryCastRequest 对象委托：写入延迟槽之后通知，不是 AbilityEvent。 */
  readonly onPostSkillCastRequest?: (skillCastInfo: CombatSkillCastInfo | null) => void;
  readonly buffRuntime?: AbilityBuffRuntime;
  /** 保持普通攻击、主动、被动、通用技能的原生构造顺序。 */
  readonly skills: readonly AbilitySkillRuntime[];
  /** 静态目录只登记类型身份，不创建可施放实例；换槽与类型动作也能寻址未放置技能。 */
  readonly skillDefinitions?: readonly Pick<
    AbilitySkillRuntime,
    'skillId' | 'skillType' | 'nativeSkillType' | 'normalSkillSubType'
  >[];
  /** 完整技能目录的推进顺序；有冷却的身份先更新账本，再更新其放置实例。 */
  readonly skillTickPlan?: readonly {
    readonly skillId: string;
    readonly advanceCooldown?: (deltaSeconds: number) => void;
  }[];
  /** 同一放置身份下可由战斗动作切换的技能形态。 */
  readonly skillSlotGroups?: readonly {
    readonly skillSlotKey: string;
    readonly input?: PlayerSkillInput;
    readonly defaultForInput?: boolean;
    readonly baseSkillKey: string;
    readonly stableInputSkillKeys?: readonly string[];
    readonly replacementSkillKeys: readonly string[];
  }[];
  /** 四类语义动作的显式原生路由；禁止从技能库展示组推导。 */
  readonly playerActionRoutes?: OperatorPlayerActionRoutes;
  readonly playerActionModes?: readonly OperatorPlayerActionModeDefinition[];
  readonly actionRuntime?: FrameRuntime;
  readonly resolveTickDeltas?: () => AbilityTickDeltas;
  readonly advanceSkillSlotReplacements?: (globalDeltaSeconds: number) => void;
  /** 帧末延迟施放在真正启动前回到装配根，复用施放前事件与运行时参数准备。 */
  readonly beforePostSkillCastStart?: (request: PostSkillCastRequest) => void;
  readonly onPostSkillCastResolved?: (request: PostSkillCastRequest, started: boolean) => void;
  /** 提供后才发布场景技能块的实例级实际结束边界。 */
  readonly resolveActualFrame?: () => number;
  readonly onSkillOperableBoundaryReached?: (fact: SkillOperableBoundaryFact) => void;
  /** 当前技能真正开始或被清空后通知中心状态；恢复绑定不发布生命周期事件。 */
  readonly onCurrentSkillChanged?: (type: NativeSkillType | null) => void;
  /** 原生 BattleCommandMappingConfig.dashOffsetCacheTime 换算后的帧数。 */
  readonly dashOffsetFrames?: number;
  readonly skillOffsetFrames?: number;
  /** 原生角色主控身份及功能解锁门禁，由运行环境提供。 */
  readonly canPreserveComboOnSkill?: () => boolean;
}

interface ActiveSkillBinding {
  readonly skill: AbilitySkillRuntime;
  readonly order: number;
}

function firstSkillAfter(active: readonly ActiveSkillBinding[], order: number): number {
  let low = 0,
    high = active.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (active[middle]!.order <= order) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** 按原生 PreLateTick 主干顺序推进一个实体的战斗能力。 */
export class AbilitySystemRuntime implements FrameRuntime {
  readonly #plungingAttack: AbilitySystemRuntimeOptions['plungingAttack'];
  readonly runtimeState: ReturnType<typeof createAbilitySystemState>;
  readonly #buffRuntime?: AbilityBuffRuntime;
  readonly #skills: AbilitySkillRuntime[];
  readonly #unsharedActiveSkills: ActiveSkillBinding[] = [];
  readonly #skillTickPlan?: readonly {
    readonly skillId: string;
    readonly advanceCooldown?: (deltaSeconds: number) => void;
    readonly activeSkills: ActiveSkillBinding[];
  }[];
  readonly #tickBindings = new Map<
    AbilitySkillRuntime,
    { binding: ActiveSkillBinding; active: ActiveSkillBinding[] }
  >();
  readonly #skillsById = new Map<string, AbilitySkillRuntime>();
  readonly #normalSkillSubTypes = new Map<
    string,
    NonNullable<SkillDefinition['normalSkillSubType']>
  >();
  readonly #slotGroupByStableInputSkill = new Map<string, string>();
  readonly #slotGroupByAllowedSkill = new Map<string, string>();
  readonly #defaultSlotGroupByInput = new Map<PlayerSkillInput, string>();
  readonly #playerActionRoutes?: OperatorPlayerActionRoutes;
  readonly #playerActionModes = new Map<string, OperatorPlayerActionModeDefinition>();
  readonly #skillKeysByTransitionSkillId = new Map<string, Set<string>>();
  readonly #actionRuntime?: FrameRuntime;
  readonly #resolveTickDeltas: () => AbilityTickDeltas;
  readonly #advanceSkillSlotReplacements?: (globalDeltaSeconds: number) => void;
  readonly #beforePostSkillCastStart?: (request: PostSkillCastRequest) => void;
  readonly #onPostSkillCastResolved: AbilitySystemRuntimeOptions['onPostSkillCastResolved'];
  readonly #operableBoundaries: SkillOperableBoundaryRuntime | null;
  readonly #resolveActualFrame?: () => number;
  readonly #onSkillOperableBoundaryReached?: (fact: SkillOperableBoundaryFact) => void;
  readonly #emitBeforeSkillCast: AbilitySystemRuntimeOptions['emitBeforeSkillCast'];
  readonly #onPostSkillCastRequest?: AbilitySystemRuntimeOptions['onPostSkillCastRequest'];
  readonly #dashOffsetFrames: number | undefined;
  readonly #skillOffsetFrames: number | undefined;
  readonly #canPreserveComboOnSkill: (() => boolean) | undefined;
  readonly #onCurrentSkillChanged: AbilitySystemRuntimeOptions['onCurrentSkillChanged'];

  /** 运行对象按数据中的稳定技能身份即时解析，不在字段中另存一份当前对象引用。 */
  get #currentSkill(): AbilitySkillRuntime | null {
    return this.#resolveStoredSkill(this.runtimeState.currentSkillKey);
  }
  set #currentSkill(skill: AbilitySkillRuntime | null) {
    const previousKey = this.runtimeState.currentSkillKey;
    this.runtimeState.currentSkillKey = skill === null ? null : abilitySkillKey(skill);
    if (skill === null && previousKey !== null) this.#onCurrentSkillChanged?.(null);
  }
  #processingSkill: AbilitySkillRuntime | null = null;
  #resolveStoredSkill(key: string | null): AbilitySkillRuntime | null {
    if (key === null) return null;
    const skill = this.#skillsById.get(key);
    if (skill === undefined) throw new Error(`missing ability skill binding '${key}'`);
    return skill;
  }

  constructor(
    options: AbilitySystemRuntimeOptions,
    restored?: ReturnType<typeof createAbilitySystemState>,
  ) {
    this.runtimeState = restored ?? createAbilitySystemState();
    this.#emitBeforeSkillCast = options.emitBeforeSkillCast;
    this.#buffRuntime = options.buffRuntime;
    this.#skills = [...options.skills];
    this.#actionRuntime = options.actionRuntime;
    this.#advanceSkillSlotReplacements = options.advanceSkillSlotReplacements;
    this.#playerActionRoutes = options.playerActionRoutes;
    const defaultModeLayers = new Set<string>();
    for (const mode of options.playerActionModes ?? []) {
      if (this.#playerActionModes.has(mode.modeId)) {
        throw new Error(`duplicate player-action mode '${mode.modeId}'`);
      }
      this.#playerActionModes.set(mode.modeId, mode);
      if (mode.defaultEnabled) {
        if (defaultModeLayers.has(mode.modeLayer)) {
          throw new Error(`multiple default player-action modes use layer '${mode.modeLayer}'`);
        }
        defaultModeLayers.add(mode.modeLayer);
        if (restored === undefined) {
          this.runtimeState.playerActionModeLayerOrder.push(mode.modeLayer);
          this.runtimeState.activePlayerActionModeByLayer.set(mode.modeLayer, mode.modeId);
        }
      }
    }
    this.#plungingAttack = options.plungingAttack;
    this.#beforePostSkillCastStart = options.beforePostSkillCastStart;
    this.#onPostSkillCastResolved = options.onPostSkillCastResolved;
    this.#onPostSkillCastRequest = options.onPostSkillCastRequest;
    this.#dashOffsetFrames = options.dashOffsetFrames;
    this.#skillOffsetFrames = options.skillOffsetFrames;
    this.#canPreserveComboOnSkill = options.canPreserveComboOnSkill;
    if (
      this.#skillOffsetFrames !== undefined &&
      (!Number.isFinite(this.#skillOffsetFrames) || this.#skillOffsetFrames < 0)
    )
      throw new RangeError('skillOffsetFrames must be non-negative');
    this.#onCurrentSkillChanged = options.onCurrentSkillChanged;
    if (
      this.#dashOffsetFrames !== undefined &&
      (!Number.isFinite(this.#dashOffsetFrames) || this.#dashOffsetFrames < 0)
    )
      throw new RangeError('dashOffsetFrames must be non-negative');
    if (
      (options.resolveActualFrame === undefined) !==
      (options.onSkillOperableBoundaryReached === undefined)
    ) {
      throw new Error(
        'ability skill operable boundary projection requires both actual frame and observer',
      );
    }
    this.#resolveActualFrame = options.resolveActualFrame;
    this.#onSkillOperableBoundaryReached = options.onSkillOperableBoundaryReached;
    this.#operableBoundaries =
      options.resolveActualFrame === undefined
        ? null
        : new SkillOperableBoundaryRuntime(this.runtimeState.operableBoundaries);
    this.#resolveTickDeltas =
      options.resolveTickDeltas ?? (() => uniformAbilityTickDeltas(COMBAT_FRAME_INTERVAL));
    const definedNativeSkillTypes = new Map<string, NativeSkillType>();
    for (const skill of [...(options.skillDefinitions ?? []), ...this.#skills]) {
      const nativeSkillType =
        skill.nativeSkillType ??
        (skill.skillType === undefined
          ? (() => {
              throw new Error(`ability skill '${skill.skillId}' has no native or player type`);
            })()
          : fallbackNativeSkillType(skill.skillType));
      const previousNativeSkillType = definedNativeSkillTypes.get(skill.skillId);
      if (previousNativeSkillType !== undefined && previousNativeSkillType !== nativeSkillType) {
        throw new Error(`ability skill '${skill.skillId}' has inconsistent native SkillType`);
      }
      definedNativeSkillTypes.set(skill.skillId, nativeSkillType);
      const subtype = skill.normalSkillSubType ?? 'normal';
      const previousSubtype = this.#normalSkillSubTypes.get(skill.skillId);
      if (previousSubtype !== undefined && previousSubtype !== subtype)
        throw new Error(`ability skill '${skill.skillId}' has inconsistent normal skill subtype`);
      this.#normalSkillSubTypes.set(skill.skillId, subtype);
      // 定义之间必须一致；切面里的类型可能已被 ChangeSkillType 改过，应原样保留。
      if (restored === undefined)
        this.runtimeState.nativeSkillTypeBySkillId.set(skill.skillId, nativeSkillType);
      else if (!this.runtimeState.nativeSkillTypeBySkillId.has(skill.skillId))
        throw new Error(`restored ability has no native type for '${skill.skillId}'`);
    }
    for (const skill of this.#skills) {
      const key = abilitySkillKey(skill);
      if (this.#skillsById.has(key)) {
        throw new Error(`duplicate ability skill '${key}'`);
      }
      this.#skillsById.set(key, skill);
      const transitionSkillId = skill.transitionSkillId ?? skill.skillId;
      const skillKeys = this.#skillKeysByTransitionSkillId.get(transitionSkillId) ?? new Set();
      skillKeys.add(skill.skillId);
      this.#skillKeysByTransitionSkillId.set(transitionSkillId, skillKeys);
    }
    if (options.skillTickPlan !== undefined) {
      const ids = new Set<string>();
      this.#skillTickPlan = options.skillTickPlan.map(entry => {
        if (ids.has(entry.skillId))
          throw new Error(`duplicate skill tick identity '${entry.skillId}'`);
        ids.add(entry.skillId);
        const activeSkills: ActiveSkillBinding[] = [];
        this.#skills.forEach((skill, order) => {
          if (skill.skillId !== entry.skillId) return;
          const binding = { skill, order };
          this.#tickBindings.set(skill, { binding, active: activeSkills });
          if (
            skill.state === 'casting' ||
            skill.startedInCurrentFrame ||
            abilitySkillKey(skill) === this.runtimeState.currentSkillKey
          )
            activeSkills.push(binding);
        });
        return {
          skillId: entry.skillId,
          advanceCooldown: entry.advanceCooldown,
          activeSkills,
        };
      });
      for (const skill of this.#skills) {
        if (!ids.has(skill.skillId))
          throw new Error(`skill '${skill.skillId}' is missing from tick plan`);
      }
    } else {
      this.#skills.forEach((skill, order) => {
        const binding = { skill, order };
        this.#tickBindings.set(skill, { binding, active: this.#unsharedActiveSkills });
        if (
          skill.state === 'casting' ||
          skill.startedInCurrentFrame ||
          skill.cooldown?.ready === false ||
          abilitySkillKey(skill) === this.runtimeState.currentSkillKey
        )
          this.#unsharedActiveSkills.push(binding);
      });
    }
    const slotGroupKeys = new Set<string>();
    for (const group of options.skillSlotGroups ?? []) {
      if (slotGroupKeys.has(group.skillSlotKey)) {
        throw new Error(`duplicate ability skill slot group '${group.skillSlotKey}'`);
      }
      slotGroupKeys.add(group.skillSlotKey);
      const stableInputSkillKeys = group.stableInputSkillKeys ?? [group.baseSkillKey];
      const baseSkill = this.#skills.find(skill => skill.skillId === group.baseSkillKey);
      const input =
        group.input ??
        (baseSkill === undefined
          ? 'battleSkill'
          : baseSkill.skillType === undefined
            ? (() => {
                throw new Error(
                  `ability skill slot '${group.skillSlotKey}' references a skill without player type`,
                );
              })()
            : baseSkill.skillType === 'basicAttack' ||
                baseSkill.skillType === 'finisher' ||
                baseSkill.skillType === 'plungingAttack'
              ? 'basicAttack'
              : baseSkill.skillType === 'battleSkill'
                ? 'battleSkill'
                : baseSkill.skillType === 'comboSkill'
                  ? 'comboSkill'
                  : 'ultimate');
      // 基础命令映射必须来自原生 SkillDataBundle.defaultCmdMapping / ModeData，
      // 不能由 Endaxis 的技能库分组反推。旧调用方未提供证据时不登记默认槽。
      const defaultForInput = group.defaultForInput ?? false;
      if (!stableInputSkillKeys.includes(group.baseSkillKey)) {
        throw new Error(
          `ability skill slot group '${group.skillSlotKey}' does not include its base skill`,
        );
      }
      const allowedSkillKeys = new Set([...stableInputSkillKeys, ...group.replacementSkillKeys]);
      if (
        allowedSkillKeys.size !==
        stableInputSkillKeys.length + group.replacementSkillKeys.length
      ) {
        throw new Error(`ability skill slot group '${group.skillSlotKey}' has duplicate variants`);
      }
      for (const skillKey of stableInputSkillKeys) {
        if (this.#slotGroupByStableInputSkill.has(skillKey)) {
          throw new Error(`ability skill '${skillKey}' owns multiple slot groups`);
        }
        this.#slotGroupByStableInputSkill.set(skillKey, group.skillSlotKey);
      }
      for (const skillKey of allowedSkillKeys) {
        if (this.#slotGroupByAllowedSkill.has(skillKey)) {
          throw new Error(`ability skill '${skillKey}' owns multiple slot groups`);
        }
        this.#slotGroupByAllowedSkill.set(skillKey, group.skillSlotKey);
      }
      if (restored !== undefined) {
        const saved = restored.skillSlotGroups.get(group.skillSlotKey);
        if (
          saved === undefined ||
          saved.baseSkillKey !== group.baseSkillKey ||
          saved.input !== input ||
          saved.defaultForInput !== defaultForInput ||
          saved.stableInputSkillKeys.size !== stableInputSkillKeys.length ||
          stableInputSkillKeys.some(key => !saved.stableInputSkillKeys.has(key)) ||
          saved.allowedSkillKeys.size !== allowedSkillKeys.size ||
          [...allowedSkillKeys].some(key => !saved.allowedSkillKeys.has(key)) ||
          !allowedSkillKeys.has(saved.currentSkillKey)
        )
          throw new Error(`restored skill slot '${group.skillSlotKey}' does not match program`);
      } else
        this.runtimeState.skillSlotGroups.set(group.skillSlotKey, {
          baseSkillKey: group.baseSkillKey,
          input,
          defaultForInput,
          stableInputSkillKeys: new Set(stableInputSkillKeys),
          allowedSkillKeys,
          currentSkillKey: group.baseSkillKey,
        });
      if (defaultForInput) {
        if (this.#defaultSlotGroupByInput.has(input)) {
          throw new Error(`multiple default ability skill slots use input '${input}'`);
        }
        this.#defaultSlotGroupByInput.set(input, group.skillSlotKey);
      }
    }
    if (restored !== undefined) {
      if (restored.skillSlotGroups.size !== slotGroupKeys.size)
        throw new Error('restored skill slot groups do not match program');
      for (const [layer, modeId] of restored.activePlayerActionModeByLayer) {
        if (this.#playerActionModes.get(modeId)?.modeLayer !== layer)
          throw new Error(`restored player-action mode '${modeId}' does not match program`);
      }
      for (const activation of restored.playerActionModeActivations.values()) {
        if (
          this.#playerActionModes.get(activation.modeId)?.modeLayer !== activation.layer ||
          (activation.previousModeId !== null &&
            this.#playerActionModes.get(activation.previousModeId)?.modeLayer !== activation.layer)
        )
          throw new Error('restored player-action mode activation does not match program');
      }
      this.#resolveStoredSkill(restored.currentSkillKey);
      if (
        restored.comboOffsetTargetSkillKey !== null &&
        !this.#skills.some(skill => skill.skillId === restored.comboOffsetTargetSkillKey)
      )
        throw new Error(
          `restored combo offset target '${restored.comboOffsetTargetSkillKey}' is not registered`,
        );
      if (restored.comboOffsetModifier !== null) {
        const offset = restored.comboOffsetModifier;
        if (
          !Number.isFinite(offset.remainingFrames) ||
          offset.remainingFrames <= 0 ||
          !this.#skills.some(skill => skill.skillId === offset.targetSkillKey)
        )
          throw new Error('restored combo offset modifier does not match the skill program');
      }
      if (
        restored.comboOffsetRecordedSkillKey !== null &&
        !this.#skillsById.has(restored.comboOffsetRecordedSkillKey)
      )
        throw new Error(
          `restored combo offset record '${restored.comboOffsetRecordedSkillKey}' is not registered`,
        );
    }
  }

  get currentSkillId(): string | null {
    return this.#currentSkill?.skillId ?? null;
  }

  /** 当前正在执行的释放身份；用于把输入诊断准确定位到轴上的技能块。 */
  get currentSkillCastId(): string | undefined {
    return this.#currentSkill?.state === 'casting' ? this.#currentSkill.castId : undefined;
  }

  /** 原生 curProcessingSkill：同步临时技能优先，随后回到仍在执行的当前技能。 */
  get currentProcessingSkillCastId(): number | undefined {
    const skill =
      this.#processingSkill ??
      (this.#currentSkill?.state === 'casting' ? this.#currentSkill : null);
    return skill?.processingSkillCastId;
  }

  #withProcessingSkill(skill: AbilitySkillRuntime, execute: () => void): void {
    const previous = this.#processingSkill;
    this.#processingSkill = skill;
    try {
      execute();
    } finally {
      this.#processingSkill = previous;
    }
  }

  get currentSkillType(): SkillType | undefined {
    return this.#currentSkill?.state === 'casting' ? this.#currentSkill.skillType : undefined;
  }

  get currentNativeSkillType(): NativeSkillType | undefined {
    return this.#currentSkill?.state === 'casting'
      ? this.runtimeState.nativeSkillTypeBySkillId.get(this.#currentSkill.skillId)
      : undefined;
  }

  get currentUltimateBlocksDash(): boolean {
    return this.currentNativeSkillType === 'ultimateSkill' && this.#currentSkill?.canDash !== true;
  }

  /** 查询可变原生类型，不按技能库分组或玩家操作重新推断。 */
  nativeSkillTypeForSkill(skillId: string): NativeSkillType {
    const type = this.runtimeState.nativeSkillTypeBySkillId.get(skillId);
    if (type === undefined)
      throw new Error(`unknown ability skill '${skillId}' for native SkillType query`);
    return type;
  }

  /** 原生 getter 同时读取可变 SkillType 与不可变 SkillData 子类型。 */
  normalSkillSubTypeForSkill(skillId: string): SkillDefinition['normalSkillSubType'] {
    return this.nativeSkillTypeForSkill(skillId) === 'normalSkill'
      ? this.#normalSkillSubTypes.get(skillId)
      : undefined;
  }

  /** ChangeSkillType 修改同一原生技能身份的运行时类型，不改变玩家操作槽位。 */
  changeNativeSkillType(skillId: string, nativeSkillType: NativeSkillType): void {
    if (!this.runtimeState.nativeSkillTypeBySkillId.has(skillId)) {
      throw new Error(`unknown ability skill '${skillId}' for native SkillType mutation`);
    }
    this.runtimeState.nativeSkillTypeBySkillId.set(skillId, nativeSkillType);
  }

  get currentSkillTimelineFrame(): number | undefined {
    return this.#currentSkill?.state === 'casting'
      ? this.#currentSkill.currentTimelineFrame
      : undefined;
  }

  /** 结束回调可能已切换到另一技能，不能清除新实例。 */
  interruptCurrentSkill(reason: 'default' | 'enterFreeState' = 'default'): void {
    this.#cancelPlungingAttack();
    const current = this.#currentSkill;
    if (current?.state === 'casting') current.interrupt(reason);
    if (this.#currentSkill === current && current?.state !== 'casting') this.#currentSkill = null;
  }

  /** 控制标签新增时的原生中断；移除标签不会恢复此前技能。 */
  applyControlTagChange(interrupt: boolean, clearCombo: boolean): void {
    if (interrupt) this.interruptCurrentSkill();
    if (clearCombo) this.#clearComboOffset(true);
  }

  /** CharacterMainCtrlSystem 进入/退出均调用 ClearOffsetModifier(true)，不移除普攻模式。 */
  resetComboOnControlChange(): void {
    this.#clearComboOffset(true);
  }

  /** CenterDashState.OnEnter：Dash 独立于技能接续许可，直接以 Dash 原因结束当前技能。 */
  interruptCurrentSkillForDash(): {
    readonly skillId: string;
    readonly castId: string | undefined;
    readonly nativeSkillType: NativeSkillType;
    readonly timelineFrame: number | undefined;
  } | null {
    this.#cancelPlungingAttack();
    const current = this.#currentSkill?.state === 'casting' ? this.#currentSkill : null;
    if (current === null) return null;
    const result = {
      skillId: current.skillId,
      castId: current.castId,
      nativeSkillType: this.runtimeState.nativeSkillTypeBySkillId.get(current.skillId)!,
      timelineFrame: current.currentTimelineFrame,
    };
    if (result.nativeSkillType === 'attack' || this.runtimeState.comboOffsetModifier !== null)
      this.#createComboOffset('dash', null);
    current.interrupt('dash');
    if (this.#currentSkill === current && current.state !== 'casting') this.#currentSkill = null;
    return result;
  }

  /** CharacterData 原生战技路由的当前身份；缺少路由时不按 UI 分组猜测。 */
  get currentNormalSkillId(): string | undefined {
    return this.resolvePlayerSkillSlot('battleSkill');
  }

  resolvePlayerSkillSlot(input: Exclude<PlayerSkillInput, 'basicAttack'>): string | undefined {
    const route = this.#playerActionRoutes?.[input];
    return route?.kind === 'skillSlot'
      ? this.currentSkillKeyForSlot(route.skillSlotKey)
      : undefined;
  }

  /** 原生槽位成员关系；与技能库的展示组无关。 */
  skillSlotKeyForSkill(skillId: string): string | undefined {
    return this.#slotGroupByAllowedSkill.get(skillId);
  }

  /** 读取当前槽位身份；未知槽位不回退为基础技能。 */
  currentSkillKeyForSlot(skillSlotKey: string): string {
    const group = this.runtimeState.skillSlotGroups.get(skillSlotKey);
    if (group === undefined) {
      throw new Error(`unknown ability skill slot group '${skillSlotKey}'`);
    }
    return group.currentSkillKey;
  }

  /** 换入时按原生槽位修改技能类型；撤销只还原槽位，不撤销既有类型写入。 */
  changeSkillSlot(skillSlotKey: string, targetSkillKey: string, reverting = false): string {
    const group = this.runtimeState.skillSlotGroups.get(skillSlotKey);
    if (group === undefined) {
      throw new Error(`unknown ability skill slot group '${skillSlotKey}'`);
    }
    if (!group.allowedSkillKeys.has(targetSkillKey)) {
      throw new Error(
        `skill '${targetSkillKey}' is not a variant of ability skill slot group '${skillSlotKey}'`,
      );
    }
    const previousSkillKey = group.currentSkillKey;
    if (!reverting && group.input !== 'basicAttack') {
      this.changeNativeSkillType(
        targetSkillKey,
        group.input === 'battleSkill'
          ? 'normalSkill'
          : group.input === 'comboSkill'
            ? 'comboSkill'
            : 'ultimateSkill',
      );
    }
    group.currentSkillKey = targetSkillKey;
    return previousSkillKey;
  }

  /**
   * 按玩家操作解析当前槽位，并与时间轴块显式声明的具体技能核对。
   * 基础状态下，多段稳定输入各自保持身份；换槽后，同组玩家操作只会解析到当前替换技能。
   */
  resolvePlayerInputSkill(
    expectedSkillKey: string,
    action?: PlayerSkillInput,
    finisherAvailable = false,
  ):
    | { readonly status: 'matched'; readonly actualSkillKey: string }
    | { readonly status: 'mismatched'; readonly actualSkillKey: string }
    | { readonly status: 'notApplicable'; readonly reason: string }
    | { readonly status: 'unknown'; readonly reason: string } {
    if (this.#playerActionRoutes !== undefined) {
      const matchingInputs = Object.entries(this.#playerActionRoutes).flatMap(([input, route]) => {
        if (route === undefined) return [];
        if (action !== undefined && input !== action) return [];
        if (route.kind === 'basicAttack') {
          // 显式 Attack 可能被映射到其他槽位的技能，例如别礼终结技期间映射到连携。
          return action === 'basicAttack' || route.skillKeys.includes(expectedSkillKey)
            ? [input as PlayerSkillInput]
            : [];
        }
        const group = this.runtimeState.skillSlotGroups.get(route.skillSlotKey);
        return group?.allowedSkillKeys.has(expectedSkillKey) === true
          ? [input as PlayerSkillInput]
          : [];
      });
      if (matchingInputs.length === 0) {
        return {
          status: 'unknown',
          reason:
            action === undefined
              ? 'skill is not reachable from an imported player action route'
              : `skill is not reachable from player action '${action}'`,
        };
      }
      if (matchingInputs.length > 1) {
        return { status: 'unknown', reason: 'skill is reachable from multiple player actions' };
      }
      const input = matchingInputs[0]!;
      const route = this.#playerActionRoutes[input]!;
      if (route.kind === 'skillSlot') {
        const actualSkillKey = this.runtimeState.skillSlotGroups.get(
          route.skillSlotKey,
        )!.currentSkillKey;
        return actualSkillKey === expectedSkillKey
          ? { status: 'matched', actualSkillKey }
          : { status: 'mismatched', actualSkillKey };
      }
      const expectedSkillType = this.#skills.find(
        skill => skill.skillId === expectedSkillKey,
      )?.skillType;
      if (expectedSkillType === 'plungingAttack' && !this.inAirMovement) {
        return {
          status: 'notApplicable',
          reason: 'grounded plunging attack block includes its own jump',
        };
      }
      const candidate = this.resolveBasicAttackCommand(finisherAvailable);
      if (candidate.status === 'unknown') return candidate;
      return candidate.skillKey === expectedSkillKey
        ? { status: 'matched', actualSkillKey: candidate.skillKey }
        : { status: 'mismatched', actualSkillKey: candidate.skillKey };
    }

    return {
      status: 'unknown',
      reason: 'operator has no imported player action routes',
    };
  }

  /** Buff 映射高于 Skill/Mode；按注册身份撤销，不恢复已失效的快照。 */
  overrideBasicAttackMapping(mapping: RegisteredBasicAttackMapping): {
    readonly registrationId: number;
    finish(): void;
  } {
    const token = registerAbilityBasicAttackMapping(this.runtimeState, mapping);
    return {
      registrationId: token,
      finish: () => this.finishBasicAttackMapping(token),
    };
  }

  /** 删除当前分支的指定登记，其他映射及其优先级保持不变。 */
  finishBasicAttackMapping(registrationId: number): void {
    finishAbilityBasicAttackMapping(this.runtimeState, registrationId);
  }

  /** 按当前战场状态选择 Attack 命令的具体技能；手排块核对与实际按键输入共用。 */
  resolveBasicAttackCommand(finisherAvailable: boolean): AttackCommandResolution {
    const route = this.#playerActionRoutes?.basicAttack;
    if (route?.kind !== 'basicAttack')
      return { status: 'unknown', reason: 'operator has no imported basic-attack route' };
    if (this.inAirMovement) {
      const skillKey = this.availableAirAttack;
      return skillKey === undefined
        ? {
            status: 'unknown',
            reason: 'no attack available at the current airborne height or phase',
          }
        : { status: 'resolved', skillKey };
    }

    if (finisherAvailable) {
      const finisher = [...this.runtimeState.nativeSkillTypeBySkillId].find(
        ([key, type]) => type === 'breakingAttack' && route.skillKeys.includes(key),
      );
      if (finisher !== undefined) return { status: 'resolved', skillKey: finisher[0] };
    }
    // 同优先级取首项，优先级顺序为 Buff、当前技能、接续偏移、模式和基础映射。
    const buff = this.runtimeState.buffBasicAttackMappings.entries().next();
    if (!buff.done)
      return this.#resolveNativeAttackMapping(
        buff.value[1],
        { kind: 'buff', id: buff.value[0] },
        `Buff command mapping target '${buff.value[1].skillId}' is not unique`,
      );
    const current = this.#currentSkill;
    const skillMapping =
      current?.state === 'casting' && current.currentTimelineFrame !== undefined
        ? current.basicAttackMappings?.entries().next().value
        : undefined;
    if (current !== null && skillMapping !== undefined) {
      const [id, definition] = skillMapping;
      return this.#resolveNativeAttackMapping(
        definition,
        { kind: 'skill', ownerSkillKey: abilitySkillKey(current), id },
        `command mapping target '${definition.skillId}' is not unique`,
      );
    }
    const offset = this.runtimeState.comboOffsetModifier;
    if (offset !== null)
      return {
        status: 'resolved',
        skillKey: offset.targetSkillKey,
        mapping: { kind: 'offset', id: offset.registrationId },
      };
    for (const layer of this.runtimeState.playerActionModeLayerOrder) {
      const modeId = this.runtimeState.activePlayerActionModeByLayer.get(layer);
      if (modeId === undefined) continue;
      const mapping = this.#playerActionModes.get(modeId)?.commandMappings?.basicAttack;
      if (mapping !== undefined)
        return this.#resolveNativeAttackMapping(
          mapping,
          { kind: 'mode', id: this.runtimeState.modeMappingRevision },
          `active mode maps basic attack to unconverted native skill '${mapping.skillId}'`,
        );
    }
    return route.defaultSkillKey === undefined
      ? { status: 'unknown', reason: 'native basic-attack command mapping is not imported' }
      : { status: 'resolved', skillKey: route.defaultSkillKey };
  }

  #resolveNativeAttackMapping(
    definition: RegisteredBasicAttackMapping,
    mapping: BasicAttackMappingRegistration,
    missingReason: string,
  ): AttackCommandResolution {
    const keys = this.#skillKeysByTransitionSkillId.get(definition.skillId);
    if (keys?.size !== 1) return { status: 'unknown', reason: missingReason };
    return {
      status: 'resolved',
      skillKey: [...keys][0]!,
      mapping:
        definition.cacheEndByAction === false ? { ...mapping, cacheEndByAction: false } : mapping,
      ...(definition.cacheTimeSeconds === undefined
        ? {}
        : { cacheTimeSeconds: definition.cacheTimeSeconds }),
    };
  }

  hasAttackMapping(mapping: BasicAttackMappingRegistration): boolean {
    switch (mapping.kind) {
      case 'buff':
        return this.runtimeState.buffBasicAttackMappings.has(mapping.id);
      case 'skill':
        return (
          this.#skillsById.get(mapping.ownerSkillKey)?.basicAttackMappings?.has(mapping.id) === true
        );
      case 'offset':
        return this.runtimeState.comboOffsetModifier?.registrationId === mapping.id;
      case 'mode':
        return this.runtimeState.modeMappingRevision === mapping.id;
    }
  }

  /** SwitchModeAction 在一个 modeLayer 上替换活动模式，并返回按动作寿命恢复的句柄。 */
  activatePlayerActionMode(modeId: string): { readonly registrationId: number; finish(): void } {
    const mode = this.#playerActionModes.get(modeId);
    if (mode === undefined) throw new Error(`unknown player-action mode '${modeId}'`);
    const previousModeId = this.runtimeState.activePlayerActionModeByLayer.get(mode.modeLayer);
    const id = activateAbilityPlayerActionMode(this.runtimeState, mode.modeLayer, modeId);
    // 原生 _ApplyModeChange 对角色调用 ClearOffsetModifier(true)，模式变化后不沿用旧普攻序列。
    if (previousModeId !== modeId) this.#rebuildModeMappings();
    return this.bindPlayerActionModeActivation(id);
  }

  /** 只绑定已经存在的切换，不再次覆盖模式或重新分配编号。 */
  bindPlayerActionModeActivation(registrationId: number): {
    readonly registrationId: number;
    finish(): void;
  } {
    if (!this.runtimeState.playerActionModeActivations.has(registrationId))
      throw new Error(`player-action mode activation ${registrationId} is missing`);
    return {
      registrationId,
      finish: () => this.finishPlayerActionModeActivation(registrationId),
    };
  }

  /** 按当前分支的数据结束登记，重复结束不产生副作用。 */
  finishPlayerActionModeActivation(registrationId: number): void {
    const activation = this.runtimeState.playerActionModeActivations.get(registrationId);
    const previousModeId =
      activation === undefined
        ? undefined
        : this.runtimeState.activePlayerActionModeByLayer.get(activation.layer);
    finishAbilityPlayerActionMode(this.runtimeState, registrationId);
    if (
      activation !== undefined &&
      this.runtimeState.activePlayerActionModeByLayer.get(activation.layer) !== previousModeId
    )
      this.#rebuildModeMappings();
  }

  #rebuildModeMappings(): void {
    this.runtimeState.modeMappingRevision++;
    this.#clearComboOffset(true);
  }

  evaluatePlayerInputInterruption(
    expectedSkillKey: string,
    castId?: string,
  ):
    | { readonly status: 'allowed' }
    | { readonly status: 'blocked'; readonly currentSkillKey: string }
    | { readonly status: 'unknown'; readonly reason: string } {
    const current = this.#currentSkill?.state === 'casting' ? this.#currentSkill : null;
    if (current === null) return { status: 'allowed' };
    const next = this.#requireSkill(expectedSkillKey, castId, false);
    const nextSkillId = next.transitionSkillId ?? next.skillId;
    if (current.activeAllowedNextSkillIds?.includes(nextSkillId)) return { status: 'allowed' };
    if (next.skillType === 'plungingAttack') return { status: 'allowed' };
    const nextNativeSkillType = this.runtimeState.nativeSkillTypeBySkillId.get(next.skillId)!;
    const currentNativeSkillType = this.runtimeState.nativeSkillTypeBySkillId.get(current.skillId)!;
    if (
      nativeSkillInterruptPriority(nextNativeSkillType) >
      nativeSkillInterruptPriority(currentNativeSkillType)
    )
      return { status: 'allowed' };
    if (current.canInterrupt === true) return { status: 'allowed' };
    if (current.canInterrupt === undefined) {
      return { status: 'unknown', reason: 'current skill has no recovered interrupt boundary' };
    }
    return { status: 'blocked', currentSkillKey: current.skillId };
  }

  canStartSkill(skillId: string, castId?: string, resolveSkillSlot = true): boolean {
    return this.#requireSkill(skillId, castId, resolveSkillSlot).canStart();
  }

  resolveSkillId(skillId: string, castId?: string, resolveSkillSlot = true): string {
    return this.#requireSkill(skillId, castId, resolveSkillSlot).skillId;
  }

  prepareSkillStartBlackboard(
    skillId: string,
    castId: string | undefined,
    values: Readonly<Record<string, number>>,
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (skill.prepareStartBlackboard === undefined) {
      if (Object.keys(values).length > 0) {
        throw new Error(`skill '${skillId}' cannot receive start blackboard values`);
      }
      return;
    }
    skill.prepareStartBlackboard(values);
  }

  prepareSkillCastId(
    skillId: string,
    castId: string | undefined,
    skillCastId: number,
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (skill.prepareSkillCastId === undefined) {
      throw new Error(`skill '${skillId}' cannot receive a prepared skill cast id`);
    }
    skill.prepareSkillCastId(skillCastId);
  }

  prepareCastInput(
    skillId: string,
    castId: string | undefined,
    input: {
      readonly skipApplyCost: boolean;
      readonly inputTarget?: RuntimeTargetRef | null;
      readonly inputTargets?: readonly RuntimeTargetRef[];
      readonly allowMultiInputTarget?: boolean;
      readonly inheritedSkillCastInfo?: CombatSkillCastInfo;
      readonly producedBy?: CombatObjectRef;
    },
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (skill.prepareCastInput === undefined) {
      throw new Error(`skill '${skillId}' cannot receive cast input`);
    }
    skill.prepareCastInput(input);
  }

  prepareAfterSkillCastStart(
    skillId: string,
    castId: string | undefined,
    preparation: SkillCastStartPreparation,
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (skill.prepareAfterCastStart === undefined)
      throw new Error(`skill '${skillId}' cannot receive afterCastStart preparation`);
    skill.prepareAfterCastStart(preparation);
  }

  prepareBeforeSkillCastStart(
    skillId: string,
    castId: string | undefined,
    payload: BeforeSkillCastPreparation['payload'],
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    this.runtimeState.beforeCastStarts.set(abilitySkillKey(skill), {
      skillId,
      castId,
      resolveSkillSlot,
      payload: structuredClone(payload),
    });
  }

  /** 先清除登记，再创建本次执行使用的附着入口；入口不会保存进状态。 */
  #takeBeforeCastStart(skill: AbilitySkillRuntime): (() => void) | undefined {
    const key = abilitySkillKey(skill);
    const preparation = takeBeforeSkillCastPreparation(this.runtimeState, key);
    if (preparation === undefined) return undefined;
    return () =>
      this.#emitBeforeSkillCast?.({
        ...preparation.payload,
        attachBuffToCurrentSkill: buff =>
          this.attachBuffToSkillCast(
            preparation.skillId,
            preparation.castId,
            preparation.payload.skillCastId,
            buff,
            preparation.resolveSkillSlot,
          ),
      });
  }

  attachBuffToSkillCast(
    skillId: string,
    castId: string | undefined,
    skillCastId: number,
    buff: BuffApplicationHandle,
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (skill.attachBuffToCast === undefined) {
      throw new Error(`skill '${skillId}' cannot attach Buff instances`);
    }
    skill.attachBuffToCast(skillCastId, buff);
  }

  tryStartSkill(skillId: string, castId?: string, resolveSkillSlot = true): boolean {
    return this.#tryStartSkill(skillId, castId, resolveSkillSlot, false);
  }

  /** 时间轴玩家输入执行显式技能，不允许槽位解析静默替换其身份。 */
  tryStartTimelineSkill(skillId: string, castId?: string): boolean {
    return this.#tryStartSkill(skillId, castId, false, true);
  }

  /**
   * 实体按明确技能 ID 立即施放，不经过玩家槽位或延迟请求。
   * 投射物的 _CastSkill 会在查找技能前打断当前技能，普通能力实体没有这一步。
   * 来源可省略：不继承时由 SkillRuntime 分配本次施放身份。
   */
  tryStartEntitySkill(
    skillId: string,
    inheritedSkillCastInfo: CombatSkillCastInfo | undefined,
    inputTarget?: RuntimeTargetRef,
    interruptCurrentSkill = false,
    prepareStart?: () => CombatSkillCastInfo,
    targetOptions?: {
      readonly inputTargets?: readonly RuntimeTargetRef[];
      readonly allowMultiInputTarget?: boolean;
    },
  ): boolean {
    if (interruptCurrentSkill) this.interruptCurrentSkill();
    const skill = this.#skillsById.get(abilitySkillKey({ skillId }));
    if (skill === undefined || !skill.canStart() || skill.cooldown?.ready === false) return false;
    if (skill.prepareCastInput === undefined)
      throw new Error(`skill '${skillId}' cannot receive entity cast input`);
    const castInfo = prepareStart?.() ?? inheritedSkillCastInfo;
    // This preparation port stores cast input; it does not enqueue a deferred request.
    skill.prepareCastInput({
      skipApplyCost: false,
      ...(castInfo === undefined ? {} : { inheritedSkillCastInfo: Object.freeze({ ...castInfo }) }),
      inputTarget,
      ...targetOptions,
    });
    return this.#startAvailableSkill(skill, false);
  }

  #tryStartSkill(
    skillId: string,
    castId: string | undefined,
    resolveSkillSlot: boolean,
    forceTimelinePayment: boolean,
  ): boolean {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (!skill.canStart()) return false;
    return this.#startAvailableSkill(skill, forceTimelinePayment);
  }

  /** All immediate entrances share processing context, before-cast hooks and startup. */
  #startAvailableSkill(skill: AbilitySkillRuntime, forceTimelinePayment: boolean): boolean {
    const plunge = this.runtimeState.plungingAttack;
    if (
      plunge !== null &&
      (skill.castId !== plunge.castId ||
        (skill.skillId !== this.#plungingAttack?.startSkillId &&
          skill.skillId !== plunge.endSkillId))
    )
      this.#cancelPlungingAttack();
    const skillId = skill.skillId;
    if (forceTimelinePayment) {
      if (skill.prepareForcedTimelineCast === undefined) {
        throw new Error(`skill '${skillId}' cannot receive a forced timeline cast`);
      }
      skill.prepareForcedTimelineCast();
    }
    const previousSkill = this.#currentSkill?.state === 'casting' ? this.#currentSkill : null;
    const beforeCastStart = this.#takeBeforeCastStart(skill);

    if (
      skill.trySwitchToBuffCast?.(
        previousSkill?.skillCastInfo === undefined
          ? undefined
          : {
              skillType: previousSkill.skillType,
              skillCastInfo: previousSkill.skillCastInfo,
              get canInterrupt() {
                const value = previousSkill.canInterrupt;
                if (value === undefined) {
                  throw new Error(
                    `current skill '${previousSkill.skillId}' does not expose canInterrupt`,
                  );
                }
                return value;
              },
            },
        beforeCastStart,
        execute => this.#withProcessingSkill(skill, execute),
      ) === true
    ) {
      this.#activateSkill(skill);
      return true;
    }

    // 原生先登记新 CurrentSkill 并结束旧技能，再进入新技能的 BeforeCastStart。
    // 下一技能消费型 Buff 因而不会被旧技能随后发布的 SkillEnd 清掉。
    this.#currentSkill = skill;
    if (previousSkill !== null) this.#interruptForNextSkill(previousSkill, skill);
    if (beforeCastStart !== undefined) this.#withProcessingSkill(skill, beforeCastStart);
    this.#prepareComboOffsetForCast(skill);
    if (!skill.tryStart()) {
      throw new Error(`skill '${skillId}' became unavailable during synchronous cast start`);
    }
    this.#onSkillCastStart(skill);
    this.#beginSkillOperableBoundary(skill);
    return true;
  }

  /** 同一帧多次写入会覆盖旧值；消费前先清槽，使消费期间的新请求留到下一帧。 */
  requestPostSkillCast(request: PostSkillCastRequest): void {
    this.#requireSkill(request.skillId, request.castId, request.resolveSkillSlot !== false);
    const inheritedSkillCastInfo = storePostSkillCastRequest(this.runtimeState, request);
    this.#onPostSkillCastRequest?.(inheritedSkillCastInfo);
  }

  /** 输入阶段提交新的放置块实例；技能定义和共享冷却必须已经登记。 */
  registerCastInstance(skill: AbilitySkillRuntime): void {
    if (skill.castId === undefined || skill.castId.length === 0)
      throw new Error('submitted skill instance requires a castId');
    const key = abilitySkillKey(skill);
    if (this.#skillsById.has(key)) throw new Error(`duplicate ability skill '${key}'`);
    const definition = this.#skillsById.get(abilitySkillKey({ skillId: skill.skillId }));
    if (definition === undefined)
      throw new Error(`submitted skill '${skill.skillId}' has no registered definition`);
    if (
      skill.skillType !== definition.skillType ||
      skill.nativeSkillType !== definition.nativeSkillType ||
      (skill.transitionSkillId ?? skill.skillId) !==
        (definition.transitionSkillId ?? definition.skillId)
    )
      throw new Error(`submitted skill '${skill.skillId}' disagrees with its definition`);
    const tickEntry = this.#skillTickPlan?.find(entry => entry.skillId === skill.skillId);
    if (this.#skillTickPlan !== undefined && tickEntry === undefined)
      throw new Error(`skill '${skill.skillId}' is missing from tick plan`);
    // 所有校验先完成，再同时更新寻址表和推进列表，失败不能留下半注册实例。
    this.#skillsById.set(key, skill);
    this.#skills.push(skill);
    this.#tickBindings.set(skill, {
      binding: { skill, order: this.#skills.length - 1 },
      active: tickEntry?.activeSkills ?? this.#unsharedActiveSkills,
    });
    if (
      skill.state === 'casting' ||
      skill.startedInCurrentFrame ||
      (tickEntry === undefined && skill.cooldown?.ready === false)
    )
      this.#activateSkill(skill);
  }

  advanceFrame(): void {
    const deltas = this.#resolveTickDeltas();
    this.#advancePlungingAttack(deltas.selfScaledDeltaSeconds);
    if (this.#buffRuntime?.advanceWithDeltas !== undefined) {
      this.#buffRuntime.advanceWithDeltas(deltas);
    } else {
      this.#buffRuntime?.advanceFrame();
    }
    if (this.#skillTickPlan !== undefined) {
      for (const entry of this.#skillTickPlan) {
        // 同一个原生技能的多次摆放共享冷却，任一实例当帧 DoCast 都保护该账本。
        // 仅归零增量，不跳过 Tick：零时刻条件/动作仍有生命周期语义。
        entry.advanceCooldown?.(
          entry.activeSkills.some(({ skill }) => skill.startedInCurrentFrame)
            ? 0
            : deltas.skillCooldownDeltaSeconds,
        );
        this.#advanceActiveSkills(entry.activeSkills, deltas, true);
      }
    } else {
      this.#advanceActiveSkills(this.#unsharedActiveSkills, deltas, false);
    }
    if (this.#operableBoundaries !== null) {
      const actualFrame = this.#resolveActualFrame!();
      for (const fact of this.#operableBoundaries.advance(
        deltas.selfScaledDeltaSeconds * COMBAT_FRAMES_PER_SECOND,
        actualFrame,
      )) {
        this.#onSkillOperableBoundaryReached!(fact);
      }
    }
    this.#commitComboOffsetTargetAtRecordFrame();
    if (this.#currentSkill?.state !== 'casting') this.#currentSkill = null;
    this.#advanceComboOffset(deltas.globalScaledDeltaSeconds * COMBAT_FRAMES_PER_SECOND);
    this.#advanceSkillSlotReplacements?.(deltas.globalScaledDeltaSeconds);
    this.#flushPostSkillCastRequest();
    this.#buffRuntime?.recycleFinishedBuffs?.();
    this.#actionRuntime?.advanceFrame();
  }

  #advanceActiveSkills(
    active: ActiveSkillBinding[],
    deltas: AbilityTickDeltas,
    sharedCooldown: boolean,
  ): void {
    // 回调可插入其他技能：已越过的登记位置留到下一帧，后面的位置仍在本帧执行。
    let order = -1;
    while (true) {
      const binding = active[firstSkillAfter(active, order)];
      if (binding === undefined) break;
      order = binding.order;
      const skill = binding.skill;
      if (skill.state === 'casting' || (!sharedCooldown && skill.cooldown?.ready === false)) {
        if (skill.advance !== undefined)
          skill.advance(
            skill.startedInCurrentFrame ? 0 : deltas.selfScaledDeltaSeconds,
            sharedCooldown || skill.startedInCurrentFrame ? 0 : deltas.skillCooldownDeltaSeconds,
          );
        else skill.advanceFrame();
      }
      // 结束当帧仍要发布显示边界；同帧开始又结束的实例保留到下一帧，保护共享冷却。
      this.#publishRuntimeOperableBoundary(skill);
      if (
        skill.state !== 'casting' &&
        !skill.startedInCurrentFrame &&
        (sharedCooldown || skill.cooldown?.ready !== false)
      )
        active.splice(active.indexOf(binding), 1);
    }
  }

  #flushPostSkillCastRequest(): void {
    const request = takePostSkillCastRequest(this.runtimeState);
    if (request === null) return;

    const previousSkill = this.#currentSkill?.state === 'casting' ? this.#currentSkill : null;
    const nextSkill = this.#requireSkill(
      request.skillId,
      request.castId,
      request.resolveSkillSlot !== false,
    );
    if (request.interruptCurrentSkillOnlyWhenTargetCastable === true && !nextSkill.canStart()) {
      this.#onPostSkillCastResolved?.(request, false);
      return;
    }
    // 与同步施放一致：旧技能结束回调应当能观察到已经登记的新 CurrentSkill。
    this.#currentSkill = nextSkill;
    if (previousSkill !== null) this.#interruptForNextSkill(previousSkill, nextSkill);
    this.#beforePostSkillCastStart?.(request);
    const beforeCastStart = this.#takeBeforeCastStart(nextSkill);
    beforeCastStart?.();
    this.#prepareComboOffsetForCast(nextSkill);
    const started = nextSkill.tryStart();
    if (started) {
      this.#onSkillCastStart(nextSkill);
      this.#beginSkillOperableBoundary(nextSkill);
    } else {
      this.#currentSkill = null;
    }
    this.#onPostSkillCastResolved?.(request, started);
  }

  /** 原生 TryCastSkill 在 BeforeCastStart 后、DoCast 前清除不保留连段技能的旧缓存。 */
  #prepareComboOffsetForCast(skill: AbilitySkillRuntime): void {
    const type = this.nativeSkillTypeForSkill(skill.skillId);
    if (type === 'attack' || type === 'dodge' || skill.dontInterruptCombo === true) return;
    this.#clearComboOffset(true);
  }

  #interruptForNextSkill(previousSkill: AbilitySkillRuntime, nextSkill: AbilitySkillRuntime): void {
    if (
      this.#canPreserveComboOnSkill?.() === true &&
      nextSkill.dontInterruptCombo === true &&
      (this.nativeSkillTypeForSkill(previousSkill.skillId) === 'attack' ||
        this.runtimeState.comboOffsetModifier !== null)
    )
      this.#createComboOffset('skill', nextSkill.transitionSkillId ?? nextSkill.skillId);
    previousSkill.interrupt('castNextSkill', {
      nextSkillId: nextSkill.transitionSkillId ?? nextSkill.skillId,
      ...(nextSkill.castId === undefined ? {} : { nextCastId: nextSkill.castId }),
      attachBuffToNextSkill: buff => {
        if (nextSkill.attachInheritedBuff === undefined) {
          throw new Error(`skill '${nextSkill.skillId}' cannot inherit Buff instances`);
        }
        nextSkill.attachInheritedBuff(buff);
      },
    });
  }

  #onSkillCastStart(skill: AbilitySkillRuntime): void {
    this.#activateSkill(skill);
    this.#onCurrentSkillChanged?.(this.nativeSkillTypeForSkill(skill.skillId));
    if (
      this.runtimeState.nativeSkillTypeBySkillId.get(skill.skillId) !== 'attack' ||
      skill.skillType === 'plungingAttack'
    )
      return;
    this.runtimeState.comboOffsetTargetSkillKey = skill.skillId;
    this.runtimeState.comboOffsetRecordedSkillKey = null;
    if (this.runtimeState.comboOffsetModifier !== null)
      this.runtimeState.comboOffsetModifier.skillCasted = true;
    if (skill.offsetRecordFrame === 0) this.#commitComboOffsetTargetAtRecordFrame();
  }

  /** 活跃列表只是当前分支的执行索引；恢复时由技能状态重建，不写入切面。 */
  #activateSkill(skill: AbilitySkillRuntime): void {
    const entry = this.#tickBindings.get(skill);
    if (entry === undefined || entry.active.includes(entry.binding)) return;
    entry.active.splice(firstSkillAfter(entry.active, entry.binding.order), 0, entry.binding);
  }

  #commitComboOffsetTargetAtRecordFrame(): void {
    const skill = this.#currentSkill?.state === 'casting' ? this.#currentSkill : null;
    if (
      skill === null ||
      this.runtimeState.nativeSkillTypeBySkillId.get(skill.skillId) !== 'attack' ||
      skill.skillType === 'plungingAttack' ||
      skill.offsetRecordFrame === undefined ||
      (skill.passedFrames ?? 0) + 0.0003 < skill.offsetRecordFrame
    )
      return;
    const identity = abilitySkillKey(skill);
    if (this.runtimeState.comboOffsetRecordedSkillKey === identity) return;
    const sequence = this.#currentNormalAttackSequence();
    if (sequence === null || sequence.length === 0) return;
    const currentIndex = sequence.indexOf(skill.skillId);
    const nextSkillKey = sequence[(currentIndex + 1) % sequence.length]!;
    this.#clearComboOffset(false);
    this.runtimeState.comboOffsetTargetSkillKey = nextSkillKey;
    this.runtimeState.comboOffsetRecordedSkillKey = identity;
  }

  #currentNormalAttackSequence(): readonly string[] | null {
    const modeSequences = [...this.runtimeState.activePlayerActionModeByLayer.values()].flatMap(
      modeId => {
        const sequence = this.#playerActionModes.get(modeId)?.normalAttackSkillKeys;
        return sequence === undefined ? [] : [sequence];
      },
    );
    if (modeSequences.length > 0) {
      const first = modeSequences[0]!;
      const hasConflict = modeSequences.some(
        sequence =>
          sequence.length !== first.length ||
          sequence.some((skillKey, index) => skillKey !== first[index]),
      );
      return hasConflict ? null : first;
    }
    const route = this.#playerActionRoutes?.basicAttack;
    return route?.kind === 'basicAttack' ? (route.normalAttackSkillKeys ?? null) : null;
  }

  #createComboOffset(trigger: 'dash' | 'skill' | 'jump', triggerSkillKey: string | null): boolean {
    const targetSkillKey = this.runtimeState.comboOffsetTargetSkillKey;
    const duration =
      trigger === 'skill'
        ? this.#skillOffsetFrames
        : trigger === 'jump'
          ? this.#plungingAttack?.jumpOffsetFrames
          : this.#dashOffsetFrames;
    if (targetSkillKey === null || duration === undefined) return false;
    this.#clearComboOffset(false);
    this.runtimeState.comboOffsetModifier = {
      registrationId: this.runtimeState.nextBasicAttackMappingId++,
      trigger,
      triggerSkillKey,
      targetSkillKey,
      remainingFrames: duration,
      reduceDuration: trigger === 'dash',
      skillCasted: false,
    };
    return true;
  }

  /** 原生 OnSkillExclusiveTimeExecuted：匹配插入技能的可中断时点才开始缓存倒计时。 */
  onSkillExclusiveTimeExecuted(skillId: string): void {
    const offset = this.runtimeState.comboOffsetModifier;
    if (offset?.trigger === 'skill' && offset.triggerSkillKey === skillId)
      offset.reduceDuration = true;
  }

  #advanceComboOffset(deltaFrames: number): void {
    const offset = this.runtimeState.comboOffsetModifier;
    if (offset === null || !offset.reduceDuration) return;
    offset.remainingFrames -= deltaFrames;
    if (offset.remainingFrames <= 0.0003) this.#clearComboOffset(false);
  }

  #clearComboOffset(clearTarget: boolean): void {
    this.runtimeState.comboOffsetModifier = null;
    if (clearTarget) this.runtimeState.comboOffsetTargetSkillKey = null;
  }

  #beginSkillOperableBoundary(skill: AbilitySkillRuntime): void {
    if (skill.skillId === this.#plungingAttack?.startSkillId) return;
    if (
      this.#operableBoundaries === null ||
      skill.castId === undefined ||
      skill.timelineBlockFrames === undefined ||
      skill.timelineBlockFrames === 0
    ) {
      return;
    }
    // 一个场景放置身份只发布一次 UI 边界；技能槽替换或测试侧重复启动不伪造第二个块。
    if (this.runtimeState.registeredOperableBoundaryCastIds.has(skill.castId)) return;
    if (skill.usesRuntimeOperableBoundary === true) {
      this.#publishRuntimeOperableBoundary(skill);
      return;
    }
    this.runtimeState.registeredOperableBoundaryCastIds.add(skill.castId);
    this.#operableBoundaries.begin(
      skill.castId,
      skill.timelineBlockFrames,
      this.#resolveActualFrame!(),
    );
  }

  #publishRuntimeOperableBoundary(skill: AbilitySkillRuntime): void {
    if (skill.skillId === this.#plungingAttack?.startSkillId) return;
    if (
      skill.usesRuntimeOperableBoundary !== true ||
      skill.castId === undefined ||
      this.#resolveActualFrame === undefined ||
      this.#onSkillOperableBoundaryReached === undefined ||
      this.runtimeState.registeredOperableBoundaryCastIds.has(skill.castId)
    ) {
      return;
    }
    if (skill !== this.#currentSkill) return;
    // 普攻连段保留连段窗口；其余玩家技能统一参照普攻，显式参照在下方优先处理。
    const usesBasicAttackBoundary =
      skill.skillType !== undefined && skill.skillType !== 'basicAttack';
    if (skill.state !== 'casting') {
      if (
        (!usesBasicAttackBoundary && skill.timelineBlockFollowUpSkillId === undefined) ||
        skill.state !== 'ended'
      )
        return;
      // 参照操作没有可用路由时，技能实际结束仍是显示边界。
      skill.markOperableBoundaryReached?.();
    }
    if (skill.reachedOperableBoundaryFrame === undefined) {
      // 动作在 Timeline Tick 内写入候选，Skill.advance 返回时 passedFrames 可能已经推进；
      // 这里恰好消费一次，不能拿更新后的局部帧反查或把窗口留给未来路由。
      const frame = skill.currentTimelineFrame;
      if (frame === undefined) return;
      const candidate = skill.takeOperableBoundaryCandidate?.();
      const candidateSkillIds =
        candidate?.skillIds ?? skill.operableBoundaryCandidateSkillIds ?? [];
      const canEndBlock = (skillIds: readonly string[]) =>
        skill.timelineBlockFollowUpSkillId === undefined
          ? this.#hasRoutableAllowedNextSkill(skillIds, usesBasicAttackBoundary)
          : skillIds.includes(skill.timelineBlockFollowUpSkillId) &&
            this.#hasRoutableAllowedNextSkill([skill.timelineBlockFollowUpSkillId]);
      const candidateReachedNow = canEndBlock(candidateSkillIds);
      const candidatesReachedNow =
        candidateReachedNow || canEndBlock(skill.activeAllowedNextSkillIds ?? []);
      if (!candidatesReachedNow && skill.canInterrupt !== true) return;
      if (
        !candidatesReachedNow &&
        skill.timelineBlockFollowUpSkillId !== undefined &&
        !this.#hasRoutableAllowedNextSkill([skill.timelineBlockFollowUpSkillId])
      )
        return;
      if (
        usesBasicAttackBoundary &&
        skill.timelineBlockFollowUpSkillId === undefined &&
        !candidatesReachedNow &&
        !this.#skills.some(
          next =>
            next.skillType === 'basicAttack' &&
            this.resolvePlayerInputSkill(next.skillId, 'basicAttack').status === 'matched',
        )
      )
        return;
      const allowedFrame = Math.min(
        ...(!candidateReachedNow || candidate === undefined ? [] : [candidate.frame]),
      );
      skill.markOperableBoundaryReached?.(
        candidatesReachedNow && Number.isFinite(allowedFrame) ? allowedFrame : undefined,
      );
    }
    const durationFrames = skill.reachedOperableBoundaryFrame;
    // 起始帧就允许接续也是有效边界。消费者仍在下一实际帧放置输入，不能漏掉零帧事实。
    if (durationFrames === undefined || durationFrames < 0) return;
    this.runtimeState.registeredOperableBoundaryCastIds.add(skill.castId);
    this.#onSkillOperableBoundaryReached({
      castId: skill.castId,
      durationFrames:
        this.runtimeState.plungingAttack?.castId === skill.castId
          ? this.#resolveActualFrame() - this.runtimeState.plungingAttack.inputFrame
          : durationFrames,
      reachedAtFrame: this.#resolveActualFrame(),
    });
  }

  #cancelPlungingAttack(): void {
    const plunge = this.runtimeState.plungingAttack;
    if (plunge === null) return;
    if (plunge.motion.stage === 'landed') {
      this.runtimeState.plungingAttack = null;
      return;
    }
    if (plunge.cancelled) return;
    if (plunge.castId !== undefined) this.#plungingAttack!.inputInterrupted(plunge.castId);
    // BreakPlunge -> FallOrGrounded；MovePipelineFall.OnEnter 清零纵向速度，
    // 高度保留。真正落地后才通知 Jump 缓存，不再执行落地攻击。
    plunge.cancelled = true;
    plunge.motion.stage = 'freeFall';
    plunge.motion.velocity = 0;
    plunge.motion.stageSeconds = 0;
  }

  get verticalHeight(): number {
    return (
      this.runtimeState.freeJump?.height ?? this.runtimeState.plungingAttack?.motion.height ?? 0
    );
  }

  get inAirMovement(): boolean {
    const plunge = this.runtimeState.plungingAttack;
    return (
      this.runtimeState.freeJump !== undefined ||
      (plunge !== null && plunge.motion.stage !== 'landed')
    );
  }

  get availableAirAttack(): string | undefined {
    const jump = this.runtimeState.freeJump;
    const config = this.#plungingAttack;
    return jump && config && jump.height + 0.00001 >= config.motion.minPlungingAttackHeight
      ? config.endSkillId
      : undefined;
  }

  tryStartJump(frame: number): boolean {
    const config = this.#plungingAttack;
    if (!config || this.inAirMovement) return false;
    const previous = this.#currentSkill;
    if (previous?.state === 'casting' && !previous.canInterrupt) return false;
    if (
      this.#canPreserveComboOnSkill?.() &&
      (previous?.nativeSkillType === 'attack' || this.runtimeState.comboOffsetModifier !== null)
    )
      this.#createComboOffset('jump', null);
    previous?.interrupt('default');
    this.#currentSkill = null;
    this.runtimeState.freeJump = { startFrame: frame, elapsedSeconds: 0, height: 0 };
    return true;
  }

  /** 地面技能块含起跳；已有独立跳跃时，在当前高度接入下落起手。 */
  tryStartPlungingAttack(skillId: string, castId?: string): boolean {
    const config = this.#plungingAttack;
    if (config === undefined)
      throw new Error('plunging attack input requires native movement configuration');
    const frame = this.#resolveActualFrame!();
    const jump = this.runtimeState.freeJump;
    if (jump !== undefined) {
      if (this.availableAirAttack !== skillId) return false;
      const previous = this.runtimeState.plungingAttack;
      this.runtimeState.plungingAttack = {
        castId,
        endSkillId: skillId,
        inputFrame: frame,
        lastFrame: frame,
        cancelled: false,
        motion: { stage: 'start', height: jump.height, velocity: 0, stageSeconds: 0 },
      };
      if (!config.startSkill(config.startSkillId, castId)) {
        this.runtimeState.plungingAttack = previous;
        return false;
      }
      delete this.runtimeState.freeJump;
      return true;
    }
    const activeMotion = this.runtimeState.plungingAttack?.motion;
    const airborne = activeMotion !== undefined && activeMotion.stage !== 'landed';
    // 起跳尚未完成时保留其进度；已经在空中时，新输入只请求下落起手。
    // 时间轴的强制执行不应凭空增加高度或重新获得一次起跳速度。
    const motion = airborne
      ? activeMotion.stage === 'jump'
        ? { ...activeMotion }
        : {
            stage: 'pendingStart' as const,
            height: activeMotion.height,
            velocity: 0,
            stageSeconds: 0,
          }
      : createPlungingAttackMotion(config.motion);
    this.#cancelPlungingAttack();
    const previous = this.#currentSkill;
    if (
      !airborne &&
      this.#canPreserveComboOnSkill?.() === true &&
      (previous?.nativeSkillType === 'attack' || this.runtimeState.comboOffsetModifier !== null)
    )
      this.#createComboOffset('jump', null);
    previous?.interrupt('default');
    this.#currentSkill = null;
    this.runtimeState.plungingAttack = {
      castId,
      endSkillId: skillId,
      inputFrame: frame,
      // 输入时刻只建立初始状态；首个位移积分覆盖输入后的时间区间，不能预支一帧位移。
      lastFrame: frame,
      cancelled: false,
      motion,
    };
    return true;
  }

  /** 按输入时刻采样高度，先完成上一步的移动，再判断本帧普攻能否下落。 */
  advanceFreeJump(deltaSeconds: number): void {
    const jump = this.runtimeState.freeJump;
    const config = this.#plungingAttack;
    if (jump === undefined || config === undefined) return;
    jump.elapsedSeconds += deltaSeconds;
    jump.height = freeJumpHeight(config.motion, jump.elapsedSeconds);
    if (jump.elapsedSeconds > config.motion.jumpDelaySeconds && jump.height === 0) {
      delete this.runtimeState.freeJump;
      const offset = this.runtimeState.comboOffsetModifier;
      if (offset?.trigger === 'jump') offset.reduceDuration = true;
    }
  }

  #advancePlungingAttack(deltaSeconds: number): void {
    const state = this.runtimeState.plungingAttack;
    const config = this.#plungingAttack;
    if (state === null || config === undefined) return;
    const frame = this.#resolveActualFrame!();
    if (frame <= state.lastFrame) return;
    state.lastFrame = frame;
    // 原生 Movement 固定组先于中心状态回调；本步落地后即可请求落地技能，不另延迟一帧。
    const event = advancePlungingAttackMotion(state.motion, config.motion, deltaSeconds);
    if (event === undefined) return;
    if (event === 'landed') {
      const offset = this.runtimeState.comboOffsetModifier;
      if (offset?.trigger === 'jump') offset.reduceDuration = true;
    }
    if (state.cancelled) return;
    if (
      !config.startSkill(event === 'start' ? config.startSkillId : state.endSkillId, state.castId)
    )
      throw new Error(`failed to start ${event} skill for plunging attack '${state.castId}'`);
  }

  /** 只检查此刻玩家操作能够解析出的技能身份；费用、冷却和未来输入不参与当前块宽。 */
  #hasRoutableAllowedNextSkill(skillIds: readonly string[], basicAttackOnly = false): boolean {
    if (skillIds.length === 0 || this.#playerActionRoutes === undefined) return false;
    const allowedSkillKeys = new Set(
      skillIds.flatMap(skillId => {
        const keys = this.#skillKeysByTransitionSkillId.get(skillId);
        return keys?.size === 1 ? [[...keys][0]!] : [];
      }),
    );
    for (const [input, route] of Object.entries(this.#playerActionRoutes) as [
      PlayerSkillInput,
      NonNullable<OperatorPlayerActionRoutes>[PlayerSkillInput],
    ][]) {
      if (route === undefined) continue;
      if (basicAttackOnly && input !== 'basicAttack') continue;
      for (const skillKey of allowedSkillKeys) {
        if (
          basicAttackOnly &&
          !this.#skills.some(
            skill => skill.skillId === skillKey && skill.skillType === 'basicAttack',
          )
        )
          continue;
        if (this.resolvePlayerInputSkill(skillKey, input).status === 'matched') return true;
      }
    }
    return false;
  }

  #requireSkill(skillId: string, castId?: string, resolveSkillSlot = true): AbilitySkillRuntime {
    const slotGroupKey = resolveSkillSlot
      ? this.#slotGroupByStableInputSkill.get(skillId)
      : undefined;
    const slotGroup =
      slotGroupKey === undefined ? undefined : this.runtimeState.skillSlotGroups.get(slotGroupKey)!;
    const resolvedSkillId =
      slotGroup === undefined || slotGroup.currentSkillKey === slotGroup.baseSkillKey
        ? skillId
        : slotGroup.currentSkillKey;
    const skill = this.#skillsById.get(abilitySkillKey({ skillId: resolvedSkillId, castId }));
    if (skill === undefined) {
      const suffix = castId === undefined ? '' : ` (cast ${castId})`;
      throw new Error(`unknown ability skill '${resolvedSkillId}'${suffix}`);
    }
    return skill;
  }
}
