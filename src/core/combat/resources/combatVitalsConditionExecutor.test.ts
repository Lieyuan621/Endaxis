import { testCombatOperations } from '../../../test/combatOperations';
import { singleTargetList } from '../../game-data/logicalAbilityEntity';
import type { ResolvedCombatOperationStep } from '../../compiler/combatProgram';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import { ActionBlackboardOperationExecutor } from '../actions/actionBlackboardOperationExecutor';
import { lastRiteChr_0026_lastrite_combo_skillActionGraph } from '../../../data/operators/last-rite.generated';
import fluorite from '../../../data/operators/fluorite.generated';
import { numberInput } from '../../../test/compiledGraphInputs';
import { describe, expect, it, vi } from 'vitest';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatVitals } from './combatVitals';
import { CombatVitalsConditionExecutor } from './combatVitalsConditionExecutor';
import { resolveDirectActionTargets } from '../abilities/targetContextOperationExecutor';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';

describe('CombatVitalsConditionExecutor', () => {
  it('compares current health and health ratio against action values', () => {
    const vitals = new CombatVitals({
      health: 400,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals: () => vitals,
    });
    const context = { blackboard: new ActionBlackboard({ threshold: 0.5 }) };

    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'fixed', target: 'enemy' },
          valueType: 'ratio',
          operator: 'less',
          value: numberInput({ kind: 'blackboard', key: 'threshold' }),
        },
        context,
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'fixed', target: 'enemy' },
          valueType: 'current',
          operator: 'greater',
          value: { kind: 'constant', value: 500 },
        },
        context,
      ),
    ).toBe(false);
  });

  it('resolves a dynamic Buff source from the operation context', () => {
    const vitals = new CombatVitals({
      health: 400,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const resolveVitals = vi.fn(() => vitals);
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals,
    });

    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'source' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.5 },
        },
        { blackboard: new ActionBlackboard(), actionSourceId: 'operator:source' },
      ),
    ).toBe(true);
    expect(resolveVitals).toHaveBeenCalledWith(
      { kind: 'operator', operatorId: 'operator:source' },
      'currentHealth',
    );
  });

  it('resolves a saved character-team target without rerunning selection', () => {
    const vitals = new CombatVitals({
      health: 400,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const resolveContextTarget = vi.fn(() => vitals);
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals: resolveContextTarget,
    });
    const targetContext = new RuntimeTargetContext();
    targetContext.set('CureTarget', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'ally' },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);

    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'context', key: 'CureTarget' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.99 },
        },
        { blackboard: new ActionBlackboard(), targetContext },
      ),
    ).toBe(true);
    expect(resolveContextTarget).toHaveBeenCalledWith(
      { kind: 'operator', operatorId: 'ally' },
      'currentHealth',
    );
    targetContext.set('CureTarget', []);
    const emptyTargetCondition = {
      kind: 'healthCompare' as const,
      target: { kind: 'context' as const, key: 'CureTarget' },
      valueType: 'current' as const,
      operator: 'equal' as const,
      value: { kind: 'constant' as const, value: 0 },
    };
    const context = { blackboard: new ActionBlackboard(), targetContext };
    expect(executor.evaluate(emptyTargetCondition, context)).toBe(true);
    expect(executor.evaluate({ ...emptyTargetCondition, valueType: 'ratio' }, context)).toBe(false);
    expect(() =>
      executor.evaluate(
        {
          ...emptyTargetCondition,
          value: numberInput({ kind: 'blackboard', key: 'missing' }),
        },
        context,
      ),
    ).toThrow();
  });

  it('resolves a saved enemy through the shared enemy vitals ledger', () => {
    const enemyVitals = new CombatVitals({
      health: 0,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const resolveVitals = vi.fn(() => enemyVitals);
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals,
    });
    const targetContext = new RuntimeTargetContext();
    targetContext.setSingle('smart_target', { kind: 'enemy', enemyId: 'enemy' });

    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'context', key: 'smart_target' },
          valueType: 'current',
          operator: 'lessOrEqual',
          value: { kind: 'constant', value: 0 },
        },
        { blackboard: new ActionBlackboard(), targetContext },
      ),
    ).toBe(false);
    expect(resolveVitals).toHaveBeenCalledWith(
      { kind: 'enemy', enemyId: 'enemy' },
      'currentHealth',
    );
    const positiveHealthCondition = {
      kind: 'healthCompare' as const,
      target: { kind: 'context' as const, key: 'smart_target' },
      valueType: 'current' as const,
      operator: 'greater' as const,
      value: { kind: 'constant' as const, value: 0 },
    };
    const context = { blackboard: new ActionBlackboard(), targetContext };
    expect(executor.evaluate(positiveHealthCondition, context)).toBe(true);
    expect(executor.evaluate({ ...positiveHealthCondition, valueType: 'ratio' }, context)).toBe(
      true,
    );
    expect(
      executor.evaluate(
        { ...positiveHealthCondition, value: { kind: 'constant', value: 1 } },
        context,
      ),
    ).toBe(false);
    expect(enemyVitals.health).toBe(0);
    targetContext.set('smart_target', []);
    expect(executor.evaluate(positiveHealthCondition, context)).toBe(false);
  });

  it('resolves the current forEach operator for a health condition', () => {
    const vitals = new CombatVitals({
      health: 1000,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const resolveContextTarget = vi.fn(() => vitals);
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals: resolveContextTarget,
    });

    expect(
      executor.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'inputTarget' },
          valueType: 'ratio',
          operator: 'greaterOrEqual',
          value: { kind: 'constant', value: 0.99 },
        },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'operator', operatorId: 'controlled' }),
        },
      ),
    ).toBe(true);
    expect(resolveContextTarget).toHaveBeenCalledWith(
      { kind: 'operator', operatorId: 'controlled' },
      'currentHealth',
    );
  });

  it('compares current poise and preserves the native missing-poise fallback', () => {
    const withPoise = new CombatVitals({
      health: 1000,
      maxHealth: 1000,
      maxPoise: 100,
      poise: 0,
      poiseRecoveryTime: 1,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const withoutPoise = new CombatVitals({
      health: 1000,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    let current = withPoise;
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals: target => (target.kind === 'enemy' ? current : withoutPoise),
    });
    const condition = {
      kind: 'poiseCompare' as const,
      target: { kind: 'fixed' as const, target: 'enemy' as const },
      returnValueIfMissing: false,
      operator: 'equal' as const,
      value: { kind: 'constant' as const, value: 0 },
    };

    expect(executor.evaluate(condition, { blackboard: new ActionBlackboard() })).toBe(true);
    // 修正器的 Target 是本次计算的对方；对干员检查时不能误读敌人的失衡值。
    expect(
      executor.evaluate(
        { ...condition, target: { kind: 'inputTarget' } },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'operator', operatorId: 'attacker' }),
        },
      ),
    ).toBe(false);
    expect(
      executor.evaluate(
        { ...condition, target: { kind: 'inputTarget' } },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy' }),
        },
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        { ...condition, target: { kind: 'inputTarget' } },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'operator', operatorId: 'attacker' }),
        },
      ),
    ).toBe(false);
    expect(
      executor.evaluate(
        { ...condition, target: { kind: 'inputTarget' } },
        {
          blackboard: new ActionBlackboard(),
        },
      ),
    ).toBe(true);
    current = withoutPoise;
    expect(executor.evaluate(condition, { blackboard: new ActionBlackboard() })).toBe(false);
    expect(
      executor.evaluate(
        { ...condition, returnValueIfMissing: true },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
  });

  it('已失衡条件跟随目标查询的当前结果，空场景不沿用上次命中的敌人', () => {
    const { vitals } = zeroHealthFixture();
    const context = { blackboard: new ActionBlackboard() };
    const first = { kind: 'enemy', enemyId: 'enemy:1' } as const;
    const second = { kind: 'enemy', enemyId: 'enemy:2' } as const;
    const targets: RuntimeTargetRef[] = [first, second];
    const read = vi.fn(() => vitals);
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: query => (query.kind === 'fixed' && query.target === 'enemy' ? targets : []),
      resolveVitals: read,
    });
    const condition = { kind: 'targetStaggered', target: 'enemy' } as const;
    executor.evaluate(condition, context);
    targets.shift();
    executor.evaluate(condition, context);
    targets.shift();
    expect(executor.evaluate(condition, context)).toBe(false);
    expect(read.mock.calls).toEqual([
      [first, 'currentPoise'],
      [second, 'currentPoise'],
    ]);
  });

  it('reads the staggered window from the shared enemy vitals ledger', () => {
    const vitals = new CombatVitals({
      health: 1000,
      maxHealth: 1000,
      maxPoise: 10,
      poise: 10,
      poiseRecoveryTime: 1,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const executor = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        query.kind === 'fixed' && query.target === 'enemy'
          ? [{ kind: 'enemy', enemyId: 'enemy' }]
          : (resolveDirectActionTargets(query, context) ?? []),
      resolveVitals: () => vitals,
    });
    const condition = { kind: 'targetStaggered' as const, target: 'enemy' as const };
    const context = { blackboard: new ActionBlackboard() };

    expect(executor.evaluate(condition, context)).toBe(false);
    vitals.applyPoiseDelta(-10);
    vitals.beginPoiseBreakIfZero();
    expect(executor.evaluate(condition, context)).toBe(true);
  });
});

