import type { ScenarioDocument } from '../../core/project/schema';

export function previewEndFrame({ battle }: ScenarioDocument): number {
  return battle.simulationRange?.endFrame ?? battle.durationFrames;
}

function scenarioSettings({
  name: _name,
  editor: _editor,
  connections: _connections,
  inputRecording: _recording,
  tracks: _tracks,
  ...settings
}: ScenarioDocument) {
  return settings;
}
// 起始线仅用于统计，终止线与时长决定推进到哪一帧，都不改变此前的战斗规则。
function battleRules({
  durationFrames: _duration,
  simulationRange: _range,
  ...rules
}: ScenarioDocument['battle']) {
  return rules;
}

/** 切面绑定战斗规则。轨道与可编辑的输入序列单独比较。 */
export function simulationSettings(scenario: ScenarioDocument) {
  return { ...scenarioSettings(scenario), battle: battleRules(scenario.battle) };
}

function sameFields<T extends object>(a: T, b: T, except?: keyof T): boolean {
  for (const key in a) if (key !== except && a[key] !== b[key]) return false;
  for (const key in b) if (key !== except && a[key] !== b[key]) return false;
  return true;
}

/** 编辑命令不可变更新。技能块的展示选项中只有禁用会改变战斗输入。 */
export function sameScenarioSimulationInputs(a: ScenarioDocument, b: ScenarioDocument): boolean {
  if (a === b) return true;
  if (!sameFields(scenarioSettings(a), scenarioSettings(b), 'battle')) return false;
  if (
    a.battle !== b.battle &&
    (previewEndFrame(a) !== previewEndFrame(b) ||
      !sameFields(battleRules(a.battle), battleRules(b.battle)))
  )
    return false;
  if (a.tracks === b.tracks) return true;
  return a.tracks.every((track, i) => {
    const other = b.tracks[i];
    if (track === other) return true;
    if (!track || !other || !sameFields(track, other, 'skillCasts')) return false;
    return (
      track.skillCasts.length === other.skillCasts.length &&
      track.skillCasts.every((cast, j) => {
        const next = other.skillCasts[j]!;
        return (
          cast === next ||
          ((cast.presentation?.disabled === true) === (next.presentation?.disabled === true) &&
            sameFields(cast, next, 'presentation'))
        );
      })
    );
  });
}
