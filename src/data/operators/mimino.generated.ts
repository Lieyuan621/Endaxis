/** 由 tools/game-data-compiler 整名生成；不要手工编辑。 */

import type { ActionGraphResourceDefinition } from '../../../packages/game-data-contract/src/actionGraph';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills';
import type { SkillBuffDefinition } from '../../../packages/game-data-contract/src/buffs';
import type {
  ComboSkillConditionDefinition,
  OperatorDefinition,
} from '../../../packages/game-data-contract/src/operators';
export const miminoChr_0039_mimino_attack1ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack1',
            faction: 'good',
            recycleDelaySeconds: 0.100000001490116,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      changeResource_3: {
                        action: {
                          kind: 'changeResource',
                          parameters: {
                            resource: 'sp',
                            amount: { kind: 'valueNode', nodeId: 'data_1' },
                            coefficient: { kind: 'constant', value: 1 },
                            source: { kind: 'source' },
                            targets: { kind: 'source' },
                            onlyMainOperator: true,
                            spGainKind: 'gain',
                            spGainSource: 'normalAttack',
                          },
                        },
                        next: null,
                      },
                      checkCondition_1: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
                        },
                        next: null,
                      },
                      checkCondition_2: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
                        },
                        next: 'checkCondition_1',
                      },
                      ifElse_4: {
                        action: {
                          kind: 'ifElse',
                          parameters: { alwaysNext: true },
                          condition: { kind: 'conditionNode', nodeId: 'data_4' },
                          whenTrue: { $sequence: 'changeResource_3' },
                          whenFalse: { $sequence: null },
                        },
                        next: null,
                      },
                      dealDamage_5: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'inputTarget' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_5' },
                            tags: ['normalAttack'],
                          },
                        },
                        next: 'ifElse_4',
                      },
                    },
                    dataNodes: {
                      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
                      data_2: {
                        type: 'boolean',
                        expression: {
                          kind: 'entityCountCompare',
                          target: { kind: 'inputTarget' },
                          containsHittableTarget: false,
                          excludeDeadEntity: false,
                          operator: 'greaterOrEqual',
                          value: 1,
                        },
                      },
                      data_3: {
                        type: 'boolean',
                        expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
                      },
                      data_4: {
                        type: 'boolean',
                        expression: {
                          kind: 'checkActionResult',
                          action: { $sequence: 'checkCondition_2' },
                        },
                      },
                      data_5: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_attack1_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 3,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atb: 0, atk_scale: 0 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_2: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack2'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_3: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack2'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_attack1: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_attack1ActionGraph,
  key: 'chr_0039_mimino_attack1',
  element: 'physical',
  blackboard: {
    atb: 0,
    atk_scale: [0.13, 0.15, 0.16, 0.17, 0.19, 0.2, 0.21, 0.23, 0.24, 0.26, 0.28, 0.3],
  },
  timelineBlockFrames: 9,
  naturalDurationFrames: 97,
  exclusiveFrame: 11,
  offsetRecordFrame: 4,
  costFrame: 9,
  scheduledSequences: [
    { startFrame: 4, endFrame: 4, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 0, endFrame: 19, sequence: { $sequence: 'overrideBasicAttackMapping_2' } },
    { startFrame: 9, endFrame: 19, sequence: { $sequence: 'reachSkillOperableBoundary_3' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

const miminoChr_0039_mimino_attack2ActionGraphCallback1 = {
  actionGraph: {
    main: {
      nodes: {
        changeResource_3: {
          action: {
            kind: 'changeResource',
            parameters: {
              resource: 'sp',
              amount: { kind: 'valueNode', nodeId: 'data_1' },
              coefficient: { kind: 'constant', value: 0.5 },
              source: { kind: 'source' },
              targets: { kind: 'source' },
              onlyMainOperator: true,
              spGainKind: 'gain',
              spGainSource: 'normalAttack',
            },
          },
          next: null,
        },
        checkCondition_1: {
          action: {
            kind: 'checkCondition',
            parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
          },
          next: null,
        },
        checkCondition_2: {
          action: {
            kind: 'checkCondition',
            parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
          },
          next: 'checkCondition_1',
        },
        ifElse_4: {
          action: {
            kind: 'ifElse',
            parameters: { alwaysNext: true },
            condition: { kind: 'conditionNode', nodeId: 'data_4' },
            whenTrue: { $sequence: 'changeResource_3' },
            whenFalse: { $sequence: null },
          },
          next: null,
        },
        dealDamage_5: {
          action: {
            kind: 'dealDamage',
            parameters: {
              attacker: 'actionSource',
              target: { kind: 'inputTarget' },
              damageType: 'physical',
              attackScale: { kind: 'valueNode', nodeId: 'data_5' },
              tags: ['normalAttack'],
            },
          },
          next: 'ifElse_4',
        },
      },
      dataNodes: {
        data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
        data_2: {
          type: 'boolean',
          expression: {
            kind: 'entityCountCompare',
            target: { kind: 'inputTarget' },
            containsHittableTarget: false,
            excludeDeadEntity: false,
            operator: 'greaterOrEqual',
            value: 1,
          },
        },
        data_3: {
          type: 'boolean',
          expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
        },
        data_4: {
          type: 'boolean',
          expression: { kind: 'checkActionResult', action: { $sequence: 'checkCondition_2' } },
        },
        data_5: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      },
    },
    macros: {},
  },
  skillId: 'chr_0039_mimino_attack2_projhit',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 3,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  blackboard: { atb: 0, atk_scale: 0 },
  scheduledSequences: [{ startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } }],
} as const;

export const miminoChr_0039_mimino_attack2ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack2_1',
            faction: 'good',
            recycleDelaySeconds: 0.100000001490116,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [{ event: 'hit', skill: miminoChr_0039_mimino_attack2ActionGraphCallback1 }],
        },
        next: null,
      },
      launchProjectile_2: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack2_2',
            faction: 'good',
            recycleDelaySeconds: 0.100000001490116,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [{ event: 'hit', skill: miminoChr_0039_mimino_attack2ActionGraphCallback1 }],
        },
        next: null,
      },
      overrideBasicAttackMapping_3: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack3'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_4: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack3'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_attack2: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_attack2ActionGraph,
  key: 'chr_0039_mimino_attack2',
  element: 'physical',
  blackboard: {
    atb: 0,
    atk_scale: [0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.17, 0.18, 0.19, 0.2, 0.22],
  },
  timelineBlockFrames: 16,
  naturalDurationFrames: 138,
  exclusiveFrame: 20,
  offsetRecordFrame: 9,
  costFrame: 14,
  scheduledSequences: [
    { startFrame: 7, endFrame: 7, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 12, endFrame: 12, sequence: { $sequence: 'launchProjectile_2' } },
    { startFrame: 0, endFrame: 33, sequence: { $sequence: 'overrideBasicAttackMapping_3' } },
    { startFrame: 16, endFrame: 26, sequence: { $sequence: 'reachSkillOperableBoundary_4' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const miminoChr_0039_mimino_attack3ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack3',
            faction: 'good',
            recycleDelaySeconds: 0.100000001490116,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      changeResource_3: {
                        action: {
                          kind: 'changeResource',
                          parameters: {
                            resource: 'sp',
                            amount: { kind: 'valueNode', nodeId: 'data_1' },
                            coefficient: { kind: 'constant', value: 0.3333333 },
                            source: { kind: 'source' },
                            targets: { kind: 'source' },
                            onlyMainOperator: true,
                            spGainKind: 'gain',
                            spGainSource: 'normalAttack',
                          },
                        },
                        next: null,
                      },
                      startTimeDilation_4: {
                        action: {
                          kind: 'startTimeDilation',
                          parameters: {
                            scope: 'hitStop',
                            attacker: { kind: 'source' },
                            targets: { kind: 'inputTarget' },
                            affectType: 'OnlyTarget',
                            durationSeconds: { kind: 'constant', value: 0.1 },
                            priority: 10,
                            curve: { kind: 'named', key: 'common' },
                          },
                        },
                        next: 'changeResource_3',
                      },
                      checkCondition_1: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
                        },
                        next: null,
                      },
                      checkCondition_2: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
                        },
                        next: 'checkCondition_1',
                      },
                      ifElse_5: {
                        action: {
                          kind: 'ifElse',
                          parameters: { alwaysNext: true },
                          condition: { kind: 'conditionNode', nodeId: 'data_4' },
                          whenTrue: { $sequence: 'startTimeDilation_4' },
                          whenFalse: { $sequence: null },
                        },
                        next: null,
                      },
                      dealDamage_6: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'inputTarget' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_5' },
                            tags: ['normalAttack'],
                          },
                        },
                        next: 'ifElse_5',
                      },
                    },
                    dataNodes: {
                      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
                      data_2: {
                        type: 'boolean',
                        expression: {
                          kind: 'entityCountCompare',
                          target: { kind: 'inputTarget' },
                          containsHittableTarget: false,
                          excludeDeadEntity: false,
                          operator: 'greaterOrEqual',
                          value: 1,
                        },
                      },
                      data_3: {
                        type: 'boolean',
                        expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
                      },
                      data_4: {
                        type: 'boolean',
                        expression: {
                          kind: 'checkActionResult',
                          action: { $sequence: 'checkCondition_2' },
                        },
                      },
                      data_5: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_attack3_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 3,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atb: 0, atk_scale: 0 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_6' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_2: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack4'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_3: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack4'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_attack3: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_attack3ActionGraph,
  key: 'chr_0039_mimino_attack3',
  element: 'physical',
  blackboard: {
    atb: 0,
    atk_scale: [0.23, 0.25, 0.27, 0.29, 0.32, 0.34, 0.36, 0.39, 0.41, 0.44, 0.47, 0.51],
  },
  timelineBlockFrames: 18,
  naturalDurationFrames: 113,
  exclusiveFrame: 22,
  offsetRecordFrame: 12,
  costFrame: 9,
  scheduledSequences: [
    { startFrame: 12, endFrame: 12, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 0, endFrame: 33, sequence: { $sequence: 'overrideBasicAttackMapping_2' } },
    { startFrame: 18, endFrame: 31, sequence: { $sequence: 'reachSkillOperableBoundary_3' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

const miminoChr_0039_mimino_attack4ActionGraphCallback1 = {
  actionGraph: {
    main: {
      nodes: {
        changeResource_3: {
          action: {
            kind: 'changeResource',
            parameters: {
              resource: 'sp',
              amount: { kind: 'valueNode', nodeId: 'data_1' },
              coefficient: { kind: 'constant', value: 1 },
              source: { kind: 'source' },
              targets: { kind: 'source' },
              onlyMainOperator: true,
              spGainKind: 'gain',
              spGainSource: 'normalAttack',
            },
          },
          next: null,
        },
        checkCondition_1: {
          action: {
            kind: 'checkCondition',
            parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
          },
          next: null,
        },
        checkCondition_2: {
          action: {
            kind: 'checkCondition',
            parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
          },
          next: 'checkCondition_1',
        },
        ifElse_4: {
          action: {
            kind: 'ifElse',
            parameters: { alwaysNext: true },
            condition: { kind: 'conditionNode', nodeId: 'data_4' },
            whenTrue: { $sequence: 'changeResource_3' },
            whenFalse: { $sequence: null },
          },
          next: null,
        },
        dealDamage_5: {
          action: {
            kind: 'dealDamage',
            parameters: {
              attacker: 'actionSource',
              target: { kind: 'inputTarget' },
              damageType: 'physical',
              attackScale: { kind: 'valueNode', nodeId: 'data_5' },
              tags: ['normalAttack'],
            },
          },
          next: 'ifElse_4',
        },
      },
      dataNodes: {
        data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
        data_2: {
          type: 'boolean',
          expression: {
            kind: 'entityCountCompare',
            target: { kind: 'inputTarget' },
            containsHittableTarget: false,
            excludeDeadEntity: false,
            operator: 'greaterOrEqual',
            value: 1,
          },
        },
        data_3: {
          type: 'boolean',
          expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
        },
        data_4: {
          type: 'boolean',
          expression: { kind: 'checkActionResult', action: { $sequence: 'checkCondition_2' } },
        },
        data_5: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      },
    },
    macros: {},
  },
  skillId: 'chr_0039_mimino_attack4_projhit',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 1,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  blackboard: { atb: 0, atk_scale: 0 },
  scheduledSequences: [{ startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } }],
} as const;

export const miminoChr_0039_mimino_attack4ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [
                { event: 'block', triggerFrames: [] },
                { event: 'hit', triggerFrames: [1], hitKind: 'collision' },
              ],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack4_1',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'block', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
            { event: 'hit', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
          ],
        },
        next: null,
      },
      launchProjectile_2: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [
                { event: 'block', triggerFrames: [] },
                { event: 'hit', triggerFrames: [1], hitKind: 'collision' },
              ],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack4_2',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'block', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
            { event: 'hit', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
          ],
        },
        next: null,
      },
      launchProjectile_3: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [
                { event: 'block', triggerFrames: [] },
                { event: 'hit', triggerFrames: [1], hitKind: 'collision' },
              ],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack4_3',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'block', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
            { event: 'hit', skill: miminoChr_0039_mimino_attack4ActionGraphCallback1 },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_4: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack5'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_5: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack5'] },
        },
        next: null,
      },
      startTimeDilation_6: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 99 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0.0133888777,
                  value: 2,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0.333333343,
                },
                {
                  time: 1,
                  value: 2,
                  inTangent: -0.000135638053,
                  outTangent: -0.000135638053,
                  weightedMode: 0,
                  inWeight: 0.206666723,
                  outWeight: 0,
                },
              ],
            },
            finishByAction: true,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
      startTimeDilation_8: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 99 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0.0133888777,
                  value: 0.5,
                  inTangent: -0.00685017044,
                  outTangent: -0.00685017044,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0.2741206,
                },
                {
                  time: 1.00657737,
                  value: 0.5,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
              ],
            },
            finishByAction: true,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_attack4: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_attack4ActionGraph,
  key: 'chr_0039_mimino_attack4',
  element: 'physical',
  blackboard: {
    atb: 0,
    atk_scale: [0.14, 0.16, 0.17, 0.18, 0.2, 0.21, 0.23, 0.24, 0.26, 0.27, 0.3, 0.32],
  },
  timelineBlockFrames: 28,
  naturalDurationFrames: 185,
  exclusiveFrame: 28,
  offsetRecordFrame: 13,
  costFrame: 9,
  scheduledSequences: [
    { startFrame: 4, endFrame: 4, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 13, endFrame: 13, sequence: { $sequence: 'launchProjectile_2' } },
    { startFrame: 20, endFrame: 20, sequence: { $sequence: 'launchProjectile_3' } },
    { startFrame: 0, endFrame: 42, sequence: { $sequence: 'overrideBasicAttackMapping_4' } },
    { startFrame: 28, endFrame: 42, sequence: { $sequence: 'reachSkillOperableBoundary_5' } },
    { startFrame: 7, endFrame: 13, sequence: { $sequence: 'startTimeDilation_6' } },
    { startFrame: 14, endFrame: 20, sequence: { $sequence: 'startTimeDilation_6' } },
    { startFrame: 0, endFrame: 2, sequence: { $sequence: 'startTimeDilation_8' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const miminoChr_0039_mimino_attack5ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 2,
              callbacks: [{ event: 'hit', triggerFrames: [2], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_attack5',
            faction: 'good',
            recycleDelaySeconds: 0.100000001490116,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      changeResource_3: {
                        action: {
                          kind: 'changeResource',
                          parameters: {
                            resource: 'sp',
                            amount: { kind: 'valueNode', nodeId: 'data_1' },
                            coefficient: { kind: 'constant', value: 1 },
                            source: { kind: 'source' },
                            targets: { kind: 'source' },
                            onlyMainOperator: true,
                            spGainKind: 'gain',
                            spGainSource: 'normalAttack',
                          },
                        },
                        next: null,
                      },
                      checkCondition_1: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
                        },
                        next: null,
                      },
                      checkCondition_2: {
                        action: {
                          kind: 'checkCondition',
                          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
                        },
                        next: 'checkCondition_1',
                      },
                      ifElse_4: {
                        action: {
                          kind: 'ifElse',
                          parameters: { alwaysNext: true },
                          condition: { kind: 'conditionNode', nodeId: 'data_4' },
                          whenTrue: { $sequence: 'changeResource_3' },
                          whenFalse: { $sequence: null },
                        },
                        next: null,
                      },
                      dealDamage_5: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'context', key: 'tar' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_5' },
                            tags: ['normalAttack', 'normalAttackLastCombo'],
                            stagger: { kind: 'valueNode', nodeId: 'data_6' },
                            staggerBeforeDamage: true,
                            staggerOnlyWhenCasterControlled: true,
                          },
                        },
                        next: 'ifElse_4',
                      },
                      findTargets_6: {
                        action: {
                          kind: 'findTargets',
                          parameters: {
                            owner: { kind: 'owner' },
                            query: {
                              kind: 'factionHitBox',
                              factionTarget: 'anti',
                              owner: { kind: 'owner' },
                              checkAlive: true,
                              containsUnmarkable: false,
                              replacePartsWithMainBodies: false,
                            },
                            saveToContextKey: 'tar',
                          },
                        },
                        next: 'dealDamage_5',
                      },
                    },
                    dataNodes: {
                      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
                      data_2: {
                        type: 'boolean',
                        expression: {
                          kind: 'entityCountCompare',
                          target: { kind: 'inputTarget' },
                          containsHittableTarget: false,
                          excludeDeadEntity: false,
                          operator: 'greaterOrEqual',
                          value: 1,
                        },
                      },
                      data_3: {
                        type: 'boolean',
                        expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
                      },
                      data_4: {
                        type: 'boolean',
                        expression: {
                          kind: 'checkActionResult',
                          action: { $sequence: 'checkCondition_2' },
                        },
                      },
                      data_5: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_attack5_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 3,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atb: 0, atk_scale: 0, poise: 0 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'findTargets_6' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_2: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack1'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_3: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack1'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_attack5: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_attack5ActionGraph,
  key: 'chr_0039_mimino_attack5',
  element: 'physical',
  blackboard: {
    atb: 16,
    atk_scale: [0.47, 0.52, 0.57, 0.61, 0.66, 0.71, 0.75, 0.8, 0.85, 0.91, 0.98, 1.06],
    poise: 16,
  },
  timelineBlockFrames: 33,
  naturalDurationFrames: 169,
  exclusiveFrame: 33,
  offsetRecordFrame: 16,
  costFrame: 21,
  scheduledSequences: [
    { startFrame: 16, endFrame: 18, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 0, endFrame: 40, sequence: { $sequence: 'overrideBasicAttackMapping_2' } },
    { startFrame: 33, endFrame: 43, sequence: { $sequence: 'reachSkillOperableBoundary_3' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const miminoChr_0039_mimino_power_attackActionGraph = {
  main: {
    nodes: {
      finishBuffsById_1: {
        action: {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'inputTarget' },
            finishSource: { kind: 'source' },
            buffIds: ['buff_chr_0039_mimino_power_attack'],
            reason: 'other',
          },
        },
        next: null,
      },
      checkCondition_2: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_1' } },
        },
        next: 'finishBuffsById_1',
      },
      gainFinisherSp_3: {
        action: {
          kind: 'gainFinisherSp',
          parameters: {
            source: { kind: 'source' },
            target: { kind: 'inputTarget' },
            factor: { kind: 'constant', value: 1 },
          },
        },
        next: 'checkCondition_2',
      },
      dealDamage_4: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'inputTarget' },
            damageType: 'physical',
            attackScale: { kind: 'valueNode', nodeId: 'data_2' },
            calculation: 'breakingAttack',
            calculationMultiplier: 1,
            tags: ['powerAttack', 'normalAttack'],
          },
        },
        next: 'gainFinisherSp_3',
      },
      startTimeDilation_5: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'hitStop',
            attacker: { kind: 'source' },
            targets: { kind: 'inputTarget' },
            affectType: 'Both',
            durationSeconds: { kind: 'constant', value: 0.5 },
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0,
                  value: 0.7,
                  inTangent: -8.311591,
                  outTangent: -8.311591,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 0.1,
                  value: 0.04752808,
                  inTangent: -0.01381588,
                  outTangent: -0.01381588,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 1,
                  value: 1,
                  inTangent: 2.675379,
                  outTangent: 5.233175,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
              ],
            },
          },
        },
        next: null,
      },
      checkCondition_6: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
        },
        next: 'startTimeDilation_5',
      },
      checkCondition_7: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_4' } },
        },
        next: 'checkCondition_6',
      },
      applyBuff_8: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_full_immune_medium' }],
            targets: { kind: 'owner' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_9: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_damage_immune_medium' }],
            targets: { kind: 'owner' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_10: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_power_attack_disable_cast_skill' }],
            targets: { kind: 'owner' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      reachSkillOperableBoundary_11: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: {
            skillIds: [
              'chr_0039_mimino_normal_skill',
              'chr_0039_mimino_combo_skill',
              'chr_0039_mimino_normal_skillcombo',
              'chr_0039_mimino_power_attack',
            ],
          },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'buffIdStackCompare',
          target: { kind: 'inputTarget' },
          compareZeroWhenTargetMissing: false,
          operator: 'greaterOrEqual',
          value: { kind: 'constant', value: 1 },
          buffIds: ['buff_chr_0039_mimino_power_attack'],
        },
      },
      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      data_3: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'inputTarget' },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_4: {
        type: 'boolean',
        expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_power_attack: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_power_attackActionGraph,
  key: 'chr_0039_mimino_power_attack',
  element: 'physical',
  blackboard: { atk_scale: [4, 4.4, 4.8, 5.2, 5.6, 6, 6.4, 6.8, 7.2, 7.7, 8.3, 9] },
  timelineBlockFrames: 41,
  naturalDurationFrames: 191,
  exclusiveFrame: 40,
  offsetRecordFrame: 0,
  dontInterruptCombo: true,
  costFrame: 4,
  scheduledSequences: [
    { startFrame: 20, endFrame: 22, sequence: { $sequence: 'dealDamage_4' } },
    { startFrame: 21, endFrame: 22, sequence: { $sequence: 'checkCondition_7' } },
    { startFrame: 0, endFrame: 40, sequence: { $sequence: 'applyBuff_8' } },
    { startFrame: 0, endFrame: 40, sequence: { $sequence: 'applyBuff_9' } },
    { startFrame: 0, endFrame: 22, sequence: { $sequence: 'applyBuff_10' } },
    { startFrame: 22, endFrame: 40, sequence: { $sequence: 'reachSkillOperableBoundary_11' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'finisher',
  levelSource: 'basicAttack',
  nativeSkillType: 'breakingAttack',
};

export const miminoChr_0039_mimino_plunging_attack_endActionGraph = {
  main: {
    nodes: {
      reachSkillOperableBoundary_1: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: {
            skillIds: [
              'chr_0039_mimino_attack1',
              'chr_0039_mimino_normal_skill',
              'chr_0039_mimino_power_attack',
              'chr_0039_mimino_normal_skillcombo',
            ],
          },
        },
        next: null,
      },
      findTargets_2: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'anti',
              owner: { kind: 'owner' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'tar',
          },
        },
        next: null,
      },
      dealDamage_3: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'physical',
            attackScale: { kind: 'valueNode', nodeId: 'data_1' },
            tags: ['normalAttack', 'plungingAttack'],
          },
        },
        next: null,
      },
      startTimeDilation_4: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 99 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0,
                  value: 2,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0.333333343,
                },
                {
                  time: 1,
                  value: 2,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0.333333343,
                  outWeight: 0,
                },
              ],
            },
            finishByAction: true,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_plunging_attack_end: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_plunging_attack_endActionGraph,
  key: 'chr_0039_mimino_plunging_attack_end',
  element: 'physical',
  blackboard: { atk_scale: [0.8, 0.88, 0.96, 1.04, 1.12, 1.2, 1.28, 1.36, 1.44, 1.54, 1.66, 1.8] },
  timelineBlockFrames: 3,
  naturalDurationFrames: 120,
  exclusiveFrame: 20,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 3, endFrame: 20, sequence: { $sequence: 'reachSkillOperableBoundary_1' } },
    { startFrame: 0, endFrame: 4, sequence: { $sequence: 'findTargets_2' } },
    { startFrame: 0, endFrame: 5, sequence: { $sequence: 'dealDamage_3' } },
    { startFrame: 3, endFrame: 26, sequence: { $sequence: 'startTimeDilation_4' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'plungingAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const miminoChr_0039_mimino_normal_skillActionGraph = {
  main: {
    nodes: {
      changeResource_1: {
        action: {
          kind: 'changeResource',
          parameters: {
            resource: 'sp',
            amount: { kind: 'constant', value: 50 },
            coefficient: { kind: 'constant', value: 1 },
            source: { kind: 'owner' },
            targets: { kind: 'owner' },
            spGainKind: 'refund',
            spGainSource: 'skill',
          },
        },
        next: null,
      },
      applyBuff_6: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_obtain_ultimate_sp' }],
            targets: { kind: 'source' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      checkCondition_7: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'constant', value: true } },
        },
        next: 'applyBuff_6',
      },
      applyBuff_8: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skill_projectile',
                copiedBlackboardAssignments: {
                  atk_scale: 'atk_scale',
                  poise: 'poise',
                  count: 'count',
                  atk_scale2: 'atk_scale2',
                  poise2: 'poise2',
                  Shelter_scale: 'Shelter_scale',
                  Shelter_scale2: 'Shelter_scale2',
                  physical_enhance: 'physical_enhance',
                  physical_enhance2: 'physical_enhance2',
                  delaytime: 'delaytime',
                },
              },
            ],
            targets: { kind: 'source' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: 'checkCondition_7',
      },
      applyBuff_5: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skill_projectile',
                copiedBlackboardAssignments: {
                  atk_scale: 'atk_scale',
                  poise: 'poise',
                  count: 'count',
                  atk_scale2: 'atk_scale2',
                  poise2: 'poise2',
                  Shelter_scale: 'Shelter_scale',
                  Shelter_scale2: 'Shelter_scale2',
                  physical_enhance: 'physical_enhance',
                  physical_enhance2: 'physical_enhance2',
                  delaytime: 'delaytime',
                },
              },
            ],
            targets: { kind: 'source' },
            source: { kind: 'inputTarget' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: 'checkCondition_7',
      },
      ifElse_13: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'applyBuff_5' },
          whenFalse: { $sequence: 'applyBuff_8' },
        },
        next: null,
      },
      applyBuff_12: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skill_projectile',
                copiedBlackboardAssignments: {
                  atk_scale: 'atk_scale',
                  poise: 'poise',
                  count: 'count',
                  atk_scale2: 'atk_scale2',
                  poise2: 'poise2',
                  Shelter_scale: 'Shelter_scale',
                  Shelter_scale2: 'Shelter_scale2',
                  physical_enhance: 'physical_enhance',
                  physical_enhance2: 'physical_enhance2',
                  delaytime: 'delaytime',
                },
              },
            ],
            targets: { kind: 'source' },
            source: { kind: 'context', key: 'smart_target' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: 'checkCondition_7',
      },
      ifElse_14: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'applyBuff_12' },
          whenFalse: { $sequence: 'ifElse_13' },
        },
        next: null,
      },
      reachSkillOperableBoundary_32: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_normal_skillcombo'] },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'inputTarget' },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'smart_target' },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_normal_skill: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_normal_skillActionGraph,
  key: 'chr_0039_mimino_normal_skill',
  element: 'physical',
  blackboard: {
    atk_scale: [0.44, 0.49, 0.53, 0.58, 0.62, 0.67, 0.71, 0.76, 0.8, 0.86, 0.92, 1],
    atk_scale2: [0.89, 0.98, 1.07, 1.16, 1.24, 1.33, 1.42, 1.51, 1.6, 1.71, 1.84, 2],
    count: 0,
    DashRecover_scale: 0,
    DashRecover_scale2: 0,
    delaytime: 0,
    physical_enhance: [0.05, 0.05, 0.05, 0.055, 0.055, 0.055, 0.06, 0.06, 0.06, 0.065, 0.065, 0.07],
    physical_enhance2: [
      0.075, 0.075, 0.075, 0.08, 0.08, 0.08, 0.085, 0.085, 0.085, 0.09, 0.095, 0.1,
    ],
    poise: 10,
    poise2: 10,
    Shelter_scale: [0.05, 0.05, 0.05, 0.06, 0.06, 0.06, 0.07, 0.07, 0.07, 0.075, 0.075, 0.08],
    Shelter_scale2: [0.12, 0.13, 0.14, 0.15, 0.16, 0.17, 0.18, 0.19, 0.2, 0.21, 0.22, 0.24],
  },
  timelineBlockFrames: 18,
  naturalDurationFrames: 134,
  exclusiveFrame: 17,
  offsetRecordFrame: 0,
  dontInterruptCombo: true,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 0, endFrame: 0, sequence: { $sequence: 'changeResource_1' } },
    { startFrame: 0, endFrame: 9, sequence: { $sequence: 'ifElse_14' } },
    { startFrame: 10, endFrame: 27, sequence: { $sequence: 'reachSkillOperableBoundary_32' } },
  ],
  defaultTarget: 'enemy',
  smartTarget: 'enemy',
  cooldownFrames: 30,
  costs: [{ resource: 'sp', value: 100 }],
  skillType: 'battleSkill',
  levelSource: 'battleSkill',
  nativeSkillType: 'normalSkill',
};

