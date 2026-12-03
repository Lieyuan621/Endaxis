/** 由 tools/game-data-compiler 整名生成；不要手工编辑。 */

import type { ActionGraphResourceDefinition } from '../../../packages/game-data-contract/src/actionGraph';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills';
import type { SkillBuffDefinition } from '../../../packages/game-data-contract/src/buffs';
import type {
  OperatorPassiveSkillDefinition,
  ComboSkillConditionDefinition,
} from '../../../packages/game-data-contract/src/operators';
import type { OperatorDefinition } from '../../../packages/game-data-contract/src/operators';
export const gilbertaChr_0013_aglina_attack1ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 4,
              callbacks: [{ event: 'hit', triggerFrames: [4], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0013_aglina_normal_attack1',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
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
                            damageType: 'nature',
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
                skillId: 'chr_0013_aglina_attack1_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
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
      createSpatialPointTargets_2: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'tar',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'source' },
          },
        },
        next: 'launchProjectile_1',
      },
      overrideBasicAttackMapping_3: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: {
            skillIds: ['chr_0013_aglina_attack2'],
            priority: 'skill',
            cacheTimeSeconds: { kind: 'constant', value: 0.3 },
          },
        },
        next: null,
      },
      reachSkillOperableBoundary_4: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_attack2'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_attack1: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_attack1ActionGraph,
  key: 'chr_0013_aglina_attack1',
  element: 'nature',
  blackboard: {
    atb: 0,
    atk_scale: [0.3, 0.33, 0.36, 0.39, 0.42, 0.45, 0.48, 0.51, 0.54, 0.58, 0.62, 0.68],
  },
  timelineBlockFrames: 18,
  naturalDurationFrames: 91,
  exclusiveFrame: 30,
  offsetRecordFrame: 7,
  costFrame: 9,
  scheduledSequences: [
    { startFrame: 7, endFrame: 7, sequence: { $sequence: 'createSpatialPointTargets_2' } },
    { startFrame: 0, endFrame: 30, sequence: { $sequence: 'overrideBasicAttackMapping_3' } },
    { startFrame: 18, endFrame: 30, sequence: { $sequence: 'reachSkillOperableBoundary_4' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const gilbertaChr_0013_aglina_attack2ActionGraph = {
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
            projectileId: 'projectile_chr_0013_aglina_normal_attack2',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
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
                      dealDamage_2: {
                        action: {
                          kind: 'dealDamage',
                          parameters: {
                            attacker: 'actionSource',
                            target: { kind: 'inputTarget' },
                            damageType: 'nature',
                            attackScale: { kind: 'valueNode', nodeId: 'data_2' },
                            tags: ['normalAttack'],
                          },
                        },
                        next: 'changeResource_1',
                      },
                    },
                    dataNodes: {
                      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
                      data_2: {
                        type: 'number',
                        expression: { kind: 'blackboard', key: 'atk_scale' },
                      },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0013_aglina_attack2_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atb: 0, atk_scale: 0 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_2' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_3: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: {
            skillIds: ['chr_0013_aglina_attack3'],
            priority: 'skill',
            cacheTimeSeconds: { kind: 'constant', value: 0.3 },
          },
        },
        next: null,
      },
      reachSkillOperableBoundary_4: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_attack3'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_attack2: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_attack2ActionGraph,
  key: 'chr_0013_aglina_attack2',
  element: 'nature',
  blackboard: {
    atb: 0,
    atk_scale: [0.18, 0.2, 0.22, 0.23, 0.25, 0.27, 0.29, 0.31, 0.32, 0.35, 0.37, 0.41],
  },
  timelineBlockFrames: 22,
  naturalDurationFrames: 118,
  exclusiveFrame: 30,
  offsetRecordFrame: 4,
  costFrame: 11,
  scheduledSequences: [
    { startFrame: 4, endFrame: 4, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 8, endFrame: 8, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 0, endFrame: 29, sequence: { $sequence: 'overrideBasicAttackMapping_3' } },
    { startFrame: 22, endFrame: 29, sequence: { $sequence: 'reachSkillOperableBoundary_4' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const gilbertaChr_0013_aglina_attack3ActionGraph = {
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
            projectileId: 'projectile_chr_0013_aglina_normal_attack3',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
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
                            damageType: 'nature',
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
                skillId: 'chr_0013_aglina_attack3_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: {},
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } },
                ],
              },
            },
          ],
        },
        next: null,
      },
      overrideBasicAttackMapping_4: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: {
            skillIds: ['chr_0013_aglina_attack4'],
            priority: 'skill',
            cacheTimeSeconds: { kind: 'constant', value: 0.3 },
          },
        },
        next: null,
      },
      reachSkillOperableBoundary_5: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_attack4'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_attack3: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_attack3ActionGraph,
  key: 'chr_0013_aglina_attack3',
  element: 'nature',
  blackboard: {
    atb: 0,
    atk_scale: [0.14, 0.15, 0.16, 0.18, 0.19, 0.2, 0.22, 0.23, 0.24, 0.26, 0.28, 0.3],
  },
  timelineBlockFrames: 23,
  naturalDurationFrames: 138,
  exclusiveFrame: 38,
  offsetRecordFrame: 7,
  costFrame: 13,
  scheduledSequences: [
    { startFrame: 7, endFrame: 8, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 10, endFrame: 11, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 14, endFrame: 15, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 0, endFrame: 38, sequence: { $sequence: 'overrideBasicAttackMapping_4' } },
    { startFrame: 23, endFrame: 38, sequence: { $sequence: 'reachSkillOperableBoundary_5' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

const gilbertaChr_0013_aglina_attack4ActionGraphCallback2 = {
  actionGraph: {
    main: {
      nodes: {
        changeResource_3: {
          action: {
            kind: 'changeResource',
            parameters: {
              resource: 'sp',
              amount: { kind: 'valueNode', nodeId: 'data_1' },
              coefficient: { kind: 'constant', value: 0.3334 },
              source: { kind: 'source' },
              targets: { kind: 'source' },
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
              damageType: 'nature',
              attackScale: { kind: 'valueNode', nodeId: 'data_5' },
              tags: ['normalAttack'],
              stagger: { kind: 'valueNode', nodeId: 'data_6' },
              staggerMultiplier: { kind: 'constant', value: 0.33 },
              staggerOnlyWhenCasterControlled: true,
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
        data_6: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
      },
    },
    macros: {},
  },
  skillId: 'chr_0013_aglina_attack4_projhit_2',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 1,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  blackboard: { atb: 0, atk_scale: 0, poise: 0 },
  scheduledSequences: [{ startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } }],
} as const;

export const gilbertaChr_0013_aglina_attack4ActionGraph = {
  main: {
    nodes: {
      launchProjectile_1: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 4,
              callbacks: [{ event: 'hit', triggerFrames: [4], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0013_aglina_normal_attack4',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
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
                            coefficient: { kind: 'constant', value: 0.3334 },
                            source: { kind: 'source' },
                            targets: { kind: 'source' },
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
                            damageType: 'nature',
                            attackScale: { kind: 'valueNode', nodeId: 'data_5' },
                            tags: ['normalAttack', 'normalAttackLastCombo'],
                            stagger: { kind: 'valueNode', nodeId: 'data_6' },
                            staggerMultiplier: { kind: 'constant', value: 0.34 },
                            staggerOnlyWhenCasterControlled: true,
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
                      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
                    },
                  },
                  macros: {},
                },
                skillId: 'chr_0013_aglina_attack4_projhit',
                nativeSkillType: 'normalSkill',
                naturalDurationFrames: 1,
                castResource: {
                  costFrame: 0,
                  cooldownSeconds: 0,
                  maxChargeTime: 1,
                  cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
                },
                blackboard: { atb: 0, atk_scale: 0, poise: 0 },
                scheduledSequences: [
                  { startFrame: 0, endFrame: 3, sequence: { $sequence: 'dealDamage_5' } },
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
              endFrame: 4,
              callbacks: [{ event: 'hit', triggerFrames: [4], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0013_aglina_normal_attack4_2',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [{ event: 'hit', skill: gilbertaChr_0013_aglina_attack4ActionGraphCallback2 }],
        },
        next: null,
      },
      launchProjectile_3: {
        action: {
          kind: 'launchProjectile',
          parameters: {
            schedule: {
              endFrame: 4,
              callbacks: [{ event: 'hit', triggerFrames: [4], hitKind: 'collision' }],
            },
            inheritActionBlackboard: true,
            projectileId: 'projectile_chr_0013_aglina_normal_attack4_1',
            faction: 'good',
            recycleDelaySeconds: 0.0333333350718021,
            entityInitialValues: {},
            hit: {},
          },
          callbacks: [{ event: 'hit', skill: gilbertaChr_0013_aglina_attack4ActionGraphCallback2 }],
        },
        next: null,
      },
      overrideBasicAttackMapping_7: {
        action: {
          kind: 'overrideBasicAttackMapping',
          parameters: { skillIds: ['chr_0013_aglina_attack1'], priority: 'skill' },
        },
        next: null,
      },
      reachSkillOperableBoundary_8: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_attack1'] },
        },
        next: null,
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_attack4: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_attack4ActionGraph,
  key: 'chr_0013_aglina_attack4',
  element: 'nature',
  blackboard: {
    atb: 16,
    atk_scale: [0.17, 0.18, 0.2, 0.22, 0.23, 0.25, 0.27, 0.28, 0.3, 0.32, 0.35, 0.37],
    poise: 16,
  },
  timelineBlockFrames: 40,
  naturalDurationFrames: 147,
  exclusiveFrame: 50,
  offsetRecordFrame: 23,
  costFrame: 13,
  scheduledSequences: [
    { startFrame: 23, endFrame: 23, sequence: { $sequence: 'launchProjectile_1' } },
    { startFrame: 25, endFrame: 25, sequence: { $sequence: 'launchProjectile_2' } },
    { startFrame: 27, endFrame: 27, sequence: { $sequence: 'launchProjectile_3' } },
    { startFrame: 0, endFrame: 50, sequence: { $sequence: 'overrideBasicAttackMapping_7' } },
    { startFrame: 40, endFrame: 50, sequence: { $sequence: 'reachSkillOperableBoundary_8' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'basicAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const gilbertaChr_0013_aglina_power_attackActionGraph = {
  main: {
    nodes: {
      dealDamage_1: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'inputTarget' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_1' },
            calculation: 'breakingAttack',
            calculationMultiplier: 0.05,
            tags: ['powerAttack', 'normalAttack'],
          },
        },
        next: null,
      },
      gainFinisherSp_7: {
        action: {
          kind: 'gainFinisherSp',
          parameters: {
            source: { kind: 'source' },
            target: { kind: 'inputTarget' },
            factor: { kind: 'constant', value: 1 },
          },
        },
        next: null,
      },
      dealDamage_8: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'inputTarget' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_1' },
            calculation: 'breakingAttack',
            calculationMultiplier: 0.7,
            tags: ['powerAttack', 'normalAttack'],
          },
        },
        next: 'gainFinisherSp_7',
      },
      applyBuff_9: {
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
          parameters: { skillIds: ['chr_0013_aglina_normal_skill', 'chr_0013_aglina_combo_skill'] },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_power_attack: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_power_attackActionGraph,
  key: 'chr_0013_aglina_power_attack',
  element: 'nature',
  blackboard: { atk_scale: [4, 4.4, 4.8, 5.2, 5.6, 6, 6.4, 6.8, 7.2, 7.7, 8.3, 9] },
  timelineBlockFrames: 51,
  naturalDurationFrames: 125,
  exclusiveFrame: 50,
  offsetRecordFrame: 0,
  dontInterruptCombo: true,
  costFrame: 4,
  scheduledSequences: [
    { startFrame: 12, endFrame: 12, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 15, endFrame: 15, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 18, endFrame: 18, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 21, endFrame: 21, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 24, endFrame: 24, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 29, endFrame: 29, sequence: { $sequence: 'dealDamage_1' } },
    { startFrame: 43, endFrame: 52, sequence: { $sequence: 'dealDamage_8' } },
    { startFrame: 0, endFrame: 50, sequence: { $sequence: 'applyBuff_9' } },
    { startFrame: 0, endFrame: 43, sequence: { $sequence: 'applyBuff_10' } },
    { startFrame: 43, endFrame: 50, sequence: { $sequence: 'reachSkillOperableBoundary_11' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'finisher',
  levelSource: 'basicAttack',
  nativeSkillType: 'breakingAttack',
};

export const gilbertaChr_0013_aglina_plunging_attack_endActionGraph = {
  main: {
    nodes: {
      findTargets_1: {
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
      ifElse_4: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'changeResource_3' },
          whenFalse: { $sequence: null },
        },
        next: null,
      },
      pushBack_5: {
        action: {
          kind: 'pushBack',
          parameters: {
            source: { kind: 'source' },
            targets: { kind: 'context', key: 'tar' },
            sourcePoint: { kind: 'source' },
          },
        },
        next: 'ifElse_4',
      },
      dealDamage_6: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_3' },
            tags: ['normalAttack', 'plungingAttack'],
          },
        },
        next: 'pushBack_5',
      },
    },
    dataNodes: {
      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'atb' } },
      data_2: {
        type: 'boolean',
        expression: { kind: 'checkMainCharacter', target: { kind: 'source' } },
      },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_plunging_attack_end: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_plunging_attack_endActionGraph,
  key: 'chr_0013_aglina_plunging_attack_end',
  element: 'nature',
  blackboard: {
    atb: 0,
    atk_scale: [0.8, 0.88, 0.96, 1.04, 1.12, 1.2, 1.28, 1.36, 1.44, 1.54, 1.66, 1.8],
  },
  timelineBlockFrames: 21,
  naturalDurationFrames: 94,
  exclusiveFrame: 20,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 0, endFrame: 4, sequence: { $sequence: 'findTargets_1' } },
    { startFrame: 0, endFrame: 5, sequence: { $sequence: 'dealDamage_6' } },
  ],
  defaultTarget: 'enemy',
  skillType: 'plungingAttack',
  levelSource: 'basicAttack',
  nativeSkillType: 'attack',
};

export const gilbertaChr_0013_aglina_normal_skillActionGraph = {
  main: {
    nodes: {
      createSpatialPointTargets_9: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'targetPos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'targetPos' },
          },
        },
        next: null,
      },
      createSpatialPointTargets_10: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'targetPos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'owner' },
          },
        },
        next: 'createSpatialPointTargets_9',
      },
      createSpatialPointTargets_7: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'targetPos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'main_char' },
          },
        },
        next: 'createSpatialPointTargets_9',
      },
      findCharacterTeamTargets_8: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: { saveToContextKey: 'main_char', selection: { kind: 'controlledOperator' } },
        },
        next: 'createSpatialPointTargets_7',
      },
      ifElse_14: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'findCharacterTeamTargets_8' },
          whenFalse: { $sequence: 'createSpatialPointTargets_10' },
        },
        next: null,
      },
      copyContextTargets_13: {
        action: {
          kind: 'copyContextTargets',
          parameters: {
            source: { kind: 'mainTarget', owner: { kind: 'owner' } },
            saveToContextKey: 'targetPos',
          },
        },
        next: 'createSpatialPointTargets_9',
      },
      ifElse_15: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'copyContextTargets_13' },
          whenFalse: { $sequence: 'ifElse_14' },
        },
        next: null,
      },
      spawnAbilityEntity_16: {
        action: {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'targetPos' },
            abilityEntityId: 'abilityentity_chr_0013_aglina_normal_skill',
            childSkillId: 'chr_0013_aglina_normal_skill_abilityrange',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
          },
        },
        next: null,
      },
      applyBuff_17: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'buff_common_obtain_ultimate_sp' }],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
          },
        },
        next: null,
      },
      dealDamage_18: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_3' },
            tags: ['normalSkill'],
          },
        },
        next: 'applyBuff_17',
      },
      findTargets_19: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'context', key: 'targetPos' },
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
        next: 'dealDamage_18',
      },
      dealDamage_20: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_3' },
            tags: ['normalSkill'],
          },
        },
        next: null,
      },
      findTargets_21: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'context', key: 'targetPos' },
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
        next: 'dealDamage_20',
      },
      heal_28: {
        action: {
          kind: 'heal',
          parameters: {
            target: { kind: 'mainCharacter' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: ['Skill/Character/Common/Heal/NormalSkillHeal'],
            attribute: 'intellect',
            multiplier: { kind: 'valueNode', nodeId: 'data_4' },
            addition: { kind: 'valueNode', nodeId: 'data_5' },
          },
        },
        next: null,
      },
      heal_27: {
        action: {
          kind: 'heal',
          parameters: {
            target: { kind: 'context', key: 'CureTarget' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: ['Skill/Character/Common/Heal/NormalSkillHeal'],
            attribute: 'intellect',
            multiplier: { kind: 'valueNode', nodeId: 'data_4' },
            addition: { kind: 'valueNode', nodeId: 'data_5' },
          },
        },
        next: null,
      },
      ifElse_31: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_6' },
          whenTrue: { $sequence: 'heal_27' },
          whenFalse: { $sequence: 'heal_28' },
        },
        next: null,
      },
      findCharacterTeamTargets_32: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: {
            saveToContextKey: 'CureTarget',
            selection: { kind: 'lowestHealthRatioOperator' },
          },
        },
        next: 'ifElse_31',
      },
      ifElse_35: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_7' },
          whenTrue: { $sequence: 'heal_28' },
          whenFalse: { $sequence: 'findCharacterTeamTargets_32' },
        },
        next: null,
      },
      checkCondition_33: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_8' } },
        },
        next: null,
      },
      checkCondition_34: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_10' } },
        },
        next: 'checkCondition_33',
      },
      ifElse_36: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_11' },
          whenTrue: { $sequence: 'ifElse_35' },
          whenFalse: { $sequence: null },
        },
        next: null,
      },
      dealDamage_37: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'explo' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_12' },
            tags: ['normalSkill', 'canBreakWeakness'],
            stagger: { kind: 'valueNode', nodeId: 'data_13' },
          },
        },
        next: 'ifElse_36',
      },
      applyElementalInfliction_38: {
        action: {
          kind: 'applyElementalInfliction',
          parameters: {
            element: 'nature',
            isExtra: false,
            target: { kind: 'context', key: 'explo' },
          },
        },
        next: 'dealDamage_37',
      },
      findTargets_39: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'context', key: 'targetPos' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'anti',
              owner: { kind: 'owner' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'explo',
          },
        },
        next: 'applyElementalInfliction_38',
      },
      reachSkillOperableBoundary_40: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_combo_skill'] },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'mainCharacter' },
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
          target: { kind: 'mainTarget', owner: { kind: 'owner' } },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale_pull' } },
      data_4: { type: 'number', expression: { kind: 'blackboard', key: 'heal_scale' } },
      data_5: { type: 'number', expression: { kind: 'blackboard', key: 'heal_const' } },
      data_6: {
        type: 'boolean',
        expression: {
          kind: 'healthCompare',
          target: { kind: 'context', key: 'CureTarget' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.99 },
        },
      },
      data_7: {
        type: 'boolean',
        expression: {
          kind: 'healthCompare',
          target: { kind: 'mainCharacter' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.99 },
        },
      },
      data_8: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'explo' },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 2,
        },
      },
      data_9: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'heal_const', fallback: 0 },
      },
      data_10: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_9' },
          operator: 'greater',
          right: { kind: 'constant', value: 0 },
        },
      },
      data_11: {
        type: 'boolean',
        expression: { kind: 'checkActionResult', action: { $sequence: 'checkCondition_34' } },
      },
      data_12: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale_explosion' } },
      data_13: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_normal_skill: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_normal_skillActionGraph,
  key: 'chr_0013_aglina_normal_skill',
  element: 'nature',
  blackboard: {
    atk_scale_explosion: [0.58, 0.63, 0.69, 0.75, 0.81, 0.86, 0.92, 0.98, 1.04, 1.11, 1.2, 1.3],
    atk_scale_pull: [0.24, 0.27, 0.29, 0.32, 0.34, 0.36, 0.39, 0.41, 0.44, 0.47, 0.5, 0.55],
    heal_const: 0,
    heal_scale: 0,
    poise: 10,
    potential: 0,
    radius: 5.2,
    radiusadd_display: 0,
  },
  timelineBlockFrames: 136,
  naturalDurationFrames: 203,
  exclusiveFrame: 135,
  offsetRecordFrame: 0,
  dontInterruptCombo: true,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 12, endFrame: 12, sequence: { $sequence: 'ifElse_15' } },
    { startFrame: 21, endFrame: 21, sequence: { $sequence: 'spawnAbilityEntity_16' } },
    { startFrame: 29, endFrame: 30, sequence: { $sequence: 'findTargets_19' } },
    { startFrame: 46, endFrame: 46, sequence: { $sequence: 'findTargets_21' } },
    { startFrame: 62, endFrame: 62, sequence: { $sequence: 'findTargets_21' } },
    { startFrame: 78, endFrame: 78, sequence: { $sequence: 'findTargets_21' } },
    { startFrame: 108, endFrame: 109, sequence: { $sequence: 'findTargets_39' } },
    { startFrame: 123, endFrame: 148, sequence: { $sequence: 'reachSkillOperableBoundary_40' } },
  ],
  defaultTarget: 'enemy',
  costs: [{ resource: 'sp', value: 100 }],
  skillType: 'battleSkill',
  levelSource: 'battleSkill',
  nativeSkillType: 'normalSkill',
};

