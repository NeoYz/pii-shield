import { test, expect } from '@playwright/test';

test.describe('navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('moves between the main sections', async ({ page }) => {
    await page.getByRole('link', { name: 'Applications', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Applications' }),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Playground', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Playground' }),
    ).toBeVisible();

    await page.getByRole('link', { name: 'Billing', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();

    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  });

  test('opens the command palette with Ctrl+K', async ({ page }) => {
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Command palette' });
    await expect(dialog).toBeVisible();

    await page
      .getByPlaceholder('Search pages, applications and actions…')
      .fill('billing');
    await page.getByRole('option', { name: 'Billing' }).click();
    await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
  });

  test('switches the interface language to Persian', async ({ page }) => {
    await page.getByRole('button', { name: /Super Admin/i }).click();
    await page.getByRole('menuitem', { name: 'فارسی' }).click();
    await expect(page.getByText('داشبورد').first()).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await page.getByRole('button', { name: /Super Admin/i }).click();
    await page.getByRole('menuitem', { name: 'English' }).click();
    await expect(page.getByText('Dashboard').first()).toBeVisible();
  });
});
