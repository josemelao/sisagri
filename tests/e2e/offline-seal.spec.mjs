/**
 * Fase 2.2 — modo offline no index.
 *
 * Sem sessao e offline: gate com aviso, selo offline com Tentar novamente,
 * nenhum dado local/fallback carregado.
 */

import { test, expect } from '@playwright/test';

async function esperarBoot(page) {
  await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
}

test.describe('selo offline', () => {
  test('1. sem sessao offline mostra gate com aviso, selo e nao baixa dados.js', async ({ page }) => {
    const pedidos = [];
    page.on('request', (req) => {
      try {
        pedidos.push(new URL(req.url()).pathname);
      } catch {
        /* ignora */
      }
    });

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
    });
    await page.route('**/*.supabase.co/**', (rota) => rota.abort());

    await page.goto('/index.html');
    await esperarBoot(page);

    await expect(page.locator('#login-overlay')).toBeVisible();
    await expect(page.locator('#login-erro')).toContainText(/Sem conex/i);
    await expect(page.locator('#db-freshness')).toBeVisible();
    await expect(page.locator('#db-freshness-text')).toContainText(/Sem conex/i);
    await expect(page.locator('#db-freshness-retry')).toBeVisible();
    expect(pedidos.filter((caminho) => caminho === '/dados.js')).toEqual([]);
    expect(await page.evaluate(() => window.DB.get('funcionarios').length)).toBe(0);
    expect(await page.evaluate(() => window.DB.getStatus().offline)).toBe(true);
  });
});
