/**
 * E2E do app publico (somente leitura).
 *
 * Nao cria, nao edita, nao apaga. So observa o que o site faz quando abre.
 */

/* global DB -- global real do db.js no contexto da pagina */
import { test, expect } from '@playwright/test';
import { entrarIndex } from './helpers/auth.mjs';

/** Espera o boot terminar. Falha aqui = o app nao inicializou. */
async function esperarBoot(page) {
  await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
}

test.describe('app publico', () => {
  test('1. boot: carrega, esconde a tela inicial e mostra o dashboard', async ({ page }) => {
    await entrarIndex(page, test);

    await expect(page.locator('#boot-screen')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
    await expect(page.locator('#page-dashboard')).toHaveClass(/active/);
    await expect(page.locator('#page-dashboard')).toBeVisible();
  });

  test('2. navegacao: clicar no menu troca a pagina ativa', async ({ page }) => {
    await entrarIndex(page, test);

    await page.locator('.nav-item[data-page="funcionarios"]').click();
    await expect(page.locator('#page-funcionarios')).toHaveClass(/active/);
    await expect(page.locator('#page-dashboard')).not.toHaveClass(/active/);
    await expect(page.locator('.nav-item[data-page="funcionarios"]')).toHaveClass(/active/);

    await page.locator('.nav-item[data-page="servicos"]').click();
    await expect(page.locator('#page-servicos')).toHaveClass(/active/);
    await expect(page.locator('#page-funcionarios')).not.toHaveClass(/active/);
  });

  test('3. busca global: 1 letra nao abre, 2 letras abrem o dropdown', async ({ page }) => {
    await entrarIndex(page, test);

    // Limpa o indice/busca e digita 1 letra.
    await page.locator('#global-search').fill('a');
    await expect(page.locator('#search-results')).not.toHaveClass(/visible/);

    // 2 letras disparam o debounce de 300ms.
    await page.locator('#global-search').fill('se');
    await expect(page.locator('#search-results')).toHaveClass(/visible/, { timeout: 15_000 });
    await expect(page.locator('#search-results .search-result-item').first()).toBeVisible();

    // Esc fecha.
    await page.locator('#global-search').press('Escape');
    await expect(page.locator('#search-results')).not.toHaveClass(/visible/);
  });

  test('4. conteudo publicado aparece (modulo processos nao fica vazio)', async ({ page }) => {
    // Guarda do fail-closed: se o filtro de publish_status ficar restritivo
    // demais, esta e a primeira coisa que quebra - o site abre, mas vazio.
    await entrarIndex(page, test);

    await page.locator('.nav-item[data-page="processos"]').click();
    await expect(page.locator('#page-processos')).toHaveClass(/active/);

    await expect(page.locator('#processos-list .list-card').first()).toBeVisible();
    expect(await page.locator('#processos-list .list-card').count()).toBeGreaterThan(0);
  });

  test('5. todos os modulos abrem sem erro de JavaScript', async ({ page }) => {
    const erros = [];
    page.on('pageerror', (erro) => erros.push(erro.message));

    await entrarIndex(page, test);

    const paginas = await page
      .locator('.nav-item[data-page]:visible')
      .evaluateAll((itens) => itens.map((item) => item.dataset.page));

    expect(paginas.length).toBeGreaterThan(0);

    for (const pageId of paginas) {
      await page.locator(`.nav-item[data-page="${pageId}"]`).click();
      await expect(page.locator(`#page-${pageId}`)).toHaveClass(/active/);

      // Deixa o modulo terminar de renderizar antes do proximo clique.
      await page.waitForTimeout(150);
    }

    expect(erros, `erros de JS ao navegar: ${erros.join(' | ')}`).toEqual([]);
  });

  test('6. anonimo nao baixa conteudo do Supabase antes do login', async ({ page }) => {
    const requisicoes = [];
    page.on('request', (req) => {
      const url = req.url();
      if (url.includes('/rest/v1/')) requisicoes.push(url);
    });

    await page.goto('/index.html');
    await esperarBoot(page);

    expect(requisicoes).toEqual([]);
    await expect(page.locator('#login-overlay')).toBeVisible();
  });

  test('7. delegacao: card de processo usa data-acao e abre o detalhe', async ({ page }) => {
    await entrarIndex(page, test);

    await page.locator('.nav-item[data-page="processos"]').click();
    const card = page.locator('#processos-list .list-card').first();
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-acao', 'abrir-processo');

    await card.click();
    await expect(page.locator('#processo-detail-overlay')).toHaveClass(/open/);
    await expect(page.locator('#processo-detail-content .detail-name')).toBeVisible();
  });

  test('8. anon: o app mostra somente o gate de login', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);

    await expect(page.locator('#login-overlay')).toBeVisible();
    await expect(page.locator('#page-dashboard')).toBeHidden();
    await expect(page.locator('#auth-usuario')).toBeHidden();
    await expect(page.locator('.nav-item[data-page="funcionarios"]')).toBeHidden();

    await page.goto('/index.html#/relatorios');
    await esperarBoot(page);
    await expect(page.locator('#login-overlay')).toBeVisible();
  });

  test('9. anon: nenhum conteudo/PII e renderizado antes do login', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);

    await expect(page.locator('#login-overlay')).toBeVisible();
    expect(await page.locator('#func-list .list-card').count()).toBe(0);
    const html = await page.locator('body').innerText();
    expect(html).not.toContain('CPF');
    expect(html).not.toContain('RENAVAM');
  });

  test('10. anon: rota de detalhe nao abre conteudo', async ({ page }) => {
    await page.goto('/index.html#/funcionarios/1');
    await esperarBoot(page);

    await expect(page.locator('#login-overlay')).toBeVisible();
    await expect(page.locator('#func-detail-overlay')).not.toHaveClass(/open/);
  });

  test('11. login libera os dados internos e o logout volta ao gate', async ({ page }) => {
    await entrarIndex(page, test);

    await expect(page.locator('#auth-usuario')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#auth-entrar')).toBeHidden();
    await expect(page.locator('#nav-relatorios')).toBeVisible();
    await expect(page.locator('#dash-escala')).toBeVisible();
    await expect(page.locator('#dash-acesso')).toBeVisible();
    await expect(page.locator('#db-freshness')).toBeVisible();
    await expect(page.locator('#db-freshness-text')).toContainText(/Atualizado às \d{2}:\d{2}/);

    await page.locator('#auth-sair').click();
    await expect(page.locator('#login-overlay')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('#auth-usuario')).toBeHidden();
    await expect(page.locator('#nav-relatorios')).toBeHidden();
    await expect(page.locator('#dash-escala')).toBeHidden();
    await expect(page.locator('#dash-acesso')).toBeHidden();
  });

  test('12. busca global ignora acento sem alterar o texto exibido', async ({ page }) => {
    await entrarIndex(page, test);

    await page.locator('#global-search').fill('ferias');
    await expect(page.locator('#search-results')).toHaveClass(/visible/, { timeout: 15_000 });
    await expect(page.locator('#search-results .search-result-item').first()).toBeVisible();
    await expect(page.locator('#search-results')).toContainText('Férias');

    await page.locator('#global-search').fill('servicos');
    await expect(page.locator('#search-results .search-result-item').first()).toBeVisible();
    await expect(page.locator('#search-results')).toContainText('Serviços');
  });

  test('13. foco/visibilidade nao re-renderiza blocos que nao mudaram', async ({ page }) => {
    await entrarIndex(page, test);

    await page.evaluate(() => {
      const ids = ['acesso-grid', 'dash-avisos-list', 'dash-eventos-list', 'cal-grid'];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el?.firstElementChild) el.firstElementChild.dataset.testMarker = id;
      }

      // Simula acesso interno e evita rede real: o foco so atualiza férias.
      DB.temAcessoInterno = () => true;
      DB.refreshCollection = async () => {
        window.dispatchEvent(new CustomEvent('db:collection-updated', {
          detail: { colecao: 'escalaFerias' },
        }));
      };
    });

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(500);

    const marcadores = await page.evaluate(() => (
      ['acesso-grid', 'dash-avisos-list', 'dash-eventos-list', 'cal-grid']
        .map((id) => document.querySelector(`#${id} [data-test-marker]`)?.dataset.testMarker || null)
    ));

    expect(marcadores).toEqual(['acesso-grid', 'dash-avisos-list', 'dash-eventos-list', 'cal-grid']);
  });

  test('14. gate de login nao fecha no backdrop nem no Esc', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);

    await expect(page.locator('#login-overlay')).toBeVisible();
    await page.mouse.click(2, 2);
    await expect(page.locator('#login-overlay')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#login-overlay')).toBeVisible();
  });

  test('15. login com falha mostra erro e mantem o gate', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);
    await page.evaluate(() => {
      DB.entrar = async () => ({ ok: false, erro: 'Credenciais invalidas.' });
    });
    await page.locator('#login-email').fill('teste@local');
    await page.locator('#login-senha').fill('senha');
    await page.locator('#login-submit').click();
    await expect(page.locator('#login-erro')).toContainText('Credenciais invalidas.');
    await expect(page.locator('#login-overlay')).toBeVisible();
  });

  test('16. transicao antiga de login foi substituida pelo gate obrigatorio', async ({ page }) => {
    test.skip(true, 'substituido pelo gate de login obrigatorio');
    await entrarIndex(page, test);

    await page.evaluate(() => {
      DB.entrar = async () => ({ ok: true });
      DB.isStaff = async () => true;
      DB.usuarioAtual = () => ({ email: 'teste@local' });
      DB.temAcessoInterno = () => true;
      DB.aoMudarSessao = () => {};
      window.dbInit = async () => {};
    });

    await page.locator('#auth-entrar').click();
    await page.locator('#login-email').fill('teste@local');
    await page.locator('#login-senha').fill('senha');

    const inicio = Date.now();
    await page.locator('#login-submit').click();

    await expect(page.locator('#boot-screen')).not.toHaveClass(/is-hidden/);
    await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/, { timeout: 3_000 });
    expect(Date.now() - inicio).toBeGreaterThanOrEqual(400);

    await expect(page.locator('#auth-usuario')).toBeVisible();
    await expect(page.locator('#auth-entrar')).toBeHidden();
  });

  test('17. voltar para a aba nao recarrega a sessao da mesma identidade', async ({ page }) => {
    test.skip(true, 'substituido pelo gate de login obrigatorio');
    const email = process.env.SISAGRI_ADMIN_EMAIL;
    const senha = process.env.SISAGRI_ADMIN_PASSWORD;
    test.skip(!email || !senha, 'sem SISAGRI_ADMIN_EMAIL/SISAGRI_ADMIN_PASSWORD');

    await entrarIndex(page, test);

    await page.locator('#auth-entrar').click();
    await page.locator('#login-email').fill(email);
    await page.locator('#login-senha').fill(senha);
    await page.locator('#login-submit').click();
    await expect(page.locator('#auth-usuario')).toBeVisible({ timeout: 30_000 });

    await page.evaluate(() => {
      const original = DB.usuarioAtual.bind(DB);
      window.__usuarioAtualChamadas = 0;
      DB.usuarioAtual = () => {
        window.__usuarioAtualChamadas += 1;
        return original();
      };
      DB.refreshCollection = async () => {};
    });

    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(500);

    expect(await page.evaluate(() => window.__usuarioAtualChamadas)).toBe(0);
    await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/);
  });
  test('18. modal de MFA mostra seis caixas e oculta o campo unico', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);
    await page.evaluate(() => {
      DB.mfaSituacao = async () => ({
        ok: true, temFator: true, precisaDesafiar: true,
        fatores: [{ id: 'fator-teste' }],
      });
      window.SisAuth.abrirMfa('admin', {});
    });
    await expect(page.locator('#sis-auth-overlay')).toBeVisible();
    await expect(page.locator('#sis-auth-title')).toHaveText('Codigo do autenticador');
    await expect(page.locator('#sis-auth-label')).toHaveText('Codigo do autenticador');
    await expect(page.locator('#sis-auth-label2')).toBeHidden();
    await expect(page.locator('#sis-auth-input2')).toBeHidden();
    await expect(page.locator('#sis-auth-input')).toBeHidden();
    await expect(page.locator('#sis-auth-submit')).toBeHidden();
    await expect(page.locator('.sis-auth-otp-input')).toHaveCount(6);
    await expect(page.locator('.sis-auth-otp-input').first()).toBeVisible();
  });

  test('18b. caixas de MFA avancam ao digitar e voltam no backspace', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);
    await page.evaluate(() => {
      DB.mfaSituacao = async () => ({
        ok: true, temFator: true, precisaDesafiar: true,
        fatores: [{ id: 'fator-teste' }],
      });
      DB.mfaDesafiarTotp = async () => ({ ok: true });
      window.SisAuth.abrirMfa('admin', {});
    });
    await expect(page.locator('.sis-auth-otp-input')).toHaveCount(6);
    const caixas = page.locator('.sis-auth-otp-input');
    await caixas.nth(0).focus();
    await page.keyboard.type('12');
    await expect(caixas.nth(0)).toHaveValue('1');
    await expect(caixas.nth(1)).toHaveValue('2');
    await expect(caixas.nth(2)).toBeFocused();

    await page.keyboard.press('Backspace');
    await expect(caixas.nth(1)).toHaveValue('');
    await expect(caixas.nth(1)).toBeFocused();
  });

  test('18c. MFA envia o codigo automaticamente ao preencher a sexta caixa', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);
    await page.evaluate(() => {
      DB.mfaSituacao = async () => ({
        ok: true, temFator: true, precisaDesafiar: true,
        fatores: [{ id: 'fator-teste' }],
      });
      DB.mfaDesafiarTotp = async (_factorId, codigo) => {
        window.__mfaCodigo = codigo;
        window.__mfaChamadas = (window.__mfaChamadas || 0) + 1;
        return { ok: true };
      };
      window.SisAuth.abrirMfa('admin', {});
    });
    await expect(page.locator('.sis-auth-otp-input')).toHaveCount(6);
    await page.locator('.sis-auth-otp-input').first().focus();
    await page.keyboard.type('123456');

    await expect(page.locator('#sis-auth-overlay')).toBeHidden();
    expect(await page.evaluate(() => window.__mfaCodigo)).toBe('123456');
    expect(await page.evaluate(() => window.__mfaChamadas)).toBe(1);
  });

  test('18d. MFA invalido mostra erro, limpa as caixas e foca a primeira', async ({ page }) => {
    await page.goto('/index.html');
    await esperarBoot(page);
    await page.evaluate(() => {
      DB.mfaSituacao = async () => ({
        ok: true, temFator: true, precisaDesafiar: true,
        fatores: [{ id: 'fator-teste' }],
      });
      DB.mfaDesafiarTotp = async () => ({ ok: false, erro: 'Codigo invalido.' });
      window.SisAuth.abrirMfa('admin', {});
    });
    await expect(page.locator('.sis-auth-otp-input')).toHaveCount(6);
    const caixas = page.locator('.sis-auth-otp-input');
    await caixas.nth(0).focus();
    await page.keyboard.type('111111');

    await expect(page.locator('#sis-auth-erro')).toBeVisible();
    await expect(page.locator('#sis-auth-erro')).toHaveText('Codigo invalido.');
    await expect(page.locator('#sis-auth-overlay')).toBeVisible();
    for (let i = 0; i < 6; i += 1) {
      await expect(caixas.nth(i)).toHaveValue('');
    }
    await expect(caixas.nth(0)).toBeFocused();
  });

});
