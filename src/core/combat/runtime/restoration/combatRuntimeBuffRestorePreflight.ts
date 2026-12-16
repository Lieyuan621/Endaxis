/**
 * 在创建恢复对象前索引整场 Buff 实例，并检查稍后关系阶段使用的稳定引用。
 *
 * 这里只检查保存数据的身份、引用和寿命宿主归属，不解析固定定义，也不创建 Buff 句柄。
 */
import { logicalAbilityEntityRuntimeId } from '../../../game-data/logicalAbilityEntity';
import { buffReferenceKey, resolveBuffReferenceState } from '../../buffs/buffReference';
import type { PassiveAbilityEventState, SkillRuntimeState } from '../../state/abilityState';
import type { ActionSequenceState, TimelineRuntimeState } from '../../state/actionState';
import type { CombatStateGraph } from '../../state/combatState';
import { type BuffReference } from '../../state/foundationState';
import type { BuffContainerState } from '../../state/instanceState';

type BuffContainers = ReadonlyMap<string, BuffContainerState<string>>;

function addContainer(
  containers: Map<string, BuffContainerState<string>>,
  ownerId: string,
  state: BuffContainerState<string> | null,
): void {
  if (state === null) return;
  if (containers.has(ownerId)) throw new Error(`duplicate restored Buff target '${ownerId}'`);
  containers.set(ownerId, state);
}

function validateOwnedReferences(
  references: Iterable<BuffReference>,
  containers: BuffContainers,
  label: string,
): void {
  const owners = new Set<string>();
  for (const reference of references) {
    requireReference(reference, containers, label);
    const key = buffReferenceKey(reference);
    if (owners.has(key)) throw new Error(`restored ${label} '${key}' has multiple owners`);
    owners.add(key);
  }
}

function requireReference(
  reference: BuffReference,
  containers: BuffContainers,
  label: string,
): void {
  if (!containers.get(reference.ownerId)?.instances.has(reference.instanceId))
    throw new Error(`restored ${label} '${buffReferenceKey(reference)}' is missing`);
}

/** ObjectPtr 可以已经失效，但宿主、分配记录及引用键必须真实存在。 */
function validateAttachedReference(
  reference: BuffReference,
  containers: BuffContainers,
  savedKey: string,
): void {
  if (savedKey !== buffReferenceKey(reference))
    throw new Error(`restored attached Buff key '${savedKey}' does not match its identity`);
  const container = containers.get(reference.ownerId);
  if (container === undefined)
    throw new Error(`restored attached Buff owner '${reference.ownerId}' is missing`);
  resolveBuffReferenceState(container, reference);
}

/**
 * holdBuffsById 保证被持有实例仍存在，所以恢复前必须找到它。
 * finishByAction 和 inheritBuffById 保存的实例可以在动作结束前自然回收；它们的 End 会把缺失实例
 * 当作已经完成，因此不能在预检阶段误判为非法切面。
 */
function collectRequiredActionSequenceReferences(
  sequence: ActionSequenceState | null,
  references: BuffReference[],
): void {
  if (sequence === null) return;
  for (const evaluation of sequence.evaluations?.values() ?? [])
    collectRequiredActionSequenceReferences(evaluation, references);
  for (const { data } of sequence.nodes) {
    if (data.kind === 'holdBuffsById') {
      references.push(...data.references);
    } else if ('body' in data) {
      collectRequiredActionSequenceReferences(data.body, references);
    } else if (data.kind === 'graphBranch') {
      for (const branch of data.branches.values())
        collectRequiredActionSequenceReferences(branch, references);
    } else if (data.kind === 'channeling') {
      collectRequiredActionSequenceReferences(data.channeling.body, references);
    } else if (data.kind === 'graphAura') {
      for (const influence of data.influences) {
        collectRequiredActionSequenceReferences(influence.enter, references);
        collectRequiredActionSequenceReferences(influence.exit, references);
      }
    } else if (data.kind === 'graphTagListener') {
      collectRequiredActionSequenceReferences(data.listener.body, references);
    } else if (data.kind === 'repeat') {
      collectRequiredActionSequenceReferences(data.repetition.body, references);
    } else if (data.kind === 'graphListener') {
      for (const response of data.listener.responses) {
        collectRequiredActionSequenceReferences(response.sequence, references);
      }
    }
  }
}

function collectTimelineReferences(
  timeline: TimelineRuntimeState | null,
  references: BuffReference[],
): void {
  for (const sequence of timeline?.sequences ?? []) {
    collectRequiredActionSequenceReferences(sequence, references);
  }
}

