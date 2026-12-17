/**
 * E2E da Fase 5 — 5.1 (revisao de conteudo) e 5.4 (copiar para WhatsApp).
 * Sem escrita em producao: usa stubs em memoria no navegador.
 */

/* global servicos, processos */
import { test, expect } from '@playwright/test';

test.describe('Fase 5 — saude do portal e WhatsApp', () => {
  test('5.1: Admin Hoje lista revisao pendente e marca como revisado', async ({ page }) => {
    await page.goto('/admin.html');
    await expect(page.locator('#login-screen')).toBeVisible({ timeout: 30_000 });

    await page.evaluate(() => {
      let revisoes = [];
      window.DB.get = (colecao) => (colecao === 'manuais' ? [{
        id: 7,
        titulo: 'Manual antigo',
        publish_status: 'published',
        updated_at: '2025-01-01T00:00:00Z',
      }] : []);
      window.DB.auditoria.listar = async () => ({ ok: true, itens: [] });
      window.DB.revisoes.listar = async () => ({ ok: true, itens: revisoes });
      window.DB.revisoes.marcar = async (tabela, id) => {
        const item = {
          tabela,
          registro_id: id,
          revisado_em: new Date().toISOString(),
          revisado_por: 'admin@teste',
          revisao_desativada: false,
        };
        revisoes = [item];
        return { ok: true, item };
      };
      window.renderOverview();
    });

    await expect(page.locator('#overview-grid')).toContainText('Revisão de conteúdo');
    await expect(page.locator('#overview-grid')).toContainText('Manual antigo');
    const btn = page.locator('#overview-grid button[data-acao="marcar-revisao-conteudo"]').first();
    await expect(btn).toHaveCount(1);
    await btn.evaluate((el) => el.click());

    await expect(page.locator('#overview-grid')).toContainText('Nenhum conteúdo pendente de revisão.');
  });

  test('5.4: servico mostra botao e copia o resumo com etapas do processo', async ({ page }) => {
    await page.goto('/index.html');
    await expect(page.locator('#login-overlay')).toBeVisible({ timeout: 30_000 });

    await page.evaluate(() => {
      window.__copiado = '';
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (texto) => { window.__copiado = texto; } },
      });
      servicos = [{
        id: 1,
        nome: 'Corte e Poda',
        categoria: 'Serviços',
        descricao: 'Servico para solicitacao de corte ou poda.',
        publico: 'Produtores rurais',
        documentos: [{ nome: 'Requerimento de Corte ou Poda' }],
        como_solicitar: 'Entregar no setor de Agricultura.',
        prazo: '5 dias uteis',
        processos_ids: [2],
        publish_status: 'published',
      }];
      processos = [{
        id: 2,
        titulo: 'Fluxo de Corte e Poda',
        etapas: [
          { titulo: 'Protocolar o requerimento' },
          { titulo: 'Aguardar a vistoria tecnica' },
        ],
        publish_status: 'published',
      }];
      window.openServico(1);
      void servicos;
      void processos;
    });

    const botao = page.locator('#servico-detail-content [data-acao="copiar-whatsapp-servico"]');
    await expect(botao).toHaveCount(1);
    await expect(botao).toContainText('Copiar para WhatsApp');

    await botao.evaluate((el) => el.click());
    await expect.poll(() => page.evaluate(() => window.__copiado)).toContain('*Corte e Poda*');

    const texto = await page.evaluate(() => window.__copiado);
    expect(texto).toContain('Documentos necessários:');
    expect(texto).toContain('Passo a passo:');
    expect(texto).toContain('1. Protocolar o requerimento');
  });
});
