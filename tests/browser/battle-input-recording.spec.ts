import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { box, expect, openPerlica, placeBasicGroup, test } from './helpers';

async function importFile(page: Page, name: string, content: string) {
  await page.getByRole('button', { name: '文件', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入文件', exact: true }).click();
  await (
    await chooser
  ).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(content) });
}

async function dropFile(page: Page, name: string, content: string) {
  await page
    .locator('.track-lane')
    .first()
    .evaluate(
      (lane, { name, content }) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([content], name, { type: 'application/json' }));
        for (const type of ['dragover', 'drop']) {
          lane.dispatchEvent(
            new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
          );
        }
      },
      { name, content },
    );
}

async function exportProject(page: Page) {
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page.locator('.header-project-panel').getByRole('button', { name: '导出' }).click();
  const download = page.waitForEvent('download');
  await page.locator('.export-dialog-shell .export-action-card').first().click();
  const content = await readFile((await (await download).path())!, 'utf8');
  await page.keyboard.press('Escape');
  return content;
}

const attack = { device: 'mouse', code: 'Button0' };
function twoTaps() {
  return JSON.stringify({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: 1_000_000,
    devices: [{ id: 'mouse', kind: 'mouse' }],
    bindings: [{ action: 'attack', controls: [attack] }],
    initial: [],
    samples: [31_000, 32_000, 600_000, 601_000].map((timeUs, i) => ({
      timeUs,
      changes: [{ ...attack, value: 1 - (i % 2) }],
    })),
  });
}

