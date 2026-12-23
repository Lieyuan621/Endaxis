import { createTestTrack } from '../../../core/project/fixtures/track';
import { expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { projectSkillCastTiming } from '../../../core/projection/timelineDisplayTime';
import { createEditorSimulationService } from '../testSupport/editorSimulationService';

it.each(['battleSkill', 'ultimate'] as const)(
  '梨诺 %s 在结束操作开放时结束块体，不结束持续技能',
  async skillGroupKey => {
    const scenario = createEmptyScenario('manual-end', '手动结束技能块');
    scenario.tracks[0] = createTestTrack('liino', 'liino', {
      skillCasts: [
        {
          id: 'cast',
          source: {
            kind: 'operatorSkill',
            skillGroupKey,
            skillKey:
              skillGroupKey === 'battleSkill'
                ? 'chr_0035_liino_normal_skill'
                : 'chr_0035_liino_ultimate_skill',
          },
          placement: { startFrame: 1 },
        },
      ],
    });
    const resultReceipts = (
      await createEditorSimulationService().simulate(scenario, 250)
    ).receiptHistory.toArray();
    const width = projectSkillCastTiming(resultReceipts).durations.get('cast');
    expect(width).toBeDefined();
    expect(width).toBeLessThan(200);
    expect(
      resultReceipts.filter(
        entry => entry.event === 'SkillFinished' && entry.data?.castId === 'cast',
      ),
    ).toEqual([]);
  },
);