export const miminoChr_0039_mimino_normal_skillcomboActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skillcombo',
                copiedBlackboardAssignments: {
                  atk_scale: 'atk_scale',
                  poise: 'poise',
                  Shelter_scale: 'Shelter_scale',
                  physical_enhance: 'physical_enhance',
                  delaytime: 'delaytime',
                },
              },
            ],
            targets: { kind: 'context', key: 'tar' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      findTargets_2: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'buffFilter',
              targets: {
                kind: 'factionHitBox',
                factionTarget: 'anti',
                owner: { kind: 'owner' },
                checkAlive: true,
                containsUnmarkable: true,
                replacePartsWithMainBodies: false,
              },
              requireBuff: true,
              query: { kind: 'id', buffIds: ['buff_chr_0039_mimino_normal_skill_frozen'] },
            },
            saveToContextKey: 'tar',
          },
        },
        next: 'applyBuff_1',
      },
      startTimeDilation_3: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 99 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0.0133888777,
                  value: 3,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0.333333343,
                },
                {
                  time: 1,
                  value: 3,
                  inTangent: -0.000135638053,
                  outTangent: -0.000135638053,
                  weightedMode: 0,
                  inWeight: 0.206666723,
                  outWeight: 0,
                },
              ],
            },
            finishByAction: true,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
      overrideBasicAttackMapping_4: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0039_mimino_attack1'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_5: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_attack1'] },
        },
        next: null,
      },
      reachSkillOperableBoundary_6: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_normal_skill'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_normal_skillcombo: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_normal_skillcomboActionGraph,
  normalSkillSubType: 'additionalNormalSkill',
  key: 'chr_0039_mimino_normal_skillcombo',
  element: 'physical',
  blackboard: {
    atk_scale: [0.44, 0.49, 0.53, 0.58, 0.62, 0.67, 0.71, 0.76, 0.8, 0.86, 0.92, 1],
    DashRecover_scale: 0,
    delaytime: 0,
    physical_enhance: [0.05, 0.05, 0.05, 0.055, 0.055, 0.055, 0.06, 0.06, 0.06, 0.065, 0.065, 0.07],
    poise: 10,
    Shelter_scale: [0.05, 0.05, 0.05, 0.06, 0.06, 0.06, 0.07, 0.07, 0.07, 0.075, 0.075, 0.08],
  },
  timelineBlockFrames: 16,
  naturalDurationFrames: 94,
  exclusiveFrame: 17,
  offsetRecordFrame: 15,
  dontInterruptCombo: true,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 15, endFrame: 15, sequence: { $sequence: 'findTargets_2' } },
    { startFrame: 7, endFrame: 14, sequence: { $sequence: 'startTimeDilation_3' } },
    { startFrame: 0, endFrame: 17, sequence: { $sequence: 'overrideBasicAttackMapping_4' } },
    { startFrame: 16, endFrame: 17, sequence: { $sequence: 'reachSkillOperableBoundary_5' } },
    { startFrame: 16, endFrame: 17, sequence: { $sequence: 'reachSkillOperableBoundary_6' } },
  ],
  defaultTarget: 'owner',
  costs: [{ resource: 'sp', value: 50 }],
  icon: 'endaxis:operators/mimino/battle_02',
  skillType: 'battleSkill',
  levelSource: 'battleSkill',
  nativeSkillType: 'normalSkill',
};

