import { test, expect } from '@playwright/test';

test.describe('Tool - Ocr', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/ocr');
  });

  test('Has correct title', async ({ page }) => {
    await expect(page).toHaveTitle('Ocr - IT Tools');
  });

  test('', async ({ page }) => {

  });
});