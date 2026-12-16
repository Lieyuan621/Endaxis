import type { ActionTargetQuery } from '../../../../../packages/game-data-contract/src/conditions.ts';
import { projectActionTargetQuery } from '../conditions/combatConditionProjection.ts';
import { projectSelectorBuffValidators } from '../conditions/selectorBuffProjection.ts';
import type { CompiledBuffStepSource } from './combatActionProjectionTypes.ts';
import type { TargetGroupActionSource } from '../../source/targetGroup.ts';
import type { TargetReferenceSource } from '../../source/target.ts';
import { projectNativeTagQueryType } from '../../source/tagQuery.ts';
import { compileTargetGroupAbilityEntityQuerySource } from '../abilities/abilityEntityQuery.ts';
import {
  type ProjectedTargetGroup,
  type CombatActionProjectionContextSource,
  isSingleRemainingEnemyTargetGroup,
  isStaticSingleEnemyTargetGroup,
  isZeroSpaceSingleEnemySmartTargetGroup,
  zeroDistanceValidatorsAlwaysPass,
  actionValueOperand,
  COMPARISON_OPERATORS,
  hasNoTargetSelection,
  isPlainTargetReference,
  isPartyHitBoxTargetGroup,
  isUnfilteredTargetGroup,
  isDynamicSingleEnemyTagTargetGroup,
  projectGameplayTags,
} from '../combatProjectionCommon.ts';
import type {
  CombatStepParameters,
  ActionTargetQuery as IntermediateTargetQuery,
} from '../intermediateDefinitions.ts';

/** 目标组的输出类型供后续动作使用。多个分支可共享输入，写入时才复制。 */
interface TargetGroupProjection {
  readonly steps: readonly CompiledBuffStepSource[];
  readonly state: ReadonlyMap<string, ProjectedTargetGroup>;
}

export function projectTargetGroup(
  write: TargetGroupActionSource,
  targetGroups: ReadonlyMap<string, ProjectedTargetGroup>,
  context: CombatActionProjectionContextSource,
  sourcePath: string,
): TargetGroupProjection {
  if (write.producerType !== 'ContinuousFindTargetAction')
    return projectSingleQuery(write, targetGroups, context, sourcePath);

  const projected = projectSingleQuery(
    { ...write, producerType: 'FindTargetAction', intervalSeconds: null },
    targetGroups,
    context,
    sourcePath,
  );
  const step = projected.steps[0];
  // 单次查询已证明结果无人读取且查询没有副作用时，重复查询也无需调度。
  if (
    projected.steps.length === 0 &&
    (context.unconsumedTargetGroupKeys?.has(write.targetGroupKey) ||
      context.presentationOnlyTargetGroupKeys?.has(write.targetGroupKey)) &&
    !context.materializedTargetGroupKeys?.has(write.targetGroupKey)
  )
    return projected;
  if (
    projected.steps.length !== 1 ||
    step?.kind !== 'findTargets' ||
    write.intervalSeconds === null
  )
    throw new Error(`${sourcePath}: continuous target query requires a runtime query`);
  return {
    ...projected,
    steps: [
      {
        ...step,
        parameters: {
          ...step.parameters,
          continuousIntervalSeconds: write.intervalSeconds,
        },
      },
    ],
  };
}

