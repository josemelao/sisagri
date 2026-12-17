/**
 * Fase 4.1 — uploads e integridade.
 *
 * Fixa o contrato de:
 *   - allowlist de MIME/tamanho no cliente (`SisUtils.validarUpload`);
 *   - traducao de erros do Storage;
 *   - detector de vinculos antes da exclusao.
 *
 * Nao toca em rede nem em DOM real.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

function carregarUtils() {
  const h = carregarScripts(['js/core/utils.js'], { supabase: false });
  return h.get('SisUtils');
}

function carregarAdmin() {
  const elementos = {
    'login-email': criarElemento('input'),
    'login-senha': criarElemento('input'),
    modal: criarElemento('div'),
    'modal-box': criarElemento('div'),
    'modal-content': criarElemento('div'),
    'unsaved-bar': criarElemento('div'),
  };
  const h = carregarScripts(
    ['js/core/utils.js', 'js/admin/list-controller.js', 'db.js', 'admin.js'],
    { supabase: false, elementos },
  );
  h.run(`
    window.__modal = '';
    window.__toast = null;
    abrirModal = (html) => { window.__modal = html; };
    fecharModal = () => {};
    toast = (msg, tipo) => { window.__toast = { msg, tipo }; };
  `);
  return h;
}

/* ------------------------------------------------------------------ */
/* SisUtils.validarUpload                                              */
/* ------------------------------------------------------------------ */

test('uploadAceitos: arquivo aceita documento/imagem/zip e nao HTML/SVG/RAR', () => {
  const u = carregarUtils();
  const aceitos = u.uploadAceitos('arquivo');
  for (const item of ['.pdf', '.docx', '.xlsx', '.pptx', '.zip', 'image/png']) {
    assert.ok(aceitos.includes(item), `deveria aceitar ${item}`);
  }
  for (const proibido of ['.html', '.svg', '.rar', 'text/html', 'image/svg+xml']) {
    assert.ok(!aceitos.includes(proibido), `nao deveria aceitar ${proibido}`);
  }
});

test('uploadAceitos: foto/manual aceitam so JPG, PNG e WebP', () => {
  const u = carregarUtils();
  for (const contexto of ['foto', 'manualImagem']) {
    const aceitos = u.uploadAceitos(contexto);
    assert.ok(aceitos.includes('image/jpeg'));
    assert.ok(aceitos.includes('image/png'));
    assert.ok(aceitos.includes('image/webp'));
    assert.ok(!aceitos.includes('image/svg+xml'));
    assert.ok(!aceitos.includes('image/gif'));
  }
});

test('validarUpload: aceita PDF valido e devolve o MIME', () => {
  const u = carregarUtils();
  const r = u.validarUpload({ name: 'oficio.pdf', type: 'application/pdf', size: 1024 }, 'arquivo');
  assert.equal(r.ok, true);
  assert.equal(r.mime, 'application/pdf');
});

test('validarUpload: infere MIME pela extensao quando o navegador manda vazio/octet-stream', () => {
  const u = carregarUtils();
  const vazio = u.validarUpload({ name: 'modelo.docx', type: '', size: 1024 }, 'arquivo');
  assert.equal(vazio.ok, true);
  assert.equal(vazio.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

  const generico = u.validarUpload({ name: 'foto.jpg', type: 'application/octet-stream', size: 1024 }, 'foto');
  assert.equal(generico.ok, true);
  assert.equal(generico.mime, 'image/jpeg');
});

test('validarUpload: rejeita HTML/SVG/executavel e extensao fora da allowlist', () => {
  const u = carregarUtils();
  const html = u.validarUpload({ name: 'pagina.html', type: 'text/html', size: 10 }, 'arquivo');
  assert.equal(html.ok, false);
  assert.match(html.erro, /não permitido/i);

  const svg = u.validarUpload({ name: 'falso.png', type: 'image/svg+xml', size: 10 }, 'foto');
  assert.equal(svg.ok, false);
  assert.match(svg.erro, /não permitido/i);

  const rar = u.validarUpload({ name: 'pacote.rar', type: 'application/octet-stream', size: 10 }, 'arquivo');
  assert.equal(rar.ok, false);
});

test('validarUpload: rejeita arquivo acima de 10 MB e imagem em contexto de foto', () => {
  const u = carregarUtils();
  const grande = u.validarUpload(
    { name: 'grande.pdf', type: 'application/pdf', size: 10 * 1024 * 1024 + 1 },
    'arquivo',
  );
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /10 MB/);

  const pdfComoFoto = u.validarUpload({ name: 'x.pdf', type: 'application/pdf', size: 10 }, 'foto');
  assert.equal(pdfComoFoto.ok, false);
});

