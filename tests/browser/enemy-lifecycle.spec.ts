import { test, expect, box, openProject } from './helpers';
import { createEmptyProject } from '../../src/core/project/createProject';
import { firstScenarioEnemy, levelEnemies } from '../../src/core/project/level';

function multiEnemyProject(...names: string[]) {
  const project = createEmptyProject({ createdWith: 'enemy-lifecycle-test' });
  const scenario = project.scenarios[0]!;
  const initial = firstScenarioEnemy(scenario);
  scenario.level = {
    kind: 'multiEnemies',
    enemies: names.map((name, index) => ({
      ...structuredClone(initial),
      id: `enemy:${index}`,
      name,
    })),
  };
  return project;
}

test('敌人总览的可见入口能添加敌人、打开操作和详情', async ({ page }) => {
  await openProject(page, multiEnemyProject('首敌'));

  const overview = page.locator('.enemy-overview');
  await overview.locator('header').getByRole('button', { name: '添加敌人' }).click();
  await expect(overview.locator('.enemy-overview__row')).toHaveCount(2);
  await expect(page.locator('.enemy-settings-panel .enemy-name-line')).toContainText('2.');

  await overview
    .locator('.enemy-overview__row')
    .first()
    .getByRole('button', { name: /更多操作/ })
    .click();
  const menu = page.locator('.enemy-overview-menu');
  await expect(menu.locator('.menu-header')).toContainText('1.');
  await expect(menu.getByRole('button', { name: '添加敌人' })).toHaveCount(0);
  await menu.getByRole('button', { name: '查看敌人详情' }).click();
  const returnButton = page.getByRole('button', { name: '返回敌人总览' });
  await expect(returnButton).toBeVisible();
  const hudBounds = await box(page.locator('.enemy-hud-snapshot'));
  expect((await box(returnButton)).x).toBeLessThan(hudBounds.x + hudBounds.width);
  await expect(page.locator('.enemy-settings-panel .enemy-name-line')).toContainText('1.');

  await returnButton.click();
  await expect(overview.locator('.enemy-overview__row-action')).toHaveCount(2);
});

test('多敌人右键菜单与主时间轴使用同一套外观', async ({ page }) => {
  await openProject(page, multiEnemyProject('首敌'));

  await page.locator('.enemy-overview header').click({ button: 'right' });
  const overview = page.locator('.enemy-overview-menu');
  await expect(overview).toHaveClass(/timeline-context-menu/);
  await expect(overview.getByRole('button', { name: '添加敌人', exact: true })).toHaveClass(
    /menu-item/,
  );
  const surfaceStyle = await overview.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      background: style.backgroundColor,
      borderRadius: style.borderRadius,
      font: style.font,
    };
  });

  const lane = page.locator('.enemy-life-track').first();
  const bounds = await box(lane);
  await page.mouse.click(bounds.x + bounds.width - 8, bounds.y + Math.min(8, bounds.height / 2), {
    button: 'right',
  });
  const lifecycle = page.locator('.enemy-life-menu');
  await expect(lifecycle).toHaveClass(/timeline-context-menu/);
  await expect(
    lifecycle.getByRole('button', { name: '切出' }).locator('svg.enemy-lifecycle-menu-icon'),
  ).toHaveCount(1);
  await expect(
    lifecycle
      .getByRole('button', { name: '设为主攻击目标' })
      .locator('svg.enemy-lifecycle-menu-icon'),
  ).toHaveCount(1);
  expect(
    await lifecycle.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        borderRadius: style.borderRadius,
        font: style.font,
      };
    }),
  ).toEqual(surfaceStyle);
});

test('横向滚动后监控网格与敌人同步移动，右键切出落在所点位置', async ({ page }) => {
  const project = multiEnemyProject('首敌');
  project.scenarios[0]!.battle.prepFrames = 0;
  await openProject(page, project);
  const lane = page.locator('.enemy-life-track').first();
  const avatar = lane.locator('.life-avatar');
  const grid = page.locator('.enemy-overview .monitor-grid__line').nth(1);
  await expect(avatar).toBeVisible();
  const start = (await box(avatar)).x;
  const gridStart = await grid.evaluate(line => line.getBoundingClientRect().left);
  const delta = await page.locator('.timeline-scroll').evaluate(view => {
    const start = view.scrollLeft;
    view.scrollLeft += 183;
    return view.scrollLeft - start;
  });
  expect(delta).toBeGreaterThan(0);
  await expect.poll(async () => Math.round((await box(avatar)).x - start)).toBe(-delta);
  const gridX = await grid.evaluate(line => line.getBoundingClientRect().left);
  expect(gridX - gridStart).toBeCloseTo(-delta, 0);
  const bounds = await box(lane);
  const x = bounds.x + bounds.width / 2;
  await page.mouse.click(x, bounds.y + 6, { button: 'right' });
  await page.locator('.enemy-life-menu').getByRole('button', { name: '切出', exact: true }).click();
  const marker = await box(lane.getByRole('button', { name: '切出', exact: true }));
  expect(Math.abs(marker.x + marker.width / 2 - x)).toBeLessThan(4);
});

