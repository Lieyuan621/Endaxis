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
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import {
  createDefaultGearInstance,
  createDefaultOperatorInstance,
  createDefaultWeaponInstance,
} from '../../src/application/editor/loadoutBuildFactory';
import armor from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_body_01.generated';
import gloves from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_hand_01.generated';
import accessory from '../../src/data/equipment/generated/suit_atb01/item_equip_t4_suit_atb01_edc_01.generated';
import weapon from '../../src/data/equipment/generated-weapons/funnel/wpn_funnel_0001.generated';
import { endministrator } from '../../src/data/operators/endministrator.generated';
import { arclight } from '../../src/data/operators/arclight.generated';
import { tangtang } from '../../src/data/operators/tangtang.generated';
import { setTrackOperator } from '../../src/application/editor/trackCommands';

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
  const breakdown = await dialog.locator('.ea-detail-breakdown').elementHandle();
  const attack = dialog.locator('.expandable-row').first();
  await attack.click();
  await expect(attack.locator('.expand-icon')).toHaveClass(/is-open/);
  await label.click();
  await expect(critical).toHaveJSProperty('checked', true);
  await expect(dialog.locator('.damage-label')).toHaveText('强制暴击伤害');
  expect(await breakdown.evaluate(node => node.isConnected)).toBe(true);
  await expect(attack.locator('.expand-icon')).toHaveClass(/is-open/);
  await critical.press('Space');
  await expect(critical).toHaveJSProperty('checked', false);
  await expect(critical).toHaveJSProperty('indeterminate', false);
  await expect(dialog.locator('.damage-label')).toHaveText('强制非暴击伤害');
  await label.click();
  await expect(critical).toHaveJSProperty('indeterminate', true);
  await expect(critical).toHaveJSProperty('checked', false);
  await expect(dialog.locator('.damage-label')).toHaveText('期望伤害');
  expect(await breakdown.evaluate(node => node.isConnected)).toBe(true);
  await expect(dialog.getByRole('checkbox', { name: '打断敌人蓄力' })).not.toBeChecked();
});

test('干员资料与天赋并排、技能独占一行且窄屏不溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 878 });
  const project = createEmptyProject({ createdWith: 'build-layout-test' });
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 0, {
    operator: createDefaultOperatorInstance(tangtang),
    id: 'track:0',
  });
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
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 1, {
    operator: createDefaultOperatorInstance(tangtang),
    id: 'tangtang-track',
  });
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

