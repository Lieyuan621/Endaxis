import { createEmptyProject } from '../../src/core/project/createProject';
import { test, expect, box, openProject } from './helpers';

test('team cooldown markers can be dragged from their visible badges and labels', async ({
  page,
}) => {
  const project = createEmptyProject({ createdWith: 'marker-drag-test' });
  const scenario = project.scenarios[0]!;
  scenario.battle.prepFrames = 0;
  scenario.markers = [
    {
      kind: 'comboCooldownControl',
      id: 'ready',
      frame: 30,
      owner: { scope: 'team' },
      mode: 'ready',
    },
    {
      kind: 'comboCooldownControl',
      id: 'cooldown',
      frame: 60,
      owner: { scope: 'team' },
      mode: 'cooldown',
    },
  ];
  await openProject(page, project);

  const markers = page.locator('.team-event-marker');
  await expect(markers).toHaveCount(2);
  for (const [index, marker] of (await markers.all()).entries()) {
    const badge = marker.locator('span');
    const before = await badge.textContent();
    const handle = marker.locator(index === 0 ? 'span' : 'b');
    const handleBox = await box(handle);
    const x = handleBox.x + handleBox.width / 2;
    const y = handleBox.y + handleBox.height / 2;
    await expect
      .poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, { x, y }))
      .toBe(index === 0 ? 'SPAN' : 'B');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y, { steps: 2 });
    await page.mouse.up();
    await expect(badge).not.toHaveText(before ?? '');
  }
});
