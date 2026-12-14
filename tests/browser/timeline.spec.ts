import {
  box,
  expect,
  openPerlica,
  openProject,
  perlicaProject,
  placeBasicGroup,
  startPlacement,
  test,
} from './helpers';
import { createEmptyProject } from '../../src/core/project/createProject';
import {
  createDefaultGearInstance,
  createDefaultOperatorInstance,
  createDefaultWeaponInstance,
} from '../../src/application/editor/loadoutBuildFactory';
import armor from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_body_01.generated';
import gloves from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_hand_01.generated';
import accessory from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_edc_01.generated';
import weapon from '../../src/data/equipment/generated-weapons/funnel/wpn_funnel_0001.generated';
import { tangtang } from '../../src/data/operators/tangtang.generated';
import { setTrackOperator } from '../../src/ui/timeline/interaction/timelineDocumentCommands';

function equippedPerlicaProject() {
  const project = perlicaProject();
  const track = project.scenarios[0]!.tracks[0]!;
  track.weapon = createDefaultWeaponInstance(weapon);
  track.gears = {
    armor: createDefaultGearInstance(armor, 3),
    gloves: createDefaultGearInstance(gloves, 3),
    accessory1: createDefaultGearInstance(accessory, 3),
    accessory2: createDefaultGearInstance(accessory, 3),
  };
  return project;
}

test('刷新能补存尚未写入的改名，同时保留其他标签页已经提交的新版本', async ({ page, context }) => {
  await page.goto('/timeline');
  const title = page.locator('.ts-title-text').first();
  await expect(title).toBeVisible();
  const other = await context.newPage();
  await other.goto('/timeline');
  await expect(other.locator('.ts-title-text').first()).toBeVisible();

  for (const conflict of [false, true]) {
    // 让自动保存排在一个未完成的事务后面，避免依赖刷新与磁盘写入的快慢。
    const release = await other.evaluateHandle(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('endaxis-timeline');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const store = database.transaction('projects', 'readwrite').objectStore('projects');
      let held = true;
      function read() {
        if (held) store.get('current').onsuccess = read;
      }
      read();
      return () => {
        held = false;
        database.close();
      };
    });
    const rename = async (tab: typeof page, name: string) => {
      await tab.locator('.ts-rename-icon').first().click();
      const input = tab.locator('.ts-title-wrapper input');
      await input.fill(name);
      await input.press('Enter');
      await expect(tab.locator('.ts-title-text').first()).toHaveText(name);
    };
    try {
      await rename(page, conflict ? '本页旧版本' : '未完成的改名');
      if (conflict) await rename(other, '另一页的新版本');
      await page.reload({ waitUntil: 'commit' });
    } finally {
      await release.evaluate(unlock => unlock());
    }
    await expect(title).toHaveText(conflict ? '另一页的新版本' : '未完成的改名');
  }
});

test('暴击方框保留标签并同步三态的原生勾选状态', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill'));
  await page.locator('.timeline-action-block .hit-marker:not([title=""])').first().click();
  const dialog = page.locator('.hit-damage-detail-dialog');
  const critical = dialog.getByRole('checkbox', { name: '暴击', exact: true });
  const label = dialog.locator('.el-dialog__footer').getByText('暴击', { exact: true });
  await expect(critical).toHaveJSProperty('indeterminate', true);
  await label.click();
  await expect(critical).toHaveJSProperty('checked', true);
  await critical.press('Space');
  await expect(critical).toHaveJSProperty('checked', false);
  await expect(critical).toHaveJSProperty('indeterminate', false);
  await label.click();
  await expect(critical).toHaveJSProperty('indeterminate', true);
  await expect(critical).toHaveJSProperty('checked', false);
  await expect(dialog.getByRole('checkbox', { name: '打断敌人蓄力' })).not.toBeChecked();
});

