import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { ADMIN_EMAIL, ADMIN_PASSWORD } from './tests/helpers';

async function globalSetup(): Promise<void> {
  const baseURL = process.env.WEB_URL ?? 'http://localhost:5173';
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ baseURL });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/$/);
  mkdirSync('.auth', { recursive: true });
  await page.context().storageState({ path: '.auth/state.json' });
  await browser.close();
}

export default globalSetup;
