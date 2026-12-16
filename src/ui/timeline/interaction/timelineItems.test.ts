import {
  operatorOwner,
  controlSwitchInputs,
  dodgeInputs,
  consumableInputs,
} from '../../../core/project/scenarioMarkers';
import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createScenarioEditorSession } from '../../../test/scenarioEditorSession';
import {
  collectTimelineItems,
  inspectedMarker,
  moveTimelineItems,
  planTimelineItemMove,
  removeTimelineItems,
  timelineItemKey,
} from './timelineItems';
import {
  selectedCastItems,
  reconcileTimelineItems,
  selectTimelineItem,
  selectTimelineItemRange,
  selectedTimelineSkills,
} from './timelineEditorSelection';
import { canCopyTimelineItems, copyTimelineItems, pasteTimelineActions } from './timelineClipboard';

function fixture() {
  const s = createEmptyScenario('mixed', 'mixed');
  s.battle.prepFrames = 30;
  s.battle.durationFrames = 300;
  s.editor.prepExpanded = true;
  s.tracks[0] = {
    id: 'track',
    operator: null,
    weapon: null,
    gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    initialState: { ultimateEnergy: 0 },
    skillCasts: [
      {
        id: 'head',
        source: { kind: 'custom', name: 'A1', actionType: 'custom' },
        placement: { startFrame: 30 },
      },
      {
        id: 'tail',
        source: { kind: 'custom', name: 'A2', actionType: 'custom' },
        placement: { afterCastId: 'head' },
      },
    ],
  };
  s.markers.push({
    kind: 'consumableUse',
    owner: { scope: 'operator', trackId: 'track' },
    id: 'item',
    frame: 25,
    consumableId: 'medicine',
  });
  s.markers = [
    ...s.markers.filter(marker => marker.kind !== 'controlSwitch'),
    { kind: 'controlSwitch' as const, id: 'same-id', frame: 20, owner: operatorOwner(s, 0) },
  ];
  s.markers = [
    ...s.markers.filter(marker => marker.kind !== 'dodge'),
    {
      kind: 'dodge' as const,
      id: 'same-id',
      frame: 40,
      owner: operatorOwner(s, 0),
      direction: 'forward',
      mode: { kind: 'perfectDodge', successDelayFrames: 8 },
    },
  ];
  return s;
}
const key = (kind: Parameters<typeof timelineItemKey>[0]['kind'], id: string) =>
  timelineItemKey({ kind, id });

