import type { CompiledSkillSlotGroup } from '../../compiler/combatProgram';
import { AbilitySkillSlots, type SkillSlotChange } from './abilitySkillSlots';
import { skillStateKey } from '../skills/combatSkillPrograms';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import {
  PLAYER_SKILL_INPUTS,
  type OperatorPlayerActionModeDefinition,
  type OperatorPlayerActionRoutes,
  type NativeSkillType,
  type PlayerSkillInput,
  type SkillDefinition,
  type SkillType,
} from '../../game-data/operatorDefinition';
import type { AbilitySkillPayload } from '../events/combatAbilityEvent';
import type { RuntimeSkillTransition } from '../skills/skillRuntime';
import type {
  BasicAttackMappingRegistration,
  BeforeSkillCastPreparation,
  SkillCastInput,
  RegisteredBasicAttackMapping,
} from '../state/abilityState';
import type { PostSkillCastRequest } from '../state/foundationState';
import type { BuffApplicationHandle } from '../buffs/buffOperationExecutor';
import type { FrameRuntime } from '../runtime/combatFramePipeline';
import {
  advanceSkillOperableBoundaries,
  beginSkillOperableBoundary,
} from '../skills/skillOperableBoundaryRuntime';
import {
  advancePlungingAttackMotion,
  freeJumpHeight,
  createPlungingAttackMotion,
  type PlungingAttackMotionConfig,
} from '../skills/plungingAttackMotion';
import type { RuntimeSkillInterruptReason } from '../skills/skillRuntime';
import type { RuntimeSkillState, SkillOperableBoundaryFact } from '../state/abilityState';
import { createAbilitySystemState } from '../state/abilityState';
import type { CombatSkillCastInfo } from '../state/foundationState';
import { COMBAT_FRAME_INTERVAL, COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import { uniformAbilityTickDeltas, type AbilityTickDeltas } from '../time/timeDilationRuntime';
import {
  activateAbilityPlayerActionMode,
  finishAbilityBasicAttackMapping,
  finishAbilityPlayerActionMode,
  requireNativeSkillType,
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
  /** 目标、来源和启动参数一次提交，准备过程中不创建延迟请求。 */
  prepareCastInput?(input: SkillCastInput): void;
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
  return skillStateKey(skill.skillId, skill.castId);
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

export interface AbilitySystemHooks {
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
  readonly resolveTickDeltas?: () => AbilityTickDeltas;
  readonly onSkillSlotChanged?: (change: SkillSlotChange) => void;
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

interface AbilitySystemBindings extends AbilitySystemHooks {
  readonly buffRuntime?: AbilityBuffRuntime;
  /** 四类语义动作的显式原生路由；禁止从技能库展示组推导。 */
  readonly playerActionRoutes?: OperatorPlayerActionRoutes;
  readonly actionRuntime?: FrameRuntime;
}

export interface AbilitySystemRuntimeOptions extends AbilitySystemBindings {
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
  readonly skillSlotGroups?: readonly CompiledSkillSlotGroup[];
  readonly playerActionModes?: readonly OperatorPlayerActionModeDefinition[];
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
  readonly skillSlots: AbilitySkillSlots;
  readonly runtimeState: ReturnType<typeof createAbilitySystemState>;
  readonly #bindings: AbilitySystemBindings;
  /** 同一技能可以有多个放置实例，路由查询只读定义登记时的首个实例。 */
  readonly #firstBySkillId = new Map<string, AbilitySkillRuntime>();
  readonly #unsharedActiveSkills: ActiveSkillBinding[] = [];
  readonly #skillTickPlan?: Map<
    string,
    {
      readonly advanceCooldown?: (deltaSeconds: number) => void;
      readonly activeSkills: ActiveSkillBinding[];
    }
  >;
  readonly #tickBindings = new Map<
    AbilitySkillRuntime,
    { binding: ActiveSkillBinding; active: ActiveSkillBinding[] }
  >();
  readonly #instancesByKey = new Map<string, AbilitySkillRuntime>();
  readonly #normalSkillSubTypes = new Map<
    string,
    NonNullable<SkillDefinition['normalSkillSubType']>
  >();
  readonly #playerActionModes = new Map<string, OperatorPlayerActionModeDefinition>();
  /** 多个不同技能共用原生接续 ID 时不能唯一解析；同技能的多个施放仍指向相同定义。 */
  readonly #transitionSkills = new Map<string, AbilitySkillRuntime | null>();
  readonly #resolveTickDeltas: () => AbilityTickDeltas;

  /** 运行对象按数据中的稳定技能身份即时解析，不在字段中另存一份当前对象引用。 */
  get #currentSkill(): AbilitySkillRuntime | null {
    return this.#resolveStoredSkill(this.runtimeState.currentSkillKey);
  }
  set #currentSkill(skill: AbilitySkillRuntime | null) {
    const previousKey = this.runtimeState.currentSkillKey;
    this.runtimeState.currentSkillKey = skill === null ? null : abilitySkillKey(skill);
    if (skill === null && previousKey !== null) this.#bindings.onCurrentSkillChanged?.(null);
  }
  #processingSkill: AbilitySkillRuntime | null = null;
  #resolveStoredSkill(key: string | null): AbilitySkillRuntime | null {
    if (key === null) return null;
    const skill = this.#instancesByKey.get(key);
    if (skill === undefined) throw new Error(`missing ability skill binding '${key}'`);
    return skill;
  }

  constructor(
    options: AbilitySystemRuntimeOptions,
    restored?: ReturnType<typeof createAbilitySystemState>,
  ) {
    this.runtimeState = restored ?? createAbilitySystemState();
    const {
      skills,
      skillDefinitions,
      skillTickPlan,
      skillSlotGroups,
      playerActionModes,
      ...bindings
    } = options;
    this.#bindings = bindings;
    this.skillSlots = new AbilitySkillSlots(
      this.runtimeState,
      skillSlotGroups ?? [],
      restored !== undefined,
      bindings.onSkillSlotChanged,
    );
    const defaultModeLayers = new Set<string>();
    for (const mode of playerActionModes ?? []) {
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
    for (const key of ['skillOffsetFrames', 'dashOffsetFrames'] as const) {
      const frames = bindings[key];
      if (frames !== undefined && (!Number.isFinite(frames) || frames < 0))
        throw new RangeError(`${key} must be non-negative`);
    }
    if (
      (options.resolveActualFrame === undefined) !==
      (options.onSkillOperableBoundaryReached === undefined)
    ) {
      throw new Error(
        'ability skill operable boundary projection requires both actual frame and observer',
      );
    }
    this.#resolveTickDeltas =
      options.resolveTickDeltas ?? (() => uniformAbilityTickDeltas(COMBAT_FRAME_INTERVAL));
    const definedNativeSkillTypes = new Map<string, NativeSkillType>();
    for (const skill of [...(skillDefinitions ?? []), ...skills]) {
      if (skill.nativeSkillType === undefined && skill.skillType === undefined)
        throw new Error(`ability skill '${skill.skillId}' has no native or player type`);
      const nativeSkillType = skill.nativeSkillType ?? fallbackNativeSkillType(skill.skillType!);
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
    if (skillTickPlan) {
      this.#skillTickPlan = new Map();
      for (const { skillId, advanceCooldown } of skillTickPlan) {
        if (this.#skillTickPlan.has(skillId))
          throw new Error(`duplicate skill tick identity '${skillId}'`);
        this.#skillTickPlan.set(skillId, { advanceCooldown, activeSkills: [] });
      }
    }
    skills.forEach((skill, order) => {
      const key = abilitySkillKey(skill);
      if (this.#instancesByKey.has(key)) throw new Error(`duplicate ability skill '${key}'`);
      this.#instancesByKey.set(key, skill);
      if (!this.#firstBySkillId.has(skill.skillId)) this.#firstBySkillId.set(skill.skillId, skill);
      const transition = skill.transitionSkillId ?? skill.skillId;
      const previous = this.#transitionSkills.get(transition);
      if (previous === undefined) this.#transitionSkills.set(transition, skill);
      else if (previous?.skillId !== skill.skillId) this.#transitionSkills.set(transition, null);
      this.#bindSkillTick(skill, order);
    });
    if (restored !== undefined) {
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
        !this.#firstBySkillId.has(restored.comboOffsetTargetSkillKey)
      )
        throw new Error(
          `restored combo offset target '${restored.comboOffsetTargetSkillKey}' is not registered`,
        );
      if (restored.comboOffsetModifier !== null) {
        const offset = restored.comboOffsetModifier;
        if (
          !Number.isFinite(offset.remainingFrames) ||
          offset.remainingFrames <= 0 ||
          !this.#firstBySkillId.has(offset.targetSkillKey)
        )
          throw new Error('restored combo offset modifier does not match the skill program');
      }
      if (
        restored.comboOffsetRecordedSkillKey !== null &&
        !this.#instancesByKey.has(restored.comboOffsetRecordedSkillKey)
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
    return requireNativeSkillType(this.runtimeState, skillId);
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
    return this.playerSkillSlotState(input)?.currentSkillKey;
  }

  playerSkillSlotState(input: Exclude<PlayerSkillInput, 'basicAttack'>) {
    const route = this.#bindings.playerActionRoutes?.[input];
    return route?.kind === 'skillSlot' ? this.skillSlots.require(route.skillSlotKey) : undefined;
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
    if (this.#bindings.playerActionRoutes !== undefined) {
      let route: OperatorPlayerActionRoutes[PlayerSkillInput];
      for (const input of PLAYER_SKILL_INPUTS) {
        if (action !== undefined && input !== action) continue;
        const candidate = this.#bindings.playerActionRoutes[input];
        if (candidate === undefined) continue;
        // 显式 Attack 可能映射到另一个槽位，例如别礼终结技期间的连携。
        const accepts =
          candidate.kind === 'basicAttack'
            ? action === 'basicAttack' || candidate.skillKeys.includes(expectedSkillKey)
            : this.skillSlots.keyForSkill(expectedSkillKey) === candidate.skillSlotKey;
        if (!accepts) continue;
        if (route !== undefined)
          return { status: 'unknown', reason: 'skill is reachable from multiple player actions' };
        route = candidate;
      }
      if (route === undefined) {
        return {
          status: 'unknown',
          reason:
            action === undefined
              ? 'skill is not reachable from an imported player action route'
              : `skill is not reachable from player action '${action}'`,
        };
      }
      if (route.kind === 'skillSlot') {
        const actualSkillKey = this.skillSlots.require(route.skillSlotKey).currentSkillKey;
        return actualSkillKey === expectedSkillKey
          ? { status: 'matched', actualSkillKey }
          : { status: 'mismatched', actualSkillKey };
      }
      const expectedSkillType = this.#firstBySkillId.get(expectedSkillKey)?.skillType;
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
  overrideBasicAttackMapping(mapping: RegisteredBasicAttackMapping): number {
    return registerAbilityBasicAttackMapping(this.runtimeState, mapping);
  }

  /** 删除当前分支的指定登记，其他映射及其优先级保持不变。 */
  finishBasicAttackMapping(registrationId: number): void {
    finishAbilityBasicAttackMapping(this.runtimeState, registrationId);
  }

  get breakingAttackSkillKey(): string | undefined {
    const route = this.#bindings.playerActionRoutes?.basicAttack;
    if (route?.kind !== 'basicAttack' || this.inAirMovement) return undefined;
    return route.skillKeys.find(
      key => this.runtimeState.nativeSkillTypeBySkillId.get(key) === 'breakingAttack',
    );
  }

  /** 按当前战场状态选择 Attack 命令的具体技能；手排块核对与实际按键输入共用。 */
  resolveBasicAttackCommand(finisherAvailable: boolean): AttackCommandResolution {
    const route = this.#bindings.playerActionRoutes?.basicAttack;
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
      const finisher = this.breakingAttackSkillKey;
      if (finisher !== undefined) return { status: 'resolved', skillKey: finisher };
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
    const skill = this.#transitionSkills.get(definition.skillId);
    if (!skill) return { status: 'unknown', reason: missingReason };
    return {
      status: 'resolved',
      skillKey: skill.skillId,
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
          this.#instancesByKey.get(mapping.ownerSkillKey)?.basicAttackMappings?.has(mapping.id) ===
          true
        );
      case 'offset':
        return this.runtimeState.comboOffsetModifier?.registrationId === mapping.id;
      case 'mode':
        return this.runtimeState.modeMappingRevision === mapping.id;
    }
  }

  /** SwitchModeAction 在一个 modeLayer 上替换活动模式，并返回登记编号，动作结束时用它还原。 */
  activatePlayerActionMode(modeId: string): number {
    const mode = this.#playerActionModes.get(modeId);
    if (mode === undefined) throw new Error(`unknown player-action mode '${modeId}'`);
    const previousModeId = this.runtimeState.activePlayerActionModeByLayer.get(mode.modeLayer);
    const id = activateAbilityPlayerActionMode(this.runtimeState, mode.modeLayer, modeId);
    // 原生 _ApplyModeChange 对角色调用 ClearOffsetModifier(true)，模式变化后不沿用旧普攻序列。
    if (previousModeId !== modeId) this.#rebuildModeMappings();
    return id;
  }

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

  prepareCastInput(
    skillId: string,
    castId: string | undefined,
    input: SkillCastInput,
    resolveSkillSlot = true,
  ): void {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    this.#prepareCastInput(skill, input);
  }

  #prepareCastInput(skill: AbilitySkillRuntime, input: SkillCastInput): void {
    if (!skill.prepareCastInput)
      throw new Error(`skill '${skill.skillId}' cannot receive cast input`);
    skill.prepareCastInput(input);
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
      this.#bindings.emitBeforeSkillCast?.({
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

  tryStartSkill(
    skillId: string,
    castId?: string,
    resolveSkillSlot = true,
    input?: SkillCastInput,
  ): boolean {
    const skill = this.#requireSkill(skillId, castId, resolveSkillSlot);
    if (!skill.canStart()) return false;
    if (input) this.#prepareCastInput(skill, input);
    return this.#startAvailableSkill(skill);
  }

  /** 时间轴玩家输入执行显式技能，保留强制扣费语义。 */
  tryStartTimelineSkill(skillId: string, castId?: string, input?: SkillCastInput): boolean {
    return this.tryStartSkill(skillId, castId, false, { ...input, forceTimelinePayment: true });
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
    const skill = this.#instancesByKey.get(abilitySkillKey({ skillId }));
    if (skill === undefined || !skill.canStart() || skill.cooldown?.ready === false) return false;
    const castInfo = prepareStart?.() ?? inheritedSkillCastInfo;
    this.#prepareCastInput(skill, {
      skipApplyCost: false,
      ...(castInfo === undefined ? {} : { inheritedSkillCastInfo: Object.freeze({ ...castInfo }) }),
      inputTarget,
      ...targetOptions,
    });
    return this.#startAvailableSkill(skill);
  }

  /** 所有立即施放入口共用当前施法上下文、施放前事件和启动顺序。 */
  #startAvailableSkill(skill: AbilitySkillRuntime): boolean {
    const plunge = this.runtimeState.plungingAttack;
    if (
      plunge !== null &&
      (skill.castId !== plunge.castId ||
        (skill.skillId !== this.#bindings.plungingAttack?.startSkillId &&
          skill.skillId !== plunge.endSkillId))
    )
      this.#cancelPlungingAttack();
    const skillId = skill.skillId;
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
    this.#bindings.onPostSkillCastRequest?.(inheritedSkillCastInfo);
  }

  /** 输入阶段提交新的放置块实例；技能定义和共享冷却必须已经登记。 */
  registerCastInstance(skill: AbilitySkillRuntime): void {
    if (skill.castId === undefined || skill.castId.length === 0)
      throw new Error('submitted skill instance requires a castId');
    const key = abilitySkillKey(skill);
    if (this.#instancesByKey.has(key)) throw new Error(`duplicate ability skill '${key}'`);
    const definition = this.#instancesByKey.get(abilitySkillKey({ skillId: skill.skillId }));
    if (definition === undefined)
      throw new Error(`submitted skill '${skill.skillId}' has no registered definition`);
    if (
      skill.skillType !== definition.skillType ||
      skill.nativeSkillType !== definition.nativeSkillType ||
      (skill.transitionSkillId ?? skill.skillId) !==
        (definition.transitionSkillId ?? definition.skillId)
    )
      throw new Error(`submitted skill '${skill.skillId}' disagrees with its definition`);
    // 先验证推进计划，再写入实例目录。失败不能留下半注册实例。
    this.#bindSkillTick(skill, this.#instancesByKey.size);
    this.#instancesByKey.set(key, skill);
  }

  #bindSkillTick(skill: AbilitySkillRuntime, order: number): void {
    const group = this.#skillTickPlan?.get(skill.skillId)?.activeSkills;
    if (group === undefined && this.#skillTickPlan !== undefined)
      throw new Error(`skill '${skill.skillId}' is missing from tick plan`);
    const binding = { skill, order };
    const active = group ?? this.#unsharedActiveSkills;
    this.#tickBindings.set(skill, { binding, active });
    if (
      skill.state === 'casting' ||
      skill.startedInCurrentFrame ||
      (group === undefined && skill.cooldown?.ready === false) ||
      abilitySkillKey(skill) === this.runtimeState.currentSkillKey
    )
      active.push(binding);
  }

  advanceFrame(): void {
    const deltas = this.#resolveTickDeltas();
    this.#advancePlungingAttack(deltas.selfScaledDeltaSeconds);
    if (this.#bindings.buffRuntime?.advanceWithDeltas !== undefined) {
      this.#bindings.buffRuntime.advanceWithDeltas(deltas);
    } else {
      this.#bindings.buffRuntime?.advanceFrame();
    }
    if (this.#skillTickPlan !== undefined) {
      for (const entry of this.#skillTickPlan.values()) {
        // 同一个原生技能的多次摆放共享冷却，任一实例当帧 DoCast 都保护该账本。
        // 仅归零增量，不跳过 Tick：零时刻条件/动作仍有生命周期语义。
        entry.advanceCooldown?.(
          entry.activeSkills.some(({ skill }) => skill.startedInCurrentFrame)
            ? 0
            : deltas.skillCooldownDeltaSeconds,
        );
        if (entry.activeSkills.length) this.#advanceActiveSkills(entry.activeSkills, deltas, true);
      }
    } else {
      this.#advanceActiveSkills(this.#unsharedActiveSkills, deltas, false);
    }
    if (
      this.#bindings.resolveActualFrame &&
      this.runtimeState.operableBoundaries.pendingByCastId.size
    ) {
      for (const fact of advanceSkillOperableBoundaries(
        this.runtimeState.operableBoundaries,
        deltas.selfScaledDeltaSeconds * COMBAT_FRAMES_PER_SECOND,
        this.#bindings.resolveActualFrame(),
      )) {
        this.#bindings.onSkillOperableBoundaryReached!(fact);
      }
    }
    this.#commitComboOffsetTargetAtRecordFrame();
    if (this.#currentSkill?.state !== 'casting') this.#currentSkill = null;
    this.#advanceComboOffset(deltas.globalScaledDeltaSeconds * COMBAT_FRAMES_PER_SECOND);
    this.skillSlots.advance(deltas.globalScaledDeltaSeconds);
    this.#flushPostSkillCastRequest();
    this.#bindings.buffRuntime?.recycleFinishedBuffs?.();
    this.#bindings.actionRuntime?.advanceFrame();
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
      this.#bindings.onPostSkillCastResolved?.(request, false);
      return;
    }
    // 与同步施放一致：旧技能结束回调应当能观察到已经登记的新 CurrentSkill。
    this.#currentSkill = nextSkill;
    if (previousSkill !== null) this.#interruptForNextSkill(previousSkill, nextSkill);
    this.#bindings.beforePostSkillCastStart?.(request);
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
    this.#bindings.onPostSkillCastResolved?.(request, started);
  }

  /** 原生 TryCastSkill 在 BeforeCastStart 后、DoCast 前清除不保留连段技能的旧缓存。 */
  #prepareComboOffsetForCast(skill: AbilitySkillRuntime): void {
    const type = this.nativeSkillTypeForSkill(skill.skillId);
    if (type === 'attack' || type === 'dodge' || skill.dontInterruptCombo === true) return;
    this.#clearComboOffset(true);
  }

  #interruptForNextSkill(previousSkill: AbilitySkillRuntime, nextSkill: AbilitySkillRuntime): void {
    if (
      this.#bindings.canPreserveComboOnSkill?.() === true &&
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
    this.#bindings.onCurrentSkillChanged?.(this.nativeSkillTypeForSkill(skill.skillId));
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
    const route = this.#bindings.playerActionRoutes?.basicAttack;
    return route?.kind === 'basicAttack' ? (route.normalAttackSkillKeys ?? null) : null;
  }

  #createComboOffset(trigger: 'dash' | 'skill' | 'jump', triggerSkillKey: string | null): boolean {
    const targetSkillKey = this.runtimeState.comboOffsetTargetSkillKey;
    const duration =
      trigger === 'skill'
        ? this.#bindings.skillOffsetFrames
        : trigger === 'jump'
          ? this.#bindings.plungingAttack?.jumpOffsetFrames
          : this.#bindings.dashOffsetFrames;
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
    if (skill.skillId === this.#bindings.plungingAttack?.startSkillId) return;
    if (
      this.#bindings.resolveActualFrame === undefined ||
      skill.castId === undefined ||
      skill.timelineBlockFrames === undefined ||
      skill.timelineBlockFrames === 0
    ) {
      return;
    }
    // 一个场景放置身份只发布一次 UI 边界；技能槽替换或测试侧重复启动不伪造第二个块。
    if (this.runtimeState.operableBoundaries.registeredCastIds.has(skill.castId)) return;
    if (skill.usesRuntimeOperableBoundary === true) {
      this.#publishRuntimeOperableBoundary(skill);
      return;
    }
    beginSkillOperableBoundary(
      this.runtimeState.operableBoundaries,
      skill.castId,
      skill.timelineBlockFrames,
      this.#bindings.resolveActualFrame(),
    );
  }

  #publishRuntimeOperableBoundary(skill: AbilitySkillRuntime): void {
    if (skill.skillId === this.#bindings.plungingAttack?.startSkillId) return;
    if (
      skill.usesRuntimeOperableBoundary !== true ||
      skill.castId === undefined ||
      this.#bindings.resolveActualFrame === undefined ||
      this.#bindings.onSkillOperableBoundaryReached === undefined ||
      this.runtimeState.operableBoundaries.registeredCastIds.has(skill.castId)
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
        !this.#hasRoutableBasicAttack()
      )
        return;
      const allowedFrame = candidateReachedNow ? candidate?.frame : undefined;
      skill.markOperableBoundaryReached?.(Number.isFinite(allowedFrame) ? allowedFrame : undefined);
    }
    const durationFrames = skill.reachedOperableBoundaryFrame;
    // 起始帧就允许接续也是有效边界。消费者仍在下一实际帧放置输入，不能漏掉零帧事实。
    if (durationFrames === undefined || durationFrames < 0) return;
    this.runtimeState.operableBoundaries.registeredCastIds.add(skill.castId);
    this.#bindings.onSkillOperableBoundaryReached({
      castId: skill.castId,
      durationFrames:
        this.runtimeState.plungingAttack?.castId === skill.castId
          ? this.#bindings.resolveActualFrame() - this.runtimeState.plungingAttack.inputFrame
          : durationFrames,
      reachedAtFrame: this.#bindings.resolveActualFrame(),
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
    if (plunge.castId !== undefined) this.#bindings.plungingAttack!.inputInterrupted(plunge.castId);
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
    const config = this.#bindings.plungingAttack;
    return jump && config && jump.height + 0.00001 >= config.motion.minPlungingAttackHeight
      ? config.endSkillId
      : undefined;
  }

  tryStartJump(frame: number): boolean {
    const config = this.#bindings.plungingAttack;
    if (!config || this.inAirMovement) return false;
    const previous = this.#currentSkill;
    if (previous?.state === 'casting' && !previous.canInterrupt) return false;
    if (
      this.#bindings.canPreserveComboOnSkill?.() &&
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
    const config = this.#bindings.plungingAttack;
    if (config === undefined)
      throw new Error('plunging attack input requires native movement configuration');
    const frame = this.#bindings.resolveActualFrame!();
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
      this.#bindings.canPreserveComboOnSkill?.() === true &&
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
    const config = this.#bindings.plungingAttack;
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
    const config = this.#bindings.plungingAttack;
    if (state === null || config === undefined) return;
    const frame = this.#bindings.resolveActualFrame!();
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
  #hasRoutableBasicAttack(): boolean {
    for (const skill of this.#instancesByKey.values())
      if (this.#matchesBasicAttack(skill)) return true;
    return false;
  }

  #matchesBasicAttack(skill: AbilitySkillRuntime): boolean {
    return (
      skill.skillType === 'basicAttack' &&
      this.resolvePlayerInputSkill(skill.skillId, 'basicAttack').status === 'matched'
    );
  }

  #hasRoutableAllowedNextSkill(skillIds: readonly string[], basicAttackOnly = false): boolean {
    if (skillIds.length === 0 || this.#bindings.playerActionRoutes === undefined) return false;
    for (const id of skillIds) {
      const skill = this.#transitionSkills.get(id);
      if (!skill) continue;
      if (basicAttackOnly) {
        if (this.#matchesBasicAttack(skill)) return true;
        continue;
      }
      for (const input of PLAYER_SKILL_INPUTS)
        if (
          this.#bindings.playerActionRoutes[input] &&
          this.resolvePlayerInputSkill(skill.skillId, input).status === 'matched'
        )
          return true;
    }
    return false;
  }

  #requireSkill(skillId: string, castId?: string, resolveSkillSlot = true): AbilitySkillRuntime {
    const resolvedSkillId = resolveSkillSlot ? this.skillSlots.resolve(skillId) : skillId;
    const skill = this.#instancesByKey.get(abilitySkillKey({ skillId: resolvedSkillId, castId }));
    if (skill === undefined) {
      const suffix = castId === undefined ? '' : ` (cast ${castId})`;
      throw new Error(`unknown ability skill '${resolvedSkillId}'${suffix}`);
    }
    return skill;
  }
}
