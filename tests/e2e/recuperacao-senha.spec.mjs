/**
 * Recuperacao/primeiro acesso: link com type=recovery deve abrir "Definir nova
 * senha" mesmo em admin.html e mesmo para conta consulta; apos salvar, consulta
 * e levada para o index.
 */

import { test, expect } from '@playwright/test';

test.describe('recuperacao de senha / primeiro acesso', () => {
  test('admin.html com link de recuperacao abre Definir nova senha e redireciona consulta para o index', async ({ page }) => {
    await page.goto('/admin.html#type=recovery');

    await expect(page.locator('#sis-auth-overlay')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#sis-auth-title')).toHaveText('Definir nova senha');
    await expect(page.locator('#boot-screen')).toBeHidden({ timeout: 15_000 });

    await page.evaluate(() => {
      window.DB.definirNovaSenha = async () => ({ ok: true });
      window.DB.carregarPapel = async () => 'consulta';
      window.DB.sair = async () => {};
    });

    await page.locator('#sis-auth-input').fill('SenhaForte123');
    await page.locator('#sis-auth-input2').fill('SenhaForte123');
    await page.locator('#sis-auth-submit').click();

    await page.waitForURL(/\/index\.html(?:#|$)/, { timeout: 15_000 });
    await expect(page).toHaveURL(/\/index\.html(?:#|$)/);
  });

  test('index.html com link de recuperacao abre Definir nova senha', async ({ page }) => {
    await page.goto('/index.html#type=recovery');

    await expect(page.locator('#sis-auth-overlay')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#sis-auth-title')).toHaveText('Definir nova senha');
  });
});
