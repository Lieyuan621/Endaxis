import { expectTypeOf } from 'vitest';
import type { CombatRuntimeAssemblyOptions } from '../combat/runtime/combatRuntimeAssembly';
import type {
  CombatOperatorRuntimeBindings,
  CombatRuntimeEnvironmentOptions,
} from '../combat/runtime/combatRuntimeEnvironment';
import type {
  CombatRuntimeProgram,
  CombatRuntimeScenarioOptions,
} from '../combat/runtime/combatRuntimeProgram';
import type { CompiledScenarioRuntime } from './compileScenarioRuntimeAssembly';

// 场景输入与环境端口互不重叠；完整装配选项由两者组成。
expectTypeOf<
  keyof CombatRuntimeProgram['operators'][number] & keyof CombatOperatorRuntimeBindings
>().toEqualTypeOf<never>();
expectTypeOf<
  keyof CombatRuntimeScenarioOptions & keyof CombatRuntimeEnvironmentOptions
>().toEqualTypeOf<never>();
expectTypeOf<keyof CombatRuntimeAssemblyOptions>().toEqualTypeOf<
  keyof CombatRuntimeScenarioOptions | keyof CombatRuntimeEnvironmentOptions
>();
expectTypeOf<
  CompiledScenarioRuntime & CombatRuntimeEnvironmentOptions
>().toExtend<CombatRuntimeAssemblyOptions>();
