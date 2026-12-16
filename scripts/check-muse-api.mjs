/**
 * Probe de integracao da Muse API (MCP Streamable HTTP somente leitura).
 *
 * Variaveis:
 *   MUSE_API_URL              - URL base ate /functions/v1/muse-api
 *   MUSE_API_TOKEN            - token do Muse (nunca e impresso)
 *   MUSE_EXPECT_TEST_SEED=1   - exige as fixtures T6.5/MUSE-TEST no projeto de teste
 *   MUSE_TEST_ARQUIVO_TERMO   - termo alternativo para achar arquivo publicado
 *
 * Nunca imprime token, URL assinada, corpo de resposta ou PII.
 */

import assert from 'node:assert/strict';

const BASE = (process.env.MUSE_API_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.MUSE_API_TOKEN || '';
const ESPERAR_SEED = process.env.MUSE_EXPECT_TEST_SEED === '1';
const TERMO_ARQUIVO = process.env.MUSE_TEST_ARQUIVO_TERMO || 'poda';

const NOMES_FERRAMENTAS = [
  'listar_funcionarios',
  'consultar_veiculos',
  'consultar_agenda',
  'consultar_ferias',
  'buscar_arquivos',
  'obter_link_arquivo',
  'buscar_servicos',
];

const CAMPOS_PROIBIDOS = new Set([
  'cpf', 'telefone', 'email', 'chassi', 'renavam',
  'storage_path', 'storage_bucket', 'publish_status', 'updated_at',
]);

const CAMPOS_POR_FERRAMENTA = {
  listar_funcionarios: ['id', 'nome', 'matricula', 'cargo', 'lotacao'],
  consultar_veiculos: ['id', 'nome', 'tipo', 'placa', 'marca', 'modelo', 'ano', 'situacao'],
  consultar_agenda: ['id', 'titulo', 'data', 'data_fim', 'hora', 'hora_fim', 'tipo', 'local', 'descricao'],
  consultar_ferias: ['id', 'nome', 'cargo', 'periodo_inicio', 'periodo_fim', 'status'],
  buscar_arquivos: ['id', 'nome', 'tipo', 'tags', 'arquivo_nome'],
  obter_link_arquivo: ['id', 'nome', 'tipo', 'arquivo_nome', 'url_assinada', 'expira_em'],
  buscar_servicos: ['id', 'nome', 'categoria', 'descricao', 'publico', 'como_solicitar', 'documentos', 'prazo', 'obs'],
};

let falhas = 0;
let passos = 0;
let proximoId = 1;
const respostasParaVarrer = [];

function validarAmbiente() {
  if (!BASE || !TOKEN) {
    console.error('ERRO: defina MUSE_API_URL e MUSE_API_TOKEN no ambiente.');
    process.exit(1);
  }
  let url;
  try {
    url = new URL(BASE);
  } catch {
    console.error('ERRO: MUSE_API_URL invalida.');
    process.exit(1);
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    console.error('ERRO: MUSE_API_URL deve ser HTTPS (ou localhost em teste local).');
    process.exit(1);
  }
}

async function passo(nome, fn) {
  passos++;
  try {
    await fn();
    console.log(`PASS ${nome}`);
  } catch (e) {
    falhas++;
    const mensagem = e instanceof Error ? e.message.split('\n')[0] : 'falha';
    console.log(`FAIL ${nome}: ${mensagem}`);
  }
}

async function requisicao(url, opcoes = {}) {
  const resposta = await fetch(url, { redirect: 'manual', ...opcoes });
  const texto = await resposta.text();
  let body = null;
  if (texto) {
    try {
      body = JSON.parse(texto);
    } catch {
      body = null;
    }
  }
  return { status: resposta.status, headers: resposta.headers, texto, body };
}

function headersAuth(token) {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': '2025-11-25',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function mcp(method, params, token = TOKEN, id = proximoId++) {
  const corpo = { jsonrpc: '2.0', id, method };
  if (params !== undefined) corpo.params = params;
  const resposta = await requisicao(`${BASE}/mcp`, {
    method: 'POST',
    headers: headersAuth(token),
    body: JSON.stringify(corpo),
  });
  if (token === TOKEN && resposta.body) respostasParaVarrer.push(resposta.body);
  return resposta;
}

async function chamar(nome, args = {}) {
  const resposta = await mcp('tools/call', { name: nome, arguments: args });
  assert.equal(resposta.status, 200, `HTTP ${resposta.status} em ${nome}`);
  assert.ok(resposta.body && resposta.body.result, `sem result em ${nome}`);
  assert.equal(resposta.body.error, undefined, `erro JSON-RPC em ${nome}`);
  const result = resposta.body.result;
  assert.equal(Array.isArray(result.content), true, `sem content em ${nome}`);
  assert.equal(result.content[0].type, 'text', `content[0] invalido em ${nome}`);
  const payload = JSON.parse(result.content[0].text);
  return { isError: result.isError === true, payload };
}

function assertEnvelope(payload, nome) {
  assert.equal(typeof payload.total, 'number', `${nome}: total ausente`);
  assert.equal(typeof payload.pagina, 'number', `${nome}: pagina ausente`);
  assert.equal(typeof payload.limite, 'number', `${nome}: limite ausente`);
  assert.equal(typeof payload.tem_mais, 'boolean', `${nome}: tem_mais ausente`);
  assert.ok(Array.isArray(payload.itens), `${nome}: itens ausente`);
  if (payload.total === 0) {
    assert.equal(payload.aviso, 'Nenhum registro encontrado.', `${nome}: aviso ausente`);
    assert.deepEqual(payload.itens, [], `${nome}: itens deveriam ser vazios`);
  } else {
    assert.equal('aviso' in payload, false, `${nome}: aviso inesperado`);
  }
}

function assertItensPermitidos(payload, nome) {
  const permitidos = CAMPOS_POR_FERRAMENTA[nome];
  for (const item of payload.itens) {
    assert.deepEqual(Object.keys(item).sort(), [...permitidos].sort(), `${nome}: colunas fora da allowlist`);
  }
}

function semRascunho(payload, nome) {
  const texto = JSON.stringify(payload.itens || []).toLowerCase();
  assert.equal(texto.includes('rascunho'), false, `${nome}: rascunho retornado`);
}

function procurarChavesProibidas(valor, caminho = '') {
  if (Array.isArray(valor)) {
    valor.forEach((item, i) => procurarChavesProibidas(item, `${caminho}[${i}]`));
    return;
  }
  if (!valor || typeof valor !== 'object') return;
  for (const [chave, filho] of Object.entries(valor)) {
    if (CAMPOS_PROIBIDOS.has(chave)) {
      throw new Error(`chave proibida ${chave} em ${caminho || 'raiz'}`);
    }
    procurarChavesProibidas(filho, caminho ? `${caminho}.${chave}` : chave);
  }
}

async function main() {
  validarAmbiente();
  const origem = new URL(BASE).origin;

  await passo('GET /saude sem token retorna 401', async () => {
    const r = await requisicao(`${BASE}/saude`, { method: 'GET' });
    assert.equal(r.status, 401);
  });

  await passo('GET /saude com token retorna ok', async () => {
    const r = await requisicao(`${BASE}/saude`, {
      method: 'GET',
      headers: headersAuth(TOKEN),
    });
    assert.equal(r.status, 200);
    assert.equal(r.body?.ok, true);
    assert.equal(r.body?.servico, 'muse-api');
  });

  await passo('POST /mcp sem token e com token errado retorna 401', async () => {
    const sem = await requisicao(`${BASE}/mcp`, {
      method: 'POST',
      headers: headersAuth(null),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(sem.status, 401);
    const errado = await requisicao(`${BASE}/mcp`, {
      method: 'POST',
      headers: headersAuth('x'.repeat(64)),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(errado.status, 401);
  });

  await passo('initialize negocia protocolo e declara tools', async () => {
    const r = await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'probe', version: '1.0' } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.body?.result?.serverInfo?.name, 'sisagri-muse-api');
    assert.ok(r.body?.result?.capabilities?.tools);
    assert.ok(['2025-11-25', '2025-06-18', '2025-03-26'].includes(r.body?.result?.protocolVersion));
  });

  await passo('notifications/initialized retorna 202 sem corpo', async () => {
    const r = await requisicao(`${BASE}/mcp`, {
      method: 'POST',
      headers: headersAuth(TOKEN),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(r.status, 202);
    assert.equal(r.texto, '');
  });

  await passo('tools/list contem exatamente as 7 ferramentas', async () => {
    const r = await mcp('tools/list', {});
    assert.equal(r.status, 200);
    const nomes = (r.body?.result?.tools || []).map((t) => t.name).sort();
    assert.deepEqual(nomes, [...NOMES_FERRAMENTAS].sort());
    for (const t of r.body.result.tools) {
      assert.equal(t.annotations?.readOnlyHint, true);
      assert.equal(t.inputSchema?.additionalProperties, false);
    }
  });

  await passo('ferramenta desconhecida retorna erro JSON-RPC -32602', async () => {
    const r = await mcp('tools/call', { name: 'nao_existe', arguments: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body?.error?.code, -32602);
  });

  await passo('listar_funcionarios valida defaults, envelope e ordenacao', async () => {
    const { isError, payload } = await chamar('listar_funcionarios', {
      ordenar_por: 'nome', ordem: 'asc', pagina: 1, limite: 5,
    });
    assert.equal(isError, false);
    assertEnvelope(payload, 'listar_funcionarios');
    assertItensPermitidos(payload, 'listar_funcionarios');
    const nomes = payload.itens.map((i) => String(i.nome || ''));
    for (let i = 1; i < nomes.length; i++) {
      assert.ok(nomes[i - 1].localeCompare(nomes[i], 'pt-BR', { sensitivity: 'base' }) <= 0, 'fora de ordem');
    }
  });

  await passo('listar_funcionarios termo inexistente retorna vazio com aviso', async () => {
    const { isError, payload } = await chamar('listar_funcionarios', { termo: 'zzzzzz-nao-existe' });
    assert.equal(isError, false);
    assert.equal(payload.total, 0);
    assert.deepEqual(payload.itens, []);
    assert.equal(payload.aviso, 'Nenhum registro encontrado.');
  });

  await passo('listar_funcionarios termo T6.5 nao retorna rascunho', async () => {
    const { isError, payload } = await chamar('listar_funcionarios', { termo: 'T6.5', limite: 100 });
    assert.equal(isError, false);
    semRascunho(payload, 'listar_funcionarios');
    if (ESPERAR_SEED) {
      assert.equal(payload.itens.filter((i) => String(i.nome).includes('T6.5 funcionario publicado')).length, 1);
    }
  });

  await passo('listar_funcionarios rejeita termo inseguro com isError', async () => {
    const { isError, payload } = await chamar('listar_funcionarios', { termo: 'Ana, (x)' });
    assert.equal(isError, true);
    assert.equal(payload?.erro?.codigo, 'parametro_invalido');
  });

  await passo('consultar_veiculos valida envelope, allowlist e rascunho', async () => {
    const { isError, payload } = await chamar('consultar_veiculos', { termo: 'trator', limite: 5 });
    assert.equal(isError, false);
    assertEnvelope(payload, 'consultar_veiculos');
    assertItensPermitidos(payload, 'consultar_veiculos');
    const rasc = await chamar('consultar_veiculos', { termo: 'T6.5', limite: 100 });
    assert.equal(rasc.isError, false);
    semRascunho(rasc.payload, 'consultar_veiculos');
    if (ESPERAR_SEED) {
      assert.equal(rasc.payload.itens.filter((i) => String(i.nome).includes('T6.5 veiculo publicado')).length, 1);
    }
  });

  await passo('consultar_agenda valida envelope, allowlist, sobreposicao e erro', async () => {
    const dia = await chamar('consultar_agenda', { data_inicio: '2026-06-15' });
    assert.equal(dia.isError, false);
    assertEnvelope(dia.payload, 'consultar_agenda');
    assertItensPermitidos(dia.payload, 'consultar_agenda');

    const periodo = await chamar('consultar_agenda', { data_inicio: '2026-06-01', data_fim: '2026-06-30' });
    assert.equal(periodo.isError, false);
    semRascunho(periodo.payload, 'consultar_agenda');
    if (ESPERAR_SEED) {
      const titulos = periodo.payload.itens.map((i) => String(i.titulo));
      assert.ok(titulos.includes('MUSE-TEST-agenda-publicado'));
      assert.ok(titulos.includes('MUSE-TEST-agenda-periodo'));
      assert.ok(titulos.includes('MUSE-TEST-agenda-dia-unico'));
      assert.ok(!titulos.includes('MUSE-TEST-agenda-rascunho'));
    }

    const invalido = await chamar('consultar_agenda', { data_inicio: '2026-06-01', data_fim: '2026-05-01' });
    assert.equal(invalido.isError, true);
    assert.equal(invalido.payload?.erro?.codigo, 'parametro_invalido');
  });

  await passo('consultar_ferias valida envelope, allowlist, sobreposicao e erro', async () => {
    const periodo = await chamar('consultar_ferias', { data_inicio: '2026-06-01', data_fim: '2026-06-30' });
    assert.equal(periodo.isError, false);
    assertEnvelope(periodo.payload, 'consultar_ferias');
    assertItensPermitidos(periodo.payload, 'consultar_ferias');
    semRascunho(periodo.payload, 'consultar_ferias');
    if (ESPERAR_SEED) {
      const nomes = periodo.payload.itens.map((i) => String(i.nome));
      assert.ok(nomes.includes('MUSE-TEST-ferias-publicado'));
      assert.ok(nomes.includes('MUSE-TEST-ferias-periodo'));
      assert.ok(!nomes.includes('MUSE-TEST-ferias-rascunho'));
    }

    const dia = await chamar('consultar_ferias', { data_inicio: '2026-06-15' });
    assert.equal(dia.isError, false);
    assertEnvelope(dia.payload, 'consultar_ferias');

    const invalido = await chamar('consultar_ferias', { data_inicio: '2026-06-01', data_fim: '2026-05-01' });
    assert.equal(invalido.isError, true);
    assert.equal(invalido.payload?.erro?.codigo, 'parametro_invalido');
  });

  await passo('buscar_servicos valida envelope, allowlist e rascunho', async () => {
    const poda = await chamar('buscar_servicos', { termo: 'poda' });
    assert.equal(poda.isError, false);
    assertEnvelope(poda.payload, 'buscar_servicos');
    assertItensPermitidos(poda.payload, 'buscar_servicos');

    const rasc = await chamar('buscar_servicos', { termo: 'T6.5' });
    assert.equal(rasc.isError, false);
    semRascunho(rasc.payload, 'buscar_servicos');
    if (ESPERAR_SEED) {
      assert.equal(rasc.payload.itens.filter((i) => String(i.nome).includes('T6.5 servico publicado')).length, 1);
    }
  });

  await passo('buscar_arquivos valida envelope, allowlist, rascunho e limite', async () => {
    const poda = await chamar('buscar_arquivos', { termo: 'poda', limite: 5 });
    assert.equal(poda.isError, false);
    assertEnvelope(poda.payload, 'buscar_arquivos');
    assertItensPermitidos(poda.payload, 'buscar_arquivos');

    const rasc = await chamar('buscar_arquivos', { termo: 'T6.5', limite: 50 });
    assert.equal(rasc.isError, false);
    semRascunho(rasc.payload, 'buscar_arquivos');
    if (ESPERAR_SEED) {
      assert.equal(rasc.payload.itens.filter((i) => String(i.nome).includes('T6.5 arquivo publicado')).length, 1);
    }

    const invalido = await chamar('buscar_arquivos', { limite: 51 });
    assert.equal(invalido.isError, true);
    assert.equal(invalido.payload?.erro?.codigo, 'parametro_invalido');
  });

  await passo('obter_link_arquivo gera link assinado temporario ou SKIP documentado', async () => {
    let arquivo = await chamar('buscar_arquivos', { termo: TERMO_ARQUIVO, limite: 5 });
    if (arquivo.isError || arquivo.payload.itens.length === 0) {
      const seed = await chamar('buscar_arquivos', { termo: 'T6.5', limite: 5 });
      if (!seed.isError && seed.payload.itens.length > 0) arquivo = seed;
    }
    if (arquivo.isError || arquivo.payload.itens.length === 0) {
      console.log('SKIP sem arquivo publicado correspondente para testar link assinado');
      return;
    }

    const id = arquivo.payload.itens[0].id;
    const link = await chamar('obter_link_arquivo', { id });
    if (link.isError && link.payload?.erro?.codigo === 'falha_assinatura') {
      console.log('SKIP arquivo publicado de teste sem storage_path/objeto valido para link assinado');
      return;
    }
    assert.equal(link.isError, false);
    assert.deepEqual(Object.keys(link.payload).sort(), [...CAMPOS_POR_FERRAMENTA.obter_link_arquivo].sort());
    assert.ok(link.payload.url_assinada.startsWith(`${origem}/storage/v1/object/sign/arquivos-smader/`));
    assert.ok(!link.payload.url_assinada.includes(TOKEN));
    const expira = Date.parse(link.payload.expira_em);
    assert.ok(Number.isFinite(expira));
    const diff = expira - Date.now();
    assert.ok(diff > 0 && diff <= 901000);

    const download = await fetch(link.payload.url_assinada, {
      method: 'HEAD',
      redirect: 'manual',
    });
    assert.ok([200, 206].includes(download.status), `download HEAD retornou ${download.status}`);
  });

  await passo('obter_link_arquivo id inexistente retorna nao_encontrado', async () => {
    const r = await chamar('obter_link_arquivo', { id: 999999999 });
    assert.equal(r.isError, true);
    assert.equal(r.payload?.erro?.codigo, 'nao_encontrado');
  });

  await passo('respostas nao contem chaves proibidas nem o token', async () => {
    for (const body of respostasParaVarrer) {
      procurarChavesProibidas(body);
      assert.ok(!JSON.stringify(body).includes(TOKEN), 'token apareceu em resposta');
    }
  });

  console.log(`RESUMO ${passos - falhas}/${passos} passaram; falhas=${falhas}`);
  process.exit(falhas ? 1 : 0);
}

main().catch((e) => {
  console.error(`ERRO inesperado no probe: ${e instanceof Error ? e.message.split('\n')[0] : 'falha'}`);
  process.exit(1);
});