function projectSingleQuery(
  write: TargetGroupActionSource,
  targetGroups: ReadonlyMap<string, ProjectedTargetGroup>,
  context: CombatActionProjectionContextSource,
  sourcePath: string,
): TargetGroupProjection {
  const queryInputs = context.abilityEntityQueries;
  const saveToContextKey = write.targetGroupKey;
  // 空组有确定类型。转换来源不明时清除旧类型，不能把上一次写入的结论带到下一步。
  function writeGroup(
    group: ProjectedTargetGroup | undefined,
    step?: CompiledBuffStepSource,
  ): TargetGroupProjection {
    const state = new Map(targetGroups);
    if (group === undefined) state.delete(saveToContextKey);
    else state.set(saveToContextKey, group);
    return { steps: step ? [step] : [], state };
  }

  function findTargets(
    group: ProjectedTargetGroup,
    parameters: Omit<
      CombatStepParameters['findTargets'],
      'saveToContextKey' | 'continuousIntervalSeconds'
    >,
  ) {
    return writeGroup(group, {
      kind: 'findTargets',
      parameters: { ...parameters, saveToContextKey },
    });
  }

  function distanceFilter(targets: ActionTargetQuery): IntermediateTargetQuery {
    const distance = write.distanceValidators[0]!;
    const operator = COMPARISON_OPERATORS[distance.compareType];
    if (!operator) throw new Error(`${sourcePath}: unsupported distance comparison`);
    return {
      kind: 'distanceFilter',
      targets,
      center: projectSelectorOwner(
        { selectorOwner: write.center, selectorOwnerContextKey: write.centerContextKey },
        sourcePath,
      ),
      operator,
      threshold: actionValueOperand(distance.threshold),
      clampToXZ: distance.clampToXZ,
    };
  }
  // 逻辑点仅保留数量与来源。无人读取坐标时仍需记下该组的类型。
  function spatialPoints(
    count: CombatStepParameters['createSpatialPointTargets']['count'] = {
      kind: 'constant',
      value: 1,
    },
  ) {
    if (!context.materializedTargetGroupKeys?.has(saveToContextKey))
      return writeGroup('spatialPoint');
    const origin =
      write.finderSpatialPoint?.kind === 'ownerMountPoint'
        ? projectSelectorOwner(write, sourcePath)
        : write.center === 'ContextTarget' && !write.centerContextKey
          ? undefined
          : selectorReference(write.center, write.centerContextKey);
    return writeGroup('spatialPoint', {
      kind: 'createSpatialPointTargets',
      parameters: { saveToContextKey, count, ...(origin ? { origin } : {}) },
    });
  }

  if (write.producerType === 'MergeTargetAction') {
    const sources = write.inputTargets.map((target, index) =>
      projectActionTargetQuery(target, context, `${sourcePath}.targets[${index}]`),
    );
    const inputGroups = write.inputTargets.map(target =>
      target.targetSource === 'Context' ? targetGroups.get(target.targetGroupKey) : undefined,
    );
    let group: ProjectedTargetGroup = 'runtimeTargets';
    if (sources.length === 0) group = 'empty';
    else if (
      context.staticEnemyTargetGroupKeys?.has(saveToContextKey) ||
      isStaticSingleEnemyTargetGroup(write) ||
      (sources.length === 1 &&
        sources[0]?.kind === 'inputTarget' &&
        context.actionTargetTarget === 'enemy')
    )
      group = 'enemy';
    else if (inputGroups.every(kind => kind !== undefined && kind === inputGroups[0]))
      group = inputGroups[0]!;
    else if (
      sources.length === 1 &&
      sources[0]?.kind === 'inputTarget' &&
      context.actionTargetTarget === 'currentOperator'
    )
      group = 'contextOperator';
    else if (
      sources.length === 2 &&
      sources.some(source => source.kind === 'owner') &&
      (context.actionOwnerTarget === 'caster' || context.fixedBuffOwnerTarget === 'caster')
    ) {
      if (inputGroups.includes('controlledOperator')) group = 'casterAndControlledOperator';
      else if (inputGroups.includes('lowestHealthRatioOperatorExceptCaster'))
        group = 'casterAndLowestHealthRatioOperatorExceptCaster';
    }
    // 种类证明只供后续闭包分析；运行时仍按原生输入顺序逐项求值和去重。
    return writeGroup(group, {
      kind: 'mergeContextTargets',
      parameters: { saveToContextKey, sources },
    });
  }
  if (
    context.presentationOnlyTargetGroupKeys?.has(saveToContextKey) &&
    !context.materializedTargetGroupKeys?.has(saveToContextKey)
  )
    return { steps: [], state: targetGroups };
  if (
    write.producerType === 'FindTargetAction' &&
    (write.finderType === 'MainTargetFinder' || write.finderType === 'GodEntityFinder') &&
    (isUnfilteredTargetGroup(write) ||
      (write.finderType === 'MainTargetFinder' &&
        write.validatorTypes.length === 1 &&
        write.validatorTypes[0] === 'DistanceValidator' &&
        write.distanceValidators.length === 1 &&
        write.postProcessorTypes.length === 0 &&
        write.priorityFilters.length === 0 &&
        write.shuffleTargets.length === 0 &&
        !write.excludesOwner)) &&
    (write.selectorOwner === 'ActionOwner' || write.selectorOwner === 'ActionSource')
  ) {
    const owner = { kind: write.selectorOwner === 'ActionOwner' ? 'owner' : 'source' } as const;
    const knownCaster =
      owner.kind === 'owner'
        ? context.actionOwnerTarget === 'caster'
        : context.actionSourceTarget === 'caster';
    const isGodEntity = write.finderType === 'GodEntityFinder';
    const query: ActionTargetQuery = isGodEntity
      ? { kind: 'godEntity' }
      : { kind: 'mainTarget', owner };
    return findTargets(isGodEntity ? 'godEntity' : knownCaster ? 'enemy' : 'dynamicEnemy', {
      owner,
      query: write.distanceValidators.length ? distanceFilter(query) : query,
    });
  }
  if (
    write.producerType === 'TargetPostProcessorAction' &&
    write.postProcessorTypes.length === 1 &&
    write.postProcessorTypes[0] === 'ReplacePartWithMainBody' &&
    write.validatorTypes.length === 0
  ) {
    const input = write.inputTargets[0];
    const detail = write.targetPostProcessor;
    const inputTarget = input !== undefined && isPlainTargetGroupInput(input, 'Target');
    const group = inputTarget
      ? context.actionOwnerTarget === 'currentAbilityEntity' &&
        context.actionTargetTarget === 'enemy'
        ? 'enemy'
        : 'runtimeTargets'
      : input && targetGroups.get(input.targetGroupKey);
    if (
      detail !== undefined &&
      isPlainTargetGroupInput(detail.source, 'Source') &&
      isPlainTargetGroupInput(detail.center, 'Target') &&
      !detail.direction.customSourceAndTarget &&
      write.inputTargets.length === 1 &&
      input !== undefined &&
      (inputTarget || isPlainTargetGroupInput(input, 'Context')) &&
      (group === 'enemy' ||
        group === 'dynamicEnemy' ||
        group === 'empty' ||
        group === 'abilityEntity' ||
        group === 'runtimeTargets')
    ) {
      // 原生逐项替换部位，非部位原样保留；种类证明不能替代本次集合读取。
      const replace = group === 'abilityEntity' || group === 'runtimeTargets';
      return writeGroup(replace ? 'runtimeTargets' : group, {
        kind: 'copyContextTargets',
        parameters: {
          source: inputTarget
            ? { kind: 'inputTarget' }
            : { kind: 'context', key: input.targetGroupKey },
          saveToContextKey,
          ...(replace ? { replacePartsWithMainBodies: true } : {}),
        },
      });
    }
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'TyphoeaArcherySelectedFinder' &&
    write.validatorTypes.every(type => type === 'TagValidator') &&
    write.validatorTagQueries.length === write.validatorTypes.length &&
    write.postProcessorTypes.every(type => type === 'PriorityFilter')
  ) {
    let query: ActionTargetQuery = { kind: 'typhoeaArcherySelected' };
    for (const [type, tags] of write.validatorTagQueries)
      query = {
        kind: 'tagFilter',
        targets: query,
        tagQueryType: projectNativeTagQueryType(type, sourcePath),
        tags: projectGameplayTags(tags, context, sourcePath),
      };
    return findTargets('dynamicEnemy', {
      owner: projectSelectorOwner(write, sourcePath),
      query: projectCoincidentEnemyPriority(query, write.priorityFilters, sourcePath),
    });
  }
  if (
    write.producerType === 'FindTargetAction' &&
    (write.finderType === 'AllEnemyFinder' || write.finderType === 'InFightEnemyFinder') &&
    write.postProcessorTypes.every(type => type === 'ExcludeTarget' || type === 'PriorityFilter') &&
    write.postProcessorTypes.filter(type => type === 'ExcludeTarget').length <= 1 &&
    (!write.postProcessorTypes.includes('ExcludeTarget') ||
      write.postProcessorTypes[0] === 'ExcludeTarget') &&
    (write.postProcessorTypes[0] !== 'ExcludeTarget' ||
      (write.excludeTargets?.length === 1 &&
        write.excludeTargets[0]!.targetSource === 'Context' &&
        write.excludeTargets[0]!.targetGroupKey !== '')) &&
    (isStaticSingleEnemyTargetGroup({ ...write, postProcessorTypes: [], priorityFilters: [] }) ||
      isDynamicSingleEnemyTagTargetGroup({
        ...write,
        postProcessorTypes: [],
        priorityFilters: [],
      }))
  ) {
    // 独立遍历敌人目录；排除、限数都在运行时执行，不能由旧单元素证明覆盖。
    let query: ActionTargetQuery =
      write.validatorTagQueries.length === 0
        ? {
            kind: 'enemyByTags',
            scope: 'global',
            reverse: true,
            tagQueryType: 'hasAll',
            tags: [],
          }
        : {
            kind: 'enemyByTags',
            scope: 'global',
            reverse: true,
            tagQueryType: projectNativeTagQueryType(write.validatorTagQueries[0]![0], sourcePath),
            tags: projectGameplayTags(write.validatorTagQueries[0]![1], context, sourcePath),
          };
    if (write.postProcessorTypes[0] === 'ExcludeTarget') {
      const excluded = write.excludeTargets?.[0];
      if (!excluded) throw new Error(`${sourcePath}: missing exclusion target`);
      query = {
        kind: 'exclude',
        targets: query,
        excludeTargets: { kind: 'context', key: excluded.targetGroupKey },
      };
    }
    query = projectCoincidentEnemyPriority(query, write.priorityFilters, sourcePath);
    return findTargets('dynamicEnemy', {
      owner: projectSelectorOwner(write, sourcePath),
      center: projectSelectorOwner(
        { selectorOwner: write.center, selectorOwnerContextKey: write.centerContextKey },
        sourcePath,
      ),
      query,
    });
  }
  if (context.actionTargetTarget === 'enemy' && isSingleRemainingEnemyTargetGroup(write)) {
    if (write.finderContainsUnMarkable === undefined)
      throw new Error(`${sourcePath}: missing hit-box unmarkable policy`);
    return findTargets('dynamicEnemy', {
      owner: projectSelectorOwner(write, sourcePath),
      center: { kind: 'source' },
      query: {
        kind: 'limit',
        count: 1,
        targets: {
          kind: 'exclude',
          targets: {
            kind: 'factionHitBox',
            owner: projectSelectorOwner(write, sourcePath),
            factionTarget: 'anti',
            checkAlive: true,
            containsUnmarkable: write.finderContainsUnMarkable,
            replacePartsWithMainBodies: false,
            ...(write.finderAutoSetTargetFaction === false
              ? { targetFactions: ['bad' as const] }
              : {}),
          },
          excludeTargets: { kind: 'inputTarget' },
        },
      },
    });
  }
  if (
    write.producerType === 'TargetPostProcessorAction' &&
    write.postProcessorTypes.length === 1 &&
    write.postProcessorTypes[0] === 'PriorityFilter'
  ) {
    const input = write.inputTargets[0];
    const detail = write.targetPostProcessor;
    if (
      input &&
      detail &&
      write.inputTargets.length === 1 &&
      isPlainTargetGroupInput(input, 'Context') &&
      (context.staticEnemyTargetGroupKeys?.has(input.targetGroupKey) ||
        targetGroups.get(input.targetGroupKey) === 'enemy' ||
        targetGroups.get(input.targetGroupKey) === 'dynamicEnemy') &&
      isPlainTargetGroupInput(detail.source, 'Source') &&
      isPlainTargetGroupInput(detail.center, 'Context') &&
      detail.center.targetGroupKey === input.targetGroupKey &&
      detail.direction.directionType === 'SourceForward' &&
      !detail.direction.customSourceAndTarget &&
      write.validatorTypes.length === 0 &&
      write.shuffleTargets.length === 0 &&
      write.distanceValidators.length === 0
    ) {
      return writeGroup('dynamicEnemy', {
        kind: 'copyContextTargets',
        parameters: {
          source: projectCoincidentEnemyPriority(
            { kind: 'context', key: input.targetGroupKey },
            write.priorityFilters,
            sourcePath,
          ),
          saveToContextKey,
        },
      });
    }
  }
  // A prior proof that a Context contains the enemy cannot erase a later exclusion write.
  if (
    write.producerType === 'TargetPostProcessorAction' &&
    write.postProcessorTypes.includes('ExcludeTarget')
  ) {
    const input = write.inputTargets[0];
    const detail = write.targetPostProcessor;
    if (
      detail === undefined ||
      !isPlainTargetGroupInput(detail.source, 'Source') ||
      !isPlainTargetGroupInput(detail.center, 'Target') ||
      context.actionSourceTarget !== 'caster' ||
      detail.direction.directionType !== 'SourceForward' ||
      detail.direction.customSourceAndTarget ||
      write.inputTargets.length !== 1 ||
      input === undefined ||
      !isPlainTargetGroupInput(input, 'Context') ||
      !write.excludesCurrentTarget ||
      write.excludeTargets?.length !== 1 ||
      write.validatorTypes.length !== 0 ||
      write.postProcessorTypes.length !== 1 ||
      write.priorityFilters.length !== 0 ||
      write.shuffleTargets.length !== 0 ||
      write.distanceValidators.length !== 0
    )
      throw new Error(`${sourcePath}: unsupported target postprocessor exclusion`);
    return writeGroup('runtimeTargets', {
      kind: 'copyContextTargets',
      parameters: {
        source: { kind: 'context', key: input.targetGroupKey },
        excludeTargets: { kind: 'inputTarget' },
        saveToContextKey,
      },
    });
  }
  if (
    context.unconsumedTargetGroupKeys?.has(saveToContextKey) === true &&
    !context.materializedTargetGroupKeys?.has(saveToContextKey) &&
    write.producerType === 'FindTargetAction' &&
    write.postProcessorTypes.length === 0 &&
    write.priorityFilters.length === 0 &&
    write.shuffleTargets.length === 0 &&
    write.centerContextKey === '' &&
    write.selectorOwnerContextKey === '' &&
    ((write.center === 'ActionSource' && context.actionSourceTarget === 'caster') ||
      (write.center === 'ActionOwner' &&
        (context.actionOwnerTarget === 'caster' ||
          context.actionOwnerTarget === 'currentAbilityEntity'))) &&
    ((write.selectorOwner === 'ActionSource' && context.actionSourceTarget === 'caster') ||
      (write.selectorOwner === 'ActionOwner' &&
        (context.actionOwnerTarget === 'caster' ||
          context.actionOwnerTarget === 'currentAbilityEntity')))
  ) {
    // FindTargetAction 在 owner/center 可解析时即使搜索为空也覆盖 Context 并返回 true。
    // 无读取者只能证明结果无用；仍排除可能取样或写入的后处理器。
    return { steps: [], state: targetGroups };
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'AllEnemyFinder' &&
    write.validatorTypes.every(type => type === 'BuffValidator' || type === 'DistanceValidator') &&
    (write.buffValidators?.length ?? 0) ===
      write.validatorTypes.filter(type => type === 'BuffValidator').length &&
    write.distanceValidators.length ===
      write.validatorTypes.filter(type => type === 'DistanceValidator').length &&
    write.distanceValidators.length <= 1 &&
    !write.excludesOwner &&
    write.postProcessorTypes.length === 0 &&
    write.priorityFilters.length === 0 &&
    write.shuffleTargets.length === 0
  ) {
    const enemies: ActionTargetQuery = {
      kind: 'enemyByTags',
      scope: 'global',
      reverse: true,
      tagQueryType: 'hasAll',
      tags: [],
    };
    const query = projectSelectorBuffValidators(
      enemies,
      write.buffValidators ?? [],
      context,
      sourcePath,
    );
    return findTargets('dynamicEnemy', {
      owner: projectSelectorOwner(write, sourcePath),
      query: write.distanceValidators.length ? distanceFilter(query) : query,
    });
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'HitBoxFinder' &&
    (write.finderAutoSetTargetFaction === true ||
      (write.finderAutoSetTargetFaction === false && write.finderTargetFactionType === 'Bad')) &&
    (write.finderFactionTarget === 'Ally' || write.finderFactionTarget === 'Anti') &&
    // 简化场景没有场景交互物；NoInteractive 仍查询所有满足条件的战斗对象。
    (write.finderTargetObjectType === 'Normal' ||
      write.finderTargetObjectType === 'NoInteractive') &&
    write.finderCheckAlive !== null &&
    write.finderContainsUnMarkable !== undefined &&
    write.validatorTypes.every(
      type =>
        type === 'BuffValidator' || type === 'TagValidator' || type === 'TargetContainsValidator',
    ) &&
    (write.targetContainsParents?.length ?? 0) ===
      write.validatorTypes.filter(type => type === 'TargetContainsValidator').length &&
    (write.buffValidators?.length ?? 0) ===
      write.validatorTypes.filter(type => type === 'BuffValidator').length &&
    write.validatorTagQueries.length ===
      write.validatorTypes.filter(type => type === 'TagValidator').length &&
    (write.validatorTypes.length === 0 ||
      write.postProcessorTypes.every(type => type === 'PriorityFilter')) &&
    write.postProcessorTypes.every(
      type =>
        type === 'ReplacePartWithMainBody' || type === 'PriorityFilter' || type === 'ExcludeTarget',
    ) &&
    write.postProcessorTypes.length <= 1 &&
    (write.priorityFilters.length === 0 ||
      write.finderFactionTarget === 'Anti' ||
      write.finderAutoSetTargetFaction === false) &&
    write.shuffleTargets.length === 0 &&
    write.distanceValidators.length === 0 &&
    (write.selectorOwner === 'ActionOwner' || write.selectorOwner === 'ActionSource') &&
    (write.center === 'ActionOwner' ||
      write.center === 'ActionSource' ||
      write.center === 'InputTarget' ||
      (write.center === 'ContextTarget' && write.centerContextKey !== '')) &&
    (context.actionOwnerTarget === 'currentAbilityEntity' ||
      context.actionOwnerTarget === 'buffOwner' ||
      context.actionOwnerTarget === 'caster')
  ) {
    let query: ActionTargetQuery = projectSelectorBuffValidators(
      {
        kind: 'factionHitBox',
        ...(write.finderAutoSetTargetFaction === false ? { targetFactions: ['bad' as const] } : {}),
        factionTarget: write.finderFactionTarget === 'Ally' ? 'ally' : 'anti',
        owner: projectSelectorOwner(write, sourcePath),
        checkAlive: write.finderCheckAlive,
        containsUnmarkable: write.finderContainsUnMarkable,
        replacePartsWithMainBodies: write.postProcessorTypes.includes('ReplacePartWithMainBody'),
      },
      write.buffValidators ?? [],
      context,
      sourcePath,
    );
    for (const [type, tags] of write.validatorTagQueries)
      query = {
        kind: 'tagFilter',
        targets: query,
        tagQueryType: projectNativeTagQueryType(type, sourcePath),
        tags: projectGameplayTags(tags, context, sourcePath),
      };
    for (const parent of write.targetContainsParents ?? [])
      query = {
        kind: 'intersection',
        targets: query,
        parentTargets: projectActionTargetQuery(parent, context, sourcePath),
      };
    if (write.postProcessorTypes.includes('ExcludeTarget')) {
      const excluded = write.excludeTargets ?? [];
      if (excluded.length === 0 && !write.excludesOwner)
        throw new Error(`${sourcePath}: missing hit-box exclusion targets`);
      for (const target of excluded)
        query = {
          kind: 'exclude',
          targets: query,
          excludeTargets: projectActionTargetQuery(target, context, sourcePath),
        };
      if (excluded.length === 0)
        query = { kind: 'exclude', targets: query, excludeTargets: { kind: 'owner' } };
    }
    return findTargets(
      write.finderAutoSetTargetFaction === false || write.finderFactionTarget === 'Anti'
        ? 'dynamicEnemy'
        : 'runtimeTargets',
      {
        owner: projectSelectorOwner(write, sourcePath),
        ...(write.center === 'InputTarget' ? { center: { kind: 'inputTarget' as const } } : {}),
        ...(write.center === 'ContextTarget' &&
        !(
          context.staticZeroSpaceTargetGroupKeys?.has(write.centerContextKey) &&
          context.guaranteedSingletonZeroSpaceTargetGroupKeys?.has(write.centerContextKey)
        )
          ? { center: { kind: 'context' as const, key: write.centerContextKey } }
          : {}),
        query: projectCoincidentEnemyPriority(query, write.priorityFilters, sourcePath),
      },
    );
  }
  if (write.producerType === 'ConvertToTargetContext' && write.conversionOperation === 'None') {
    if (!write.conversionSource) throw new Error(`${sourcePath}: missing conversion source`);
    const source = projectActionTargetQuery(
      write.conversionSource,
      context,
      `${sourcePath}.convertFrom`,
    );
    const group =
      source.kind === 'context'
        ? targetGroups.get(source.key)
        : source.kind === 'fixedPoint'
          ? 'spatialPoint'
          : source.kind === 'mainCharacter'
            ? 'controlledOperator'
            : source.kind === 'fixed' && source.target === 'enemy'
              ? 'dynamicEnemy'
              : undefined;
    return writeGroup(group, {
      kind: 'copyContextTargets',
      parameters: { source, saveToContextKey },
    });
  }
  if (
    write.producerType === 'ConvertToTargetContext' &&
    write.conversionOperation === 'ExcludeTarget' &&
    write.inputTargets.length === 1 &&
    write.inputTargets[0]?.targetSource === 'Context' &&
    write.inputTargets[0].targetGroupKey !== '' &&
    (targetGroups.get(write.inputTargets[0].targetGroupKey) === 'enemy' ||
      targetGroups.get(write.inputTargets[0].targetGroupKey) === 'dynamicEnemy' ||
      context.enemyTargetGroupKeys?.has(write.inputTargets[0].targetGroupKey) === true) &&
    hasNoTargetSelection(write.inputTargets[0]) &&
    write.conversionTransform?.excludeTarget === 'InputTarget' &&
    context.actionTargetTarget === 'enemy'
  ) {
    // 输入目标未必等于组内敌人；排除后是否为空必须由运行时身份比较决定。
    return writeGroup('dynamicEnemy', {
      kind: 'copyContextTargets',
      parameters: {
        source: { kind: 'context', key: write.inputTargets[0].targetGroupKey },
        excludeTargets: { kind: 'inputTarget' },
        saveToContextKey,
      },
    });
  }
  if (context.staticEmptyTargetGroupKeys?.has(saveToContextKey)) {
    return writeGroup(
      'empty',
      context.materializedTargetGroupKeys?.has(saveToContextKey)
        ? { kind: 'mergeContextTargets', parameters: { saveToContextKey, sources: [] } }
        : undefined,
    );
  }
  if (
    (write.finderType === 'OwnerSoulFinder' ||
      context.fixedBuffOwnerTarget === 'currentAbilityEntity') &&
    write.producerType === 'FindTargetAction' &&
    (write.finderType === 'AbilityEntityTargetFinder' || write.finderType === 'OwnerSoulFinder') &&
    isUnfilteredTargetGroup(write) &&
    ((write.selectorOwner === 'ActionOwner' && write.selectorOwnerContextKey === '') ||
      (write.finderType === 'OwnerSoulFinder' &&
        write.selectorOwner === 'ContextTarget' &&
        write.selectorOwnerContextKey !== ''))
  ) {
    // 两种 finder 都在执行时读取关系槽，不能退化为敌人或技能启动时的输入快照。
    // OwnerSoulFinder 读取主体关联；AbilityEntityTargetFinder 读取控制器目标。
    // 关系查询不读取中心坐标，ContextTarget 则从既有目标组取得主体身份。
    const owner =
      write.selectorOwner === 'ContextTarget'
        ? { kind: 'context' as const, key: write.selectorOwnerContextKey }
        : { kind: 'owner' as const };
    return findTargets('runtimeTargets', {
      owner,
      query: {
        kind: write.finderType === 'OwnerSoulFinder' ? 'ownerSoul' : 'abilityEntityTarget',
        owner,
      },
    });
  }
  if (
    context.actionTargetTarget === 'enemy' &&
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'HitBoxFinder' &&
    write.finderFactionTarget === 'Anti' &&
    write.finderTargetObjectType === 'Normal' &&
    write.finderCheckAlive === true &&
    write.validatorTypes.length === 1 &&
    write.validatorTypes[0] === 'HittableObjectValidator' &&
    write.postProcessorTypes.length === 0 &&
    write.priorityFilters.length === 0 &&
    write.shuffleTargets.length === 0 &&
    write.distanceValidators.length === 0 &&
    write.center === 'ContextTarget' &&
    targetGroups.get(write.centerContextKey) === 'spatialPoint' &&
    write.selectorOwner === 'ActionOwner' &&
    write.selectorOwnerContextKey === ''
  ) {
    // HittableObjectValidator 的 HitBox 只收集场景可破坏物；它不是唯一敌人的另一种写法。
    // Next 没有场景可破坏物后端；不把该组伪装成敌人或普通 Context。后续只有明确的
    // hitEnvironment 空 DamageUnit 路径会自行省略，其他消费者因找不到该组仍会严格失败。
    return { steps: [], state: targetGroups };
  }
  if (
    (write.finderType === 'AllEnemyFinder' ||
      write.finderType === 'InFightEnemyFinder' ||
      context.actionTargetTarget === 'enemy' ||
      ((context.actionTargetTarget === 'eventSource' ||
        context.actionTargetTarget === 'actionInputTarget') &&
        context.actionOwnerTarget === 'currentAbilityEntity')) &&
    isDynamicSingleEnemyTagTargetGroup(write)
  ) {
    // AllEnemyFinder 独立遍历 allEnemies，不依赖宿主或输入目标的类型。
    // 实体被动的接收侧事件 Target/Source 都是事件身份；InFightEnemyFinder 仍从战斗目录
    // 独立筛选敌人。固定木桩模型保留标签动态判定，不能把事件发送者冒充为敌人。
    const rawQuery = write.validatorTagQueries[0]!;
    const queryType = projectNativeTagQueryType(
      rawQuery[0],
      `${sourcePath}.validatorTagQueries[0]`,
    );
    const owner = projectSelectorOwner(write, sourcePath);
    return findTargets('dynamicEnemy', {
      owner,
      query: {
        kind: 'enemyByTags',
        ...(write.finderType === 'AllEnemyFinder' || write.finderType === 'InFightEnemyFinder'
          ? { scope: 'global' as const, reverse: true }
          : {}),
        tagQueryType: queryType,
        tags: projectGameplayTags(rawQuery[1], context, sourcePath),
      },
    });
  }
  const smart = write.smartTargetSelection;
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'SmartTargetFinder' &&
    smart?.strategy === 'SelectByTag' &&
    !smart.useCustomRange &&
    !smart.limitFallbackRange &&
    context.actionSourceTarget === 'caster' &&
    write.selectorOwner === 'ActionSource' &&
    write.selectorOwnerContextKey === '' &&
    write.centerContextKey === '' &&
    (write.center === 'ActionOwner' || write.center === 'ActionSource') &&
    write.validatorTypes.every(type => type === 'DistanceValidator') &&
    zeroDistanceValidatorsAlwaysPass(write) &&
    write.postProcessorTypes.every(type => type === 'ExcludeTarget' || type === 'PriorityFilter') &&
    write.priorityFilters.every(
      filter =>
        filter.filterType === 'DistanceFromOwnerAsc' && (!filter.limitMaxNum || filter.maxNum >= 1),
    ) &&
    (!write.postProcessorTypes.includes('ExcludeTarget') ||
      (write.excludesOwner &&
        write.postProcessorTypes.filter(type => type === 'ExcludeTarget').length === 1))
  ) {
    const owner = projectSelectorOwner(write, sourcePath);
    let query: ActionTargetQuery = {
      kind: 'smartTargetByTag',
      owner,
      tagQueryType: projectNativeTagQueryType(smart.tagQuery.queryType, sourcePath),
      tags: projectGameplayTags(smart.tagQuery.tagIds, context, sourcePath),
    };
    // Finder 只产生一个目标；距离排序不会改变它。排除在选择及回退之后执行，不能再次搜索。
    if (write.postProcessorTypes.includes('ExcludeTarget'))
      query = { kind: 'exclude', targets: query, excludeTargets: { kind: 'owner' } };
    return findTargets('dynamicEnemy', { owner, query });
  }
  if (
    context.actionSourceTarget === 'caster' &&
    (context.fixedBuffOwnerTarget === 'caster' ||
      context.actionOwnerTarget === 'caster' ||
      context.actionOwnerTarget === 'currentAbilityEntity') &&
    isZeroSpaceSingleEnemySmartTargetGroup(write)
  ) {
    // 多敌人时智能选择与主目标并不等价：先读动态 Buff/标签，再执行主目标回退。
    const owner = { kind: write.selectorOwner === 'ActionOwner' ? 'owner' : 'source' } as const;
    return findTargets('dynamicEnemy', {
      owner,
      query:
        smart!.strategy === 'SelectByBuff'
          ? { kind: 'smartTargetByBuff', owner, buffIds: smart!.buffIds }
          : {
              kind: 'smartTargetByTag',
              owner,
              tags: projectGameplayTags(smart!.tagQuery.tagIds, context, sourcePath),
              tagQueryType: projectNativeTagQueryType(smart!.tagQuery.queryType, sourcePath),
            },
    });
  }
  if (queryInputs !== undefined && write.finderType === 'OwnerSpawnedEntityFinder') {
    const ownerEnvironmentSupported =
      (write.selectorOwner === 'ActionSource' &&
        (context.actionSourceTarget === 'caster' || context.fixedBuffSourceTarget === 'caster')) ||
      (write.selectorOwner === 'ActionOwner' &&
        ['caster', 'buffOwner'].includes(context.actionOwnerTarget)) ||
      (write.selectorOwner === 'ContextTarget' &&
        write.selectorOwnerContextKey !== '' &&
        targetGroups.get(write.selectorOwnerContextKey) === 'sourceFinderResult');
    if (write.producerType !== 'FindTargetAction' || !ownerEnvironmentSupported)
      throw new Error(`${sourcePath}: unsupported AbilityEntity query environment`);
    const query = compileTargetGroupAbilityEntityQuerySource(
      write,
      queryInputs.catalog,
      queryInputs.gameplayTagRegistry,
      sourcePath,
    );
    const distancePostProcessors = query.postProcessors.filter(
      postProcessor =>
        postProcessor.kind === 'distanceFromOwner' ||
        postProcessor.kind === 'distanceFromMainCharacter',
    );
    const circularPostProcessors = query.postProcessors.filter(
      postProcessor => postProcessor.kind === 'circularOrder',
    );
    const ownerContextKey =
      query.owner.kind === 'contextTarget' &&
      targetGroups.get(query.owner.key) === 'sourceFinderResult'
        ? query.owner.key
        : undefined;
    if (
      (!['actionOwner', 'actionSource'].includes(query.owner.kind) &&
        ownerContextKey === undefined) ||
      !zeroDistanceValidatorsAlwaysPass(write) ||
      distancePostProcessors.length + circularPostProcessors.length !==
        query.postProcessors.length ||
      distancePostProcessors.length > 1 ||
      circularPostProcessors.length > 1 ||
      (distancePostProcessors.length > 0 && circularPostProcessors.length > 0)
    )
      throw new Error(`${sourcePath}: unsupported AbilityEntity runtime query filter`);
    const maxTargets = distancePostProcessors[0]?.maxTargets;
    const circularOrder = circularPostProcessors[0];
    return writeGroup('abilityEntity', {
      kind: 'findOwnerSpawnedAbilityEntities',
      parameters: {
        saveToContextKey,
        ...(query.objectFilter === 'none' ? { objectType: 'none' as const } : {}),
        tagFilters: query.validators
          .filter(v => v.kind === 'tag')
          .map(v => ({
            queryType: v.query.queryType,
            tags: projectGameplayTags(v.query.tagIds, context, sourcePath),
          })),
        owner:
          ownerContextKey !== undefined
            ? { kind: 'context', key: ownerContextKey }
            : { kind: query.owner.kind === 'actionOwner' ? 'owner' : 'source' },
        ...(maxTargets === undefined ? {} : { maxTargets }),
        ...(query.validators.some(validator => validator.kind === 'sameSkillCast')
          ? { sameSourceSkillCast: true }
          : {}),
        ...(circularOrder?.kind === 'circularOrder'
          ? {
              circularOrder: {
                indexBlackboardKey: circularOrder.indexBlackboardKey,
                desiredCount: circularOrder.desiredCount,
                reverseFlag: circularOrder.reverseFlag,
              },
            }
          : {}),
      },
    });
  }
  if (
    write.producerType === 'PickTargetAction' &&
    write.inputTargets.length === 1 &&
    isPlainTargetGroupInput(write.inputTargets[0]!, 'Context') &&
    write.pickIndexValue !== null
  ) {
    const sourceContextKey = write.inputTargets[0]!.targetGroupKey;
    // 选择的是运行时集合中的一项，并非整队或固定木桩；失败时保留旧输出组。
    return writeGroup('runtimeTargets', {
      kind: 'pickContextTarget',
      parameters: {
        sourceContextKey,
        saveToContextKey,
        index:
          write.pickIndexBlackboardKey === null
            ? { kind: 'constant', value: write.pickIndexValue }
            : { kind: 'blackboard', key: write.pickIndexBlackboardKey },
      },
    });
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'SourceFinder' &&
    isUnfilteredTargetGroup(write) &&
    write.finderSpawnedObjectType === null &&
    write.validatorTagQueries.length === 0 &&
    write.centerContextKey === '' &&
    write.selectorOwnerContextKey === '' &&
    (write.selectorOwner === 'ActionSource' || write.selectorOwner === 'ActionOwner') &&
    context.actionSourceTarget === 'caster'
  ) {
    return writeGroup('sourceFinderResult', {
      kind: 'mergeContextTargets',
      parameters: {
        saveToContextKey,
        sources: [
          {
            kind: 'abilitySystemSource',
            owner: { kind: write.selectorOwner === 'ActionSource' ? 'source' : 'owner' },
          },
        ],
      },
    });
  }
  if (write.producerType === 'FindTargetAction' && write.finderType === 'ProjectileFinder') {
    const shape = write.finderProjectileShape;
    if (
      shape === undefined ||
      shape.shape !== 'Sphere' ||
      shape.radiusKey !== '' ||
      shape.radius <= 0 ||
      shape.useCenterKey ||
      shape.center.some(value => value !== 0) ||
      write.validatorTypes.length !== 0 ||
      write.postProcessorTypes.length !== 0 ||
      write.priorityFilters.length !== 0 ||
      write.shuffleTargets.length !== 0 ||
      write.distanceValidators.length !== 0 ||
      write.validatorTagQueries.length !== 0
    )
      throw new Error(`${sourcePath}: unsupported projectile query shape or filters`);
    // 所有实体共处零空间。正半径球覆盖全部未结束投射物，仍从当前实例目录实时取值。
    if (write.selectorOwner !== 'ActionOwner' && write.selectorOwner !== 'ActionSource')
      throw new Error(`${sourcePath}: unsupported projectile selector owner`);
    return findTargets('abilityEntity', {
      owner: { kind: write.selectorOwner === 'ActionOwner' ? 'owner' : 'source' },
      query: { kind: 'unfinishedProjectiles' },
    });
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'CharacterTeamFinder' &&
    write.validatorTypes.length === 2 &&
    write.validatorTypes[0] === 'MainCharacterValidator' &&
    write.validatorTypes[1] === 'DistanceValidator' &&
    write.distanceValidators.length === 1 &&
    write.postProcessorTypes.length === 0 &&
    write.center === 'ActionOwner' &&
    write.centerContextKey === '' &&
    write.selectorOwner === 'ActionOwner' &&
    write.selectorOwnerContextKey === ''
  ) {
    return findTargets('runtimeTargets', {
      owner: { kind: 'owner' },
      query: distanceFilter({ kind: 'mainCharacter' }),
    });
  }
  const characterTeamQuery = projectCharacterTeamQuery(write, context);
  if (characterTeamQuery !== null) {
    return writeGroup(
      characterTeamQuery.selection.kind === 'controlledOperator'
        ? 'controlledOperator'
        : characterTeamQuery.selection.excludeCaster === true
          ? 'lowestHealthRatioOperatorExceptCaster'
          : 'contextOperator',
      {
        kind: 'findCharacterTeamTargets',
        parameters: {
          saveToContextKey,
          selection: characterTeamQuery.selection,
        },
      },
    );
  }
  if (
    write.producerType === 'FindTargetAction' &&
    (write.finderType === 'FixedPointFinder' ||
      (write.finderSpatialPoint !== undefined &&
        write.validatorTypes.length === 0 &&
        write.priorityFilters.length === 0 &&
        write.shuffleTargets.length === 0 &&
        write.distanceValidators.length === 0)) &&
    write.postProcessorTypes.length === 0
  ) {
    return spatialPoints();
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'RandomPointFinder' &&
    write.finderRandomPoint !== undefined &&
    context.randomPointTargetGroupKeys?.has(saveToContextKey) === true &&
    isUnfilteredTargetGroup(write) &&
    ((write.center === 'CurrentTarget' && context.actionTargetTarget === 'enemy') ||
      (write.center === 'InputTarget' &&
        (context.actionTargetTarget === 'enemy' ||
          context.actionTargetTarget === 'eventSource' ||
          context.actionTargetTarget === 'eventTarget')) ||
      (write.center === 'ActionSource' && context.actionSourceTarget === 'caster') ||
      (write.center === 'ActionOwner' &&
        (context.actionOwnerTarget === 'caster' ||
          context.actionOwnerTarget === 'buffOwner' ||
          context.actionOwnerTarget === 'currentAbilityEntity')) ||
      (write.center === 'ContextTarget' &&
        write.centerContextKey !== '' &&
        (context.staticZeroSpaceTargetGroupKeys?.has(write.centerContextKey) === true ||
          targetGroups.get(write.centerContextKey) === 'spatialPoint'))) &&
    (write.selectorOwner === 'ActionOwner' ||
      write.selectorOwner === 'MainCharacter' ||
      (write.selectorOwner === 'ActionSource' && context.actionSourceTarget === 'caster'))
  ) {
    return spatialPoints(actionValueOperand(write.finderRandomPoint.count));
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'PointFinder' &&
    isUnfilteredTargetGroup(write) &&
    (write.center === 'MainCharacter' ||
      (write.center === 'ActionSource' && write.centerContextKey === '') ||
      (write.center === 'ContextTarget' &&
        write.centerContextKey !== '' &&
        (context.staticEnemyTargetGroupKeys?.has(write.centerContextKey) === true ||
          targetGroups.get(write.centerContextKey) === 'enemy')) ||
      (write.center === 'CurrentTarget' && context.actionTargetTarget === 'enemy')) &&
    (write.selectorOwner === 'MainCharacter' ||
      (write.selectorOwner === 'ActionOwner' && write.selectorOwnerContextKey === '') ||
      (write.selectorOwner === 'ActionSource' && context.actionSourceTarget === 'caster')) &&
    ((write.directionTarget === 'ContextTarget' &&
      write.directionContextKey !== '' &&
      (context.staticEnemyTargetGroupKeys?.has(write.directionContextKey) === true ||
        context.guaranteedSingletonZeroSpaceTargetGroupKeys?.has(write.directionContextKey) ===
          true ||
        targetGroups.get(write.directionContextKey) === 'enemy' ||
        targetGroups.get(write.directionContextKey) === 'dynamicEnemy')) ||
      (['InputTarget', 'CurrentTarget'].includes(write.directionTarget ?? '') &&
        context.actionTargetTarget === 'enemy'))
  ) {
    // PointFinder 的方向影响几何位置，不影响点数。中心仍须可解析。
    return spatialPoints();
  }
  if (
    write.producerType === 'ConvertToTargetContext' &&
    write.conversionOperation === 'ConvertEntityToPosition'
  ) {
    if (!write.conversionSource) throw new Error(`${sourcePath}: missing conversion source`);
    return writeGroup('spatialPoint', {
      kind: 'copyContextTargets',
      parameters: {
        source: projectActionTargetQuery(write.conversionSource, context, sourcePath),
        saveToContextKey,
        convertEntitiesToPositions: true,
      },
    });
  }
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'CharacterTeamFinder' &&
    write.validatorTypes.length === 1 &&
    write.validatorTypes[0] === 'MainCharacterValidator' &&
    write.postProcessorTypes.length === 1 &&
    write.postProcessorTypes[0] === 'ConvertToSlot' &&
    write.priorityFilters.length === 0 &&
    write.shuffleTargets.length === 0 &&
    write.distanceValidators.length === 0 &&
    write.center === 'ActionSource' &&
    write.centerContextKey === '' &&
    context.actionSourceTarget === 'caster' &&
    write.selectorOwner === 'ActionOwner' &&
    write.selectorOwnerContextKey === '' &&
    (context.actionOwnerTarget === 'caster' || context.actionOwnerTarget === 'currentAbilityEntity')
  ) {
    // CharacterTeamFinder + MainCharacterValidator 锁定当前主控；ConvertToSlot 只把同一稳定
    // 身份交给表现组件。公共目标账本仍保存实际干员实例，不创建另一种“槽位实体”。
    return writeGroup('controlledOperator', {
      kind: 'findCharacterTeamTargets',
      parameters: {
        saveToContextKey,
        selection: { kind: 'controlledOperator' },
      },
    });
  }
  if (isPartyHitBoxTargetGroup(write, context)) {
    // 我方实体的友方命中盒查询在全范围战斗模型中返回队伍；保留实际干员身份供治疗迭代。
    return writeGroup('party', {
      kind: 'findCharacterTeamTargets',
      parameters: {
        saveToContextKey,
        selection: { kind: 'allOperators' as const },
      },
    });
  }
  const { validatorTypes, postProcessorTypes } = write;
  const wholeParty = validatorTypes.length === 0 && postProcessorTypes.length === 0;
  const excludesCaster =
    (postProcessorTypes.length === 0 &&
      validatorTypes.length === 1 &&
      validatorTypes[0] === 'ExcludeOwnerValidator') ||
    (validatorTypes.length === 0 &&
      postProcessorTypes.length === 1 &&
      postProcessorTypes[0] === 'ExcludeTarget' &&
      write.excludesOwner);
  const centerMatchesCaster =
    write.center === 'ActionOwner' ||
    (write.center === 'ActionSource' && context.actionSourceTarget === 'caster');
  const selectorOwnerMatchesCaster =
    write.selectorOwner === 'ActionOwner' ||
    (write.selectorOwner === 'ActionSource' && context.actionSourceTarget === 'caster');
  if (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'CharacterTeamFinder' &&
    (wholeParty || excludesCaster) &&
    centerMatchesCaster &&
    write.centerContextKey === '' &&
    selectorOwnerMatchesCaster &&
    write.selectorOwnerContextKey === ''
  ) {
    const owner = {
      kind: write.selectorOwner === 'ActionSource' ? ('source' as const) : ('owner' as const),
    };
    return findTargets(wholeParty ? 'party' : 'partyExceptCaster', {
      owner,
      query: {
        kind: 'characterTeam',
        excludeOwner: excludesCaster,
        owner,
      },
    });
  }
  if (context.actionTargetTarget === 'currentAbilityEntity')
    throw new Error(`${sourcePath}: unaudited AbilityEntity target group`);
  if (context.actionTargetTarget === 'enemy')
    throw new Error(
      `${sourcePath}: unaudited single-enemy action target group ` +
        JSON.stringify({
          producerType: write.producerType,
          finderType: write.finderType,
          finderFactionTarget: write.finderFactionTarget,
          finderTargetObjectType: write.finderTargetObjectType,
          finderCheckAlive: write.finderCheckAlive,
          validatorTypes: write.validatorTypes,
          postProcessorTypes: write.postProcessorTypes,
          priorityFilterCount: write.priorityFilters.length,
          shuffleTargetCount: write.shuffleTargets.length,
          distanceValidatorCount: write.distanceValidators.length,
          center: write.center,
          centerContextKey: write.centerContextKey,
          centerKind: targetGroups.get(write.centerContextKey),
          selectorOwner: write.selectorOwner,
          selectorOwnerContextKey: write.selectorOwnerContextKey,
        }),
    );
  if (context.actionTargetTarget === 'eventSource')
    throw new Error(`${sourcePath}: unaudited receiving Buff event target group`);
  throw new Error(
    `${sourcePath}: unsupported Buff target group query ` +
      JSON.stringify({
        producerType: write.producerType,
        finderType: write.finderType,
        validatorTypes: write.validatorTypes,
        postProcessorTypes: write.postProcessorTypes,
        excludesOwner: write.excludesOwner,
        center: write.center,
        centerContextKey: write.centerContextKey,
        selectorOwner: write.selectorOwner,
        selectorOwnerContextKey: write.selectorOwnerContextKey,
        actionOwnerTarget: context.actionOwnerTarget,
        actionSourceTarget: context.actionSourceTarget,
      }),
  );
}

