import type { ScenarioDocument } from '../../core/project/schema';

/** 编辑中暂留上一次结果与切面。过长的回执或长时间闲置都不额外占用内存。 */
export const PREVIEW_HISTORY_LIMIT = 20_000;
export const PREVIEW_IDLE_MS = 15_000;

export function previewEndFrame({ battle }: ScenarioDocument): number {
  return battle.simulationRange?.endFrame ?? battle.durationFrames;
}

function scenarioSettings({
  name: _name,
  editor: _editor,
  connections: _connections,
  inputRecording: _recording,
  tracks: _tracks,
  markers: _markers,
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

/** 只有在同一方案、构筑和规则下，时间轴输入才可以独立比较。 */
export function sameSimulationSetup(a: ScenarioDocument, b: ScenarioDocument): boolean {
  if (!sameFields(scenarioSettings(a), scenarioSettings(b), 'battle')) return false;
  if (a.battle !== b.battle && !sameFields(battleRules(a.battle), battleRules(b.battle)))
    return false;
  return (
    a.tracks === b.tracks ||
    a.tracks.every((track, i) => {
      const other = b.tracks[i];
      return track === other || (!!track && !!other && sameFields(track, other, 'skillCasts'));
    })
  );
}

/** 循环分界线只参与标注。其余标记保留顺序，同帧输入的先后可能改变结果。 */
function sameMarkers(a: ScenarioDocument['markers'], b: ScenarioDocument['markers']): boolean {
  if (a === b) return true;
  const left = a.filter(m => m.kind !== 'cycleBoundary');
  const right = b.filter(m => m.kind !== 'cycleBoundary');
  return left.length === right.length && left.every((marker, i) => marker === right[i]);
}

/** 编辑命令不可变更新。技能块的展示选项中只有禁用会改变战斗输入。 */
export function sameScenarioSimulationInputs(a: ScenarioDocument, b: ScenarioDocument): boolean {
  if (a === b) return true;
  const end = previewEndFrame(a);
  if (
    end !== previewEndFrame(b) ||
    !sameSimulationSetup(a, b) ||
    !sameMarkers(a.markers, b.markers)
  )
    return false;
  if (a.tracks === b.tracks) return true;
  return a.tracks.every((track, i) => {
    const other = b.tracks[i];
    if (track === other) return true;
    if (!track || !other) return false;
    if (track.skillCasts === other.skillCasts) return true;
    return (
      track.skillCasts.length === other.skillCasts.length &&
      track.skillCasts.every((cast, j) => {
        const next = other.skillCasts[j]!;
        return (
          cast === next ||
          // 只平移终止线右侧的锚点不会改变此前的输入。成员换组和压线都要重算。
          (cast.placement.startFrame !== undefined &&
            cast.placement.startFrame > end &&
            next.placement.startFrame !== undefined &&
            next.placement.startFrame > end &&
            sameFields(cast, next, 'placement')) ||
          ((cast.presentation?.disabled === true) === (next.presentation?.disabled === true) &&
            sameFields(cast, next, 'presentation'))
        );
      })
    );
  });
}