function zeroHealthFixture(health = 0) {
  const vitals = new CombatVitals({
    health,
    maxHealth: 1000,
    maxPoise: 0,
    poise: 0,
    poiseRecoveryTime: 0,
    poiseRecoveryTimeMultiplier: 1,
    poiseBrokenEndTime: 0,
    poiseImmune: false,
  });
  const execute = vi.fn((_step: ResolvedCombatOperationStep) => true);
  const resolveVitals = vi.fn((): CombatVitals | undefined => vitals);
  const executor = new CombatVitalsConditionExecutor({
    queryTargets: (query, context) =>
      query.kind === 'fixed' && query.target === 'enemy'
        ? [{ kind: 'enemy', enemyId: 'enemy' }]
        : (resolveDirectActionTargets(query, context) ?? []),
    resolveVitals,
  });
  const targetContext = new RuntimeTargetContext();
  targetContext.setSingle('smart_target', { kind: 'enemy', enemyId: 'enemy' });
  const context = {
    blackboard: new ActionBlackboard({ threshold: 0, recover_usp: 0, usp: 15, infliction_num: 1 }),
    targetContext,
    actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy' } as RuntimeTargetRef),
    requestTimelineJump: vi.fn(),
  };
  return {
    vitals,
    executor: testCombatOperations(
      { vitals: executor, blackboard: new ActionBlackboardOperationExecutor() },
      {
        execute,
        evaluate: () => {
          throw new Error('unexpected condition');
        },
      },
    ),
    execute,
    resolveVitals,
    context,
  };
}

