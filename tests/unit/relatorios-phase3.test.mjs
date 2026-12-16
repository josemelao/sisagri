/**
 * Fase 3 — relatorios: PII mascarada/revelada e CSV.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

const DADOS = {
  funcionarios: [{
    id: 1,
    nome: 'Ana Teste',
    cargo: 'Fiscal',
    matricula: 'MAT-001',
    telefone: '61 99999-0000',
    email: 'ana@exemplo.test',
    cpf: '111.222.333-44',
    departamento: 'Defesa',
    publish_status: 'published',
  }],
  veiculos: [{
    id: 1,
    nome: 'Caminhao',
    tipo: 'Caminhao',
    marca: 'Marca',
    modelo: 'Modelo',
    ano: 2024,
    placa: 'ABC1D23',
    patrimonio: 'P-01',
    chassi: 'CHASSI-SENSIVEL',
    renavam: 'RENAVAM-SENSIVEL',
    combustivel: 'Diesel',
    publish_status: 'published',
  }],
  servicos: [{
    id: 1,
    nome: 'Servico Teste',
    categoria: 'Trator',
    publico: 'Produtores',
    como_solicitar: 'Sede',
    prazo: '30 dias',
    descricao: 'Descricao',
    publish_status: 'published',
  }],
};

async function montar() {
  const area = criarElemento('div');
  const grid = criarElemento('div');
  const view = criarElemento('div');
  const h = carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], {
    supabase: false,
    dadosIniciais: DADOS,
    elementos: {
      'relatorio-print-area': area,
      'relatorios-grid': grid,
      'relatorio-view': view,
      'relatorio-print-btn': criarElemento('button'),
      'relatorio-pii-btn': criarElemento('button'),
      'relatorio-csv-btn': criarElemento('button'),
    },
  });
  await h.get('_initLocal')();
  h.run('_acessoLeitura = true; _acessoInterno = false; _autenticado = true; _usuarioAtual = { id: "u1", email: "servidor@teste" };');
  h.get('carregarDados')();
  return { h, area };
}

test('relatorio de funcionarios mascara PII por padrao e revela com o toggle', async () => {
  const { h, area } = await montar();
  h.get('openRelatorio')('funcionarios');
  assert.match(h.get('relatorioAtivoTipo'), /funcionarios/);
  assert.doesNotMatch(area.innerHTML, /111\.222\.333-44/);
  assert.doesNotMatch(area.innerHTML, /ana@exemplo\.test/);
  assert.match(area.innerHTML, /\*\*\*\.\*\*\*\.\*\*\*-\*\*/);

  h.get('alternarPii')();
  assert.match(area.innerHTML, /111\.222\.333-44/);
  assert.match(area.innerHTML, /ana@exemplo\.test/);
});

test('CSV de funcionarios usa mascara por padrao e valor real quando revelado', async () => {
  const { h } = await montar();
  h.get('openRelatorio')('funcionarios');
  let csv = h.get('montarCSVRelatorio')('funcionarios');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /Telefone;E-mail;CPF/);
  assert.match(csv, /\*\*\*\*\*\@\*\*\*|\*\*\*@\*\*\*/);
  assert.ok(!csv.includes('111.222.333-44'));
  assert.ok(!csv.includes('ana@exemplo.test'));
  assert.ok(!csv.includes('61 99999-0000'));

  h.get('alternarPii')();
  csv = h.get('montarCSVRelatorio')('funcionarios');
  assert.ok(csv.includes('111.222.333-44'));
  assert.ok(csv.includes('ana@exemplo.test'));
});

test('CSV de veiculos mascara chassi/RENAVAM e revela com toggle', async () => {
  const { h } = await montar();
  h.get('openRelatorio')('veiculos');
  let csv = h.get('montarCSVRelatorio')('veiculos');
  assert.ok(!csv.includes('CHASSI-SENSIVEL'));
  assert.ok(!csv.includes('RENAVAM-SENSIVEL'));

  h.get('alternarPii')();
  csv = h.get('montarCSVRelatorio')('veiculos');
  assert.ok(csv.includes('CHASSI-SENSIVEL'));
  assert.ok(csv.includes('RENAVAM-SENSIVEL'));
});

test('CSV de relatorios em blocos usa colunas Bloco;Campo;Valor', async () => {
  const { h } = await montar();
  const csv = h.get('montarCSVRelatorio')('servicos');
  assert.match(csv.replace(/^\uFEFF/, ''), /^Bloco;Campo;Valor/);
  assert.ok(csv.includes('Servico Teste'));
  assert.ok(csv.includes('Como solicitar'));
});

test('reset do relatorio volta ao padrao mascarado e nome do CSV tem data', async () => {
  const { h } = await montar();
  h.get('openRelatorio')('funcionarios');
  h.get('alternarPii')();
  assert.equal(h.get('piiRevelado'), true);
  h.get('resetRelatoriosView')();
  assert.equal(h.get('piiRevelado'), false);
  assert.match(h.get('nomeArquivoCSVRelatorio')('funcionarios'), /^relatorio-funcionarios-\d{4}-\d{2}-\d{2}\.csv$/);
});