test('导入录制覆盖当前轴，重推后的方案存档可直接打开并再次推演', async ({ page }) => {
  await openPerlica(page);
  const lane = page.locator('.track-lane[data-track-index="0"]');
  const blocks = lane.locator('.timeline-action-block');
  const tabs = page.locator('.ts-tab-item');
  const initialTabs = await tabs.count();
  const title = await page.locator('.ts-title-wrapper').getAttribute('title');
  const panel = page.getByTestId('recording-replay-panel');
  const tab = page.getByRole('button', { name: '按键回放', exact: true });
  await expect(panel).toHaveCount(0);
  await expect(tab).toBeVisible();

  await placeBasicGroup(page);
  await importFile(page, '战斗.record.json', twoTaps());
  await expect(blocks).toHaveText(['A1', 'A2']);
  await expect(tabs).toHaveCount(initialTabs);
  await expect(page.locator('.ts-title-wrapper')).toHaveAttribute('title', title!);
  await expect(panel).toBeVisible();
  await expect(panel).not.toContainText('战斗.record.json');
  await expect(blocks.first().locator('.hit-marker')).toHaveCount(1);
  await blocks.last().click();
  await page.keyboard.press('Delete');
  await expect(blocks).toHaveText(['A1']);
  if (!(await panel.isVisible())) await page.getByRole('button', { name: '按键回放' }).click();
  await panel.locator('.press-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '从此处重新推演', exact: true }).click();
  await expect(blocks).toHaveText(['A1', 'A2']);

  const offset = panel.getByRole('spinbutton');
  await offset.fill('30');
  await offset.press('Enter');
  await expect
    .poll(async () => {
      const project = JSON.parse(await exportProject(page));
      const scenario = project.scenarios.find(
        (s: { id: string }) => s.id === project.activeScenarioId,
      );
      return [
        scenario.inputRecording.startFrame,
        ...scenario.tracks[0].skillCasts.map(
          (cast: { placement: { startFrame: number } }) => cast.placement.startFrame,
        ),
      ];
    })
    .toEqual([30, 31, 48]);
  await page.keyboard.press('Control+z');
  await expect(offset).toHaveValue('0');
  const content = await exportProject(page);
  const saved = JSON.parse(content);
  expect(saved.scenarios).toHaveLength(initialTabs);
  const active = saved.scenarios.find((s: { id: string }) => s.id === saved.activeScenarioId);
  expect(active.inputRecording).toEqual({ startFrame: 0, recording: JSON.parse(twoTaps()) });
  expect(active.tracks[0].skillCasts).toEqual([
    expect.objectContaining({ placement: { startFrame: 1 } }),
    expect.objectContaining({ placement: { startFrame: 18 } }),
  ]);

  await blocks.last().click();
  await page.keyboard.press('Delete');
  await expect(blocks).toHaveCount(1);
  // 项目的格式由内容决定，即使文件名使用录制后缀也仍通过项目导入。
  await importFile(page, '普通项目.record.json', content);
  const dialog = page.getByRole('dialog', { name: '导入项目内容' });
  await dialog.getByRole('radio', { name: '完整覆盖' }).click();
  await dialog.getByRole('button', { name: '确认完整覆盖' }).click();
  await expect(dialog).toBeHidden();
  await expect(blocks).toHaveText(['A1', 'A2']);
  await page.reload();
  await expect(blocks).toHaveText(['A1', 'A2']);
  await expect(tab).toBeVisible();
  if (!(await panel.isVisible())) await tab.click();
  await expect(panel.locator('[data-recorded-control="Button0"]')).toHaveCount(2);
  const previousBlockKey = await blocks.last().getAttribute('data-timeline-item-key');
  await panel.locator('.press-row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '从此处重新推演', exact: true }).click();
  await expect(blocks).toHaveText(['A1', 'A2']);
  await expect(blocks.last()).not.toHaveAttribute('data-timeline-item-key', previousBlockKey!);
  await blocks.last().click();
  await page.keyboard.press('Delete');
  await expect(blocks).toHaveCount(1);
  await dropFile(page, '同一份录制改名.json', twoTaps());
  await expect(panel).not.toContainText('同一份录制改名.json');
  await expect(blocks).toHaveText(['A1', 'A2']);
});

test('录制键帽按实际按住时间标注 Hold，并取文字和时间的较大宽度', async ({ page }) => {
  await openPerlica(page);
  const recording = JSON.parse(twoTaps());
  recording.durationUs = 12_000_000;
  recording.samples = [0, 250_000, 1_000_000, 1_250_001, 2_000_000, 12_000_000].map(
    (timeUs, i) => ({
      timeUs,
      changes: [{ ...attack, value: 1 - (i % 2) }],
    }),
  );
  await importFile(page, '长按.record.json', JSON.stringify(recording));
  const caps = page.locator('.ruler-content .key-cap--recorded');
  await expect(caps).toHaveText(['鼠标左键', '鼠标左键 (Hold)', '鼠标左键 (Hold)']);
  const [tap, brief, long] = await caps.evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().toJSON()),
  );
  expect(brief.width).toBeGreaterThan(tap.width);
  expect(long.width).toBeCloseTo(10 * (long.x - brief.x), 0);
});

test('删除录制保留已排动作并切换为轴上按键', async ({ page }) => {
  await openPerlica(page);
  await importFile(page, '战斗.record.json', twoTaps());
  const panel = page.getByTestId('recording-replay-panel');
  await expect(panel.locator('.press-row').first()).toHaveCSS('cursor', 'pointer');
  const caps = page.locator('.ruler-content .key-cap');
  await expect(caps).toHaveText(['鼠标左键', '鼠标左键']);
  await panel.locator('.press-row').nth(1).click();
  await expect(caps.nth(1)).toHaveClass(/recorded-keycap-pulse/);
  await expect(caps.first()).not.toHaveClass(/recorded-keycap-pulse/);
  await expect(caps.nth(1)).not.toHaveClass(/recorded-keycap-pulse/);
  await panel.locator('.press-row').nth(1).click();
  await expect(caps.nth(1)).toHaveClass(/recorded-keycap-pulse/);
  const before = JSON.parse(await exportProject(page));
  await panel.getByRole('button', { name: '删除按键录制' }).click();
  await expect(panel.getByRole('button', { name: '导入按键录制' })).toBeVisible();
  delete before.scenarios.find((s: { id: string }) => s.id === before.activeScenarioId)
    .inputRecording;
  expect(JSON.parse(await exportProject(page))).toEqual(before);
});