it.each(['current', 'ratio'] as const)(
  'keeps enemy %s zero-health checks on the living side without changing other comparisons',
  valueType => {
    const condition = {
      kind: 'healthCompare' as const,
      target: { kind: 'inputTarget' as const },
      valueType,
      operator: 'lessOrEqual' as const,
      value: numberInput({ kind: 'blackboard', key: 'threshold' }),
    };
    for (const health of [0, 100]) {
      const f = zeroHealthFixture(health);
      expect(f.executor.evaluate(condition, f.context)).toBe(false);
      expect(f.executor.evaluate({ ...condition, operator: 'greater' }, f.context)).toBe(true);
      expect(f.vitals.health).toBe(health);
    }
    const f = zeroHealthFixture();
    for (const target of [
      { kind: 'operator', operatorId: 'ally' },
      { kind: 'abilityEntity', instanceId: 1 },
    ] as const) {
      f.context.actionInputTargets = [target];
      expect(f.executor.evaluate(condition, f.context)).toBe(true);
    }
    f.context.actionInputTargets = [{ kind: 'enemy', enemyId: 'enemy' }];
    expect(
      f.executor.evaluate({ ...condition, value: { kind: 'constant', value: 0.5 } }, f.context),
    ).toBe(true);
    expect(f.executor.evaluate({ ...condition, operator: 'equal' }, f.context)).toBe(true);
    expect(f.executor.evaluate({ ...condition, operator: 'less' }, f.context)).toBe(false);

    // A resolved enemy without a ledger and an empty query keep their previous fallback semantics.
    f.resolveVitals.mockReturnValue(undefined);
    expect(f.executor.evaluate(condition, f.context)).toBe(valueType === 'current');
    f.context.targetContext.set('smart_target', []);
    expect(
      f.executor.evaluate(
        { ...condition, target: { kind: 'context', key: 'smart_target' } },
        f.context,
      ),
    ).toBe(valueType === 'current');
  },
);

it('evaluates the generated Last Rite energy branch for zero-health targets', () => {
  const compilation = createActionGraphCompilation(
    lastRiteChr_0026_lastrite_combo_skillActionGraph,
    1,
    'last-rite-zero-health',
  );
  for (const target of [
    { kind: 'enemy', enemyId: 'enemy' },
    { kind: 'operator', operatorId: 'control' },
  ] as const) {
    const f = zeroHealthFixture();
    f.context.actionInputTargets = [target];
    f.context.targetContext.setSingle('smart_target', target);
    const runtime = new CombatActionSequenceRuntime(f.executor, f.context);
    runtime
      .createSequence(compilation.compileEntry({ $sequence: 'ifElse_5' }, 'energy'))
      .executeInstant();
    expect(f.execute.mock.calls.length).toBe(target.kind === 'enemy' ? 0 : 1);
    expect(f.context.blackboard.getNumber('recover_usp')).toBe(target.kind === 'enemy' ? 0 : 1);
    expect(f.vitals.health).toBe(0);
  }
});

it('keeps the generated Fluorite bomb timeline when its ordinary enemy reaches zero HP', () => {
  const skill =
    fluorite.abilityEntityDefinitions!.abilityentity_chr_0022_bounda_normal_skill!.childSkill!;
  const compilation = createActionGraphCompilation(skill.actionGraph!, 1, 'fluorite-zero-health');
  const bombEntries = Object.entries(skill.actionGraph!.main.nodes).filter(
    ([, node]) =>
      node.action.kind === 'jumpTimeline' && node.action.parameters.destinationFrame === 89,
  );
  expect(bombEntries).toHaveLength(1);
  const bombEntry = bombEntries[0]![0];
  for (const target of [
    { kind: 'enemy', enemyId: 'enemy' },
    { kind: 'abilityEntity', instanceId: 1 },
  ] as const) {
    const f = zeroHealthFixture();
    f.context.actionInputTargets = [target];
    const runtime = new CombatActionSequenceRuntime(f.executor, f.context);
    runtime
      .createSequence(compilation.compileEntry({ $sequence: bombEntry }, 'bomb'))
      .executeInstant();
    if (target.kind === 'enemy') expect(f.context.requestTimelineJump).not.toHaveBeenCalled();
    else expect(f.context.requestTimelineJump).toHaveBeenCalledWith(89);
    expect(f.vitals.health).toBe(0);
  }
});
