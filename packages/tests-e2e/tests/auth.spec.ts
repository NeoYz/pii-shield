import { test, expect } from '@playwright/test';
import { ADMIN_EMAIL, signIn } from './helpers';

test.use({ storageState: { cookies: [], origins: [] } });

test.describe('authentication', () => {
  test('shows the sign-in page when there is no session', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/sign-in/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('rejects bad credentials', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(ADMIN_EMAIL);
    await page.getByLabel('Password').fill('definitely-wrong');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(
      page.getByText(/Invalid email or password/i).first(),
    ).toBeVisible();
    await expect(page).toHaveURL(/sign-in/);
  });

  test('signs in with the platform admin', async ({ page }) => {
    await signIn(page);
    await expect(
      page.getByRole('button', { name: /platform-admin/i }),
    ).toBeVisible();
  });

  test('signs out from the user menu', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: /Super Admin/i }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/sign-in/);
  });
});
