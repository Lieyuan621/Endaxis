import { replaceTrack } from '../../core/project/scenarioTracks';
import type {
  OperatorInstanceDocument,
  ScenarioDocument,
  TrackDocument,
  TrackIndex,
} from '../../core/project/schema';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import { resolveScenarioBuilds } from '../../core/compiler/resolveScenarioBuilds';
import { reconcileBuildEnergy } from './initialUltimateEnergy';
import { sameDocumentValue } from '../../core/sameDocumentValue';
import { setTrackOperator } from './trackCommands';
import type { TimelineDocumentIdAllocator } from './projectDocumentIdAllocator';

/** 干员预设只保存构筑输入，不包含排轴、初始战斗状态或模拟结果。 */
export interface OperatorBuildPreset {
  id: string;
  name: string;
  build: Pick<TrackDocument, 'weapon' | 'gears'> & { operator: OperatorInstanceDocument };
}

/** 预设按浏览器实际保存的 JSON 内容处理，含响应式对象和省略的可选字段。 */
function copyBuild(build: OperatorBuildPreset['build']): OperatorBuildPreset['build'] {
  return JSON.parse(JSON.stringify(build));
}

export function captureOperatorBuild(track: TrackDocument): OperatorBuildPreset['build'] {
  if (!track.operator) throw new Error('No operator selected');
  return copyBuild({ operator: track.operator, weapon: track.weapon, gears: track.gears });
}

/** 同一干员保留排轴和充能。空轨道或不同干员走换人流程，一次写入完整构筑。 */
export function applyOperatorBuildPreset(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  preset: OperatorBuildPreset,
  gameData: GameDataRepository,
  ids: TimelineDocumentIdAllocator,
): ScenarioDocument {
  const result = replaceBuild(scenario, trackIndex, preset.build, gameData, ids);
  resolveScenarioBuilds(result, gameData);
  return result;
}

/** 一次校验并提交整队，避免中途的临时组合触发构筑校验或留下部分更改。 */
export function applyTeamBuilds(
  scenario: ScenarioDocument,
  builds: readonly (OperatorBuildPreset['build'] | null)[],
  gameData: GameDataRepository,
  ids: TimelineDocumentIdAllocator,
): ScenarioDocument {
  if (builds.length !== 4 || !builds.every(build => build !== null))
    throw new Error('Incomplete team configuration');
  const result = builds.reduce(
    (current, build, index) => replaceBuild(current, index as TrackIndex, build, gameData, ids),
    scenario,
  );
  resolveScenarioBuilds(result, gameData);
  return result;
}

function replaceBuild(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  build: OperatorBuildPreset['build'],
  gameData: GameDataRepository,
  ids: TimelineDocumentIdAllocator,
): ScenarioDocument {
  const { operator, weapon, gears } = copyBuild(build);
  const definition = gameData.getOperator(operator.operatorSlug);
  if (!definition) throw new Error(`Missing operator: ${operator.operatorSlug}`);
  const track = scenario.tracks[trackIndex];
  return track?.operator?.operatorSlug === operator.operatorSlug
    ? replaceTrack(
        scenario,
        trackIndex,
        reconcileBuildEnergy(scenario, { ...track, operator, weapon, gears }, definition),
      )
    : setTrackOperator(scenario, trackIndex, {
        id: ids.allocate('track'),
        operator,
        weapon,
        gears,
        definition,
      });
}

/** 比较完整构筑内容，忽略对象键的插入顺序；名称和预设身份不参与比较。 */
export function sameOperatorBuild(
  a: OperatorBuildPreset['build'],
  b: OperatorBuildPreset['build'],
): boolean {
  if (a === b) return true;
  if (a.operator.operatorSlug !== b.operator.operatorSlug) return false;
  return sameDocumentValue(copyBuild(a), copyBuild(b));
}
