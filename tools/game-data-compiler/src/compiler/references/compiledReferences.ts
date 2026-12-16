import { FORCED_SPELL_STATUS_BUFFS } from '../../../../../src/core/combat/infliction/forcedSpellStatus.ts';
import {
  PHYSICAL_NO_GUARD_BUFF,
  PHYSICAL_INFLICTION_BUFFS,
} from '../../../../../src/core/combat/status/physicalInfliction.ts';
import { isRecoveredKeywordCarrierBuffId } from '../../source/keywordActions.ts';
import {
  COMPILED_BUFF_CAPTURED_TARGET_GROUPS,
  COMPILED_BUFF_TARGET_KINDS,
  type CompiledBuffCapturedTargetGroupsSource,
} from '../buffs/compiledBuffMetadata.ts';

type CompiledRecord = Record<string, unknown>;
type BuffParameters = CompiledRecord & {
  readonly [COMPILED_BUFF_TARGET_KINDS]?: { target: string; source?: string };
  readonly [COMPILED_BUFF_CAPTURED_TARGET_GROUPS]?: CompiledBuffCapturedTargetGroupsSource;
};
function asRecord(value: unknown): CompiledRecord | undefined {
  return value !== null && typeof value === 'object' ? (value as CompiledRecord) : undefined;
}

/** 按声明顺序逐次访问每个引用。回调返回 false 表示本节点的子树已单独处理。 */
function visitCompiledRecords(root: unknown, read: (node: CompiledRecord) => void | false) {
  function visit(item: unknown): void {
    if (Array.isArray(item)) return item.forEach(visit);
    const record = asRecord(item);
    if (record && read(record) !== false) Object.values(record).forEach(visit);
  }
  visit(root);
}

/** 从已编译动作树收集显式与隐式 Buff 依赖；动态 ID 在来源编译边界解决。 */
export function collectCompiledBuffIds(value: unknown): ReadonlySet<string> {
  return new Set(collectCompiledBuffApplications(value).map(item => item.buffId));
}

export interface CompiledAbilityEntitySpawnReference {
  readonly abilityEntityId: string;
  readonly skillId?: string;
  readonly sourcePath: string;
}

/**
 * 从已编译动作树收集实体生成边。实体子技能仍可生成其他实体，
 * 因此整名装配必须对这份结果做不动点闭包，不能只收集主动技能的第一层。
 */
export function collectCompiledAbilityEntitySpawns(
  value: unknown,
): readonly CompiledAbilityEntitySpawnReference[] {
  const spawns: CompiledAbilityEntitySpawnReference[] = [];
  visitCompiledRecords(value, record => {
    if (record.kind === 'spawnAbilityEntity') {
      const parameterRecord = asRecord(record.parameters);
      if (!parameterRecord)
        throw new Error('compiled spawnAbilityEntity step is missing parameters');
      const abilityEntityId = parameterRecord.abilityEntityId;
      const skillId = parameterRecord.childSkillId;
      if (typeof abilityEntityId !== 'string' || abilityEntityId.length === 0)
        throw new Error('compiled spawnAbilityEntity step has an invalid abilityEntityId');
      if (skillId !== undefined && (typeof skillId !== 'string' || skillId.length === 0))
        throw new Error('compiled spawnAbilityEntity step has an invalid childSkillId');
      spawns.push({
        abilityEntityId,
        ...(skillId === undefined ? {} : { skillId }),
        sourcePath: `compiled.spawnAbilityEntity.${abilityEntityId}${skillId === undefined ? '' : `.${skillId}`}`,
      });
    }
  });
  return spawns;
}

/**
 * 识别公共 Keyword 投影留下的固定调用协议，供闭包区分“已证明的关键词根”和任意外部 Buff 根。
 * 带 child 覆盖的调用仍由静态引用闭包单独证明，不能借此回退到载体默认 child。
 */
export function collectCompiledDefaultKeywordCarrierIds(value: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  visitCompiledRecords(value, record => {
    if (record.kind !== 'applyBuff' && record.kind !== 'aura') return;
    const parameters = asRecord(record.parameters);
    if (!parameters) return;
    for (const entry of buffEntries(parameters)) {
      const id = entry.buffId;
      const assignments = asRecord(entry.blackboardAssignments);
      if (
        typeof id === 'string' &&
        isRecoveredKeywordCarrierBuffId(id) &&
        parameters.inheritSourceSkillCastInfo === true &&
        assignments &&
        Object.keys(assignments).length === 2 &&
        Object.hasOwn(assignments, 'duration') &&
        Object.hasOwn(assignments, 'rate') &&
        entry.stringBlackboardAssignments === undefined
      )
        ids.add(id);
    }
  });
  return ids;
}