describe('mixed timeline objects', () => {
  it('详情和剪贴板按种类与 ID 取同一标记，复制后不受原对象变动影响', () => {
    const s = fixture();
    const items = collectTimelineItems(s);
    const dodge = items.get(key('dodge', 'same-id'))!;
    const control = items.get(key('controlSwitch', 'same-id'))!;
    expect(inspectedMarker(dodge)).toMatchObject({ kind: 'dodge', frame: 40 });
    expect(inspectedMarker(control)).toMatchObject({ kind: 'controlSwitch', frame: 20 });
    expect(inspectedMarker(items.get(key('skill', 'head'))!)).toBeNull();
    const copied = copyTimelineItems(s, [dodge, control], new Map())!;
    const marker = inspectedMarker(dodge);
    if (marker?.kind !== 'dodge' || marker.mode.kind !== 'perfectDodge')
      throw new Error('missing perfect dodge');
    marker.mode.successDelayFrames = 1;
    expect(copied.points?.[0]?.marker).toMatchObject({ mode: { successDelayFrames: 8 } });
  });
  it('粘贴到尾端时不会把放不下的前半段挤进折叠的准备区', () => {
    const s = fixture();
    s.battle.durationFrames = 1200;
    s.markers.find(marker => marker.kind === 'dodge')!.frame = 925;
    const items = collectTimelineItems(s);
    const clipboard = copyTimelineItems(
      s,
      [items.get(key('controlSwitch', 'same-id'))!, items.get(key('dodge', 'same-id'))!],
      new Map(),
    )!;
    const target = fixture();
    target.battle.durationFrames = 900;
    target.editor.prepExpanded = false;
    const ids = { allocate: (kind: string) => `copied-${kind}` };
    const result = pasteTimelineActions(target, clipboard, 10, ids);
    expect(result.rejection).toBe('insufficientSpace');
    expect(result.scenario).toBe(target);
    target.editor.prepExpanded = true;
    const expanded = pasteTimelineActions(target, clipboard, 10, ids);
    expect(expanded.scenario.markers.slice(-2).map(m => m.frame)).toEqual([-5, 900]);
  });
  it('同 ID 的受击与拾取独立移动和删除', () => {
    const scenario = fixture();
    const owner = operatorOwner(scenario, 0);
    scenario.markers = [
      { kind: 'operatorHit', id: 'same', frame: 20, owner },
      { kind: 'pickup', id: 'same', frame: 20, owner, group: 'food' },
    ];
    const items = collectTimelineItems(scenario);
    const pickup = items.get(key('pickup', 'same'))!;
    const plan = planTimelineItemMove(items, new Set([pickup.key]))!;
    const moved = moveTimelineItems(scenario, plan, 10).scenario;
    expect(moved.markers.map(marker => marker.frame)).toEqual([20, 30]);
    expect(removeTimelineItems(moved, [pickup]).markers).toEqual([scenario.markers[0]]);
  });
  it('keeps dragged inputs out of a collapsed preparation area and allows them when expanded', () => {
    const scenario = fixture();
    const inputs = [
      key('skill', 'head'),
      key('controlSwitch', 'same-id'),
      key('dodge', 'same-id'),
      key('consumableUse', 'item'),
    ];
    scenario.editor.prepExpanded = false;
    const collapsedItems = collectTimelineItems(scenario);
    for (const input of inputs) {
      const item = collapsedItems.get(input)!;
      expect(item.minimumFrame).toBe(0);
      const plan = planTimelineItemMove(collapsedItems, new Set([input]))!;
      const result = moveTimelineItems(scenario, plan, -100);
      expect(result.delta).toBe(-item.frame!);
    }
    scenario.editor.prepExpanded = true;
    const expandedItems = collectTimelineItems(scenario);
    for (const input of inputs) expect(expandedItems.get(input)!.minimumFrame).toBe(-30);
  });
  it('expands selection from a chain to a track and all tracks without global markers', () => {
    const scenario = fixture();
    scenario.tracks[1] = {
      ...scenario.tracks[0]!,
      id: 'other',
      skillCasts: [{ ...scenario.tracks[0]!.skillCasts[0]!, id: 'other-skill' }],
    };
    const items = collectTimelineItems(scenario);
    const anchor = items.get(key('skill', 'tail'))!;
    expect([...selectTimelineItemRange(items, 'group', anchor).selectedIds]).toEqual([
      key('skill', 'head'),
      key('skill', 'tail'),
    ]);
    const track = selectTimelineItemRange(items, 'track', anchor).selectedIds;
    expect(track.has(key('dodge', 'same-id'))).toBe(true);
    expect(track.has(key('controlSwitch', 'same-id'))).toBe(true);
    expect(track.has(key('skill', 'other-skill'))).toBe(false);
    expect(selectTimelineItemRange(items, 'all').selectedIds.size).toBe(track.size + 1);
  });
  it('保留仍存在的技能选区，删除主选项后按选择顺序确定新的主选项', () => {
    const items = collectTimelineItems(fixture());
    const selection = selectedCastItems(['head', 'tail']);
    expect(reconcileTimelineItems(selection, items)).toBe(selection);
    const remaining = new Map(items);
    remaining.delete(key('skill', 'head'));
    expect(reconcileTimelineItems(selection, remaining)).toEqual(selectedCastItems(['tail']));
    expect(reconcileTimelineItems(selection, new Map())).toEqual(selectedCastItems([]));
  });

  it('shares selection across types without colliding IDs, and right-click preserves the set', () => {
    const items = collectTimelineItems(fixture());
    let selection = selectedCastItems([]);
    for (const id of [
      key('skill', 'tail'),
      key('dodge', 'same-id'),
      key('controlSwitch', 'same-id'),
    ])
      selection = selectTimelineItem(selection, items.get(id)!, true);
    selection = selectTimelineItem(selection, items.get(key('dodge', 'same-id'))!, false, true);
    expect(selection.selectedIds.size).toBe(3);
    expect(selectedTimelineSkills(selection, items).selectedIds).toEqual(new Set(['tail']));
    expect(selectedTimelineSkills(selection, items).primaryId).toBeNull();
  });
  it('clamps the entire selection once, moves each chain anchor once, preserves dodge delay, and undoes atomically', () => {
    const s = fixture();
    const items = collectTimelineItems(s);
    const keys = new Set([
      key('skill', 'head'),
      key('skill', 'tail'),
      key('dodge', 'same-id'),
      key('controlSwitch', 'same-id'),
      key('consumableUse', 'item'),
    ]);
    const plan = planTimelineItemMove(items, keys)!;
    const session = createScenarioEditorSession(s);
    session.commit('moveTimelineItems', current => moveTimelineItems(current, plan, -100).scenario);
    const next = session.snapshot.scenario;
    expect(next.tracks[0]!.skillCasts.map(c => c.placement)).toEqual([
      { startFrame: -20 },
      { afterCastId: 'head' },
    ]);
    expect(controlSwitchInputs(next)[0]!.frame).toBe(-30);
    expect(dodgeInputs(next)![0]).toMatchObject({
      frame: -10,
      mode: { successDelayFrames: 8 },
    });
    expect(consumableInputs(next, next.tracks[0]?.id)![0]!.frame).toBe(-25);
    expect(session.snapshot.revision).toBe(1);
    session.undo();
    expect(session.snapshot.scenario).toBe(s);
  });
  it('blocks the whole chain for locked members', () => {
    const s = fixture();
    const keys = new Set([key('skill', 'tail'), key('controlSwitch', 'same-id')]);
    s.tracks[0]!.skillCasts[1]!.presentation = { locked: true };
    const items = collectTimelineItems(s);
    expect(planTimelineItemMove(items, keys)).toBeNull();
    expect(planTimelineItemMove(items, new Set([key('skill', 'head')]))).toBeNull();
  });
  it('copies and deletes a mixed selection without materializing internal links or losing marker payloads', () => {
    const s = fixture(),
      items = [...collectTimelineItems(s).values()];
    const clipboard = copyTimelineItems(s, items, new Map([['tail', 60]]))!;
    let counter = 0;
    const pasted = pasteTimelineActions(s, structuredClone(clipboard), 100, {
      allocate: kind => `${kind}:${++counter}`,
    });
    const skillRefs = pasted.itemRefs.filter(ref => ref.kind === 'skill');
    expect(pasted.scenario.tracks[0]!.skillCasts.at(-1)!.placement).toEqual({
      afterCastId: skillRefs[0]!.id,
    });
    expect(dodgeInputs(pasted.scenario)!.at(-1)).toMatchObject({
      frame: 120,
      mode: { kind: 'perfectDodge', successDelayFrames: 8 },
    });
    const session = createScenarioEditorSession(s);
    session.commit('removeTimelineItems', current => removeTimelineItems(current, items));
    expect(session.snapshot.scenario.tracks[0]!.skillCasts).toHaveLength(0);
    expect(dodgeInputs(session.snapshot.scenario)).toHaveLength(0);
    expect(controlSwitchInputs(session.snapshot.scenario)).toHaveLength(0);
    expect(
      consumableInputs(session.snapshot.scenario, session.snapshot.scenario.tracks[0]?.id),
    ).toHaveLength(0);
    session.undo();
    expect(session.snapshot.scenario).toBe(s);
  });
  it('excludes result projections and prevents simulation endpoints from joining bulk moves', () => {
    const s = fixture();
    s.battle.automaticControlSwitches = true;
    s.battle.simulationRange = { startFrame: 5, endFrame: 200 };
    const items = collectTimelineItems(s);
    const end = items.get(key('simulationEnd', 'simulationEnd'))!;
    expect(inspectedMarker(end)).toMatchObject({ kind: 'simulationEnd', frame: 200 });
    const mixed = [items.get(key('consumableUse', 'item'))!, end];
    expect(canCopyTimelineItems(mixed)).toBe(false);
    expect(copyTimelineItems(s, mixed, new Map())).toBeNull();
    expect([...items.values()].filter(item => item.ref.kind === 'controlSwitch')).toHaveLength(1);
    expect(
      planTimelineItemMove(
        items,
        new Set([key('simulationStart', 'simulationStart'), key('skill', 'head')]),
      ),
    ).toBeNull();
  });
});