export function validateCombatBuffRestore(graph: CombatStateGraph): void {
  const containers = new Map<string, BuffContainerState<string>>();
  for (const [id, enemy] of graph.enemies) addContainer(containers, id, enemy.buffs);
  for (const [operatorId, operator] of graph.operators) {
    addContainer(containers, operatorId, operator.buffs);
  }
  for (const [instanceId, entity] of graph.instances.abilityEntities.instances) {
    if (!entity.buffContainerCreated) continue;
    addContainer(containers, logicalAbilityEntityRuntimeId(instanceId), entity.buffs);
  }

  for (const [instanceId, projectile] of graph.instances.projectiles.instances) {
    if (projectile.buffs !== null)
      addContainer(containers, logicalAbilityEntityRuntimeId(instanceId), projectile.buffs);
  }
  for (const [ownerId, container] of containers) {
    for (const [instanceId, instance] of container.instances) {
      if (instance.identity.ownerId !== ownerId || instance.identity.instanceId !== instanceId) {
        throw new Error(
          `restored Buff target '${ownerId}' instance key '${instanceId}' does not match its identity`,
        );
      }
      if (
        instance.sourceAttributeOwnerId !== null &&
        !containers.has(instance.sourceAttributeOwnerId)
      ) {
        throw new Error(
          `restored Buff '${buffReferenceKey(instance.identity)}' source attribute owner '${instance.sourceAttributeOwnerId}' is missing`,
        );
      }
      for (const reference of instance.children)
        requireReference(reference, containers, 'Buff child');
      for (const affix of instance.actionHost?.affixes ?? []) {
        for (const objectReference of affix.objectReferences.values()) {
          if (objectReference.kind === 'buff') {
            requireReference(objectReference.reference, containers, 'SkillAffix Buff');
          }
        }
      }
    }
  }

  for (const instance of graph.instances.globalBuffs.instances.values()) {
    for (const reference of instance.children)
      requireReference(reference, containers, 'global Buff child');
  }

  validateOwnedReferences(
    [...graph.operators.values()].flatMap(state => [
      ...[...state.passives.values()].flatMap(passive => passive.host.childBuffs),
      ...(state.equipment === null
        ? []
        : [...state.equipment.contributions.values()].flatMap(
            contribution => contribution.host.childBuffs,
          )),
    ]),
    containers,
    'source child Buff',
  );

  validateOwnedReferences(
    [...graph.instances.abilityEntities.instances.values()].flatMap(state => [
      ...state.childBuffs,
      ...[...state.passiveAbilities.values()].flatMap(passive => passive.host.childBuffs),
    ]),
    containers,
    'AbilityEntity child Buff',
  );

  const actionReferences: BuffReference[] = [];
  // 三种技能宿主都能把 Buff 挂在单次施放上，独立于能力实体持有的子 Buff。
  function checkSkill(skill: SkillRuntimeState): void {
    for (const [key, reference] of skill.execution.attachedBuffs)
      validateAttachedReference(reference, containers, key);
    collectTimelineReferences(skill.timeline, actionReferences);
  }
  function checkPassive(passive: PassiveAbilityEventState): void {
    collectRequiredActionSequenceReferences(passive.enableSequence, actionReferences);
    for (const response of passive.responses)
      collectRequiredActionSequenceReferences(response, actionReferences);
  }
  for (const operator of graph.operators.values()) {
    for (const skill of operator.skills.values()) checkSkill(skill);
    for (const passive of operator.passives.values()) checkPassive(passive);
    for (const contribution of operator.equipment?.contributions.values() ?? []) {
      for (const response of contribution.responses) {
        collectRequiredActionSequenceReferences(response.sequence, actionReferences);
      }
    }
    for (const initialization of operator.initializations.values()) {
      collectRequiredActionSequenceReferences(
        initialization.initializationSequence,
        actionReferences,
      );
      collectRequiredActionSequenceReferences(initialization.enableSequence, actionReferences);
    }
  }
  for (const entity of graph.instances.abilityEntities.instances.values()) {
    for (const child of entity.childSkills) checkSkill(child.host.skill);
    for (const passive of entity.passiveAbilities.values()) checkPassive(passive);
  }
  for (const container of containers.values()) {
    for (const instance of container.instances.values()) {
      const host = instance.actionHost;
      if (host === null) continue;
      for (const sequence of [
        ...(host.duringEnable ?? []),
        ...(host.trigger ?? []),
        ...[...host.instantSequences.values()].flat(),
      ])
        collectRequiredActionSequenceReferences(sequence, actionReferences);
      collectTimelineReferences(host.scheduled?.timeline ?? null, actionReferences);
      for (const response of host.eventResponses) {
        collectRequiredActionSequenceReferences(response.sequence, actionReferences);
      }
    }
  }
  for (const projectile of graph.instances.projectiles.instances.values()) {
    for (const callback of projectile.callbacks) if (callback.host) checkSkill(callback.host.skill);
  }
  for (const reference of actionReferences) {
    requireReference(reference, containers, 'action-owned Buff');
  }
}
