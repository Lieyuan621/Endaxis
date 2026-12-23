import * as host from '../compiled/checks.mjs';

export async function scenario({ data, index, i }) {
  const parsed = host.parseProjectDocument(data);
  if (!parsed.ok) throw Error('Invalid document ' + i);
  const project = parsed.value;
  const repo = host.withProjectDefinitions(
    await host.createProjectGameDataRepository(project),
    host.getProjectDefinitionLibrary(project),
  );
  const scenario = project.scenarios[index];
  if (!scenario) throw Error('Unknown scenario index ' + index + ' for input ' + i);
  const end = scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames;
  return { name: String(i), repository: repo, scenario, end };
}

// 每次对照都从首帧算起，结果发布后无需保留编辑器的切面和空闲计时器。
export async function simulateFresh(module, { repository, scenario, end }, input = scenario) {
  const editor = new host.EditorSimulation(repository, module);
  try {
    return await editor.simulate(input, end);
  } finally {
    editor.clearCache();
  }
}

// 改真正的存档锚点。连续组后续成员没有独立帧号，组头禁用时仍使用它的时间。
export function editedScenario(scenario, { id, frame }) {
  // 拖动只替换锚点及其所在轨道。保留其他引用，走网页相同的增量请求入口。
  const tracks = scenario.tracks.slice();
  const slot = tracks.findIndex(t => t?.skillCasts.some(c => c.id === id));
  const track = tracks[slot];
  const cast = track?.skillCasts.find(v => v.id === id);
  if (cast?.placement.startFrame === undefined) throw Error('Cannot identify anchor ' + id);
  const moved = { ...cast, placement: { ...cast.placement, startFrame: frame } };
  tracks[slot] = { ...track, skillCasts: track.skillCasts.map(c => (c === cast ? moved : c)) };
  return { ...scenario, tracks };
}

function anchors(plan) {
  return plan.meta.casts
    .slice(1)
    .map((v, index) => ({ index, id: v.anchor, start: v.frame, group: !!v.group }))
    .filter(op => op.id != null && op.start > plan.initial && op.start <= plan.end);
}

function move(op, frame) {
  return { ...op, frame, cut: Math.min(frame, op.start) - 1 };
}

export function makeEdit({ scenario }, plan) {
  const options = anchors(plan).filter(op => op.start < plan.end);
  const op = options[Math.floor(options.length * 0.62)];
  if (!op) return;
  const edit = move(op, op.start + 1);
  return { ...edit, changed: editedScenario(scenario, edit) };
}

// 在正式声明顺序上向前或向后移动，专门覆盖同帧、重排和连续组。
export function editCases(plan) {
  const options = anchors(plan),
    edits = new Map();
  function add(op, frame) {
    if (frame <= plan.initial || frame > plan.end || frame === op.start) return;
    const key = op.index + '@' + frame;
    if (edits.has(key)) return;
    const same = options.some(v => v.start === frame);
    const crossed = options.some(
      v => v.start > Math.min(frame, op.start) && v.start < Math.max(frame, op.start),
    );
    edits.set(key, { ...move(op, frame), same, crossed });
  }
  for (const delta of [-30, -1, 1, 30]) {
    const ok = options.filter(v => v.start + delta > plan.initial && v.start + delta <= plan.end);
    if (!ok.length) continue;
    for (const op of [ok[0], ok[Math.floor(ok.length / 2)], ok.at(-1)]) add(op, op.start + delta);
  }
  const middle = options[Math.floor(options.length / 2)];
  if (middle) {
    const next = options.find(op => op.start > middle.start);
    const prev = options.findLast(op => op.start < middle.start);
    if (next) {
      add(middle, next.start);
      add(middle, next.start + 1);
    }
    if (prev) {
      add(middle, prev.start);
      add(middle, prev.start - 1);
    }
    const group = options.find(op => op.group);
    if (group) add(group, group.start === plan.end ? group.start - 1 : group.start + 1);
  }
  return [...edits.values()].sort((a, b) => a.cut - b.cut);
}
