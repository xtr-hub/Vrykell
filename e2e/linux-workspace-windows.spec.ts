import { expect, test } from '@playwright/test';
import { setupTauriMock } from './tauri-mock';

test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36' });

test('a terminal group merges back when its destination is first detected on release', async ({ page, context }) => {
  await setupTauriMock(context, { workspaceWindows: true });
  await page.goto('/');
  await expect(page.getByPlaceholder(/输入命令/)).toBeVisible();
  const bar = (target: typeof page) => target.getByTestId('workspace-instance-bar');
  const tabs = bar(page).getByRole('tab');
  await page.getByPlaceholder(/输入命令/).fill('Unsent group draft');
  await tabs.first().click({ button: 'right' });
  await page.getByRole('button', { name: '新建分组', exact: true }).click();
  await page.getByRole('textbox', { name: '分组名称' }).fill('Sessions');
  await page.getByRole('textbox', { name: '分组名称' }).press('Enter');
  const group = (target: typeof page) => bar(target).locator('[data-group-card]').filter({
    has: target.getByRole('button', { name: 'Sessions', exact: true }),
  });
  await expect(group(page).getByRole('tab')).toHaveCount(1);
  await page.getByTestId('workspace-area-code').click();
  await bar(page).getByRole('button', { name: '新建文件', exact: true }).click();
  await page.getByTestId('workspace-area-terminal').click();
  await page.waitForFunction(async () => {
    const path = '/src/features/terminal/stores/terminal.ts';
    const { useTerminalStore } = (await import(path)) as typeof import('../src/features/terminal/stores/terminal');
    const states = Object.values(useTerminalStore.getState().startupStates);
    return states.length === 1 && states.every((state) => state === 'ready');
  });
  const header = (target: typeof page) => group(target).getByRole('button', { name: 'Sessions', exact: true });
  const from = (await header(page).boundingBox())!;
  const opened = page.waitForEvent('popup', { timeout: 12_000 });
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, 145, { steps: 5 });
  await page.mouse.up();
  const child = await opened.catch(async (error) => {
    const alert = page.locator('#app-notifications').getByRole('alert');
    if (!(await alert.isVisible())) throw error;
    await alert.getByRole('button', { name: '技术详情' }).click();
    throw new Error(await alert.innerText(), { cause: error });
  });
  await expect(group(child).getByRole('tab')).toHaveCount(1);
  await expect(group(page)).toHaveCount(0);
  await child.waitForFunction(async () => {
    const path = '/src/features/terminal/stores/terminal.ts';
    const { useTerminalStore } = (await import(path)) as typeof import('../src/features/terminal/stores/terminal');
    const states = Object.values(useTerminalStore.getState().startupStates);
    return states.length === 1 && states.every((state) => state === 'ready');
  });
  const target = (await bar(page).boundingBox())!;
  await child.evaluate((box) => {
    (window as unknown as { __WINDOW_DRAG_RELEASE__: [number, number] }).__WINDOW_DRAG_RELEASE__ = [
      100 + box.x + 4, 100 + box.y + box.height / 2,
    ];
  }, target);
  const source = (await header(child).boundingBox())!;
  await child.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await child.mouse.down();
  await child.mouse.move(source.x + source.width / 2, 120);
  await child.mouse.up().catch((error) => { if (!child.isClosed()) throw error; });
  await expect(group(page).getByRole('tab')).toHaveCount(1, { timeout: 15_000 }).catch(async (error) => {
    for (const target of [page, child]) {
      if (target.isClosed()) continue;
      const records = await target.evaluate(async () => {
        const path = '/src/platform/diagnostics.ts';
        const { diagnosticSnapshot } = (await import(path)) as typeof import('../src/platform/diagnostics');
        return diagnosticSnapshot().filter((record) => record.event.includes('workspace-window') || record.event.includes('handoff'));
      });
      await test.info().attach(target === page ? 'receiver-diagnostics' : 'source-diagnostics', {
        body: JSON.stringify(records, null, 2), contentType: 'application/json',
      });
    }
    throw error;
  });
  await expect.poll(() => child.isClosed()).toBe(true);
  await expect(page.getByPlaceholder(/输入命令/)).toHaveValue('Unsent group draft');
  expect(await page.evaluate(() => (window as unknown as { __PTY_SPAWNS__: unknown[] }).__PTY_SPAWNS__.length)).toBe(1);
});

test('a hidden renderer receives a Linux tab before showing and merges back with its draft', async ({ page, context }) => {
  await setupTauriMock(context, { workspaceWindows: true });
  await page.goto('/');
  await expect(page.getByPlaceholder(/输入命令/)).toBeVisible();
  await page.getByTestId('workspace-area-code').click();
  const bar = page.getByTestId('workspace-instance-bar');
  const create = bar.getByRole('button', { name: '新建文件', exact: true });
  await create.click();
  await page.getByTestId('file-editor').locator('textarea.inputarea').focus();
  await page.keyboard.insertText('Preserved across Linux windows');
  await create.click();
  await bar.getByRole('tab', { name: /未命名 1/ }).click({ button: 'right' });
  const popup = page.waitForEvent('popup');
  await page.getByText('将标签页移到新窗口', { exact: true }).click();
  const child = await popup;
  await expect(child.getByTestId('file-editor').locator('.view-lines')).toContainText('Preserved across Linux windows');
  await expect(bar.getByRole('tab', { name: /未命名 1/ })).toHaveCount(0);
  const target = (await bar.getByRole('tab', { name: /未命名 2/ }).boundingBox())!;
  await child.evaluate((box) => {
    (window as unknown as { __WINDOW_DRAG_RELEASE__: [number, number] }).__WINDOW_DRAG_RELEASE__ = [
      100 + box.x + box.width / 2, 100 + box.y + box.height / 2,
    ];
  }, target);
  const tab = (await child.getByRole('tab', { selected: true }).boundingBox())!;
  const closed = child.waitForEvent('close');
  await child.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
  await child.mouse.down();
  await child.mouse.move(tab.x + tab.width / 2, 120);
  await child.mouse.up().catch((error) => { if (!child.isClosed()) throw error; });
  await closed;
  await bar.getByRole('tab', { name: /未命名 1/ }).click();
  await expect(page.getByTestId('file-editor').locator('.view-lines')).toContainText('Preserved across Linux windows');
});