const miminoChr_0039_mimino_combo_skillActionGraphCallback2 = {
  actionGraph: {
    main: {
      nodes: {
        dealDamage_1: {
          action: {
            kind: 'dealDamage',
            parameters: {
              attacker: 'actionSource',
              target: { kind: 'inputTarget' },
              damageType: 'physical',
              attackScale: { kind: 'valueNode', nodeId: 'data_1' },
              tags: ['comboSkill'],
            },
          },
          next: null,
        },
        applyBuff_2: {
          action: {
            kind: 'applyBuff',
            parameters: {
              buffs: [{ buffId: 'buff_chr_0039_mimino_combo_skill_bombborn' }],
              targets: { kind: 'inputTarget' },
              source: { kind: 'source' },
              inheritSourceSkillCastInfo: true,
            },
          },
          next: 'dealDamage_1',
        },
      },
      dataNodes: {
        data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      },
    },
    macros: {},
  },
  skillId: 'chr_0039_mimino_combo_skill_projhit',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 4,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  blackboard: { atk_scale: 0 },
  scheduledSequences: [{ startFrame: 0, endFrame: 3, sequence: { $sequence: 'applyBuff_2' } }],
} as const;

export const miminoChr_0039_mimino_combo_skillActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_combo_02',
            faction: 'good',
            recycleDelaySeconds: 0.16666667163372,
            targets: { kind: 'context', contextKey: 'smart_target' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      dealDamage_1: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'context', key: 'tar' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_1' },
                            tags: ['canBreakWeakness', 'comboSkill'],
                            stagger: { kind: 'valueNode', nodeId: 'data_2' },
                          },
                        },
                        next: null,
                      },
                      applyBuff_2: {
                        action: {
                          kind: 'applyBuff',
                          parameters: {
                            buffs: [{ buffId: 'buff_chr_0039_mimino_combo_skill_bombborn' }],
                            targets: { kind: 'context', key: 'tar' },
                            source: { kind: 'source' },
                            inheritSourceSkillCastInfo: true,
                          },
                        },
                        next: 'dealDamage_1',
                      },
                      findTargets_3: {
                        action: {
                          kind: 'findTargets',
                          parameters: {
                            owner: { kind: 'owner' },
                            query: {
                              kind: 'factionHitBox',
                              factionTarget: 'anti',
                              owner: { kind: 'owner' },
                              checkAlive: true,
                              containsUnmarkable: false,
                              replacePartsWithMainBodies: false,
                            },
                            saveToContextKey: 'tar',
                          },
                        },
                        next: 'applyBuff_2',
                      },
                    },
                    dataNodes: {
                      data_1: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale2' },
                      },
                      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_combo_skill_projhit02',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 5,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atk_scale2: 0, poise: 10 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'findTargets_3' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      launchProjectile_2: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_combo',
            faction: 'good',
            recycleDelaySeconds: 0.133333340287209,
            targets: { kind: 'context', contextKey: 'smart_target' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'hit', skill: miminoChr_0039_mimino_combo_skillActionGraphCallback2 },
          ],
        },
        next: null,
      },
      launchProjectile_3: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_combo_01',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            targets: { kind: 'context', contextKey: 'smart_target' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      changeResource_1: {
                        action: {
                          kind: 'changeResource',
                          parameters: {
                            resource: 'ultimateEnergy',
                            amount: { kind: 'valueNode', nodeId: 'data_1' },
                            coefficient: { kind: 'constant', value: 1 },
                            source: { kind: 'source' },
                            targets: { kind: 'source' },
                          },
                        },
                        next: null,
                      },
                      dealDamage_2: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'inputTarget' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_2' },
                            tags: ['canBreakWeakness', 'comboSkill'],
                          },
                        },
                        next: 'changeResource_1',
                      },
                      applyBuff_3: {
                        action: {
                          kind: 'applyBuff',
                          parameters: {
                            buffs: [{ buffId: 'buff_chr_0039_mimino_combo_skill_bombborn' }],
                            targets: { kind: 'inputTarget' },
                            source: { kind: 'source' },
                            inheritSourceSkillCastInfo: true,
                          },
                        },
                        next: 'dealDamage_2',
                      },
                    },
                    dataNodes: {
                      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'usp' } },
                      data_2: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_combo_skill_projhit01',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atk_scale: 0, usp: 10 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'applyBuff_3' } },
                ],
              },
            },
          ],
        },
        next: 'launchProjectile_2',
      },
      repeatEachTick_4: {
        action: {
          kind: 'repeatEachTick',
          parameters: {
            nativeTickIntervalV2: {
              executeEachFrame: false,
              intervalSeconds: 0.100000001490116,
              totalTickCount: 1,
              totalDurationSeconds: 0.0333333351,
            },
          },
          body: { $sequence: 'launchProjectile_3' },
        },
        next: null,
      },
      launchProjectile_6: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_combo',
            faction: 'good',
            recycleDelaySeconds: 0.133333340287209,
            targets: { kind: 'context', contextKey: 'smart_target' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'hit', skill: miminoChr_0039_mimino_combo_skillActionGraphCallback2 },
          ],
        },
        next: 'launchProjectile_2',
      },
      repeatEachTick_7: {
        action: {
          kind: 'repeatEachTick',
          parameters: {
            nativeTickIntervalV2: {
              executeEachFrame: false,
              intervalSeconds: 0.100000001490116,
              totalTickCount: 10,
              totalDurationSeconds: 0.9333334,
            },
          },
          body: { $sequence: 'launchProjectile_6' },
        },
        next: null,
      },
      reachSkillOperableBoundary_8: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_normal_skill'] },
        },
        next: null,
      },
      startTimeDilation_9: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'global',
            durationSeconds: { kind: 'constant', value: 0.633 },
            slot: 'unassigned',
            priority: 30,
            curve: { kind: 'named', key: 'ComboSkill' },
            finishByAction: false,
            ignoredTargets: [
              { kind: 'owner' },
              {
                kind: 'ownerSpawned',
                owner: { kind: 'owner' },
                objectType: 'abilityEntity',
                sameSourceSkillCast: false,
              },
            ],
          },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_combo_skill: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_combo_skillActionGraph,
  key: 'chr_0039_mimino_combo_skill',
  element: 'physical',
  blackboard: {
    atk_scale: [0.044, 0.049, 0.053, 0.058, 0.062, 0.067, 0.071, 0.076, 0.08, 0.086, 0.092, 0.1],
    atk_scale2: [0.444, 0.489, 0.533, 0.578, 0.622, 0.667, 0.711, 0.756, 0.8, 0.856, 0.922, 1],
    poise: 5,
    usp: 10,
  },
  timelineBlockFrames: 55,
  naturalDurationFrames: 219,
  exclusiveFrame: 54,
  offsetRecordFrame: 11,
  dontInterruptCombo: true,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 37, endFrame: 43, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 7, endFrame: 8, sequence: { $sequence: 'repeatEachTick_4' } },
    { startFrame: 8, endFrame: 36, sequence: { $sequence: 'repeatEachTick_7' } },
    { startFrame: 36, endFrame: 89, sequence: { $sequence: 'reachSkillOperableBoundary_8' } },
    { startFrame: 0, endFrame: 16, sequence: { $sequence: 'startTimeDilation_9' } },
  ],
  defaultTarget: 'enemy',
  smartTarget: 'trigger',
  cooldownFrames: [690, 690, 690, 690, 690, 690, 690, 690, 690, 660, 660, 630],
  skillType: 'comboSkill',
  levelSource: 'comboSkill',
  nativeSkillType: 'comboSkill',
};

