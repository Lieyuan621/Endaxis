import { CHARACTER_INFLICTION_BUFFS } from '../../../../../src/core/combat/infliction/characterInfliction.ts';
import {
  collectBuffActionReferences,
  parseReferenceAwareBuffActionGraphSource,
} from '../../source/buffActionGraph.ts';
import { buffShowsTimelineActions, type BuffRuntimeSource } from '../../source/buffRuntime.ts';
import { collectImmediateNativeActionNodes } from '../../source/actionLeaf.ts';
import {
  parseGlobalBuffTemplateCatalogSource,
  type GlobalBuffTemplateCatalogSource,
} from '../../source/globalBuffTemplate.ts';
import type { GameplayTagRegistry } from '../../source/nativeGameplayTags.ts';
import { requireRecord } from '../../source/primitives.ts';
import { parseSkillSettingCatalogSource } from '../../source/skillSettingCatalog.ts';
import type {
  CombatActionProjectionContextSource,
  CombatActionProjectionExtensionsSource,
} from '../combatProjectionCommon.ts';
import {
  isControlledOperatorInstantSearch,
  isPartyExceptOwnerInstantSearch,
  isPartyInstantSearch,
  isStaticExplicitBadFactionEnemyTargetGroup,
  isStaticSingleEnemyOwnerAllyTargetGroup,
  isStaticSingleEnemyTargetGroup,
  isUniqueEnemyMainTargetInstantSearch,
  isZeroSpaceSingleEnemySmartTargetGroup,
} from '../combatProjectionCommon.ts';
import {
  resolveCompiledBuffTargets,
  type CompiledBuffApplicationReference,
} from '../references/compiledReferences.ts';
import { inspectExternalBlackboardUsage } from '../references/externalBlackboardUsage.ts';
import { standardStumpBuffAbilityEventOmissionReason } from '../scenario/standardStumpScenarioPolicy.ts';
import { createSkillSettingProjectionExtensions } from '../skills/skillSettingProjection.ts';
import type { CompiledBuffDefinitionSource } from './buffProjectionTypes.ts';
import {
  collectBuffRuntimeClosure,
  resolveProvenStringBlackboardCandidates,
} from './buffReferenceClosure.ts';
import {
  collectBuffRuntimeLevelEventActionPaths,
  collectBuffRuntimePresentationActionPaths,
  compileBuffRuntimeDefinitionSource,
  isPresentationOnlyBuffStackEffect,
} from './buffRuntimeProjection.ts';
import { collectCombatInvisibleBuffClosureIds } from './combatInvisibleBuffClosure.ts';
import type { CompiledBuffCapturedTargetGroupsSource } from './compiledBuffMetadata.ts';
import { createGlobalBuffProjectionExtensions } from './globalBuffProjection.ts';

export interface BuffProjectileApplication extends CompiledBuffApplicationReference {
  readonly projectileSource: 'actionOwner' | 'actionSource';
}

export interface StandardStumpBuffClosureDiagnostic {
  readonly status: 'blocked' | 'scenario-omitted';
  readonly sourcePath: string;
  readonly reason: string;
}

export interface CompiledStandardStumpBuffClosure {
  readonly sources: ReadonlyMap<string, BuffRuntimeSource>;
  readonly definitions: Readonly<Record<string, CompiledBuffDefinitionSource>>;
  readonly omittedBuffIds: ReadonlySet<string>;
  readonly diagnostics: readonly StandardStumpBuffClosureDiagnostic[];
}

