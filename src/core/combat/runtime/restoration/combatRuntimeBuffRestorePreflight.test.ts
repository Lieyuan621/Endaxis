/**
 * 切面恢复预检查必须在创建对象前遍历宏调用体，否则宏内持有的 Buff 引用会被漏检。
 * 该用例直接构造只含必要目录的状态图，缺实例时必须报错；跳过 graphMacro 遍历则不会报错。
 */
import { createTestResources } from '../../resources/fixtures/resources';
import { describe, expect, it } from 'vitest';
import {
  createAbilitySystemState,
  createOperatorCenterState,
  createPassiveAbilityEventState,
} from '../../state/abilityState';
import type { ActionGraphExecutionState, ActionGraphNodeData } from '../../state/actionState';
import type { CombatStateGraph } from '../../state/combatState';
import { createTimedMarkerState } from '../../state/environmentState';
import { createActionBlackboardState } from '../../state/foundationState';
import {
  createBuffContainerState,
  createBuffInstanceState,
  createGlobalBuffState,
  createProjectileLifecycleState,
} from '../../state/instanceState';
import { CombatSharedRuntime } from '../combatSharedRuntime';
import { validateCombatBuffRestore } from './combatRuntimeBuffRestorePreflight';

const resources = createTestResources({
  ultimateEnergySystemUnlocked: false,
  squad: [{ operatorId: 'operator' }],
});

function executionState(
  entry: string,
  nodes: Record<string, ActionGraphNodeData>,
  callSite: string,
): ActionGraphExecutionState {
  return {
    revision: 'restore-preflight',
    entry,
    invocation: `${callSite}/invocation`,
    callSite,
    closed: false,
    nodes: Object.entries(nodes).map(([id, data]) => ({
      id,
      data,
      state: 'started',
      executeResult: true,
      executionPermitted: true,
    })),
  };
}

function createGraph(heldInstanceId: number, via: 'macro' | 'condition' | 'tag'): CombatStateGraph {
  const blackboard = createActionBlackboardState();
  const holdBody = executionState(
    'hold',
    {
      hold: {
        kind: 'holdBuffsById',
        active: true,
        references: [{ ownerId: 'operator', instanceId: heldInstanceId }],
      },
    },
    'passive.enable/hold',
  );
  const enable = executionState(
    'call',
    via === 'condition'
      ? {}
      : {
          call:
            via === 'macro'
              ? { kind: 'graphMacro', body: holdBody }
              : {
                  kind: 'graphTagListener',
                  target: null,
                  listener: { active: true, matched: true, body: holdBody },
                },
        },
    'passive.enable',
  );
  if (via === 'condition') enable.evaluations = new Map([['condition', holdBody]]);
  const passive = createPassiveAbilityEventState(blackboard);
  passive.enableSequence = enable;

  const buffs = createBuffContainerState<'never'>(undefined, createActionBlackboardState());
  buffs.instances.set(
    1,
    createBuffInstanceState<'never'>(
      { ownerId: 'operator', instanceId: 1, definitionId: 'held', sourceId: 'operator' },
      createActionBlackboardState(),
    ),
  );

  return {
    shared: new CombatSharedRuntime({
      comboSkillPendingInterval: 5,
      resources,
      operatorOrder: ['operator'],
    }).runtimeState,
    inputs: {
      initialInputPending: false,
      castParameters: new Map(),
      control: new Map([['operator', false]]),
      skills: {
        continuation: { nextIndex: 1, previous: null, stopped: false },
        groups: [],
      },
      dodges: {
        executedDashIds: new Set(),
        declaredSuccessIds: new Set(),
      },
    },
    environment: null,
    events: {
      native: null,
    },
    operators: new Map([
      [
        'operator',
        {
          center: createOperatorCenterState(),
          blackboard,
          ability: createAbilitySystemState(),
          skills: new Map(),
          passives: new Map([['passive', passive]]),
          equipment: null,
          initializations: new Map(),
          upgradeEvents: null,
          comboConditions: new Map(),
          cooldowns: new Map(),
          timedMarkers: createTimedMarkerState(),
          buffs,
        },
      ],
    ]),
    primaryEnemyId: 'enemy',
    enemies: new Map([['enemy', { timedMarkers: createTimedMarkerState(), buffs: null }]]),
    instances: {
      projectiles: createProjectileLifecycleState(),
      abilityEntities: { instances: new Map(), deadSources: [], soulParts: new Map() },

      globalBuffs: createGlobalBuffState(),
    },
  };
}

describe('validateCombatBuffRestore', () => {
  it.each(['macro', 'condition', 'tag'] as const)(
    '%s 子调用中的 Buff 引用缺失时，在创建运行时前拒绝恢复',
    via => {
      expect(() => validateCombatBuffRestore(createGraph(1, via))).not.toThrow();
      expect(() => validateCombatBuffRestore(createGraph(2, via))).toThrow(
        `restored action-owned Buff '${JSON.stringify(['operator', 2])}' is missing`,
      );
    },
  );
});
