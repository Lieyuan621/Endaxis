/** 能力实体子技能的装配与生命周期适配；执行、冷却和清理由普通技能宿主负责。 */
import type { CompiledAbilityEntityChildSkillProgram } from '../../compiler/combatProgram';
import {
  runtimeTargetEntityId,
  type AbilityEntityTargetRef,
} from '../../game-data/logicalAbilityEntity';
import { ActionBlackboard } from '../actions/actionBlackboard';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import type { CombatOperationExecutor, LaunchProjectile } from '../skills/skillRuntime';
import type { AbilityEntityChildSkillState } from '../state/abilityState';
import type { BuffReference, CombatSkillCastInfo } from '../state/foundationState';
import type {
  CallbackSkillHost,
  CallbackSkillHostFactory,
  EntitySkillHostGroup,
} from './callbackSkillHost';
import type {
  AbilityEntityController,
  LogicalAbilityEntityChildRuntime,
} from './logicalAbilityEntityRuntime';

export class AbilityEntityChildSkillRuntime implements LogicalAbilityEntityChildRuntime {
  readonly runtimeState: AbilityEntityChildSkillState;
  readonly #host: CallbackSkillHost;
  readonly #controller: AbilityEntityController;
  readonly skillId: string;

  constructor(
    program: CompiledAbilityEntityChildSkillProgram,
    dependencies: {
      readonly entity: AbilityEntityTargetRef;
      readonly controller: AbilityEntityController;
      readonly entityBlackboard: ActionBlackboard;
      readonly operations: CombatOperationExecutor;
      readonly semanticEvents?: CombatSemanticEventRuntime;
      readonly inheritedSkillCastInfo?: CombatSkillCastInfo;
      readonly addAbilityChildBuff?: (child: BuffApplicationHandle) => void;
      readonly launchProjectile?: LaunchProjectile;
      readonly createCallbackSkillHost?: CallbackSkillHostFactory;
      readonly skillHostGroup?: EntitySkillHostGroup;
      readonly programId: number;
    },
    restored?: {
      readonly state: AbilityEntityChildSkillState;
      readonly resolveAttachedBuff?: (
        reference: BuffReference,
      ) => BuffApplicationHandle | undefined;
    },
  ) {
    if (dependencies.createCallbackSkillHost === undefined)
      throw new Error('AbilityEntity child skill host factory is missing');
    if (
      restored !== undefined &&
      (restored.state.programId !== dependencies.programId ||
        restored.state.skillId !== program.skillId)
    )
      throw new Error('restored AbilityEntity child program identity mismatch');
    const saved = restored?.state.host;
    if (
      saved !== undefined &&
      saved.skill.blackboard.entity !== dependencies.entityBlackboard.runtimeState
    )
      throw new Error('restored AbilityEntity child skill must use the restored entity blackboard');
    const blackboard =
      saved === undefined
        ? new ActionBlackboard(
            { ...program.initialBlackboard, ...dependencies.entityBlackboard.snapshot() },
            dependencies.entityBlackboard,
          )
        : ActionBlackboard.bindRuntimeState(saved.skill.blackboard);
    if (saved === undefined) {
      for (const [key, value] of Object.entries(dependencies.entityBlackboard.snapshot())) {
        const calculation = dependencies.entityBlackboard.getValueCalculation(key);
        if (typeof value === 'number' && calculation?.result === value)
          blackboard.setValueCalculation(key, calculation);
      }
    }
    this.skillId = program.skillId;
    this.#controller = dependencies.controller;
    this.#host = dependencies.createCallbackSkillHost(
      program,
      {
        blackboard,
        currentTarget: dependencies.entity,
        actionOwnerAbilityEntity: dependencies.entity,
        actionSourceId: runtimeTargetEntityId(this.#controller.source),
        skillCastInfo: dependencies.inheritedSkillCastInfo,
        launchProjectile: dependencies.launchProjectile,
      },
      dependencies.operations,
      saved === undefined
        ? undefined
        : {
            state: saved,
            resolveAttachedBuff: restored?.resolveAttachedBuff ?? (() => undefined),
          },
      {
        blackboard,
        semanticEvents: dependencies.semanticEvents,
        addAbilityChildBuff: dependencies.addAbilityChildBuff,
        interruptCurrentSkill: false,
        group: dependencies.skillHostGroup,
      },
    );
    this.runtimeState = restored?.state ?? {
      ...(dependencies.inheritedSkillCastInfo === undefined
        ? {}
        : { inheritedSkillCastInfo: { ...dependencies.inheritedSkillCastInfo } }),
      programId: dependencies.programId,
      skillId: program.skillId,
      host: this.#host.runtimeState,
    };
  }

  start(): void {
    const { target, targets, allowMultiInputTarget } = this.#controller;
    this.#host.start(target, { inputTargets: targets, allowMultiInputTarget });
  }

  advance(deltaSeconds: number): void {
    this.#host.advance(deltaSeconds);
  }
  finish(): void {
    this.#host.end();
  }
}