const miminoChr_0039_mimino_ultimate_skillActionGraphCallback1 = {
  actionGraph: {
    main: {
      nodes: {
        dealDamage_1: {
          action: {
            kind: 'dealDamage',
            parameters: {
              attacker: 'actionSource',
              target: { kind: 'inputTarget' },
              damageType: 'physical',
              attackScale: { kind: 'valueNode', nodeId: 'data_1' },
              tags: ['ultimateSkill'],
              stagger: { kind: 'valueNode', nodeId: 'data_2' },
            },
          },
          next: null,
        },
      },
      dataNodes: {
        data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale2' } },
        data_2: { type: 'number', expression: { kind: 'blackboard', key: 'poise2' } },
      },
    },
    macros: {},
  },
  skillId: 'chr_0039_mimino_ult1_projhit',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 1,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  blackboard: { atk_scale2: 0, poise2: 0 },
  scheduledSequences: [{ startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_1' } }],
} as const;

export const miminoChr_0039_mimino_ultimate_skillActionGraph = {
  main: {
    nodes: {
      findTargets_2: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'owner' },
            query: {
              kind: 'limit',
              targets: {
                kind: 'enemyByTags',
                scope: 'global',
                reverse: true,
                tagQueryType: 'hasAll',
                tags: [],
              },
              count: 1,
            },
            saveToContextKey: 'MainTar',
          },
        },
        next: null,
      },
      createSpatialPointTargets_5: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'TelePos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'MainTar' },
          },
        },
        next: null,
      },
      createSpatialPointTargets_4: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'MovePos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'MainTar' },
          },
        },
        next: null,
      },
      ifElse_6: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'createSpatialPointTargets_4' },
          whenFalse: { $sequence: 'createSpatialPointTargets_5' },
        },
        next: null,
      },
      ifElse_7: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: null },
          whenFalse: { $sequence: 'findTargets_2' },
        },
        next: 'ifElse_6',
      },
      findTargets_8: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'distanceFilter',
              targets: { kind: 'mainTarget', owner: { kind: 'owner' } },
              center: { kind: 'source' },
              operator: 'lessOrEqual',
              threshold: { kind: 'constant', value: 15 },
              clampToXZ: false,
            },
            saveToContextKey: 'MainTar',
          },
        },
        next: 'ifElse_7',
      },
      findCharacterTeamTargets_9: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: { saveToContextKey: 'MainChar', selection: { kind: 'controlledOperator' } },
        },
        next: 'findTargets_8',
      },
      ifElse_12: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_3' },
          whenTrue: { $sequence: null },
          whenFalse: { $sequence: 'findTargets_2' },
        },
        next: null,
      },
      repeatEachTick_13: {
        action: {
          kind: 'repeatEachTick',
          parameters: {
            nativeTickIntervalV2: {
              executeEachFrame: false,
              intervalSeconds: 0.100000001490116,
              totalTickCount: 24,
              totalDurationSeconds: 2.33333349,
            },
          },
          body: { $sequence: 'ifElse_12' },
        },
        next: null,
      },
      launchProjectile_14: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_ult',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            targets: { kind: 'context', contextKey: 'MainTar' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'hit', skill: miminoChr_0039_mimino_ultimate_skillActionGraphCallback1 },
          ],
        },
        next: null,
      },
      launchProjectile_15: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 1,
              callbacks: [{ event: 'hit', triggerFrames: [1], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_ult',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            targets: { kind: 'context', contextKey: 'MainTar' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            { event: 'hit', skill: miminoChr_0039_mimino_ultimate_skillActionGraphCallback1 },
          ],
        },
        next: 'launchProjectile_14',
      },
      repeatEachTick_16: {
        action: {
          kind: 'repeatEachTick',
          parameters: {
            nativeTickIntervalV2: {
              executeEachFrame: false,
              intervalSeconds: 0.100000001490116,
              totalTickCount: 18,
              totalDurationSeconds: 1.73333347,
            },
          },
          body: { $sequence: 'launchProjectile_15' },
        },
        next: null,
      },
      findTargets_17: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'anti',
              owner: { kind: 'owner' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'tar',
          },
        },
        next: null,
      },
      applyPhysicalInfliction_18: {
        action: {
          kind: 'applyPhysicalInfliction',
          parameters: {
            type: 'airborne',
            source: { kind: 'owner' },
            target: { kind: 'inputTarget' },
            isExtra: false,
            duration: { kind: 'constant', value: 2.5 },
            height: { kind: 'constant', value: 2.5 },
            speedFactorMultiplier: 1,
            force: true,
            targetFilter: 'aliveOnly',
            returnWhen: 'always',
          },
        },
        next: null,
      },
      startTimeDilation_22: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'hitStop',
            attacker: { kind: 'source' },
            targets: { kind: 'inputTarget' },
            affectType: 'OnlyTarget',
            durationSeconds: { kind: 'constant', value: 0.2 },
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0,
                  value: 0.4,
                  inTangent: -4.16987,
                  outTangent: -4.16987,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 0.15,
                  value: 0.05,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 0.4844323,
                  value: 0.07220779,
                  inTangent: 0.1940728,
                  outTangent: 0.1940728,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 1,
                  value: 1,
                  inTangent: 3.032697,
                  outTangent: 3.032697,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
              ],
            },
          },
        },
        next: null,
      },
      startTimeDilation_21: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'hitStop',
            attacker: { kind: 'source' },
            targets: { kind: 'inputTarget' },
            affectType: 'Both',
            durationSeconds: { kind: 'constant', value: 0.2 },
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0,
                  value: 0.4,
                  inTangent: -4.16987,
                  outTangent: -4.16987,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 0.15,
                  value: 0.05,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 0.4844323,
                  value: 0.07220779,
                  inTangent: 0.1940728,
                  outTangent: 0.1940728,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
                {
                  time: 1,
                  value: 1,
                  inTangent: 3.032697,
                  outTangent: 3.032697,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0,
                },
              ],
            },
          },
        },
        next: null,
      },
      ifElse_23: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_5' },
          whenTrue: { $sequence: 'startTimeDilation_21' },
          whenFalse: { $sequence: 'startTimeDilation_22' },
        },
        next: null,
      },
      dealDamage_24: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'physical',
            attackScale: { kind: 'valueNode', nodeId: 'data_6' },
            tags: ['ultimateSkill', 'canBreakWeakness'],
            stagger: { kind: 'valueNode', nodeId: 'data_7' },
          },
        },
        next: 'ifElse_23',
      },
      applyBuff_25: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_ultimate_skill_vulnerable_physical',
                copiedBlackboardAssignments: {
                  duration: 'duration',
                  vulnerable_physical: 'vulnerable_physical',
                  will_up: 'will_up',
                  will_max: 'will_max',
                },
              },
            ],
            targets: { kind: 'context', key: 'tar' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: 'dealDamage_24',
      },
      repeatEachTick_26: {
        action: {
          kind: 'repeatEachTick',
          parameters: {
            nativeChanneling: {
              catchUpMissedTicks: false,
              target: { kind: 'context', key: 'tar' },
              executeEachFrame: true,
              triggerIntervalSeconds: 0.033,
              maxCountPerTarget: 1,
              targetTriggerIntervalSeconds: 0.033,
            },
          },
          body: { $sequence: 'applyPhysicalInfliction_18' },
        },
        next: 'applyBuff_25',
      },
      hideUi_27: { action: { kind: 'hideUi', parameters: { onlyBlockInput: false } }, next: null },
      startUltimateTimeDilation_28: {
        action: {
          kind: 'startUltimateTimeDilation',
          parameters: {
            priority: 100,
            targetScale: { kind: 'constant', value: 0 },
            ignoredTargets: [],
          },
        },
        next: null,
      },
      startTimeDilation_29: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 3 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: { kind: 'named', key: 'RESETto1' },
            finishByAction: false,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
      reachSkillOperableBoundary_30: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0039_mimino_normal_skill', 'chr_0039_mimino_combo_skill'] },
        },
        next: null,
      },
      applyBuff_31: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_damage_immune_ult_skill' }],
            targets: { kind: 'owner' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: { kind: 'checkMainCharacter', target: { kind: 'owner' } },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'MainTar' },
          containsHittableTarget: false,
          excludeDeadEntity: true,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_3: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'MainTar' },
          containsHittableTarget: false,
          excludeDeadEntity: true,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_4: { type: 'number', expression: { kind: 'blackboard', key: 'trigger', fallback: 0 } },
      data_5: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_4' },
          operator: 'lessOrEqual',
          right: { kind: 'constant', value: 0 },
        },
      },
      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      data_7: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_ultimate_skill: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_ultimate_skillActionGraph,
  key: 'chr_0039_mimino_ultimate_skill',
  element: 'physical',
  blackboard: {
    atk_scale: [1.07, 1.17, 1.28, 1.39, 1.49, 1.6, 1.71, 1.81, 1.92, 2.05, 2.21, 2.4],
    atk_scale2: [0.133, 0.147, 0.16, 0.173, 0.187, 0.2, 0.213, 0.227, 0.24, 0.257, 0.277, 0.3],
    duration: 12,
    poise: 15,
    poise2: 0,
    trigger: 0,
    vulnerable_physical: [0.07, 0.07, 0.07, 0.08, 0.08, 0.08, 0.09, 0.09, 0.09, 0.095, 0.095, 0.1],
    will_max: 0.12,
    will_up: 0.0002,
  },
  timelineBlockFrames: 147,
  naturalDurationFrames: 413,
  exclusiveFrame: 146,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 1, endFrame: 6, sequence: { $sequence: 'findCharacterTeamTargets_9' } },
    { startFrame: 63, endFrame: 133, sequence: { $sequence: 'repeatEachTick_13' } },
    { startFrame: 81, endFrame: 133, sequence: { $sequence: 'repeatEachTick_16' } },
    { startFrame: 60, endFrame: 61, sequence: { $sequence: 'findTargets_17' } },
    { startFrame: 62, endFrame: 63, sequence: { $sequence: 'repeatEachTick_26' } },
    { startFrame: 0, endFrame: 60, sequence: { $sequence: 'hideUi_27' } },
    { startFrame: 0, endFrame: 60, sequence: { $sequence: 'startUltimateTimeDilation_28' } },
    { startFrame: 0, endFrame: 60, sequence: { $sequence: 'startTimeDilation_29' } },
    { startFrame: 146, endFrame: 180, sequence: { $sequence: 'reachSkillOperableBoundary_30' } },
    { startFrame: 0, endFrame: 146, sequence: { $sequence: 'applyBuff_31' } },
  ],
  defaultTarget: 'enemy',
  cooldownFrames: 600,
  costs: [{ resource: 'ultimateEnergy', value: 130 }],
  skillType: 'ultimate',
  levelSource: 'ultimate',
  nativeSkillType: 'ultimateSkill',
};

export const miminoCommon_character_perfect_dodgeActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoCommon_character_perfect_dodge: SkillDefinition = {
  actionGraph: miminoCommon_character_perfect_dodgeActionGraph,
  key: 'common_character_perfect_dodge',
  blackboard: {},
  timelineBlockFrames: 16,
  naturalDurationFrames: 15,
  exclusiveFrame: 15,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [],
  defaultTarget: 'enemy',
  skillType: 'dodge',
  nativeSkillType: 'dodge',
};

