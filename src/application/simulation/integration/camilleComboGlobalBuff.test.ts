import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { operatorOwner } from '../../../core/project/scenarioMarkers';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import type { ScenarioDocument } from '../../../core/project/schema';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';
import { ActionExecutionTrace } from '../../../core/combat/actions/actionExecutionTrace';
import { getCompiledGraphLocation } from '../../../core/compiler/compileActionGraph';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { contingencyContractMechanicId } from '../../../data/contingencyContract/contingencyContractCatalog';
import { skillFixture } from '../../../test/skillFixture';
import {
  resolveEffectiveSkillDefinition,
  resolveSkillExecutionDefinition,
} from '../../../core/compiler/resolveSkillDefinition';
import { indexExecutionTrace } from '../executionTraceNavigation';

function createScenario(camilleTalentLevel: number): ScenarioDocument {
  const scenario = createEmptyScenario('camille-combo-global-buff', '卡米拉连携增伤');
  scenario.battle.durationFrames = 480;
  scenario.tracks[0] = createTestTrack('camille', 'camille', {
    operator: { talentStates: { '0': camilleTalentLevel } },
    skillCasts: [
      {
        id: 'camille:battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0033_camille_normal_skill',
        },
        placement: { startFrame: 1 },
      },
      {
        id: 'camille:combo',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'comboSkill',
          skillKey: 'chr_0033_camille_combo_skill',
        },
        placement: { startFrame: 220 },
      },
    ],
  });
  scenario.tracks[1] = createTestTrack('rossi', 'rossi', {
    skillCasts: [
      {
        id: 'rossi:battle',
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0028_wulfa_normal_skill',
        },
        placement: { startFrame: 300 },
      },
    ],
  });
  return scenario;
}

it('追猎的执行技能与替换战技分别按原生身份匹配冷却调整', async () => {
  const scenario = createScenario(0);
  const hunt = 'chr_0033_camille_combo_skill_2';
  scenario.mechanics.selections = [
    {
      id: 'echo',
      mechanicId: contingencyContractMechanicId(110502),
      enabled: true,
      parameters: {},
    },
  ];
  const cast = scenario.tracks[0]!.skillCasts[0]!;
  cast.customDefinition = skillFixture({
    key: 'chr_0033_camille_normal_skill',
    skillType: 'battleSkill',
    levelSource: 'battleSkill',
    timelineBlockFrames: 1,
    scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'reset' } }],
    actionGraph: {
      main: {
        nodes: {
          reset: {
            action: {
              kind: 'adjustSkillCooldown',
              parameters: {
                target: 'caster',
                skill: { kind: 'id', skillId: hunt },
                operation: 'set',
                basis: 'absoluteSeconds',
                value: { kind: 'constant', value: 0 },
              },
            },
            next: null,
          },
        },
      },
      macros: {},
    },
  });
  const receiptEntries = (
    await createEditorSimulationService().simulate(scenario, 240)
  ).receiptHistory.toArray();
  // 首次按 ID 指定追猎，随后「回声」按当前连携类型重置冷却。
  expect(
    receiptEntries.flatMap(e =>
      e.event === 'SkillCooldownAdjusted' ? [[e.frame, e.data?.skillId]] : [],
    ),
  ).toEqual([
    [1, hunt],
    [220, 'chr_0033_camille_combo_skill'],
    [220, hunt],
  ]);
});

function expectedDamageForCast(entries: readonly CombatReceiptEntry[], castId: string): number {
  return entries
    .filter(entry => entry.event === 'DamageApplied' && entry.data?.castId === castId)
    .reduce((total, entry) => total + Number(entry.data?.expectedDamage ?? 0), 0);
}

