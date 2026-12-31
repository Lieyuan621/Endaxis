import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { perlica } from '../../src/data/operators/perlica.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

for (const mode of ['Ctrl', '工具栏'] as const) {
  test(`${mode}框选停在右边缘自动滚动，松手时仍命中已卸载的起点技能和新露出的技能`, async ({
    page,
  }) => {
    const project = perlicaProject();
    project.scenarios[0]!.battle.durationFrames = 1200;
    function place(startFrame: number) {
      const result = placeSkillGroup({
        scenario: project.scenarios[0]!,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'battleSkill',
        startFrame,
        ids: { allocate: () => crypto.randomUUID() },
      });
      project.scenarios[0] = result.scenario;
      return page.locator(`[data-timeline-action-id="${result.skillCastIds[0]}"]`);
    }
    const outside = place(30);
    const first = place(100);
    const last = place(1000);
    await openProject(page, project);
    await expect(last).toHaveCount(0);
    await outside.click();
    await expect(outside).toHaveAttribute('data-selected', 'true');

    if (mode === '工具栏') {
      const more = page.getByRole('button', { name: '更多', exact: true });
      await more.click();
      await page.getByRole('button', { name: '框选', exact: true }).click();
      await more.click();
    } else {
      await page.keyboard.down('Control');
    }
    const start = await box(first);
    const view = await box(page.locator('.timeline-scroll'));
    await page.mouse.move(start.x - 15, start.y + 10);
    await page.mouse.down();
    await page.mouse.move(view.x + view.width - 3, start.y + start.height - 10);
    // 保持指针静止，等起点真正超过预渲染范围，防止只测到 DOM 内的框选。
    await first.waitFor({ state: 'detached' });
    await expect(last).toBeInViewport({ ratio: 0.8 });
    await page.mouse.up();
    if (mode === 'Ctrl') await page.keyboard.up('Control');

    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(last).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('.timeline-action-block[data-selected="true"]')).toHaveCount(
      mode === 'Ctrl' ? 3 : 2,
    );
  });
}

test('松散模式向左上角框选可跨轨回滚，选框不盖住轨道头与标尺', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.addInitScript(() => localStorage.setItem('endaxis:timeline-buff-layout:v1', 'loose'));
  await openProject(page, perlicaProject('battleSkill'));
  const viewport = page.locator('.timeline-scroll');
  const view = await box(viewport);
  const lane = await box(page.locator('.track-lane').first());
  await viewport.evaluate(element => element.scrollTo(300, element.scrollHeight));
  expect(await viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.down('Control');
  await page.mouse.move(view.x + view.width - 90, view.y + view.height - 50);
  await page.mouse.down();
  await page.mouse.move(lane.x - 20, lane.y - 20);
  await expect
    .poll(() => viewport.evaluate(element => element.scrollLeft + element.scrollTop))
    .toBe(0);
  const marquee = await box(page.locator('.timeline-marquee'));
  expect(marquee.x).toBeCloseTo(lane.x, 0);
  expect(marquee.y).toBeCloseTo(lane.y, 0);
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(page.locator('.timeline-action-block')).toHaveAttribute('data-selected', 'true');
});
