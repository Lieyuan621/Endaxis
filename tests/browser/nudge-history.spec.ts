import type { Page } from '@playwright/test';
import { box, expect, openProject, perlicaProject, test } from './helpers';

async function selectBattleSkill(page: Page) {
  await openProject(page, perlicaProject('battleSkill', 60));
  const block = page.locator('.timeline-action-block');
  await block.click();
  return async () => (await box(block)).x;
}

test('拖动缩放滑杆并在外侧松手后，技能拖动仍可直接撤销和重做', async ({ page }) => {
  const position = await selectBattleSkill(page);
  const slider = page.getByRole('slider', { name: 'SCALE' });
  const { x, y, width, height } = await box(slider);
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.4, y + 24, { steps: 5 });
  await page.mouse.up();
  await expect(slider).not.toHaveAttribute('aria-valuetext', '100%');
  await expect(slider).not.toBeFocused();

  const block = await box(page.locator('.timeline-action-block'));
  await page.mouse.move(block.x + 10, block.y + 25);
  await page.mouse.down();
  await page.mouse.move(block.x + 100, block.y + 25, { steps: 5 });
  await page.mouse.up();
  const moved = await position();
  expect(moved).toBeGreaterThan(block.x + 70);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(block.x, 1);
  await page.keyboard.press('Control+y');
  await expect.poll(position).toBeCloseTo(moved, 1);
});

test('键盘调节缩放时保留滑杆焦点，双击复位后恢复时间轴快捷键', async ({ page }) => {
  const position = await selectBattleSkill(page);
  const start = await position();
  const slider = page.getByRole('slider', { name: 'SCALE' });
  await slider.focus();
  const initial = Number(await slider.inputValue());
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(slider).toBeFocused();
  expect(Number(await slider.inputValue())).toBeLessThan(initial);
  await page.locator('.timeline-action-block').click();
  await expect(slider).not.toBeFocused();
  await slider.dblclick();
  await expect(slider).toHaveAttribute('aria-valuetext', '100%');
  expect(await position()).toBeCloseTo(start, 1);
  await page.keyboard.press('d');
  expect(await position()).toBeGreaterThan(start);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(start, 1);
});

test('连续微调和反向修正实时移动，一次撤销或重做整个过程', async ({ page }) => {
  const position = await selectBattleSkill(page);
  const start = await position();
  await page.keyboard.press('d');
  await page.keyboard.press('d');
  const adjusted = await position();
  expect(adjusted).toBeGreaterThan(start);
  await page.keyboard.press('d');
  expect(await position()).toBeGreaterThan(adjusted);
  await page.keyboard.press('a');
  await expect.poll(position).toBeCloseTo(adjusted, 1);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(start, 1);
  await page.keyboard.press('Control+y');
  await expect.poll(position).toBeCloseTo(adjusted, 1);
});

test('点按停顿后另起一步，长按自定义键的首次重复延迟不拆分历史', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem(
      'endaxis:timeline-shortcuts:v1',
      JSON.stringify({ nudgeRight: ['J', 'ArrowRight'] }),
    );
  });
  const position = await selectBattleSkill(page);
  const start = await position();
  await page.keyboard.press('ArrowRight');
  const paused = await position();
  expect(paused).toBeGreaterThan(start);
  await page.clock.fastForward(600);
  await page.keyboard.down('j');
  const first = await position();
  expect(first).toBeGreaterThan(paused);
  await page.clock.fastForward(600);
  await page.keyboard.down('j');
  await page.keyboard.up('j');
  expect(await position()).toBeGreaterThan(first);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(paused, 1);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(start, 1);
});

test('切换吸附精度后微调单独撤销', async ({ page }) => {
  const position = await selectBattleSkill(page);
  const start = await position();
  await page.keyboard.press('a');
  const precise = await position();
  expect(precise).toBeLessThan(start);
  await page.keyboard.press('Alt+s');
  await page.keyboard.press('a');
  expect(await position()).toBeLessThan(precise);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(precise, 1);
  await page.keyboard.press('Control+z');
  await expect.poll(position).toBeCloseTo(start, 1);
});

test('换选同一连续组内的不同技能或窗口失焦后分开撤销', async ({ page }) => {
  await openProject(page, perlicaProject('basicAttack', 60));
  const blocks = page.locator('.timeline-action-block');
  const position = async () => (await box(blocks.first())).x;
  await blocks.first().click();
  const start = await position();
  await page.keyboard.press('d');
  const first = await position();
  await blocks.nth(1).click();
  await page.keyboard.press('d');
  const second = await position();
  expect(second).toBeGreaterThan(first);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.keyboard.press('d');
  expect(await position()).toBeGreaterThan(second);
  for (const expected of [second, first, start]) {
    await page.keyboard.press('Control+z');
    await expect.poll(position).toBeCloseTo(expected, 1);
  }
});

test('微调回原位不占撤销步骤，下一次撤销直接撤掉技能放置', async ({ page }) => {
  await openProject(page, perlicaProject());
  const lane = page.locator('.track-lane').first();
  const { x, y } = await box(lane);
  await page.keyboard.press('F1');
  await page.keyboard.press('2');
  await page.mouse.click(x + 200, y + 50);
  const block = lane.locator('.timeline-action-block');
  await block.click();
  const start = (await box(block)).x;
  await page.keyboard.press('d');
  expect((await box(block)).x).toBeGreaterThan(start);
  await page.keyboard.press('a');
  expect((await box(block)).x).toBeCloseTo(start, 1);
  await page.keyboard.press('Control+z');
  await expect(block).toHaveCount(0);
  await page.keyboard.press('Control+y');
  expect((await box(block)).x).toBeCloseTo(start, 1);
});
