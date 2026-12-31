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
  prepareDelta?: (plan: TimelineMovePlan) => (delta: number) => number | null,
  readOnly = false,
) {
  const events = new EventTarget();
  const bounds = { left: -250, right: 600, top: 0, bottom: 120 };
  const viewport = Object.assign(new EventTarget(), {
    getBoundingClientRect: vi.fn(() => ({ ...bounds })),
    scrollLeft: 0,
    scrollTop: 0,
    hasPointerCapture: () => false,
    setPointerCapture: vi.fn(),
  });
  vi.stubGlobal('window', events);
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
      viewport: shallowRef(viewport as unknown as HTMLElement),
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
      prepareDelta,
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
    viewport,
    bounds,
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
  it('拖动时复用视口坐标，紧凑模式靠近上下沿也不启动滚动', () => {
    const f = fixture();
    try {
      f.move(80);
      f.move(100);
      f.viewport.scrollLeft = 20;
      f.events.dispatchEvent(
        Object.defineProperty(new Event('scroll'), 'target', { value: f.viewport }),
      );
      f.move(100);
      expect(f.movement.gesture.value?.delta).toBe(110);
      expect(f.viewport.getBoundingClientRect).toHaveBeenCalledTimes(1);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
      f.bounds.left += 5;
      f.events.dispatchEvent(new Event('resize'));
      f.move(100);
      expect(f.movement.gesture.value?.delta).toBe(105);
      // 浏览器尚未派发滚动事件，松手时仍应按实际滚动量提交。
      f.viewport.scrollLeft = 30;
      f.finish(100);
      expect(f.session.snapshot.scenario.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(125);
    } finally {
      f.scope.stop();
    }
  });

  it('边缘滚动使用实际滚动量更新落点，滚到尽头后停止请求动画帧', () => {
    const f = fixture();
    try {
      let left = 0;
      Object.defineProperty(f.viewport, 'scrollLeft', {
        get: () => left,
        set: (value: number) => (left = Math.min(5, value)),
      });
      f.move(600);
      const frames = vi.mocked(requestAnimationFrame).mock.calls;
      expect(frames).toHaveLength(1);
      frames[0]![0](0);
      expect(f.movement.gesture.value?.delta).toBe(595);
      frames[1]![0](16);
      expect(frames).toHaveLength(2);
      expect(f.viewport.getBoundingClientRect).toHaveBeenCalledTimes(1);
    } finally {
      f.scope.stop();
    }
  });

  it('keeps read-only documents intact during pointer movement', () => {
    const f = fixture(false, false, null, undefined, true);
    f.finish();
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    expect(f.movement.gesture.value).toBeNull();
    expect(f.simulateNow).not.toHaveBeenCalled();
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
  });

  it('snaps the preview and committed input before simulation, with one undo step', async () => {
    const prepare = vi.fn((plan: TimelineMovePlan) => {
      const starts = plan.anchors.map(item => item.frame!);
      return (delta: number) =>
        snapSkillPlacementDelta(
          starts,
          delta,
          [{ startFrame: 50, endFrame: 61 }],
          plan.maximumDelta,
        );
    });
    const f = fixture(false, false, null, prepare);
    try {
      f.move(55);
      expect(f.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(61);
      expect(f.simulateNow).not.toHaveBeenCalled();
      f.finish(55);
      await vi.waitFor(() => expect(f.movement.gesture.value).toBeNull());
      expect(prepare).toHaveBeenCalledTimes(1);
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
    expect(f.simulateNow).not.toHaveBeenCalled();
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
    expect(f.simulateNow).not.toHaveBeenCalled();
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
  });
  it('rolls back a cancelled preview and releases listeners without adding history', () => {
    const f = fixture();
    expect(f.interactionSession.current?.owner).toBe('timeline-item-move');
    f.movement.cancel();
    expect(f.scenario.value).toBe(f.original);
    expect(f.interactionSession.current).toBeNull();
    f.move();
    expect(f.scenario.value).toBe(f.original);
    expect(f.commitScenario).not.toHaveBeenCalled();
    f.scope.stop();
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
    expect(f.commitScenario).not.toHaveBeenCalled();
  });
});
