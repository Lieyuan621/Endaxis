/**
 * 开局和恢复使用相同的动作上下文。装备的启用序列、初始化序列和事件宿主共享黑板及子 Buff。
 * 恢复时只绑定已有动作状态及停用回调，不能重新执行动作或发布初始化回执。
 */
import { isEmptyActionProgram } from '../../compiler/actionProgramInspection';
import type { EquipmentEventRuntime } from '../abilities/equipmentEventRuntime';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import type { CombatOperationExecutor } from '../skills/skillRuntime';
import type { OperatorInitializationState } from '../state/abilityState';
import type { CombatOperatorProgram } from './combatRuntimeProgram';

interface InitializationBindings {
  readonly operator: Pick<
    CombatOperatorProgram,
    'operatorId' | 'initializationPrograms' | 'equipmentContributions'
  >;
  readonly equipment?: EquipmentEventRuntime;
  readonly semanticEvents: CombatSemanticEventRuntime;
  readonly createOperations: (sourceActionId: string) => CombatOperationExecutor;
}

type InitializationMode =
  | { readonly onInitialized: (key: string) => void }
  | { readonly states: Map<string, OperatorInitializationState> };

export function bindOperatorInitializations(
  { operator, equipment, semanticEvents, createOperations }: InitializationBindings,
  mode: InitializationMode,
): Map<string, OperatorInitializationState> {
  const { operatorId, initializationPrograms: programs = [] } = operator;
  const states = 'states' in mode ? mode.states : new Map<string, OperatorInitializationState>();
  for (const program of programs) {
    const { key, equipmentContributionIndex: index } = program;
    const id = `${operatorId}:${key}`;
    const saved = states.get(key);
    if ('onInitialized' in mode && saved) throw new Error(`duplicate initialization key '${id}'`);
    const contribution = index !== undefined && equipment ? { equipment, index } : undefined;
    if (!contribution && (index !== undefined || program.enableSequence !== undefined))
      throw new Error(`initialization '${id}' has no equipment Ability`);
    const blackboard = contribution
      ? contribution.equipment.blackboardFor(contribution.index)
      : saved
        ? ActionBlackboard.bindRuntimeState(saved.blackboard)
        : new ActionBlackboard(program.initialBlackboard);
    const context = {
      blackboard,
      actionOwnerId: operatorId,
      actionSourceId: operatorId,
      ...(contribution && {
        addAbilityChildBuff: (child: BuffApplicationHandle) =>
          contribution.equipment.addChildBuff(contribution.index, child),
      }),
    };
    const runtime = new CombatActionSequenceRuntime(
      createOperations(`upgrade-initialization:${key}`),
      context,
      {},
      semanticEvents,
      operatorId,
    );
    const initialization = runtime.createSequence(
      program.sequence,
      context,
      saved?.initializationSequence,
    );
    const enable = program.enableSequence
      ? runtime.createSequence(program.enableSequence, context, saved?.enableSequence ?? undefined)
      : null;
    if (enable && contribution)
      contribution.equipment.onDisable(contribution.index, () => enable.end());
    if ('states' in mode) continue;

    const state: OperatorInitializationState = {
      key,
      ...(index === undefined ? {} : { equipmentContributionIndex: index }),
      blackboard: blackboard.runtimeState,
      enableSequence: enable?.runtimeState ?? null,
      initializationSequence: initialization.runtimeState,
      initializationExecuted: false,
    };
    states.set(key, state);
    if (enable && !enable.tryExecute())
      throw new Error(`equipment '${key}' enable sequence returned false`);
    if (contribution) {
      contribution.equipment.enable(contribution.index);
      // 仅有监听器的装备也要启用，但没有初始化动作可记入回执。
      if (
        !enable &&
        operator.equipmentContributions?.[contribution.index]?.initializationSequence ===
          undefined &&
        isEmptyActionProgram(program.sequence)
      )
        continue;
    }
    initialization.executeInstant();
    state.initializationExecuted = true;
    mode.onInitialized(key);
  }

  if ('onInitialized' in mode) equipment?.assertAllEnabled();
  return states;
}