test('干员资料与天赋并排、技能独占一行且窄屏不溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 878 });
  const project = createEmptyProject({ createdWith: 'build-layout-test' });
  project.scenarios[0] = setTrackOperator(
    project.scenarios[0]!,
    0,
    createDefaultOperatorInstance(tangtang),
    'track:0',
  );
  await openProject(page, project);
  await page.locator('.track-header .loadout-adjust-button').first().click();
  const buildDialog = page.locator('.loadout-build-dialog');
  await expect(buildDialog).toBeVisible();
  const header = await buildDialog.locator('.operator-build-dialog .header').boundingBox();
  const skills = await buildDialog.locator('.operator-skills-section').boundingBox();
  const talents = await buildDialog.locator('.operator-talents-section').boundingBox();
  expect(header).not.toBeNull();
  expect(skills).not.toBeNull();
  expect(talents).not.toBeNull();
  expect(talents!.x).toBeGreaterThan(header!.x + header!.width);
  expect(skills!.y).toBeGreaterThan(header!.y + header!.height);
  await expect(buildDialog.locator('.operator-talents-section .talent-row')).toHaveCount(3);
  const body = buildDialog.locator('.el-dialog__body');
  expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 800, height: 878 });
  expect(await body.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(buildDialog.getByRole('tab', { name: '武器' })).toBeDisabled();
  await expect(buildDialog.getByRole('tab', { name: '装备' })).toBeDisabled();
});

test('鼠标可从装备卡片移入套装说明并查看术语提示', async ({ page }) => {
  await openProject(page, perlicaProject());
  await page.locator('.track-header .gear-slot').first().click();
  const dialog = page.locator('.gear-selector-dialog');
  await dialog.getByRole('textbox').fill('落潮轻甲');
  await dialog.getByText('落潮轻甲', { exact: true }).hover();
  const preview = page.locator('.equipment-selection-preview-popper:visible');
  await preview.getByText('法术附着', { exact: true }).hover();
  await expect(preview.locator('.game-rich-text-tooltip-title')).toHaveText('法术附着');
});

test('状态调整窗口在常见桌面高度下容纳四件装备与套装说明', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 878 });
  await openProject(page, equippedPerlicaProject());
  await page.locator('.track-header .loadout-adjust-button').first().click();
  const buildDialog = page.locator('.loadout-build-dialog');
  await buildDialog.getByRole('tab', { name: '装备' }).click();
  await expect(buildDialog.locator('.gear-slot-card')).toHaveCount(4);
  await expect(buildDialog.locator('.gear-set-bonus-panel')).toBeVisible();
  const firstGearCard = buildDialog.locator('.gear-slot-card').first();
  const refine = (await firstGearCard.locator('.refine-row').boundingBox())!;
  const edit = (await firstGearCard.locator('.slot-actions').boundingBox())!;
  expect(Math.abs(refine.y + refine.height / 2 - edit.y - edit.height / 2)).toBeLessThan(6);
  const body = buildDialog.locator('.el-dialog__body');
  expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  const dialogHeight = (await buildDialog.boundingBox())!.height;
  await buildDialog.getByRole('tab', { name: '干员' }).click();
  expect(Math.abs((await buildDialog.boundingBox())!.height - dialogHeight)).toBeLessThan(40);
  await buildDialog.getByRole('tab', { name: '武器' }).click();
  expect(Math.abs((await buildDialog.boundingBox())!.height - dialogHeight)).toBeLessThan(40);
  await buildDialog.getByRole('tab', { name: '装备' }).click();
  await page.setViewportSize({ width: 1440, height: 650 });
  expect(await body.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await body.evaluate(el => {
    el.scrollTop = el.scrollHeight;
  });
  await buildDialog.getByRole('tab', { name: '干员' }).click();
  await expect(buildDialog.locator('.loadout-build-content--operator')).toBeVisible();
  expect(await body.evaluate(el => el.scrollTop)).toBe(0);
});

test('轨道上的状态按钮打开对应干员', async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(
    project.scenarios[0]!,
    1,
    createDefaultOperatorInstance(tangtang),
    'tangtang-track',
  );
  await openProject(page, project);
  const header = page.locator('.track-header').first();
  await expect(header.locator('.initial-gauge-button')).toHaveText(/0\/\d+/);
  await expect(header.locator('.initial-gauge-button')).toHaveAttribute('title', /0\/\d+/);
  await header.locator('.initial-gauge-button').click();
  const popover = page.locator('.ea-compact-number-popover--energy:visible');
  await expect(popover.locator('.ea-compact-number-popover__unit')).toHaveText(/\/\d+/);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  // The widest common display must leave a gap before the action buttons.
  await header.locator('.initial-gauge-value').evaluate(element => {
    element.textContent = '100';
  });
  await header.locator('.initial-gauge-max').evaluate(element => {
    element.textContent = '/100';
  });
  const gauge = await box(header.locator('.initial-gauge-button'));
  const actions = await box(header.locator('.track-header-actions'));
  const avatar = await box(header.locator('.avatar-trigger'));
  const adjust = await box(header.locator('.loadout-adjust-button'));
  const gearRow = await box(header.locator('.loadout-row'));
  expect(actions.x - (gauge.x + gauge.width)).toBeGreaterThanOrEqual(8);
  expect(Math.abs(actions.y - gauge.y)).toBeLessThan(2);
  expect(actions.y + actions.height).toBeLessThan(avatar.y);
  expect(adjust.x).toBeGreaterThan(avatar.x + avatar.width);
  expect(adjust.y).toBeGreaterThan(avatar.y);
  expect(adjust.y + adjust.height).toBeLessThan(gearRow.y);
  await page.locator('.track-header .loadout-adjust-button').nth(1).click();
  await expect(page.locator('.loadout-build-dialog .el-dialog__title')).toContainText('汤汤');
});