export const gilbertaChr_0013_aglina_combo_skillActionGraph = {
  main: {
    nodes: {
      createSpatialPointTargets_4: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'triggerpos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'triggerpos' },
          },
        },
        next: null,
      },
      createSpatialPointTargets_5: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'triggerpos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'main_char' },
          },
        },
        next: 'createSpatialPointTargets_4',
      },
      findCharacterTeamTargets_6: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: { saveToContextKey: 'main_char', selection: { kind: 'controlledOperator' } },
        },
        next: 'createSpatialPointTargets_5',
      },
      copyContextTargets_3: {
        action: {
          kind: 'copyContextTargets',
          parameters: {
            source: { kind: 'mainTarget', owner: { kind: 'owner' } },
            saveToContextKey: 'triggerpos',
          },
        },
        next: 'createSpatialPointTargets_4',
      },
      ifElse_7: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'copyContextTargets_3' },
          whenFalse: { $sequence: 'findCharacterTeamTargets_6' },
        },
        next: null,
      },
      heal_10: {
        action: {
          kind: 'heal',
          parameters: {
            target: { kind: 'mainCharacter' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: ['Skill/Character/Common/Heal/ComboSkillHeal'],
            attribute: 'intellect',
            multiplier: { kind: 'valueNode', nodeId: 'data_2' },
            addition: { kind: 'valueNode', nodeId: 'data_3' },
          },
        },
        next: null,
      },
      heal_9: {
        action: {
          kind: 'heal',
          parameters: {
            target: { kind: 'context', key: 'CureTarget' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: ['Skill/Character/Common/Heal/ComboSkillHeal'],
            attribute: 'intellect',
            multiplier: { kind: 'valueNode', nodeId: 'data_2' },
            addition: { kind: 'valueNode', nodeId: 'data_3' },
          },
        },
        next: null,
      },
      ifElse_13: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_4' },
          whenTrue: { $sequence: 'heal_9' },
          whenFalse: { $sequence: 'heal_10' },
        },
        next: null,
      },
      findCharacterTeamTargets_14: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: {
            saveToContextKey: 'CureTarget',
            selection: { kind: 'lowestHealthRatioOperator' },
          },
        },
        next: 'ifElse_13',
      },
      ifElse_17: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_5' },
          whenTrue: { $sequence: 'heal_10' },
          whenFalse: { $sequence: 'findCharacterTeamTargets_14' },
        },
        next: null,
      },
      checkCondition_15: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_6' } },
        },
        next: null,
      },
      checkCondition_16: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_8' } },
        },
        next: 'checkCondition_15',
      },
      changeResource_18: {
        action: {
          kind: 'changeResource',
          parameters: {
            resource: 'ultimateEnergy',
            amount: { kind: 'valueNode', nodeId: 'data_9' },
            coefficient: { kind: 'constant', value: 1 },
            source: { kind: 'source' },
            targets: { kind: 'source' },
          },
        },
        next: null,
      },
      ifElse_19: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_10' },
          whenTrue: { $sequence: 'ifElse_17' },
          whenFalse: { $sequence: null },
        },
        next: 'changeResource_18',
      },
      dealDamage_20: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'tar' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_11' },
            tags: ['canBreakWeakness', 'comboSkill'],
            stagger: { kind: 'valueNode', nodeId: 'data_12' },
          },
        },
        next: 'ifElse_19',
      },
      applyPhysicalInfliction_21: {
        action: {
          kind: 'applyPhysicalInfliction',
          parameters: {
            type: 'airborne',
            source: { kind: 'owner' },
            target: { kind: 'context', key: 'tar' },
            isExtra: false,
            duration: { kind: 'constant', value: 2.5 },
            height: { kind: 'constant', value: 2 },
            speedFactorMultiplier: 3,
            force: true,
            targetFilter: 'aliveOnly',
            returnWhen: 'always',
          },
        },
        next: 'dealDamage_20',
      },
      findTargets_22: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'source' },
            center: { kind: 'context', key: 'triggerpos' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'anti',
              owner: { kind: 'source' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'tar',
          },
        },
        next: 'applyPhysicalInfliction_21',
      },
      startTimeDilation_23: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'global',
            durationSeconds: { kind: 'constant', value: 0.6 },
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
      reachSkillOperableBoundary_24: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_normal_skill'] },
        },
        next: null,
      },
      reachSkillOperableBoundary_25: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_ultimate_skill'] },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'mainTarget', owner: { kind: 'owner' } },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_2: { type: 'number', expression: { kind: 'blackboard', key: 'heal_scale' } },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'heal_const' } },
      data_4: {
        type: 'boolean',
        expression: {
          kind: 'healthCompare',
          target: { kind: 'context', key: 'CureTarget' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.99 },
        },
      },
      data_5: {
        type: 'boolean',
        expression: {
          kind: 'healthCompare',
          target: { kind: 'mainCharacter' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 0.99 },
        },
      },
      data_6: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'context', key: 'tar' },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 2,
        },
      },
      data_7: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'heal_const', fallback: 0 },
      },
      data_8: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_7' },
          operator: 'greater',
          right: { kind: 'constant', value: 0 },
        },
      },
      data_9: { type: 'number', expression: { kind: 'blackboard', key: 'usp' } },
      data_10: {
        type: 'boolean',
        expression: { kind: 'checkActionResult', action: { $sequence: 'checkCondition_16' } },
      },
      data_11: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      data_12: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_combo_skill: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_combo_skillActionGraph,
  key: 'chr_0013_aglina_combo_skill',
  element: 'nature',
  blackboard: {
    atk_scale: [1.4, 1.54, 1.68, 1.82, 1.96, 2.1, 2.24, 2.38, 2.52, 2.7, 2.91, 3.15],
    heal_const: 0,
    heal_scale: 0,
    poise: 5,
    usp: 10,
  },
  timelineBlockFrames: 73,
  naturalDurationFrames: 130,
  exclusiveFrame: 72,
  offsetRecordFrame: 0,
  dontInterruptCombo: true,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 0, endFrame: 0, sequence: { $sequence: 'ifElse_7' } },
    { startFrame: 48, endFrame: 50, sequence: { $sequence: 'findTargets_22' } },
    { startFrame: 0, endFrame: 15, sequence: { $sequence: 'startTimeDilation_23' } },
    { startFrame: 53, endFrame: 72, sequence: { $sequence: 'reachSkillOperableBoundary_24' } },
    { startFrame: 53, endFrame: 72, sequence: { $sequence: 'reachSkillOperableBoundary_25' } },
  ],
  defaultTarget: 'owner',
  cooldownFrames: [600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 570],
  skillType: 'comboSkill',
  levelSource: 'comboSkill',
  nativeSkillType: 'comboSkill',
};