function projectCharacterTeamQuery(
  write: TargetGroupActionSource,
  context: CombatActionProjectionContextSource,
): {
  readonly selection:
    | { readonly kind: 'controlledOperator' }
    | {
        readonly kind: 'lowestHealthRatioOperator';
        readonly excludedContextKey?: string;
        readonly excludeCaster?: true;
        readonly excludeCurrentTarget?: true;
      };
} | null {
  const centerMatchesCaster =
    (write.center === 'ActionOwner' &&
      (context.actionOwnerTarget === 'caster' || context.fixedBuffOwnerTarget === 'caster')) ||
    (write.center === 'ActionSource' && context.actionSourceTarget === 'caster');
  const selectorOwnerMatchesCaster =
    (write.selectorOwner === 'ActionOwner' &&
      (context.actionOwnerTarget === 'caster' || context.fixedBuffOwnerTarget === 'caster')) ||
    // CharacterTeamFinder 直接读取全局 squadMembers；
    // selector owner 只需被公共管线成功解析，不参与其候选队伍计算。能力实体 ActionOwner
    // 是有效 AbilitySystem，且此处的 ActionSource 已独立证明为施术者。
    (write.selectorOwner === 'ActionOwner' &&
      context.actionOwnerTarget === 'currentAbilityEntity' &&
      context.actionSourceTarget === 'caster') ||
    (write.selectorOwner === 'ActionSource' && context.actionSourceTarget === 'caster') ||
    // MainCharacterValidator 把结果限定为全局主控；这类原生配置以 ActionSource 为队伍中心，
    // 即使动作宿主是敌方 Buff，序列化的 selectorOwner 也不改写候选队伍身份。
    (write.characterTeamSelection?.kind === 'controlledOperator' &&
      write.center === 'ActionSource' &&
      context.actionSourceTarget === 'caster');
  if (
    write.producerType !== 'FindTargetAction' ||
    write.finderType !== 'CharacterTeamFinder' ||
    write.characterTeamSelection === null ||
    write.characterTeamSelection === undefined ||
    !centerMatchesCaster ||
    write.centerContextKey !== '' ||
    !selectorOwnerMatchesCaster ||
    write.selectorOwnerContextKey !== ''
  ) {
    return null;
  }
  if (write.characterTeamSelection.kind === 'controlledOperator') {
    if (
      write.validatorTypes.length !== 1 ||
      write.validatorTypes[0] !== 'MainCharacterValidator' ||
      write.postProcessorTypes.length !== 0
    ) {
      return null;
    }
    return { selection: { kind: 'controlledOperator' } };
  }
  if (write.validatorTypes.length !== 0) return null;
  const excluded = write.characterTeamSelection.excludedTarget;
  if (excluded === null) {
    if (write.postProcessorTypes.length !== 1) return null;
    return { selection: { kind: 'lowestHealthRatioOperator' } };
  }
  if (write.postProcessorTypes.length !== 2) return null;
  if (
    isPlainTargetReference(excluded, 'Target') &&
    context.actionTargetTarget === 'currentOperator'
  ) {
    return { selection: { kind: 'lowestHealthRatioOperator', excludeCurrentTarget: true } };
  }
  if (
    isPlainTargetReference(excluded, 'Owner') &&
    (context.actionOwnerTarget === 'caster' || context.fixedBuffOwnerTarget === 'caster')
  ) {
    return { selection: { kind: 'lowestHealthRatioOperator', excludeCaster: true } };
  }
  if (
    excluded.targetGroupKey === '' ||
    !isPlainTargetReference(excluded, 'Context', excluded.targetGroupKey)
  )
    return null;
  return {
    selection: {
      kind: 'lowestHealthRatioOperator',
      excludedContextKey: excluded.targetGroupKey,
    },
  };
}

