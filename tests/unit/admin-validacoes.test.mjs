/**
 * Fase 4.1b — validacoes de formulario:
 *   - URL https:// (sem quebrar legado);
 *   - aviso de duplicidade por nome normalizado;
 *   - limites de tamanho de campos (500 / 10.000).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

function utils() {
  return carregarScripts(['js/core/utils.js'], { supabase: false }).get('SisUtils');
}

function montarCampo(valor = '') {
  const field = criarElemento('div');
  const input = criarElemento('input');
  input.value = valor;
  input.closest = (seletor) => (String(seletor).includes('.form-group') || String(seletor).includes('.field') ? field : null);
  field.querySelector = (seletor) =>
    seletor === '.field-error-msg'
      ? field.children.find((filho) => filho.className === 'field-error-msg') || null
      : null;
  return { field, input };
}

function montarAdmin(elementos = {}) {
  const base = {
    'login-email': criarElemento('input'),
    'login-senha': criarElemento('input'),
    modal: criarElemento('div'),
    'modal-box': criarElemento('div'),
    'modal-content': criarElemento('div'),
    'unsaved-bar': criarElemento('div'),
  };
  const h = carregarScripts(
    ['js/core/utils.js', 'js/admin/list-controller.js', 'db.js', 'admin.js'],
    { supabase: false, elementos: { ...base, ...elementos } },
  );
  h.run(`
    window.__toasts = [];
    toast = (msg, tipo) => { window.__toasts.push({ msg, tipo }); };
  `);
  return h;
}

/* ------------------------------------------------------------------ */
/* Helpers puros                                                       */
/* ------------------------------------------------------------------ */

test('normalizarNomeRegistro ignora caixa, acentos e espacos extras', () => {
  const u = utils();
  assert.equal(u.normalizarNomeRegistro('  Ação   de Poda '), 'acao de poda');
  assert.equal(u.normalizarNomeRegistro(null), '');
});

test('encontrarRegistroDuplicado acha o mesmo nome e ignora o proprio id', () => {
  const u = utils();
  const itens = [
    { id: 1, titulo: 'Ação de Poda' },
    { id: 2, titulo: 'Outro' },
  ];
  const dup = u.encontrarRegistroDuplicado(itens, 0, 'acao de poda', 'titulo');
  assert.equal(dup.id, 1);
  assert.equal(u.encontrarRegistroDuplicado(itens, 1, 'Ação de Poda', 'titulo'), null);
  assert.equal(u.encontrarRegistroDuplicado(itens, 0, 'Inexistente', 'titulo'), null);
});

test('validarUrlHttps aceita vazio/https e rejeita http, javascript e URL invalida', () => {
  const u = utils();
  assert.equal(u.validarUrlHttps(''), '');
  assert.equal(u.validarUrlHttps('https://exemplo.gov.br/sistema'), '');
  assert.match(u.validarUrlHttps('http://exemplo.gov.br'), /https:\/\//i);
  assert.match(u.validarUrlHttps('javascript:alert(1)'), /https:\/\//i);
  assert.match(u.validarUrlHttps('nao-e-url'), /https:\/\//i);
});

test('validarLimitesTexto bloqueia titulo/URL >500 e descricao >10.000, inclusive aninhado', () => {
  const u = utils();
  assert.equal(u.validarLimitesTexto({ titulo: 'a'.repeat(500), descricao: 'b'.repeat(10000) }), '');
  assert.match(u.validarLimitesTexto({ titulo: 'a'.repeat(501) }), /500/);
  assert.match(u.validarLimitesTexto({ url: 'https://x/' + 'a'.repeat(500) }), /500/);
  assert.match(u.validarLimitesTexto({ descricao: 'b'.repeat(10001) }), /10\.000/);
  assert.match(u.validarLimitesTexto({ passos: [{ texto: 'b'.repeat(10001) }] }), /10\.000/);
  assert.match(u.validarLimitesTexto({ etapas: [{ titulo: 'c'.repeat(501) }] }), /500/);
});

/* ------------------------------------------------------------------ */
/* URL no formulario (legado preservado)                               */
/* ------------------------------------------------------------------ */

test('validarUrlCampoV2: nova URL http e bloqueada com erro inline', () => {
  const campo = montarCampo('http://exemplo.gov.br');
  const h = montarAdmin({ 's-url': campo.input });
  const ok = h.get('validarUrlCampoV2')('s-url', '');
  assert.equal(ok, false);
  assert.equal(campo.field.classList.contains('field-error'), true);
  assert.match(campo.field.querySelector('.field-error-msg').textContent, /https:\/\//i);
});

test('validarUrlCampoV2: URL legada http inalterada e permitida; https nova passa', () => {
  const campo = montarCampo('http://legado.gov.br');
  const h = montarAdmin({ 's-url': campo.input });
  assert.equal(h.get('validarUrlCampoV2')('s-url', 'http://legado.gov.br'), true);
  assert.equal(campo.field.classList.contains('field-error'), false);

  campo.input.value = 'https://novo.gov.br';
  assert.equal(h.get('validarUrlCampoV2')('s-url', 'http://legado.gov.br'), true);
});

/* ------------------------------------------------------------------ */
/* salvarComFeedback: duplicidade e limites                            */
/* ------------------------------------------------------------------ */

test('salvarComFeedback: duplicidade pede confirmacao e cancela sem salvar', async () => {
  const h = montarAdmin({});
  h.run(`
    window.__salvou = false;
    window.__confirmou = false;
    DB.get = () => [{ id: 1, titulo: 'Aviso repetido' }];
    DB.save = async () => { window.__salvou = true; return { id: 2 }; };
    window.confirm = (msg) => { window.__confirmou = msg; return false; };
  `);
  const ok = await h.get('salvarComFeedback')('avisos', 0, { titulo: 'aviso repetido' });
  assert.equal(ok, false);
  assert.equal(h.window.__salvou, false);
  assert.match(h.window.__confirmou, /já existe|ja existe/i);
});

test('salvarComFeedback: duplicidade confirmada salva normalmente', async () => {
  const h = montarAdmin({});
  h.run(`
    window.__salvou = false;
    DB.get = () => [{ id: 1, titulo: 'Aviso repetido' }];
    DB.save = async () => { window.__salvou = true; return { id: 2 }; };
    window.confirm = () => true;
  `);
  const ok = await h.get('salvarComFeedback')('avisos', 0, { titulo: 'Aviso repetido' });
  assert.equal(ok, true);
  assert.equal(h.window.__salvou, true);
});

test('salvarComFeedback: bloqueia campo acima do limite antes de chamar o banco', async () => {
  const h = montarAdmin({});
  h.run(`
    window.__salvou = false;
    DB.save = async () => { window.__salvou = true; return { id: 2 }; };
  `);
  let erro = '';
  const ok = await h.get('salvarComFeedback')('avisos', 0, { titulo: 'a'.repeat(501) }, {
    aoErro: (msg) => { erro = msg; },
  });
  assert.equal(ok, false);
  assert.equal(h.window.__salvou, false);
  assert.match(erro, /500/);
});
