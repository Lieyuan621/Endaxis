import { launchChrome } from '../browser.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { getFixtures } from '../inputs.mjs';
import { percentile } from './benchmark.mjs';
import { exampleInputs } from './examples.mjs';

const { values, positionals } = parseArgs({
  options: {
    build: { type: 'string', default: 'dist' },
    reference: { type: 'string' },
    base: { type: 'string', default: '/' },
    rounds: { type: 'string', default: '6' },
  },
  allowPositionals: true,
});
const rounds = Number(values.rounds);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw Error('Invalid rounds');
const inputs = positionals.length ? getFixtures(positionals.map(Number)) : exampleInputs();

// 在应用注册消息处理器之前观察现有 Worker。首次读取 data 包含浏览器还原消息的时间。
// 第二次动画帧只表示页面已有一次绘制机会，不能等价为实际屏幕呈现时间。
function observe(content) {
  const request = indexedDB.open('endaxis-timeline', 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore('projects').put(content, 'current');
  request.onsuccess = () => request.result.close();
  const runs = (window.editSamples = []);
  let edit = 0;
  let key = 0;
  let finish;
  // 只等待本次按键的结果。测量期间不让自动化驱动逐帧轮询页面。
  window.armEdit = () => {
    const expected = edit + 1;
    window.pendingEdit = new Promise(resolve => {
      const timeout = setTimeout(() => resolve(null), 3000);
      finish = run => {
        if (run.edit !== expected) return;
        clearTimeout(timeout);
        resolve(run);
      };
    });
  };
  const now = () => performance.now();
  window.addEventListener(
    'keydown',
    event => {
      if (event.key === 'ArrowRight') key = performance.mark('endaxis-key-' + ++edit).startTime;
    },
    true,
  );
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args);
      if (!String(args[0]).includes('scenarioSimulation')) return;
      this.addEventListener('message', event => {
        const start = now();
        const data = event.data;
        const end = now();
        const run = runs.at(-1);
        if (!run || run.id !== data.id) return;
        run.read += end - start;
        if (data.timelineChunk?.end) run.prefix = data.timelineChunk.end.prefix;
        if (data.ok == null) return;
        const sample = data.samples?.at(-1);
        run.error = data.message;
        run.receipts = sample?.receiptCount;
        run.worker = sample?.totalMs;
        run.prefix ??= data.receiptPrefix ?? 0;
        run.rows = data.preview?.rowCount ?? run.receipts - run.prefix;
        run.response = end - run.post;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const frame = performance.mark('endaxis-frame-' + run.edit).startTime;
            run.display = frame - end;
            run.total = frame - run.key;
            finish?.(run);
          }),
        );
      });
    }
    postMessage(message, ...rest) {
      if (message?.scenario || message?.moves) {
        const move = message.moves?.[0];
        runs.push({
          id: message.id,
          key,
          edit,
          post: now(),
          cast: move?.castId,
          frame: move?.frame,
          read: 0,
        });
      }
      super.postMessage(message, ...rest);
    }
  };
}

// 两个标记由同一个渲染进程的主线程产生。只计这个区间内的任务，排除自动化驱动等待和 Worker。
async function traceMainThread(page) {
  const session = await page.context().newCDPSession(page);
  const marks = new Map();
  const tasks = [];
  session.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) {
      if (event.name.startsWith('endaxis-')) marks.set(event.name, event);
      if (event.name === 'ThreadControllerImpl::RunTask' && event.ph === 'X') tasks.push(event);
    }
  });
  await session.send('Tracing.start', {
    categories: '-*,toplevel,blink.user_timing',
    transferMode: 'ReportEvents',
  });
  return async samples => {
    const done = once(session, 'Tracing.tracingComplete');
    await session.send('Tracing.end');
    const [result] = await done;
    assert.ok(!result.dataLossOccurred, 'Incomplete browser trace');
    tasks.sort((a, b) => a.ts - b.ts);
    for (const sample of samples) {
      const start = marks.get('endaxis-key-' + sample.edit);
      const end = marks.get('endaxis-frame-' + sample.edit);
      assert.ok(
        start && end && start.pid === end.pid && start.tid === end.tid,
        'Missing frame markers',
      );
      let cursor = start.ts;
      let busy = 0;
      let longest = 0;
      for (const { pid, tid, ts, dur } of tasks) {
        if (ts >= end.ts) break;
        if (pid !== start.pid || tid !== start.tid || ts + dur <= cursor) continue;
        const duration = Math.min(ts + dur, end.ts) - Math.max(cursor, ts);
        busy += duration;
        longest = Math.max(longest, duration);
        cursor = ts + dur;
      }
      assert.ok(busy > 0 && busy / 1000 <= sample.total + 1, 'Invalid main thread interval');
      sample.main = busy / 1000;
      sample.longest = longest / 1000;
    }
  };
}