it.each([false, true])(
  '莱万汀已有一层熔火时部分吸收四层灼热仍触发卡缪连携（墨魂=%s）',
  async withSoul => {
    const scenario = createScenario(0);
    const template = structuredClone(scenario.tracks[0]!);
    scenario.tracks[0]!.skillCasts = [];
    scenario.tracks[1] = {
      ...structuredClone(template),
      id: 'wulfgard',
      operator: { ...template.operator!, operatorSlug: 'wulfgard' },
      skillCasts: [0, 240, 330, 420, 510].map(frame => ({
        id: `fire:${frame}`,
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'battleSkill',
          skillKey: 'chr_0006_wolfgd_normal_skill',
        },
        placement: { startFrame: frame },
      })),
    };
    scenario.tracks[2] = {
      ...structuredClone(template),
      id: 'laevatain',
      operator: { ...template.operator!, operatorSlug: 'laevatain', talentStates: { '0': 3 } },
      skillCasts: [120, 660].map(frame => ({
        id: `heavy:${frame}`,
        source: {
          kind: 'operatorSkill',
          skillGroupKey: 'basicAttack',
          skillKey: 'chr_0016_laevat_attack5',
        },
        placement: { startFrame: frame },
      })),
    };
    if (withSoul) {
      scenario.tracks[3] = {
        ...structuredClone(template),
        id: 'si',
        operator: { ...template.operator!, operatorSlug: 'si' },
        skillCasts: [
          {
            id: 'si:soul',
            source: {
              kind: 'operatorSkill',
              skillGroupKey: 'battleSkill',
              skillKey: 'chr_0036_jsspsi_normal_skill',
            },
            placement: { startFrame: 570 },
          },
          {
            id: 'si:soul:pull',
            source: {
              kind: 'operatorSkill',
              skillGroupKey: 'battleSkill',
              skillKey: 'chr_0036_jsspsi_normal_skill_1',
            },
            placement: { startFrame: 600 },
          },
        ],
      };
    }
    scenario.battle.durationFrames = 800;
    scenario.battle.automaticControlSwitches = false;
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
      {
        kind: 'controlSwitch' as const,
        id: 'control',
        frame: 0,
        owner: operatorOwner(scenario, 2),
      },
    ];
    const runReceipts = (
      await createEditorSimulationService().simulate(scenario, 800)
    ).receiptHistory.toArray();
    if (withSoul) {
      expect(
        runReceipts.some(
          entry =>
            entry.event === 'AbilityEntitySpawned' &&
            entry.data?.abilityEntityId === 'abilityentity_chr_0036_jsspsi_combo_skill_inkphantom',
        ),
      ).toBe(true);
    }
    const absorbed = runReceipts.filter(e => e.event === 'BuffAbsorbed' && e.frame >= 660);
    // 原生循环逐层吸收三次，剩余一层不结束附着 Buff。
    expect(absorbed.map(e => e.data?.layers)).toEqual([1, 1, 1]);
    expect(absorbed.map(e => e.targetId)).toEqual(['enemy', 'enemy', 'enemy']);
    const frame = absorbed[0]!.frame;
    expect(
      runReceipts.some(
        e =>
          e.event === 'BuffFinished' &&
          e.frame === frame &&
          e.data?.buffId === 'buff_common_energy_shard_attached_fire',
      ),
    ).toBe(false);
    expect(
      runReceipts.some(
        e => e.event === 'ComboWindowOpened' && e.sourceId === 'camille' && e.frame === frame,
      ),
    ).toBe(true);
  },
);

it('卡缪终结技后的追猎造成伤害但不消耗技力', async () => {
  const scenario = createScenario(0);
  const track = scenario.tracks[0]!;
  track.initialState.ultimateEnergy = 130;
  track.skillCasts = [
    {
      id: 'camille:ultimate',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'ultimate',
        skillKey: 'chr_0033_camille_ultimate_skill',
      },
      placement: { startFrame: 1 },
    },
    {
      id: 'camille:hunt',
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'replacementBattleSkill',
        skillKey: 'chr_0033_camille_normal_skill_2',
      },
      placement: { startFrame: 200 },
    },
  ];
  scenario.tracks[1]!.skillCasts = [];
  const runReceipts = (
    await createEditorSimulationService().simulate(scenario, 480)
  ).receiptHistory.toArray();
  expect(expectedDamageForCast(runReceipts, 'camille:hunt')).toBeGreaterThan(0);
  const trace = new ActionExecutionTrace('camille:hunt');
  createEditorSimulationService().diagnoseExecution(scenario, trace);
  const operator = gameDataRepository.getOperator('camille')!;
  const resolved = resolveEffectiveSkillDefinition(track.skillCasts[1]!, operator);
  const skill = resolveSkillExecutionDefinition(resolved, operator);
  expect(skill.key).toBe('chr_0033_camille_combo_skill_2');
  const index = indexExecutionTrace(
    trace.records,
    record =>
      getCompiledGraphLocation(record.program, record.nodeId)?.resource === skill.actionGraph,
  );
  expect(index.root.records.some(record => record.phase === 'execute')).toBe(true);
  expect(
    runReceipts.filter(entry => entry.event === 'SpChanged' && Number(entry.data?.actualValue) < 0),
  ).toEqual([]);
});

it('卡米拉天赋连携创建一层公共增益并由下一次洛茜战技按30%消费', async () => {
  const service = createEditorSimulationService();
  const [withoutTalent, withTalent] = await Promise.all([
    service.simulate(createScenario(0), 480),
    service.simulate(createScenario(1), 480),
  ]);

  const applied = withTalent.receiptHistory
    .toArray()
    .filter(
      entry =>
        entry.event === 'BuffApplied' && entry.data?.buffId === 'buff_common_affixes_combo_trigger',
    );
  expect(applied).toHaveLength(2);

  const instanceIds = new Set(applied.map(entry => entry.data?.instanceId));
  const consumed = withTalent.receiptHistory
    .toArray()
    .filter(
      entry =>
        entry.event === 'BuffFinished' &&
        instanceIds.has(entry.data?.instanceId) &&
        entry.data?.reason === 'other',
    );
  expect(consumed).toHaveLength(2);
  expect(consumed.every(entry => entry.frame > applied[0]!.frame)).toBe(true);

  const baselineDamage = expectedDamageForCast(
    withoutTalent.receiptHistory.toArray(),
    'rossi:battle',
  );
  const imbuedDamage = expectedDamageForCast(withTalent.receiptHistory.toArray(), 'rossi:battle');
  const imbuedHits = withTalent.receiptHistory
    .toArray()
    .filter(entry => entry.event === 'DamageApplied' && entry.data?.castId === 'rossi:battle');
  expect(
    imbuedHits.some(entry =>
      entry.appliedDamageModifiers?.some(
        modifier => modifier.buffId === 'buff_common_affixes_skillimbue_atk',
      ),
    ),
  ).toBe(true);
  expect(baselineDamage).toBeGreaterThan(0);
  expect(imbuedDamage / baselineDamage).toBeCloseTo(1.3, 6);
});