test('敌人生命周期拖动可取消，正常提交只需一次撤销', async ({ page }) => {
  await openProject(page, multiEnemyProject('首敌'));
  const marker = page.locator('.life-avatar').first();
  await expect(marker).toBeVisible();
  const original = await marker.getAttribute('title');
  const begin = async () => {
    const rect = await box(marker);
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width / 2 + 150, rect.y + rect.height / 2, { steps: 2 });
    await expect(marker.locator('.drag-time')).toBeVisible();
  };
  await begin();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(marker.locator('.drag-time')).toHaveCount(0);
  await expect(marker).toHaveAttribute('title', original!);
  await begin();
  await page.mouse.up();
  await expect(marker).not.toHaveAttribute('title', original!);
  await page.keyboard.press('Control+z');
  await expect(marker).toHaveAttribute('title', original!);
});

test('准备区折叠时敌人标记不能拖入隐藏帧，展开后可以', async ({ page }) => {
  await openProject(page, multiEnemyProject('首敌'));
  const avatar = page.locator('.life-avatar').first();
  const dragBy = async (deltaX: number) => {
    const rect = await box(avatar);
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + deltaX, y, { steps: 2 });
    await page.mouse.up();
  };
  await dragBy(180);
  await dragBy(-300);
  await expect(avatar).toHaveAttribute('title', /0\.00s$/);

  await page.locator('.prep-collapsed-entry button').click();
  await dragBy(-100);
  await expect(avatar).toHaveAttribute('title', /-\d+\.\d{2}s$/);
});

test('删除第二敌人后，撤销会恢复它的生命周期', async ({ page }) => {
  const project = multiEnemyProject('首敌', '第二目标');
  levelEnemies(project.scenarios[0]!.level)[1]!.enemy.lifecycle = {
    spawnFrame: 0,
    presenceChanges: [],
    deathFrame: 900,
  };
  await openProject(page, project);
  const rows = page.locator('.enemy-overview__row');
  await expect(rows.first().getByRole('button', { name: '死亡', exact: true })).toHaveCount(0);
  const death = rows.nth(1).getByRole('button', { name: '死亡', exact: true });
  await expect(death).toHaveAttribute('title', /30\.00s$/);
  await rows.nth(1).locator('.life-avatar').click({ button: 'right' });
  await page.locator('.enemy-life-menu').getByRole('button', { name: '删除', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(death).toHaveAttribute('title', /30\.00s$/);
});

test('自动死亡模式下可以编辑手动死亡标记', async ({ page }) => {
  const project = multiEnemyProject('首敌');
  const scenario = project.scenarios[0]!;
  scenario.battle.enemyAutomaticDeath = true;
  firstScenarioEnemy(scenario).enemy.lifecycle = {
    spawnFrame: 0,
    presenceChanges: [],
    deathFrame: 300,
  };
  await openProject(page, project);
  const lane = page.locator('.enemy-life-track').first();
  const death = lane.getByRole('button', { name: '死亡', exact: true });
  await expect(death).toHaveAttribute('title', /10\.00s$/);
  await death.click({ button: 'right' });
  const time = page.locator('.enemy-life-menu input').first();
  await time.fill('15');
  await time.press('Tab');
  await expect(death).toHaveAttribute('title', /15\.00s$/);
});

test('点击不同敌人头像同步显示各自的属性', async ({ page }) => {
  const project = multiEnemyProject('首敌', '第二目标');
  levelEnemies(project.scenarios[0]!.level)[1]!.enemy.editable.hp = 123456;
  await openProject(page, project);
  const avatars = page.locator('.life-avatar');
  const summary = page.locator('.stats-summary');
  await expect(summary).toHaveAttribute('aria-busy', 'false');
  const hp = summary.locator('.summary-value').first();
  await expect(hp).toHaveText('100,000');
  await avatars.nth(1).click();
  await expect(hp).toHaveText('123,456');
  await avatars.first().click();
  await expect(hp).toHaveText('100,000');
});

test('方案设置可以从单敌人切换到可折叠的多敌人总览', async ({ page }) => {
  await page.goto('/timeline');
  await expect(page.locator('.enemy-status-section')).toHaveCount(3);
  await page.getByRole('button', { name: '方案设置', exact: true }).click();
  const toggle = page.getByRole('button', { name: '多敌人模式', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await page.keyboard.press('Escape');
  const section = page.locator('.enemy-status-section').first();
  await expect(section.locator('.enemy-overview')).toBeVisible();
  await section.locator('.section-toggle').click();
  await expect(section).toHaveClass(/is-collapsed/);
  await expect(section.locator('.enemy-overview')).toHaveCount(0);
});

test('第二敌人的提示、高亮和拖动排序', async ({ page }) => {
  await openProject(page, multiEnemyProject('首敌', '第二目标'));
  const rows = page.locator('.enemy-overview__row');
  const strip = rows.nth(1).locator('.enemy-overview__segment').first();
  await expect(strip).toHaveAttribute('aria-label', /第二目标/);
  await expect(strip).not.toHaveAttribute('aria-label', /主攻击目标/);
  await expect(rows.first().locator('.enemy-overview__segment').first()).toHaveAttribute(
    'aria-label',
    /主攻击目标/,
  );
  await strip.hover();
  await expect.poll(() => strip.evaluate(el => getComputedStyle(el).filter)).not.toBe('none');
  await rows
    .nth(1)
    .locator('.enemy-overview__avatar')
    .dragTo(rows.first().locator('.enemy-overview__avatar'), { targetPosition: { x: 2, y: 10 } });
  await expect(rows.first().locator('.life-avatar')).toHaveAttribute('aria-label', '第二目标');
});