test('从面板导入后删除录制，可定位映射按键且没有重推菜单', async ({ page }) => {
  await openPerlica(page);
  await page.getByRole('button', { name: '按键回放', exact: true }).click();
  const panel = page.getByTestId('recording-replay-panel');
  const chooser = page.waitForEvent('filechooser');
  await panel.getByRole('button', { name: '导入按键录制' }).click();
  const recording = JSON.parse(twoTaps());
  recording.bindings[0].action = 'slotSkill1';
  await (
    await chooser
  ).setFiles({
    name: '战技.record.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(recording)),
  });
  await expect(panel.getByText('按键回放（导入）', { exact: true })).toBeVisible();
  await expect(page.locator('.timeline-action-block').first()).toBeVisible();
  await panel.getByRole('button', { name: '删除按键录制' }).click();
  const row = panel.locator('.press-row').first();
  await expect(row).toContainText('0.03s');
  await row.click();
  await expect(page.locator('.ruler-content .recorded-keycap-pulse')).toBeVisible();
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '从此处重新推演' })).toHaveCount(0);
});

test('按键列表右键从选中的那次按压开始重新推演', async ({ page }) => {
  await openPerlica(page);
  await importFile(page, '两次点按.record.json', twoTaps());
  const ids = async () => {
    const project = JSON.parse(await exportProject(page));
    const scenario = project.scenarios.find(
      (s: { id: string }) => s.id === project.activeScenarioId,
    );
    return scenario.tracks[0].skillCasts.map((cast: { id: string }) => cast.id);
  };
  const before = await ids();
  const row = page.getByTestId('recording-replay-panel').locator('.press-row').nth(1);
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '从此处重新推演', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '从此处重新推演', exact: true })).toBeHidden();
  await expect
    .poll(async () => {
      const after = await ids();
      return after.length === 2 && after[0] === before[0] && after[1] !== before[1];
    })
    .toBe(true);
});

