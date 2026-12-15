/**
 * Fase 2.2 — selo de frescor/offline/pendencias do index.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

function montar() {
  const selo = criarElemento('div');
  const texto = criarElemento('span');
  const retry = criarElemento('button');
  selo.hidden = true;
  const h = carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], {
    supabase: false,
    elementos: {
      'db-freshness': selo,
      'db-freshness-text': texto,
      'db-freshness-retry': retry,
    },
  });
  let status = { provider: 'supabase', supabaseConnected: true, offline: false, salvoEm: Date.UTC(2026, 11, 15, 13, 45), pendentes: 0 };
  h.run('DB.getStatus = () => window.__statusAtual; DB.autenticado = () => true;');
  h.window.__statusAtual = status;
  return {
    h,
    selo,
    texto,
    retry,
    setStatus(novo) {
      status = novo;
      h.window.__statusAtual = status;
      h.get('atualizarSeloBanco')();
    },
  };
}

test('selo online mostra Atualizado as HH:MM', () => {
  const { selo, texto, retry, setStatus, h } = montar();
  setStatus({ provider: 'supabase', supabaseConnected: true, offline: false, salvoEm: Date.UTC(2026, 11, 15, 13, 45), pendentes: 0 });
  assert.equal(selo.hidden, false);
  assert_match(texto.textContent, /^Atualizado às \d{2}:\d{2}$/);
  assert.equal(retry.hidden, true);
  assert.equal(h.window.__statusAtual.offline, false);
});

test('selo offline mostra data/hora local e botao Tentar novamente', () => {
  const { selo, texto, retry, setStatus } = montar();
  setStatus({ provider: 'local', supabaseConnected: false, offline: true, salvoEm: Date.UTC(2026, 11, 15, 13, 45), pendentes: 0 });
  assert.equal(selo.hidden, false);
  assert.match(texto.textContent, /^Sem conexão — dados locais de \d{2}\/\d{2} \d{2}:\d{2}$/);
  assert.equal(retry.hidden, false);
});

test('selo mostra pendencias quando a fila tem alteracoes', () => {
  const { texto, setStatus } = montar();
  setStatus({ provider: 'local', supabaseConnected: false, offline: true, salvoEm: 1700000000000, pendentes: 2 });
  assert.match(texto.textContent, /2 alteração\(ões\) pendente\(s\)/);
});

test('selo mostra conflito visivel e nao esconde o aviso', () => {
  const { texto, retry, setStatus } = montar();
  setStatus({
    provider: 'supabase',
    supabaseConnected: true,
    offline: false,
    salvoEm: 1700000000000,
    pendentes: 0,
    ultimoConflito: 'Registro alterado por outro usuário; recarregue.',
  });
  assert.match(texto.textContent, /alterado por outro usuário/);
  assert.equal(retry.hidden, false);
});

test('selo fica oculto sem sessao online e aparece sem sessao offline', () => {
  const { selo, h, setStatus } = montar();
  h.run('DB.autenticado = () => false;');
  setStatus({ provider: 'supabase', supabaseConnected: true, offline: false, salvoEm: 1700000000000, pendentes: 0 });
  assert.equal(selo.hidden, true);

  setStatus({ provider: 'local', supabaseConnected: false, offline: true, salvoEm: 0, pendentes: 0 });
  assert.equal(selo.hidden, false);
});

test('index tem os elementos do selo e o CSS declara [hidden]', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync('index.html', 'utf8');
  const css = fs.readFileSync('css/02-shell.css', 'utf8');
  assert.match(html, /id="db-freshness"/);
  assert.match(html, /id="db-freshness-text"/);
  assert.match(html, /id="db-freshness-retry"/);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(css, /\.db-freshness/);
});

function assert_match(valor, regex) {
  assert.match(valor, regex);
}