test.describe('移动端操作', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    hasTouch: true,
    viewport: { width: 740, height: 900 },
  });

  test('窄屏导入长名称项目后可立即使用方案工具栏', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/timeline');
    const project = perlicaProject();
    project.scenarios[0]!.name = '佩丽卡与管理员双人队连携爆发第一轮';
    await page.locator('input.project-file-input').setInputFiles({
      name: 'project.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
    await page.getByRole('radio', { name: '完整覆盖' }).click();
    await page.getByRole('button', { name: '确认完整覆盖' }).click();
    const notice = await box(page.locator('.el-message').filter({ hasText: /已打开项目/ }));
    const top = await box(page.locator('.mobile-topbar'));
    const nav = await box(page.getByRole('navigation', { name: '应用导航' }));
    expect(notice.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(notice.y + notice.height).toBeLessThanOrEqual(nav.y);
    await page.locator('.mobile-more-trigger').tap({ timeout: 900 });
    await expect(page.locator('.mobile-more-panel')).toBeVisible();
  });

  test('窄屏复制方案后可立即展开方案列表', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/timeline');
    await page.getByRole('button', { name: '复制当前方案' }).tap();
    const select = page.locator('.mobile-scenario-select');
    await expect(select).toContainText('副本');
    await expect(page.getByText('方案已复制', { exact: true })).toBeVisible();
    await select.tap({ timeout: 900 });
    await expect(page.getByRole('option', { name: /副本/ })).toBeVisible();
  });

  test('取消重命名后，下次打开时仍选中已保存的方案名', async ({ page }) => {
    const project = perlicaProject();
    await openProject(page, project);
    const rename = page.getByRole('button', { name: '重命名当前方案' });
    const input = page.locator('input.mobile-rename');
    await rename.click();
    await input.fill('未提交的名字');
    await input.press('Escape');
    await rename.click();
    await expect(input).toHaveValue(project.scenarios[0]!.name);
    await expect(input).toBeFocused();
    await input.fill('新方案');
    await input.press('Enter');
    await expect(page.locator('.mobile-scenario-select')).toContainText('新方案');
  });

  for (const [skill, theme] of [
    ['comboSkill', 'dark'],
    ['ultimate', 'light'],
  ] as const) {
    test(`${skill} 冷却条在手机和桌面的线色、文字色和透明度一致`, async ({ page }) => {
      await page.addInitScript(
        value => localStorage.setItem('endaxis:appearance:v1', value),
        theme,
      );
      await openProject(page, perlicaProject(skill, 90));
      const mobile = page.locator('.mobile-duration-bar.is-cooldown');
      await expect(mobile).toBeVisible();
      const line = await mobile
        .locator('.mobile-duration-bar__line')
        .evaluate(el => getComputedStyle(el).backgroundColor);
      const text = await mobile
        .locator('.mobile-duration-bar__text')
        .evaluate(el => getComputedStyle(el).color);
      const opacity = await mobile.evaluate(el => getComputedStyle(el).opacity);
      await page.setViewportSize({ width: 1440, height: 960 });
      const desktop = page.locator('.cooldown-timeline-bar');
      await expect(desktop).toHaveCSS('background-color', line);
      await expect(desktop.locator('.duration-bar__duration')).toHaveCSS('color', text);
      await expect(desktop).toHaveCSS('opacity', opacity);
    });
  }

  test('窄屏长按最右轨道时，冻屏时长在时间栏内避开整秒刻度', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
    // 让冻屏中点落在第 1 秒的刻度文字上。
    const project = perlicaProject('comboSkill', 22);
    const tracks = project.scenarios[0]!.tracks;
    [tracks[0], tracks[3]] = [tracks[3]!, tracks[0]!];
    await openProject(page, project);
    const skill = page.locator('.mobile-track-col').last().locator('.mobile-action-block');
    const segment = skill.locator('.time-dilation-segment');
    await expect(segment).toBeVisible();
    expect(await segment.evaluate(el => getComputedStyle(el, '::after').animationName)).not.toBe(
      'none',
    );
    const rail = await box(page.locator('.mobile-time-rail'));
    const duration = page.locator('.mobile-freeze-band span');
    await skill.hover();
    await page.mouse.down();
    const label = await box(duration);
    const tick = await box(page.locator('.mobile-time-label').nth(1));
    expect(label.y + label.height <= tick.y || label.y >= tick.y + tick.height).toBe(true);
    await expect(duration).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.mouse.up();
    expect(label.x).toBeGreaterThanOrEqual(rail.x);
    expect(label.x + label.width).toBeLessThanOrEqual(rail.x + rail.width);
    await expect(duration).toBeHidden();
  });

  test('窄屏更多菜单切换键位、语言与主题，显示开关不影响冷却分类', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openProject(page, perlicaProject('comboSkill'));
    const cooldown = page.locator('.mobile-duration-bar.is-cooldown');
    await expect(cooldown).toBeVisible();
    await page.locator('.mobile-more-trigger').tap();
    const menu = page.locator('.mobile-more-panel');
    await menu.getByRole('button', { name: '持续时间' }).tap();
    await expect(cooldown).toBeHidden();
    await menu.getByRole('button', { name: '持续时间' }).tap();
    await expect(cooldown).toBeVisible();
    await menu.getByRole('button', { name: '手柄' }).tap();
    await menu.getByRole('button', { name: '浅色' }).tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(cooldown).toHaveCSS('color', 'rgb(118, 84, 17)');
    await menu.getByRole('button', { name: 'EN', exact: true }).tap();
    await expect(menu.getByRole('button', { name: 'Gamepad' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const clipped = await menu
      .locator('.header-more-check-row span')
      .evaluateAll(labels =>
        labels.filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent),
      );
    expect(clipped).toEqual([]);
    await menu.getByRole('button', { name: 'Paste code' }).tap();
    await expect(menu).toBeHidden();
    await expect(page.getByText('Paste the data code', { exact: false })).toBeVisible();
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

test('完整覆盖时，即使方案 ID 相同也不沿用上一个项目的滚动位置', async ({ page }) => {
  const project = perlicaProject();
  await openProject(page, project);
  const timeline = page.locator('.timeline-scroll');
  await timeline.evaluate(el => (el.scrollLeft = 430));
  expect(await timeline.evaluate(el => el.scrollLeft)).toBeGreaterThan(300);
  project.scenarios[0]!.name = '来自文件的方案';
  await page.locator('input.project-file-input').setInputFiles({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.getByRole('radio', { name: '完整覆盖' }).click();
  await page.getByRole('button', { name: '确认完整覆盖' }).click();
  await expect(page.locator('.ts-title-wrapper')).toHaveAttribute('title', '来自文件的方案');
  await expect(timeline).toHaveJSProperty('scrollLeft', 0, { timeout: 1100 });
});

test('桌面文件菜单包含截图导入等五项操作，并与显示菜单互斥', async ({ page }) => {
  await page.goto('/timeline');
  const projectButton = page.getByRole('button', { name: '文件', exact: true });
  const displayButton = page.getByRole('button', { name: '显示', exact: true });
  const projectPanel = page.locator('.header-project-panel');

  await projectButton.click();
  await expect(projectPanel.getByRole('button')).toHaveText([
    '导入文件',
    '接收',
    '从结算截图导入',
    '导出',
    '重置',
  ]);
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

test('已有连线的点击区不遮挡同一端口的下一次拖动', async ({ page }) => {
  const project = perlicaProject('basicAttack');
  const scenario = project.scenarios[0]!;
  const [source, first, second] = scenario.tracks[0]!.skillCasts;
  scenario.connections.push({
    id: 'existing',
    consumption: false,
    from: { kind: 'skillCast', skillCastId: source!.id, port: 'bottom' },
    to: { kind: 'skillCast', skillCastId: first!.id, port: 'bottom' },
  });
  await openProject(page, project);
  const lines = page.locator('.connection-hit-area');
  await expect(lines).toHaveCount(1);
  await page.keyboard.press('Alt+L');
  const cast = (id: string) => page.locator(`[data-timeline-action-id="${id}"]`);
  await cast(source!.id).hover();
  await cast(source!.id).locator('.connection-port--bottom').hover();
  await page.mouse.down();
  const target = await box(cast(second!.id));
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect(lines).toHaveCount(2);
});

test('拖动终结技跨过其他干员的普攻命中时，冻屏遮罩持续跟随且不重建', async ({ page }) => {
  const project = perlicaProject('ultimate', 12);
  const scenario = project.scenarios[0]!;
  scenario.tracks[0]!.initialState = { ultimateEnergy: 80, maxUltimateEnergyOverride: 80 };
  scenario.tracks[1] = createTestTrack('track-2', endministrator.slug);
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator: endministrator,
    skillGroupKey: 'basicAttack',
    startFrame: 0,
    ids: { allocate: () => crypto.randomUUID() },
  }).scenario;
  await openProject(page, project);

  const ultimate = page.locator('.timeline-action-block[data-operation-type="ultimate"]');
  const band = page.locator('.time-dilation-band');
  const gauge = page.locator('.track-lane').first().locator('.full-gauge-line').first();
  const fullEnd = async () => Number(await gauge.getAttribute('x2'));
  const before = await box(ultimate);
  await page.mouse.move(before.x + 20, before.y + 25);
  const original = await band.elementHandle();
  const start = await fullEnd();
  await page.mouse.down();
  await page.mouse.move(before.x + 220, before.y + 25, { steps: 4 });
  // 等到新的模拟结果实际发布，避免只检查到指针移动时的临时预览。
  await expect.poll(fullEnd).toBeCloseTo(start + 200, 0);
  expect((await box(band)).x).toBeCloseTo((await box(ultimate)).x, 0);
  await page.mouse.up();
  await expect(ultimate).not.toHaveClass(/is-moving/);
  expect(await original.evaluate(node => node.isConnected)).toBe(true);
});

test('从左侧拖近另一条轨道的终结技，贴边、拖开和跨过后均保留完整冻屏', async ({ page }) => {
  const project = perlicaProject('ultimate', 300);
  const scenario = project.scenarios[0]!;
  scenario.tracks[1] = createTestTrack('track-2', arclight.slug);
  for (const track of scenario.tracks) {
    if (track) track.initialState = { ultimateEnergy: 100, maxUltimateEnergyOverride: 100 };
  }
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator: arclight,
    skillGroupKey: 'ultimate',
    startFrame: 150,
    ids: { allocate: () => crypto.randomUUID() },
  }).scenario;
  await openProject(page, project);
  const casts = page.locator('.timeline-action-block[data-operation-type="ultimate"]');
  const moving = casts.nth(1);
  const band = page.locator('.time-dilation-band');
  const fixed = await box(casts.first());
  const start = await box(moving);
  const px = (fixed.x - start.x) / 150;
  const point = (frame: number) => page.mouse.move(start.x + 15 + (frame - 150) * px, start.y + 25);
  await point(150);
  await expect(band).toHaveText('1.87s');
  async function expectAt(frame: number) {
    await expect
      .poll(async () => Math.round(((await box(moving)).x - start.x) / px) + 150)
      .toBe(frame);
    await expect(band).toHaveText('1.87s');
    expect(Math.round((await box(band)).width / px)).toBe(56);
  }
  await page.mouse.down();
  await point(270);
  await expectAt(244);
  await page.mouse.up();
  await expect(moving).not.toHaveClass(/is-moving/);
  await expectAt(244);
  // 第二次从贴边位置按下，指针仍在技能内。
  await point(244);
  await page.mouse.down();
  await point(210);
  await expectAt(210);
  await point(310);
  await expectAt(353);
  await page.mouse.up();
  await expect(moving).not.toHaveClass(/is-moving/);
  await expectAt(353);
  await page.keyboard.press('Control+z');
  await expectAt(244);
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

  const firstAttack = page
    .locator('.attack-segment-row')
    .first()
    .getByRole('button', { name: /^A1\b/, disabled: false });
  await startPlacement(page, firstAttack);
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

test('删除锁定技能只提示位置已锁定', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 60));
  const block = page.locator('.timeline-action-block').first();
  await block.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '锁定位置' }).click();
  await page.keyboard.press('Delete');
  await expect(page.getByText('该动作已锁定位置', { exact: true })).toBeVisible();
  await expect(page.getByText('已删除', { exact: true })).toHaveCount(0);
  await expect(block).toBeVisible();
});

