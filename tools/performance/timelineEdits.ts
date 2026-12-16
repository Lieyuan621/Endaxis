import type { GameDataRepository } from '../../src/core/game-data/gameDataRepository';
import { resolveSkillGroupPlacementSkills } from '../../src/application/editor/skillGroupPlacement';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import {
  ActiveScenarioEditorSession,
  ProjectEditorSession,
} from '../../src/application/editor/projectEditorSession';
import { previewEndFrame } from '../../src/application/simulation/scenarioSimulationInputs';
import type {
  EndaxisProjectDocument,
  ScenarioDocument,
  TrackIndex,
} from '../../src/core/project/schema';
import { validateProjectDocument } from '../../src/core/project/validation';
import {
  addControlSwitch,
  addDodgeMarker,
  setSimulationRangeBoundary,
  setSkillCastPresentation,
  setSkillCastRandomSeed,
  updateBattleResourceRule,
} from '../../src/ui/timeline/interaction/timelineDocumentCommands';
import {
  collectTimelineItems,
  moveTimelineItems,
  planTimelineItemMove,
  removeTimelineItems,
  timelineItemKey,
  type TimelineItemRef,
} from '../../src/ui/timeline/interaction/timelineItems';

/** 只记录编辑命令的参数，重放时按身份在当时的方案中重新查找。 */
export type TimelineEdit =
  | {
      kind: 'place';
      track: TrackIndex;
      frame: number;
      id: string;
      skillGroupKey: string;
      skillKey: string;
    }
  | { kind: 'move'; item: TimelineItemRef; delta: number }
  | { kind: 'disable'; id: string; value: boolean }
  | { kind: 'seed'; id: string; value: number }
  | { kind: 'color'; id: string; value: string }
  | { kind: 'remove'; items: TimelineItemRef[] }
  | { kind: 'control' | 'dodge'; id: string; frame: number; track: TrackIndex }
  | { kind: 'end'; frame: number }
  | { kind: 'initialSp'; value: number }
  | { kind: 'undo' | 'redo' };

export function openTimeline(project: EndaxisProjectDocument) {
  return new ActiveScenarioEditorSession(new ProjectEditorSession(project));
}

export function applyEdit(
  session: ActiveScenarioEditorSession,
  edit: TimelineEdit,
  repository: GameDataRepository,
): boolean {
  if (edit.kind === 'undo') return session.undo();
  if (edit.kind === 'redo') return session.redo();
  return session.commit(edit.kind, scenario => {
    switch (edit.kind) {
      case 'place': {
        const slug = scenario.tracks[edit.track]?.operator?.operatorSlug;
        const operator = slug && repository.getOperator(slug);
        if (!operator) return scenario;
        return placeSkillGroup({
          scenario,
          operator,
          trackIndex: edit.track,
          startFrame: edit.frame,
          skillGroupKey: edit.skillGroupKey,
          skillKey: edit.skillKey,
          ids: { allocate: () => edit.id },
        }).scenario;
      }
      case 'move': {
        const plan = planTimelineItemMove(
          collectTimelineItems(scenario),
          new Set([timelineItemKey(edit.item)]),
        );
        if (!plan || edit.delta < plan.minimumDelta || edit.delta > plan.maximumDelta)
          return scenario;
        return moveTimelineItems(scenario, plan, edit.delta).scenario;
      }
      case 'remove': {
        const items = collectTimelineItems(scenario);
        const selected = edit.items.map(ref => items.get(timelineItemKey(ref)));
        if (selected.some(item => !item)) return scenario;
        return removeTimelineItems(
          scenario,
          selected.filter(item => item !== undefined),
        );
      }
      case 'disable':
        return setSkillCastPresentation(scenario, new Set([edit.id]), {
          field: 'disabled',
          value: edit.value,
        });
      case 'color':
        return setSkillCastPresentation(scenario, new Set([edit.id]), {
          field: 'color',
          value: edit.value,
        });
      case 'seed': {
        const track = collectTimelineItems(scenario).get(
          timelineItemKey({ kind: 'skill', id: edit.id }),
        )?.trackIndex;
        if (track === undefined) return scenario;
        return setSkillCastRandomSeed(scenario, track, edit.id, edit.value);
      }
      case 'end':
        return setSimulationRangeBoundary(scenario, 'end', edit.frame);
      case 'initialSp':
        return updateBattleResourceRule(scenario, 'initialSp', edit.value);
      case 'control':
        return addControlSwitch(scenario, edit.id, edit.frame, edit.track);
      case 'dodge':
        return addDodgeMarker(scenario, {
          id: edit.id,
          frame: edit.frame,
          trackIndex: edit.track,
          direction: 'forward',
          mode: { kind: 'dodge' },
        });
      default:
        throw new Error('未知的编辑操作');
    }
  });
}

export function validateTimeline(session: ActiveScenarioEditorSession) {
  const validation = validateProjectDocument(session.projectSession.snapshot.project);
  if (!validation.ok) throw new Error(JSON.stringify(validation.issues.slice(0, 3)));
}

