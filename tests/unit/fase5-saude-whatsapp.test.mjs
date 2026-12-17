/**
 * Fase 5 — 5.1 (revisao de conteudo) e 5.4 (texto para WhatsApp).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

function carregarUtils() {
  return carregarScripts(['js/core/utils.js'], { supabase: false }).get('SisUtils');
}

async function montarAdmin(dados = {}) {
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

/* ------------------------------------------------------------------ */
/* 5.4 — texto para WhatsApp                                           */
/* ------------------------------------------------------------------ */

test('montarTextoWhatsAppServico: usa etapas do processo como passo a passo numerado', () => {
  const u = carregarUtils();
  const texto = u.montarTextoWhatsAppServico({
    nome: 'Corte e Poda',
    descricao: 'Servico para solicitacao de corte ou poda.',
    publico: 'Produtores rurais e populacao urbana',
    documentos: [{ nome: 'Requerimento de Corte ou Poda' }, 'Documento com foto'],
    como_solicitar: 'Entregar no setor de Agricultura.',
    prazo: '5 dias uteis',
    obs: 'Nao incluir observacoes longas no resumo.',
  }, {
    etapas: [
      { titulo: 'Protocolar o requerimento' },
      { titulo: 'Aguardar a vistoria tecnica' },
      { titulo: 'Acompanhar a autorizacao e execucao' },
    ],
  });

  assert.match(texto, /^\*Corte e Poda\*/);
  assert.match(texto, /Documentos necessários:\n• Requerimento de Corte ou Poda\n• Documento com foto/);
  assert.match(texto, /Passo a passo:\n1\. Protocolar o requerimento\n2\. Aguardar a vistoria tecnica\n3\. Acompanhar a autorizacao e execucao/);
  assert.match(texto, /Prazo estimado: 5 dias uteis/);
  assert.doesNotMatch(texto, /undefined/);
  assert.doesNotMatch(texto, /observacoes longas/i);
});

test('montarTextoWhatsAppServico: sem processo usa Como solicitar sem inventar passos', () => {
  const u = carregarUtils();
  const texto = u.montarTextoWhatsAppServico({
    nome: 'Abertura de processo',
    descricao: 'Abertura de processo administrativo.',
    publico: 'Cidadaos',
    documentos: ['Documento de identidade'],
    como_solicitar: 'Comparecer ao setor de protocolo.',
    prazo: '10 dias',
  });
  assert.match(texto, /Como solicitar: Comparecer ao setor de protocolo\./);
  assert.doesNotMatch(texto, /Passo a passo:/);
});

test('montarTextoWhatsAppServico: limita tamanho e lida com campos vazios', () => {
  const u = carregarUtils();
  const texto = u.montarTextoWhatsAppServico({
    nome: 'Servico longo',
    descricao: 'a'.repeat(2000),
  });
  assert.ok(texto.length <= 1500, 'texto deveria caber em um resumo de WhatsApp');
  assert.match(texto, /…/);
  assert.doesNotMatch(texto, /undefined|null/);
  assert.equal(u.montarTextoWhatsAppServico(null, null), '');
});

/* ------------------------------------------------------------------ */
/* 5.1 — revisao de conteudo                                           */
/* ------------------------------------------------------------------ */

test('calcularResumoHoje: só colecoes periodicas entram em revisao; atemporais ficam fora', async () => {
  const h = await montarAdmin({
    manuais: [
      { id: 1, titulo: 'Manual antigo', publish_status: 'published', updated_at: '2025-01-01T00:00:00Z' },
      { id: 2, titulo: 'Manual revisado', publish_status: 'published', updated_at: '2025-01-01T00:00:00Z' },
      { id: 3, titulo: 'Manual dispensado', publish_status: 'published', updated_at: '2025-01-01T00:00:00Z' },
      { id: 4, titulo: 'Manual sem data', publish_status: 'published' },
    ],
    infoMunicipio: [
      { id: 5, titulo: 'Informacao atemporal', publish_status: 'published', updated_at: '2024-01-01T00:00:00Z' },
    ],
    avisos: [
      { id: 6, titulo: 'Aviso historico', publish_status: 'published', updated_at: '2024-01-01T00:00:00Z' },
    ],
  });
  const agora = new Date(2026, 11, 17, 10, 0, 0);
  const revisoes = [
    { tabela: 'manuais', registro_id: 2, revisado_em: '2026-12-01T00:00:00Z', revisao_desativada: false },
    { tabela: 'manuais', registro_id: 3, revisado_em: '2026-12-01T00:00:00Z', revisao_desativada: true },
  ];
  const resumo = h.get('calcularResumoHoje')(agora, revisoes);

  assert.equal(resumo.desatualizados.map((d) => d.titulo).join(','), 'Manual antigo');
  assert.equal(resumo.revisoesDesativadas.map((d) => d.titulo).join(','), 'Manual dispensado');
  assert.equal(resumo.desatualizados.some((d) => d.titulo === 'Informacao atemporal'), false);
  assert.equal(resumo.desatualizados.some((d) => d.titulo === 'Aviso historico'), false);
  assert.equal(resumo.semData, 1);
});

test('calcularResumoHoje: revisado recentemente reinicia o prazo de 6 meses', async () => {
  const h = await montarAdmin({
    processos: [
      { id: 10, titulo: 'Processo revisado', publish_status: 'published', updated_at: '2024-01-01T00:00:00Z' },
    ],
  });
  const agora = new Date(2026, 11, 17, 10, 0, 0);
  const resumo = h.get('calcularResumoHoje')(agora, [
    { tabela: 'processos', registro_id: 10, revisado_em: '2026-10-01T00:00:00Z', revisao_desativada: false },
  ]);
  assert.equal(resumo.desatualizados.length, 0);
});

/* ------------------------------------------------------------------ */
/* DB.revisoes                                                         */
/* ------------------------------------------------------------------ */

test('DB.revisoes: rejeita tabela fora da allowlist e salva revisao valida', async () => {
  const chamadas = [];
  const cliente = {
    from: (tabela) => ({
      select: async () => ({ data: [], error: null }),
      upsert: (payload, opts) => ({
        select: () => ({
          single: async () => {
            chamadas.push({ tabela, payload, opts });
            return { data: payload, error: null };
          },
        }),
      }),
    }),
  };
  const h = carregarScripts(['js/core/utils.js', 'db.js'], { supabase: false, cliente });
  h.run('_sb = window.__clienteFake; _usuarioAtual = { email: "admin@teste" };');
  const DB = h.get('DB');

  const invalida = await DB.revisoes.marcar('avisos', 1);
  assert.equal(invalida.ok, false);
  assert.equal(chamadas.length, 0);

  const salva = await DB.revisoes.marcar('manuais', 7);
  assert.equal(salva.ok, true);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].tabela, 'revisoes_conteudo');
  assert.equal(chamadas[0].payload.tabela, 'manuais');
  assert.equal(chamadas[0].payload.registro_id, 7);
  assert.equal(chamadas[0].payload.revisado_por, 'admin@teste');
  assert.equal(chamadas[0].opts.onConflict, 'tabela,registro_id');
});
