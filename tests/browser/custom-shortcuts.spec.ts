import type { Locator, Page } from '@playwright/test';
import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { si } from '../../src/data/operators/si.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

async function openShortcuts(page: Page) {
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByRole('button', { name: '快捷键', exact: true }).click();
  const dialog = page.locator('.timeline-shortcuts-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

function binding(dialog: Locator, action: string, slot = 0) {
  return dialog.locator(`[data-shortcut="${action}"][data-slot="${slot}"]`);
}

async function closeShortcuts(dialog: Locator, name: '保存' | '取消') {
  await dialog.getByRole('button', { name, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('战技主备键刷新后仍能轮换分段，旧键失效', async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(si),
  });
  await openProject(page, project);
  const dialog = await openShortcuts(page);
  await binding(dialog, 'battleSkill').click();
  await page.keyboard.press('w');
  await binding(dialog, 'battleSkill', 1).click();
  await page.keyboard.press('Shift+q');
  await closeShortcuts(dialog, '保存');

  await page.reload();
  await expect(page.locator('#boot-loader')).toHaveCount(0);
  const lane = page.locator('.track-lane').nth(1);
  const ghost = page.locator('#custom-drag-ghost');
  const { x, y } = await box(lane);
  await page.mouse.move(x + 200, y + 50);
  await page.keyboard.press('F2');
  await page.keyboard.press('2');
  await page.keyboard.press('q');
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press('w');
  await expect(ghost).toHaveText('战技 1');
  await page.keyboard.press('Shift+q');
  await expect(ghost).toHaveText('战技 2');
  await page.mouse.click(x + 200, y + 50);
  await expect(lane.locator('.timeline-action-block .action-label')).toHaveText(['战技 2']);
});

test('取消交换保留原键，确认交换后新的普攻键从整组开始倒序选段', async ({ page }) => {
  await openProject(page, perlicaProject());
  const dialog = await openShortcuts(page);
  const attack = binding(dialog, 'basicAttack');
  const battle = binding(dialog, 'battleSkill');
  await battle.click();
  await page.keyboard.press('1');
  await dialog.getByRole('button', { name: '取消交换', exact: true }).click();
  await expect(attack).toHaveText('1');
  await expect(battle).toHaveText('2');
  await battle.click();
  await page.keyboard.press('1');
  await dialog.getByRole('button', { name: '交换按键', exact: true }).click();
  await expect(attack).toHaveText('2');
  await expect(battle).toHaveText('1');
  await closeShortcuts(dialog, '保存');
  await page.keyboard.press('F1');
  await page.keyboard.press('1');
  await expect(page.locator('#custom-drag-ghost')).toHaveText('战技');
  for (const label of ['普攻', '重击', 'A3', 'A2', 'A1', '普攻']) {
    await page.keyboard.press('2');
    await expect(page.locator('#custom-drag-ghost')).toHaveText(label);
  }
});

test('修改删除主键并清空备用键，按住不重复删除且可撤销', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 60));
  const dialog = await openShortcuts(page);
  await dialog.getByRole('tab', { name: '编辑与工具' }).click();
  await binding(dialog, 'delete').click();
  await page.keyboard.press('x');
  await dialog.locator('[data-clear-shortcut="delete"][data-slot="1"]').click();
  await closeShortcuts(dialog, '保存');

  const block = page.locator('.timeline-action-block');
  await block.click();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await expect(block).toHaveCount(1);
  await page.keyboard.down('x');
  await expect(block).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(block).toHaveCount(1);
  await block.click();
  await page.keyboard.down('x');
  await page.keyboard.up('x');
  await expect(block).toHaveCount(1);
  await page.keyboard.press('x');
  await expect(block).toHaveCount(0);
});

test('Esc 仅结束录入，固定快捷键不可占用，取消设置不应用草稿', async ({ page }) => {
  await openProject(page, perlicaProject());
  const dialog = await openShortcuts(page);
  const battle = binding(dialog, 'battleSkill');
  await battle.click();
  await page.keyboard.press('Escape');
  await expect(battle).toHaveText('2');
  await battle.click();
  await page.keyboard.press('Control+c');
  await expect(dialog.locator('.shortcut-feedback')).toContainText(
    /保留|固定|占用|不可|不能|系统|冲突/,
  );
  await expect(dialog.getByRole('button', { name: '交换按键', exact: true })).toHaveCount(0);
  await binding(dialog, 'comboSkill').click();
  await page.keyboard.press('e');
  await closeShortcuts(dialog, '取消');
  await page.keyboard.press('F1');
  await page.keyboard.press('e');
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
  await page.keyboard.press('2');
  await expect(page.locator('#custom-drag-ghost')).toHaveText('战技');
});

test('连线右键菜单和提示使用新删除键，编辑数值时数字和退格不触发排轴操作', async ({ page }) => {
  const project = perlicaProject('basicAttack', 60);
  const scenario = project.scenarios[0]!;
  const casts = scenario.tracks[0]!.skillCasts;
  scenario.connections.push({
    id: 'custom-delete',
    consumption: false,
    from: { kind: 'skillCast', skillCastId: casts[0]!.id, port: 'bottom' },
    to: { kind: 'skillCast', skillCastId: casts[2]!.id, port: 'bottom' },
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      'endaxis:timeline-shortcuts:v1',
      JSON.stringify({ delete: ['X', 'Shift+Q'] }),
    );
  });
  await openProject(page, project);
  const line = page.locator('.connection-hit-area');
  await expect(line.locator('title')).toContainText('X / Shift + Q');
  const point = await line.evaluate((element: SVGPathElement) => {
    const middle = element
      .getPointAtLength(element.getTotalLength() / 2)
      .matrixTransform(element.getScreenCTM()!);
    return { x: middle.x, y: middle.y };
  });
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await expect(page.locator('.timeline-context-menu kbd')).toHaveText('X / Shift + Q');
  await page.keyboard.press('Delete');
  await expect(line).toHaveCount(1);
  await page.keyboard.press('Shift+q');
  await expect(line).toHaveCount(0);
  await page.locator('.prep-tool-button').click();
  const input = page.locator('#timeline-prep-editor input');
  await input.fill('123');
  await input.press('Backspace');
  await input.press('2');
  await expect(input).toHaveValue('122');
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
});

test('亮色窄窗口内可单独重置和恢复默认，保存按钮始终在视口内', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 650 });
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  await openProject(page, perlicaProject());
  const dialog = await openShortcuts(page);
  const save = dialog.getByRole('button', { name: '保存', exact: true });
  await expect(save).toBeInViewport({ ratio: 1 });
  await binding(dialog, 'track1').click();
  await page.keyboard.press('q');
  await binding(dialog, 'battleSkill').click();
  await page.keyboard.press('w');
  await dialog.locator('[data-reset-shortcut="battleSkill"]').click();
  await expect(binding(dialog, 'battleSkill')).toHaveText('2');
  await expect(binding(dialog, 'track1')).toHaveText('Q');
  await dialog.getByRole('button', { name: '恢复默认设置', exact: true }).click();
  await expect(binding(dialog, 'track1')).toHaveText('F1');
  await dialog.getByRole('tab', { name: '通用操作' }).click();
  await expect(save).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
