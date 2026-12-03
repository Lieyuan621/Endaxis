import type { CombatReceiptEntry } from '@/core/combat/receipt/combatReceipt';
import { PHYSICAL_INFLICTION_BUFFS } from '@/core/combat/status/physicalInfliction';
import { levelEnemies } from '@/core/project/level';
import { enemyTargetInputs } from '@/core/project/scenarioMarkers';
import type { ScenarioDocument } from '@/core/project/schema';
import {
  mergeOverlappingBuffTimelineSegments,
  projectBuffTimelineViz,
} from '@/core/projection/buffTimelineViz';
import { CombatObjectOrigins } from '@/core/projection/combatObjectOrigins';
import { projectResourceChangePoints } from '@/core/projection/resourceChangePoints';
import { elementalAttachments } from '@/data/buffs/elementalAttachments';
import { resolveImage } from '@/ui/imageResources';
import { projectEnemyMainTargetSegments } from '../results/enemyMainTargetSegments';
import { isEnemyTimelineBuffVisible } from '../results/enemyStatusRows';
import {
  isPhysicalStatusRowBuff,
  physicalStatusIconPath,
  projectPhysicalStatusDisplay,
} from '../results/physicalStatusDisplay';

/** 分开保留成功支付和资源不足回执，避免从资源曲线净变化推断技能费用。 */
export function projectHudSpCosts(entries: readonly CombatReceiptEntry[]): Map<string, number> {
  const changes = new Map(
    projectResourceChangePoints(entries).map(point => [point.sequence, point]),
  );
  const paid = new Map<string, number>();
  const unpaid = new Map<string, number>();
  entries.forEach((entry, index) => {
    const castId = entry.data?.castId;
    if (typeof castId !== 'string') return;
    if (entry.event === 'SkillCostUnavailableAtStart' || entry.event === 'SkillCostRejected') {
      const value = entry.data?.spNeed;
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
        unpaid.set(castId, value);
    }
    if (entry.event !== 'SkillCostApplied') return;
    let amount = paid.get(castId) ?? 0;
    for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
      const previous = entries[previousIndex]!;
      const change = changes.get(previous.sequence);
      if (
        !change ||
        previous.frame !== entry.frame ||
        previous.sourceId !== entry.sourceId ||
        previous.data?.castId !== castId ||
        previous.data?.skillId !== entry.data?.skillId
      )
        break;
      if (change.resource === 'sp') amount += Math.max(0, -change.requestedValue);
    }
    paid.set(castId, amount);
  });
  return new Map([...unpaid, ...paid]);
}

const attachments = new Map(
  elementalAttachments.buffs.flatMap(buff =>
    buff.role?.kind === 'elementalAttachment' ? [[buff.id, buff.role.element] as const] : [],
  ),
);
const physical = new Map<string, string>(
  Object.entries(PHYSICAL_INFLICTION_BUFFS).map(([type, id]) => [id, type]),
);
physical.set('buff_physical_do_fracture', 'fracture');

const elementalIcons: Readonly<Record<string, string>> = {
  heat: 'endaxis:icons/icon_energy_fusion_fire',
  electric: 'endaxis:icons/icon_energy_fusion_pulse',
  cryo: 'endaxis:icons/icon_energy_fusion_cryst',
  nature: 'endaxis:icons/icon_energy_fusion_nature',
  Fire: 'endaxis:icons/icon_battle_burning',
  Pulse: 'endaxis:icons/icon_battle_conduct',
  Cryst: 'endaxis:icons/icon_battle_frozen',
  Natural: 'endaxis:icons/icon_battle_corrupt',
};

const effectNames = new Map(
  Object.entries({
    heat: 'heat_infliction',
    electric: 'electric_infliction',
    cryo: 'cryo_infliction',
    nature: 'nature_infliction',
    Fire: 'combustion',
    Pulse: 'electrification',
    Cryst: 'solidification',
    Natural: 'corrosion',
    airborne: 'lift',
    knockDown: 'knockdown',
    crush: 'crush',
    fracture: 'breach',
  }),
);

export function hudEffectTextKey(effect: string): string | undefined {
  const name = effectNames.get(effect);
  return name === undefined ? undefined : `effects.name.${name}`;
}

export function hudEffectIcon(effect: string): string | undefined {
  return (
    resolveImage(elementalIcons[effect]) ??
    physicalStatusIconPath(
      effect === 'fracture'
        ? 'buff_physical_do_fracture'
        : (PHYSICAL_INFLICTION_BUFFS[effect as keyof typeof PHYSICAL_INFLICTION_BUFFS] ?? ''),
    )
  );
}

interface StatusEffect {
  result: string;
  from?: string;
}

