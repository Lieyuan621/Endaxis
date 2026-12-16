import { isDeepStrictEqual, inspect } from 'node:util';
import type { GameDataRepository } from '../../src/core/game-data/gameDataRepository';
import type { EndaxisProjectDocument } from '../../src/core/project/schema';
import { createEditorSimulationService } from '../../src/application/simulation/editorSimulationService';
import { createScenarioSimulationService } from '../../src/application/simulation/createScenarioSimulationService';
import {
  previewEndFrame,
  sameScenarioSimulationInputs,
} from '../../src/application/simulation/scenarioSimulationInputs';
import type { ScenarioSimulationRun } from '../../src/application/simulation/scenarioSimulationService';
import {
  applyEdit,
  openTimeline,
  removableGroups,
  validateTimeline,
  type TimelineEdit,
} from './timelineEdits';

class InvalidTimelineEdit extends Error {}

export interface EditCase {
  project: EndaxisProjectDocument;
  edits: readonly TimelineEdit[];
}

interface Difference {
  path: string;
  expected: string;
  actual: string;
  frame?: number;
  event?: string;
}

function describe(value: unknown) {
  if (value instanceof Error) return value.name + ': ' + value.message;
  return inspect(value, {
    depth: 1,
    maxArrayLength: 3,
    maxStringLength: 160,
    breakLength: Infinity,
  }).slice(0, 400);
}

/** 只在整项比较失败后向下找首个不同字段。数组缺项、undefined 和不存在的属性都要区分。 */
function locate(expected: unknown, actual: unknown, path: string): Difference {
  if (expected && actual && typeof expected === 'object' && typeof actual === 'object') {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const key of keys) {
      const a = Reflect.get(expected, key),
        b = Reflect.get(actual, key);
      const next = path + (Array.isArray(expected) ? '[' + key + ']' : '.' + key);
      if (!Object.hasOwn(expected, key) || !Object.hasOwn(actual, key))
        return {
          path: next,
          expected: Object.hasOwn(expected, key) ? describe(a) : '<missing>',
          actual: Object.hasOwn(actual, key) ? describe(b) : '<missing>',
        };
      if (!isDeepStrictEqual(a, b)) return locate(a, b, next);
    }
  }
  return { path, expected: describe(expected), actual: describe(actual) };
}

function compareRuns(
  expected: ScenarioSimulationRun,
  actual: ScenarioSimulationRun,
): Difference | undefined {
  // 历史是私有分段视图。按公开序号逐条比对，并单独核对其余结果（含所有诊断）。
  const { receiptHistory: historyA, receiptEntries: a, ...restA } = expected;
  const { receiptHistory: historyB, receiptEntries: b, ...restB } = actual;
  if (!isDeepStrictEqual(historyA.toArray(), a))
    return locate(historyA.toArray(), a, 'full.receiptHistory');
  if (!isDeepStrictEqual(historyB.toArray(), b))
    return locate(historyB.toArray(), b, 'editor.receiptHistory');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (!isDeepStrictEqual(a[i], b[i])) {
      const entry = a[i] ?? b[i]!;
      return {
        ...locate(a[i], b[i], 'receiptEntries[' + i + ']'),
        frame: entry.frame,
        event: entry.event,
      };
    }
  }
  return isDeepStrictEqual(restA, restB) ? undefined : locate(restA, restB, 'result');
}

