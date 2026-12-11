import { computed, effectScope, shallowRef, watch } from 'vue';
import { createScenarioEditorSession } from '../../../test/scenarioEditorSession';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createInteractionSession } from '../../interaction/interactionSession';
import { createEmptyTimelineActionSelection } from './timelineActionSelection';
import { useTimelineItemMove } from './useTimelineItemMove';
import { collectTimelineItems, timelineItemKey, type TimelineMovePlan } from './timelineItems';
import { snapSkillPlacementDelta } from './hideUiPlacement';

afterEach(() => vi.unstubAllGlobals());

function fixture(
  locked = false,
  blocked = false,
  preparation: 'collapsed' | 'expanded' | null = null,
  resolveDelta?: (plan: TimelineMovePlan, delta: number) => number | null,
  readOnly = false,
) {
  const events = new EventTarget();
  class Lane {
    readonly dataset = { trackIndex: '0' };
    closest() {
      return this;
    }
    getBoundingClientRect() {
      return { left: 0 };
    }
  }
  vi.stubGlobal('window', events);
  vi.stubGlobal('Element', Lane);
  vi.stubGlobal('document', { elementFromPoint: () => new Lane() });
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const original = createEmptyScenario('drag', 'drag');
  original.battle.prepFrames = preparation === null ? 0 : 30;
  original.editor.prepExpanded = preparation === 'expanded';
  original.tracks[0] = {
    id: 'track',
    operator: null,
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [
      {
        id: 'cast',
        placement: { startFrame: 10 },
        source: { kind: 'operatorSkill', skillGroupKey: 'attack', skillKey: 'a1' },
      },
    ],
  };
  if (locked) original.tracks[0]!.skillCasts[0]!.presentation = { locked: true };
  const pointerFrame = vi.fn((x: number) => x);
  const scenario = shallowRef(original);
  const actionSelection = shallowRef(createEmptyTimelineActionSelection());
  const interactionSession = createInteractionSession();
  const simulationService = { beginInteractiveSession: vi.fn(), endInteractiveSession: vi.fn() };
  const session = createScenarioEditorSession(original);
  session.subscribe(snapshot => {
    scenario.value = snapshot.scenario;
  });
  const commitScenario = vi.fn(
    (_name: string, command: (current: typeof original) => typeof original) => {
      return session.commit(_name, command);
    },
  );
  const simulateNow = vi.fn(async () => true);
  const unblock = blocked ? interactionSession.block() : () => {};
  const scope = effectScope();
  const movement = scope.run(() =>
    useTimelineItemMove({
      readOnly: shallowRef(readOnly),
      scenario,
      items: computed(() => collectTimelineItems(scenario.value)),
      selection: actionSelection,
      interactionSession,
      simulationService,
      viewport: shallowRef(null),
      pointerFrame,
      snapFrames: shallowRef(1),
      headerWidth: 180,
      rulerHeight: 60,
      verticalAutoScroll: () => false,
      applySelection: selection => {
        actionSelection.value = selection;
      },
      commit: commitScenario,
      simulate: simulateNow,
      blocked: vi.fn(),
      resolveDelta,
    }),
  )!;
  const begin = () =>
    movement.begin(
      {
        button: 0,
        pointerId: 1,
        clientX: 10,
        clientY: 100,
        preventDefault() {},
        stopPropagation() {},
      } as unknown as PointerEvent,
      timelineItemKey({ kind: 'skill', id: 'cast' }),
    );
  begin();
  const move = (clientX = 30, buttons = 1) =>
    events.dispatchEvent(
      Object.assign(new Event('pointermove'), {
        pointerId: 1,
        buttons,
        clientX,
        clientY: 100,
      }),
    );
  move();
  expect(scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(
    locked || blocked || readOnly ? 10 : 30,
  );
  return {
    scenario,
    session,
    pointerFrame,
    original,
    begin,
    unblock,
    events,
    simulateNow,
    movement,
    interactionSession,
    simulationService,
    commitScenario,
    scope,
    move,
    finish: (clientX = 30) =>
      events.dispatchEvent(
        Object.assign(new Event('pointerup'), {
          pointerId: 1,
          clientX,
          clientY: 100,
          stopPropagation() {},
        }),
      ),
  };
}

describe('timeline item move lifecycle', () => {
  it('keeps read-only documents intact during pointer movement', () => {
    const f = fixture(false, false, null, undefined, true);
    f.finish();
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    expect(f.simulationService.beginInteractiveSession).not.toHaveBeenCalled();
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
  });

  it('snaps the preview and committed input before simulation, with one undo step', async () => {
    const f = fixture(false, false, null, (plan, delta) =>
      snapSkillPlacementDelta(
        plan.anchors.map(item => item.frame!),
        delta,
        [{ startFrame: 50, endFrame: 61 }],
        plan.maximumDelta,
      ),
    );
    try {
      f.move(55);
      expect(f.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(61);
      expect(f.simulateNow).not.toHaveBeenCalled();
      f.finish(55);
      await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
      expect(f.session.snapshot.scenario.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(61);
      expect(f.commitScenario).toHaveBeenCalledTimes(1);
      expect(f.session.undo()).toBe(true);
      expect(f.scenario.value).toBe(f.original);
    } finally {
      f.scope.stop();
    }
  });
  it('直接提交最终预览，不广播原位置，且正式编辑历史支持单次撤销重做', async () => {
    const f = fixture();
    const preview = f.scenario.value;
    const broadcasts: unknown[] = [];
    const stop = watch(f.scenario, value => broadcasts.push(value), { flush: 'sync' });
    try {
      f.finish();
      await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
      expect(broadcasts).toEqual([]);
      expect(f.session.snapshot.scenario).toBe(preview);
      expect(f.session.undo()).toBe(true);
      expect(f.scenario.value).toBe(f.original);
      expect(f.session.canUndo).toBe(false);
      expect(f.session.redo()).toBe(true);
      expect(f.scenario.value).toBe(preview);
    } finally {
      stop();
      f.scope.stop();
    }
  });

  it('提交抛错时还原原始输入，不留下预览或撤销记录', async () => {
    const f = fixture();
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    f.commitScenario.mockImplementation(() => {
      throw new Error('commit failed');
    });
    try {
      f.finish();
      await vi.waitFor(() => expect(report).toHaveBeenCalled());
      expect(f.scenario.value).toBe(f.original);
      expect(f.session.canUndo).toBe(false);
      expect(f.movement.gesture.value).toBeNull();
      expect(f.interactionSession.current).toBeNull();
    } finally {
      report.mockRestore();
      f.scope.stop();
    }
  });

  it('交互被屏障阻止时不遗留拖动状态或启动模拟', () => {
    const f = fixture(false, true);
    expect(f.movement.gesture.value).toBeNull();
    expect(f.simulationService.beginInteractiveSession).not.toHaveBeenCalled();
    f.unblock();
    f.begin();
    f.move();
    expect(f.interactionSession.current?.owner).toBe('timeline-item-move');
    f.scope.stop();
  });

  it('漏收松开事件后没有按住主按钮的移动会取消并还原预览', () => {
    const f = fixture();
    f.move(40, 0);
    expect(f.movement.gesture.value).toBeNull();
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
  });

  it('其他指针取消不影响当前拖动，当前指针取消则还原', () => {
    const f = fixture();
    f.events.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerId: 2 }));
    expect(f.movement.gesture.value).not.toBeNull();
    f.events.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerId: 1 }));
    expect(f.movement.gesture.value).toBeNull();
    expect(f.scenario.value).toBe(f.original);
    f.scope.stop();
  });

  it('松手后的模拟被替代也清理预览，保留已提交落点', async () => {
    const f = fixture();
    f.simulateNow.mockResolvedValue(false);
    f.finish();
    await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
    expect(f.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(30);
    expect(f.interactionSession.current).toBeNull();
    f.scope.stop();
  });

  it('模拟异常也清理预览和交互占用', async () => {
    const f = fixture();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      f.simulateNow.mockRejectedValue(new Error('simulation failed'));
      f.finish();
      await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
      expect(f.interactionSession.current).toBeNull();
      expect(f.simulationService.endInteractiveSession).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
      f.scope.stop();
    }
  });

  it('松手时计算落点异常也释放手势并还原文档', async () => {
    const f = fixture();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    f.pointerFrame.mockImplementation(() => {
      throw new Error('placement failed');
    });
    try {
      f.finish();
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(f.movement.gesture.value).toBeNull();
      expect(f.interactionSession.current).toBeNull();
      expect(f.scenario.value).toBe(f.original);
      expect(f.commitScenario).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      f.scope.stop();
    }
  });

  it('上一轮松手模拟结束不能清除新一轮拖动', async () => {
    const f = fixture();
    let finishSimulation!: (value: boolean) => void;
    f.simulateNow.mockReturnValue(
      new Promise(resolve => {
        finishSimulation = resolve;
      }),
    );
    f.finish();
    await vi.waitFor(() => expect(f.simulateNow).toHaveBeenCalled());
    f.begin();
    f.move(50);
    const current = f.movement.gesture.value;
    finishSimulation(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(f.movement.gesture.value).toBe(current);
    expect(f.interactionSession.current?.owner).toBe('timeline-item-move');
    f.scope.stop();
  });

  it('准备区折叠时技能拖动停在 0 帧，展开后可拖进准备区', () => {
    const collapsed = fixture(false, false, 'collapsed');
    collapsed.move(-100);
    expect(collapsed.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(0);
    collapsed.scope.stop();

    const expanded = fixture(false, false, 'expanded');
    expanded.move(-100);
    expect(expanded.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(-30);
    expanded.scope.stop();
  });
  it('提交被拒绝时撤销预览，恢复原始位置', async () => {
    const f = fixture();
    f.commitScenario.mockReturnValue(false);
    f.finish();
    await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    f.scope.stop();
  });
  it('位置锁定的技能不启动预览或交互模拟，也不提交修改', () => {
    const f = fixture(true);
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    expect(f.simulationService.beginInteractiveSession).not.toHaveBeenCalled();
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
  });
  it('rolls back a cancelled preview and releases listeners without adding history', () => {
    const f = fixture();
    expect(f.interactionSession.current?.owner).toBe('timeline-item-move');
    f.movement.cancel();
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    expect(f.simulationService.endInteractiveSession).toHaveBeenCalledTimes(1);
    f.move();
    expect(f.scenario.value).toBe(f.original);
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
    expect(f.simulationService.endInteractiveSession).toHaveBeenCalledTimes(1);
  });

  it('discards the old preview on project replacement without restoring the old scenario', () => {
    const f = fixture();
    const replacement = createEmptyScenario('replacement', 'replacement');
    f.scenario.value = replacement;
    f.movement.discard();
    f.interactionSession.cancel();
    f.scope.stop();
    expect(f.scenario.value).toBe(replacement);
    expect(f.movement.gesture.value).toBeNull();
    expect(f.simulationService.endInteractiveSession).toHaveBeenCalledTimes(1);
    expect(f.commitScenario).not.toHaveBeenCalled();
  });
});