/** 按实际效果回执和动作来源分组，保留附着、物理异常和转换的输入与输出。 */
export function projectHudStatusEffects(
  entries: readonly CombatReceiptEntry[],
  enemyIds: ReadonlySet<string>,
): Map<string, StatusEffect[]> {
  const enemyEntries = entries.filter(
    entry => entry.data && entry.targetId && enemyIds.has(entry.targetId),
  );
  const presentations = new Map<string, string>();
  const conversions = new Map<string, string>();
  const key = (entry: CombatReceiptEntry, instance: unknown) =>
    JSON.stringify([entry.targetId, instance]);
  let origins: CombatObjectOrigins | undefined;
  for (const entry of enemyEntries) {
    const data = entry.data!;
    if (data.iconStyleInSquad === 'SpellAbnormal' && typeof data.abnormalColorType === 'string')
      presentations.set(key(entry, data.instanceId), data.abnormalColorType);
    if (entry.event === 'ElementalAttachmentConverted' && typeof data.consumedBuffId === 'string') {
      const from = attachments.get(data.consumedBuffId);
      if (from) conversions.set(key(entry, data.outputInstanceId), from);
    }
  }
  const effects = new Map<string, StatusEffect[]>();
  for (const entry of enemyEntries) {
    const data = entry.data!;
    let effect: StatusEffect | undefined;
    if (entry.event === 'ElementalInflictionApplied') {
      if (
        data.outcomeKind === 'attachmentOnly' &&
        typeof data.currentElement === 'string' &&
        Number(data.currentLayers) > 0
      )
        effect = { result: data.currentElement };
    } else if (entry.event === 'BuffApplied' || entry.event === 'BuffPresentationStarted') {
      const id = typeof data.buffId === 'string' ? data.buffId : '';
      const instance = key(entry, data.instanceId);
      const result = presentations.get(instance) ?? physical.get(id) ?? attachments.get(id);
      if (result) effect = { result, from: conversions.get(instance) };
    }
    if (!effect) continue;
    let castId = typeof data.castId === 'string' ? data.castId : undefined;
    if (!castId) {
      origins ??= new CombatObjectOrigins(entries);
      const ancestor = origins.findAncestor(
        origins.get({ kind: 'receipt', sequence: entry.sequence }),
        node => node.ref.kind === 'action',
        { relations: ['producedBy', 'originCast'], throughSequence: Infinity },
      );
      if (ancestor.status === 'found' && ancestor.node.ref.kind === 'action')
        castId = ancestor.node.ref.actionId;
    }
    if (!castId && typeof data.sourceActionId === 'string') castId = data.sourceActionId;
    if (!castId) continue;
    const list = effects.get(castId) ?? [];
    if (!list.some(item => item.result === effect.result && item.from === effect.from))
      list.push(effect);
    effects.set(castId, list);
  }
  return effects;
}

/** 敌方栏跟随主目标，切换时结束旧目标的展示段。 */
export function projectHudEnemyBuffPhases(
  scenario: ScenarioDocument,
  entries: readonly CombatReceiptEntry[],
  startFrame: number,
  endFrame: number,
) {
  const enemies = levelEnemies(scenario.level);
  const order = enemies.map(enemy => enemy.id);
  const enemyIds = new Set(order);
  const regular = projectBuffTimelineViz(entries, endFrame).filter(
    buff =>
      enemyIds.has(buff.targetId) &&
      !isPhysicalStatusRowBuff(buff) &&
      isEnemyTimelineBuffVisible(buff),
  );
  const physical = enemies.flatMap(({ id, enemy }) =>
    projectPhysicalStatusDisplay(entries, endFrame, {
      enemySuperArmor: enemy.editable.superArmor,
    }).filter(buff => buff.targetId === id),
  );
  const buffs = [...mergeOverlappingBuffTimelineSegments(regular), ...physical];
  const windows =
    enemies.length === 1
      ? [{ start: startFrame, end: endFrame + 1, targetId: order[0] }]
      : projectEnemyMainTargetSegments(
          entries,
          { order, switches: enemyTargetInputs(scenario) },
          startFrame,
          endFrame + 1,
        );
  const windowsByTarget = new Map<string, typeof windows>();
  for (const window of windows) {
    if (window.targetId === undefined) continue;
    const targetWindows = windowsByTarget.get(window.targetId) ?? [];
    targetWindows.push(window);
    windowsByTarget.set(window.targetId, targetWindows);
  }
  return buffs
    .flatMap(buff =>
      (windowsByTarget.get(buff.targetId) ?? []).flatMap(window => {
        const start = Math.max(startFrame, buff.startFrame, window.start);
        const end = Math.min(endFrame, buff.endFrame, window.end);
        return end > start
          ? [{ buff, start, end, endReason: end === window.end ? 'targetChanged' : buff.endReason }]
          : [];
      }),
    )
    .sort(
      (left, right) =>
        left.start - right.start ||
        (left.buff.startSequence ?? -1) - (right.buff.startSequence ?? -1),
    );
}
