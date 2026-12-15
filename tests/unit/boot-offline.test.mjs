/**
 * Fase 2.2 — timeout de boot, cache offline por identidade e status.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function criarClienteBoot(opcoes = {}) {
  const {
    sessao = null,
    papel = 'servidor',
    nuncaGetSession = false,
    nuncaRpc = false,
    nuncaLoad = false,
    dados = {},
  } = opcoes;
  let resolverLoad = null;
  let resolverRpc = null;

  const cliente = {
    auth: {
      getSession: async () => {
        if (nuncaGetSession) return new Promise(() => {});
        return { data: { session: sessao }, error: null };
      },
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
        listFactors: async () => ({ data: { totp: [] }, error: null }),
      },
    },
    rpc: async (nome) => {
      if (nuncaRpc) return new Promise((resolve) => { resolverRpc = resolve; });
      return { data: nome === 'meu_papel' ? papel : true, error: null };
    },
    from(tabela) {
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        limit: () => consulta,
        maybeSingle: async () => ({ data: null, error: null }),
        order: () => {
          if (nuncaLoad) {
            return new Promise((resolve) => {
              resolverLoad = () => resolve({ data: dados[tabela] || [], error: null });
            });
          }
          return Promise.resolve({ data: dados[tabela] || [], error: null });
        },
      };
      return consulta;
    },
    storage: {
      from: () => ({
        createSignedUrls: async () => ({ data: [], error: null }),
        createSignedUrl: async () => ({ data: null, error: null }),
      }),
    },
  };

  return {
    cliente,
    resolverRpc: (valor = 'servidor') => resolverRpc?.({ data: valor, error: null }),
    resolverLoad: () => resolverLoad?.(),
    hasResolverLoad: () => Boolean(resolverLoad),
  };
}

function montar(cliente, opcoes = {}) {
  const h = carregarScripts(['db.js'], {
    supabase: false,
    localStorage: opcoes.localStorage,
    dadosIniciais: opcoes.dadosIniciais,
  });
  h.window.supabase = { createClient: () => cliente };
  h.run('DB_CONFIG.BOOT_TIMEOUT_MS = 30;');
  return h;
}

const SESSAO_UID_1 = { user: { id: 'uid-1', email: 'servidor@teste' }, access_token: 'x' };

function cacheDe(uid, nome = 'Cache') {
  return {
    [`smader_db_v1:${uid}`]: JSON.stringify({
      funcionarios: [{ id: 1, nome, cargo: 'Fiscal', publish_status: 'published' }],
    }),
    [`smader_db_meta_v1:${uid}`]: JSON.stringify({
      salvoEm: 1700000000000,
      papel: 'servidor',
      atualizadoEm: '2023-11-14T22:13:20.000Z',
    }),
  };
}

test('timeout com sessao e cache usa cache por identidade e marca offline', async () => {
  const { cliente } = criarClienteBoot({ sessao: SESSAO_UID_1, nuncaRpc: true });
  const h = montar(cliente, { localStorage: cacheDe('uid-1') });
  const DB = h.get('DB');

  const inicio = Date.now();
  await h.get('dbInit')({ escopo: 'publico' });
  const decorrido = Date.now() - inicio;

  assert.ok(decorrido < 1000, `timeout deveria encerrar o boot rapido (levou ${decorrido}ms)`);
  assert.equal(DB.autenticado(), true);
  assert.equal(DB.papel, 'servidor');
  assert.equal(DB.get('funcionarios')[0].nome, 'Cache');
  const status = DB.getStatus();
  assert.equal(status.offline, true);
  assert.equal(status.salvoEm, 1700000000000);
  assert.equal(status.pendentes, 0);
  assert.equal(DB.motivoUltimoAcesso, 'offline_cache');
});

test('timeout com sessao sem cache nao vaza fallback publico', async () => {
  const { cliente } = criarClienteBoot({ sessao: SESSAO_UID_1, nuncaRpc: true });
  const h = montar(cliente, {
    dadosIniciais: { funcionarios: [{ id: 9, nome: 'Fallback', publish_status: 'published' }] },
  });
  const DB = h.get('DB');

  await h.get('dbInit')({ escopo: 'publico' });

  assert.equal(DB.autenticado(), false);
  assert.equal(DB.papel, null);
  assert.equal(DB.get('funcionarios').length, 0);
  assert.equal(DB.motivoUltimoAcesso, 'offline_sem_cache');
  const status = DB.getStatus();
  assert.equal(status.offline, true);
  assert.match(status.lastError, /sem dados locais/i);
});

test('timeout sem sessao offline nao le cache nem fallback', async () => {
  const { cliente } = criarClienteBoot({ nuncaGetSession: true });
  const h = montar(cliente, {
    localStorage: cacheDe('uid-1'),
    dadosIniciais: { funcionarios: [{ id: 9, nome: 'Fallback', publish_status: 'published' }] },
  });
  h.window.navigator.onLine = false;
  const DB = h.get('DB');

  await h.get('dbInit')({ escopo: 'publico' });

  assert.equal(DB.autenticado(), false);
  assert.equal(DB.get('funcionarios').length, 0);
  assert.equal(DB.motivoUltimoAcesso, 'offline_sem_sessao');
  assert.equal(DB.getStatus().offline, true);
});

test('resposta atrasada nao sobrescreve o cache offline', async () => {
  const { cliente, resolverLoad, hasResolverLoad } = criarClienteBoot({
    sessao: SESSAO_UID_1,
    nuncaLoad: true,
  });
  const h = montar(cliente, { localStorage: cacheDe('uid-1') });
  const DB = h.get('DB');

  await h.get('dbInit')({ escopo: 'publico' });
  assert.equal(DB.get('funcionarios')[0].nome, 'Cache');
  assert.equal(hasResolverLoad(), true, 'a carga lenta deveria ter comecado');

  resolverLoad();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(DB.get('funcionarios')[0].nome, 'Cache', 'resposta atrasada nao pode sobrescrever o cache');
});

test('boot online grava meta por identidade e status de frescor', async () => {
  const { cliente } = criarClienteBoot({
    sessao: { user: { id: 'uid-3', email: 'servidor@teste' }, access_token: 'x' },
    dados: {
      funcionarios: [{ id: 5, nome: 'Online', publish_status: 'published' }],
    },
  });
  const h = montar(cliente);
  const DB = h.get('DB');

  await h.get('dbInit')({ escopo: 'publico' });

  const status = DB.getStatus();
  assert.equal(status.provider, 'supabase');
  assert.equal(status.offline, false);
  assert.equal(typeof status.salvoEm, 'number');
  assert.equal(status.pendentes, 0);

  const meta = JSON.parse(h.localStorage.getItem('smader_db_meta_v1:uid-3') || 'null');
  assert.ok(meta, 'meta do cache deveria ser gravada');
  assert.equal(meta.papel, 'servidor');
  assert.equal(typeof meta.salvoEm, 'number');
});

test('limpar cache da identidade remove meta e cache', () => {
  const h = carregarScripts(['db.js'], { supabase: false, localStorage: cacheDe('uid-1') });
  h.get('_limparCacheIdentidade')('uid-1');
  assert.equal(h.localStorage.getItem('smader_db_meta_v1:uid-1'), null);
  assert.equal(h.localStorage.getItem('smader_db_v1:uid-1'), null);
});

test('getStatus expõe pendentes da fila atual', () => {
  const h = carregarScripts(['db.js'], {
    supabase: false,
    localStorage: {
      'smader_pending_writes_v1:local': JSON.stringify([
        { op: 'insert', colecao: 'processos', payload: { titulo: 'X' }, ts: 1 },
      ]),
    },
  });
  h.run('_modoPublico = false; _usuarioAtual = null;');
  const status = h.get('DB').getStatus();
  assert.equal(status.pendentes, 1);
  assert.equal('salvoEm' in status, true);
  assert.equal('offline' in status, true);
});
