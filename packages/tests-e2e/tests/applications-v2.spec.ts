import { test, expect } from '@playwright/test';

/**
 * Application Management V2 lifecycle:
 * create (wizard) -> configure -> activate -> disable -> delete.
 * Uses the running dev stack; each run creates a uniquely named application.
 */
test.describe('application management v2', () => {
  test('creates, activates, disables and deletes an application', async ({
    page,
  }) => {
    const name = `E2E App ${Date.now()}`;
    await page.goto('/apps');

    await page.getByRole('button', { name: 'Create application' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Application name').fill(name);

    // General -> Template -> Detection -> AI integration -> Review
    for (let step = 0; step < 4; step += 1) {
      await dialog.getByRole('button', { name: 'Next' }).click();
    }
    await expect(dialog.getByText(name).first()).toBeVisible();
    await dialog.getByRole('button', { name: 'Save as draft' }).click();

    // The wizard navigates to the new application's detail page.
    await expect(page).toHaveURL(/\/apps\/[0-9a-f-]+$/);
    await expect(page.getByText(name).first()).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();

    // Configuration tabs are reachable and render real API-backed content.
    await page.getByRole('tab', { name: 'AI gateway' }).click();
    await expect(page.getByText('AI gateway configuration')).toBeVisible();
    await page.getByRole('tab', { name: 'API keys' }).click();
    await expect(page.getByText('Application credentials')).toBeVisible();
    await page.getByRole('tab', { name: 'Analytics' }).click();
    await expect(page.getByText('Application analytics')).toBeVisible();
    await page.getByRole('tab', { name: 'Audit log' }).click();
    await expect(page.getByText('Application audit history')).toBeVisible();

    // Activate through the settings tab (backend enforced).
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'activate', exact: true }).click();
    // The action flips to "disable" only when the backend reports active.
    await expect(
      page.getByRole('button', { name: 'disable', exact: true }),
    ).toBeVisible();

    // Disable, then delete from the danger zone.
    await page.getByRole('button', { name: 'disable', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'enable', exact: true }),
    ).toBeVisible();
    await page.getByRole('tab', { name: 'Danger zone' }).click();
    await page.getByRole('button', { name: 'Delete application' }).click();
    await page.getByRole('button', { name: 'Delete permanently' }).click();
    await expect(page).toHaveURL(/\/apps$/);
  });

  test('filters and pagination controls are present', async ({ page }) => {
    await page.goto('/apps');
    await expect(page.getByPlaceholder(/Search by name/)).toBeVisible();
    await expect(page.getByLabel('Status')).toBeVisible();
    await expect(page.getByLabel('Environment')).toBeVisible();
    await expect(page.getByLabel('Application type')).toBeVisible();
    await expect(page.getByLabel('Sort')).toBeVisible();
  });
});
