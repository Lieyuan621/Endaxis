import type { CombatStateGraph } from '../../core/combat/state/combatState';
import {
  CombatRuntimeAssembly,
  type CombatRuntimeAssemblyOptions,
} from '../../core/combat/runtime/combatRuntimeAssembly';
import { getCombatRuntimeProgram } from '../../core/combat/runtime/combatRuntimeEnvironment';
import type { CombatRuntimeProgram } from '../../core/combat/runtime/combatRuntimeProgram';
import {
  CombatRuntimeSession,
  type CombatRuntimeCheckpoint,
  type RestoreCombatRuntimeAssembly,
} from '../../core/combat/runtime/combatRuntimeSession';
import type { RestoredCombatEnvironmentInput } from '../../core/combat/runtime/restoration/combatRuntimeRestoreFoundation';
import {
  collectScenarioResult,
  type StandardPlayerDamageScenarioResult,
} from './scenarioSimulationRuntime';

/** 应用层对完整战斗会话、固定程序树和当前候选输入的组合。 */
export class StandardPlayerDamageCombatSession {
  constructor(
    readonly runtime: CombatRuntimeSession,
    readonly compiled: CombatRuntimeProgram,
    readonly environment: RestoredCombatEnvironmentInput,
    private readonly programs: CombatRuntimeAssembly['fixedPrograms'],
  ) {}

  advanceToFrame(endFrame: number): void {
    if (!Number.isInteger(endFrame) || endFrame < this.runtime.frame) {
      throw new RangeError('endFrame must be an integer at or after the current combat frame');
    }
    this.runtime.advanceFrames(endFrame - this.runtime.frame);
  }

  collectResult(): StandardPlayerDamageScenarioResult {
    return collectScenarioResult(
      this.runtime.readStandardResult(this.compiled.resources),
      this.compiled,
    );
  }

  captureFork(): () => StandardPlayerDamageCombatSession {
    const fork = this.runtime.captureFork();
    const { compiled, environment } = this;
    const programs = this.programs;
    return () => new StandardPlayerDamageCombatSession(fork(), compiled, environment, programs);
  }

  fork(
    checkpoint: CombatRuntimeCheckpoint,
    compiled: CombatRuntimeProgram = this.compiled,
    environment: RestoredCombatEnvironmentInput = this.environment,
  ): StandardPlayerDamageCombatSession {
    const program = getCombatRuntimeProgram(compiled);
    const restore = createRestoreAssembly(program, environment, this.programs);
    return new StandardPlayerDamageCombatSession(
      this.runtime.fork(checkpoint, restore),
      program,
      environment,
      this.programs,
    );
  }
}

/** 从已编译标准战斗创建可保存、分叉并使用正式结果投影的应用会话。 */
export function createStandardPlayerDamageCombatSession(
  compiled: CombatRuntimeAssemblyOptions,
  environment: RestoredCombatEnvironmentInput,
): StandardPlayerDamageCombatSession {
  const assembly = new CombatRuntimeAssembly(compiled);
  const program = getCombatRuntimeProgram(compiled);
  const programs = assembly.fixedPrograms;
  return new StandardPlayerDamageCombatSession(
    new CombatRuntimeSession(assembly, createRestoreAssembly(program, environment, programs)),
    program,
    environment,
    programs,
  );
}

function createRestoreAssembly(
  compiled: CombatRuntimeProgram,
  environment: RestoredCombatEnvironmentInput,
  programs: CombatRuntimeAssembly['fixedPrograms'],
): RestoreCombatRuntimeAssembly {
  return (graph: CombatStateGraph, skillPrograms, receiptHistory) =>
    CombatRuntimeAssembly.restore({
      receiptHistory,
      graph,
      ...compiled,
      environment,
      fixedPrograms: programs,
      combatSkillPrograms: skillPrograms,
    });
}
