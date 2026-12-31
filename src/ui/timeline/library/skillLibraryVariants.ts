import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { OperatorDefinition } from '../../../core/game-data/operatorDefinition';
import type { TimelineSkillLibraryEntryViewModel as Entry } from '../timelineEditorViewModel';
import { skillLibraryNameEntry } from '../timelineSkillLabels';

/** 仅合并展示入口。实际放置、分段顺序和时长仍由各自的原始技能组决定。 */
export function groupSkillLibrary(entries: readonly Entry[]) {
  const groups = new Map<Entry, Entry[]>();
  for (const entry of entries) {
    const base = entry.nameKey ? skillLibraryNameEntry(entry, entries) : entry;
    let choices = groups.get(base);
    if (!choices) {
      choices = [base];
      groups.set(base, choices);
    }
    if (entry !== base) choices.push(entry);
  }
  return Array.from(groups, ([base, choices]) => ({ base, choices }));
}

interface BasicAttackBinding {
  readonly kind: 'mode' | 'override';
  readonly skillKey: string;
}

/** 形态决定普攻组，Buff 对普攻命令的直接覆盖还指定了要打出的那一段。 */
export function collectBasicAttackBindings(operator: OperatorDefinition) {
  const bindings = new Map<string, BasicAttackBinding>();
  for (const [buffId, buff] of Object.entries(operator.buffDefinitions ?? {})) {
    for (const { $sequence } of buff.lifecycleSequences?.duringEnable ?? []) {
      if (!$sequence) continue;
      const action = buff.actionGraph?.main.nodes[$sequence]?.action;
      if (action?.kind === 'overrideBasicAttackMapping' && action.parameters.priority !== 'skill') {
        const skillKey = action.parameters.skillIds[0];
        if (skillKey) {
          bindings.set(buffId, { kind: 'override', skillKey });
          break;
        }
      }
      if (action?.kind !== 'changePlayerActionMode') continue;
      const mode = operator.playerActionModes?.find(
        item => item.modeId === action.parameters.modeId,
      );
      const skillKey = mode?.commandMappings?.basicAttack?.skillId;
      if (skillKey) bindings.set(buffId, { kind: 'mode', skillKey });
    }
  }
  return bindings;
}

export function indexBasicAttackChanges(
  bindings: ReadonlyMap<string, BasicAttackBinding>,
  targetId: string,
  effects: readonly CombatReceiptEntry[],
) {
  const active = new Map<number, BasicAttackBinding>();
  const changes: { frame: number; binding: BasicAttackBinding | undefined }[] = [];
  for (const { event, frame, targetId: target, data } of effects) {
    if (target !== targetId || typeof data?.buffId !== 'string') continue;
    const binding = bindings.get(data.buffId);
    const id = data.instanceId;
    if (!binding || typeof id !== 'number') continue;
    if (event === 'BuffApplied' || event === 'BuffEnabledChanged') {
      if (data.enabled === false) active.delete(id);
      else active.set(id, binding);
    } else if (event === 'BuffFinished' || event === 'BuffReleased') {
      active.delete(id);
    } else continue;
    // 与内核 basic_route 一致，最先登记且仍生效的 Buff 映射优先于操作模式。
    const enabled = Array.from(active.values());
    const current = enabled.find(item => item.kind === 'override') ?? enabled.at(-1);
    if (changes.at(-1)?.binding !== current) changes.push({ frame, binding: current });
  }
  return (frame: number) => changes.findLast(change => change.frame <= frame)?.binding;
}

export interface LibrarySample {
  readonly operatorId: string;
  readonly frame: number;
  readonly slotAtFrame: (operatorId: string, slot: string, frame: number) => string | undefined;
  readonly basicAttack?: BasicAttackBinding;
}

export function recommendLibraryEntry(
  { base, choices }: { base: Entry; choices: readonly Entry[] },
  operator: OperatorDefinition | undefined,
  sample: LibrarySample,
): Entry {
  const type = base.operationType;
  if (choices.length < 2 || type === 'finisher' || type === 'plungingAttack' || type === 'dodge')
    return base;
  const route = operator?.playerActionRoutes?.[type];
  const key =
    route?.kind === 'basicAttack'
      ? sample.basicAttack?.skillKey
      : route && sample.slotAtFrame(sample.operatorId, route.skillSlotKey, sample.frame);
  return choices.find(entry => entry.skills.some(skill => skill.skillKey === key)) ?? base;
}