async function measure(browser, url, input) {
  const page = await browser.newPage({ viewport: { width: 1720, height: 1050 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    const doc = JSON.parse(input.data);
    doc.activeScenarioId = doc.scenarios[input.index].id;
    await page.addInitScript(observe, JSON.stringify(doc));
    await page.goto(url + '#/timeline', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => !document.getElementById('boot-loader') && window.editSamples.at(-1)?.total,
      undefined,
      { timeout: 15000 },
    );
    const boxes = await page.evaluate(() =>
      [...document.querySelectorAll('.timeline-action-block:not(.is-locked)')]
        .flatMap(el => {
          const b = el.getBoundingClientRect();
          const x = (b.left + b.right) / 2,
            y = (b.top + b.bottom) / 2;
          return el.contains(document.elementFromPoint(x, y)) ? [{ x, y }] : [];
        })
        .sort((a, b) => b.x - a.x),
    );
    const collect = await traceMainThread(page);
    const selected = () =>
      page.evaluate(
        () =>
          document
            .querySelector('.timeline-action-block[data-selected="true"]')
            ?.getBoundingClientRect().x,
      );
    for (const box of boxes.slice(0, 4)) {
      await page.mouse.click(box.x, box.y);
      await page.mouse.move(105, 52);
      await page.evaluate(
        () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      let cast;
      const samples = [];
      for (let step = 0; step <= rounds; step++) {
        const position = await selected();
        await page.evaluate(() => window.armEdit());
        await page.keyboard.press('ArrowRight');
        const result = await page.evaluate(() => window.pendingEdit);
        if (!result && !step) break;
        assert.ok(result, 'Missing edit result');
        assert.ok(!result.error && result.worker !== undefined, result.error);
        assert.ok((await selected()) > position, 'Selected block did not move');
        assert.ok(result.cast && Number.isInteger(result.frame), 'Missing edit anchor');
        cast ??= result.cast;
        assert.equal(result.cast, cast);
        if (!step) continue;
        const { key, post, id, cast: _, ...sample } = result;
        samples.push({ ...sample, submission: post - key });
      }
      if (samples.length) {
        await collect(samples);
        assert.deepEqual(errors, []);
        return { cast, samples };
      }
    }
    throw Error('No movable visible block in ' + input.i);
  } finally {
    await page.close();
  }
}

const browser = await launchChrome();
const builds = [];
const rows = [];
try {
  for (const key of ['reference', 'build']) {
    if (!values[key]) continue;
    const outDir = path.resolve(values[key]);
    assert.ok(fs.existsSync(path.join(outDir, 'index.html')), 'Missing build ' + outDir);
    const server = await preview({
      configFile: false,
      base: values.base,
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0 },
      logLevel: 'error',
    });
    builds.push({ key, server });
  }
  for (const input of inputs) {
    let expected;
    for (const { key, server } of builds) {
      const { cast, samples } = await measure(browser, server.resolvedUrls.local[0], input);
      const signature = {
        cast,
        frames: samples.map(v => v.frame),
        receipts: samples.map(v => v.receipts),
      };
      expected ??= signature;
      assert.deepEqual(signature, expected, 'Different edit sequence on ' + input.i);
      const median = k => percentile(samples.map(s => s[k])).toFixed(1);
      console.log(
        input.i,
        key,
        'key to frame',
        median('total'),
        'ms, main',
        median('main'),
        'ms, long tasks',
        samples.filter(v => v.longest >= 50).length + '/' + samples.length,
      );
      rows.push({ i: input.i, key, cast, samples });
    }
    builds.reverse();
  }
  for (const { key } of builds) {
    const samples = rows.filter(row => row.key === key).flatMap(row => row.samples);
    const timing = (metric, p) =>
      percentile(
        samples.map(s => s[metric]),
        p,
      ).toFixed(1);
    console.log(
      key,
      samples.length,
      'edits, key to frame p50/p90',
      timing('total', 0.5),
      timing('total', 0.9),
      'ms, main p50',
      timing('main', 0.5),
      'ms, message read p50',
      timing('read', 0.5),
      'ms, longest task p90',
      timing('longest', 0.9),
      'ms, edits with long tasks',
      samples.filter(s => s.longest >= 50).length,
    );
  }
  const dir = path.resolve(import.meta.dirname, '../analysis');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'interaction.json'),
    JSON.stringify({ chrome: browser.version(), rounds, rows }, null, 2),
  );
} finally {
  for (const { server } of builds) await server.close();
  await browser.close();
}
