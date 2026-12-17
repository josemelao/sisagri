/**
 * E2E de hardening (deep analysis 2026-12-17): bloqueio de iframe/clickjacking.
 */

import { test, expect } from '@playwright/test';

test.describe('hardening de seguranca', () => {
  test('pagina do admin carregada em iframe e bloqueada com aviso', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('#login-overlay')).toBeVisible({ timeout: 30_000 });

    await page.evaluate(() => {
      const iframe = document.createElement('iframe');
      iframe.id = 'frame-teste';
      iframe.src = '/admin.html';
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      iframe.style.width = '800px';
      iframe.style.height = '600px';
      document.body.appendChild(iframe);
    });

    const frame = page.frameLocator('#frame-teste');
    await expect(frame.locator('html')).toHaveClass(/sis-framed/, { timeout: 15_000 });
    await expect(frame.locator('body')).toContainText(/não pode ser exibida dentro de outra página/i);
  });
});
