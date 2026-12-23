import type { ActionGraphImports } from './actionGraphImports';
import { inlineEntityPath } from '../combat/timeline/deriveHitId';
import type { ActionGraphReference } from '../../../packages/game-data-contract/src/actionGraph';
import type { CombatStepKind, LevelValues } from '../game-data/operatorDefinition';
import { isCombatStepKind } from '../action-graph/actionGraphValidation';
import type {
  CompiledGraphEntry,
  ResolvedCombatStepForKind,
  ResolvedCombatStepParameters,
} from './combatProgram';
import type {
  CompiledGraphStepForKind,
  CompiledStepParameters,
  CompiledValueInput,
} from './compiledGraphData';
import { resolveLevelValue, resolveLevelValueOrActionOperand } from './compileActionValues';
import type { createAbilityEntityCompiler } from './compileAbilityEntity';

/** 控制节点的出口保留同一张图内的引用，由执行器在进入对应分支时绑定。 */
type GraphControlKind =
  | 'conditional'
  | 'checkCondition'
  | 'invertNextResult'
  | 'jumpTimeline'
  | 'ifElse'
  | 'anyCondition'
  | 'switch'
  | 'once'
  | 'repeatEachTick'
  | 'forEachContextTarget'
  | 'listenForCombatEvents'
  | 'listenForTagQuery'
  | 'playAnimation'
  | 'showComboRingQte'
  | 'physicsCast';

type BoundAction = ResolvedCombatStepForKind<Exclude<CombatStepKind, GraphControlKind | 'aura'>>;

export type CompiledGraphOperation =
  BoundAction | Omit<ResolvedCombatStepForKind<'physicsCast'>, 'whenHit' | 'whenMiss'>;

export type CompiledGraphAction =
  | BoundAction
  | CompiledGraphStepForKind<GraphControlKind>
  | (Omit<CompiledGraphStepForKind<'aura'>, 'parameters'> & {
      readonly parameters: ResolvedCombatStepParameters['aura'];
    });