export async function checkTimelineEdits(
  { project, edits }: EditCase,
  repository: GameDataRepository,
) {
  const session = openTimeline(project);
  // 仅控制保存切面的墙钟判据，游戏时钟、输入和取样全部由正式服务推进。
  let clock = 0;
  const editor = createEditorSimulationService(repository, () => (clock += 30));
  const counts = { full: 0, resumed: 0, reused: 0 };
  let resumedFromFrame: number | null = null;
  const unsubscribe = editor.subscribePerformance(sample => {
    resumedFromFrame = sample.resumedFromFrame ?? null;
  });
  let previous:
    { scenario: typeof session.snapshot.scenario; run: ScenarioSimulationRun } | undefined;
  try {
    for (let step = 0; step <= edits.length; step++) {
      const edit = edits[step - 1];
      try {
        if (step > 0 && (!edit || !applyEdit(session, edit, repository)))
          throw new Error('操作不可执行');
        validateTimeline(session);
      } catch (error) {
        throw new InvalidTimelineEdit('第 ' + step + ' 步编辑无效 ' + JSON.stringify(edit), {
          cause: error,
        });
      }
      const { scenario } = session.snapshot;
      const end = previewEndFrame(scenario);
      const reuse = previous && sameScenarioSimulationInputs(previous.scenario, scenario);
      resumedFromFrame = null;
      let expected: ScenarioSimulationRun;
      try {
        expected = await createScenarioSimulationService(repository).simulate(
          structuredClone(scenario),
          end,
        );
      } catch (error) {
        return {
          counts,
          failure: {
            step,
            edit,
            resumedFromFrame,
            difference: { path: 'full.error', expected: '成功', actual: describe(error) },
          },
        };
      }
      let actual: ScenarioSimulationRun;
      try {
        if (reuse) {
          actual = previous!.run;
          counts.reused++;
        } else {
          actual = await editor.simulate(scenario, end);
          if (resumedFromFrame === null) counts.full++;
          else counts.resumed++;
          previous = { scenario, run: actual };
        }
      } catch (error) {
        return {
          counts,
          failure: {
            step,
            edit,
            resumedFromFrame,
            difference: { path: 'editor.error', expected: '成功', actual: describe(error) },
          },
        };
      }
      const difference = compareRuns(expected, actual);
      if (difference) return { counts, failure: { step, edit, resumedFromFrame, difference } };
    }
    return { counts };
  } finally {
    unsubscribe();
    editor.clearCache();
    session.dispose();
  }
}

/** 分块删除，最后尝试单项删除。每次都从新会话开始，撤销历史也随候选重建。 */
async function reduceList<T>(
  source: readonly T[],
  reproduces: (candidate: readonly T[]) => Promise<boolean>,
) {
  let kept = source;
  for (let size = kept.length; size >= 1; size = Math.floor(size / 2)) {
    for (let from = 0; from < kept.length;) {
      const candidate = [...kept.slice(0, from), ...kept.slice(from + size)];
      if (await reproduces(candidate)) kept = candidate;
      else from += size;
    }
  }
  return kept;
}

async function shrinkCase(
  original: EditCase,
  repository: GameDataRepository,
  reproduces: (candidate: EditCase) => Promise<boolean>,
): Promise<EditCase> {
  let { project, edits } = original;
  for (;;) {
    const beforeEdits = edits.length;
    edits = await reduceList(edits, subset => reproduces({ project, edits: subset }));
    const session = openTimeline(project);
    const groups = removableGroups(session.snapshot.scenario);
    session.dispose();
    const originalProject = project;
    const remaining = await reduceList(groups, async kept => {
      const remove = groups.filter(g => !kept.includes(g)).flat();
      const candidate = openTimeline(originalProject);
      try {
        if (!applyEdit(candidate, { kind: 'remove', items: remove }, repository)) return false;
        const reduced = candidate.projectSession.snapshot.project;
        if (!(await reproduces({ project: reduced, edits }))) return false;
        project = reduced;
        return true;
      } finally {
        candidate.dispose();
      }
    });
    if (beforeEdits === edits.length && remaining.length === groups.length)
      return { project, edits };
  }
}

export function sameFailure(a: Difference, b: Difference) {
  const field = (d: Difference) => d.path.replace(/\[\d+\]/g, '[]');
  return (
    field(a) === field(b) &&
    a.event === b.event &&
    (!a.path.endsWith('.error') || a.actual === b.actual)
  );
}

/** 只接受相同字段和事件再次出错的候选。删除前置命令可能使后续操作失效。 */
export function reduceFailure(
  original: EditCase,
  repository: GameDataRepository,
  failure: { step: number; difference: Difference },
) {
  return shrinkCase(
    { ...original, edits: original.edits.slice(0, failure.step) },
    repository,
    async candidate => {
      try {
        const result = await checkTimelineEdits(candidate, repository);
        return !!result.failure && sameFailure(failure.difference, result.failure.difference);
      } catch (error) {
        if (error instanceof InvalidTimelineEdit) return false;
        throw error;
      }
    },
  );
}