/** 把任意领域给出的根 Buff 编译成同一份固定木桩运行闭包。 */
export function compileStandardStumpBuffClosure(
  rootBuffIds: readonly string[],
  buffDataValue: unknown,
  globalBuffCatalogValue?: unknown,
  skillSettingCatalogValue?: unknown,
  abilityEntityQueries?: CombatActionProjectionContextSource['abilityEntityQueries'],
  createAdditionalExtensions?: (
    sources: ReadonlyMap<string, BuffRuntimeSource>,
    visualOnlyIds: ReadonlySet<string>,
  ) => CombatActionProjectionExtensionsSource,
  rootBuffOwnerTargets: ReadonlyMap<
    string,
    'caster' | 'enemy' | 'currentAbilityEntity'
  > = new Map(),
  preserveBuffIds: ReadonlySet<string> = new Set(),
  gameplayTagRegistry?: GameplayTagRegistry,
  rootBuffSourceTargets: ReadonlyMap<
    string,
    'caster' | 'enemy' | 'currentAbilityEntity'
  > = new Map(),
  provenDefaultKeywordCarrierRootIds: ReadonlySet<string> = new Set(),
  rootBuffCapturedTargetGroups: ReadonlyMap<
    string,
    CompiledBuffCapturedTargetGroupsSource
  > = new Map(),
  rootBuffBlackboards: ReadonlyMap<string, Readonly<Record<string, number | string>>> = new Map(),
  externalBuffBlackboardReads?: ReadonlySet<string>,
  predefinedTagQueries?: CombatActionProjectionContextSource['predefinedTagQueries'],
  projectileApplications: ReadonlyMap<string, readonly BuffProjectileApplication[]> = new Map(),
): CompiledStandardStumpBuffClosure {
  // 回调依赖参与定义收集，但不能和独立根一样免于裁剪，回调投影会同步移除创建动作。
  const lookupBuffIds = [
    ...new Set([
      ...rootBuffIds,
      ...[...projectileApplications.values()].flatMap(entries =>
        entries.map(entry => entry.buffId),
      ),
    ]),
  ];
  const buffData =
    typeof buffDataValue === 'function'
      ? (buffDataValue as (id: string) => unknown)
      : requireRecord(buffDataValue, 'BuffData');
  const globalBuffCatalog: GlobalBuffTemplateCatalogSource | undefined =
    globalBuffCatalogValue === undefined
      ? undefined
      : parseGlobalBuffTemplateCatalogSource(globalBuffCatalogValue);
  const sources = collectBuffRuntimeClosure(
    lookupBuffIds,
    buffData,
    globalBuffCatalog,
    provenDefaultKeywordCarrierRootIds,
    rootBuffBlackboards,
  );
  const {
    owners: buffOwnerTargets,
    sources: buffSourceTargets,
    capturedTargetGroups: buffCapturedTargetGroups,
  } = propagateBuffTargets(
    sources,
    rootBuffOwnerTargets,
    rootBuffSourceTargets,
    globalBuffCatalog,
    rootBuffCapturedTargetGroups,
    projectileApplications,
  );
  const { omittedBuffIds } = planStandardStumpBuffPruning(
    rootBuffIds,
    sources,
    id => {
      const value = typeof buffData === 'function' ? buffData(id) : buffData[id];
      if (value === undefined) throw new Error(`BuffData.${id}: missing definition`);
      return value;
    },
    preserveBuffIds,
  );
  const skillSettingCatalog =
    skillSettingCatalogValue === undefined
      ? undefined
      : parseSkillSettingCatalogSource(skillSettingCatalogValue);
  const diagnostics: StandardStumpBuffClosureDiagnostic[] = [];
  for (const id of omittedBuffIds) {
    diagnostics.push({
      status: 'scenario-omitted',
      sourcePath: `BuffData.${id}`,
      reason:
        'Buff closure has no simulated effect or combat identity consumer in this compiled program',
    });
  }
  for (const [buffId, source] of sources) {
    if (!omittedBuffIds.has(buffId) && isPresentationOnlyBuffStackEffect(source)) {
      diagnostics.push({
        status: 'scenario-omitted',
        sourcePath: `BuffData.${buffId}.stackingSettings.stackEffects`,
        reason:
          'particle-only stack effect does not affect the fixed-target damage simulation; Buff identity and stacking remain active',
      });
    }
  }
  const extensions = {
    ...(globalBuffCatalog === undefined
      ? {}
      : createGlobalBuffProjectionExtensions(globalBuffCatalog)),
    ...(skillSettingCatalog === undefined
      ? {}
      : createSkillSettingProjectionExtensions(skillSettingCatalog)),
    ...(createAdditionalExtensions?.(sources, omittedBuffIds) ?? {}),
  };
  const omittedAbilityEvents = new Map(
    [...sources].map(
      ([id, source]) =>
        [
          id,
          new Set(
            source.graph.abilityEvents
              .filter(
                event =>
                  standardStumpBuffAbilityEventOmissionReason(
                    event.event,
                    buffOwnerTargets.get(id),
                  ) !== null,
              )
              .map(event => event.event),
          ),
        ] as const,
    ),
  );
  // 场景已排除的事件不能继续保活专属子链；共享子定义或独立根仍由其他来路保留。
  const reachableSources = [...omittedAbilityEvents.values()].some(events => events.size > 0)
    ? collectBuffRuntimeClosure(
        lookupBuffIds,
        buffData,
        globalBuffCatalog,
        provenDefaultKeywordCarrierRootIds,
        rootBuffBlackboards,
        omittedAbilityEvents,
      )
    : sources;
  for (const id of sources.keys()) {
    if (reachableSources.has(id)) continue;
    omittedBuffIds.add(id);
    diagnostics.push({
      status: 'scenario-omitted',
      sourcePath: `BuffData.${id}`,
      reason: 'Buff is reachable only through events omitted by the fixed-target scenario',
    });
  }
  const definitions: Record<string, CompiledBuffDefinitionSource> = {};
  for (const [buffId, source] of sources) {
    if (omittedBuffIds.has(buffId)) continue;
    for (const sourcePath of collectBuffRuntimePresentationActionPaths(source)) {
      diagnostics.push({
        status: 'scenario-omitted',
        sourcePath,
        reason:
          'strictly validated presentation action has no effect in the non-rendering combat backend',
      });
    }
    for (const sourcePath of collectBuffRuntimeLevelEventActionPaths(source)) {
      diagnostics.push({
        status: 'scenario-omitted',
        sourcePath,
        reason:
          'strictly validated GameLevelEvent/BattleRecorder publication has no registered production consumer in the fixed-target combat runtime',
      });
    }
    const omittedEvents = new Set<string | number>();
    for (const event of source.graph.abilityEvents) {
      const reason = standardStumpBuffAbilityEventOmissionReason(
        event.event,
        buffOwnerTargets.get(buffId),
      );
      if (reason === null) continue;
      omittedEvents.add(event.event);
      diagnostics.push({
        status: 'scenario-omitted',
        sourcePath: `BuffData.${buffId}.abilityEventAction`,
        reason,
      });
    }
    try {
      const combatInvisibleDynamicBuffBlackboardKeys = new Set(
        source.graph.declaredBlackboard.flatMap(item => {
          const candidates = resolveProvenStringBlackboardCandidates(
            buffId,
            item.key,
            lookupBuffIds,
            sources,
            rootBuffBlackboards,
          );
          return candidates !== null &&
            candidates.length > 0 &&
            candidates.every(candidate => omittedBuffIds.has(candidate))
            ? [item.key]
            : [];
        }),
      );
      const externalUsage = inspectExternalBlackboardUsage(
        collectBuffActionReferences(source.graph),
        reference => {
          if (reference.kind !== 'buff' || reference.id === null) return undefined;
          if (!sources.has(reference.id)) return undefined;
          const value =
            typeof buffData === 'function' ? buffData(reference.id) : buffData[reference.id];
          if (value === undefined) return undefined;
          return {
            value,
            references: collectBuffActionReferences(
              parseReferenceAwareBuffActionGraphSource(value, `BuffData.${reference.id}`, {}),
            ),
          };
        },
      );
      definitions[buffId] = compileBuffRuntimeDefinitionSource(
        source,
        omittedBuffIds,
        omittedEvents,
        extensions,
        abilityEntityQueries,
        {
          isBlackboardKeyUnusedByExternalResources: key =>
            externalBuffBlackboardReads !== undefined &&
            !externalBuffBlackboardReads.has(key) &&
            externalUsage.unresolved.length === 0 &&
            !externalUsage.mentionedKeys.has(key),
          gameplayTagRegistry: gameplayTagRegistry ?? abilityEntityQueries?.gameplayTagRegistry,
          predefinedTagQueries,
          ...(combatInvisibleDynamicBuffBlackboardKeys.size === 0
            ? {}
            : { combatInvisibleDynamicBuffBlackboardKeys }),
          ...(buffOwnerTargets.has(buffId)
            ? { fixedBuffOwnerTarget: buffOwnerTargets.get(buffId)! }
            : {}),
          ...(buffSourceTargets.has(buffId)
            ? { fixedBuffSourceTarget: buffSourceTargets.get(buffId)! }
            : {}),
          ...(buffCapturedTargetGroups.get(buffId)?.enemyKeys.length
            ? {
                staticEnemyTargetGroupKeys: new Set(
                  buffCapturedTargetGroups.get(buffId)!.enemyKeys,
                ),
              }
            : {}),
          enemyOrSpatialTargetGroupKeys: new Set(
            buffCapturedTargetGroups.get(buffId)?.enemyOrSpatialKeys ?? [],
          ),
          ...(buffCapturedTargetGroups.get(buffId)?.zeroSpaceKeys.length
            ? {
                staticZeroSpaceTargetGroupKeys: new Set(
                  buffCapturedTargetGroups.get(buffId)!.zeroSpaceKeys,
                ),
              }
            : {}),
        },
      );
    } catch (error) {
      diagnostics.push({
        status: 'blocked',
        sourcePath: `BuffData.${buffId}`,
        reason:
          `${error instanceof Error ? error.message : String(error)}` +
          ` [fixedBuffOwner=${buffOwnerTargets.get(buffId) ?? 'unknown'}, fixedBuffSource=${buffSourceTargets.get(buffId) ?? 'unknown'}]`,
      });
    }
  }
  return {
    sources,
    definitions: Object.fromEntries(
      Object.entries(definitions).sort(([left], [right]) => left.localeCompare(right)),
    ),
    omittedBuffIds,
    diagnostics,
  };
}