function isPlainTargetGroupInput(
  target: TargetReferenceSource,
  targetSource: 'Context' | 'Owner' | 'Target' | 'Source',
): boolean {
  return (
    target.targetSource === targetSource &&
    (targetSource !== 'Context' || target.targetGroupKey !== '') &&
    (targetSource !== 'Owner' || target.targetGroupKey === '') &&
    (targetSource !== 'Source' || target.targetGroupKey === '') &&
    hasNoTargetSelection(target)
  );
}

function projectSelectorOwner(
  write: Pick<TargetGroupActionSource, 'selectorOwner' | 'selectorOwnerContextKey'>,
  path: string,
) {
  const owner = selectorReference(write.selectorOwner, write.selectorOwnerContextKey);
  if (!owner) throw new Error(`${path}: unsupported selector owner ${write.selectorOwner}`);
  return owner;
}

function selectorReference(source: string | null, key: string) {
  switch (source) {
    case 'CurrentTarget':
    case 'InputTarget':
      return { kind: 'inputTarget' as const };
    case 'ActionOwner':
      return { kind: 'owner' as const };
    case 'ActionSource':
      return { kind: 'source' as const };
    case 'MainCharacter':
      return { kind: 'mainCharacter' as const };
    case 'ContextTarget':
      return { kind: 'context' as const, key };
  }
}