test.describe('移动端原有养成入口', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    hasTouch: true,
    viewport: { width: 740, height: 900 },
  });

  test('干员状态按钮仍能打开独立编辑窗口', async ({ page }) => {
    await openProject(page, perlicaProject());
    await expect(page.locator('.mobile-viewer-root')).toBeVisible();
    await page.locator('.mobile-avatar-btn').first().click();
    await page.locator('.loadout-quick-actions').getByRole('button', { name: '干员' }).click();
    await expect(page.locator('.armory-dialog')).toBeVisible();
    await expect(page.locator('.loadout-build-dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.armory-dialog')).not.toBeVisible();
  });
});

test('桌面项目菜单集中加载、接收、导出与重置，并与显示菜单互斥', async ({ page }) => {
  await page.goto('/timeline');
  const projectButton = page.getByRole('button', { name: '文件', exact: true });
  const displayButton = page.getByRole('button', { name: '显示', exact: true });
  const projectPanel = page.locator('.header-project-panel');

  await projectButton.click();
  await expect(projectPanel.locator('.header-project-action')).toHaveCount(4);
  await displayButton.click();
  await expect(projectPanel).not.toBeVisible();
  await expect(page.locator('.timeline-display-menu')).toBeVisible();

  await projectButton.click();
  await projectPanel.getByRole('button', { name: '导出', exact: true }).click();
  await expect(projectPanel).not.toBeVisible();
  await expect(page.locator('.export-dialog-shell')).toBeVisible();
});