/** 单技能阶段只补物理异常隐式依赖；普通 Buff 的目标上下文由干员闭包装配确定。 */
export function collectCompiledPhysicalInflictionBuffIds(value: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  visitCompiledRecords(value, record => {
    if (
      record.kind === 'applyPhysicalInfliction' &&
      (record.parameters as Record<string, unknown>).type !== 'knockDown'
    ) {
      collectCompiledBuffApplications(record).forEach(application => ids.add(application.buffId));
      return false;
    }
  });
  return ids;
}

export interface CompiledBuffApplicationReference {
  readonly buffId: string;
  readonly target: string;
  readonly source?: string;
  readonly capturedTargetGroups?: CompiledBuffCapturedTargetGroupsSource;
}

export type FixedBuffTarget = 'caster' | 'enemy' | 'currentAbilityEntity';

/** caster 表示本次动作的施法者。投射物从 Buff 发出时，它也可能是该 Buff 的宿主或施加者。 */
export function resolveCompiledBuffTargets(
  application: CompiledBuffApplicationReference,
  caster: FixedBuffTarget | undefined,
) {
  const fixed = (value: string | undefined): FixedBuffTarget | undefined => {
    if (value === 'caster') return caster;
    return value === 'enemy' || value === 'currentAbilityEntity' ? value : undefined;
  };
  const target = [
    'controlledOperator',
    'party',
    'partyExceptCaster',
    'partyExceptCasterAndSameCharacterType',
    'casterAndControlledOperator',
    'casterAndLowestHealthRatioOperatorExceptCaster',
  ].includes(application.target)
    ? ('caster' as const)
    : fixed(application.target);
  return { target, source: fixed(application.source ?? 'caster') };
}

export function collectCompiledBuffApplications(
  value: unknown,
): readonly CompiledBuffApplicationReference[] {
  const applications: CompiledBuffApplicationReference[] = [];
  visitCompiledRecords(value, record => {
    if (record.kind === 'startTyphoeaArchery') {
      const parameters = record.parameters;
      if (
        parameters === null ||
        typeof parameters !== 'object' ||
        !('markBuffId' in parameters) ||
        typeof parameters.markBuffId !== 'string' ||
        parameters.markBuffId.length === 0
      )
        throw new Error('compiled archery registration is missing its mark Buff');
      // 专用瞄准系统只标记敌人；来源依赖注册动作环境，不能擅自认定为干员。
      applications.push({ buffId: parameters.markBuffId, target: 'enemy', source: 'unknown' });
    }
    if (record.kind === 'applyPhysicalInfliction') {
      const parameters = record.parameters as BuffParameters;
      const type = parameters.type;
      if (type !== 'fracture' && type !== 'crush' && type !== 'airborne' && type !== 'knockDown')
        throw new Error('compiled physical infliction step has invalid type');
      const kinds = parameters[COMPILED_BUFF_TARGET_KINDS];
      const query = parameters.target as { kind?: string; target?: string };
      const target =
        kinds?.target ?? (query.kind === 'fixed' ? query.target : 'unknown') ?? 'unknown';
      const source = kinds?.source;
      const binding = { target, ...(source === undefined ? {} : { source }) };
      const controlled = type === 'airborne' || type === 'knockDown';
      if (!(controlled && parameters.targetFilter === 'skipAll')) {
        applications.push({ buffId: PHYSICAL_INFLICTION_BUFFS[type], ...binding });
        if (!(controlled && parameters.force))
          applications.push({ buffId: PHYSICAL_NO_GUARD_BUFF, ...binding });
      }
    }
    if (record.kind === 'forceSpellStatus') {
      const parameters = record.parameters as BuffParameters & {
        element: keyof typeof FORCED_SPELL_STATUS_BUFFS;
        target: string | { kind?: string; target?: string };
      };
      const buffId = FORCED_SPELL_STATUS_BUFFS[parameters.element];
      if (buffId === undefined) throw new Error('compiled forceSpellStatus has invalid element');
      const kinds = parameters[COMPILED_BUFF_TARGET_KINDS];
      applications.push({
        buffId,
        target:
          kinds?.target ??
          (typeof parameters.target === 'string'
            ? parameters.target
            : parameters.target.kind === 'fixed'
              ? (parameters.target.target ?? 'unknown')
              : 'unknown'),
        ...(kinds?.source === undefined ? {} : { source: kinds.source }),
      });
    }
    if (record.kind === 'applyBuff' || record.kind === 'aura') {
      const parameters: BuffParameters | undefined = asRecord(record.parameters);
      if (!parameters) throw new Error('compiled applyBuff step is missing parameters');
      const kinds = parameters[COMPILED_BUFF_TARGET_KINDS];
      const query = asRecord(parameters.targets);
      const target =
        kinds?.target ??
        (query?.kind === 'fixed'
          ? query.target
          : query?.kind === 'characterTeam' || query?.kind === 'mainCharacter'
            ? 'caster'
            : query?.kind
              ? 'unknown'
              : undefined);
      if (typeof target !== 'string' || target.length === 0)
        throw new Error('compiled applyBuff step has an invalid target');
      const source =
        kinds !== undefined
          ? kinds.source
          : parameters.source === undefined
            ? undefined
            : 'unknown';
      const capturedTargetGroups = parameters[COMPILED_BUFF_CAPTURED_TARGET_GROUPS];
      for (const entry of buffEntries(parameters)) {
        const buffId = entry.buffId;
        if (typeof buffId !== 'string' || buffId.length === 0)
          throw new Error('compiled applyBuff step has an invalid buffId');
        applications.push({
          buffId,
          target,
          ...(typeof source === 'string' ? { source } : {}),
          ...(capturedTargetGroups === undefined ? {} : { capturedTargetGroups }),
        });
      }
    }
  });
  return applications;
}