test('只有空白轨道显示轨道操作，技能块和已有标记只显示选区操作', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 60));
  const lane = page.locator('.track-lane').first();
  await expect(page.locator('#boot-loader')).toHaveCount(0);
  const bounds = await box(lane);
  const group = page.getByRole('group', { name: '轨道操作' });
  await page.locator('.timeline-action-block').first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '锁定位置' })).toBeVisible();
  await expect(group).toHaveCount(0);
  await page.mouse.click(bounds.x + 430, bounds.y + bounds.height - 8, { button: 'right' });
  await group.getByRole('menuitem', { name: '在此时受击', exact: true }).click();
  const marker = page.locator('.track-lane .receive-hit-marker').first();
  await expect(marker).toBeVisible();
  await marker.click({ button: 'right' });
  await expect(group).toHaveCount(0);
  await page.getByRole('menuitem', { name: /删除/ }).click();
  await expect(marker).toHaveCount(0);
});

test('短窗口右侧的轨道菜单允许滚动并向左展开切换干员选项', async ({ page }) => {
  await page.setViewportSize({ width: 1050, height: 400 });
  await openProject(page, perlicaProject('battleSkill', 60));
  const lane = page.locator('.track-lane').first();
  const bounds = await box(lane);
  const viewport = await box(page.locator('.timeline-scroll'));
  await page.mouse.click(viewport.x + viewport.width - 12, bounds.y + 12, { button: 'right' });
  const menu = page.locator('.marker-context-menu');
  const trigger = menu.locator('.has-submenu');
  await trigger.hover();
  const submenu = trigger.locator('.submenu-list');
  await expect(submenu).toBeVisible();
  const child = await box(submenu);
  const parent = await box(menu);
  expect(child.x).toBeGreaterThanOrEqual(0);
  expect(child.x).toBeLessThan(parent.x);
  expect(parent.y + parent.height).toBeLessThanOrEqual(400);
  await submenu.getByRole('menuitem').first().hover();
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});
