import { Page, expect } from '@playwright/test';

export const ADMIN_EMAIL = process.env.E2E_EMAIL ?? 'admin@pii-shield.local';
export const ADMIN_PASSWORD =
  process.env.E2E_PASSWORD ?? 'PiiShield-Admin-2026!';

export async function signIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