/** 实体子技能和最终 Buff 闭包必须使用同一组外部身份读者，再决定哪些表现链可裁剪。 */
export function planStandardStumpBuffPruning(
  rootBuffIds: readonly string[],
  sources: ReadonlyMap<string, BuffRuntimeSource>,
  loadBuff: (id: string) => unknown,
  preserveBuffIds: ReadonlySet<string> = new Set(),
): { readonly omittedBuffIds: Set<string>; readonly observedBuffIds: ReadonlySet<string> } {
  const rootBuffIdSet = new Set(rootBuffIds);
  const keywordOverrideChildIds = new Set(
    [...sources.values()].flatMap(source =>
      buffActionNodes(source).flatMap(node =>
        node.metadata.enabled &&
        node.body.kind === 'leaf' &&
        node.body.value.family === 'keywordBuff' &&
        node.body.value.action.overrideChildBuffId &&
        node.body.value.action.childBuffId.blackboardKey === null &&
        node.body.value.action.childBuffId.value.length > 0
          ? [node.body.value.action.childBuffId.value]
          : [],
      ),
    ),
  );
  const keywordEnhancementTriggerIds = new Set(
    [...sources.values()].flatMap(source =>
      buffActionNodes(source).flatMap(node =>
        node.metadata.enabled &&
        node.body.kind === 'leaf' &&
        node.body.value.family === 'keywordBuff'
          ? node.body.value.action.enhancements.flatMap(enhancement => enhancement.buffIds)
          : [],
      ),
    ),
  );
  const conditionReadsByBuff = new Map(
    [...sources].map(
      ([id, source]) =>
        [
          id,
          buffActionNodes(source).flatMap(node =>
            node.metadata.enabled &&
            node.body.kind === 'leaf' &&
            node.body.value.family === 'condition'
              ? collectConditionBuffIds(node.body.value.action)
              : node.metadata.enabled &&
                  node.body.kind === 'leaf' &&
                  node.body.value.family === 'buffQuery'
                ? collectConditionBuffIds(node.body.value.action)
                : [],
          ),
        ] as const,
    ),
  );
  const observedBuffIds = new Set([
    ...preserveBuffIds,
    ...keywordOverrideChildIds,
    ...keywordEnhancementTriggerIds,
  ]);
  let omittedBuffIds: Set<string>;
  // 先裁纯表现链，再保留仍会执行的条件所读取的身份。被裁掉的表现监听器
  // 不能反过来保活整条表现链；有效监听新增的身份则需继续向创建者传播。
  for (;;) {
    omittedBuffIds = new Set(
      [
        ...collectCombatInvisibleBuffClosureIds([...sources.keys()], loadBuff, observedBuffIds),
      ].filter(
        id =>
          !preserveBuffIds.has(id) &&
          !keywordOverrideChildIds.has(id) &&
          !keywordEnhancementTriggerIds.has(id) &&
          (!rootBuffIdSet.has(id) || isPresentationOnlyBuffStackEffect(sources.get(id)!)),
      ),
    );
    const previousSize = observedBuffIds.size;
    for (const [id, reads] of conditionReadsByBuff)
      if (!omittedBuffIds.has(id)) for (const read of reads) observedBuffIds.add(read);
    if (observedBuffIds.size === previousSize) break;
  }
  return { omittedBuffIds, observedBuffIds };
}

function collectConditionBuffIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectConditionBuffIds);
  if (value === null || typeof value !== 'object') return [];
  const record = value as Readonly<Record<string, unknown>>;
  if (record.kind === 'characterSpellInfliction') {
    const element = record.element as keyof typeof CHARACTER_INFLICTION_BUFFS;
    return [...CHARACTER_INFLICTION_BUFFS[element]];
  }
  if (
    record.kind === 'constant' &&
    typeof record.value === 'string' &&
    record.value.startsWith('buff_')
  ) {
    return [record.value];
  }
  return Object.entries(record).flatMap(([key, child]) =>
    (key === 'buffId' && typeof child === 'string') || (key === 'buffIds' && Array.isArray(child))
      ? typeof child === 'string'
        ? [child]
        : child.flatMap(item => (typeof item === 'string' ? [item] : collectConditionBuffIds(item)))
      : collectConditionBuffIds(child),
  );
}

function buffActionNodes(source: BuffRuntimeSource) {
  return [
    ...(buffShowsTimelineActions(source)
      ? source.graph.timelineActions.map(item => item.sequence)
      : []),
    ...source.graph.buffEvents.flatMap(item => item.actions),
    ...source.graph.abilityEvents.flatMap(item => item.actions),
    ...source.graph.igniteEvents.flatMap(item => item.actions),
    ...source.damageModifiers.map(item => item.condition),
    ...source.healModifiers.map(item => item.condition),
    ...source.poiseModifiers.map(item => item.condition),
  ].flatMap(sequence => collectImmediateNativeActionNodes(sequence));
}