export const miminoChr_0039_mimino_plunging_attack_startActionGraph = {
  main: {
    nodes: {
      startTimeDilation_1: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 99 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: {
              kind: 'inline',
              keys: [
                {
                  time: 0,
                  value: 1.5,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0,
                  outWeight: 0.333333343,
                },
                {
                  time: 1,
                  value: 1.5,
                  inTangent: 0,
                  outTangent: 0,
                  weightedMode: 0,
                  inWeight: 0.333333343,
                  outWeight: 0,
                },
              ],
            },
            finishByAction: true,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const miminoChr_0039_mimino_plunging_attack_start: SkillDefinition = {
  actionGraph: miminoChr_0039_mimino_plunging_attack_startActionGraph,
  key: 'chr_0039_mimino_plunging_attack_start',
  element: 'physical',
  blackboard: {},
  timelineBlockFrames: 1501,
  naturalDurationFrames: 1500,
  exclusiveFrame: 1500,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 14, endFrame: 1500, sequence: { $sequence: 'startTimeDilation_1' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'plungingAttack',
  nativeSkillType: 'attack',
  levelSource: 'basicAttack',
};

const miminoComboCondition1ActionGraph = {
  main: {
    nodes: {
      checkCondition_1: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_1' } },
        },
        next: null,
      },
      checkCondition_2: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
        },
        next: 'checkCondition_1',
      },
      checkCondition_3: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
        },
        next: 'checkCondition_2',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'targetObjectTypeMatch',
          target: { kind: 'context', key: 'trigger' },
          objectTypes: ['enemy'],
        },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'buffIdStackCompare',
          target: { kind: 'context', key: 'trigger' },
          compareZeroWhenTargetMissing: true,
          operator: 'greaterOrEqual',
          value: { kind: 'constant', value: 1 },
          buffIds: ['buff_chr_0039_mimino_normal_skill_frozen'],
        },
      },
      data_3: {
        type: 'boolean',
        expression: { kind: 'eventPhysicalInflictionTypeIn', types: ['airborne', 'knockDown'] },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoComboCondition1: ComboSkillConditionDefinition = {
  key: 'native-combo:0',
  skillKey: 'chr_0039_mimino_combo_skill',
  event: 'afterTakePhysicalInfliction',
  immediately: false,
  initialValues: null,
  sequence: { $sequence: 'checkCondition_3' },
  actionGraph: miminoComboCondition1ActionGraph,
};

const miminoComboCondition2ActionGraph = {
  main: {
    nodes: {
      checkCondition_1: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_1' } },
        },
        next: null,
      },
      checkCondition_2: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
        },
        next: 'checkCondition_1',
      },
      checkCondition_3: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
        },
        next: 'checkCondition_2',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'targetObjectTypeMatch',
          target: { kind: 'context', key: 'trigger' },
          objectTypes: ['enemy'],
        },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'buffIdStackCompare',
          target: { kind: 'context', key: 'trigger' },
          compareZeroWhenTargetMissing: true,
          operator: 'greaterOrEqual',
          value: { kind: 'constant', value: 1 },
          buffIds: ['buff_chr_0039_mimino_normal_skill_frozen'],
        },
      },
      data_3: {
        type: 'boolean',
        expression: {
          kind: 'eventBuffTagsMatch',
          match: 'hasAny',
          buffTags: [
            'Skill/Character/Common/SpellStatus/Frozen',
            'Skill/Character/Common/Affixes/static',
            'Status/Immobilized/Frozen',
          ],
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoComboCondition2: ComboSkillConditionDefinition = {
  key: 'native-combo:1',
  skillKey: 'chr_0039_mimino_combo_skill',
  event: 'addedBuff',
  immediately: false,
  initialValues: null,
  sequence: { $sequence: 'checkCondition_3' },
  actionGraph: miminoComboCondition2ActionGraph,
};

const miminoBuff1ActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff1: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 0,
  durationSeconds: 1,
  triggerIntervalSeconds: 0,
  waitFirstTriggerInterval: true,
  maxTriggerCount: 0,
  presentation: {
    icon: 'endaxis:icons/icon_battle_eny_resist_inflict',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.enhancedPortableDefender',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {},
  attributeModifiers: [],
  actionGraph: miminoBuff1ActionGraph,
};

const miminoBuff2ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_physical_no_guard' }],
            targets: { kind: 'context', key: 'tar' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      findTargets_2: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'ally',
              owner: { kind: 'owner' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'tar',
          },
        },
        next: 'applyBuff_1',
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff2: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 0,
  durationSeconds: 1,
  triggerIntervalSeconds: 0,
  waitFirstTriggerInterval: true,
  maxTriggerCount: 0,
  presentation: {
    icon: 'endaxis:icons/icon_battle_eny_resist_inflict',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
  },
  applyTags: [],
  extendTags: [],
  blackboard: { duration: 2 },
  attributeModifiers: [],
  lifecycleSequences: { start: [{ $sequence: 'findTargets_2' }] },
  actionGraph: miminoBuff2ActionGraph,
};

const miminoBuff3ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_enhance_physical',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: 999 },
                  rate: { kind: 'valueNode', nodeId: 'data_1' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_physical_enhance_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_2: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_shelter',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: 999 },
                  rate: { kind: 'valueNode', nodeId: 'data_2' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_shelter_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_3: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skill_Aura_linger',
                copiedBlackboardAssignments: { delaytime: 'delaytime', aura_power: 'aura_power' },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      applyBuff_4: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_shelter',
                blackboardAssignments: {
                  duration: { kind: 'valueNode', nodeId: 'data_3' },
                  rate: { kind: 'valueNode', nodeId: 'data_2' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_shelter_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: 'applyBuff_3',
      },
      applyBuff_5: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_enhance_physical',
                blackboardAssignments: {
                  duration: { kind: 'valueNode', nodeId: 'data_3' },
                  rate: { kind: 'valueNode', nodeId: 'data_1' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_physical_enhance_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: 'applyBuff_4',
      },
      finishBuffsById_6: {
        action: {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'owner' },
            buffSource: { kind: 'source' },
            finishSource: { kind: 'source' },
            buffIds: [
              'buff_common_affixes_enhance_physical',
              'buff_common_affixes_shelter',
              'buff_chr_0039_mimino_normal_skill_Aura_linger',
            ],
            reason: 'other',
          },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'physical_enhance' } },
      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'Shelter_scale' } },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'delaytime' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff3: SkillBuffDefinition = {
  stackingType: 'highPriority',
  stackingKey: 'mimino_bomb_aura',
  priority: 0,
  maxStackCount: 0,
  triggerIntervalSeconds: { blackboardKey: 'trigger_heal' },
  waitFirstTriggerInterval: false,
  maxTriggerCount: -1,
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_shelter',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    showInSquadIcon: true,
    nameKey: 'effects.name.tempDefZone',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {
    aura_power: 0,
    delaytime: 0.5,
    physical_enhance: 0.05,
    Shelter_scale: 0.5,
    trigger_heal: 0.25,
  },
  attributeModifiers: [],
  lifecycleSequences: {
    enable: [{ $sequence: 'finishBuffsById_6' }],
    duringEnable: [{ $sequence: 'applyBuff_1' }, { $sequence: 'applyBuff_2' }],
    finish: [{ $sequence: 'applyBuff_5' }],
  },
  actionGraph: miminoBuff3ActionGraph,
};

const miminoBuff4ActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff4: SkillBuffDefinition = {
  stackingType: 'highPriority',
  stackingKey: 'mimino_bomb_aura',
  priority: { blackboardKey: 'aura_power' },
  maxStackCount: 0,
  durationSeconds: { blackboardKey: 'delaytime' },
  triggerIntervalSeconds: { blackboardKey: 'trigger_heal' },
  waitFirstTriggerInterval: false,
  maxTriggerCount: -1,
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_shelter',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    showInSquadIcon: true,
    nameKey: 'effects.name.expertiseHoning',
  },
  applyTags: [],
  extendTags: [],
  blackboard: { aura_power: 0, delaytime: 0.5, trigger_heal: 0.1 },
  attributeModifiers: [],
  actionGraph: miminoBuff4ActionGraph,
};

const miminoBuff5ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_enhance_physical',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: 999 },
                  rate: { kind: 'valueNode', nodeId: 'data_1' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_physical_enhance_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_2: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_shelter',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: 999 },
                  rate: { kind: 'valueNode', nodeId: 'data_2' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_shelter_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      applyBuff_3: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_normal_skill_Aura_linger',
                copiedBlackboardAssignments: { delaytime: 'delaytime', aura_power: 'aura_power' },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      applyBuff_4: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_shelter',
                blackboardAssignments: {
                  duration: { kind: 'valueNode', nodeId: 'data_3' },
                  rate: { kind: 'valueNode', nodeId: 'data_2' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_shelter_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: 'applyBuff_3',
      },
      applyBuff_5: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_enhance_physical',
                blackboardAssignments: {
                  duration: { kind: 'valueNode', nodeId: 'data_3' },
                  rate: { kind: 'valueNode', nodeId: 'data_1' },
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff_chr_0039_mimino_normal_skill_physical_enhance_child_vfx',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: 'applyBuff_4',
      },
      finishBuffsById_6: {
        action: {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'owner' },
            buffSource: { kind: 'source' },
            finishSource: { kind: 'source' },
            buffIds: [
              'buff_common_affixes_enhance_physical',
              'buff_common_affixes_shelter',
              'buff_chr_0039_mimino_normal_skill_Aura_linger',
            ],
            reason: 'other',
          },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'physical_enhance2' } },
      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'Shelter_scale2' } },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'delaytime' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff5: SkillBuffDefinition = {
  stackingType: 'highPriority',
  stackingKey: 'mimino_bomb_aura',
  priority: 1,
  maxStackCount: 0,
  triggerIntervalSeconds: { blackboardKey: 'trigger_heal' },
  waitFirstTriggerInterval: false,
  maxTriggerCount: -1,
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_shelter',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    showInSquadIcon: true,
    nameKey: 'effects.name.armedDefZone',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {
    aura_power: 1,
    delaytime: 0.5,
    physical_enhance2: 0.05,
    Shelter_scale2: 0.5,
    trigger_heal: 0.25,
  },
  attributeModifiers: [],
  lifecycleSequences: {
    enable: [{ $sequence: 'finishBuffsById_6' }],
    duringEnable: [{ $sequence: 'applyBuff_1' }, { $sequence: 'applyBuff_2' }],
    finish: [{ $sequence: 'applyBuff_5' }],
  },
  actionGraph: miminoBuff5ActionGraph,
};

const miminoBuff6ActionGraph = {
  main: {
    nodes: {
      changeSkillSlot_1: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skillcombo',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'specificTime',
            durationSeconds: { kind: 'constant', value: 20 },
          },
        },
        next: null,
      },
      finishCurrentBuff_9: {
        action: {
          kind: 'finishCurrentBuff',
          parameters: { reason: 'other', finishSource: 'actionSource' },
        },
        next: null,
      },
      ifElse_10: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: null },
          whenFalse: { $sequence: 'finishCurrentBuff_9' },
        },
        next: null,
      },
      findOwnerSpawnedAbilityEntities_11: {
        action: {
          kind: 'findOwnerSpawnedAbilityEntities',
          parameters: {
            saveToContextKey: 'bomb',
            tagFilters: [
              { queryType: 'hasAny', tags: ['Skill/Character/chr_0039_mimino/crazybomb'] },
            ],
            owner: { kind: 'source' },
          },
        },
        next: 'ifElse_10',
      },
      changeSkillSlot_3: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skill',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'infinite',
          },
        },
        next: null,
      },
      finishOwner_4: {
        action: { kind: 'finishOwner', parameters: { targets: { kind: 'context', key: 'bomb' } } },
        next: null,
      },
      findOwnerSpawnedAbilityEntities_5: {
        action: {
          kind: 'findOwnerSpawnedAbilityEntities',
          parameters: {
            saveToContextKey: 'bomb',
            tagFilters: [
              { queryType: 'hasAny', tags: ['Skill/Character/chr_0039_mimino/crazybomb'] },
            ],
            owner: { kind: 'source' },
          },
        },
        next: 'finishOwner_4',
      },
      ifElse_6: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'changeSkillSlot_3' },
          whenFalse: { $sequence: null },
        },
        next: 'findOwnerSpawnedAbilityEntities_5',
      },
      findTargets_7: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'owner' },
            query: {
              kind: 'enemyByTags',
              scope: 'global',
              reverse: true,
              tagQueryType: 'hasAll',
              tags: [],
            },
            saveToContextKey: 'tar',
            continuousIntervalSeconds: 0.0333333351,
          },
        },
        next: 'ifElse_6',
      },
      changeSkillSlot_15: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skill',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'infinite',
          },
        },
        next: 'finishCurrentBuff_9',
      },
      spawnAbilityEntity_17: {
        action: {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'bomb' },
            abilityEntityId: 'abilityentity_chr_0039_mimino_normal_skill_bomb02',
            childSkillId: 'chr_0039_mimino_normal_skill_abilityrange02',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
            target: { kind: 'context', key: 'bomb' },
          },
        },
        next: 'changeSkillSlot_15',
      },
      findOwnerSpawnedAbilityEntities_18: {
        action: {
          kind: 'findOwnerSpawnedAbilityEntities',
          parameters: {
            saveToContextKey: 'bomb',
            tagFilters: [
              { queryType: 'hasAny', tags: ['Skill/Character/chr_0039_mimino/crazybomb'] },
            ],
            owner: { kind: 'source' },
          },
        },
        next: 'spawnAbilityEntity_17',
      },
      checkCondition_19: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_3' } },
        },
        next: 'findOwnerSpawnedAbilityEntities_18',
      },
      findTargets_20: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'owner' },
            query: {
              kind: 'enemyByTags',
              scope: 'global',
              reverse: true,
              tagQueryType: 'hasAll',
              tags: [],
            },
            saveToContextKey: 'tar',
            continuousIntervalSeconds: 0.0333333351,
          },
        },
        next: 'checkCondition_19',
      },
      changeSkillSlot_23: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skill',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'infinite',
          },
        },
        next: 'findOwnerSpawnedAbilityEntities_5',
      },
      findTargets_24: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'owner' },
            query: {
              kind: 'enemyByTags',
              scope: 'global',
              reverse: true,
              tagQueryType: 'hasAll',
              tags: [],
            },
            saveToContextKey: 'tar',
            continuousIntervalSeconds: 0.0333333351,
          },
        },
        next: 'changeSkillSlot_23',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'bomb' },
          containsHittableTarget: false,
          excludeDeadEntity: true,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'source' },
          containsHittableTarget: false,
          excludeDeadEntity: true,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_3: {
        type: 'boolean',
        expression: {
          kind: 'eventBuffIdMatch',
          buffIds: ['buff_chr_0039_mimino_combo_skill_bombborn'],
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff6: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  ignoreTagImmune: true,
  durationSeconds: 20,
  triggerIntervalSeconds: 0.1,
  waitFirstTriggerInterval: true,
  maxTriggerCount: -1,
  presentation: {
    icon: 'endaxis:icons/icon_battle_buff_mimino_bomb_countdown',
    showInHeadBarCommon: true,
    nameKey: 'effects.name.portableDefender',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {
    atk_scale: 0,
    atk_scale2: 0,
    delaytime: 0,
    duration: 2,
    physical_enhance: 0,
    physical_enhance2: 0,
    poise: 0,
    poise2: 0,
    Shelter_scale: 0,
    Shelter_scale2: 0,
  },
  attributeModifiers: [],
  lifecycleSequences: {
    start: [{ $sequence: 'changeSkillSlot_1' }],
    trigger: [{ $sequence: 'findOwnerSpawnedAbilityEntities_11' }],
    finish: [{ $sequence: 'findTargets_7' }],
    release: [{ $sequence: 'findOwnerSpawnedAbilityEntities_5' }],
  },
  abilityEventResponses: [
    { event: 'addedBuff', priority: 0, sequence: { $sequence: 'findTargets_20' } },
    { event: 'ownerDead', priority: 0, sequence: { $sequence: 'findTargets_24' } },
  ],
  actionGraph: miminoBuff6ActionGraph,
};

const miminoBuff7ActionGraph = {
  main: {
    nodes: {
      changeSkillSlot_1: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skill',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'infinite',
          },
        },
        next: null,
      },
      changeSkillSlot_2: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skillcombo',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'specificTime',
            durationSeconds: { kind: 'constant', value: 20 },
          },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff7: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  ignoreTagImmune: true,
  durationSeconds: 20,
  triggerIntervalSeconds: 0,
  waitFirstTriggerInterval: true,
  maxTriggerCount: -1,
  presentation: {
    visible: true,
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.zonePurging',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {},
  attributeModifiers: [],
  lifecycleSequences: {
    start: [{ $sequence: 'changeSkillSlot_2' }],
    finish: [{ $sequence: 'changeSkillSlot_1' }],
  },
  actionGraph: miminoBuff7ActionGraph,
};

const miminoBuff8ActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff8: SkillBuffDefinition = {
  stackingType: 'unlimited',
  priority: { blackboardKey: 'rate' },
  maxStackCount: 0,
  durationSeconds: { blackboardKey: 'duration' },
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_physical_enhance',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.ampBonus:physical',
  },
  applyTags: [],
  extendTags: [],
  blackboard: { duration: 0, rate: 0.2 },
  attributeModifiers: [],
  actionGraph: miminoBuff8ActionGraph,
};

