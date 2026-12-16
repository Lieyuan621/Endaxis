import { projectActionTargetQuery } from '../conditions/combatConditionProjection.ts';
import type { NativeActionNodeSource } from '../../source/controlFlow.ts';
import type { KnownNativeActionLeafSource } from '../../source/actionLeaf.ts';
import type { CompiledBuffStepSource } from './combatActionProjectionTypes.ts';
import { projectAnimationCurveKeys } from '../animationCurveProjection.ts';
import { projectFinishOwner } from './timelineControlProjection.ts';
import {
  type ProjectedTargetGroup,
  type CombatActionProjectionContextSource,
  type CombatActionProjectionExtensionsSource,
  requireActionOwnerProjection,
  actionValueOperand,
  projectGameplayTags,
} from '../combatProjectionCommon.ts';
import {
  compileActionNode,
  projectBuffAssignments,
  projectStringBuffAssignments,
} from './combatActionLeafProjection.ts';
import { projectTargetGroup } from './targetGroupProjection.ts';

/** 实体、时间膨胀、目标组和显式投射物扩展的叶子分派。
 * 本层按原顺序处理特殊分支，剩余动作委托普通叶子投影；目标组状态只沿调用返回。 */

export function compileBuffLeafNode(
  node: NativeActionNodeSource<KnownNativeActionLeafSource>,
  visualOnlyIds: ReadonlySet<string>,
  partyTargetGroups: ReadonlyMap<string, ProjectedTargetGroup>,
  context: CombatActionProjectionContextSource,
  extensions: CombatActionProjectionExtensionsSource = {},
): {
  readonly steps: readonly CompiledBuffStepSource[];
  readonly state: ReadonlyMap<string, ProjectedTargetGroup>;
} {
  const { sourcePath } = node;
  if (node.body.kind !== 'leaf') {
    throw new Error(`${sourcePath}: expected an action leaf`);
  }
  const { family, action } = node.body.value;

  if (family === 'saveTransferredSource') {
    if (action.contextKey === '') return { steps: [], state: partyTargetGroups };
    const nextGroups = new Map(partyTargetGroups);
    nextGroups.set(action.contextKey, 'runtimeTargets');
    return {
      steps: [
        {
          kind: 'saveTransferredSource',
          parameters: {
            source: projectActionTargetQuery(action.source, context, sourcePath),
            saveToContextKey: action.contextKey,
          },
        },
      ],
      state: nextGroups,
    };
  }
  if (family === 'skillSlotReplacement') {
    const compile = extensions.compileSkillSlotReplacement;
    if (compile !== undefined) {
      return {
        steps: compile(action, sourcePath, context),
        state: partyTargetGroups,
      };
    }
  }
  if (family === 'rayCastTargetGroup') {
    const plainOwnerSource =
      action.source.targetSource === 'Owner' &&
      action.source.targetGroupKey === '' &&
      action.source.finderType === null &&
      action.source.validatorTypes.length === 0 &&
      action.source.postProcessorTypes.length === 0;
    const contextSpatialSource =
      action.source.targetSource === 'Context' &&
      action.source.targetGroupKey !== '' &&
      action.source.finderType === null &&
      action.source.validatorTypes.length === 0 &&
      action.source.postProcessorTypes.length === 0 &&
      (['abilityEntity', 'enemy', 'spatialPoint'].includes(
        partyTargetGroups.get(action.source.targetGroupKey) ?? '',
      ) ||
        context.staticAbilityEntityTargetGroupKeys?.has(action.source.targetGroupKey) === true);
    const fixedPointTarget =
      ((action.target.targetSource === 'Owner' && action.target.targetGroupKey === '') ||
        (action.target.targetSource === 'Target' &&
          action.target.targetGroupKey === '' &&
          (context.actionTargetTarget === 'enemy' ||
            (context.actionTargetTarget === 'actionInputTarget' &&
              context.actionInputIsZeroSpace === true))) ||
        (action.target.targetSource === 'Context' &&
          action.target.targetGroupKey === action.source.targetGroupKey &&
          contextSpatialSource)) &&
      action.target.finderType === 'FixedPointFinder' &&
      action.target.validatorTypes.length === 0 &&
      action.target.postProcessorTypes.length === 0;
    if (
      (context.actionOwnerTarget !== 'caster' &&
        context.actionOwnerTarget !== 'currentAbilityEntity' &&
        !(
          context.actionOwnerTarget === 'buffOwner' &&
          context.fixedBuffOwnerTarget === 'currentAbilityEntity'
        )) ||
      action.moveType !== 'PointToPoint' ||
      (!plainOwnerSource && !contextSpatialSource) ||
      !fixedPointTarget ||
      // 开启过滤时，当前只证明干员 Owner 的自动敌对阵营；不推断实体宿主的阵营。
      (action.useFaction && context.actionOwnerTarget !== 'caster') ||
      !action.autoSetTargetFaction ||
      action.containsUnMarkable ||
      action.factionTarget !== 'Anti' ||
      action.rayMaxLength <= 0 ||
      action.rayRadius < 0 ||
      action.raycastSegmentCount !== 0
    ) {
      throw new Error(
        `${sourcePath}: unsupported RayCastEffectAction stump projection ${JSON.stringify({
          actionOwnerTarget: context.actionOwnerTarget,
          fixedBuffOwnerTarget: context.fixedBuffOwnerTarget,
          plainOwnerSource,
          contextSpatialSource,
          fixedPointTarget,
          sourceGroup: partyTargetGroups.get(action.source.targetGroupKey),
          staticAbilityEntitySource: context.staticAbilityEntityTargetGroupKeys?.has(
            action.source.targetGroupKey,
          ),
        })}`,
      );
    }
    // The standard model contains one enemy and treats every range query as
    // finding every modeled instance. Native code clears both handles on each
    // tick and then writes the current ray hits, so this action establishes an
    // enemy group and a spatial hit-position group without a runtime geometry step.
    const nextGroups = new Map(partyTargetGroups);
    nextGroups.set(action.targetGroupKey, 'enemy');
    nextGroups.set(action.hitPosGroupKey, 'spatialPoint');
    return { steps: [], state: nextGroups };
  }
  if (family === 'lifecycle') {
    return {
      steps: [projectFinishOwner(action, context, sourcePath)],
      state: partyTargetGroups,
    };
  }
  if (family === 'projectile') {
    const target = action.target;
    if (
      target.targetSource === 'Context' &&
      target.targetGroupKey !== '' &&
      partyTargetGroups.get(target.targetGroupKey) === 'empty'
    ) {
      return { steps: [], state: partyTargetGroups };
    }
    const compile = extensions.compileProjectileLaunch;
    if (compile === undefined)
      throw new Error(`${sourcePath}: projectile launch projection is unavailable`);
    if (
      target.targetSource === 'Context' &&
      target.targetGroupKey !== '' &&
      (context.singleEnemyTargetGroupKeys?.has(target.targetGroupKey) === true ||
        partyTargetGroups.get(target.targetGroupKey) === 'dynamicEnemy') &&
      context.staticEnemyTargetGroupKeys?.has(target.targetGroupKey) !== true
    ) {
      // 标签筛选后的组可能为空。只在实际迭代体中证明目标是唯一敌人，
      // 不能把“至多一个敌人”升级成整条序列的“必有敌人”。
      const compiled = compile(action, sourcePath, {
        ...context,
        staticEnemyTargetGroupKeys: new Set([
          ...(context.staticEnemyTargetGroupKeys ?? []),
          target.targetGroupKey,
        ]),
        staticZeroSpaceTargetGroupKeys: new Set([
          ...(context.staticZeroSpaceTargetGroupKeys ?? []),
          target.targetGroupKey,
        ]),
      });
      return {
        steps: withProjectileTargets(compiled, {
          kind: 'context',
          contextKey: target.targetGroupKey,
        }),
        state: partyTargetGroups,
      };
    }
    if (
      action.callbacks.every(callback => !callback.enabled) &&
      target.targetSource === 'Context' &&
      target.targetGroupKey !== '' &&
      (partyTargetGroups.get(target.targetGroupKey) === 'abilityEntity' ||
        context.staticAbilityEntityTargetGroupKeys?.has(target.targetGroupKey) === true)
    ) {
      // 能力实体实例也位于零空间，但不能把目标组当作恰好一个目标。
      // 保留实际查询结果的基数：空组不发射，每个存活句柄各发射一次。
      const compiled = compile(action, sourcePath, {
        ...context,
        staticZeroSpaceTargetGroupKeys: new Set([
          ...(context.staticZeroSpaceTargetGroupKeys ?? []),
          target.targetGroupKey,
        ]),
      });
      return {
        steps: withProjectileTargets(compiled, {
          kind: 'context',
          contextKey: target.targetGroupKey,
        }),
        state: partyTargetGroups,
      };
    }
    const targetIsEnemy =
      target.targetSource === 'Context' &&
      target.targetGroupKey !== '' &&
      partyTargetGroups.get(target.targetGroupKey) === 'enemy';
    const targetIsSpatialPoint =
      target.targetSource === 'Context' &&
      target.targetGroupKey !== '' &&
      partyTargetGroups.get(target.targetGroupKey) === 'spatialPoint';
    const compiled = compile(
      action,
      sourcePath,
      targetIsEnemy || targetIsSpatialPoint
        ? {
            ...context,
            staticEnemyTargetGroupKeys: new Set([
              ...(context.staticEnemyTargetGroupKeys ?? []),
              ...(targetIsEnemy ? [target.targetGroupKey] : []),
            ]),
            staticZeroSpaceTargetGroupKeys: new Set([
              ...(context.staticZeroSpaceTargetGroupKeys ?? []),
              target.targetGroupKey,
            ]),
          }
        : context,
    );
    // 原生逐个消费目标视图；合并的固定落点与随机点具有相同的发射基数语义。
    const usesTargetGroup = target.targetSource === 'Context' && target.targetGroupKey !== '';
    return {
      steps: usesTargetGroup
        ? withProjectileTargets(compiled, { kind: 'context', contextKey: target.targetGroupKey })
        : compiled,
      state: partyTargetGroups,
    };
  }
  if (family === 'globalBuff') {
    const compile = extensions.compileGlobalBuffAction;
    if (compile === undefined)
      throw new Error(`${sourcePath}: GlobalBuff projection is unavailable`);
    return {
      steps: compile(action, sourcePath, context),
      state: partyTargetGroups,
    };
  }
  if (family === 'skillSetting') {
    const compile = extensions.compileSkillSettingRead;
    if (compile === undefined)
      throw new Error(`${sourcePath}: SkillSetting projection is unavailable`);
    return {
      steps: compile(action, sourcePath, context),
      state: partyTargetGroups,
    };
  }
  if (family === 'abilityEntity') {
    // 原生 TryAttachWeaponModel 仅挂接武器视图；满潜选项读取的是武器装饰特效。
    // 保留能力实体与子技能，模型挂接参数不进入战斗投影。
    const bornAt = projectActionTargetQuery(action.bornAt, context, `${sourcePath}.bornAt`);
    const sourceIsOwner = action.sourceType === 'ActionOwner';
    if (sourceIsOwner) requireActionOwnerProjection(context, sourcePath);
    const sourceIsActionSource = action.sourceType === 'ActionSource';
    const sourceContextKey =
      action.sourceType === 'ContextTarget' && action.sourceContextKey !== ''
        ? action.sourceContextKey
        : undefined;
    const sourceIsInput = action.sourceType === 'CurrentTarget';
    const targetQuery = action.setTarget
      ? projectActionTargetQuery(action.target, context, `${sourcePath}.abilityEntityTarget`)
      : undefined;
    const disabledAssignmentsArePlaceholders =
      !action.assignEntityBlackboard &&
      action.assignments.every(
        assignment =>
          assignment.targetKey === '' &&
          assignment.inputValueKey === '' &&
          !assignment.useDirectValue &&
          assignment.valueType === 'Numeric' &&
          assignment.numericValue === 0 &&
          assignment.stringValue === '',
      );
    const assignmentShapeMatches = action.assignEntityBlackboard
      ? action.assignments.every(item => item.targetKey !== '')
      : disabledAssignmentsArePlaceholders;
    const enabledAssignments = action.assignEntityBlackboard ? action.assignments : [];
    const assignments = projectBuffAssignments(enabledAssignments, sourcePath);
    const stringAssignments = projectStringBuffAssignments(enabledAssignments);
    if (
      !action.setSource ||
      (!sourceIsActionSource &&
        !sourceIsOwner &&
        !sourceIsInput &&
        sourceContextKey === undefined) ||
      action.checkNavmeshAreaName ||
      action.forbiddenAreaNames.length !== 0 ||
      !assignmentShapeMatches ||
      action.saveToContext !== (action.contextKey !== '')
    )
      throw new Error(
        `${sourcePath}: unsupported AbilityEntity spawn projection ` +
          JSON.stringify({
            setSource: action.setSource,
            sourceIsActionSource,
            sourceIsOwner,
            sourceContextKey: action.sourceContextKey,
            setTarget: action.setTarget,
            targetQuery,
            checkNavmeshAreaName: action.checkNavmeshAreaName,
            forbiddenAreaNameCount: action.forbiddenAreaNames.length,
            assignmentShapeMatches,
            assignBlackboard: action.assignBlackboard,
            overrideDuration: action.overrideDuration,
            durationBlackboardKey: action.duration.blackboardKey,
            durationValue: action.duration.value,
            saveContextShapeMatches: action.saveToContext === (action.contextKey !== ''),
            pauseEffectOnEnd: action.pauseEffectOnEnd,
            inheritSourceSkillCastId: action.inheritSourceSkillCastId,
            dieWhenSourceDies: action.dieWhenSourceDies,
            ...(action.dieWhenTargetDies ? { dieWhenTargetDies: true } : {}),
            dieOnEnd: action.dieOnEnd,
          }),
      );
    // 1.4.4 SpawnAbilityEntity.OnEnd (RVA 0x03F52450) 对 pauseEffectOnEnd
    // 与 dieOnEnd 走两条独立分支：前者只调用已生成实体的特效暂停接口，
    // 后者才结束逻辑实体。Next 无渲染后端因而完整保留来源事实，
    // 但不为 pauseEffectOnEnd 生成战斗步骤；dieOnEnd 由 finishByAction 保留。
    // SpawnAbilityEntity.ExecuteInternal：只有 overrideDuration=true 才求值
    // duration；关闭时其中的字面值/黑板键是未选中的序列化残留。Target 与原生公共解析器一致，
    // 不读取序列化 targetGroupKey。出生位置、挂点和旋转均已
    // 由来源 IR 严格保留；零空间模型只保留实体身份、
    // 技能与黑板继承。带区域准入检查的生成仍可能改变“是否出生”，不能在此省略。
    const nextGroups = new Map(partyTargetGroups);
    if (action.saveToContext) nextGroups.set(action.contextKey, 'abilityEntity');
    const spawnStep = {
      kind: 'spawnAbilityEntity' as const,
      parameters: {
        bornAt,
        abilityEntityId: action.abilityEntityId,
        ...(action.skillId.length === 0 ? {} : { childSkillId: action.skillId }),
        ...(action.sourceType === 'ActionSource' ? { source: { kind: 'source' as const } } : {}),
        ...(sourceIsOwner ? { source: { kind: 'owner' as const } } : {}),
        ...(sourceIsInput ? { source: { kind: 'inputTarget' as const } } : {}),
        ...(sourceContextKey === undefined
          ? {}
          : { source: { kind: 'context' as const, key: sourceContextKey } }),
        inheritActionBlackboard: action.assignBlackboard,
        ...(action.inheritSourceSkillCastId ? {} : { inheritSourceSkillCastInfo: false }),
        dieWhenSourceDies: action.dieWhenSourceDies,
        ...(action.dieWhenTargetDies ? { dieWhenTargetDies: true } : {}),
        ...(action.dieOnEnd ? { finishByAction: true } : {}),
        ...(targetQuery === undefined ? {} : { target: targetQuery }),
        ...(action.allowMultiInputTarget ? { allowMultiInputTarget: true } : {}),
        ...(action.overrideDuration
          ? { overrideDurationSeconds: actionValueOperand(action.duration) }
          : {}),
        ...(action.saveToContext ? { saveToContextKey: action.contextKey } : {}),
        ...(Object.keys(assignments).length === 0 ? {} : { blackboardAssignments: assignments }),
        ...(Object.keys(stringAssignments).length === 0
          ? {}
          : { stringBlackboardAssignments: stringAssignments }),
      },
    };
    return {
      steps: [spawnStep],
      state: nextGroups,
    };
  }
  if (family === 'abilityEntityDuration') {
    if (
      !action.setMultipleTargets &&
      action.actionTargetType === 'InputTarget' &&
      action.targetContextKey === '' &&
      action.operation === 'Assign' &&
      context.actionTargetTarget === 'currentAbilityEntity'
    ) {
      return {
        steps: [
          {
            kind: 'setAbilityEntityRemainingDuration',
            parameters: {
              target: { kind: 'inputTarget' },
              value: actionValueOperand(action.value),
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (
      action.setMultipleTargets ||
      action.actionTargetType !== 'ContextTarget' ||
      action.operation !== 'Assign' ||
      action.target.targetSource !== 'Target' ||
      action.target.targetGroupKey !== '' ||
      action.target.finderType !== null ||
      action.target.validatorTypes.length !== 0 ||
      action.target.postProcessorTypes.length !== 0 ||
      partyTargetGroups.get(action.targetContextKey) !== 'abilityEntity'
    )
      throw new Error(`${sourcePath}: unsupported AbilityEntity duration projection`);
    return {
      steps: [
        {
          kind: 'setAbilityEntityRemainingDuration',
          parameters: {
            target: { kind: 'context', key: action.targetContextKey },
            value: actionValueOperand(action.value),
          },
        },
      ],
      state: partyTargetGroups,
    };
  }
  if (family === 'abilityEntityTarget') {
    return {
      steps: [
        {
          kind: 'setAbilityEntityTarget',
          parameters: {
            targets: projectActionTargetQuery(action.target, context, `${sourcePath}.target`),
          },
        },
      ],
      state: partyTargetGroups,
    };
  }
  if (family === 'interrupt') {
    const defenderIsEnemy =
      (action.defender.targetSource === 'Target' &&
        (context.actionTargetTarget === 'enemy' ||
          (context.actionTargetTarget === 'actionInputTarget' &&
            action.overrideSuperArmorLimit === -1) ||
          (context.actionTargetTarget === 'buffOwner' &&
            context.fixedBuffOwnerTarget === 'enemy'))) ||
      (action.defender.targetSource === 'Context' &&
        (context.staticEnemyTargetGroupKeys?.has(action.defender.targetGroupKey) === true ||
          partyTargetGroups.get(action.defender.targetGroupKey) === 'dynamicEnemy' ||
          partyTargetGroups.get(action.defender.targetGroupKey) === 'enemy')) ||
      (action.defender.targetSource === 'Owner' && context.fixedBuffOwnerTarget === 'enemy');
    if (action.attacker.targetSource !== 'Source' || !defenderIsEnemy)
      throw new Error(`${sourcePath}: unsupported InterruptAction stump projection`);
    // 玩家伤害模型不模拟敌方主动行为及受击硬直；来源是否干员不改变这一边界。
    // 投射物命中输入保留真实身份，
    // 不能为了省略敌方控制而把整个回调目标改成 enemy。当前墨魂模板初始霸体 50，
    // 高于这里使用的默认中断门槛 20；不将 InterruptAction 映射为无条件结束子技能。
    // 此省略不代表通用能力实体已实现受击硬直或完整的霸体判定。
    return { steps: [], state: partyTargetGroups };
  }
  if (family === 'stumpControl') {
    if (action.kind === 'exitControlledState') {
      return { steps: [{ kind: 'exitControlledState', parameters: {} }], state: partyTargetGroups };
    }
    if (action.kind === 'blowOffEnemy') {
      if (action.deadOption !== 'OnlyDead')
        throw new Error(`${sourcePath}: live-target BlowOffEnemy processing is not projected`);
      return {
        steps: [
          {
            kind: 'blowOffEnemy',
            parameters: {
              source: projectActionTargetQuery(action.source, context, sourcePath),
              targets: projectActionTargetQuery(action.target, context, sourcePath),
              deadOption: 'OnlyDead',
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (action.kind === 'pushBack') {
      return {
        steps: [
          {
            kind: 'pushBack',
            parameters: {
              source: projectActionTargetQuery(action.source, context, sourcePath),
              targets: projectActionTargetQuery(action.target, context, sourcePath),
              sourcePoint: projectActionTargetQuery(action.sourcePoint, context, sourcePath),
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (action.kind === 'pull') {
      return {
        steps: [
          {
            kind: 'pull',
            parameters: {
              targets: projectActionTargetQuery(
                action.target,
                context,
                `${sourcePath}.targetSettings`,
              ),
              destination: projectActionTargetQuery(
                action.source,
                context,
                `${sourcePath}.destination`,
              ),
              targetType: action.targetType,
              alwaysNext: action.alwaysNext,
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (action.kind === 'launchUpward') {
      const sourceIsCaster =
        (action.source.targetSource === 'Source' && context.actionSourceTarget === 'caster') ||
        (action.source.targetSource === 'Owner' &&
          (context.actionOwnerTarget === 'caster' ||
            context.actionOwnerTarget === 'currentAbilityEntity'));
      const targetIsEnemy =
        (action.target.targetSource === 'Target' && context.actionTargetTarget === 'enemy') ||
        (action.target.targetSource === 'Context' &&
          (context.staticEnemyTargetGroupKeys?.has(action.target.targetGroupKey) === true ||
            context.singleEnemyTargetGroupKeys?.has(action.target.targetGroupKey) === true ||
            partyTargetGroups.get(action.target.targetGroupKey) === 'enemy'));
      if (
        !sourceIsCaster ||
        !targetIsEnemy ||
        action.deadOption !== 'AllValid' ||
        action.returnTrueWhen !== 'Always'
      ) {
        throw new Error(`${sourcePath}: unsupported LaunchUpward stump projection`);
      }
      // LaunchUpwardAction 直接进入敌人的控制/空间状态，
      // 不经过 AirborneAction 的破防、状态 Buff 或物理异常事件链。Always 使控制结果
      // 不改变后续序列分支；固定木桩不模拟位移、受控生命周期和原生特效。
      return { steps: [], state: partyTargetGroups };
    }
    if (action.kind === 'takeDown') {
      const sourceIsCaster =
        (action.source.targetSource === 'Source' && context.actionSourceTarget === 'caster') ||
        (action.source.targetSource === 'Owner' &&
          (context.actionOwnerTarget === 'caster' ||
            context.actionOwnerTarget === 'currentAbilityEntity'));
      const targetIsEnemy =
        (action.target.targetSource === 'Target' && context.actionTargetTarget === 'enemy') ||
        (action.target.targetSource === 'Context' &&
          (context.staticEnemyTargetGroupKeys?.has(action.target.targetGroupKey) === true ||
            partyTargetGroups.get(action.target.targetGroupKey) === 'enemy'));
      if (
        !sourceIsCaster ||
        !targetIsEnemy ||
        action.deadOption !== 'AllValid' ||
        action.returnTrueWhen !== 'Always'
      ) {
        throw new Error(`${sourcePath}: unsupported TakeDown stump projection`);
      }
      // TakeDownAction 进入敌人的受控动画状态机，不产生伤害、
      // 资源或物理异常事件。固定木桩没有主动/受控行为，邻接数值动作仍按原序执行。
      return { steps: [], state: partyTargetGroups };
    }
    if (action.kind === 'targetHitStop') {
      if (
        action.affectType !== 'OnlyAttacker' &&
        action.affectType !== 'OnlyTarget' &&
        action.affectType !== 'Both'
      )
        throw new Error(`${sourcePath}: unsupported hit-stop affect type ${action.affectType}`);
      const priority = extensions.resolveTimeDilationPriority?.(action.priorityTagId, sourcePath);
      if (priority === undefined || !Number.isFinite(priority))
        throw new Error(`${sourcePath}: unsupported hit-stop priority`);
      return {
        steps: [
          {
            kind: 'startTimeDilation',
            parameters: {
              scope: 'hitStop',
              attacker: projectActionTargetQuery(action.source, context, `${sourcePath}.attacker`),
              targets: projectActionTargetQuery(action.target, context, `${sourcePath}.target`),
              affectType: action.affectType,
              durationSeconds: { kind: 'constant', value: action.durationSeconds },
              priority,
              curve:
                action.directCurveKeys.length > 0
                  ? {
                      kind: 'inline',
                      keys: projectAnimationCurveKeys(action.directCurveKeys, sourcePath),
                    }
                  : { kind: 'named', key: action.curveKey },
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (
      action.kind === 'enemyHurtAnimation' &&
      action.target.targetSource === 'Context' &&
      partyTargetGroups.get(action.target.targetGroupKey) === 'empty'
    )
      return { steps: [], state: partyTargetGroups };
    const targetIsEnemy =
      action.target.targetSource === 'Target' ||
      (action.target.targetSource === 'Owner' && context.fixedBuffOwnerTarget === 'enemy') ||
      (action.target.targetSource === 'Context' &&
        (context.staticEnemyTargetGroupKeys?.has(action.target.targetGroupKey) === true ||
          partyTargetGroups.get(action.target.targetGroupKey) === 'enemy' ||
          partyTargetGroups.get(action.target.targetGroupKey) === 'dynamicEnemy'));
    // EnemyHurtAnimAction 只驱动敌方受击组件（部位会先取主体），不把动态目标组
    // 改写为敌人。沿用木桩受击/位移裁剪；此豁免不适用于 HitStop 或其他控制动作。
    const runtimeEnemyHurtAnimation =
      action.kind === 'enemyHurtAnimation' &&
      action.target.targetSource === 'Context' &&
      partyTargetGroups.get(action.target.targetGroupKey) === 'runtimeTargets';
    // 尚待接入的受击/吹飞控制保留原有目标范围诊断。
    if (!targetIsEnemy && !runtimeEnemyHurtAnimation)
      throw new Error(`${sourcePath}: unsupported static-enemy control projection`);
    return { steps: [], state: partyTargetGroups };
  }
  if (family === 'castingControl') {
    if (context.actionSourceTarget !== 'caster')
      throw new Error(`${sourcePath}: unsupported ChannelingCastingAction owner`);
    // 原生动作只在自身区间持有禁止切人/回中/再次施法的句柄及同寿命标记 Buff。
    // Endaxis 直接安排现实时间操作，当前技能自身的占用区间已覆盖该限制；没有黑板或战斗输出。
    return { steps: [], state: partyTargetGroups };
  }
  if (family === 'timeDilation') {
    if (action.kind === 'sealTimeDilation') {
      if (
        action.attacker.targetSource !== 'Source' ||
        action.attacker.finderType !== null ||
        action.attacker.validatorTypes.length !== 0 ||
        action.attacker.postProcessorTypes.length !== 0 ||
        action.target.targetSource !== 'Owner' ||
        action.target.finderType !== null ||
        action.target.validatorTypes.length !== 0 ||
        action.target.postProcessorTypes.length !== 0 ||
        context.fixedBuffOwnerTarget !== 'enemy' ||
        (action.useDirectCurve ? action.inlineCurveKeys.length === 0 : action.curveKey.length === 0)
      )
        throw new Error(`${sourcePath}: unsupported SealAction projection`);
      // SealAction 只给敌方实体创建局部时间膨胀 handle。唯一木桩没有主动行为；该倍率不改变
      // 玩家现实时间技能安排、命中伤害或资源，因此在固定木桩模型中没有可见输出。
      return { steps: [], state: partyTargetGroups };
    }
    if (action.kind === 'setIgnoreGlobalTimeScale') {
      return {
        steps: [
          {
            kind: 'setIgnoreGlobalTimeScale',
            parameters: {
              targets: projectActionTargetQuery(action.target, context, `${sourcePath}.target`),
              ignore: action.ignoreGlobalTimeScale,
              revertOnEnd: action.revertOnEnd,
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (action.kind === 'ultimateTimeDilation') {
      const priority = extensions.resolveTimeDilationPriority?.(action.priorityTagId, sourcePath);
      const ignoredTargets = action.ignoreTargets.map((target, index) =>
        projectActionTargetQuery(target, context, `${sourcePath}.ignoreTargets[${index}]`),
      );
      if (
        priority === undefined ||
        !Number.isFinite(priority) ||
        !Number.isFinite(action.timeScale) ||
        action.timeScale < 0
      )
        throw new Error(`${sourcePath}: unsupported ultimate time-dilation projection`);
      return {
        steps: [
          {
            kind: 'startUltimateTimeDilation',
            parameters: {
              priority,
              targetScale: { kind: 'constant', value: action.timeScale },
              ignoredTargets,
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    const priority = extensions.resolveTimeDilationPriority?.(action.priorityTagId, sourcePath);
    if (priority === undefined || !Number.isFinite(priority))
      throw new Error(`${sourcePath}: unsupported time-dilation cooldown/priority projection`);
    if (action.layer === 'Entity') {
      if (action.useTimeScaleForSkillCooldownTick)
        throw new Error(`${sourcePath}: entity time dilation cannot influence skill cooldown`);
      const target = action.effectTargets[0];
      const targetsOnlyEnemy =
        action.effectTargets.length === 1 &&
        ((target?.targetSource === 'Owner' && context.fixedBuffOwnerTarget === 'enemy') ||
          (target?.targetSource === 'Target' && context.actionTargetTarget === 'enemy'));
      // TimeDilationAction：开关选择命名曲线时，内嵌曲线只是序列化残留。
      const usesNamedCurve = action.useCurveKey && action.curveKey.length > 0;
      // useCurveKey 是来源选择器；内联模式下命名 key 可以保留为未选中的序列化残值。
      const usesInlineCurve = !action.useCurveKey && action.inlineCurveKeys.length > 0;
      if (!action.useCurveKey && action.inlineCurveKeys.length === 0 && targetsOnlyEnemy) {
        // 空字面曲线的原生求值仍未知。固定木桩没有敌方主动
        // 行为或敌方技能时钟，故该实体减速对模拟不可观测；宿主 Buff 的寿命和图标照常保留。
        return { steps: [], state: partyTargetGroups };
      }
      if (!usesNamedCurve && !usesInlineCurve)
        throw new Error(`${sourcePath}: unsupported entity time-dilation projection`);
      return {
        steps: [
          {
            kind: 'startTimeDilation',
            parameters: {
              scope: 'entity',
              durationSeconds: actionValueOperand(action.duration),
              slot:
                action.slotTagId === 0
                  ? 'unassigned'
                  : projectGameplayTags([action.slotTagId], context, sourcePath)[0]!,
              priority,
              curve: usesNamedCurve
                ? { kind: 'named', key: action.curveKey }
                : {
                    kind: 'inline',
                    keys: projectAnimationCurveKeys(action.inlineCurveKeys, sourcePath),
                  },
              finishByAction: action.finishByAction,
              targets: action.effectTargets.map((target, index) =>
                projectActionTargetQuery(target, context, `${sourcePath}.effectTargets[${index}]`),
              ),
            },
          },
        ],
        state: partyTargetGroups,
      };
    }
    if (
      (action.useCurveKey && action.curveKey.length === 0) ||
      (!action.useCurveKey && action.inlineCurveKeys.length === 0)
    )
      throw new Error(`${sourcePath}: unsupported global time-dilation curve`);
    return {
      steps: [
        {
          kind: 'startTimeDilation',
          parameters: {
            scope: 'global',
            durationSeconds: actionValueOperand(action.duration),
            slot:
              action.slotTagId === 0
                ? 'unassigned'
                : projectGameplayTags([action.slotTagId], context, sourcePath)[0]!,
            priority,
            curve: action.useCurveKey
              ? { kind: 'named', key: action.curveKey }
              : {
                  kind: 'inline',
                  keys: projectAnimationCurveKeys(action.inlineCurveKeys, sourcePath),
                },
            finishByAction: action.finishByAction,
            ignoredTargets: action.ignoreTargets.map((target, index) =>
              projectActionTargetQuery(target, context, `${sourcePath}.ignoreTargets[${index}]`),
            ),
            ...(action.useTimeScaleForSkillCooldownTick
              ? {
                  influenceSkillCooldownSeconds: actionValueOperand(
                    action.influenceSkillCooldownTime,
                  ),
                }
              : {}),
          },
        },
      ],
      state: partyTargetGroups,
    };
  }
  if (family === 'targetGroup') {
    return projectTargetGroup(action, partyTargetGroups, context, sourcePath);
  }
  return {
    steps: compileActionNode(node, visualOnlyIds, partyTargetGroups, context, extensions),
    state: partyTargetGroups,
  };
}

function withProjectileTargets(
  steps: readonly [] | readonly [Extract<CompiledBuffStepSource, { kind: 'launchProjectile' }>],
  targets: NonNullable<
    Extract<CompiledBuffStepSource, { kind: 'launchProjectile' }>['parameters']['targets']
  >,
): CompiledBuffStepSource[] {
  if (steps.length === 0) return [];
  const [step] = steps;
  return [{ ...step, parameters: { ...step.parameters, targets } }];
}
