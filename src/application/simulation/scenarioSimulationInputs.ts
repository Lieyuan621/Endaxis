import type { ScenarioDocument } from '../../core/project/schema';

/** 编辑中暂留上一次结果与切面。过长的回执或长时间闲置都不额外占用内存。 */
export const PREVIEW_HISTORY_LIMIT = 20_000;
export const PREVIEW_IDLE_MS = 15_000;

/** 回执分批传输的大小，也是预览切面可省去一次完整传输的最小条数。 */
export const RECEIPT_BATCH_SIZE = 1024;

export function previewEndFrame({ battle }: ScenarioDocument): number {
  return battle.simulationRange?.endFrame ?? battle.durationFrames;
}

/** 完整重算与切面续算使用同一终点约束。 */
export function assertScenarioSimulationEndFrame(
  scenario: ScenarioDocument,
  endFrame: number,
): void {
  if (!Number.isSafeInteger(endFrame) || endFrame < 0) {
    throw new RangeError('endFrame must be a non-negative integer');
  }
  if (endFrame > scenario.battle.durationFrames) {
    throw new RangeError('endFrame must not exceed scenario battle duration');
  }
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

export interface SkillAnchorMove {
  readonly castId: string;
  readonly frame: number;
}

/** 仅处理不可变编辑中的帧位变化。换序、增删、换组或修改释放参数都需重新传递方案。 */
export function movedSkillAnchors(
  previous: ScenarioDocument,
  next: ScenarioDocument,
): SkillAnchorMove[] | undefined {
  if (
    previous.battle.durationFrames !== next.battle.durationFrames ||
    previous.battle.simulationRange !== next.battle.simulationRange ||
    !sameSimulationSetup(previous, next) ||
    !sameMarkers(previous.markers, next.markers)
  )
    return;

  const moves: SkillAnchorMove[] = [];
  for (const [index, track] of next.tracks.entries()) {
    const before = previous.tracks[index];
    if (track === before) continue;
    if (!track || !before || track.skillCasts.length !== before.skillCasts.length) return;
    for (const [i, cast] of track.skillCasts.entries()) {
      const source = before.skillCasts[i]!;
      if (cast === source) continue;
      if (!sameFields(cast, source, 'placement')) return;
      if (cast.placement.afterCastId !== source.placement.afterCastId) return;
      const frame = cast.placement.startFrame;
      if (frame !== undefined && frame !== source.placement.startFrame)
        moves.push({ castId: cast.id, frame });
    }
  }
  return moves.length ? moves : undefined;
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