const miminoBuff9ActionGraph = {
  main: {
    nodes: {
      copyContextTargets_3: {
        action: {
          kind: 'copyContextTargets',
          parameters: {
            source: { kind: 'source' },
            saveToContextKey: 'tarPos',
            convertEntitiesToPositions: true,
          },
        },
        next: null,
      },
      createSpatialPointTargets_2: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'tarPos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'owner' },
          },
        },
        next: null,
      },
      ifElse_4: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'createSpatialPointTargets_2' },
          whenFalse: { $sequence: 'copyContextTargets_3' },
        },
        next: null,
      },
      launchProjectile_5: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 14,
              callbacks: [
                { event: 'block', triggerFrames: [14] },
                { event: 'hit', triggerFrames: [8], hitKind: 'collisionOrBlock' },
              ],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0039_mimino_normal_skill',
            source: 'actionOwner',
            faction: 'good',
            recycleDelaySeconds: 4,
            targets: { kind: 'context', contextKey: 'tarPos' },
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [
            {
              event: 'block',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      aura_1: {
                        action: {
                          kind: 'aura',
                          parameters: {
                            targets: { kind: 'characterTeam', excludeOwner: false },
                            source: { kind: 'source' },
                            inheritSourceSkillCastInfo: true,
                            buffs: [
                              {
                                buffId: 'buff_chr_0039_mimino_normal_skill_Aura',
                                blackboardAssignments: {
                                  physical_enhance: { kind: 'valueNode', nodeId: 'data_1' },
                                  Shelter_scale: { kind: 'valueNode', nodeId: 'data_2' },
                                  delaytime: { kind: 'valueNode', nodeId: 'data_3' },
                                },
                                stringBlackboardAssignments: {},
                              },
                            ],
                          },
                          onEnter: { $sequence: null },
                          onExit: { $sequence: null },
                        },
                        next: null,
                      },
                      jumpTimeline_3: {
                        action: {
                          kind: 'jumpTimeline',
                          parameters: { destinationFrame: 89 },
                          condition: { kind: 'conditionNode', nodeId: 'data_4' },
                        },
                        next: null,
                      },
                      finishOwner_4: {
                        action: { kind: 'finishOwner', parameters: { targets: { kind: 'owner' } } },
                        next: null,
                      },
                      dealDamage_5: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'context', key: 'tar' },
                            damageType: 'physical',
                            attackScale: { kind: 'valueNode', nodeId: 'data_5' },
                            tags: ['normalSkill', 'canBreakWeakness'],
                            stagger: { kind: 'valueNode', nodeId: 'data_6' },
                          },
                        },
                        next: null,
                      },
                      applyBuff_6: {
                        action: {
                          kind: 'applyBuff',
                          parameters: {
                            buffs: [{ buffId: 'buff_physical_no_guard' }],
                            targets: { kind: 'context', key: 'tar' },
                            source: { kind: 'source' },
                            inheritSourceSkillCastInfo: true,
                          },
                        },
                        next: 'dealDamage_5',
                      },
                      findTargets_7: {
                        action: {
                          kind: 'findTargets',
                          parameters: {
                            owner: { kind: 'owner' },
                            query: {
                              kind: 'factionHitBox',
                              factionTarget: 'anti',
                              owner: { kind: 'owner' },
                              checkAlive: true,
                              containsUnmarkable: false,
                              replacePartsWithMainBodies: false,
                            },
                            saveToContextKey: 'tar',
                          },
                        },
                        next: 'applyBuff_6',
                      },
                      copyContextTargets_8: {
                        action: {
                          kind: 'copyContextTargets',
                          parameters: {
                            source: { kind: 'owner' },
                            saveToContextKey: 'pos',
                            convertEntitiesToPositions: true,
                          },
                        },
                        next: 'findTargets_7',
                      },
                      startTimeDilation_9: {
                        action: {
                          kind: 'startTimeDilation',
                          parameters: {
                            scope: 'entity',
                            durationSeconds: { kind: 'constant', value: 99 },
                            slot: 'TimeDilation/Layer/Entity/HitStop',
                            priority: 10,
                            curve: {
                              kind: 'inline',
                              keys: [
                                {
                                  time: 0,
                                  value: 2,
                                  inTangent: 0,
                                  outTangent: 0,
                                  weightedMode: 0,
                                  inWeight: 0,
                                  outWeight: 0.333333343,
                                },
                                {
                                  time: 1,
                                  value: 2,
                                  inTangent: 0,
                                  outTangent: 0,
                                  weightedMode: 0,
                                  inWeight: 0.333333343,
                                  outWeight: 0,
                                },
                              ],
                            },
                            finishByAction: true,
                            targets: [{ kind: 'owner' }],
                          },
                        },
                        next: null,
                      },
                    },
                    dataNodes: {
                      data_1: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'physical_enhance' },
                      },
                      data_2: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'Shelter_scale' },
                      },
                      data_3: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'delaytime' },
                      },
                      data_4: {
                        type: 'boolean',
                        expression: {
                          kind: 'healthCompare',
                          target: { kind: 'inputTarget' },
                          valueType: 'ratio',
                          operator: 'lessOrEqual',
                          value: { kind: 'constant', value: 0 },
                        },
                      },
                      data_5: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_normal_skill_abilityrange01',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 120,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: {
                  atk_scale: 2.85,
                  delaytime: 0,
                  physical_enhance: 0,
                  poise: 0,
                  Shelter_scale: 0,
                },
                scheduledSequences: [
                  { startFrame: 30, endFrame: 120, sequence: { $sequence: 'aura_1' } },
                  { startFrame: 0, endFrame: 30, sequence: { $sequence: 'jumpTimeline_3' } },
                  { startFrame: 118, endFrame: 118, sequence: { $sequence: 'finishOwner_4' } },
                  { startFrame: 30, endFrame: 31, sequence: { $sequence: 'copyContextTargets_8' } },
                  { startFrame: 0, endFrame: 30, sequence: { $sequence: 'startTimeDilation_9' } },
                ],
              },
            },
            {
              event: 'hit',
              skill: {
                actionGraph: {
                  main: {
                    nodes: {
                      applyBuff_1: {
                        action: {
                          kind: 'applyBuff',
                          parameters: {
                            buffs: [
                              {
                                buffId: 'buff_chr_0039_mimino_normal_skill_frozen',
                                copiedBlackboardAssignments: {
                                  atk_scale: 'atk_scale',
                                  atk_scale2: 'atk_scale2',
                                  poise: 'poise',
                                  poise2: 'poise2',
                                  Shelter_scale: 'Shelter_scale',
                                  Shelter_scale2: 'Shelter_scale2',
                                  physical_enhance: 'physical_enhance',
                                  physical_enhance2: 'physical_enhance2',
                                  delaytime: 'delaytime',
                                },
                              },
                            ],
                            targets: { kind: 'inputTarget' },
                            source: { kind: 'source' },
                            inheritSourceSkillCastInfo: true,
                          },
                        },
                        next: null,
                      },
                      findTargets_2: {
                        action: {
                          kind: 'findTargets',
                          parameters: {
                            owner: { kind: 'owner' },
                            center: { kind: 'inputTarget' },
                            query: {
                              kind: 'limit',
                              targets: {
                                kind: 'factionHitBox',
                                factionTarget: 'anti',
                                owner: { kind: 'owner' },
                                checkAlive: true,
                                containsUnmarkable: false,
                                replacePartsWithMainBodies: false,
                              },
                              count: 1,
                            },
                            saveToContextKey: 'tar',
                          },
                        },
                        next: 'applyBuff_1',
                      },
                      spawnAbilityEntity_3: {
                        action: {
                          kind: 'spawnAbilityEntity',
                          parameters: {
                            bornAt: { kind: 'inputTarget' },
                            abilityEntityId: 'abilityentity_chr_0039_mimino_normal_skill_bomb01',
                            childSkillId: 'chr_0039_mimino_normal_skill_abilityrange_start',
                            source: { kind: 'source' },
                            inheritActionBlackboard: true,
                            dieWhenSourceDies: true,
                            dieWhenTargetDies: true,
                            target: { kind: 'inputTarget' },
                          },
                        },
                        next: null,
                      },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0039_mimino_normal_skill_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: {
                  atk_scale: 0,
                  atk_scale2: 2,
                  delaytime: 0,
                  physical_enhance: 0,
                  physical_enhance2: 0,
                  poise: 30,
                  poise2: 0,
                  Shelter_scale: 0,
                  Shelter_scale2: 0,
                },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'findTargets_2' } },
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'spawnAbilityEntity_3' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      checkCondition_6: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_2' } },
        },
        next: 'launchProjectile_5',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: { kind: 'targetsEqual', first: { kind: 'source' }, second: { kind: 'owner' } },
      },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'entityTagMatch',
          target: { kind: 'owner' },
          tagQueryType: 'exceptAny',
          tags: [
            'Status/Immobilized',
            'Status/InCommonInteraction',
            'GameplayState/Interacting/BambooRaft/OnBoat',
            'Status/Ability/Skill/CantCastAnySkill',
            'GameplayState/Interacting/Bomb/Create',
            'Status/InCommonInteractionCanMove',
            'Status/Silence',
            'Status/DisableNormalSkill',
          ],
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff9: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  applyTags: [],
  extendTags: [],
  blackboard: {
    atk_scale: 0,
    atk_scale2: 0,
    count: 0,
    delaytime: 0,
    physical_enhance: 0,
    physical_enhance2: 0,
    poise: 0,
    poise2: 0,
    Shelter_scale: 0,
    Shelter_scale2: 0,
  },
  attributeModifiers: [],
  lifecycleSequences: {
    start: [{ $sequence: 'ifElse_4' }],
    finish: [{ $sequence: 'checkCondition_6' }],
  },
  actionGraph: miminoBuff9ActionGraph,
};

const miminoBuff10ActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff10: SkillBuffDefinition = {
  stackingType: 'highPriority',
  priority: { blackboardKey: 'rate' },
  maxStackCount: 0,
  durationSeconds: { blackboardKey: 'duration' },
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_shelter',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.protection',
  },
  applyTags: [],
  extendTags: [],
  blackboard: { duration: 0, rate: -0.2 },
  attributeModifiers: [],
  actionGraph: miminoBuff10ActionGraph,
};

