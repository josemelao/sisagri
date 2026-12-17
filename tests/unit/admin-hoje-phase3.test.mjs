/**
 * Fase 3 — Admin "Hoje": helpers puros dos cards.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

async function montar(dados = {}) {
  const h = carregarScripts(['js/core/utils.js', 'js/admin/list-controller.js', 'db.js', 'admin.js'], {
    supabase: false,
    dadosIniciais: dados,
    elementos: {
      'login-email': criarElemento('input'),
      'login-senha': criarElemento('input'),
      modal: criarElemento('div'),
    },
  });
  await h.get('dbInit')();
  return h;
}

test('rascunho e fail-closed: ausente ou draft conta; publicado nao', async () => {
  const h = await montar();
  const ehRascunho = h.get('registroEhRascunho');
  assert.equal(ehRascunho({ id: 1 }), true);
  assert.equal(ehRascunho({ publish_status: 'draft' }), true);
  assert.equal(ehRascunho({ publish_status: 'published' }), false);
});

test('classificarCadastroIncompleto cobre regras explicitas', async () => {
  const h = await montar();
  const regras = h.get('classificarCadastroIncompleto');

  assert.ok(regras('arquivos', { id: 1, nome: 'Sem origem' }).includes('arquivo sem origem'));
  assert.ok(regras('arquivos', { id: 2, nome: 'Sem tags', storage_path: 'x' }).includes('arquivo sem tags'));
  assert.ok(regras('arquivos', { id: 3, nome: 'Http', url: 'http://x', tags: ['a'] }).some((r) => r.includes('fora de https://')));
  assert.equal(regras('arquivos', { id: 4, nome: 'Ok', url: 'https://x', tags: ['a'] }).length, 0);

  assert.ok(regras('sistemas', { id: 1, nome: 'Sem desc', url: 'https://x' }).some((r) => r.includes('sem descricao')));
  assert.ok(regras('sistemas', { id: 2, descricao: 'ok' }).some((r) => r.includes('sem url')));
  assert.equal(regras('sistemas', { id: 3, url: 'https://x', descricao: 'ok' }).length, 0);

  assert.ok(regras('servicos', { id: 1, nome: 'Sem tudo' }).includes('servico sem descricao'));
  assert.ok(regras('servicos', { id: 1, nome: 'Sem tudo' }).includes('servico sem como solicitar'));
  assert.ok(regras('acessoRapido', { id: 1, titulo: 'Http', url: 'http://x' }).some((r) => r.includes('fora de https://')));

  assert.ok(regras('agendaEventos', { id: 1, titulo: 'Invertido', data: '2026-12-20', data_fim: '2026-12-18' }).some((r) => r.includes('data final anterior')));
  assert.ok(regras('agendaEventos', { id: 2, titulo: '', data: '2026-12-20' }).some((r) => r.includes('sem titulo')));
  assert.ok(regras('agendaEventos', { id: 3, titulo: 'Ruim', data: 'x' }).some((r) => r.includes('data invalida')));
  assert.equal(regras('agendaEventos', { id: 4, titulo: 'Ok', data: '2026-12-20' }).length, 0);
});

test('eventoDentroProximos7Dias e feriasAtivasHoje usam data local', async () => {
  const h = await montar();
  const evento7 = h.get('eventoDentroProximos7Dias');
  const feriasHoje = h.get('feriasAtivasHoje');
  const agora = new Date(2026, 11, 15, 10, 0, 0);

  assert.equal(evento7({ data: '2026-12-15', hora: '09:00' }, agora), true);
  assert.equal(evento7({ data: '2026-12-22' }, agora), true);
  assert.equal(evento7({ data: '2026-12-23' }, agora), false);
  assert.equal(evento7({ data: '2026-12-14' }, agora), false);
  assert.equal(evento7({ data: 'invalida' }, agora), false);

  assert.equal(feriasHoje({ periodo_inicio: '2026-12-10', periodo_fim: '2026-12-20' }, agora), true);
  assert.equal(feriasHoje({ periodo_inicio: '2026-12-16', periodo_fim: '2026-12-20' }, agora), false);
  assert.equal(feriasHoje({ periodo_inicio: '2026-12-01', periodo_fim: '2026-12-14' }, agora), false);
  assert.equal(feriasHoje({}, agora), false);
});

test('validarPeriodoEvento bloqueia data/hora final anterior', async () => {
  const h = await montar();
  const validar = h.get('validarPeriodoEvento');

  assert.match(validar({ tipo: 'evento', data: '2026-12-17', data_fim: '2026-12-16' }), /data final/i);
  assert.match(validar({ tipo: 'evento', data: '2026-12-17', hora: '15:00', hora_fim: '14:00' }), /hora final/i);
  assert.equal(validar({ tipo: 'evento', data: '2026-12-17', data_fim: '2026-12-18', hora: '15:00', hora_fim: '09:00' }), '');
  assert.equal(validar({ tipo: 'evento', data: '2026-12-17', data_fim: '2026-12-17', hora: '09:00', hora_fim: '10:00' }), '');
  assert.equal(validar({ tipo: 'prazo', data_fim: '2026-12-16' }), '');
});

test('calcularResumoHoje agrupa rascunhos, revisao, proximos e ferias', async () => {
  const h = await montar({
    avisos: [
      { id: 1, titulo: 'Rascunho novo', publish_status: 'draft', updated_at: '2026-12-10T00:00:00Z' },
      { id: 2, titulo: 'Aviso antigo', publish_status: 'published', updated_at: '2025-01-01T00:00:00Z' },
    ],
    manuais: [
      { id: 3, titulo: 'Manual antigo', publish_status: 'published', updated_at: '2025-01-01T00:00:00Z' },
      { id: 4, titulo: 'Manual sem data', publish_status: 'published' },
    ],
    agendaEventos: [
      { id: 10, titulo: 'Hoje', data: '2026-12-15', hora: '09:00', updated_at: '2026-12-10T00:00:00Z', publish_status: 'published' },
      { id: 11, titulo: 'Daqui 8', data: '2026-12-23', updated_at: '2026-12-10T00:00:00Z', publish_status: 'published' },
    ],
    escalaFerias: [
      { id: 20, nome: 'Ana', cargo: 'Fiscal', periodo_inicio: '2026-12-10', periodo_fim: '2026-12-20', updated_at: '2026-12-10T00:00:00Z', publish_status: 'published' },
    ],
  });
  const resumo = h.get('calcularResumoHoje')(new Date(2026, 11, 15, 10, 0, 0));

  assert.equal(resumo.rascunhos.some((r) => r.titulo === 'Rascunho novo'), true);
  assert.equal(resumo.desatualizados.some((r) => r.titulo === 'Manual antigo'), true);
  assert.equal(resumo.desatualizados.some((r) => r.titulo === 'Aviso antigo'), false);
  assert.equal(resumo.semData, 1);
  assert.equal(resumo.proximos7.length, 1);
  assert.equal(resumo.proximos7[0].titulo, 'Hoje');
  assert.equal(resumo.feriasHoje.length, 1);
  assert.equal(resumo.feriasHoje[0].nome, 'Ana');
});