/** 同一张图的等级、回调与实体编译作用域只建立一次。 */
export function createActionCompiler(
  skillLevel: number,
  definitions: ReturnType<typeof createAbilityEntityCompiler>,
  compileEntry: (entry: ActionGraphReference, path: string) => CompiledGraphEntry,
  imports: ActionGraphImports,
) {
  function withBuffs<T extends Pick<CompiledStepParameters['applyBuff'], 'buffs'>>(
    parameters: T,
    path: string,
  ) {
    const buffs: ResolvedCombatStepParameters['applyBuff']['buffs'] = parameters.buffs.map(
      ({ blackboardAssignments, ...entry }, index) => {
        if (blackboardAssignments === undefined) return entry;
        return {
          ...entry,
          blackboardAssignments: Object.fromEntries(
            Object.entries(blackboardAssignments).map(([key, value]) => [
              key,
              typeof value === 'object' && 'kind' in value
                ? value
                : {
                    kind: 'constant' as const,
                    value: resolveLevelValue(
                      value,
                      skillLevel,
                      `${path}.parameters.buffs[${index}].blackboardAssignments.${key}`,
                    ),
                  },
            ]),
          ),
        };
      },
    );
    return { ...parameters, buffs };
  }

  return function compileAction(
    step: CompiledGraphStepForKind<CombatStepKind>,
    path: string,
  ): CompiledGraphAction {
    const value = (field: string, input: LevelValues | CompiledValueInput) =>
      resolveLevelValueOrActionOperand(input, skillLevel, `${path}.parameters.${field}`);

    function recovery<T extends CompiledStepParameters['recoverPoise']>(parameters: T) {
      return parameters.amount === undefined
        ? {
            ...parameters,
            multiplier: value('multiplier', parameters.multiplier),
            addition: value('addition', parameters.addition),
          }
        : { ...parameters, amount: value('amount', parameters.amount) };
    }

    switch (step.kind) {
      case 'dealDamage': {
        const {
          attackScale,
          calculationMultiplier,
          calculationAddition,
          calculationValue,
          calculationValueScale,
          stagger,
          staggerMultiplier,
          ...fixed
        } = step.parameters;
        return {
          ...step,
          parameters: {
            ...fixed,
            attackScale: value('attackScale', attackScale),
            ...(calculationMultiplier === undefined
              ? {}
              : {
                  calculationMultiplier: resolveLevelValue(
                    calculationMultiplier,
                    skillLevel,
                    `${path}.parameters.calculationMultiplier`,
                  ),
                }),
            ...(calculationAddition === undefined
              ? {}
              : { calculationAddition: value('calculationAddition', calculationAddition) }),
            ...(calculationValue === undefined
              ? {}
              : { calculationValue: value('calculationValue', calculationValue) }),
            ...(calculationValueScale === undefined
              ? {}
              : { calculationValueScale: value('calculationValueScale', calculationValueScale) }),
            ...(stagger === undefined ? {} : { stagger: value('stagger', stagger) }),
            ...(staggerMultiplier === undefined
              ? {}
              : { staggerMultiplier: value('staggerMultiplier', staggerMultiplier) }),
          },
        };
      }
      case 'dealStagger': {
        const { value: amount, valueMultiplier, ...fixed } = step.parameters;
        return {
          ...step,
          parameters: {
            ...fixed,
            value: value('value', amount),
            ...(valueMultiplier === undefined
              ? {}
              : { valueMultiplier: value('valueMultiplier', valueMultiplier) }),
          },
        };
      }
      case 'heal':
        return { ...step, parameters: recovery(step.parameters) };
      case 'recoverPoise':
        return { ...step, parameters: recovery(step.parameters) };
      case 'changeResource': {
        const { amount, coefficient, ...fixed } = step.parameters;
        return {
          ...step,
          parameters: {
            ...fixed,
            amount: value('amount', amount),
            ...(coefficient === undefined
              ? {}
              : { coefficient: value('coefficient', coefficient) }),
          },
        };
      }
      case 'gainSquadUltimateEnergyFromSkillCost':
        return {
          ...step,
          parameters: {
            coefficient: resolveLevelValue(
              step.parameters.coefficient,
              skillLevel,
              `${path}.parameters.coefficient`,
            ),
          },
        };
      case 'setHealthFloor': {
        const { afterSet, ...action } = step;
        return afterSet === undefined
          ? action
          : {
              ...action,
              afterSet: compileEntry(afterSet, `${path}.afterSet`),
            };
      }
      case 'spawnAbilityEntity': {
        const { abilityEntityId, definition } = step.parameters;
        const entity = definition
          ? definitions.entity(definition, inlineEntityPath(path))
          : imports.getEntity(abilityEntityId);
        if (!entity)
          throw new Error(`${path}: AbilityEntity definition '${abilityEntityId}' does not exist`);
        return { ...step, parameters: { ...step.parameters, definition: entity } };
      }
      case 'launchProjectile': {
        const parameters = step.parameters;
        const schedule = parameters.schedule ?? {
          endFrame: 0,
          callbacks: step.callbacks.map(route => ({ event: route.event, triggerFrames: [0] })),
        };
        // 运行时使用时点表的下标调用子技能，不能把错位的回调绑定到另一事件。
        if (
          schedule.callbacks.length !== step.callbacks.length ||
          step.callbacks.some((route, index) => schedule.callbacks[index]?.event !== route.event)
        )
          throw new Error(`${path}: projectile schedule does not match compiled callbacks`);
        const recycle = parameters.recycleDelaySeconds ?? 0;
        if (!Number.isFinite(recycle) || recycle < 0)
          throw new RangeError(`${path}: invalid projectile recycle delay`);
        return {
          ...step,
          parameters: {
            ...parameters,
            schedule,
            ...(step.callbacks.some(callback => callback.event === 'hit')
              ? { hit: parameters.hit ?? {} }
              : {}),
          },
          callbacks: step.callbacks.map(({ event, skill }, index) => ({
            event,
            skill: definitions.childSkill(skill, `${path}.callbacks[${index}].skill`),
          })),
        };
      }
      case 'applyBuff':
        if ('definition' in step.parameters)
          throw new Error(`${path}: applyBuff must reference an owner Buff definition`);
        return { ...step, parameters: withBuffs(step.parameters, path) };
      case 'aura':
        return { ...step, parameters: withBuffs(step.parameters, path) };
      default:
        if (!isCombatStepKind(step.kind))
          throw new Error(`${path}: unknown graph action ${JSON.stringify(step)}`);
        return step;
    }
  };
}