const miminoBuff11ActionGraph = {
  main: {
    nodes: {
      changeSkillSlot_1: {
        action: {
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: 'battleSkill',
            targetSkillKey: 'chr_0039_mimino_normal_skill',
            inheritOriginSkillCooldownProgress: false,
            lifetime: 'infinite',
          },
        },
        next: null,
      },
      finishOwner_2: {
        action: { kind: 'finishOwner', parameters: { targets: { kind: 'context', key: 'bomb' } } },
        next: 'changeSkillSlot_1',
      },
      finishBuffsById_3: {
        action: {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'context', key: 'tar' },
            finishSource: { kind: 'source' },
            buffIds: ['buff_chr_0039_mimino_normal_skill_frozen'],
            reason: 'other',
          },
        },
        next: 'finishOwner_2',
      },
      spawnAbilityEntity_4: {
        action: {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'bombint' },
            abilityEntityId: 'abilityentity_chr_0039_mimino_normal_skill_bomb02',
            childSkillId: 'chr_0039_mimino_normal_skill_abilityrange01combo',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
            target: { kind: 'context', key: 'tar' },
          },
        },
        next: 'finishBuffsById_3',
      },
      createSpatialPointTargets_5: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'bombint',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'bomb' },
          },
        },
        next: 'spawnAbilityEntity_4',
      },
      findOwnerSpawnedAbilityEntities_6: {
        action: {
          kind: 'findOwnerSpawnedAbilityEntities',
          parameters: {
            saveToContextKey: 'bomb',
            tagFilters: [
              { queryType: 'hasAny', tags: ['Skill/Character/chr_0039_mimino/crazybomb'] },
            ],
            owner: { kind: 'source' },
          },
        },
        next: 'createSpatialPointTargets_5',
      },
      findTargets_8: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            query: {
              kind: 'distanceFilter',
              targets: {
                kind: 'buffFilter',
                targets: {
                  kind: 'enemyByTags',
                  scope: 'global',
                  reverse: true,
                  tagQueryType: 'hasAll',
                  tags: [],
                },
                requireBuff: true,
                query: { kind: 'id', buffIds: ['buff_chr_0039_mimino_normal_skill_frozen'] },
              },
              center: { kind: 'source' },
              operator: 'lessOrEqual',
              threshold: { kind: 'constant', value: 15 },
              clampToXZ: false,
            },
            saveToContextKey: 'tar',
            continuousIntervalSeconds: 0.0333333351,
          },
        },
        next: 'findOwnerSpawnedAbilityEntities_6',
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff11: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  durationSeconds: 1,
  triggerIntervalSeconds: 0,
  waitFirstTriggerInterval: true,
  maxTriggerCount: 0,
  presentation: {
    icon: 'endaxis:icons/icon_battle_eny_resist_inflict',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.zonePurging',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {
    atk_scale: 0.7,
    delaytime: 0,
    duration: 2,
    physical_enhance: 0,
    poise: 1,
    Shelter_scale: 0,
  },
  attributeModifiers: [],
  lifecycleSequences: { start: [{ $sequence: 'findTargets_8' }] },
  actionGraph: miminoBuff11ActionGraph,
};