export const gilbertaChr_0013_aglina_ultimate_skillActionGraph = {
  main: {
    nodes: {
      startTimeDilation_1: {
        action: {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'entity',
            durationSeconds: { kind: 'constant', value: 1 },
            slot: 'TimeDilation/Layer/Entity/HitStop',
            priority: 10,
            curve: { kind: 'named', key: 'RESETto1' },
            finishByAction: false,
            targets: [{ kind: 'owner' }],
          },
        },
        next: null,
      },
      createSpatialPointTargets_6: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'triggerpos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'triggerpos' },
          },
        },
        next: null,
      },
      createSpatialPointTargets_7: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'triggerpos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'owner' },
          },
        },
        next: 'createSpatialPointTargets_6',
      },
      createSpatialPointTargets_4: {
        action: {
          kind: 'createSpatialPointTargets',
          parameters: {
            saveToContextKey: 'triggerpos',
            count: { kind: 'constant', value: 1 },
            origin: { kind: 'context', key: 'main_char' },
          },
        },
        next: 'createSpatialPointTargets_6',
      },
      findCharacterTeamTargets_5: {
        action: {
          kind: 'findCharacterTeamTargets',
          parameters: { saveToContextKey: 'main_char', selection: { kind: 'controlledOperator' } },
        },
        next: 'createSpatialPointTargets_4',
      },
      ifElse_11: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_1' },
          whenTrue: { $sequence: 'findCharacterTeamTargets_5' },
          whenFalse: { $sequence: 'createSpatialPointTargets_7' },
        },
        next: null,
      },
      copyContextTargets_10: {
        action: {
          kind: 'copyContextTargets',
          parameters: {
            source: { kind: 'mainTarget', owner: { kind: 'owner' } },
            saveToContextKey: 'triggerpos',
          },
        },
        next: 'createSpatialPointTargets_6',
      },
      ifElse_12: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'copyContextTargets_10' },
          whenFalse: { $sequence: 'ifElse_11' },
        },
        next: null,
      },
      hideUi_13: { action: { kind: 'hideUi', parameters: { onlyBlockInput: false } }, next: null },
      startUltimateTimeDilation_14: {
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
      dealDamage_15: {
        action: {
          kind: 'dealDamage',
          parameters: {
            attacker: 'actionSource',
            target: { kind: 'context', key: 'targets' },
            damageType: 'nature',
            attackScale: { kind: 'valueNode', nodeId: 'data_3' },
            tags: ['ultimateSkill', 'canBreakWeakness'],
            stagger: { kind: 'valueNode', nodeId: 'data_4' },
          },
        },
        next: null,
      },
      applyElementalInfliction_16: {
        action: {
          kind: 'applyElementalInfliction',
          parameters: {
            element: 'nature',
            isExtra: false,
            target: { kind: 'context', key: 'targets' },
          },
        },
        next: 'dealDamage_15',
      },
      findTargets_17: {
        action: {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'owner' },
            center: { kind: 'context', key: 'triggerpos' },
            query: {
              kind: 'factionHitBox',
              factionTarget: 'anti',
              owner: { kind: 'owner' },
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
            saveToContextKey: 'targets',
          },
        },
        next: 'applyElementalInfliction_16',
      },
      spawnAbilityEntity_18: {
        action: {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'triggerpos' },
            abilityEntityId: 'abilityentity_chr_0013_aglina_ultimate_skill',
            childSkillId: 'chr_0013_aglina_ultimate_skill_abilityrange',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
            overrideDurationSeconds: { kind: 'valueNode', nodeId: 'data_5' },
          },
        },
        next: null,
      },
      storeSourceAttributeValue_19: {
        action: {
          kind: 'storeSourceAttributeValue',
          parameters: {
            target: { kind: 'source' },
            attribute: { kind: 'specific', key: 'intellect' },
            stage: 'finalNonConverted',
            useFloor: false,
            divisor: { kind: 'constant', value: 1 },
            multiplier: { kind: 'valueNode', nodeId: 'data_6' },
            base: { kind: 'valueNode', nodeId: 'data_7' },
            targetKey: 'final_resistance_scalar_inair',
          },
        },
        next: 'spawnAbilityEntity_18',
      },
      storeSourceAttributeValue_20: {
        action: {
          kind: 'storeSourceAttributeValue',
          parameters: {
            target: { kind: 'source' },
            attribute: { kind: 'specific', key: 'intellect' },
            stage: 'finalNonConverted',
            useFloor: false,
            divisor: { kind: 'constant', value: 1 },
            multiplier: { kind: 'valueNode', nodeId: 'data_8' },
            base: { kind: 'valueNode', nodeId: 'data_9' },
            targetKey: 'final_resistance_scalar',
          },
        },
        next: 'storeSourceAttributeValue_19',
      },
      applyBuff_21: {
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
      reachSkillOperableBoundary_22: {
        action: {
          kind: 'reachSkillOperableBoundary',
          parameters: { skillIds: ['chr_0013_aglina_normal_skill', 'chr_0013_aglina_combo_skill'] },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'entityCountCompare',
          target: { kind: 'mainCharacter' },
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
          target: { kind: 'mainTarget', owner: { kind: 'owner' } },
          containsHittableTarget: false,
          excludeDeadEntity: false,
          operator: 'greaterOrEqual',
          value: 1,
        },
      },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'atk_scale' } },
      data_4: { type: 'number', expression: { kind: 'blackboard', key: 'poise' } },
      data_5: { type: 'number', expression: { kind: 'blackboard', key: 'duration' } },
      data_6: { type: 'number', expression: { kind: 'blackboard', key: 'wisd_increase_inair' } },
      data_7: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'resistance_scalar_inair' },
      },
      data_8: { type: 'number', expression: { kind: 'blackboard', key: 'wisd_increase' } },
      data_9: { type: 'number', expression: { kind: 'blackboard', key: 'resistance_scalar' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_ultimate_skill: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_ultimate_skillActionGraph,
  key: 'chr_0013_aglina_ultimate_skill',
  element: 'nature',
  blackboard: {
    atk_scale: [3.33, 3.67, 4, 4.33, 4.67, 5, 5.34, 5.67, 6, 6.42, 6.92, 7.5],
    duration: 5,
    final_resistance_scalar: 0,
    final_resistance_scalar_inair: 0,
    move_speed_scalar: 0.8,
    poise: 20,
    potential2: 0,
    potential2_onceadd: 0,
    resistance_scalar: 0,
    resistance_scalar_inair: 0,
    spell_vulnerable_perstack: 0.1,
    spell_vulnerable_rate: [0.18, 0.18, 0.18, 0.22, 0.22, 0.22, 0.26, 0.26, 0.26, 0.3, 0.3, 0.3],
    wisd_increase: 0,
    wisd_increase_inair: 0,
  },
  timelineBlockFrames: 86,
  naturalDurationFrames: 116,
  exclusiveFrame: 85,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [
    { startFrame: 0, endFrame: 3, sequence: { $sequence: 'startTimeDilation_1' } },
    { startFrame: 0, endFrame: 0, sequence: { $sequence: 'ifElse_12' } },
    { startFrame: 0, endFrame: 53, sequence: { $sequence: 'hideUi_13' } },
    { startFrame: 0, endFrame: 52, sequence: { $sequence: 'startUltimateTimeDilation_14' } },
    { startFrame: 60, endFrame: 60, sequence: { $sequence: 'findTargets_17' } },
    { startFrame: 60, endFrame: 65, sequence: { $sequence: 'storeSourceAttributeValue_20' } },
    { startFrame: 0, endFrame: 85, sequence: { $sequence: 'applyBuff_21' } },
    { startFrame: 64, endFrame: 91, sequence: { $sequence: 'reachSkillOperableBoundary_22' } },
  ],
  defaultTarget: 'enemy',
  cooldownFrames: 600,
  costs: [{ resource: 'ultimateEnergy', value: 90 }],
  skillType: 'ultimate',
  levelSource: 'ultimate',
  nativeSkillType: 'ultimateSkill',
};

export const gilbertaCommon_character_perfect_dodgeActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaCommon_character_perfect_dodge: SkillDefinition = {
  actionGraph: gilbertaCommon_character_perfect_dodgeActionGraph,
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

export const gilbertaChr_0013_aglina_plunging_attack_startActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

export const gilbertaChr_0013_aglina_plunging_attack_start: SkillDefinition = {
  actionGraph: gilbertaChr_0013_aglina_plunging_attack_startActionGraph,
  key: 'chr_0013_aglina_plunging_attack_start',
  element: 'physical',
  blackboard: {},
  timelineBlockFrames: 1501,
  naturalDurationFrames: 1500,
  exclusiveFrame: 1500,
  offsetRecordFrame: 0,
  costFrame: 0,
  scheduledSequences: [],
  defaultTarget: 'enemy',
  skillType: 'plungingAttack',
  nativeSkillType: 'attack',
  levelSource: 'basicAttack',
};

const gilbertaPassive1ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0013_aglina_talent_0',
                blackboardAssignments: { add: { kind: 'valueNode', nodeId: 'data_1' } },
              },
            ],
            targets: { kind: 'fixed', target: 'caster' },
            inheritSourceSkillCastInfo: false,
          },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'number', expression: { kind: 'blackboard', key: 'add' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaPassive1: OperatorPassiveSkillDefinition = {
  key: 'chr_0013_aglina_talent_0',
  blackboard: { add: [0.04, 0.07] },
  enableSequence: { $sequence: 'applyBuff_1' },
  actionGraph: gilbertaPassive1ActionGraph,
};

const gilbertaComboCondition1ActionGraph = {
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
          kind: 'eventBuffTagsMatch',
          match: 'hasAny',
          buffTags: ['Skill/Character/Common/SpellStatus'],
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaComboCondition1: ComboSkillConditionDefinition = {
  key: 'native-combo:0',
  skillKey: 'chr_0013_aglina_combo_skill',
  event: 'addedBuff',
  immediately: false,
  initialValues: null,
  sequence: { $sequence: 'checkCondition_2' },
  actionGraph: gilbertaComboCondition1ActionGraph,
};

const gilbertaBuff1ActionGraph = {
  main: {
    nodes: {
      finishOwner_1: {
        action: { kind: 'finishOwner', parameters: { targets: { kind: 'owner' } } },
        next: null,
      },
      checkCondition_2: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_1' } },
        },
        next: 'finishOwner_1',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'healthCompare',
          target: { kind: 'source' },
          valueType: 'ratio',
          operator: 'lessOrEqual',
          value: { kind: 'constant', value: 0 },
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff1: SkillBuffDefinition = {
  stackingType: 'unlimited',
  priority: 0,
  maxStackCount: 1,
  triggerIntervalSeconds: 0.15,
  waitFirstTriggerInterval: false,
  maxTriggerCount: -1,
  applyTags: [],
  extendTags: [],
  blackboard: {},
  attributeModifiers: [],
  lifecycleSequences: { trigger: [{ $sequence: 'checkCondition_2' }] },
  actionGraph: gilbertaBuff1ActionGraph,
};

const gilbertaBuff2ActionGraph = {
  main: {
    nodes: {
      aura_1: {
        action: {
          kind: 'aura',
          parameters: {
            targets: { kind: 'characterTeam', excludeOwner: false },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: false,
            buffs: [
              {
                buffId: 'buff_chr_0013_aglina_talent_0_effectbuff',
                blackboardAssignments: { add: { kind: 'valueNode', nodeId: 'data_1' } },
                stringBlackboardAssignments: {},
              },
            ],
          },
          onEnter: { $sequence: null },
          onExit: { $sequence: null },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'number', expression: { kind: 'blackboard', key: 'add' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff2: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  applyTags: [],
  extendTags: [],
  blackboard: { add: 0 },
  attributeModifiers: [],
  lifecycleSequences: { enable: [{ $sequence: 'aura_1' }] },
  actionGraph: gilbertaBuff2ActionGraph,
};

const gilbertaBuff3ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0013_aglina_talent_0_effectbuff_Add',
                copiedBlackboardAssignments: { add: 'add' },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
          },
        },
        next: null,
      },
      checkCondition_2: {
        action: {
          kind: 'checkCondition',
          parameters: { condition: { kind: 'conditionNode', nodeId: 'data_1' } },
        },
        next: 'applyBuff_1',
      },
    },
    dataNodes: {
      data_1: {
        type: 'boolean',
        expression: {
          kind: 'operatorRoleIn',
          target: { kind: 'owner' },
          roles: ['guard', 'supporter', 'caster'],
        },
      },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff3: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  applyTags: ['Skill/Character/chr_0013_aglina/AglinaTalent0'],
  extendTags: [],
  blackboard: { add: 0 },
  attributeModifiers: [],
  lifecycleSequences: { start: [{ $sequence: 'checkCondition_2' }] },
  actionGraph: gilbertaBuff3ActionGraph,
};

const gilbertaBuff4ActionGraph = {
  main: { nodes: {} },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff4: SkillBuffDefinition = {
  stackingType: 'unique',
  priority: 0,
  maxStackCount: 1,
  applyTags: ['Skill/Character/chr_0013_aglina/AglinaTalent0'],
  extendTags: [],
  blackboard: { add: 0 },
  attributeModifiers: [
    { attribute: 'UltimateSpGainScalar', slot: 'baseAddition', value: { blackboardKey: 'add' } },
  ],
  actionGraph: gilbertaBuff4ActionGraph,
};

const gilbertaBuff5ActionGraph = {
  main: {
    nodes: {
      readBuffStackCount_2: {
        action: {
          kind: 'readBuffStackCount',
          parameters: {
            target: { kind: 'inputTarget' },
            outputKey: 'BuffStack',
            query: {
              kind: 'tag',
              tagQueryType: 'hasAny',
              buffTags: ['Skill/Character/Common/NoGuard'],
            },
          },
        },
        next: null,
      },
      modifyActionValue_4: {
        action: {
          kind: 'modifyActionValue',
          parameters: { key: 'BuffStack', operation: 'add', value: { kind: 'constant', value: 1 } },
        },
        next: null,
      },
      modifyActionValue_6: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'BuffStack',
            operation: 'multiply',
            value: { kind: 'constant', value: 2 },
          },
        },
        next: null,
      },
      ifElse_7: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_2' },
          whenTrue: { $sequence: 'modifyActionValue_4' },
          whenFalse: { $sequence: null },
        },
        next: 'modifyActionValue_6',
      },
      applyBuff_8: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_chr_0013_aglina_ultimate_spell_vulnerable',
                copiedBlackboardAssignments: { rate: 'FinalRate' },
              },
            ],
            targets: { kind: 'inputTarget' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
      modifyActionValue_9: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'FinalRate',
            operation: 'multiply',
            value: { kind: 'valueNode', nodeId: 'data_3' },
          },
        },
        next: 'applyBuff_8',
      },
      modifyActionValue_10: {
        action: {
          kind: 'modifyActionValue',
          parameters: { key: 'BuffStack', operation: 'add', value: { kind: 'constant', value: 1 } },
        },
        next: 'modifyActionValue_9',
      },
      modifyActionValue_11: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'BuffStack',
            operation: 'multiply',
            value: { kind: 'valueNode', nodeId: 'data_4' },
          },
        },
        next: 'modifyActionValue_10',
      },
      ifElse_12: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_6' },
          whenTrue: { $sequence: 'ifElse_7' },
          whenFalse: { $sequence: null },
        },
        next: 'modifyActionValue_11',
      },
      ifElse_13: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'conditionNode', nodeId: 'data_7' },
          whenTrue: { $sequence: 'readBuffStackCount_2' },
          whenFalse: { $sequence: null },
        },
        next: 'ifElse_12',
      },
      modifyActionValue_14: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'BuffStack',
            operation: 'assign',
            value: { kind: 'constant', value: 0 },
          },
        },
        next: 'ifElse_13',
      },
      modifyActionValue_15: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'FinalRate',
            operation: 'assign',
            value: { kind: 'valueNode', nodeId: 'data_8' },
          },
        },
        next: 'modifyActionValue_14',
      },
      applyBuff_16: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_slow',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: -1 },
                  rate: { kind: 'valueNode', nodeId: 'data_9' },
                },
              },
            ],
            targets: { kind: 'inputTarget' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            finishByAction: true,
          },
        },
        next: null,
      },
    },
    dataNodes: {
      data_1: { type: 'number', expression: { kind: 'blackboard', key: 'BuffStack', fallback: 0 } },
      data_2: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_1' },
          operator: 'lessOrEqual',
          right: { kind: 'constant', value: 3 },
        },
      },
      data_3: { type: 'number', expression: { kind: 'blackboard', key: 'BuffStack' } },
      data_4: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'spell_vulnerable_perstack' },
      },
      data_5: {
        type: 'number',
        expression: { kind: 'blackboard', key: 'potential2', fallback: 0 },
      },
      data_6: {
        type: 'boolean',
        expression: {
          kind: 'actionValueCompare',
          left: { kind: 'valueNode', nodeId: 'data_5' },
          operator: 'greater',
          right: { kind: 'constant', value: 0 },
        },
      },
      data_7: {
        type: 'boolean',
        expression: {
          kind: 'buffStackCompare',
          target: { kind: 'inputTarget' },
          compareZeroWhenTargetMissing: true,
          operator: 'greater',
          value: { kind: 'constant', value: 0 },
          tagQueryType: 'hasAny',
          buffTags: ['Skill/Character/Common/NoGuard'],
        },
      },
      data_8: { type: 'number', expression: { kind: 'blackboard', key: 'spell_vulnerable_rate' } },
      data_9: { type: 'number', expression: { kind: 'blackboard', key: 'move_speed_scalar' } },
    },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff5: SkillBuffDefinition = {
  stackingType: 'stack',
  priority: 0,
  maxStackCount: 1,
  presentation: {
    icon: 'endaxis:icons/icon_battle_buff_def_down',
    showInHeadBarCommon: false,
    showInHeadBarAttached: false,
  },
  applyTags: ['Status/PauseAirborne'],
  extendTags: [],
  blackboard: {
    BuffStack: 0,
    FinalRate: 0,
    move_speed_scalar: 0,
    potential2: 0,
    spell_vulnerable_perstack: 0,
    spell_vulnerable_rate: 0,
  },
  attributeModifiers: [],
  lifecycleSequences: {
    enable: [{ $sequence: 'modifyActionValue_15' }, { $sequence: 'applyBuff_16' }],
  },
  actionGraph: gilbertaBuff5ActionGraph,
};