test('mensagemErroUpload: traduz erros comuns do Storage e preserva mensagem desconhecida', () => {
  const u = carregarUtils();
  assert.match(
    u.mensagemErroUpload({ message: 'mime type text/html is not supported' }),
    /Tipo de arquivo não permitido/i,
  );
  assert.match(
    u.mensagemErroUpload({ message: 'The object exceeded the maximum allowed size' }),
    /10 MB/,
  );
  assert.equal(u.mensagemErroUpload({ message: 'sem rede' }), 'sem rede');
});

/* ------------------------------------------------------------------ */
/* Dependencias antes de excluir                                       */
/* ------------------------------------------------------------------ */

function montarDependencias(colecoes) {
  const h = carregarAdmin();
  h.run('window.__colecoes = ' + JSON.stringify(colecoes) + '; DB.get = (c) => window.__colecoes[c] || [];');
  return h;
}

test('dependenciasDe: funcionario usado em ferias e veiculo', () => {
  const h = montarDependencias({
    escalaFerias: [{ id: 9, funcionario_id: 1, funcionario_nome: 'Ana', data_inicio: '2026-12-20', data_fim: '2026-12-30' }],
    veiculos: [{ id: 3, nome: 'Trator YTO', motorista_ids: [1, 2] }],
  });
  const deps = h.get('dependenciasDe')('funcionarios', 1);
  assert.equal(deps.length, 2);
  assert.ok(deps.some((d) => d.colecao === 'escalaFerias' && /Férias|Ana/i.test(d.rotulo)));
  assert.ok(deps.some((d) => d.colecao === 'veiculos' && /Trator YTO/.test(d.rotulo)));
});

test('dependenciasDe: arquivo usado em manual, veiculo e servico', () => {
  const h = montarDependencias({
    manuais: [{ id: 4, titulo: 'Manual de poda', documentos: [{ nome: 'Requerimento', arquivo_id: 7 }] }],
    veiculos: [{ id: 3, nome: 'Trator YTO', arquivo_ids: [7, 8] }],
    servicos: [{ id: 5, nome: 'Corte e poda', documentos: [{ nome: 'Requerimento', arquivo_id: 7 }] }],
  });
  const deps = h.get('dependenciasDe')('arquivos', 7);
  assert.equal(deps.length, 3);
  assert.ok(deps.some((d) => d.colecao === 'manuais' && /Manual de poda/.test(d.rotulo)));
  assert.ok(deps.some((d) => d.colecao === 'veiculos' && /Trator YTO/.test(d.rotulo)));
  assert.ok(deps.some((d) => d.colecao === 'servicos' && /Corte e poda/.test(d.rotulo)));
});

test('dependenciasDe: manual usado em etapa de processo e sistema', () => {
  const h = montarDependencias({
    processos: [{ id: 2, titulo: 'Abertura de processo', etapas: [{ titulo: 'Protocolo', manuais_ids: [11] }] }],
    sistemas: [{ id: 6, nome: 'SIGA', manuais_ids: [11] }],
  });
  const deps = h.get('dependenciasDe')('manuais', 11);
  assert.equal(deps.length, 2);
  assert.ok(deps.some((d) => d.colecao === 'processos' && /Abertura de processo/.test(d.rotulo)));
  assert.ok(deps.some((d) => d.colecao === 'sistemas' && /SIGA/.test(d.rotulo)));
});

test('dependenciasDe: processo usado em sistema e servico', () => {
  const h = montarDependencias({
    sistemas: [{ id: 6, nome: 'SIGA', processos_ids: [12] }],
    servicos: [{ id: 5, nome: 'Corte e poda', processos_ids: [12] }],
  });
  const deps = h.get('dependenciasDe')('processos', 12);
  assert.equal(deps.length, 2);
  assert.ok(deps.some((d) => d.colecao === 'sistemas'));
  assert.ok(deps.some((d) => d.colecao === 'servicos'));
});

test('dependenciasDe: item sem vinculos devolve lista vazia', () => {
  const h = montarDependencias({
    avisos: [{ id: 1, titulo: 'Aviso' }],
    veiculos: [{ id: 3, nome: 'Trator', motorista_ids: [] }],
  });
  assert.equal(h.get('dependenciasDe')('avisos', 1).length, 0);
});

