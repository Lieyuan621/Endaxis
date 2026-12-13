/**
 * 在整场 Buff 实例已经存在后，恢复全部干员的核心运行时和来源宿主。
 *
 * 先为全队建立黑板、状态、冷却、技能和能力系统，再按队伍顺序建立装备、潜能、初始化与被动。
 * 子 Buff 的所有权在切面预检时核对，等全部宿主创建后再绑定当前分支的实例。
 */
import {
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from '../../abilities/abilityEventHostLifecycle';
import { createRestoredBuffResolver } from './combatBuffRestoration';
import type { CombatOperatorProgram } from '../combatRuntimeAssembly';
import {
  bindRestoredCombatOperatorCore,
  type RestoreCombatOperatorCoreOptions,
  type RestoredCombatOperatorCore,
} from './combatOperatorCoreRestoration';
import {
  bindRestoredCombatOperatorSources,
  type RestoreCombatOperatorSourcesOptions,
  type RestoredCombatOperatorSources,
} from './combatOperatorSourceRestoration';
import type { RestoredCombatAbilityEntityDirectory } from './combatRuntimeAbilityEntityRestoration';
import type { RestoredCombatRuntimeFoundation } from './combatRuntimeRestoreFoundation';
import type { CombatRuntimeRestorePreparation } from './combatRuntimeRestorePreparation';

type OperatorCoreBindings = Pick<
  RestoreCombatOperatorCoreOptions,
  'createSkillDependencies' | 'abilityRuntime' | 'onCooldownReady' | 'timedMarkerHooks'
>;

type OperatorSourceBindings = Omit<
  RestoreCombatOperatorSourcesOptions,
  'operator' | 'state' | 'operatorBlackboard' | 'semanticEvents'
>;

export interface RestoreCombatRuntimeOperatorsOptions {
  readonly preparation: CombatRuntimeRestorePreparation;
  readonly foundation: RestoredCombatRuntimeFoundation;
  readonly entities: RestoredCombatAbilityEntityDirectory;
  readonly createCoreBindings: (operator: CombatOperatorProgram) => OperatorCoreBindings;
  /** 在来源宿主创建前，把已恢复核心登记到完整装配的当前分支目录。 */
  readonly onCoreBound?: (
    operator: CombatOperatorProgram,
    core: RestoredCombatOperatorCore,
  ) => void;
  readonly createSourceBindings: (operator: CombatOperatorProgram) => OperatorSourceBindings;
  readonly onSourcesBound?: (
    operator: CombatOperatorProgram,
    sources: RestoredCombatOperatorSources,
  ) => void;
}

export interface RestoredCombatRuntimeOperators {
  readonly programs: ReadonlyMap<string, CombatOperatorProgram>;
  readonly cores: ReadonlyMap<string, RestoredCombatOperatorCore>;
  readonly sources: ReadonlyMap<string, RestoredCombatOperatorSources>;
  bindRestoredChildren(): void;
  disposeSources(): void;
}

export function bindRestoredCombatRuntimeOperators(
  options: RestoreCombatRuntimeOperatorsOptions,
): RestoredCombatRuntimeOperators {
  const programs = new Map<string, CombatOperatorProgram>();
  const cores = new Map<string, RestoredCombatOperatorCore>();
  const sources = new Map<string, RestoredCombatOperatorSources>();
  const resolveBuff = createRestoredBuffResolver(options.entities.targets);
  for (const [operatorId, program] of options.preparation.programs) {
    const buffRuntime = options.foundation.operatorBuffTargets.get(operatorId);
    if (buffRuntime === undefined) {
      throw new Error(`restored operator '${operatorId}' has no Buff target`);
    }
    const restoredProgram = { ...program, buffRuntime };
    programs.set(operatorId, restoredProgram);
    const core = bindRestoredCombatOperatorCore({
      operator: restoredProgram,
      state: options.preparation.operators.get(operatorId)!,
      skills: options.preparation.skills.get(operatorId)!,
      clock: options.foundation.shared.clock,
      entityClock: options.foundation.shared.timeDilation?.getEntityClock(operatorId),
      globalScaledClock: options.foundation.shared.timeDilation ?? options.foundation.shared.clock,
      receipt: options.foundation.shared.receipt,
      resolveAttachedBuff: resolveBuff,
      ...options.createCoreBindings(restoredProgram),
    });
    cores.set(operatorId, core);
    options.onCoreBound?.(restoredProgram, core);
  }
  try {
    for (const [operatorId, program] of programs) {
      const source = bindRestoredCombatOperatorSources({
        operator: program,
        state: options.preparation.operators.get(operatorId)!,
        operatorBlackboard: cores.get(operatorId)!.blackboard,
        semanticEvents: options.foundation.semanticEvents,
        ...options.createSourceBindings(program),
      });
      sources.set(operatorId, source);
      options.onSourcesBound?.(program, source);
    }
  } catch (error) {
    failAfterAbilityHostCleanup(
      error,
      [...sources.values()].map(source => () => source.dispose()),
    );
  }
  return {
    programs,
    cores,
    sources,
    bindRestoredChildren() {
      for (const source of sources.values()) source.bindRestoredChildren(resolveBuff);
    },
    disposeSources() {
      runAbilityHostCleanup([...sources.values()].map(source => () => source.dispose()));
    },
  };
}