const gilbertaBuff6ActionGraph = {
  main: {
    nodes: {
      applyBuff_1: {
        action: {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'buff_common_affixes_vulnerable_spell',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: -1 },
                  rate: { kind: 'valueNode', nodeId: 'data_1' },
                },
              },
            ],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
            inheritSourceSkillCastInfo: true,
            asChildBuff: true,
          },
        },
        next: null,
      },
    },
    dataNodes: { data_1: { type: 'number', expression: { kind: 'blackboard', key: 'rate' } } },
  },
  macros: {},
} as const satisfies ActionGraphResourceDefinition;

const gilbertaBuff6: SkillBuffDefinition = {
  stackingType: 'stack',
  priority: 0,
  maxStackCount: 1,
  applyTags: [],
  extendTags: [],
  blackboard: { rate: 0 },
  attributeModifiers: [],
  lifecycleSequences: { enable: [{ $sequence: 'applyBuff_1' }] },
  actionGraph: gilbertaBuff6ActionGraph,
};

export const gilberta: OperatorDefinition = {
  slug: 'gilberta',
  gameId: 'GILBERTA',
  rarity: 6,
  weaponType: 'funnel',
  element: 'nature',
  characterTypeId: 'Natural',
  role: 'supporter',
  mainAttribute: 'will',
  secondaryAttribute: 'intellect',
  attributes: {
    strength: [
      9.07216494845364, 26.3092783505155, 44.4536082474227, 62.5979381443299, 80.7422680412371,
      89.8144329896907,
    ],
    agility: [
      9.3814432989691, 27.2061855670103, 45.9690721649485, 64.7319587628866, 83.4948453608247,
      92.8762886597938,
    ],
    intellect: [
      16.1030927835051, 39.8129181569536, 64.7706290763729, 89.7283399957923, 114.686050915212,
      127.164906374921,
    ],
    will: [
      20.4123711340206, 52.7199663370504, 86.7279612876081, 120.735956238166, 154.743951188723,
      171.747948664002,
    ],
    baseAttack: [30, 94, 161, 228, 296, 329],
    baseHealth: [500, 1566, 2689, 3811, 4934, 5495],
  },
  skills: [
    gilbertaChr_0013_aglina_attack1,
    gilbertaChr_0013_aglina_attack2,
    gilbertaChr_0013_aglina_attack3,
    gilbertaChr_0013_aglina_attack4,
    gilbertaChr_0013_aglina_power_attack,
    gilbertaChr_0013_aglina_plunging_attack_end,
    gilbertaChr_0013_aglina_normal_skill,
    gilbertaChr_0013_aglina_combo_skill,
    gilbertaChr_0013_aglina_ultimate_skill,
    gilbertaCommon_character_perfect_dodge,
    gilbertaChr_0013_aglina_plunging_attack_start,
  ],
  skillGroups: [
    {
      key: 'basicAttack',
      operationType: 'basicAttack',
      skillIds: [
        'chr_0013_aglina_attack1',
        'chr_0013_aglina_attack2',
        'chr_0013_aglina_attack3',
        'chr_0013_aglina_attack4',
      ],
    },
    { key: 'finisher', operationType: 'finisher', skillIds: ['chr_0013_aglina_power_attack'] },
    {
      key: 'plungingAttack',
      operationType: 'plungingAttack',
      skillIds: ['chr_0013_aglina_plunging_attack_end'],
    },
    {
      key: 'battleSkill',
      operationType: 'battleSkill',
      skillIds: ['chr_0013_aglina_normal_skill'],
    },
    { key: 'ultimate', operationType: 'ultimate', skillIds: ['chr_0013_aglina_ultimate_skill'] },
    { key: 'comboSkill', operationType: 'comboSkill', skillIds: ['chr_0013_aglina_combo_skill'] },
  ],
  dodgeSkillId: 'common_character_perfect_dodge',
  plungingAttack: {
    startSkillId: 'chr_0013_aglina_plunging_attack_start',
    endSkillId: 'chr_0013_aglina_plunging_attack_end',
    startDurationSeconds: 0.633,
    endDurationSeconds: 1.267,
  },
  dashBuffs: [
    { buffId: 'buff_common_dash', blackboard: { dodgeSkillId: 'common_character_perfect_dodge' } },
  ],
  skillSlots: [
    { key: 'battleSkill', baseSkillKey: 'chr_0013_aglina_normal_skill', replacementSkillKeys: [] },
    { key: 'comboSkill', baseSkillKey: 'chr_0013_aglina_combo_skill', replacementSkillKeys: [] },
    { key: 'ultimate', baseSkillKey: 'chr_0013_aglina_ultimate_skill', replacementSkillKeys: [] },
  ],
  playerActionRoutes: {
    basicAttack: {
      kind: 'basicAttack',
      skillKeys: [
        'chr_0013_aglina_attack1',
        'chr_0013_aglina_attack2',
        'chr_0013_aglina_attack3',
        'chr_0013_aglina_attack4',
        'chr_0013_aglina_plunging_attack_end',
        'chr_0013_aglina_power_attack',
      ],
      normalAttackSkillKeys: [
        'chr_0013_aglina_attack1',
        'chr_0013_aglina_attack2',
        'chr_0013_aglina_attack3',
        'chr_0013_aglina_attack4',
      ],
      defaultSkillKey: 'chr_0013_aglina_attack1',
    },
    battleSkill: { kind: 'skillSlot', skillSlotKey: 'battleSkill' },
    comboSkill: { kind: 'skillSlot', skillSlotKey: 'comboSkill' },
    ultimate: { kind: 'skillSlot', skillSlotKey: 'ultimate' },
  },
  comboSkillConditions: [gilbertaComboCondition1],
  comboSkillPriority: 'default',
  talents: [
    { levels: 2, passiveSkills: [gilbertaPassive1] },
    {
      levels: 2,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_normal_skill',
          blackboardKey: 'heal_scale',
          operation: 'assign',
          value: [0.6, 0.9],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_normal_skill',
          blackboardKey: 'heal_const',
          operation: 'assign',
          value: [72, 108],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_combo_skill',
          blackboardKey: 'heal_scale',
          operation: 'assign',
          value: [0.6, 0.9],
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_combo_skill',
          blackboardKey: 'heal_const',
          operation: 'assign',
          value: [72, 108],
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
          skillKey: 'chr_0013_aglina_normal_skill',
          blackboardKey: 'potential',
          operation: 'assign',
          value: 1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_normal_skill',
          blackboardKey: 'radiusadd_display',
          operation: 'assign',
          value: 0.2,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_normal_skill',
          blackboardKey: 'radius',
          operation: 'assign',
          value: 6.3,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_ultimate_skill',
          blackboardKey: 'potential2',
          operation: 'assign',
          value: 1,
        },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_ultimate_skill',
          blackboardKey: 'potential2_onceadd',
          operation: 'assign',
          value: 0.1,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        {
          kind: 'patchPassiveBlackboard',
          passiveSkillKey: 'chr_0013_aglina_talent_0',
          blackboardKey: 'add',
          operation: 'add',
          value: 0.05,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        {
          kind: 'multiplySkillCost',
          skillKey: 'chr_0013_aglina_ultimate_skill',
          resource: 'ultimateEnergy',
          multiplier: 0.85,
        },
      ],
    },
    {
      levels: 1,
      modifiers: [
        { kind: 'addSkillCooldownFrames', skillKey: 'chr_0013_aglina_combo_skill', frames: -60 },
        {
          kind: 'patchSkillBlackboard',
          skillKey: 'chr_0013_aglina_combo_skill',
          blackboardKey: 'atk_scale',
          operation: 'multiply',
          value: 1.3,
        },
      ],
    },
  ],
  buffDefinitions: {
    buff_chr_0013_aglina_normal_skill_monitor: gilbertaBuff1,
    buff_chr_0013_aglina_talent_0: gilbertaBuff2,
    buff_chr_0013_aglina_talent_0_effectbuff: gilbertaBuff3,
    buff_chr_0013_aglina_talent_0_effectbuff_Add: gilbertaBuff4,
    buff_chr_0013_aglina_ultimate_skill: gilbertaBuff5,
    buff_chr_0013_aglina_ultimate_spell_vulnerable: gilbertaBuff6,
  },
  abilityEntityDefinitions: {
    abilityentity_chr_0013_aglina_normal_skill: {
      faction: 'good',
      bornTags: [
        'Immune/Damage',
        'SelectCategory/Unmarkable',
        'SelectCategory/UnSkillManualSelectable',
        'SelectCategory/UnSkillAutoSelectable',
        'Category/EnergyShard/Pulse',
      ],
      lifetime: { kind: 'limited', durationSeconds: 6 },
      childSkill: {
        actionGraph: {
          main: {
            nodes: {
              findTargets_1: {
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
                    continuousIntervalSeconds: 0.0333333351,
                  },
                },
                next: null,
              },
              pull_2: {
                action: {
                  kind: 'pull',
                  parameters: {
                    targets: { kind: 'inputTarget' },
                    destination: { kind: 'owner' },
                    targetType: 'Enemy',
                    alwaysNext: false,
                  },
                },
                next: null,
              },
              repeatEachTick_3: {
                action: {
                  kind: 'repeatEachTick',
                  parameters: {
                    nativeChanneling: {
                      catchUpMissedTicks: false,
                      target: { kind: 'context', key: 'tar' },
                      executeEachFrame: true,
                      triggerIntervalSeconds: 0.033,
                      maxCountPerTarget: -1,
                      targetTriggerIntervalSeconds: 0,
                    },
                  },
                  body: { $sequence: 'pull_2' },
                },
                next: null,
              },
              applyBuff_4: {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'buff_chr_0013_aglina_normal_skill_monitor' }],
                    targets: { kind: 'owner' },
                    source: { kind: 'source' },
                    inheritSourceSkillCastInfo: true,
                    finishByAction: true,
                  },
                },
                next: null,
              },
            },
          },
          macros: {},
        },
        skillId: 'chr_0013_aglina_normal_skill_abilityrange',
        nativeSkillType: 'normalSkill',
        naturalDurationFrames: 93,
        castResource: {
          costFrame: 0,
          cooldownSeconds: 0,
          maxChargeTime: 1,
          cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
        },
        blackboard: {},
        scheduledSequences: [
          { startFrame: 0, endFrame: 93, sequence: { $sequence: 'findTargets_1' } },
          { startFrame: 0, endFrame: 93, sequence: { $sequence: 'repeatEachTick_3' } },
          { startFrame: 0, endFrame: 93, sequence: { $sequence: 'applyBuff_4' } },
        ],
      },
    },
    abilityentity_chr_0013_aglina_ultimate_skill: {
      faction: 'good',
      bornTags: [
        'Immune/Damage',
        'SelectCategory/Unmarkable',
        'SelectCategory/UnSkillManualSelectable',
        'SelectCategory/UnSkillAutoSelectable',
        'Category/EnergyShard/Pulse',
      ],
      lifetime: { kind: 'limited', durationSeconds: 6 },
      childSkill: {
        actionGraph: {
          main: {
            nodes: {
              aura_1: {
                action: {
                  kind: 'aura',
                  parameters: {
                    targets: { kind: 'enemyByTags', tagQueryType: 'hasAll', tags: [] },
                    source: { kind: 'source' },
                    inheritSourceSkillCastInfo: true,
                    buffs: [
                      {
                        buffId: 'buff_chr_0013_aglina_ultimate_skill',
                        blackboardAssignments: {
                          FinalRate: { kind: 'valueNode', nodeId: 'data_1' },
                          spell_vulnerable_rate: { kind: 'valueNode', nodeId: 'data_2' },
                          potential2: { kind: 'valueNode', nodeId: 'data_3' },
                          BuffStack: { kind: 'valueNode', nodeId: 'data_4' },
                          spell_vulnerable_perstack: { kind: 'valueNode', nodeId: 'data_5' },
                          move_speed_scalar: { kind: 'valueNode', nodeId: 'data_6' },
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
            },
            dataNodes: {
              data_1: { type: 'number', expression: { kind: 'blackboard', key: 'FinalRate' } },
              data_2: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'spell_vulnerable_rate' },
              },
              data_3: { type: 'number', expression: { kind: 'blackboard', key: 'potential2' } },
              data_4: { type: 'number', expression: { kind: 'blackboard', key: 'BuffStack' } },
              data_5: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'spell_vulnerable_perstack' },
              },
              data_6: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'move_speed_scalar' },
              },
            },
          },
          macros: {},
        },
        skillId: 'chr_0013_aglina_ultimate_skill_abilityrange',
        nativeSkillType: 'normalSkill',
        naturalDurationFrames: 180,
        castResource: {
          costFrame: 0,
          cooldownSeconds: 0,
          maxChargeTime: 1,
          cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
        },
        blackboard: {
          BuffStack: 0,
          FinalRate: 0,
          move_speed_scalar: 1,
          potential2: 0,
          spell_vulnerable_perstack: 0,
          spell_vulnerable_rate: 0,
        },
        scheduledSequences: [{ startFrame: 0, endFrame: 180, sequence: { $sequence: 'aura_1' } }],
      },
    },
  },
  conversionSupport: { completeness: 'complete', missingCapabilities: [] },
} as const satisfies OperatorDefinition;

export default gilberta;
