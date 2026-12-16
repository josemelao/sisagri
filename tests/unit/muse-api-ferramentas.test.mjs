/**
 * Muse API: contrato puro das ferramentas MCP somente leitura.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITE_PADRAO,
  LIMITE_MAXIMO,
  NOMES_FERRAMENTAS,
  DEFINICOES_FERRAMENTAS,
  validarEntrada,
  montarRespostaPaginada,
  validarDataISO,
} from '../../supabase/functions/muse-api/ferramentas.mjs';

const NOMES_ESPERADOS = [
  'listar_funcionarios',
  'consultar_veiculos',
  'consultar_agenda',
  'consultar_ferias',
  'buscar_arquivos',
  'obter_link_arquivo',
  'buscar_servicos',
];

const CAMPOS_PROIBIDOS = [
  'cpf', 'telefone', 'email', 'chassi', 'renavam',
  'storage_path', 'storage_bucket', 'publish_status', 'updated_at',
];

test('catalogo expoe exatamente as 7 ferramentas read-only', () => {
  assert.equal(LIMITE_PADRAO, 50);
  assert.equal(LIMITE_MAXIMO, 100);
  assert.deepEqual(NOMES_FERRAMENTAS, NOMES_ESPERADOS);
  assert.deepEqual(DEFINICOES_FERRAMENTAS.map((d) => d.name), NOMES_ESPERADOS);

  for (const def of DEFINICOES_FERRAMENTAS) {
    assert.equal(typeof def.description, 'string');
    assert.ok(def.description.length > 20);
    assert.equal(def.inputSchema.type, 'object');
    assert.equal(def.inputSchema.additionalProperties, false);
    assert.deepEqual(def.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });

    const texto = JSON.stringify(def.inputSchema);
    for (const proibido of CAMPOS_PROIBIDOS) {
      assert.ok(!texto.includes(`"${proibido}"`), `${def.name} expoe ${proibido}`);
    }
  }
});

test('listar_funcionarios valida defaults, termo e ordenacao', () => {
  assert.deepEqual(validarEntrada('listar_funcionarios', {}), {
    ok: true,
    valor: { ordenar_por: 'nome', ordem: 'asc', pagina: 1, limite: 50 },
  });

  const aceito = validarEntrada('listar_funcionarios', {
    termo: '  João D\'Ávila  ',
    ordenar_por: 'lotacao',
    ordem: 'desc',
    pagina: 2,
    limite: 100,
  });
  assert.equal(aceito.ok, true);
  assert.equal(aceito.valor.termo, 'João D\'Ávila');
  assert.equal(aceito.valor.ordenar_por, 'lotacao');
  assert.equal(aceito.valor.ordem, 'desc');
  assert.equal(aceito.valor.pagina, 2);
  assert.equal(aceito.valor.limite, 100);

  for (const args of [
    { termo: 'Ana, (x)' },
    { termo: '50%' },
    { termo: 'a\\b' },
    { termo: 'a*b' },
    { termo: 'x'.repeat(81) },
    { ordenar_por: 'cpf' },
    { pagina: 0 },
    { pagina: 1.5 },
    { limite: 101 },
    { ordem: 'aleatoria' },
    { foo: 1 },
  ]) {
    const r = validarEntrada('listar_funcionarios', args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('consultar_veiculos valida placa, tipo e ordenacao', () => {
  assert.deepEqual(validarEntrada('consultar_veiculos', {}), {
    ok: true,
    valor: { ordenar_por: 'nome', ordem: 'asc', pagina: 1, limite: 50 },
  });

  const aceito = validarEntrada('consultar_veiculos', {
    termo: 'trator',
    placa: 'ABC1D23',
    tipo: 'trator',
    ordenar_por: 'ano',
    ordem: 'desc',
    pagina: 1,
    limite: 10,
  });
  assert.equal(aceito.ok, true);
  assert.equal(aceito.valor.placa, 'ABC1D23');

  for (const args of [
    { placa: 'ABC 1D23' },
    { ordenar_por: 'cpf' },
    { limite: 101 },
    { termo: 'Ana, (x)' },
  ]) {
    const r = validarEntrada('consultar_veiculos', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('consultar_agenda exige data_inicio valida e intervalo coerente', () => {
  const semData = validarEntrada('consultar_agenda', {});
  assert.equal(semData.ok, false);
  assert.equal(semData.erro.codigo, 'parametro_invalido');

  assert.deepEqual(validarEntrada('consultar_agenda', { data_inicio: '2026-06-15' }), {
    ok: true,
    valor: { data_inicio: '2026-06-15', data_fim: '2026-06-15', pagina: 1, limite: 50 },
  });

  const intervalo = validarEntrada('consultar_agenda', {
    data_inicio: '2026-06-01',
    data_fim: '2026-06-30',
    termo: 'reuniao',
  });
  assert.equal(intervalo.ok, true);
  assert.equal(intervalo.valor.data_fim, '2026-06-30');
  assert.equal(intervalo.valor.termo, 'reuniao');

  for (const args of [
    { data_inicio: '2026-02-29' },
    { data_inicio: '2026-13-01' },
    { data_inicio: '2026-06-01', data_fim: '2026-05-01' },
    { data_inicio: '2026-06-01', termo: 'Ana, (x)' },
  ]) {
    const r = validarEntrada('consultar_agenda', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('consultar_ferias exige data_inicio e valida periodo', () => {
  assert.equal(validarEntrada('consultar_ferias', {}).ok, false);

  assert.deepEqual(validarEntrada('consultar_ferias', { data_inicio: '2026-06-01' }), {
    ok: true,
    valor: { data_inicio: '2026-06-01', data_fim: '2026-06-01', pagina: 1, limite: 50 },
  });

  const aceito = validarEntrada('consultar_ferias', {
    data_inicio: '2026-06-01',
    data_fim: '2026-06-30',
    limite: 100,
  });
  assert.equal(aceito.ok, true);

  for (const args of [
    { data_inicio: '2026-06-15', data_fim: '2026-06-01' },
    { data_inicio: '2026-02-29' },
    { data_inicio: '2026-06-01', termo: 'Ana, (x)' },
    { data_inicio: '2026-06-01', limite: 101 },
  ]) {
    const r = validarEntrada('consultar_ferias', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('buscar_arquivos valida tags, tipo e limite', () => {
  assert.deepEqual(validarEntrada('buscar_arquivos', {}), {
    ok: true,
    valor: { pagina: 1, limite: 20 },
  });

  const aceito = validarEntrada('buscar_arquivos', {
    termo: 'corte poda',
    tags: ['poda', 'corte'],
    tipo: 'pdf',
    pagina: 1,
    limite: 50,
  });
  assert.equal(aceito.ok, true);
  assert.deepEqual(aceito.valor.tags, ['poda', 'corte']);
  assert.equal(aceito.valor.limite, 50);

  for (const args of [
    { limite: 51 },
    { tags: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { tags: ['ok', ''] },
    { tags: ['x'.repeat(41)] },
    { tags: ['poda, (corte)'] },
    { tags: 'poda' },
    { termo: 'Ana, (x)' },
  ]) {
    const r = validarEntrada('buscar_arquivos', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('obter_link_arquivo exige id inteiro positivo e sem propriedades extras', () => {
  assert.deepEqual(validarEntrada('obter_link_arquivo', { id: 1 }), {
    ok: true,
    valor: { id: 1 },
  });

  for (const args of [
    {},
    { id: 0 },
    { id: -1 },
    { id: '1;drop' },
    { id: 1.5 },
    { id: '1' },
    { id: 1, extra: true },
  ]) {
    const r = validarEntrada('obter_link_arquivo', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('buscar_servicos valida termo, categoria e limite', () => {
  assert.deepEqual(validarEntrada('buscar_servicos', {}), {
    ok: true,
    valor: { pagina: 1, limite: 20 },
  });

  const aceito = validarEntrada('buscar_servicos', {
    termo: 'poda',
    categoria: 'Corte/Poda',
    limite: 50,
  });
  assert.equal(aceito.ok, true);
  assert.equal(aceito.valor.categoria, 'Corte/Poda');

  for (const args of [
    { limite: 51 },
    { categoria: 'Corte, (Poda)' },
    { termo: 'Ana, (x)' },
    { pagina: 0 },
  ]) {
    const r = validarEntrada('buscar_servicos', args);
    assert.equal(r.ok, false);
    assert.equal(r.erro.codigo, 'parametro_invalido');
  }
});

test('montarRespostaPaginada calcula tem_mais e aviso apenas quando vazio', () => {
  const vazio = montarRespostaPaginada({ total: 0, pagina: 1, limite: 50, itens: [] });
  assert.deepEqual(vazio, {
    total: 0,
    pagina: 1,
    limite: 50,
    tem_mais: false,
    itens: [],
    aviso: 'Nenhum registro encontrado.',
  });

  const comMais = montarRespostaPaginada({ total: 51, pagina: 1, limite: 50, itens: [] });
  assert.equal(comMais.tem_mais, true);
  assert.equal('aviso' in comMais, false);

  const exato = montarRespostaPaginada({ total: 50, pagina: 1, limite: 50, itens: [] });
  assert.equal(exato.tem_mais, false);
  assert.equal('aviso' in exato, false);
});

test('validarDataISO aceita ano bissexto e rejeita datas inexistentes', () => {
  assert.equal(validarDataISO('2024-02-29'), true);
  assert.equal(validarDataISO('2026-02-29'), false);
  assert.equal(validarDataISO('2026-13-01'), false);
  assert.equal(validarDataISO('2026-04-31'), false);
  assert.equal(validarDataISO(''), false);
  assert.equal(validarDataISO(null), false);
});
