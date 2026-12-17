/**
 * Helpers de login para os E2E.
 *
 * O app agora exige login. Sem SISAGRI_ADMIN_EMAIL/SISAGRI_ADMIN_PASSWORD os
 * testes de conteudo sao pulados. Se a conta exigir um desafio MFA que o teste
 * nao pode completar (sem TOTP), o teste tambem e pulado com motivo explicito.
 */

import { expect } from '@playwright/test';

export const EMAIL = process.env.SISAGRI_ADMIN_EMAIL;
export const SENHA = process.env.SISAGRI_ADMIN_PASSWORD;
export const CONSULTA_EMAIL = process.env.SISAGRI_CONSULTA_EMAIL;
export const CONSULTA_SENHA = process.env.SISAGRI_CONSULTA_PASSWORD;
export const TEM_CREDENCIAIS = Boolean(EMAIL && SENHA);
export const TEM_CREDENCIAIS_INDEX = Boolean(
  (CONSULTA_EMAIL && CONSULTA_SENHA) || (EMAIL && SENHA),
);

function credenciaisIndex() {
  if (CONSULTA_EMAIL && CONSULTA_SENHA) return [CONSULTA_EMAIL, CONSULTA_SENHA];
  return [EMAIL, SENHA];
}

async function esperarBoot(page) {
  await expect(page.locator('#boot-screen')).toHaveClass(/is-hidden/, { timeout: 30_000 });
}

async function preencherELogar(page, admin = false, email = EMAIL, senha = SENHA) {
  await expect(page.locator('#login-email')).toBeVisible({ timeout: 30_000 });
  await page.locator('#login-email').fill(email);
  await page.locator('#login-senha').fill(senha);
  if (admin) await page.locator('[data-acao="fazer-login"]').click();
  else await page.locator('#login-submit').click();
}

async function decidirPosLogin(page, test, seletorApp) {
  await page.waitForFunction(
    ([app]) => {
      const login = document.querySelector('#login-overlay');
      const mfa = document.querySelector('#sis-auth-overlay');
      const alvo = document.querySelector(app);
      return Boolean(
        (login && login.hidden)
        || (mfa && !mfa.hidden)
        || (alvo && getComputedStyle(alvo).display !== 'none'),
      );
    },
    [seletorApp],
    { timeout: 30_000 },
  );
  if (await page.locator('#sis-auth-overlay').isVisible().catch(() => false)) {
    test.skip(true, 'conta exige MFA; configure um fator de teste antes do E2E');
  }
}

export async function entrarIndex(page, test) {
  test.skip(!TEM_CREDENCIAIS_INDEX, 'sem SISAGRI_CONSULTA_* nem SISAGRI_ADMIN_*');
  const [email, senha] = credenciaisIndex();
  await page.goto('/index.html');
  await esperarBoot(page);
  await preencherELogar(page, false, email, senha);
  await decidirPosLogin(page, test, '#page-dashboard');
  await expect(page.locator('#login-overlay')).toBeHidden({ timeout: 30_000 });
  await expect(page.locator('body')).not.toHaveClass(/auth-gate-open/);
  await expect(page.locator('.nav-item[data-page]').first()).toBeVisible({ timeout: 30_000 });
}

export async function entrarAdmin(page, test) {
  test.skip(!TEM_CREDENCIAIS, 'sem SISAGRI_ADMIN_EMAIL/SISAGRI_ADMIN_PASSWORD');
  await page.goto('/admin.html');
  await expect(page.locator('#login-screen')).toBeVisible({ timeout: 30_000 });
  await preencherELogar(page, true, EMAIL, SENHA);
  await decidirPosLogin(page, test, '#admin-app');
  await expect(page.locator('#admin-app')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#login-screen')).toBeHidden();
}
