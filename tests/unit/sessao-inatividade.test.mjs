/**
 * Sessao por inatividade: o prazo precisa sobreviver a fechar/reabrir o navegador.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

const CHAVE_ATIVIDADE = 'sisagri_ultima_atividade';

async function aguardar(condicao, ms = 250) {
  const inicio = Date.now();
  while (!condicao() && Date.now() - inicio < ms) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('sessao vencida por inatividade encerra ao reabrir sem zerar o relogio', async (t) => {
  const agora = Date.now();
  const ultimaAtividade = agora - (7 * 60 * 60 * 1000);
  const h = carregarScripts(['js/core/auth-ui.js'], {
    localStorage: { [CHAVE_ATIVIDADE]: String(ultimaAtividade) },
  });
  t.after(() => h.window.SisAuth.pararInatividade());

  let logouts = 0;
  let expirou = 0;
  h.window.DB = {
    sessaoInatividadeMinutos: async () => 360,
    logoutPorInatividade: async () => { logouts += 1; },
  };

  h.window.SisAuth.iniciarInatividade({ aoExpirar: () => { expirou += 1; } });
  await aguardar(() => expirou > 0);

  assert.equal(logouts, 1);
  assert.equal(expirou, 1);
  assert.equal(h.localStorage.getItem(CHAVE_ATIVIDADE), null);
});

test('sessao dentro do prazo continua ativa e atualiza a ultima atividade', async (t) => {
  const agora = Date.now();
  const ultimaAtividade = agora - (60 * 60 * 1000);
  const h = carregarScripts(['js/core/auth-ui.js'], {
    localStorage: { [CHAVE_ATIVIDADE]: String(ultimaAtividade) },
  });
  t.after(() => h.window.SisAuth.pararInatividade());

  let logouts = 0;
  h.window.DB = {
    sessaoInatividadeMinutos: async () => 360,
    logoutPorInatividade: async () => { logouts += 1; },
  };

  h.window.SisAuth.iniciarInatividade({ aoExpirar: () => {} });
  await aguardar(() => Number(h.localStorage.getItem(CHAVE_ATIVIDADE)) > ultimaAtividade);

  assert.equal(logouts, 0);
  assert.ok(Number(h.localStorage.getItem(CHAVE_ATIVIDADE)) > ultimaAtividade);
});
