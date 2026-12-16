import type { Page } from '@playwright/test';
import { box, expect, openProject, perlicaProject, test } from './helpers';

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

test('导入录制覆盖原有技能，并将命中显示在新技能块上', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill'));
  const blocks = page.locator('.timeline-action-block');
  await expect(blocks).toHaveText(['战技']);
  await importFile(page, '战斗.record.json', twoTaps());
  await expect(blocks).toHaveText(['A1', 'A2']);
  await expect(blocks.first().locator('.hit-marker')).toHaveCount(1);
  await expect(page.getByTestId('recording-replay-panel')).toBeVisible();
});

test('录制键帽按实际按住时间标注 Hold，并取文字和时间的较大宽度', async ({ page }) => {
  await openProject(page, perlicaProject());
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

test('从面板导入后删除录制，可定位映射按键且没有重推菜单', async ({ page }) => {
  await openProject(page, perlicaProject());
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
  await openProject(page, perlicaProject());
  await importFile(page, '两次点按.record.json', twoTaps());
  const blocks = page.locator('.timeline-action-block');
  await expect(blocks).toHaveText(['A1', 'A2']);
  const firstId = await blocks.first().getAttribute('data-timeline-action-id');
  const secondId = await blocks.last().getAttribute('data-timeline-action-id');
  const row = page.getByTestId('recording-replay-panel').locator('.press-row').nth(1);
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '从此处重新推演', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '从此处重新推演', exact: true })).toBeHidden();
  await expect(blocks).toHaveText(['A1', 'A2']);
  await expect(blocks.first()).toHaveAttribute('data-timeline-action-id', firstId!);
  await expect(blocks.last()).not.toHaveAttribute('data-timeline-action-id', secondId!);
});

test('从此处重推会清除该位置右侧的手排标记，保留左侧编辑', async ({ page }) => {
  await openProject(page, perlicaProject());
  await importFile(page, '两次点按.record.json', twoTaps());
  const lane = page.locator('.track-lane').first();
  const blocks = lane.locator('.timeline-action-block');
  await expect(blocks).toHaveCount(2);
  await blocks.first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '锁定位置' })).toBeVisible();
  await expect(page.getByRole('group', { name: '轨道操作' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '从此处重新推演' })).toHaveCount(0);
  await page.keyboard.press('Escape');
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

test('拖放旧命名录制，通过内容识别下落攻击，独立跳跃只保留在原始输入中', async ({ page }) => {
  await openProject(page, perlicaProject());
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
});