/** 同一 Buff 被多处创建时，只有每处都传入且类别一致的目标组才是闭包内的已知条件。 */
export function mergeCapturedBuffTargetGroups(
  applications: readonly CompiledBuffApplicationReference[],
): ReadonlyMap<string, CompiledBuffCapturedTargetGroupsSource> {
  const grouped = Map.groupBy(
    applications.filter(item => item.capturedTargetGroups !== undefined),
    application => application.buffId,
  );
  return new Map(
    [...grouped].map(([buffId, applications]) => {
      const [first, ...rest] = applications.map(application => application.capturedTargetGroups!);
      const captured = rest.reduce<CompiledBuffCapturedTargetGroupsSource>(
        (current, next) => ({
          enemyKeys: current.enemyKeys.filter(key => next.enemyKeys.includes(key)),
          ...(current.enemyOrSpatialKeys || next.enemyOrSpatialKeys
            ? {
                enemyOrSpatialKeys: [
                  ...new Set([...current.enemyKeys, ...(current.enemyOrSpatialKeys ?? [])]),
                ].filter(
                  key => next.enemyKeys.includes(key) || next.enemyOrSpatialKeys?.includes(key),
                ),
              }
            : {}),
          zeroSpaceKeys: current.zeroSpaceKeys.filter(key => next.zeroSpaceKeys.includes(key)),
        }),
        first!,
      );
      return [buffId, captured] as const;
    }),
  );
}

/** 收集已编译树中会观察 Buff 身份的静态条件；这种空 Buff 是逻辑标记，不能按纯表现裁剪。 */
export function collectCompiledBuffIdentityReadIds(value: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  function add(id: unknown) {
    if (typeof id === 'string' && id.length > 0) ids.add(id);
  }
  function addIds(values: unknown) {
    if (Array.isArray(values)) values.forEach(add);
  }
  visitCompiledRecords(value, record => {
    switch (record.kind) {
      case 'buffIdStackCompare':
      case 'eventBuffIdMatch':
      case 'smartTargetByBuff':
        addIds(record.buffIds);
        break;
      case 'readBuffStackCount':
      case 'readBuffBlackboard':
      case 'readBuffRemainingDuration': {
        const query = asRecord(asRecord(record.parameters)?.query);
        if (query?.kind === 'id') addIds(query.buffIds);
        break;
      }
      case 'applyBuff':
      case 'aura': {
        const parameters = asRecord(record.parameters);
        if (!parameters) return;
        for (const entry of buffEntries(parameters)) {
          add(asRecord(entry.stringBlackboardAssignments)?.child_buff_id);
          if (Array.isArray(entry.keywordEnhancements)) {
            for (const enhancement of entry.keywordEnhancements)
              addIds(asRecord(enhancement)?.triggerBuffIds);
          }
        }
      }
    }
  });
  return ids;
}
function buffEntries(parameters: Record<string, unknown>): readonly Record<string, unknown>[] {
  if (!Array.isArray(parameters.buffs))
    throw new Error('compiled applyBuff is missing its Buff list');
  return parameters.buffs.map(entry => {
    const record = asRecord(entry);
    if (!record) throw new Error('compiled applyBuff has an invalid Buff entry');
    return record;
  });
}
