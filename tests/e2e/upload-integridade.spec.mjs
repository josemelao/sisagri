/**
 * E2E da Fase 4.1 — uploads e integridade (sem escrita em producao).
 *
 * Os testes rodam no admin.html antes do login e trocam apenas funcoes em
 * memoria (`DB.get`, `DB.podeExcluir`). Nenhum registro e criado ou apagado.
 */

import { test, expect } from '@playwright/test';

test.describe('Fase 4.1 — uploads e integridade', () => {
  test('validacao de upload no navegador bloqueia HTML/SVG e aceita PDF/imagem', async ({ page }) => {
    await page.goto('/admin.html');
    await expect(page.locator('#login-screen')).toBeVisible({ timeout: 30_000 });

    const resultado = await page.evaluate(() => {
      const u = window.SisUtils;
      const arquivoHtml = u.validarUpload(new File(['<h1>x</h1>'], 'x.html', { type: 'text/html' }), 'arquivo');
      const arquivoPdf = u.validarUpload(new File(['%PDF-1.4'], 'x.pdf', { type: 'application/pdf' }), 'arquivo');
      const fotoSvg = u.validarUpload(new File(['<svg/>'], 'x.png', { type: 'image/svg+xml' }), 'foto');
      const fotoPng = u.validarUpload(new File(['png'], 'x.png', { type: 'image/png' }), 'foto');
      return {
        arquivoHtml,
        arquivoPdf,
        fotoSvg,
        fotoPng,
        aceitosFoto: u.uploadAceitos('foto'),
      };
    });

    expect(resultado.arquivoHtml.ok).toBe(false);
    expect(resultado.arquivoHtml.erro).toMatch(/não permitido/i);
    expect(resultado.arquivoPdf.ok).toBe(true);
    expect(resultado.fotoSvg.ok).toBe(false);
    expect(resultado.fotoPng.ok).toBe(true);
    expect(resultado.aceitosFoto).toContain('image/webp');
    expect(resultado.aceitosFoto).not.toContain('image/svg+xml');
  });

  test('exclusao de item vinculado abre bloqueio; item sem vinculo abre confirmacao normal', async ({ page }) => {
    await page.goto('/admin.html');
    await expect(page.locator('#login-screen')).toBeVisible({ timeout: 30_000 });

    await page.evaluate(() => {
      window.DB.podeExcluir = () => true;
      window.DB.get = (colecao) => {
        if (colecao === 'processos') {
          return [{
            id: 2,
            titulo: 'Abertura de processo',
            etapas: [{ titulo: 'Protocolo', manuais_ids: [11] }],
          }];
        }
        return [];
      };
      window.confirmarDelecao('manuais', 11, 'Manual X');
    });

    await expect(page.locator('#modal')).toHaveClass(/open/);
    await expect(page.locator('#modal-content')).toContainText('Não é possível excluir');
    await expect(page.locator('#modal-content')).toContainText('Abertura de processo');
    await expect(page.locator('#modal-content [data-acao="executar-delecao"]')).toHaveCount(0);

    await page.evaluate(() => {
      window.fecharModal(true);
      window.confirmarDelecao('avisos', 1, 'Aviso sem vinculo');
    });

    await expect(page.locator('#modal-content')).toContainText('Confirmar exclusão');
    await expect(page.locator('#modal-content [data-acao="executar-delecao"]')).toHaveCount(1);
  });
});