/** AbilityEntity 创建动作保存的 Context 在该序列后只可能引用刚创建的实体实例。 */
export function collectBuffSpawnedAbilityEntityContextKeys(
  source: BuffRuntimeSource,
): ReadonlySet<string> {
  return new Set(
    buffActionNodes(source).flatMap(node =>
      node.metadata.enabled &&
      node.body.kind === 'leaf' &&
      node.body.value.family === 'abilityEntity' &&
      node.body.value.action.saveToContext &&
      node.body.value.action.contextKey !== ''
        ? [node.body.value.action.contextKey]
        : [],
    ),
  );
}

function propagateBuffTargets(
  sources: ReadonlyMap<string, BuffRuntimeSource>,
  ownerSeeds: ReadonlyMap<string, 'caster' | 'enemy' | 'currentAbilityEntity'>,
  sourceSeeds: ReadonlyMap<string, 'caster' | 'enemy' | 'currentAbilityEntity'>,
  globalBuffCatalog?: GlobalBuffTemplateCatalogSource,
  capturedTargetGroupSeeds: ReadonlyMap<string, CompiledBuffCapturedTargetGroupsSource> = new Map(),
  projectileApplications: ReadonlyMap<string, readonly BuffProjectileApplication[]> = new Map(),
) {
  type Target = 'caster' | 'enemy' | 'currentAbilityEntity';
  const owners = new Map(ownerSeeds);
  const sourceTargets = new Map(sourceSeeds);
  const ownerConflicts = new Set<string>();
  const sourceConflicts = new Set<string>();
  const capturedTargetGroups = new Map(
    [...capturedTargetGroupSeeds].map(
      ([id, groups]) =>
        [
          id,
          {
            enemyKeys: [...new Set(groups.enemyKeys)].sort(),
            enemyOrSpatialKeys: [
              ...new Set([...groups.enemyKeys, ...(groups.enemyOrSpatialKeys ?? [])]),
            ].sort(),
            zeroSpaceKeys: [...new Set(groups.zeroSpaceKeys)]
              .filter(key => !groups.enemyKeys.includes(key))
              .sort(),
          },
        ] as const,
    ),
  );
  const register = (
    map: Map<string, Target>,
    conflicts: Set<string>,
    id: string,
    value?: Target,
  ) => {
    if (value === undefined) return false;
    const previous = map.get(id);
    if (previous !== undefined && previous !== value) {
      map.delete(id);
      conflicts.add(id);
      return false;
    }
    if (previous === undefined && !conflicts.has(id)) {
      map.set(id, value);
      return true;
    }
    return false;
  };
  const registerCapturedTargetGroups = (
    id: string,
    value: CompiledBuffCapturedTargetGroupsSource,
  ) => {
    const normalized = {
      enemyKeys: [...new Set(value.enemyKeys)].sort(),
      enemyOrSpatialKeys: [
        ...new Set([...value.enemyKeys, ...(value.enemyOrSpatialKeys ?? [])]),
      ].sort(),
      zeroSpaceKeys: [...new Set(value.zeroSpaceKeys)]
        .filter(key => !value.enemyKeys.includes(key))
        .sort(),
    };
    const previous = capturedTargetGroups.get(id);
    if (previous === undefined) {
      capturedTargetGroups.set(id, normalized);
      return true;
    }
    // A shared Buff definition may have several producers. Retain only keys
    // whose identity is proven on every producer path.
    const next = {
      enemyKeys: previous.enemyKeys.filter(key => normalized.enemyKeys.includes(key)),
      enemyOrSpatialKeys: previous.enemyOrSpatialKeys.filter(key =>
        normalized.enemyOrSpatialKeys.includes(key),
      ),
      zeroSpaceKeys: previous.zeroSpaceKeys.filter(key => normalized.zeroSpaceKeys.includes(key)),
    };
    if (
      next.enemyOrSpatialKeys.length === previous.enemyOrSpatialKeys.length &&
      next.enemyKeys.length === previous.enemyKeys.length &&
      next.zeroSpaceKeys.length === previous.zeroSpaceKeys.length
    )
      return false;
    capturedTargetGroups.set(id, next);
    return true;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const [globalBuffId, template] of globalBuffCatalog?.byId ?? []) {
      const owner = owners.get(globalBuffId);
      const source = sourceTargets.get(globalBuffId) ?? owner;
      if (owner === undefined) continue;
      for (const child of template.children) {
        // GlobalBuff 把同一子定义投影到固定队伍成员；在单个干员运行闭包中该成员就是 caster。
        changed = register(owners, ownerConflicts, child.buffId, 'caster') || changed;
        changed = register(sourceTargets, sourceConflicts, child.buffId, source) || changed;
      }
    }
    for (const [id, source] of sources) {
      const owner = owners.get(id);
      const sourceTarget = sourceTargets.get(id);
      if (owner === undefined && sourceTarget === undefined) continue;
      // 回调中的 Source 取决于发射节点。能力实体身上的 Buff 可以再次向该实体施加 Buff。
      for (const application of projectileApplications.get(id) ?? []) {
        const caster = application.projectileSource === 'actionOwner' ? owner : sourceTarget;
        const child = resolveCompiledBuffTargets(application, caster);
        changed = register(owners, ownerConflicts, application.buffId, child.target) || changed;
        changed =
          register(sourceTargets, sourceConflicts, application.buffId, child.source) || changed;
      }
      const nodes = buffActionNodes(source);
      const lifecycleNodes = new Set(
        [
          ...(buffShowsTimelineActions(source)
            ? source.graph.timelineActions.map(item => item.sequence)
            : []),
          ...source.graph.buffEvents.flatMap(item => item.actions),
        ].flatMap(sequence => collectImmediateNativeActionNodes(sequence)),
      );
      const staticEnemyTargetGroupKeys = new Set([
        ...(capturedTargetGroups.get(id)?.enemyKeys ?? []),
        ...nodes.flatMap(node =>
          node.metadata.enabled &&
          node.body.kind === 'leaf' &&
          node.body.value.family === 'targetGroup' &&
          (isStaticSingleEnemyTargetGroup(node.body.value.action) ||
            isStaticExplicitBadFactionEnemyTargetGroup(node.body.value.action) ||
            (owner === 'enemy' &&
              isStaticSingleEnemyOwnerAllyTargetGroup(node.body.value.action)) ||
            isZeroSpaceSingleEnemySmartTargetGroup(node.body.value.action)) &&
          (owner === 'caster' || owner === 'currentAbilityEntity')
            ? [node.body.value.action.targetGroupKey]
            : [],
        ),
      ]);
      const staticZeroSpaceTargetGroupKeys = new Set([
        ...staticEnemyTargetGroupKeys,
        ...(capturedTargetGroups.get(id)?.zeroSpaceKeys ?? []),
      ]);
      const abilityEntityTargetGroupKeys = new Set([
        ...collectBuffSpawnedAbilityEntityContextKeys(source),
        ...nodes.flatMap(node =>
          node.metadata.enabled &&
          node.body.kind === 'leaf' &&
          node.body.value.family === 'targetGroup' &&
          node.body.value.action.producerType === 'FindTargetAction' &&
          node.body.value.action.finderType === 'OwnerSpawnedEntityFinder' &&
          node.body.value.action.finderSpawnedObjectType === 'AbilityEntity'
            ? [node.body.value.action.targetGroupKey]
            : [],
        ),
      ]);
      // PickTarget 不改变目标身份；把 OwnerSpawned AbilityEntity 查询的别名继续传播，
      // 后续施加到单个 Context 实例的 Buff 才能获得 currentAbilityEntity owner 证据。
      let targetGroupChanged = true;
      while (targetGroupChanged) {
        targetGroupChanged = false;
        for (const node of nodes) {
          if (
            !node.metadata.enabled ||
            node.body.kind !== 'leaf' ||
            node.body.value.family !== 'targetGroup' ||
            node.body.value.action.producerType !== 'PickTargetAction' ||
            !node.body.value.action.inputTargets.some(
              target =>
                target.targetSource === 'Context' &&
                abilityEntityTargetGroupKeys.has(target.targetGroupKey),
            ) ||
            abilityEntityTargetGroupKeys.has(node.body.value.action.targetGroupKey)
          ) {
            continue;
          }
          abilityEntityTargetGroupKeys.add(node.body.value.action.targetGroupKey);
          targetGroupChanged = true;
        }
      }
      const pendingNodes = nodes.map(node => ({
        node,
        inputTarget: undefined as Target | undefined,
      }));
      for (const { node, inputTarget } of pendingNodes) {
        if (!node.metadata.enabled || node.body.kind !== 'leaf') continue;
        if (
          node.body.value.family === 'aura' &&
          node.body.value.action.kind === 'globalPartyAura'
        ) {
          const action = node.body.value.action;
          const childOwner: Target = action.target === 'enemy' ? 'enemy' : 'caster';
          const childSource = action.buffSource === 'ActionOwner' ? owner : sourceTarget;
          for (const sequence of [action.actionOnEnter, action.actionOnExit])
            pendingNodes.push(
              ...collectImmediateNativeActionNodes(sequence).map(node => ({
                node,
                inputTarget: childOwner,
              })),
            );
          for (const entry of action.buffs) {
            changed = register(owners, ownerConflicts, entry.buffId, childOwner) || changed;
            changed =
              register(sourceTargets, sourceConflicts, entry.buffId, childSource) || changed;
          }
          continue;
        }
        if (
          node.body.value.family === 'globalBuff' &&
          node.body.value.action.kind === 'createGlobalBuff'
        ) {
          const action = node.body.value.action;
          const globalSource =
            action.source.targetSource === 'Owner'
              ? owner
              : action.source.targetSource === 'Source'
                ? sourceTarget
                : undefined;
          for (const entry of action.globalBuffs) {
            changed = register(owners, ownerConflicts, entry.globalBuffId, 'caster') || changed;
            changed =
              register(sourceTargets, sourceConflicts, entry.globalBuffId, globalSource) || changed;
            const template = globalBuffCatalog?.byId.get(entry.globalBuffId);
            for (const child of template?.children ?? []) {
              changed = register(owners, ownerConflicts, child.buffId, 'caster') || changed;
              changed =
                register(sourceTargets, sourceConflicts, child.buffId, globalSource) || changed;
            }
          }
          continue;
        }
        if (node.body.value.family === 'keywordBuff') {
          const action = node.body.value.action;
          const childOwner = action.target.targetSource === 'Owner' ? owner : sourceTarget;
          const childSource = action.source.targetSource === 'Owner' ? owner : sourceTarget;
          changed = register(owners, ownerConflicts, action.carrierBuffId, childOwner) || changed;
          changed =
            register(sourceTargets, sourceConflicts, action.carrierBuffId, childSource) || changed;
          continue;
        }
        if (node.body.value.family === 'forcedElementalStatus') {
          const childId = {
            Fire: 'buff_common_fire_fire_burning_triggered',
            Pulse: 'buff_common_pulse_pulse_conduct_triggered',
            Cryst: 'buff_common_cryst_cryst_frozen_triggered',
            Natural: 'buff_common_natural_natural_corrupt_triggered',
          }[node.body.value.action.statusElement];
          changed = register(owners, ownerConflicts, childId, 'enemy') || changed;
          changed = register(sourceTargets, sourceConflicts, childId, sourceTarget) || changed;
          continue;
        }
        if (node.body.value.family === 'characterSpellInfliction') {
          const action = node.body.value.action;
          const resolve = (target: typeof action.target): Target | undefined =>
            target.targetSource === 'Owner'
              ? owner
              : target.targetSource === 'Source'
                ? sourceTarget
                : target.targetSource === 'MainCharacter' ||
                    isControlledOperatorInstantSearch(target)
                  ? 'caster'
                  : target.targetSource === 'Target' && inputTarget !== undefined
                    ? inputTarget
                    : target.targetSource === 'Target' && lifecycleNodes.has(node)
                      ? owner
                      : undefined;
          const childOwner = resolve(action.target);
          const childSource = resolve(action.source);
          const childId =
            CHARACTER_INFLICTION_BUFFS[action.element][action.directToTriggered ? 1 : 0];
          changed = register(owners, ownerConflicts, childId, childOwner) || changed;
          changed = register(sourceTargets, sourceConflicts, childId, childSource) || changed;
          continue;
        }
        if (node.body.value.family !== 'buffApplication') continue;
        const action = node.body.value.action;
        const childOwner =
          // 原生 Owner/Source 分支直接解析实体；序列化残留的 targetGroupKey 不参与寻址。
          action.target.targetSource === 'Owner'
            ? owner
            : action.target.targetSource === 'Source'
              ? sourceTarget
              : action.target.targetSource === 'Target' && lifecycleNodes.has(node)
                ? owner
                : sourceTarget === 'caster' &&
                    (isControlledOperatorInstantSearch(action.target) ||
                      isPartyExceptOwnerInstantSearch(action.target) ||
                      isPartyInstantSearch(action.target))
                  ? ('caster' as const)
                  : isUniqueEnemyMainTargetInstantSearch(action.target) ||
                      (action.target.targetSource === 'InstantSearch' &&
                        action.target.finderType === 'AllEnemyFinder')
                    ? ('enemy' as const)
                    : (action.target.targetSource === 'Context' ||
                          action.target.targetSource === 'Target') &&
                        (staticEnemyTargetGroupKeys.has(action.target.targetGroupKey) ||
                          capturedTargetGroups
                            .get(id)
                            ?.enemyOrSpatialKeys.includes(action.target.targetGroupKey) === true)
                      ? ('enemy' as const)
                      : action.target.targetSource === 'Context' &&
                          abilityEntityTargetGroupKeys.has(action.target.targetGroupKey)
                        ? ('currentAbilityEntity' as const)
                        : undefined;
        if (childOwner === undefined) continue;
        const childSource =
          action.buffSource === 'ActionOwner'
            ? owner
            : action.buffSource === 'ActionSource'
              ? sourceTarget
              : action.buffSource === 'InputTarget' || action.buffSource === 'ContextTarget'
                ? childOwner
                : undefined;
        for (const entry of action.buffs) {
          if (entry.readIdFromBlackboard || entry.buffId === '') continue;
          changed = register(owners, ownerConflicts, entry.buffId, childOwner) || changed;
          changed = register(sourceTargets, sourceConflicts, entry.buffId, childSource) || changed;
          if (action.passTargetGroupsToBuff) {
            changed =
              registerCapturedTargetGroups(entry.buffId, {
                enemyKeys: [...staticEnemyTargetGroupKeys],
                enemyOrSpatialKeys: [
                  ...new Set([
                    ...staticEnemyTargetGroupKeys,
                    ...(capturedTargetGroups.get(id)?.enemyOrSpatialKeys ?? []),
                  ]),
                ],
                zeroSpaceKeys: [...staticZeroSpaceTargetGroupKeys].filter(
                  key => !staticEnemyTargetGroupKeys.has(key),
                ),
              }) || changed;
          }
        }
      }
    }
  }
  return { owners, sources: sourceTargets, capturedTargetGroups };
}
