// 固定输入生成，支持在出手间隔、到期帧、等级、防御与随机数之间交叉复测。
function chain(count, start = 0, interval = 90, gap = 19) {
  return Array.from({ length: count }, (_, i) => [
    [start + i * interval, 1],
    [start + i * interval + gap, 2],
    [start + i * interval + gap * 2, 3],
  ]).flat();
}
// 固定的差分压力输入。只打乱已经支持的普攻、等级与时刻，允许相邻帧打断和同帧切人。
export function stressCases(count = 128) {
  return Array.from({ length: count }, (_, j) => {
    let x = ((j + 1) * 0x62f64b7) >>> 0;
    const pick = n => {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return Math.floor(((x >>> 0) / 4294967296) * n);
    };
    const pool = ['rossi', 'perlica', 'xaihi', 'antal', 'mimino'];
    const party = Array.from({ length: 1 + (j % 4) }, () => pool.splice(pick(pool.length), 1)[0]);
    const schedule = [];
    const end = 120 + pick(203);
    for (let t = pick(3); t < end; t += 2 + pick(23)) {
      for (let k = 0, n = pick(4) ? 1 : 2; k < n; k++) {
        const slot = pick(party.length);
        schedule.push([t, 1 + pick(party[slot] === 'mimino' ? 2 : 3), slot]);
      }
    }
    return {
      name: 'stress-' + j,
      party,
      schedule,
      end,
      skill: 1 + pick(12),
      trait: 1 + pick(9),
      defense: pick(501),
      automatic: !!pick(2),
      ...(j % 3 ? { seed: pick(0x100000000) } : {}),
    };
  });
}
export function allCases() {
  const result = [
    { name: 'empty', schedule: [], end: 300 },
    { name: 'origin', schedule: [[0, 1]], end: 8 },
    { name: 'stop', schedule: [[0, 1]], end: 9 },
    { name: 'initial', schedule: chain(1), end: 300 },
    { name: 'thirty-seconds', schedule: chain(10), end: 900 },
    { name: 'long', schedule: chain(25), end: 2400 },
    { name: 'sample-1', schedule: chain(25), seed: 1, end: 2400 },
    { name: 'sample-123', schedule: chain(25), seed: 123, end: 2400 },
    { name: 'after-idle', schedule: chain(4, 15, 290), end: 1250 },
    { name: 'clip', schedule: chain(4, 1), end: 310 },
    { name: 'resets', schedule: Array.from({ length: 45 }, (_, i) => [i * 42, 1]), end: 2200 },
    { name: 'expiry-with-hit', schedule: [...chain(4), ...chain(1, 870)], end: 1200 },
  ];
  for (let i = 0; i < 36; i++) {
    const schedule = chain(9 + (i % 5), i % 10, 80 + ((i * 23) % 55), 17 + (i % 6));
    result.push({
      name: 'mixed-' + i,
      schedule,
      skill: 1 + (i % 12),
      trait: 1 + ((i * 7) % 9),
      defense: [0, 75, 100, 500, 11, 33, 150][i % 7],
      end: schedule.at(-1)[0] + 310,
      ...(i % 4 === 0
        ? {}
        : { seed: i === 1 ? 0 : i === 2 ? 0xffffffff : Math.imul(i, 0x9e3779b1) >>> 0 }),
    });
  }
  result.push({
    name: 'early-input',
    actor: 'xaihi',
    schedule: [
      [0, 1],
      [13, 2],
      [34, 3],
    ],
    end: 150,
  });
  for (const [actor, times] of [
    ['xaihi', [0, 14, 34]],
    ['perlica', [0, 19, 41]],
    ['antal', [0, 17, 42]],
    ['mimino', [0, 12]],
  ]) {
    for (let i = 0; i < 8; i++) {
      const schedule = Array.from({ length: 9 }, (_, n) =>
        times.map((t, j) => [n * 100 + t + i + j * (i % 3), j + 1]),
      ).flat();
      result.push({
        name: i ? actor + '-' + i : actor,
        actor,
        schedule,
        end: 900,
        skill: i ? 1 + ((i * 7) % 12) : 12,
        defense: [100, 0, 75, 500, 11, 33, 150, 100][i],
        ...(i % 3 === 0 ? {} : { seed: Math.imul(i, 0x9e3779b1) >>> 0 }),
      });
    }
  }
  const roles = ['rossi', 'perlica', 'xaihi', 'antal'];
  const timing = {
    rossi: [0, 19, 38],
    perlica: [0, 19, 41],
    xaihi: [0, 14, 34],
    antal: [0, 17, 42],
    mimino: [0, 12],
  };
  // 轮流打完三段，以及四人只出第一段。手排压力组另测主控切回后的段数警告。
  result.push({
    name: 'rotation',
    party: roles,
    end: 900,
    schedule: Array.from({ length: 12 }, (_, i) => {
      const actor = i % 4;
      return timing[roles[actor]].map((t, j) => [i * 70 + t, j + 1, actor]);
    }).flat(),
  });
  result.push({
    name: 'overlap',
    party: ['perlica', 'xaihi', 'antal', 'rossi'],
    end: 900,
    schedule: Array.from({ length: 9 }, (_, i) =>
      [0, 4, 8, 12].map((t, j) => [i * 95 + t, 1, j]),
    ).flat(),
  });
  for (let i = 0; i < 12; i++) {
    const party = roles.slice(i % 4).concat(roles.slice(0, i % 4));
    if (i >= 8) party[party.indexOf('rossi')] = 'mimino';
    const schedule = [];
    const occupied = new Set();
    for (let n = 0; n < 8; n++)
      for (const [slot, slug] of party.entries()) {
        const origin = n * 110 + slot * (4 + (i % 5));
        let delay = 0;
        for (const [index, time] of timing[slug].entries()) {
          while (occupied.has(origin + time + delay)) delay++;
          const frame = origin + time + delay;
          occupied.add(frame);
          schedule.push([frame, index + 1, slot]);
        }
      }
    schedule.sort((a, b) => a[0] - b[0]);
    result.push({
      name: i ? 'party-' + i : 'party',
      party,
      schedule,
      end: 900,
      automatic: i % 4 !== 3,
      ...(i % 2 ? { seed: i * 100 } : {}),
      skill: 12 - i,
      trait: 1 + (i % 9),
    });
  }
  for (const [name, automatic, seed] of [
    ['all-at-once', true],
    ['parallel', false, 0],
    ['parallel-crit', true, 291],
  ]) {
    result.push({
      name,
      automatic,
      seed,
      end: 900,
      party: roles,
      schedule: Array.from({ length: 9 }, (_, j) =>
        [3, 2, 0, 1].flatMap(i => [
          [j * 100, 1, i],
          [j * 100 + 19, 2, i],
          [j * 100 + 42, 3, i],
        ]),
      )
        .flat()
        .sort((a, b) => a[0] - b[0]),
    });
  }
  result.push({
    name: 'same-slot',
    end: 135,
    party: roles,
    schedule: [
      [0, 1, 1],
      [0, 2, 1],
      [18, 1, 3],
      [18, 1, 2],
      [18, 1, 1],
      [85, 1, 0],
    ],
  });
  // 安塔尔第 1 段先开启第 0 帧的接续，再发射。第 9 帧中断时两个区间都处于活动状态。
  result.push({
    name: 'cast-end-order',
    actor: 'antal',
    end: 60,
    schedule: [
      [0, 1],
      [9, 3],
    ],
  });
  return result;
}
