/**
 * Fase 3 — UX: saudacao, PII mascarada/toggle, CSV, deep link, palette,
 * ICS e Admin "Hoje". Usa as mesmas credenciais do helper de auth.
 */

/* global navigateTo, closeDetail */
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { entrarIndex, entrarAdmin, TEM_CREDENCIAIS, TEM_CREDENCIAIS_INDEX } from './helpers/auth.mjs';

async function esperarBoot(page) {
  await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
}

test.describe('fase 3 — index', () => {
  test.skip(!TEM_CREDENCIAIS_INDEX, 'defina SISAGRI_CONSULTA_* ou SISAGRI_ADMIN_*');

  test('1. saudacao, palette Ctrl+K e foco de volta', async ({ page }) => {
    await entrarIndex(page, test);

    await expect(page.locator('#saudacao-dashboard')).toHaveText(/^(Bom dia|Boa tarde|Boa noite), .+/);

    await page.evaluate(() => navigateTo('agenda'));
    await page.keyboard.press('Control+K');
    await expect(page.locator('#search-palette')).toBeVisible();
    await page.fill('#palette-search', 'ferias');
    await expect(page.locator('#palette-results .palette-item').first()).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(page.locator('#search-palette')).toBeHidden();
  });

  test('2. detalhe mascara PII, toggle revela, copiar link e deep link', async ({ page }) => {
    await entrarIndex(page, test);

    const funcId = await page.evaluate(() => {
      const f = window.DB.get('funcionarios').find((x) => x.cpf);
      return f ? f.id : null;
    });
    if (!funcId) test.skip(true, 'sem funcionario publicado com CPF em producao');

    await page.evaluate(() => navigateTo('funcionarios'));
    await page.waitForTimeout(300);
    await page.evaluate((id) => window.openFuncionario(id), funcId);
    await expect(page.locator('#func-detail-overlay')).toHaveClass(/open/);

    const detalhe = page.locator('#func-detail-content');
    await expect(detalhe).toContainText(/\*\*\*\.\*\*\*\.\*\*\*-\*\*/);
    await expect(detalhe).not.toContainText(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    await expect(page.locator('#func-detail-overlay [data-acao="copiar-link-detalhe"]')).toBeVisible();
    await expect(page.locator('#func-detail-overlay')).toHaveAttribute('data-deep-link', new RegExp(`#/funcionarios/${funcId}`));

    await page.locator('#func-detail-content [data-acao="toggle-pii"]').click();
    await expect(detalhe).toContainText(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    await expect(detalhe.locator('[data-acao="toggle-pii"]')).toHaveAttribute('aria-pressed', 'true');

    await page.evaluate(() => closeDetail('func-detail-overlay'));
    await expect(page.locator('#func-detail-overlay')).not.toHaveClass(/open/);
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/funcionarios');

    // Link profundo em recarga real: abre o detalhe e preserva o hash.
    await page.evaluate((id) => { location.hash = `#/funcionarios/${id}`; }, funcId);
    await page.reload();
    await esperarBoot(page);
    await expect(page.locator('#func-detail-overlay')).toHaveClass(/open/, { timeout: 20_000 });
    expect(await page.evaluate(() => location.hash)).toBe(`#/funcionarios/${funcId}`);
  });

  test('3. relatorio mascara PII, toggle revela e CSV respeita o estado', async ({ page }) => {
    await entrarIndex(page, test);

    await page.evaluate(() => navigateTo('relatorios'));
    await expect(page.locator('#relatorios-grid')).toBeVisible();
    await page.locator('[data-relatorio="funcionarios"]').click();
    const area = page.locator('#relatorio-print-area');
    await expect(area).toContainText(/\*\*\*\.\*\*\*\.\*\*\*-\*\*/);
    await expect(area).not.toContainText(/\d{3}\.\d{3}\.\d{3}-\d{2}/);

    const [dlMasked] = await Promise.all([
      page.waitForEvent('download', { timeout: 20_000 }),
      page.locator('#relatorio-csv-btn').click(),
    ]);
    const csvMasked = fs.readFileSync(await dlMasked.path(), 'utf8');
    expect(dlMasked.suggestedFilename()).toMatch(/^relatorio-funcionarios-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csvMasked.charCodeAt(0)).toBe(0xFEFF);
    expect(csvMasked).toContain('Telefone;E-mail;CPF');
    expect(csvMasked).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);

    await page.locator('#relatorio-pii-btn').click();
    await expect(page.locator('#relatorio-pii-btn')).toHaveAttribute('aria-pressed', 'true');
    await expect(area).toContainText(/\d{3}\.\d{3}\.\d{3}-\d{2}/);

    const [dlRevealed] = await Promise.all([
      page.waitForEvent('download', { timeout: 20_000 }),
      page.locator('#relatorio-csv-btn').click(),
    ]);
    const csvRevealed = fs.readFileSync(await dlRevealed.path(), 'utf8');
    expect(csvRevealed).toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);

    await page.locator('#relatorio-back-btn').click();
    await expect(page.locator('#relatorios-grid')).toBeVisible();
    await page.locator('[data-relatorio="funcionarios"]').click();
    await expect(area).toContainText(/\*\*\*\.\*\*\*\.\*\*\*-\*\*/);
  });

  test('4. evento gera .ics e tem copiar link', async ({ page }) => {
    await entrarIndex(page, test);

    const eventoId = await page.evaluate(() => {
      const e = window.DB.get('agendaEventos')[0];
      return e ? e.id : null;
    });
    if (!eventoId) test.skip(true, 'sem evento publicado em producao');

    await page.evaluate((id) => { navigateTo('agenda'); setTimeout(() => window.openEvento(id), 120); }, eventoId);
    await expect(page.locator('#evento-detail-overlay')).toHaveClass(/open/, { timeout: 15_000 });
    await expect(page.locator('#evento-detail-overlay [data-acao="baixar-ics-evento"]')).toBeVisible();
    await expect(page.locator('#evento-detail-overlay [data-acao="copiar-link-detalhe"]')).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15_000 }),
      page.locator('#evento-detail-overlay [data-acao="baixar-ics-evento"]').click(),
    ]);
    expect(download.suggestedFilename()).toBe(`evento-${eventoId}.ics`);
    const ics = fs.readFileSync(await download.path(), 'utf8');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain(`sisagri-evento-${eventoId}@cidadeocidental`);
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain('END:VCALENDAR');
  });
});

test.describe('fase 3 — admin Hoje', () => {
  test.skip(!TEM_CREDENCIAIS, 'defina SISAGRI_ADMIN_EMAIL/SISAGRI_ADMIN_PASSWORD');

  test('5. Admin Hoje renderiza os 7 cards e atalho abre historico', async ({ page }) => {
    await entrarAdmin(page, test);
    await expect(page.locator('#overview-grid .hoje-card')).toHaveCount(7);
    const texto = await page.locator('#overview-grid').innerText();
    for (const titulo of ['Atalhos', 'Rascunhos pendentes', 'Conteúdo desatualizado', 'Cadastro incompleto', 'Próximos 7 dias', 'Equipe de férias hoje', 'Últimas alterações']) {
      expect(texto).toContain(titulo);
    }
    await page.locator('#overview-grid button[data-acao="admin-abrir-secao"][data-secao="auditoria"]').first().click();
    await expect(page.locator('#section-auditoria')).toHaveClass(/active/);
  });
});
