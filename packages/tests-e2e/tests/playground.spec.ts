import { test, expect } from '@playwright/test';

test.describe('playground', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('anonymizes and restores text', async ({ page }) => {
    await page.getByRole('link', { name: 'Playground', exact: true }).click();

    await page
      .getByLabel('Text', { exact: true })
      .fill('Rahul Sharma lives in Mumbai. Email rahul@example.com');

    await page.getByRole('button', { name: 'Run', exact: true }).click();

    // Placeholders may carry a per-deployment namespace (PII_<ns>_TYPE_n).
    await expect(
      page.getByText(/\{\{(?:PII_[^}]*_)?PERSON_1\}\}/).first(),
    ).toBeVisible();
    await expect(
      page.getByText(/\{\{(?:PII_[^}]*_)?EMAIL_ADDRESS_1\}\}/).first(),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(
      page.getByText('Restored', { exact: true }).first(),
    ).toBeVisible();
  });

  test('detects entities without anonymizing', async ({ page }) => {
    await page.getByRole('link', { name: 'Playground', exact: true }).click();
    await page
      .getByLabel('Text', { exact: true })
      .fill('Aadhaar 2345 6789 0123');
    await page.getByRole('button', { name: 'Detect only' }).click();
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByText('IN_AADHAAR').first()).toBeVisible();
  });
});
