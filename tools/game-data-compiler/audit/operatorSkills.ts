import type { OperatorDefinition } from '../../../src/core/game-data/operatorDefinition';
import { listOperatorSkillDefinitionBindings } from '../../../src/core/game-data/operatorSkillDefinitions';
import {
  placeSkillGroup,
  listSkillGroupLibraryPlacements,
} from '../../../src/application/editor/skillGroupPlacement';
import type { SkillAuditOptions } from '../scripts/candidateAudit';
import { auditSimulation, auditScenario, auditTrack, auditIds, AuditFailures } from './runtime';

const levels = ['basicAttack', 'battleSkill', 'comboSkill', 'ultimate'];

function scenarioFor(
  perlica: OperatorDefinition,
  potential: number,
  duration: number,
  identity: string,
  title: string,
  operator: OperatorDefinition,
) {
  const scenario = auditScenario(identity, title, duration);
  scenario.tracks[0] = auditTrack(operator, `track:${operator.slug}`, potential, 1000, levels);
  scenario.tracks[1] = auditTrack(perlica, 'track:audit-teammate', potential, 0, levels);
  return scenario;
}

function libraryCards(operator: OperatorDefinition) {
  return operator.skillGroups.flatMap(group =>
    listSkillGroupLibraryPlacements(group, operator).map(({ entryKey, variantKey, skills }) => ({
      identity: `${operator.slug}/${group.key}/library/${entryKey}`,
      operator,
      skillGroupKey: group.key,
      variantKey,
      entryKey,
      count: skills.length,
      duration: skills.reduce((sum, skill) => sum + skill.timelineBlockFrames, 1),
    })),
  );
}

/** 每张技能卡片按技能库顺序放置一次。版本对比将生成的同一份方案交给两侧模拟。 */
export function compositeSkillScenario(
  operator: OperatorDefinition,
  perlica: OperatorDefinition,
  potential: number,
  endFrame: number,
) {
  const identity = `${operator.slug}/library-composite`;
  const entries = libraryCards(operator);
  const duration = Math.max(endFrame, entries.reduce((sum, card) => sum + card.duration, 1) + 300);
  let scenario = scenarioFor(
    perlica,
    potential,
    duration,
    identity,
    '技能库组合 · ' + operator.slug,
    operator,
  );
  let startFrame = 1;
  for (const card of entries) {
    scenario = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator,
      skillGroupKey: card.skillGroupKey,
      variantKey: card.variantKey,
      startFrame,
      ids: auditIds(`${identity}:${card.entryKey}`),
    }).scenario;
    startFrame += card.duration;
  }
  return scenario;
}

/** 枚举单段、整张卡片与跨卡片组合。这里只验证强制放置后能否运行，连段条件由实战模拟测试覆盖。 */
export async function audit(
  operators: readonly OperatorDefinition[],
  { potential, endFrame }: SkillAuditOptions,
) {
  const service = auditSimulation({ operators, revision: 'candidate-operator-simulation-audit' });
  const perlica = operators.find(operator => operator.slug === 'perlica');
  if (!perlica) throw new Error('candidate does not contain perlica');
  const failures = new AuditFailures();
  const skills = operators.flatMap(operator =>
    listOperatorSkillDefinitionBindings(operator).map(({ group, skill, variant }) => ({
      identity: `${operator.slug}/${group.key}/${variant?.key ?? 'base'}/${skill.key}`,
      operator,
      skillGroupKey: group.key,
      variantKey: variant?.key,
      skillKey: skill.key,
    })),
  );
  const cards = operators.flatMap(libraryCards);
  for (const [label, entries] of [
    ['skill', skills],
    ['library placement', cards],
  ] as const) {
    if (new Set(entries.map(entry => entry.identity)).size !== entries.length)
      throw new Error(`candidate ${label} identity is not unique`);
  }
  for (const entry of [...skills, ...cards]) {
    const { identity, operator, skillGroupKey, variantKey } = entry;
    await failures.check(identity, () => {
      const skillKey = 'skillKey' in entry ? entry.skillKey : undefined;
      const scenario = scenarioFor(
        perlica,
        potential,
        endFrame,
        identity,
        skillKey === undefined ? '候选技能库组合轴门禁' : '候选技能运行门禁',
        operator,
      );
      const placed = placeSkillGroup({
        scenario,
        trackIndex: 0,
        operator,
        skillGroupKey,
        variantKey,
        skillKey,
        startFrame: 1,
        ids: auditIds(identity),
      });
      return service.simulate(placed.scenario, endFrame);
    });
  }
  let maximumCompositeEndFrame = endFrame;
  for (const operator of operators) {
    const identity = `${operator.slug}/library-composite`;
    await failures.check(identity, () => {
      const scenario = compositeSkillScenario(operator, perlica, potential, endFrame);
      maximumCompositeEndFrame = Math.max(maximumCompositeEndFrame, scenario.battle.durationFrames);
      return service.simulate(scenario, scenario.battle.durationFrames);
    });
  }
  failures.assertPassed(
    'simulation',
    `/${skills.length + cards.length + operators.length} skill, library placement, or operator composite case(s)`,
  );
  return {
    operatorCount: operators.length,
    placeableSkillCount: skills.length,
    libraryPlacementCount: cards.length,
    multiSkillLibraryPlacementCount: cards.filter(card => card.count > 1).length,
    operatorCompositeCount: operators.length,
    maximumCompositeEndFrame,
    potential,
    endFrame,
  };
}
