/**
 * E2E da Fase 4.1b — validacoes de formulario (sem escrita em producao).
 * Roda no admin.html antes do login e apenas inspeciona helpers/formularios.
 */

import { test, expect } from '@playwright/test';

test.describe('Fase 4.1b — validacoes de formulario', () => {
  test('helpers de URL, duplicidade, limites e maxlength estao ativos', async ({ page }) => {
    await page.goto('/admin.html');
    await expect(page.locator('#login-screen')).toBeVisible({ timeout: 30_000 });

    const r = await page.evaluate(() => {
      const u = window.SisUtils;
      const formSistema = window.formSistema({});
      const formAviso = window.formAviso({});
      return {
        urlHttp: u.validarUrlHttps('http://exemplo.gov.br'),
        urlHttps: u.validarUrlHttps('https://exemplo.gov.br'),
        dup: u.encontrarRegistroDuplicado(
          [{ id: 1, titulo: 'Ação de Poda' }],
          0,
          'acao de poda',
          'titulo',
        ),
        limiteTitulo: u.validarLimitesTexto({ titulo: 'a'.repeat(501) }),
        limiteOk: u.validarLimitesTexto({ titulo: 'a'.repeat(500), descricao: 'b'.repeat(10000) }),
        formSistemaTemMax500: formSistema.includes('id="s-url" maxlength="500"'),
        formAvisoTemMax10000: formAviso.includes('id="av-desc" maxlength="10000"'),
      };
    });

    expect(r.urlHttp).toMatch(/https:\/\//i);
    expect(r.urlHttps).toBe('');
    expect(r.dup?.id).toBe(1);
    expect(r.limiteTitulo).toMatch(/500/);
    expect(r.limiteOk).toBe('');
    expect(r.formSistemaTemMax500).toBe(true);
    expect(r.formAvisoTemMax10000).toBe(true);
  });
});