test('confirmarDelecao: item vinculado bloqueia exclusao e lista os vinculos', () => {
  const h = montarDependencias({
    processos: [{ id: 2, titulo: 'Abertura de processo', etapas: [{ titulo: 'Protocolo', manuais_ids: [11] }] }],
  });
  h.run(`DB.podeExcluir = () => true;`);
  h.get('confirmarDelecao')('manuais', 11, 'Manual X');
  const html = h.window.__modal;
  assert.match(html, /Não é possível excluir/i);
  assert.match(html, /Abertura de processo/);
  assert.doesNotMatch(html, /data-acao="executar-delecao"/);
});

test('confirmarDelecao: item sem vinculo mantem o modal normal de confirmacao', () => {
  const h = montarDependencias({ manuais: [], processos: [] });
  h.run(`DB.podeExcluir = () => true;`);
  h.get('confirmarDelecao')('manuais', 11, 'Manual X');
  const html = h.window.__modal;
  assert.match(html, /Confirmar exclusão/);
  assert.match(html, /data-acao="executar-delecao"/);
});

/* ------------------------------------------------------------------ */
/* Handlers de selecao no admin                                        */
/* ------------------------------------------------------------------ */

test('processarArquivoUpload: tipo invalido avisa, limpa o input e nao vira pendente', () => {
  const h = carregarAdmin();
  const input = criarElemento('input');
  input.value = 'pagina.html';
  input.files = [{ name: 'pagina.html', type: 'text/html', size: 10 }];
  h.run('window.__pendenteAntes = arquivoUploadPendente;');
  h.get('processarArquivoUpload')(input);
  assert.match(h.window.__toast.msg, /não permitido/i);
  assert.equal(h.window.__toast.tipo, 'error');
  assert.equal(input.value, '');
  assert.equal(h.run('arquivoUploadPendente'), h.window.__pendenteAntes);
});

test('previewFoto: tipo invalido avisa, limpa o input e nao guarda a foto pendente', () => {
  const h = carregarAdmin();
  const input = criarElemento('input');
  input.value = 'falso.png';
  input.files = [{ name: 'falso.png', type: 'image/svg+xml', size: 10 }];
  h.run('funcionarioFotoUploadPendente = { name: "antiga.jpg" };');
  h.get('previewFoto')(input);
  assert.match(h.window.__toast.msg, /não permitido/i);
  assert.equal(input.value, '');
  assert.equal(h.run('funcionarioFotoUploadPendente'), null);
});

test('previewPassoImagem: tipo invalido avisa e nao guarda a imagem pendente', () => {
  const h = carregarAdmin();
  const input = criarElemento('input');
  input.value = 'falso.png';
  input.files = [{ name: 'falso.png', type: 'image/svg+xml', size: 10 }];
  h.get('previewPassoImagem')(input);
  assert.match(h.window.__toast.msg, /não permitido/i);
  assert.equal(input.value, '');
  assert.equal(input._pendingManualImageFile, null);
});

/* ------------------------------------------------------------------ */
/* DB.upload*Storage: erro do Storage vira mensagem amigavel           */
/* ------------------------------------------------------------------ */

test('DB.uploadArquivoStorage: rejeita tipo invalido antes de chamar o Storage', async () => {
  const uploads = [];
  const cliente = {
    storage: {
      from: (bucket) => ({
        upload: async (path, file, opts) => {
          uploads.push({ bucket, path, name: file.name, opts });
          return { error: null };
        },
      }),
    },
  };
  const h = carregarScripts(
    ['js/core/utils.js', 'db.js'],
    { supabase: false, cliente },
  );
  h.run('_sb = window.__clienteFake');
  const DB = h.get('DB');

  await assert.rejects(
    () => DB.uploadArquivoStorage({ name: 'x.html', type: 'text/html', size: 10 }),
    /não permitido/i,
  );
  assert.equal(uploads.length, 0, 'nao deveria chamar o Storage');
});

test('DB.uploadArquivoStorage: envia contentType inferido para arquivo valido', async () => {
  const uploads = [];
  const cliente = {
    storage: {
      from: (bucket) => ({
        upload: async (path, file, opts) => {
          uploads.push({ bucket, path, fileType: file.type, opts });
          return { error: null };
        },
      }),
    },
  };
  const h = carregarScripts(
    ['js/core/utils.js', 'db.js'],
    { supabase: false, cliente },
  );
  h.run(`
    File = class File {
      constructor(partes, nome, opts) {
        this.name = nome;
        this.type = opts?.type || '';
      }
    };
    _sb = window.__clienteFake;
  `);
  const DB = h.get('DB');

  await DB.uploadArquivoStorage({ name: 'oficio.pdf', type: '', size: 1024 });
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].opts.contentType, 'application/pdf');
  assert.equal(uploads[0].fileType, 'application/pdf', 'deveria normalizar o MIME do File enviado');
});
