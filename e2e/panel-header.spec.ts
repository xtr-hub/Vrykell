import { test, expect } from '@playwright/test';
import { setupTauriMock, ensureTabsOpen } from './tauri-mock';

const tabIds = (page: import('@playwright/test').Page) =>
  page.locator('[data-tab-row-id]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.tabRowId!));

test('collapsed group keeps its colored chip without an edge across activation and hover', async ({ page }, info) => {
  await setupTauriMock(page);
  await page.goto('/');
  await expect(page.getByPlaceholder(/输入命令/)).toBeVisible({ timeout: 5000 });
  await page.keyboard.press('Meta+t');
  await ensureTabsOpen(page);

  const first = (await tabIds(page))[0]!;
  await page.getByTestId(`tab-row-${first}`).click({ button: 'right' });
  await page.getByRole('button', { name: '新建分组', exact: true }).click();
  // Creating a group opens its name field in the action menu.
  await expect(page.getByRole('textbox', { name: '分组名称' })).toBeFocused();
  await page.keyboard.press('Enter');

  const group = page.locator('[data-group-id]').first();
  await expect(group).toBeVisible();
  const card = group.locator('xpath=..');
  const header = group.locator('.tab-group-header');
  const chip = header.locator('.terminal-group-chip');
  const chipBackground = await chip.evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(chipBackground).not.toBe('rgba(0, 0, 0, 0)');
  const beforeCollapse = (await header.boundingBox())!;
  // Expanded keeps the colored edge (an overlay, so it never shortens the tabs) and the plain header.
  await expect(card).toHaveCSS('border-bottom-width', '0px');
  expect(await card.evaluate((element) => getComputedStyle(element, '::after').height)).toBe('2px');
  await expect(header).not.toHaveAttribute('data-tab-surface');

  await header.click();
  await expect(page.getByTestId(/^group-count-/)).toHaveCount(0);
  // The active group still uses its chip, with no edge or filled header.
  await page.evaluate(
    async (groupId) => {
      const path = '/src/features/workspace/stores/workspace.ts';
      const { useWorkspaceStore } = (await import(path)) as typeof import('../src/features/workspace/stores/workspace');
      const state = useWorkspaceStore.getState();
      const grouped = state.tabs.find((tab) => tab.kind === 'session' && tab.groupId === groupId);
      if (grouped) useWorkspaceStore.setState({ activeId: grouped.id });
    },
    await group.getAttribute('data-group-id'),
  );
  await page.mouse.move(700, 300);
  await expect(card).toHaveCSS('border-bottom-width', '0px');
  expect(await card.evaluate((element) => getComputedStyle(element, '::after').display)).toBe('none');
  await expect(header).toHaveAttribute('data-tab-surface', 'true');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(chip).toHaveCSS('background-color', chipBackground);
  expect(Math.abs((await header.boundingBox())!.x - beforeCollapse.x)).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath('collapsed-group-edge-dark.png'), animations: 'disabled' });

  // Handing the active tab to a loose tab clears the surface and keeps the edge away.
  await page.locator(`[data-tab-row-id]:not([data-tab-row-id="${first}"])`).first().click();
  await page.mouse.move(700, 300);
  await expect(header).not.toHaveAttribute('data-tab-surface');
  await expect(card).toHaveCSS('border-bottom-width', '0px');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

  // Hover changes the group interaction state without adding a header surface.
  await header.hover();
  await expect(header).toHaveAttribute('data-tab-surface', 'true');
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(chip).toHaveCSS('background-color', chipBackground);
  await page.mouse.move(700, 300);
  await expect(header).not.toHaveAttribute('data-tab-surface');

  await header.click();
  await expect(card).toHaveCSS('border-bottom-width', '0px');
  expect(await card.evaluate((element) => getComputedStyle(element, '::after').height)).toBe('2px');
  await expect(header).not.toHaveAttribute('data-tab-surface');
  expect(Math.abs((await header.boundingBox())!.x - beforeCollapse.x)).toBeLessThan(1);
});

test('group actions and colors open from the chip without squeezing its title', async ({ page }) => {
  await setupTauriMock(page);
  await page.goto('/');
  await expect(page.getByPlaceholder(/输入命令/)).toBeVisible({ timeout: 5000 });
  await page.keyboard.press('Meta+t');
  await ensureTabsOpen(page);

  const first = (await tabIds(page))[0]!;
  await page.getByTestId(`tab-row-${first}`).click({ button: 'right' });
  await page.getByRole('button', { name: '新建分组', exact: true }).click();
  await page.keyboard.press('Enter');

  const group = page.locator('[data-group-id]').first();
  const header = group.locator('.tab-group-header');
  const title = page.getByTestId(/^group-title-/).first();
  await expect(title).toBeVisible();

  // The mouse resting outside the header: this is the width the title column owns.
  await page.mouse.move(700, 300);
  const resting = (await title.boundingBox())!.width;
  await header.hover();
  const hovered = (await title.boundingBox())!.width;
  // The action buttons must not take title space: revealing them changes nothing.
  expect(hovered).toBeGreaterThanOrEqual(resting - 1);

  await header.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '分组操作' });
  const rename = menu.getByRole('textbox', { name: '分组名称' });
  await expect(rename).toBeVisible();
  const palette = menu.getByRole('menuitemradio').first();
  expect((await palette.boundingBox())!.y).toBeGreaterThan((await menu.getByRole('button', { name: '归档分组' }).boundingBox())!.y);
  expect((await title.boundingBox())!.width).toBe(resting);
  await page.keyboard.press('Escape');
  await expect(header).toBeFocused();
});

test('tab rename fits the context menu at narrow and wide widths', async ({ page }, info) => {
  await setupTauriMock(page);
  await page.goto('/');
  await expect(page.getByPlaceholder(/输入命令/)).toBeVisible({ timeout: 5000 });
  await ensureTabsOpen(page);

  const tab = page.locator('[data-tab-row-id]').first().getByRole('tab');
  const original = await tab.innerText();
  for (const width of [520, 1280]) {
    await page.setViewportSize({ width, height: 700 });
    await tab.click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '标签页操作' });
    const input = menu.getByRole('textbox', { name: '标签页标题' });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(original);
    const menuBox = (await menu.boundingBox())!;
    const inputBox = (await input.boundingBox())!;
    expect(inputBox.x).toBeGreaterThan(menuBox.x);
    expect(inputBox.x + inputBox.width).toBeLessThan(menuBox.x + menuBox.width);
    await menu.screenshot({ path: info.outputPath(`tab-rename-menu-${width}.png`) });
    await input.fill('Discard this draft');
    await input.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(tab).toHaveText(original);
  }
});