test('方案设置位于重命名按钮左侧，长方案名不会推移设置按钮和页签', async ({ page }) => {
  await page.goto('/timeline');
  const settings = page.getByRole('button', { name: '方案设置', exact: true });
  const tab = page.locator('.ts-tab-item').first();
  const beforeSettings = await box(settings);
  const beforeTab = await box(tab);
  expect(beforeSettings.x + beforeSettings.width).toBeLessThan(
    (await box(page.getByRole('button', { name: '重命名当前方案', exact: true }))).x,
  );
  expect(beforeSettings.x + beforeSettings.width).toBeLessThan(
    (await box(page.locator('.ts-title-wrapper'))).x,
  );
  await settings.click();
  const panel = page.locator('.header-scenario-settings-panel');
  await expect(panel.getByRole('button', { name: '多敌人模式', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await expect(panel).not.toBeVisible();
  await expect(page.locator('.header-tools-panel')).not.toContainText('方案设置');

  await page.getByRole('button', { name: '重命名当前方案', exact: true }).click();
  const name = '这是一个很长很长的方案名称用于检查布局';
  await page.locator('.ts-title-wrapper input').fill(name);
  await page.locator('.ts-title-wrapper input').press('Enter');
  await expect(page.locator('.ts-title-wrapper')).toHaveAttribute('title', name);
  expect((await box(settings)).x).toBeCloseTo(beforeSettings.x, 0);
  expect((await box(tab)).x).toBeCloseTo(beforeTab.x, 0);
});

test('展开战前准备区后仍能显示并放置技能', async ({ page }) => {
  await openPerlica(page);
  await page.locator('.prep-collapsed-entry button').click();
  await expect(page.locator('.timeline-surface')).not.toHaveClass(/is-history-collapsed/);
  await expect(page.locator('.prep-expanded-collapse button')).toBeVisible();
  const prepWidth = await page
    .locator('.track-lane .prep-zone')
    .first()
    .evaluate(element => element.getBoundingClientRect().width);
  expect(prepWidth).toBeGreaterThan(50);

  await startPlacement(page);
  const lane = await box(page.locator('.track-lane').first());
  await page.mouse.move(lane.x + Math.min(70, prepWidth / 2), lane.y + 25, { steps: 3 });
  await expect
    .poll(async () => (await box(page.locator('#custom-drag-ghost'))).x)
    .toBeLessThan(lane.x + prepWidth);
  await page.mouse.up();
  await expect(page.locator('.timeline-action-block')).toHaveCount(4);
  const firstBlock = await box(page.locator('.timeline-action-block').first());
  expect(firstBlock.x).toBeLessThan(lane.x + prepWidth);
});

test('准备时长为零或极短时，时轴原点没有遮挡控件', async ({ page }) => {
  await page.goto('/timeline');
  const prepButton = page.locator('.prep-tool-button');
  const setPrepFrames = async (frames: number) => {
    await prepButton.click();
    await page.locator('.prep-popover input').fill(String(frames));
    await page.locator('.prep-popover input').press('Enter');
  };
  await setPrepFrames(0);
  await expect(page.locator('.prep-collapsed-entry, .prep-expanded-collapse')).toHaveCount(0);
  await expect(page.locator('.axis-boundary--prep')).toHaveCount(0);
  await expect(prepButton).toContainText('0f');
  await expect(prepButton).toBeInViewport({ ratio: 1 });
  expect(
    await page
      .locator('.track-lane')
      .first()
      .evaluate(element => getComputedStyle(element).clipPath),
  ).toBe('none');
  expect(
    await page.locator('.operation-layer').evaluate(element => getComputedStyle(element).clipPath),
  ).toBe('none');

  await setPrepFrames(5);
  await expect(prepButton).toContainText('5f');
  await expect(page.locator('.prep-collapsed-entry, .prep-expanded-collapse')).toHaveCount(0);
  await expect(page.locator('.timeline-surface')).not.toHaveClass(/is-history-collapsed/);
  await expect(page.locator('.timeline-surface')).toHaveClass(/is-compact-prep/);
  await expect(page.locator('.axis-boundary--prep')).toHaveCount(0);
  const shortPrep = page.locator('.track-lane .prep-zone').first();
  await expect(shortPrep).toBeVisible();
  expect(
    await shortPrep.evaluate(element => element.getBoundingClientRect().width),
  ).toBeGreaterThan(0);
  await expect(page.locator('.track-lane .battle-start-line').first()).toBeVisible();
  await expect(prepButton).toBeInViewport({ ratio: 1 });

  await setPrepFrames(10);
  await expect(page.locator('.prep-collapsed-entry, .prep-expanded-collapse')).toHaveCount(0);
  await expect(shortPrep).toBeVisible();
  await setPrepFrames(11);
  await page.locator('.prep-expanded-collapse button').click();
  await expect(page.locator('.timeline-surface')).toHaveClass(/is-history-collapsed/);
  await page.locator('.prep-collapsed-entry button').click();
  await expect(page.locator('.timeline-surface')).not.toHaveClass(/is-history-collapsed/);

  await prepButton.click();
  const popover = page.locator('.prep-popover');
  await expect(popover).toBeVisible();
  expect((await box(popover)).width).toBeLessThan(130);
  await popover.locator('input').fill('150');
  await popover.locator('input').press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(prepButton).toContainText('11f');

  await setPrepFrames(150);
  await expect(page.locator('.prep-expanded-collapse button')).toBeVisible();
  await prepButton.click();
  await popover.locator('input').fill('151');
  await page
    .locator('.track-lane')
    .first()
    .click({ position: { x: 200, y: 25 } });
  await expect(prepButton).toContainText('151f');
  const width = await page
    .locator('.track-lane .prep-zone')
    .first()
    .evaluate(element => element.getBoundingClientRect().width);
  expect(width).toBeGreaterThan(50);
});

test('拖入连续组后确认插入，并能撤销加入操作', async ({ page }) => {
  await openPerlica(page, perlicaProject('basicAttack', 135));
  const first = await box(page.locator('.timeline-action-block').nth(0));
  const second = await box(page.locator('.timeline-action-block').nth(1));
  await startPlacement(page, page.locator('.skill-card').nth(1));
  await page.mouse.move((first.x + second.x) / 2 + 10, first.y + 25, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('.timeline-action-context-menu')).toHaveCount(0);
  await page.getByRole('button', { name: '加入连续组', exact: true }).click();
  await expect(page.locator('.timeline-action-block')).toHaveCount(5);
  await expect(page.locator('.group-select-hitbox')).toHaveAttribute('aria-label', '连续 · 5');
  await page.mouse.click(100, 500);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('.timeline-action-block')).toHaveCount(5);
  await expect(page.locator('.group-select-hitbox')).toHaveAttribute('aria-label', '连续 · 4');
});

test('技能库整组和单段放置、取消及横向滚动', async ({ page, browserName }) => {
  await openPerlica(page);
  await placeBasicGroup(page);

  await startPlacement(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);

  await startPlacement(page);
  await page.mouse.up();
  await page.mouse.click(100, 200, { button: 'right' });
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
  await expect(page.locator('.timeline-action-block')).toHaveCount(4);

  await startPlacement(page, page.locator('.attack-segment-chip[aria-disabled="false"]').first());
  const lane = await box(page.locator('.track-lane').first());
  await page.mouse.move(lane.x + 400, lane.y + 25, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator('.timeline-action-block')).toHaveCount(5);
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);

  const scrollbar = await box(page.locator('.timeline-horizontal-scrollbar'));
  // 避开 Windows 原生滚动条左侧箭头和滑块边缘，避免命中区域随系统缩放抖动。
  await page.mouse.move(scrollbar.x + 50, scrollbar.y + 7);
  if (browserName === 'webkit') {
    // 无头 WebKit 不显示可拖的原生滑块，仍验证滚动槽的真实横向输入与同步。
    await page.mouse.wheel(200, 0);
  } else {
    await page.mouse.down();
    await page.mouse.move(scrollbar.x + 210, scrollbar.y + 7, { steps: 3 });
    await page.mouse.up();
  }
  await expect
    .poll(() => page.locator('.timeline-scroll').evaluate(el => el.scrollLeft))
    .toBeGreaterThan(0);
});

for (const [menuName, cancel] of [
  ['更多', false],
  ['显示', true],
] as const) {
  test(`${menuName}打开时可拖动技能，${cancel ? '取消会还原位置' : '松手后位置固定'}`, async ({
    page,
  }) => {
    await openProject(page, perlicaProject('battleSkill', 135));
    const block = page.locator('.timeline-action-block');
    const before = await box(block);
    await page.getByRole('button', { name: menuName, exact: true }).click();
    await expect(
      page.locator(menuName === '更多' ? '.header-tools-panel' : '.timeline-display-menu'),
    ).toBeVisible();
    await page.mouse.move(before.x + 10, before.y + 25);
    await page.mouse.down();
    await page.mouse.move(before.x + 110, before.y + 25, { steps: 3 });
    await expect(block).toHaveClass(/is-moving/);
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(block).not.toHaveClass(/is-moving/);
    const dropped = await box(block);
    if (cancel) expect(dropped.x).toBeCloseTo(before.x, 0);
    else expect(dropped.x).toBeGreaterThan(before.x + 50);
    await page.mouse.move(dropped.x + 180, dropped.y + 25);
    expect((await box(block)).x).toBeCloseTo(dropped.x, 0);
  });
}

test('普通方案单个技能块与轨道空白处共用标记菜单，已有标记只显示选区操作', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 60));
  const lane = page.locator('.track-lane').first();
  await expect(page.locator('#boot-loader')).toHaveCount(0);
  const bounds = await box(lane);
  const group = page.getByRole('group', { name: '轨道操作' });
  await page.mouse.click(bounds.x + 430, bounds.y + bounds.height - 8, { button: 'right' });
  const receiveHit = group.getByRole('menuitem', { name: '在此时受击', exact: true });
  await expect(receiveHit).toBeVisible();
  const labels = await group.getByRole('menuitem').allTextContents();
  await page.locator('.timeline-action-block').first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '锁定位置' })).toBeVisible();
  await expect(receiveHit).toBeVisible();
  expect(await group.getByRole('menuitem').allTextContents()).toEqual(labels);
  await receiveHit.click();
  const marker = page.locator('.track-lane .receive-hit-marker').first();
  await expect(marker).toBeVisible();
  await marker.click({ button: 'right' });
  await expect(group).toHaveCount(0);
  await page.getByRole('menuitem', { name: /删除/ }).click();
  await expect(marker).toHaveCount(0);
});
