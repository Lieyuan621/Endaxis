import type {
  GearSetDefinition,
  GearDefinition,
  WeaponDefinition,
} from '../../../src/core/game-data/equipmentDefinition';
import type { OperatorDefinition } from '../../../src/core/game-data/operatorDefinition';
import type { TrackDocument } from '../../../src/core/project/schema';
import type { ScenarioSimulationRun } from '../../../src/application/simulation/editorSimulation';
import { placeSkillGroup } from '../../../src/application/editor/skillGroupPlacement';
import { generatedWeaponDefinitions as weapons } from '../../../src/data/equipment/generated-weapons/index.generated';
import { generatedGearDefinitions } from '../../../src/data/equipment/generated/index.generated';
import { generatedGearSetDefinitions } from '../../../src/data/equipment/generated-gear-sets/index.generated';
import { readActionGraphChain } from '../src/compiler/actions/actionGraphBuilder';
import type { AuditOptions } from '../scripts/candidateAudit';
import { auditSimulation, auditScenario, auditTrack, auditIds, AuditFailures } from './runtime';

const gears: readonly GearDefinition[] = generatedGearDefinitions;
const gearSets: readonly GearSetDefinition[] = generatedGearSetDefinitions;
const skillGroups = ['basicAttack', 'battleSkill', 'comboSkill', 'ultimate'];

function installationSteps(gearSet: GearSetDefinition) {
  return [
    ...(gearSet.enableSequence === undefined
      ? []
      : readActionGraphChain(gearSet.actionGraph!.main, gearSet.enableSequence)),
    ...(gearSet.initializationSequence === undefined
      ? []
      : readActionGraphChain(gearSet.actionGraph!.main, gearSet.initializationSequence)),
  ];
}

function assertUniqueDefinitions(
  definitions: readonly { readonly slug: string }[],
  label: string,
): void {
  if (!Array.isArray(definitions) || definitions.length === 0) {
    throw new Error(`candidate contains no generated ${label}s`);
  }
  if (new Set(definitions.map(definition => definition.slug)).size !== definitions.length) {
    throw new Error(`candidate ${label} identity is not unique`);
  }
}

function gearInstance(gear: GearDefinition, tier: 'minimum' | 'maximum') {
  return {
    gearSlug: gear.slug,
    artificingLevels: gear.traits.map(trait => (tier === 'minimum' ? 0 : trait.levelCount - 1)),
  };
}

function equipmentScenario(
  identity: string,
  operator: OperatorDefinition,
  endFrame: number,
  build:
    | { weapon: WeaponDefinition }
    | { gears: Partial<TrackDocument['gears']> }
    | { gearSet: GearSetDefinition },
) {
  const track = auditTrack(operator, `track:candidate-equipment:${identity}`);
  let scenario;
  if ('weapon' in build) {
    scenario = auditScenario(`candidate-weapon:${identity}`, '候选武器装配门禁', endFrame);
    const { weapon } = build;
    track.weapon = {
      weaponSlug: weapon.slug,
      level: 90,
      tuned: true,
      potential: 0,
      traitLevels: weapon.traits.map(trait => trait.levelCount),
    };
  } else if ('gears' in build) {
    scenario = auditScenario(`candidate-gear:${identity}`, '候选单件装备门禁', endFrame);
    Object.assign(track.gears, build.gears);
  } else {
    scenario = auditScenario(`candidate-${identity}`, '候选套装门禁', endFrame);
    track.gears = setPieces(build.gearSet);
  }
  scenario.tracks[0] = track;
  const ids = auditIds(identity);
  return ('gearSet' in build ? skillGroups : ['basicAttack']).reduce(
    (scenario, skillGroupKey, index) =>
      placeSkillGroup({
        scenario,
        operator,
        trackIndex: 0,
        skillGroupKey,
        startFrame: 1 + index * 300,
        ids,
      }).scenario,
    scenario,
  );
}

const accessories = gears.filter(gear => gear.slotType === 'accessory');

function setPieces(gearSet: GearSetDefinition) {
  const pieces = gears.filter(gear => gear.gearSetSlug === gearSet.slug);
  const armor = pieces.find(gear => gear.slotType === 'armor');
  const gloves = pieces.find(gear => gear.slotType === 'gloves');
  const accessory = pieces.find(gear => gear.slotType === 'accessory');
  if (armor === undefined || gloves === undefined || accessory === undefined) {
    throw new Error('does not contain armor, gloves, and accessory');
  }
  const secondAccessory =
    pieces.find(gear => gear.slotType === 'accessory' && gear.slug !== accessory.slug) ??
    accessories.find(gear => gear.gearSetSlug !== gearSet.slug);
  if (secondAccessory === undefined) throw new Error('has no legal second accessory partner');

  return {
    armor: gearInstance(armor, 'maximum'),
    gloves: gearInstance(gloves, 'maximum'),
    accessory1: gearInstance(accessory, 'maximum'),
    accessory2: gearInstance(secondAccessory, 'maximum'),
  };
}