const miminoBuff12ActionGraph = {
  main: {
    nodes: {
      modifyActionValue_3: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'final_final_vulnerable',
            operation: 'assign',
            value: { kind: 'valueNode', nodeId: 'data_1' },
          },
        },
        next: null,
      },
      modifyActionValue_2: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'final_final_vulnerable',
            operation: 'assign',
            value: { kind: 'valueNode', nodeId: 'data_2' },
          },
        },
        next: null,
      },
      applyBuff_4: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0039_mimino_ultimate_skill_vulnerable_physical_kid',
                copiedBlackboardAssignments: {
                  duration: 'duration',
                  rate: 'final_final_vulnerable',
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      calculateActionValue_5: {
        action: {
          kind: 'calculateActionValue',
          parameters: {
            key: 'final_final_vulnerable',
            operation: 'add',
            left: { kind: 'valueNode', nodeId: 'data_3' },
            right: { kind: 'valueNode', nodeId: 'data_4' },
          },
        },
        next: 'applyBuff_4',
      },
      ifElse_6: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_7' },
          whenTrue: { $sequence: 'modifyActionValue_2' },
          whenFalse: { $sequence: 'modifyActionValue_3' },
        },
        next: 'calculateActionValue_5',
      },
      storeSourceAttributeValue_7: {
        action: {
          kind: 'storeSourceAttributeValue',
          parameters: {
            target: { kind: 'source' },
            attribute: { kind: 'secondary' },
            stage: 'finalNonConverted',
            useFloor: false,
            divisor: { kind: 'constant', value: 1 },
            multiplier: { kind: 'valueNode', nodeId: 'data_8' },
            base: { kind: 'constant', value: 0 },
            targetKey: 'final_vulnerable',
          },
        },
        next: 'ifElse_6',
      },
    },
    dataNodes: {
      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'final_vulnerable' } },
      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'will_max' } },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'final_final_vulnerable' } },
      data_4: { type: 'number', expression: { kind: 'blackboard', key: 'vulnerable_physical' } },
      data_5: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'final_vulnerable', fallback: 0 },
      },
      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'will_max', fallback: 0 } },
      data_7: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_5' },
          operator: 'greaterOrEqual',
          right: { kind: 'valueNode', nodeId: 'data_6' },
        },
      },
      data_8: { type: 'number', expression: { kind: 'blackboard', key: 'will_up' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff12: SkillBuffDefinition = {
  stackingType: 'refresh',
  priority: 0,
  maxStackCount: 0,
  ignoreTagImmune: true,
  durationSeconds: 1,
  triggerIntervalSeconds: 0,
  waitFirstTriggerInterval: true,
  maxTriggerCount: 0,
  presentation: {
    icon: 'endaxis:icons/icon_battle_affix_physical_vulnerable',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
    nameKey: 'effects.name.susceptibility:physical',
  },
  applyTags: [],
  extendTags: [],
  blackboard: {
    duration: 10,
    final_final_vulnerable: 0,
    final_vulnerable: 0,
    vulnerable_physical: 0.1,
    will_max: 0.12,
    will_up: 0.0002,
  },
  attributeModifiers: [],
  lifecycleSequences: { start: [{ $sequence: 'storeSourceAttributeValue_7' }] },
  actionGraph: miminoBuff12ActionGraph,
};

const miminoBuff13ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: { kind: 'stringNode', nodeId: 'data_1' },
                copiedBlackboardAssignments: { rate: 'rate', duration: 'duration' },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'owner' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
            asChildBuff: true,
          },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'string', expression: { blackboardKey: 'child_buff_id' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const miminoBuff13: SkillBuffDefinition = {
  stackingType: 'highPriority',
  priority: { blackboardKey: 'rate' },
  maxStackCount: 0,
  durationSeconds: { blackboardKey: 'duration' },
  applyTags: [
    'Skill/Character/Common/Affixes/Vulnerable',
    'Skill/Character/Common/Affixes/Vulnerable/VulnerablePhysic',
  ],
  extendTags: [],
  blackboard: {
    child_buff_id: 'buff_common_affixes_vulnerable_physical_default_child',
    duration: 0.8,
    rate: 0.2,
  },
  attributeModifiers: [
    {
      attribute: 'physicalVulnerabilityIncrease',
      slot: 'baseAddition',
      value: { blackboardKey: 'rate' },
    },
  ],
  lifecycleSequences: { duringEnable: [{ $sequence: 'applyBuff_1' }] },
  actionGraph: miminoBuff13ActionGraph,
};

export const mimino: OperatorDefinition = {
  slug: 'mimino',
  gameId: 'MIMINO',
  rarity: 5,
  weaponType: 'pistol',
  element: 'physical',
  characterTypeId: 'Physical',
  role: 'supporter',
  mainAttribute: 'strength',
  secondaryAttribute: 'will',
  attributes: {
    strength: [
      20.8762886597938, 53.0939406690512, 87.0072585735327, 120.920576478014, 154.833894382496,
      171.790553334736,
    ],
    agility: [
      9.27835051546395, 26.9072164948454, 45.4639175257732, 64.020618556701, 82.5773195876289,
      91.8556701030928,
    ],
    intellect: [
      9.27835051546395, 26.9072164948454, 45.4639175257732, 64.020618556701, 82.5773195876289,
      91.8556701030928,
    ],
    will: [
      13.6082474226804, 34.7149168945929, 56.9324637071324, 79.150010519672, 101.367557332211,
      112.476330738481,
    ],
    baseAttack: [30, 86, 146, 205, 264, 294],
    baseHealth: [500, 1566, 2689, 3811, 4934, 5495],
  },
  skills: [
    miminoChr_0039_mimino_attack1,
    miminoChr_0039_mimino_attack2,
    miminoChr_0039_mimino_attack3,
    miminoChr_0039_mimino_attack4,
    miminoChr_0039_mimino_attack5,
    miminoChr_0039_mimino_power_attack,
    miminoChr_0039_mimino_plunging_attack_end,
    miminoChr_0039_mimino_normal_skill,
    miminoChr_0039_mimino_normal_skillcombo,
    miminoChr_0039_mimino_combo_skill,
    miminoChr_0039_mimino_ultimate_skill,
    miminoCommon_character_perfect_dodge,
    miminoChr_0039_mimino_plunging_attack_start,
  ],
  skillGroups: [
    {
      key: 'basicAttack',
      operationType: 'basicAttack',
      skillIds: [
        'chr_0039_mimino_attack1',
        'chr_0039_mimino_attack2',
        'chr_0039_mimino_attack3',
        'chr_0039_mimino_attack4',
        'chr_0039_mimino_attack5',
      ],
    },
    { key: 'finisher', operationType: 'finisher', skillIds: ['chr_0039_mimino_power_attack'] },
    {
      key: 'plungingAttack',
      operationType: 'plungingAttack',
      skillIds: ['chr_0039_mimino_plunging_attack_end'],
    },
    {
      key: 'battleSkill',
      operationType: 'battleSkill',
      skillIds: ['chr_0039_mimino_normal_skill', 'chr_0039_mimino_normal_skillcombo'],
      placementSequenceSkillKeys: [
        'chr_0039_mimino_normal_skill',
        'chr_0039_mimino_normal_skillcombo',
      ],
    },
    { key: 'comboSkill', operationType: 'comboSkill', skillIds: ['chr_0039_mimino_combo_skill'] },
    { key: 'ultimate', operationType: 'ultimate', skillIds: ['chr_0039_mimino_ultimate_skill'] },
  ],
  dodgeSkillId: 'common_character_perfect_dodge',
  plungingAttack: {
    startSkillId: 'chr_0039_mimino_plunging_attack_start',
    endSkillId: 'chr_0039_mimino_plunging_attack_end',
    startDurationSeconds: 0.633,
    endDurationSeconds: 2,
  },
  dashBuffs: [
    { buffId: 'buff_common_dash', blackboard: { dodgeSkillId: 'common_character_perfect_dodge' } },
  ],
  skillSlots: [
    {
      key: 'battleSkill',
      baseSkillKey: 'chr_0039_mimino_normal_skill',
      replacementSkillKeys: ['chr_0039_mimino_normal_skillcombo'],
    },
    { key: 'comboSkill', baseSkillKey: 'chr_0039_mimino_combo_skill', replacementSkillKeys: [] },
    { key: 'ultimate', baseSkillKey: 'chr_0039_mimino_ultimate_skill', replacementSkillKeys: [] },
  ],
  playerActionRoutes: {
    basicAttack: {
      kind: 'basicAttack',
      skillKeys: [
        'chr_0039_mimino_attack1',
        'chr_0039_mimino_attack2',
        'chr_0039_mimino_attack3',
        'chr_0039_mimino_attack4',
        'chr_0039_mimino_attack5',
        'chr_0039_mimino_plunging_attack_end',
        'chr_0039_mimino_power_attack',
      ],
      normalAttackSkillKeys: [
        'chr_0039_mimino_attack1',
        'chr_0039_mimino_attack2',
        'chr_0039_mimino_attack3',
        'chr_0039_mimino_attack4',
        'chr_0039_mimino_attack5',
      ],
      defaultSkillKey: 'chr_0039_mimino_attack1',
    },
    battleSkill: { kind: 'skillSlot', skillSlotKey: 'battleSkill' },
    comboSkill: { kind: 'skillSlot', skillSlotKey: 'comboSkill' },
    ultimate: { kind: 'skillSlot', skillSlotKey: 'ultimate' },
  },
  playerActionModes: [],
  comboSkillConditions: [miminoComboCondition1, miminoComboCondition2],
  comboSkillPriority: 'default',
  talents: [
    {
      levels: 2,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'DashRecover_scale',
          operation: 'assign',
          value: [0.1, 0.25],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'DashRecover_scale2',
          operation: 'assign',
          value: [0.1, 0.25],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skillcombo',
          blackboardKey: 'DashRecover_scale',
          operation: 'assign',
          value: [0.1, 0.25],
        },
      ],
    },
    {
      levels: 2,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'Shelter_scale',
          operation: 'add',
          value: [0.05, 0.08],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'Shelter_scale2',
          operation: 'add',
          value: [0.05, 0.08],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'delaytime',
          operation: 'assign',
          value: [0.5, 1],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skillcombo',
          blackboardKey: 'Shelter_scale',
          operation: 'add',
          value: [0.05, 0.08],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skillcombo',
          blackboardKey: 'delaytime',
          operation: 'assign',
          value: [0.5, 1],
        },
      ],
    },
  ],
  potentials: [
    {
      levels: 1,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'DashRecover_scale',
          operation: 'add',
          value: 0.05,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'DashRecover_scale2',
          operation: 'add',
          value: 0.05,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skillcombo',
          blackboardKey: 'DashRecover_scale',
          operation: 'add',
          value: 0.05,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        { kind: 'addBuildAttribute', attributes: ['strength'], value: 15 },
        { kind: 'addStaticDamageIncrease', target: 'physical', value: 0.08 },
      ],
    },
    {
      levels: 1,
      modifiers: [
        { kind: 'addSkillCooldownFrames', skillKey: 'chr_0039_mimino_combo_skill', frames: -60 },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'atk_scale2',
          operation: 'multiply',
          value: 1.25,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_normal_skill',
          blackboardKey: 'Shelter_scale2',
          operation: 'multiply',
          value: 1.25,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        {
          kind: 'multiplySkillCost',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          resource: 'ultimateEnergy',
          multiplier: 0.9,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          blackboardKey: 'vulnerable_physical',
          operation: 'multiply',
          value: 1.1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          blackboardKey: 'atk_scale',
          operation: 'multiply',
          value: 1.1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          blackboardKey: 'atk_scale2',
          operation: 'multiply',
          value: 1.1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          blackboardKey: 'will_up',
          operation: 'multiply',
          value: 1.1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0039_mimino_ultimate_skill',
          blackboardKey: 'will_max',
          operation: 'multiply',
          value: 1.1,
        },
      ],
    },
  ],
  buffDefinitions: {
    buff_chr_0039_mimino_combo_skill_bombborn: miminoBuff1,
    buff_chr_0039_mimino_combo_skill_frozen: miminoBuff2,
    buff_chr_0039_mimino_normal_skill_Aura: miminoBuff3,
    buff_chr_0039_mimino_normal_skill_Aura_linger: miminoBuff4,
    buff_chr_0039_mimino_normal_skill_Aura02: miminoBuff5,
    buff_chr_0039_mimino_normal_skill_frozen: miminoBuff6,
    buff_chr_0039_mimino_normal_skill_linger: miminoBuff7,
    buff_chr_0039_mimino_normal_skill_physical_enhance_child_vfx: miminoBuff8,
    buff_chr_0039_mimino_normal_skill_projectile: miminoBuff9,
    buff_chr_0039_mimino_normal_skill_shelter_child_vfx: miminoBuff10,
    buff_chr_0039_mimino_normal_skillcombo: miminoBuff11,
    buff_chr_0039_mimino_ultimate_skill_vulnerable_physical: miminoBuff12,
    buff_chr_0039_mimino_ultimate_skill_vulnerable_physical_kid: miminoBuff13,
  },
  abilityEntityDefinitions: {
    abilityentity_chr_0039_mimino_normal_skill_bomb01: {
      faction: 'good',
      bornTags: [
        'Immune/Damage',
        'SelectCategory/Unmarkable',
        'SelectCategory/UnSkillManualSelectable',
        'SelectCategory/UnSkillAutoSelectable',
        'Skill/Character/chr_0039_mimino/crazybomb',
      ],
      lifetime: { kind: 'infinite' },
      maxStackingCount: 1,
      childSkill: {
        actionGraph: {
          main: {
            nodes: {
              applyBuff_1: {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'buff_chr_0039_mimino_normal_skill_linger' }],
                    targets: { kind: 'source' },
                    source: { kind: 'source' },
                    inheritSourceSkillCastInfo: true,
                    finishByAction: true,
                  },
                },
                next: null,
              },
              jumpTimeline_3: {
                action: {
                  kind: 'jumpTimeline',
                  parameters: { destinationFrame: 1199 },
                  condition: { kind: 'conditionNode', nodeId: 'data_1' },
                },
                next: null,
              },
              jumpTimeline_5: {
                action: {
                  kind: 'jumpTimeline',
                  parameters: { destinationFrame: 1199 },
                  condition: { kind: 'conditionNode', nodeId: 'data_2' },
                },
                next: null,
              },
            },
            dataNodes: {
              data_1: {
                type: 'boolean',
                expression: {
                  kind: 'healthCompare',
                  target: { kind: 'inputTarget' },
                  valueType: 'ratio',
                  operator: 'lessOrEqual',
                  value: { kind: 'constant', value: 0 },
                },
              },
              data_2: {
                type: 'boolean',
                expression: {
                  kind: 'entityCountCompare',
                  target: { kind: 'inputTarget' },
                  containsHittableTarget: false,
                  excludeDeadEntity: true,
                  operator: 'less',
                  value: 1,
                },
              },
            },
          },
          macros: {},
        },
        skillId: 'chr_0039_mimino_normal_skill_abilityrange_start',
        nativeSkillType: 'normalSkill',
        naturalDurationFrames: 1200,
        castResource: {
          costFrame: 0,
          cooldownSeconds: 0,
          maxChargeTime: 1,
          cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
        },
        blackboard: {},
        scheduledSequences: [
          { startFrame: 0, endFrame: 1200, sequence: { $sequence: 'applyBuff_1' } },
          { startFrame: 0, endFrame: 1199, sequence: { $sequence: 'jumpTimeline_3' } },
          { startFrame: 0, endFrame: 1199, sequence: { $sequence: 'jumpTimeline_5' } },
        ],
      },
    },
    abilityentity_chr_0039_mimino_normal_skill_bomb02: {
      faction: 'good',
      bornTags: [
        'Immune/Damage',
        'SelectCategory/Unmarkable',
        'SelectCategory/UnSkillManualSelectable',
        'SelectCategory/UnSkillAutoSelectable',
      ],
      lifetime: { kind: 'limited', durationSeconds: 12 },
      maxStackingCount: 1,
      childSkills: {
        chr_0039_mimino_normal_skill_abilityrange01combo: {
          actionGraph: {
            main: {
              nodes: {
                aura_1: {
                  action: {
                    kind: 'aura',
                    parameters: {
                      targets: { kind: 'characterTeam', excludeOwner: false },
                      source: { kind: 'source' },
                      inheritSourceSkillCastInfo: true,
                      buffs: [
                        {
                          buffId: 'buff_chr_0039_mimino_normal_skill_Aura',
                          blackboardAssignments: {
                            physical_enhance: { kind: 'valueNode', nodeId: 'data_1' },
                            Shelter_scale: { kind: 'valueNode', nodeId: 'data_2' },
                            delaytime: { kind: 'valueNode', nodeId: 'data_3' },
                          },
                          stringBlackboardAssignments: {},
                        },
                      ],
                    },
                    onEnter: { $sequence: null },
                    onExit: { $sequence: null },
                  },
                  next: null,
                },
                dealDamage_2: {
                  action: {
                    kind: 'dealDamage',
                    parameters: {
                      attacker: 'actionSource',
                      target: { kind: 'context', key: 'tar' },
                      damageType: 'physical',
                      attackScale: { kind: 'valueNode', nodeId: 'data_4' },
                      tags: ['normalSkill', 'canBreakWeakness'],
                      stagger: { kind: 'valueNode', nodeId: 'data_5' },
                    },
                    key: 'abilityentity_chr_0039_mimino_normal_skill_bomb02:chr_0039_mimino_normal_skill_abilityrange01combo|chr_0039_mimino_normal_skill_abilityrange02:/childSkills/chr_0039_mimino_normal_skill_abilityrange01combo/actionGraph/main/nodes/dealDamage_2/action',
                  },
                  next: null,
                },
                applyBuff_3: {
                  action: {
                    kind: 'applyBuff',
                    parameters: {
                      buffs: [{ buffId: 'buff_physical_no_guard' }],
                      targets: { kind: 'context', key: 'tar' },
                      source: { kind: 'source' },
                      inheritSourceSkillCastInfo: true,
                    },
                  },
                  next: 'dealDamage_2',
                },
                findTargets_4: {
                  action: {
                    kind: 'findTargets',
                    parameters: {
                      owner: { kind: 'owner' },
                      query: {
                        kind: 'factionHitBox',
                        factionTarget: 'anti',
                        owner: { kind: 'owner' },
                        checkAlive: true,
                        containsUnmarkable: false,
                        replacePartsWithMainBodies: false,
                      },
                      saveToContextKey: 'tar',
                    },
                  },
                  next: 'applyBuff_3',
                },
                copyContextTargets_5: {
                  action: {
                    kind: 'copyContextTargets',
                    parameters: {
                      source: { kind: 'owner' },
                      saveToContextKey: 'pos',
                      convertEntitiesToPositions: true,
                    },
                  },
                  next: 'findTargets_4',
                },
              },
              dataNodes: {
                data_1: {
                  type: 'number',
                  expression: { kind: 'blackboard', key: 'physical_enhance' },
                },
                data_2: {
                  type: 'number',
                  expression: { kind: 'blackboard', key: 'Shelter_scale' },
                },
                data_3: { type: 'number', expression: { kind: 'blackboard', key: 'delaytime' } },
                data_4: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
                data_5: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
              },
            },
            macros: {},
          },
          skillId: 'chr_0039_mimino_normal_skill_abilityrange01combo',
          nativeSkillType: 'normalSkill',
          naturalDurationFrames: 90,
          castResource: {
            costFrame: 0,
            cooldownSeconds: 0,
            maxChargeTime: 1,
            cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
          },
          blackboard: {
            atk_scale: 2.85,
            delaytime: 0,
            physical_enhance: 0,
            poise: 0,
            Shelter_scale: 0,
          },
          scheduledSequences: [
            { startFrame: 0, endFrame: 90, sequence: { $sequence: 'aura_1' } },
            { startFrame: 0, endFrame: 1, sequence: { $sequence: 'copyContextTargets_5' } },
          ],
        },
        chr_0039_mimino_normal_skill_abilityrange02: {
          actionGraph: {
            main: {
              nodes: {
                aura_1: {
                  action: {
                    kind: 'aura',
                    parameters: {
                      targets: { kind: 'characterTeam', excludeOwner: false },
                      source: { kind: 'source' },
                      inheritSourceSkillCastInfo: true,
                      buffs: [
                        {
                          buffId: 'buff_chr_0039_mimino_normal_skill_Aura02',
                          blackboardAssignments: {
                            physical_enhance2: { kind: 'valueNode', nodeId: 'data_1' },
                            Shelter_scale2: { kind: 'valueNode', nodeId: 'data_2' },
                            delaytime: { kind: 'valueNode', nodeId: 'data_3' },
                          },
                          stringBlackboardAssignments: {},
                        },
                      ],
                    },
                    onEnter: { $sequence: null },
                    onExit: { $sequence: null },
                  },
                  next: null,
                },
                finishOwner_2: {
                  action: { kind: 'finishOwner', parameters: { targets: { kind: 'owner' } } },
                  next: null,
                },
                dealDamage_3: {
                  action: {
                    kind: 'dealDamage',
                    parameters: {
                      attacker: 'actionSource',
                      target: { kind: 'context', key: 'tar' },
                      damageType: 'physical',
                      attackScale: { kind: 'valueNode', nodeId: 'data_4' },
                      tags: ['normalSkill', 'canBreakWeakness'],
                      stagger: { kind: 'valueNode', nodeId: 'data_5' },
                    },
                    key: 'abilityentity_chr_0039_mimino_normal_skill_bomb02:chr_0039_mimino_normal_skill_abilityrange01combo|chr_0039_mimino_normal_skill_abilityrange02:/childSkills/chr_0039_mimino_normal_skill_abilityrange02/actionGraph/main/nodes/dealDamage_3/action',
                  },
                  next: null,
                },
                applyBuff_4: {
                  action: {
                    kind: 'applyBuff',
                    parameters: {
                      buffs: [{ buffId: 'buff_physical_no_guard' }],
                      targets: { kind: 'context', key: 'tar' },
                      source: { kind: 'source' },
                      inheritSourceSkillCastInfo: true,
                    },
                  },
                  next: 'dealDamage_3',
                },
                applyBuff_5: {
                  action: {
                    kind: 'applyBuff',
                    parameters: {
                      buffs: [{ buffId: 'buff_chr_0039_mimino_combo_skill_frozen' }],
                      targets: { kind: 'inputTarget' },
                      source: { kind: 'source' },
                      inheritSourceSkillCastInfo: true,
                    },
                  },
                  next: 'applyBuff_4',
                },
                findTargets_6: {
                  action: {
                    kind: 'findTargets',
                    parameters: {
                      owner: { kind: 'owner' },
                      query: {
                        kind: 'factionHitBox',
                        factionTarget: 'anti',
                        owner: { kind: 'owner' },
                        checkAlive: true,
                        containsUnmarkable: false,
                        replacePartsWithMainBodies: false,
                      },
                      saveToContextKey: 'tar',
                    },
                  },
                  next: 'applyBuff_5',
                },
                copyContextTargets_7: {
                  action: {
                    kind: 'copyContextTargets',
                    parameters: {
                      source: { kind: 'owner' },
                      saveToContextKey: 'pos',
                      convertEntitiesToPositions: true,
                    },
                  },
                  next: 'findTargets_6',
                },
              },
              dataNodes: {
                data_1: {
                  type: 'number',
                  expression: { kind: 'blackboard', key: 'physical_enhance2' },
                },
                data_2: {
                  type: 'number',
                  expression: { kind: 'blackboard', key: 'Shelter_scale2' },
                },
                data_3: { type: 'number', expression: { kind: 'blackboard', key: 'delaytime' } },
                data_4: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale2' } },
                data_5: { type: 'number', expression: { kind: 'blackboard', key: 'poise2' } },
              },
            },
            macros: {},
          },
          skillId: 'chr_0039_mimino_normal_skill_abilityrange02',
          nativeSkillType: 'normalSkill',
          naturalDurationFrames: 330,
          castResource: {
            costFrame: 0,
            cooldownSeconds: 0,
            maxChargeTime: 1,
            cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
          },
          blackboard: {
            atk_scale2: 0,
            delaytime: 0,
            physical_enhance2: 0,
            poise2: 0,
            Shelter_scale2: 0,
          },
          scheduledSequences: [
            { startFrame: 30, endFrame: 330, sequence: { $sequence: 'aura_1' } },
            { startFrame: 329, endFrame: 329, sequence: { $sequence: 'finishOwner_2' } },
            { startFrame: 30, endFrame: 31, sequence: { $sequence: 'copyContextTargets_7' } },
          ],
        },
      },
    },
  },
  conversionSupport: { completeness: 'complete', missingCapabilities: [] },
} as const satisfies OperatorDefinition;

export default mimino;
