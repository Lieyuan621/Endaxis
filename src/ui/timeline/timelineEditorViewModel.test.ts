import { createTestTrack } from '../../core/project/fixtures/track';
import { describe, expect, it } from 'vitest';
import { skillFixture } from '../../test/skillFixture';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';

import { createEmptyScenario } from '../../core/project/createProject';
import {
  arcane,
  camille,
  laevatain,
  liino,
  mifu,
  perlica,
  rossi,
  typhoeus,
  zhuangFangyi,
} from '../../data/operators';
import { placeSkillGroup } from '../../application/editor/skillGroupPlacement';
import { projectTimelineEditor, libraryPlacementFrames } from './timelineEditorViewModel';
import { arclight } from '../../data/operators/arclight.generated';
import { applyInitialUltimateEnergyPreset } from '../../application/editor/initialUltimateEnergy';
import { compileOperatorSkills } from '../../core/compiler/compileScenarioTimeline';
import { ActionGraphDefinitionRepository } from '../../core/compiler/actionGraphDefinitionRepository';
import { compileScenarioResources } from '../../core/compiler/compileScenarioResources';

it.each([0, 5])(
  'full initial charge matches compiled Arclight costs at potential %s',
  potential => {
    const scenario = createEmptyScenario('full-charge', 'Full charge');
    const build = {
      operatorSlug: arclight.slug,
      level: 90,
      promoted: true,
      potential,
      trustLevel: 4,
      skillLevels: { basicAttack: 12, battleSkill: 12, comboSkill: 12, ultimate: 12 },
      talentStates: {},
    };
    scenario.tracks[0] = {
      id: 'owner',
      operator: build,
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    const view = projectTimelineEditor(scenario, { getOperator: () => arclight });
    const full = applyInitialUltimateEnergyPreset(
      scenario,
      'full',
      view.tracks.map(track => track.maxUltimateEnergy),
    );
    const compiled = compileOperatorSkills({
      operatorId: 'owner',
      build,
      operator: arclight,
      commonAbilityEntityDefinitions: {},
      programs: new ActionGraphDefinitionRepository(),
    }).definitionSkillPrograms;
    const maximum = compiled.find(
      skill => skill.skillType === 'ultimate' && skill.costs.length > 0,
    )!.costs[0]!.value;
    expect(maximum).toBe(potential === 0 ? 90 : 76.5);
    expect(full.tracks[0]!.initialState.ultimateEnergy).toBe(maximum);
    const resources = compileScenarioResources(full, {
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecoveryPauseDuration: 1.5,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
      operators: new Map([
        [
          'owner',
          {
            maxUltimateEnergy: maximum,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      ]),
    });
    expect(resources.squad[0]!.ultimateEnergy).toBe(resources.squad[0]!.maxUltimateEnergy);
  },
);

describe('projectTimelineEditor', () => {
  it('图干员在时间轴上提供技能库、时长及模拟前命中预览', () => {
    const scenario = createEmptyScenario('graph-preview', 'Graph preview');
    scenario.tracks[0] = createTestTrack('graph-track', perlica.slug, {
      operator: { potential: 5 },
    });
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 30,
      ids: { allocate: () => 'graph-cast' },
    }).scenario;
    const view = projectTimelineEditor(placed, { getOperator: () => perlica });
    expect(view.tracks[0]!.skillLibrary.length).toBeGreaterThan(0);
    expect(view.tracks[0]!.skillCasts.length).toBeGreaterThan(0);
    expect(view.tracks[0]!.maxUltimateEnergy).toBeGreaterThan(0);
  });

  it('同一轨道的重复技能共用定义预览，命中按技能块区分，自定义动作独立解析', () => {
    const key = 'chr_0031_mifu_normalskill_1';
    const base = mifu.skills.find(skill => skill.key === key)!;
    let visits = 0;
    const skill = {
      ...base,
      get scheduledSequences() {
        visits++;
        return base.scheduledSequences;
      },
    };
    const operator = {
      ...mifu,
      skills: mifu.skills.map(current => (current === base ? skill : current)),
    };
    const scenario = createEmptyScenario('repeated', '重复释放');
    const source = { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: key } as const;
    const customDefinition = { ...base, scheduledSequences: [] };
    scenario.tracks[0] = createTestTrack('mifu', mifu.slug, {
      skillCasts: [
        { id: 'first', source, placement: { startFrame: 1 } },
        { id: 'second', source, placement: { startFrame: 60 } },
        { id: 'custom', source, placement: { startFrame: 120 }, customDefinition },
      ],
    });
    const project = () =>
      projectTimelineEditor(scenario, { getOperator: () => operator }).tracks[0]!.skillCasts;
    const [first, second, custom] = project();
    expect(visits).toBe(1);
    expect(first?.resolved?.definition).toBe(skill);
    expect(first!.hitMarkers).toHaveLength(1);
    expect(second!.hitMarkers[0]!.stepKey).toBe(first!.hitMarkers[0]!.stepKey);
    expect(second!.hitMarkers[0]!.hitId).not.toBe(first!.hitMarkers[0]!.hitId);
    expect(custom?.resolved?.definition).toBe(customDefinition);
    expect(custom!.hitMarkers).toHaveLength(0);
    project();
    expect(visits).toBe(2);
  });

  it('keeps a cast in place and reports a local issue after its template skill key is edited', () => {
    const scenario = createEmptyScenario('scenario:template-edit', 'Template edit');
    scenario.tracks[0] = createTestTrack('track:template-edit', 'edited-operator', {
      operator: { trustLevel: 100, skillLevels: { battleSkill: 1 } },
      skillCasts: [
        {
          id: 'cast:kept',
          source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'old-key' },
          placement: { startFrame: 45 },
        },
      ],
    });
    const edited = {
      ...perlica,
      slug: 'edited-operator',
      skillGroups: [
        {
          ...perlica.skillGroups.find(group => group.key === 'battleSkill')!,
          skills: skillFixture({
            key: 'new-key',
            timelineBlockFrames: 30,
            scheduledSequences: [],
            actionGraph: { main: { nodes: {} }, macros: {} },
          }),
        },
      ],
    };

    const result = projectTimelineEditor(scenario, {
      getOperator: slug => (slug === edited.slug ? edited : null),
    });

    expect(result.tracks[0]!.skillCasts).toHaveLength(1);
    expect(result.tracks[0]!.skillCasts[0]).toMatchObject({
      id: 'cast:kept',
      startFrame: 45,
      durationFrames: 0,
      resolutionIssue: "skill group 'edited-operator/battleSkill' has no skill 'old-key'",
    });
    expect(result.tracks[0]!.issues[0]).toContain("cast 'cast:kept'");
  });
  it('projects a definition-backed operator track without leaking mutable definitions', () => {
    const scenario = createEmptyScenario('scenario:1', '佩丽卡样板');

    scenario.tracks[0] = createTestTrack('track:0', 'perlica', {
      operator: {
        skillLevels: {
          basicAttack: 12,
          battleSkill: 11,
          comboSkill: 10,
          ultimate: 9,
        },
      },
    });
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 30,
      ids: { allocate: kind => `${kind}:1` },
    });

    const viewModel = projectTimelineEditor(placed.scenario, {
      getOperator: slug => (slug === perlica.slug ? perlica : null),
    });

    expect(viewModel.tracks).toHaveLength(4);
    expect(viewModel.tracks[0]?.operatorSlug).toBe('perlica');
    expect(viewModel.tracks[0]?.operatorAssetSlug).toBe('perlica');
    expect(viewModel.tracks[0]?.operatorSupport).toEqual({
      completeness: 'complete',
      missingCapabilities: [],
    });
    expect(viewModel.tracks[0]?.initialUltimateEnergy).toBe(0);
    expect(viewModel.tracks[0]?.maxUltimateEnergy).toBe(80);
    expect(viewModel.tracks[0]?.skillLibrary.map(entry => entry.skillGroupKey)).toEqual([
      'basicAttack',
      'plungingAttack',
      'finisher',
      'battleSkill',
      'comboSkill',
      'ultimate',
    ]);
    expect(viewModel.tracks[0]?.skillLibrary[0]).not.toHaveProperty('level');
    expect(viewModel.tracks[0]?.skillLibrary[0]?.skills).toHaveLength(4);
    expect(viewModel.tracks[0]?.skillCasts[0]?.operationType).toBe('battleSkill');
    expect(viewModel.tracks[1]).toMatchObject({
      operatorSlug: null,
      operatorAssetSlug: null,
      operatorSupport: null,
      initialUltimateEnergy: 0,
      maxUltimateEnergy: null,
      skillLibrary: [],
    });
  });

  it('projects enhanced basic attacks as the same player operation without a library level', () => {
    const scenario = createEmptyScenario('scenario:laevatain-variant', '莱万汀强化普攻');
    scenario.tracks[0] = createTestTrack('track:laevatain', laevatain.slug, {
      operator: { skillLevels: { basicAttack: 3, battleSkill: 4, comboSkill: 5, ultimate: 11 } },
    });

    const projected = projectTimelineEditor(scenario, {
      getOperator: slug => (slug === laevatain.slug ? laevatain : null),
    });
    const basicEntries = projected.tracks[0]!.skillLibrary.filter(
      entry => entry.operationType === 'basicAttack',
    );

    expect(basicEntries).toHaveLength(2);
    expect(basicEntries[0]?.variantKey).toBeUndefined();
    expect(basicEntries[0]).not.toHaveProperty('level');
    expect(basicEntries[1]).toMatchObject({
      skillGroupKey: 'enhancedBasicAttack',
      operationType: 'basicAttack',
      nameKey: 'skillNames.enhanced',
    });
    expect(basicEntries[1]!.skills).toHaveLength(4);
    const battleEntries = projected.tracks[0]!.skillLibrary.filter(
      entry => entry.operationType === 'battleSkill',
    );
    expect(battleEntries).toHaveLength(2);
    expect(battleEntries[0]?.skills.map(skill => skill.skillKey)).toEqual([
      'chr_0016_laevat_normal_skill',
    ]);
    expect(battleEntries[1]).toMatchObject({
      skillGroupKey: 'enhancedBattleSkill',
      skills: [expect.objectContaining({ skillKey: 'chr_0016_laevat_normal_skill_during_ult' })],
    });
  });

  it('projects only the explicitly placed Mifu battle-skill form hits', () => {
    const scenario = createEmptyScenario('scenario:mifu-hit-markers', '弭弗三段战技命中投影');
    scenario.tracks[0] = createTestTrack('track:mifu', mifu.slug);
    const battleEntries = projectTimelineEditor(scenario, {
      getOperator: slug => (slug === mifu.slug ? mifu : null),
    }).tracks[0]!.skillLibrary.filter(entry => entry.operationType === 'battleSkill');
    expect(battleEntries).toHaveLength(1);
    expect(battleEntries[0]?.skills.map(skill => skill.skillKey)).toEqual([
      'chr_0031_mifu_normalskill_1',
      'chr_0031_mifu_normalskill_2',
      'chr_0031_mifu_normalskill_3',
    ]);

    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: mifu,
      skillGroupKey: 'battleSkill',
      skillKey: 'chr_0031_mifu_normalskill_1',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:mifu` },
    }).scenario;

    const [cast] = projectTimelineEditor(placed, {
      getOperator: slug => (slug === mifu.slug ? mifu : null),
    }).tracks[0]!.skillCasts;
    const markersByForm = cast!.hitMarkers.reduce<Record<string, number>>((result, marker) => {
      const form = marker.skillKey ?? 'unknown';
      result[form] = (result[form] ?? 0) + 1;
      return result;
    }, {});

    expect(markersByForm).toEqual({ unknown: 1 });
    expect(cast!.hitMarkers).toEqual([expect.objectContaining({ conditional: false })]);

    const replacementPlaced = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: mifu,
      skillGroupKey: 'battleSkill',
      skillKey: 'chr_0031_mifu_normalskill_2',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:mifu-2` },
    }).scenario;
    const [replacementCast] = projectTimelineEditor(replacementPlaced, {
      getOperator: slug => (slug === mifu.slug ? mifu : null),
    }).tracks[0]!.skillCasts;
    expect(replacementCast!.hitMarkers).toHaveLength(3);
    expect(replacementCast!.hitMarkers.every(marker => !marker.conditional)).toBe(true);
  });

  it('keeps a routed combo execution displayed as the battle-skill player operation', () => {
    const scenario = createEmptyScenario('scenario:camille-routed-card', '卡米拉强化战技卡片');
    scenario.tracks[0] = createTestTrack('track:camille', camille.slug, {
      operator: { skillLevels: { basicAttack: 3, battleSkill: 4, comboSkill: 5, ultimate: 6 } },
    });
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: camille,
      skillGroupKey: 'replacementBattleSkill',
      skillKey: 'chr_0033_camille_normal_skill_2',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:camille-routed` },
    }).scenario;

    const track = projectTimelineEditor(placed, {
      getOperator: slug => (slug === camille.slug ? camille : null),
    }).tracks[0]!;
    const battleEntries = track.skillLibrary.filter(entry => entry.operationType === 'battleSkill');
    expect(battleEntries).toHaveLength(2);
    expect(battleEntries[0]).toMatchObject({ operationType: 'battleSkill' });
    expect(battleEntries[1]).toMatchObject({
      skillGroupKey: 'replacementBattleSkill',
      operationType: 'battleSkill',
      skills: [expect.objectContaining({ skillKey: 'chr_0033_camille_normal_skill_2' })],
    });
    expect(track.skillCasts[0]?.operationType).toBe('battleSkill');
  });

  it('uses explicit library semantics instead of treating every replacement as enhanced', () => {
    const project = (operator: OperatorDefinition) => {
      const scenario = createEmptyScenario(`scenario:${operator.slug}`, operator.slug);
      scenario.tracks[0] = createTestTrack(`track:${operator.slug}`, operator.slug);
      return projectTimelineEditor(scenario, {
        getOperator: slug => (slug === operator.slug ? operator : null),
      }).tracks[0]!.skillLibrary;
    };

    const zhuangEntries = project(zhuangFangyi);
    expect(
      zhuangEntries.some(entry =>
        entry.skills.some(skill => skill.skillKey === 'chr_0030_zhuangfy_ultimate_skill_end'),
      ),
    ).toBe(false);
    expect(
      zhuangEntries.find(entry => entry.skillGroupKey === 'enhancedBasicAttack'),
    ).toMatchObject({ nameKey: 'skillNames.enhanced' });
    expect(
      zhuangEntries.find(entry => entry.skillGroupKey === 'enhancedBattleSkill'),
    ).toMatchObject({ nameKey: 'skillNames.enhanced' });
    expect(zhuangEntries.find(entry => entry.skillGroupKey === 'enhancedComboSkill')).toMatchObject(
      { nameKey: 'skillNames.enhanced' },
    );

    expect(project(arcane).find(entry => entry.skillGroupKey === 'ultimate')).toMatchObject({
      operationType: 'ultimate',
      skills: [
        expect.objectContaining({ skillKey: 'chr_0032_lizhiyan_ultimate_skill' }),
        expect.objectContaining({ skillKey: 'chr_0032_lizhiyan_ultimate_skill2' }),
      ],
    });
    expect(project(liino).find(entry => entry.skillGroupKey === 'stanceTermination')).toMatchObject(
      {
        operationType: 'battleSkill',
      },
    );
    expect(project(liino).filter(entry => entry.operationType === 'battleSkill')).toEqual([
      expect.objectContaining({
        skills: [
          expect.objectContaining({
            skillKey: 'chr_0035_liino_normal_skill',
            timelineBlockFrames: 50,
          }),
        ],
      }),
      expect.objectContaining({
        skillGroupKey: 'stanceTermination',
        skills: [expect.objectContaining({ skillKey: 'chr_0035_liino_normal_skill_end' })],
      }),
    ]);
    expect(project(camille).filter(entry => entry.skillGroupKey === 'comboSkill')).toEqual([
      expect.objectContaining({
        skills: [expect.objectContaining({ skillKey: 'chr_0033_camille_combo_skill' })],
      }),
    ]);
    expect(
      project(typhoeus).find(entry => entry.skillGroupKey === 'floatingComboSkill'),
    ).toMatchObject({
      nameKey: 'skillNames.floating',
      operationType: 'comboSkill',
      skills: [expect.objectContaining({ timelineBlockFrames: 57 })],
    });
    expect(project(camille).filter(entry => entry.operationType === 'battleSkill')).toEqual([
      expect.objectContaining({
        skills: [expect.objectContaining({ skillKey: 'chr_0033_camille_normal_skill' })],
      }),
      expect.objectContaining({
        skillGroupKey: 'replacementBattleSkill',
        skills: [expect.objectContaining({ skillKey: 'chr_0033_camille_normal_skill_2' })],
        operationType: 'battleSkill',
      }),
    ]);
    const combos = project(rossi).filter(entry => entry.skillGroupKey === 'comboSkill');
    expect(libraryPlacementFrames(combos[0]!)).toBe(128);
    expect(libraryPlacementFrames(combos[0]!, 'chr_0028_wulfa_combo_3_skill')).toBe(61);
    expect(combos).toEqual([
      expect.objectContaining({
        skills: [
          expect.objectContaining({
            skillKey: 'chr_0028_wulfa_combo_2_skill',
            timelineBlockFrames: 66,
          }),
          expect.objectContaining({
            skillKey: 'chr_0028_wulfa_combo_3_skill',
            timelineBlockFrames: 60,
          }),
        ],
      }),
    ]);
  });

  it('keeps project template identity separate from inherited operator assets', () => {
    const scenario = createEmptyScenario('scenario:custom-assets', '自定义资源');
    scenario.tracks[0] = createTestTrack('track:custom-assets', 'project:operator:1', {
      operator: { trustLevel: 100, skillLevels: {} },
    });
    const customOperator = {
      ...perlica,
      slug: 'project:operator:1',
      assetSlug: 'perlica',
    };

    const viewModel = projectTimelineEditor(scenario, {
      getOperator: slug => (slug === customOperator.slug ? customOperator : null),
    });

    expect(viewModel.tracks[0]).toMatchObject({
      operatorSlug: 'project:operator:1',
      operatorAssetSlug: 'perlica',
    });
  });

  it('reports missing operator definitions instead of inventing definition defaults', () => {
    const scenario = createEmptyScenario('scenario:1', '损坏引用');
    scenario.tracks[0] = createTestTrack('track:0', 'missing', { operator: { skillLevels: {} } });

    const viewModel = projectTimelineEditor(scenario, { getOperator: () => null });

    expect(viewModel.tracks[0]?.issues).toEqual(["missing operator definition 'missing'"]);
    expect(viewModel.tracks[0]?.skillLibrary).toEqual([]);
  });
});