test('从此处重推会清除该位置右侧的手排标记，保留左侧编辑', async ({ page }) => {
  await openPerlica(page);
  await importFile(page, '两次点按.record.json', twoTaps());
  const lane = page.locator('.track-lane').first();
  const blocks = lane.locator('.timeline-action-block');
  await expect(blocks).toHaveCount(2);
  const bounds = await box(lane);
  const contextAt = (x: number) =>
    page.mouse.click(bounds.x + x, bounds.y + bounds.height - 8, { button: 'right' });
  const dodges = lane.locator('.timeline-marker:has(.dodge-marker__icon)');
  for (const x of [220, 380]) {
    await contextAt(x);
    await page.getByRole('menuitem', { name: '在此处闪避', exact: true }).click();
  }
  await expect(dodges).toHaveCount(2);
  const left = await dodges.first().getAttribute('data-timeline-item-key');
  for (const item of [blocks.first(), dodges.first()]) {
    await item.click({ button: 'right' });
    const menu = page.getByRole('menu').first();
    await expect(menu.getByRole('menuitem', { name: /删除/ })).toBeVisible();
    await expect(menu.getByRole('group', { name: /轨道操作|时间轴标记|按键回放/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
  const [leftMarker, rightMarker] = await Promise.all([box(dodges.first()), box(dodges.last())]);
  const middle = (leftMarker.x + leftMarker.width / 2 + rightMarker.x + rightMarker.width / 2) / 2;
  await page.mouse.click(middle, bounds.y + bounds.height - 8, { button: 'right' });
  const replayGroup = page.locator('.marker-context-menu > :first-child[aria-label="按键回放"]');
  await expect(replayGroup).toBeVisible();
  const infer = replayGroup.getByRole('menuitem', { name: '从此处重新推演', exact: true });
  await expect(infer).toBeVisible();
  await infer.click();
  await expect(dodges).toHaveCount(1);
  await expect(dodges).toHaveAttribute('data-timeline-item-key', left!);
  await expect(blocks).toHaveText(['A1', 'A2']);
});

test('未携带录制的方案显示映射模式，切换方案、普通项目导入和撤销导入均同步', async ({ page }) => {
  await openPerlica(page);
  const panel = page.getByTestId('recording-replay-panel');
  const replayTool = page.getByRole('button', { name: '按键回放', exact: true });
  const lane = page.locator('.track-lane').first();
  const bounds = await box(lane);
  await page.mouse.click(bounds.x + 200, bounds.y + bounds.height - 8, { button: 'right' });
  await expect(page.getByRole('group', { name: '轨道操作', exact: true })).toBeVisible();
  await expect(page.locator('[role="group"][aria-label="按键回放"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const original = await exportProject(page);
  expect(JSON.parse(original).scenarios[0]).not.toHaveProperty('inputRecording');
  await importFile(page, '点按.record.json', twoTaps());
  await expect(panel).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(replayTool).toBeVisible();
  await expect(panel.getByText('起始帧', { exact: true })).toHaveCount(0);

  await importFile(page, '点按.record.json', twoTaps());
  await expect(panel).toBeVisible();
  await page.locator('.ts-add-btn').click();
  await expect(replayTool).toBeVisible();
  await expect(panel.getByText('起始帧', { exact: true })).toHaveCount(0);
  await page.locator('.ts-tab-item').first().click();
  await expect(replayTool).toBeVisible();
  await dropFile(page, '普通项目.json', original);
  const dialog = page.getByRole('dialog', { name: '导入项目内容' });
  await dialog.getByRole('radio', { name: '完整覆盖' }).click();
  await dialog.getByRole('button', { name: '确认完整覆盖' }).click();
  await expect(dialog).toBeHidden();
  await expect(replayTool).toBeVisible();
  await expect(panel.getByText('起始帧', { exact: true })).toHaveCount(0);
  await expect(page.locator('.ts-tab-item')).toHaveCount(1);
});

test('拖放旧命名录制，通过内容识别下落攻击，独立跳跃只保留在原始输入中', async ({ page }) => {
  await openPerlica(page);
  const jump = { device: 'keyboard', code: 'Space' };
  const recording = {
    kind: 'battleInputRecording',
    version: 1,
    durationUs: 3_000_000,
    devices: [
      { id: 'keyboard', kind: 'keyboard' },
      { id: 'mouse', kind: 'mouse' },
    ],
    bindings: [
      { action: 'jump', controls: [jump] },
      { action: 'attack', controls: [attack] },
    ],
    initial: [],
    samples: [
      [100_000, jump, 1],
      [110_000, jump, 0],
      [400_000, attack, 1],
      [410_000, attack, 0],
      [2_100_000, jump, 1],
      [2_110_000, jump, 0],
    ].map(([timeUs, control, value]) => ({
      timeUs,
      changes: [{ ...(control as typeof jump), value }],
    })),
  };
  await dropFile(page, 'Endaxis_Input_旧录制.json', JSON.stringify(recording));
  const lane = page.locator('.track-lane[data-track-index="0"]');
  const blocks = lane.locator('.timeline-action-block');
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toContainText('下落');
  await expect(lane.locator('.jump-marker')).toHaveCount(0);
  const panel = page.getByTestId('recording-replay-panel');
  await expect(panel.locator('[data-recorded-control="Space"]')).toHaveCount(2);
  const saved = JSON.parse(await exportProject(page));
  const active = saved.scenarios.find((s: { id: string }) => s.id === saved.activeScenarioId);
  expect(active.markers).toEqual([]);
  expect(active.tracks[0].skillCasts).toEqual([
    {
      id: expect.any(String),
      placement: { startFrame: 3 },
      source: {
        kind: 'operatorSkill',
        action: 'basicAttack',
        skillGroupKey: 'plungingAttack',
        skillKey: 'chr_0004_pelica_plunging_attack_end',
      },
    },
  ]);
});
