import { expect, test } from '@playwright/test';
import { setupTauriMock } from './tauri-mock';

test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36' });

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
