import { test, expect } from '@playwright/test';

test.describe('applications', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('opens an application and switches tabs', async ({ page }) => {
    await page.getByRole('link', { name: 'Applications', exact: true }).click();
    await page
      .getByRole('link', { name: /Demo App/ })
      .first()
      .click();

    await expect(page.getByText('Demo App').first()).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Strategies' })).toBeVisible();

    await page.getByRole('tab', { name: 'Allow-lists' }).click();
    await expect(
      page.getByText('Entity-type allow-list').first(),
    ).toBeVisible();

    await page.getByRole('tab', { name: 'NER backends' }).click();
    await expect(page.getByText('Async NER backends').first()).toBeVisible();
  });
});
