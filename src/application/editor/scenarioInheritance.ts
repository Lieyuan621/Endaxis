import type { EndaxisProjectDocument, ScenarioDocument } from '../../core/project/schema';
import { pruneHitOverrides } from '../../core/project/hitOverrides';
import {
  getSkillCastPlacementChains,
  resolveScenarioInitialFrame,
} from '../../core/project/skillCastPlacement';
import { markerHistory } from '../../core/project/scenarioMarkers';

/** 来源方案被删除或未随文件导入时，保留它的身份，防止“查看来源”指向新方案。 */
export function reservedScenarioIds(project: EndaxisProjectDocument): Set<string> {
  const ids = new Set<string>();
  for (const scenario of project.scenarios) {
    ids.add(scenario.id);
    if (scenario.inheritance) ids.add(scenario.inheritance.sourceScenarioId);
  }
  return ids;
}

type ResolveSkillFrame = (
  source: ScenarioDocument,
  castId: string,
  anchorCastId: string,
) => number | undefined;

/** 重置到原继承边界时，跨界连续组已在创建时截断，可直接按组锚点保留。 */
export function retainScenarioHistory(
  source: ScenarioDocument,
  frame: number,
  resolveSkillFrame?: ResolveSkillFrame,
): ScenarioDocument {
  if (!resolveSkillFrame && source.inheritance?.frame !== frame)
    throw new Error('new inheritance boundaries require resolved input frames');
  const ids = new Set<string>();
  const tracks: ScenarioDocument['tracks'] = [...source.tracks];
  for (const [index, track] of source.tracks.entries()) {
    if (track === null) continue;
    for (const { anchor, casts } of getSkillCastPlacementChains(track.skillCasts)) {
      const start = anchor.placement.startFrame!;
      if (start >= frame) continue;
      for (const cast of casts) {
        // 禁用成员不提交输入，但必须保留其在组内的连接关系。
        const actual =
          resolveSkillFrame && !cast.presentation?.disabled
            ? (cast.placement.startFrame ?? resolveSkillFrame(source, cast.id, anchor.id))
            : start;
        if (actual === undefined || !Number.isSafeInteger(actual))
          throw new Error(`unresolved inheritance input '${cast.id}'`);
        if (actual >= frame) break;
        ids.add(cast.id);
      }
    }
    tracks[index] = { ...track, skillCasts: track.skillCasts.filter(cast => ids.has(cast.id)) };
  }
  return pruneHitOverrides(source, {
    ...source,
    tracks,
    markers: markerHistory(source, frame),
    connections: source.connections.filter(
      connection => ids.has(connection.from.skillCastId) && ids.has(connection.to.skillCastId),
    ),
  });
}

/**
 * 复制已确认的历史前缀，不持有来源方案引用或运行时切面。
 * 连续成员的帧必须由调用方从这个 source 的有效模拟结果取得，不能使用展示宽度推算。
 */
export function createInheritedScenario(
  source: ScenarioDocument,
  options: {
    id: string;
    name: string;
    frame: number;
    resolveSkillFrame: ResolveSkillFrame;
  },
): ScenarioDocument {
  const { frame } = options;
  // 与正式编译器的初始化范围一致：可见准备区不是已经发生的战斗历史。
  const initialFrame = resolveScenarioInitialFrame(source);
  if (frame < initialFrame) throw new RangeError('inheritance precedes the source simulation');
  if (!options.id || options.id === source.id)
    throw new Error('inherited scenario requires a new id');
  if (
    !Number.isSafeInteger(frame) ||
    frame < -source.battle.prepFrames ||
    frame > source.battle.durationFrames
  )
    throw new RangeError('inheritance frame is outside the source timeline');
  if (source.inheritance !== undefined && frame < source.inheritance.frame)
    throw new RangeError('inheritance cannot precede the existing input boundary');
  const result = structuredClone(retainScenarioHistory(source, frame, options.resolveSkillFrame));
  result.id = options.id;
  result.name = options.name;
  result.inheritance = { frame, sourceScenarioId: source.id };
  result.battle.simulationRange = {
    startFrame: frame,
    endFrame:
      source.battle.simulationRange?.endFrame !== undefined &&
      source.battle.simulationRange.endFrame >= frame
        ? source.battle.simulationRange.endFrame
        : source.battle.durationFrames,
  };
  return result;
}
