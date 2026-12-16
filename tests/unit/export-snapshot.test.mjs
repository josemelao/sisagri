/**
 * Fase 2.1 — export seguro pelo painel.
 *
 * O arquivo baixado e um snapshot publico: somente registros publicados,
 * allowlist de colunas, sem PII, sem rascunho, sem escala de ferias, sem
 * configuracoes e sem URLs assinadas/base64.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { carregarScripts } from '../helpers/load-script.mjs';

const DADOS = {
  funcionarios: [
    {
      id: 1,
      nome: 'Ana Teste',
      cargo: 'Fiscal',
      matricula: 'MAT-001',
      lotacao: 'Defesa Agropecuaria',
      cpf: '111.222.333-44',
      telefone: '61 99999-0000',
      email: 'ana@exemplo.test',
      publish_status: 'published',
    },
    {
      id: 2,
      nome: 'Rascunho Teste',
      cpf: '999.888.777-66',
      publish_status: 'draft',
    },
  ],
  veiculos: [
    {
      id: 1,
      nome: 'Caminhao Teste',
      placa: 'ABC1D23',
      chassi: 'CHASSI-SENSIVEL',
      renavam: 'RENAVAM-SENSIVEL',
      publish_status: 'published',
    },
  ],
  manuais: [
    {
      id: 1,
      titulo: 'Manual Teste',
      passos: [
        {
          texto: 'Passo um',
          imagem: 'https://exemplo.supabase.co/storage/v1/object/sign/manuais-imagens-smader/manuais/1.png?token=SEGREDO',
          imagem_storage_path: 'manuais/1.png',
          imagem_storage_bucket: 'manuais-imagens-smader',
        },
      ],
      documentos: [
        { nome: 'Anexo', arquivo_data: 'data:application/pdf;base64,AAAA' },
      ],
      publish_status: 'published',
    },
  ],
  arquivos: [
    {
      id: 3,
      nome: 'Modelo',
      arquivo_nome: 'modelo.docx',
      storage_path: 'arquivos/modelo.docx',
      storage_bucket: 'arquivos-smader',
      permitir_preview_office: true,
      arquivo_data: 'data:application/msword;base64,BBBB',
      url: 'https://exemplo.supabase.co/storage/v1/object/sign/arquivos-smader/x?token=SEGREDO',
      publish_status: 'published',
    },
  ],
  processos: [{ id: 1, titulo: 'Processo Publicado', publish_status: 'published' }],
  sistemas: [{ id: 1, nome: 'CAF', url: 'https://caf.mda.gov.br/', publish_status: 'published' }],
  servicos: [{ id: 1, nome: 'Servico', publico: 'Produtores', publish_status: 'published' }],
  infoJuridico: [{ id: 1, titulo: 'Info', campos: [{ label: 'Site', valor: 'x' }], publish_status: 'published' }],
  infoMunicipio: [{ id: 1, titulo: 'Municipio', campos: [], publish_status: 'published' }],
  infoOrgaos: [{ id: 1, titulo: 'Orgao', campos: [], publish_status: 'published' }],
  avisos: [{ id: 1, titulo: 'Aviso', desc: 'Texto', publish_status: 'published' }],
  agendaEventos: [{ id: 1, titulo: 'Evento', data: '2026-12-20', publish_status: 'published' }],
  acessoRapido: [{ id: 1, titulo: 'Gmail', url: 'https://mail.google.com', publish_status: 'published' }],
  escalaFerias: [{ id: 1, nome: 'Ferias Sensivel', publish_status: 'published' }],
  layoutConfig: { instagramPosition: 'sidebar' },
};

async function montar() {
  const h = carregarScripts(['db.js'], { supabase: false, dadosIniciais: DADOS });
  await h.get('_initLocal')();
  return h;
}

function chavesRecursivas(valor, saida = []) {
  if (Array.isArray(valor)) {
    valor.forEach((item) => chavesRecursivas(item, saida));
  } else if (valor && typeof valor === 'object') {
    for (const [chave, filho] of Object.entries(valor)) {
      saida.push(chave);
      chavesRecursivas(filho, saida);
    }
  }
  return saida;
}

test('snapshot publico exclui PII, rascunho, escala, config e URLs assinadas', async () => {
  const h = await montar();
  const DB = h.get('DB');
  const snapshot = DB.montarSnapshotPublico();
  const texto = JSON.stringify(snapshot);

  assert.equal(snapshot.escalaFerias, undefined);
  assert.equal(snapshot.layoutConfig, undefined);
  assert.equal(snapshot.funcionarios.length, 1, 'rascunho nao pode entrar no snapshot');
  assert.equal(snapshot.funcionarios[0].matricula, 'MAT-001', 'matricula e publica e deve ser mantida');
  assert.equal(snapshot.veiculos.length, 1);
  assert.equal(snapshot.arquivos.length, 1);

  for (const proibida of [
    'cpf', 'telefone', 'email', 'chassi', 'renavam', 'arquivo_data',
    'url_assinada', 'imagem_url_assinada', 'foto_url', 'publish_status',
  ]) {
    assert.ok(!chavesRecursivas(snapshot).includes(proibida), `chave proibida no snapshot: ${proibida}`);
  }

  for (const valorProibido of [
    '111.222.333-44', '999.888.777-66', 'ana@exemplo.test', '61 99999-0000',
    'CHASSI-SENSIVEL', 'RENAVAM-SENSIVEL', 'Ferias Sensivel', 'SEGREDO',
    'data:application', 'object/sign/',
  ]) {
    assert.ok(!texto.includes(valorProibido), `valor sensivel vazou no snapshot: ${valorProibido}`);
  }

  assert.equal(snapshot.manuais[0].passos[0].imagem, undefined);
  assert.equal(snapshot.manuais[0].passos[0].imagem_storage_path, 'manuais/1.png');
  assert.equal(snapshot.manuais[0].documentos[0].arquivo_data, undefined);
  assert.equal(snapshot.arquivos[0].storage_path, 'arquivos/modelo.docx');
  assert.equal(snapshot.arquivos[0].permitir_preview_office, true);
  assert.equal(snapshot.sistemas[0].url, 'https://caf.mda.gov.br/');
});

test('gerarSnapshotPublicoJS traz cabecalho de snapshot publico e timestamp', async () => {
  const h = await montar();
  const DB = h.get('DB');
  const conteudo = DB.gerarSnapshotPublicoJS();

  assert.match(conteudo, /snapshot público — sem dados pessoais/i);
  assert.match(conteudo, /Gerado em \d{4}-\d{2}-\d{2}T/);
  assert.match(conteudo, /window\.DADOS_INICIAIS = \{/);
  assert.ok(!conteudo.includes('111.222.333-44'));
  assert.ok(!conteudo.includes('CHASSI-SENSIVEL'));
  assert.ok(!conteudo.includes('Ferias Sensivel'));
});

test('exportarDadosJS continua existindo como alias seguro', async () => {
  const h = await montar();
  const DB = h.get('DB');
  const resultado = await DB.exportarDadosJS({ baixar: false });

  assert.equal(resultado.nome, 'dados.js');
  assert.match(resultado.conteudo, /snapshot público — sem dados pessoais/i);
  assert.ok(!resultado.conteudo.includes('111.222.333-44'));
  assert.ok(!resultado.conteudo.includes('CHASSI-SENSIVEL'));
});

test('painel admin usa rotulo e explicacao de snapshot publico sem PII', () => {
  const html = fs.readFileSync('admin.html', 'utf8');
  assert.match(html, /Baixar snapshot público \(sem PII\)/);
  assert.match(html, /sem dados pessoais/i);
  assert.doesNotMatch(html, /Exportar dados\.js/);
});