/** 敌人位置重合：保留原生数量限制，等权时以输入顺序作确定性简化（原生使用对象哈希决胜）。 */
function projectCoincidentEnemyPriority(
  query: ActionTargetQuery,
  filters: TargetGroupActionSource['priorityFilters'],
  sourcePath: string,
): ActionTargetQuery {
  for (const filter of filters) {
    if (
      ![
        'DistanceFromCenterAsc',
        'DistanceFromCenterDes',
        'DistanceFromOwnerAsc',
        'DistanceFromOwnerDes',
        'DistanceFromMainCharAsc',
        'DistanceFromMainCharDes',
        // 重合木桩的屏幕位置同样并列，保留原候选顺序及数量上限。
        'ScreenPosLeftToRight',
        'ScreenPosRightToLeft',
        'ScreenPosClosestToCenter',
      ].includes(filter.filterType) ||
      filter.buffFilter.checkType !== 'Id' ||
      filter.buffFilter.buffIds.length !== 0 ||
      filter.buffFilter.tagQuery.tagIds.length !== 0
    )
      throw new Error(`${sourcePath}: unsupported enemy priority ${filter.filterType}`);
    const count = filter.limitMaxNum ? filter.maxNum : 128;
    if (!Number.isSafeInteger(count) || count < 0)
      throw new Error(`${sourcePath}: invalid enemy target limit ${count}`);
    query = { kind: 'limit', targets: query, count };
  }
  return query;
}