/** 按可整体移动的锚点分组。连续组内有锁时不移动或删除整组。 */
export function removableGroups(scenario: ScenarioDocument) {
  const groups = new Map<string, TimelineItemRef[]>();
  const locked = new Set<string>();
  for (const { ref, moveAnchor, blocked } of collectTimelineItems(scenario).values()) {
    if (ref.kind === 'simulationEnd' || ref.kind === 'simulationStart') continue;
    if (blocked) locked.add(moveAnchor);
    const group = groups.get(moveAnchor) ?? [];
    group.push(ref);
    groups.set(moveAnchor, group);
  }
  for (const key of locked) groups.delete(key);
  return [...groups.values()];
}

/** 与战斗取样相互独立。首步尽量在轴后段移动一帧，随后打乱每组命令的顺序。 */
export function generateEdits(
  project: EndaxisProjectDocument,
  repository: GameDataRepository,
  seed: number,
  steps: number,
) {
  let state = seed;
  function next(length: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 0x100000000) * length);
  }
  function pick<T>(items: readonly T[]) {
    return items[next(items.length)];
  }
  const session = openTimeline(project);
  const edits: TimelineEdit[] = [];
  const kinds: TimelineEdit['kind'][] = [
    'move',
    'move',
    'place',
    'disable',
    'seed',
    'color',
    'end',
    'initialSp',
    'control',
    'dodge',
    'remove',
    'undo',
  ];
  const queue: TimelineEdit['kind'][] = ['move', 'place', 'undo'];
  let lastBatchStart = -1;
  const tracks = ([0, 1, 2, 3] as const).filter(
    track => !!session.snapshot.scenario.tracks[track]?.operator,
  );
  function choose(kind: TimelineEdit['kind']): TimelineEdit | undefined {
    const scenario = session.snapshot.scenario;
    const end = previewEndFrame(scenario);
    const id = `edit-${seed}-${edits.length}`;
    switch (kind) {
      case 'place': {
        const track = pick(tracks);
        if (track === undefined) return;
        const operator = repository.getOperator(scenario.tracks[track]!.operator!.operatorSlug);
        if (!operator) return;
        const group = pick(operator.skillGroups);
        if (!group) return;
        const skill = pick(resolveSkillGroupPlacementSkills(group, operator));
        if (!skill || scenario.tracks.some(t => t?.skillCasts.some(c => c.id === id))) return;
        return {
          kind,
          track,
          id,
          frame: next(end + 1),
          skillGroupKey: group.key,
          skillKey: skill.key,
        };
      }
      case 'move': {
        const items = collectTimelineItems(scenario);
        const candidates = [...items.values()].filter(
          t => t.key === t.moveAnchor && t.frame !== undefined && t.multiple && !t.blocked,
        );
        const late = candidates.filter(
          t => t.frame! > end / 2 && t.frame! <= end && t.ref.kind === 'skill',
        );
        const item = pick(late.length && (!edits.length || next(2)) ? late : candidates);
        if (!item) return;
        const plan = planTimelineItemMove(items, new Set([item.key]));
        if (!plan) return;
        const amount = edits.length ? pick([1, 2, 5, 15, 30])! : 1;
        const sign = next(2) ? 1 : -1;
        const delta = [sign * amount, -sign * amount, 1, -1].find(
          d => d >= plan.minimumDelta && d <= plan.maximumDelta,
        );
        if (delta !== undefined) return { kind, item: item.ref, delta };
        return;
      }
      case 'remove': {
        const items = pick(removableGroups(scenario));
        return items && { kind, items };
      }
      case 'seed':
      case 'disable':
      case 'color': {
        const cast = pick(scenario.tracks.flatMap(track => track?.skillCasts ?? []));
        if (!cast) return;
        const id = cast.id;
        if (kind === 'disable') return { kind, id, value: !cast.presentation?.disabled };
        if (kind === 'color')
          return {
            kind,
            id,
            value: cast.presentation?.color === '#ffcc00' ? '#4c98cd' : '#ffcc00',
          };
        return { kind, id, value: next(0x100000000) };
      }
      case 'control':
      case 'dodge': {
        const track = pick(tracks);
        if (track === undefined) return;
        const frame = next(end + 1);
        if (
          scenario.markers.some(
            m =>
              m.id === id ||
              (m.kind === (kind === 'control' ? 'controlSwitch' : 'dodge') && m.frame === frame),
          )
        )
          return;
        return { kind, track, frame, id };
      }
      case 'initialSp': {
        const { initialSp, maxSp } = scenario.battle.resourceRules;
        return {
          kind,
          value: initialSp >= maxSp ? Math.max(0, initialSp - 1) : Math.min(maxSp, initialSp + 1),
        };
      }
      case 'end': {
        const limit = scenario.battle.durationFrames;
        return { kind, frame: end === limit ? next(limit) : limit };
      }
      case 'undo':
      case 'redo':
        return { kind };
    }
  }
  try {
    while (edits.length < steps) {
      if (!queue.length) {
        if (lastBatchStart === edits.length) throw new Error('当前方案没有可执行的编辑操作');
        lastBatchStart = edits.length;
        const remaining = kinds.slice();
        while (remaining.length) queue.push(...remaining.splice(next(remaining.length), 1));
      }
      const edit = choose(queue.shift()!);
      if (!edit || !applyEdit(session, edit, repository)) continue;
      validateTimeline(session);
      edits.push(edit);
      if (edit.kind === 'undo') queue.unshift('redo');
    }
    return edits;
  } finally {
    session.dispose();
  }
}