export async function audit(operators: readonly OperatorDefinition[], { endFrame }: AuditOptions) {
  assertUniqueDefinitions(weapons, 'weapon');
  assertUniqueDefinitions(gears, 'gear');
  assertUniqueDefinitions(gearSets, 'gear set');
  const catalog = { operators, weapons, gears, gearSets };
  const service = auditSimulation({ ...catalog, revision: 'candidate-weapon-simulation-audit' });
  const failures = new AuditFailures();
  const attackers = operators.filter(operator =>
    operator.skillGroups.some(group => group.key === 'basicAttack'),
  );
  const [attacker] = attackers;
  if (!attacker) throw new Error('no operator with a basic attack');
  for (const weapon of weapons) {
    await failures.check(weapon.slug, () => {
      const operator = attackers.find(op => op.weaponType === weapon.weaponType);
      if (!operator)
        throw new Error(`no compatible '${weapon.weaponType}' operator with a basic attack`);
      return service.simulate(
        equipmentScenario(weapon.slug, operator, endFrame, { weapon }),
        endFrame,
      );
    });
  }
  const checkGear = (identity: string, slots: Partial<TrackDocument['gears']>) =>
    failures.check(identity, () =>
      service.simulate(equipmentScenario(identity, attacker, endFrame, { gears: slots }), endFrame),
    );
  for (const gear of gears) {
    const slot = gear.slotType === 'accessory' ? 'accessory1' : gear.slotType;
    for (const tier of ['minimum', 'maximum'] as const)
      await checkGear(`${gear.slug}:${tier}`, { [slot]: gearInstance(gear, tier) });
    if (gear.slotType === 'accessory')
      await checkGear(`${gear.slug}:accessory2`, { accessory2: gearInstance(gear, 'maximum') });
  }
  for (const [index, gear] of accessories.entries()) {
    const partner = accessories[(index + 1) % accessories.length];
    if (!partner || partner.slug === gear.slug) {
      failures.add(`${gear.slug}:pair`, 'no distinct accessory partner');
      continue;
    }
    await checkGear(`${gear.slug}:pair:${partner.slug}`, {
      accessory1: gearInstance(gear, 'maximum'),
      accessory2: gearInstance(partner, 'maximum'),
    });
  }
  const full = attackers.find(op =>
    skillGroups.every(key => op.skillGroups.some(group => group.key === key)),
  );
  if (!full) throw new Error('no operator with all four skill types');
  for (const gearSet of gearSets) {
    const { slug } = gearSet;
    const identity = `gear-set:${slug}`;
    await failures.check(identity, async () => {
      const scenario = equipmentScenario(identity, full, 1200, { gearSet });
      const active = await service.simulate(scenario, 1200);
      const withoutSet = await auditSimulation({
        ...catalog,
        revision: `candidate-equipment-without:${slug}`,
        gears: gears.map(gear => {
          if (gear.gearSetSlug !== slug) return gear;
          const { gearSetSlug: _, ...piece } = gear;
          return piece;
        }),
      }).simulate(scenario, 1200);
      if (sameObservableResult(observable(active), observable(withoutSet)))
        throw new Error('three-piece build has no observable difference from the setless baseline');
      const steps = installationSteps(gearSet);
      if (!steps.length) return;
      const staticOnly = await auditSimulation({
        ...catalog,
        revision: `candidate-equipment-static-only:${slug}`,
        gearSets: gearSets.map(set => {
          if (set.slug !== slug) return set;
          const {
            buffDefinitions: _buffs,
            initializationSequence: _init,
            enableSequence: _enable,
            ...rest
          } = set;
          return rest;
        }),
      }).simulate(scenario, 1200);
      // 套装自身的根 Buff 仅证明已安装，观察下游效果时排除它。
      const roots = new Set(
        steps.flatMap(step =>
          step.kind === 'applyBuff'
            ? step.parameters.buffs.flatMap(entry =>
                typeof entry.buffId === 'string' ? [entry.buffId] : [],
              )
            : [],
        ),
      );
      if (sameObservableResult(observable(active, roots), observable(staticOnly, roots)))
        throw new Error('runtime root has no downstream observable difference from static-only');
    });
  }
  failures.assertPassed('equipment simulation');
  return {
    operatorCount: operators.length,
    weaponCount: weapons.length,
    compatibleWeaponTypeCount: new Set(weapons.map(weapon => weapon.weaponType)).size,
    gearCount: gears.length,
    gearTierCaseCount: gears.length * 2,
    accessorySecondSlotCaseCount: accessories.length,
    accessoryPairCaseCount: accessories.length,
    gearSetCount: gearSets.length,
    runtimeGearSetCount: gearSets.filter(gearSet => installationSteps(gearSet).length > 0).length,
    endFrame,
  };
}

function observable(run: ScenarioSimulationRun, roots?: ReadonlySet<string>) {
  return {
    operatorPanel: run.operatorPanels[0],
    finalEnemyHealth: run.finalEnemyHealth,
    receipts: run.receiptHistory.toArray().filter(({ event, data }) => {
      if (
        (event === 'BuffApplied' || event === 'BuffFinished') &&
        typeof data?.buffId === 'string' &&
        roots?.has(data.buffId)
      )
        return false;
      return isObservableEquipmentEvent(event);
    }),
  };
}

function isObservableEquipmentEvent(event: string): boolean {
  return [
    'BuffApplied',
    'BuffFinished',
    'DamageApplied',
    'HealingApplied',
    'PoiseApplied',
    'SpChanged',
    'UltimateEnergyChanged',
  ].includes(event);
}

function sameObservableResult(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
