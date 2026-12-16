/**
 * Contrato puro das ferramentas MCP somente leitura do Muse.
 *
 * Este modulo nao acessa rede nem banco: apenas descreve as ferramentas,
 * valida entradas e monta o envelope paginado. Roda em Node (testes) e Deno
 * (Edge Function).
 */

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 100;
export const LIMITE_ARQUIVOS_PADRAO = 20;
export const LIMITE_ARQUIVOS_MAXIMO = 50;

export const NOMES_FERRAMENTAS = [
  'listar_funcionarios',
  'consultar_veiculos',
  'consultar_agenda',
  'consultar_ferias',
  'buscar_arquivos',
  'obter_link_arquivo',
  'buscar_servicos',
];

export const PROTOCOLOS_MCP = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const ANOTACOES_LEITURA = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const TEXTO_SEGURO = /^[\p{L}\p{N} .'-]+$/u;
const TEXTO_CATEGORIA = /^[\p{L}\p{N} .'/-]+$/u;
const PLACA_SEGURA = /^[A-Za-z0-9-]{1,10}$/;
const TAG_SEGURA = /^[\p{L}\p{N} .'-]{1,40}$/u;

function falha(mensagem) {
  return {
    ok: false,
    erro: { codigo: 'parametro_invalido', mensagem },
  };
}

function ehObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function validarConhecidos(args, permitidos) {
  for (const chave of Object.keys(args)) {
    if (!permitidos.includes(chave)) {
      return falha(`Parametro desconhecido: ${chave}.`);
    }
  }
  return null;
}

function textoOpcional(args, chave, { regex = TEXTO_SEGURO, max = 80, rotulo = chave } = {}) {
  const bruto = args[chave];
  if (bruto === undefined) return { ok: true, valor: undefined };
  if (typeof bruto !== 'string') return falha(`${rotulo} deve ser texto.`);

  const valor = bruto.trim();
  if (!valor) return { ok: true, valor: undefined };
  if (valor.length > max) return falha(`${rotulo} excede ${max} caracteres.`);
  if (!regex.test(valor)) return falha(`${rotulo} contem caracteres nao permitidos.`);
  return { ok: true, valor };
}

function inteiro(args, chave, { padrao, minimo = 1, maximo } = {}) {
  const bruto = args[chave];
  if (bruto === undefined) return { ok: true, valor: padrao };
  if (!Number.isInteger(bruto) || bruto < minimo || (maximo !== undefined && bruto > maximo)) {
    return falha(`${chave} invalido.`);
  }
  return { ok: true, valor: bruto };
}

function ordenacao(args, opcoes, padrao = 'nome') {
  const ordenarPor = args.ordenar_por === undefined ? padrao : args.ordenar_por;
  if (typeof ordenarPor !== 'string' || !opcoes.includes(ordenarPor)) {
    return falha('ordenar_por invalido.');
  }

  const ordem = args.ordem === undefined ? 'asc' : args.ordem;
  if (ordem !== 'asc' && ordem !== 'desc') {
    return falha('ordem invalida.');
  }

  return { ok: true, valor: { ordenar_por: ordenarPor, ordem } };
}

export function validarDataISO(texto) {
  if (typeof texto !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return false;

  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1) return false;

  const bissexto = (ano % 4 === 0 && ano % 100 !== 0) || ano % 400 === 0;
  const diasDoMes = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return dia <= diasDoMes[mes - 1];
}

function periodo(args, { obrigatorio = true } = {}) {
  const inicio = args.data_inicio;
  if (inicio === undefined) {
    return obrigatorio ? falha('data_inicio obrigatoria.') : { ok: true, valor: undefined };
  }
  if (!validarDataISO(inicio)) return falha('data_inicio invalida.');

  const fim = args.data_fim === undefined ? inicio : args.data_fim;
  if (!validarDataISO(fim)) return falha('data_fim invalida.');
  if (fim < inicio) return falha('data_fim deve ser igual ou posterior a data_inicio.');

  return { ok: true, valor: { data_inicio: inicio, data_fim: fim } };
}

function comDefaults(args, campos) {
  const valor = {};
  for (const [chave, item] of campos) {
    if (item !== undefined) valor[chave] = item;
  }
  return valor;
}

function basePaginada(args, limitePadrao, limiteMaximo) {
  const pagina = inteiro(args, 'pagina', { padrao: 1, minimo: 1 });
  if (!pagina.ok) return pagina;
  const limite = inteiro(args, 'limite', { padrao: limitePadrao, minimo: 1, maximo: limiteMaximo });
  if (!limite.ok) return limite;
  return { ok: true, valor: { pagina: pagina.valor, limite: limite.valor } };
}

export const DEFINICOES_FERRAMENTAS = [
  {
    name: 'listar_funcionarios',
    description: 'Lista funcionarios publicados com nome, matricula, cargo e lotacao. Use termo para buscar por nome, matricula, cargo ou lotacao, e ordenar_por para escolher a ordem. Retorna apenas dados publicos sem CPF, telefone, e-mail, chassi ou RENAVAM.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        termo: { type: 'string', maxLength: 80, description: 'Busca por nome, matricula, cargo ou lotacao.' },
        ordenar_por: { type: 'string', enum: ['nome', 'matricula', 'cargo', 'lotacao'], default: 'nome' },
        ordem: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'consultar_veiculos',
    description: 'Consulta veiculos publicados com nome, tipo, placa, marca, modelo, ano e situacao. Aceita termo, tipo e placa. Retorna apenas dados publicos sem chassi, RENAVAM ou path de Storage.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        termo: { type: 'string', maxLength: 80, description: 'Busca por nome, tipo, marca, modelo ou placa.' },
        tipo: { type: 'string', maxLength: 80, description: 'Filtra por tipo de veiculo.' },
        placa: { type: 'string', maxLength: 10, description: 'Filtra por placa.' },
        ordenar_por: { type: 'string', enum: ['nome', 'tipo', 'placa', 'modelo', 'ano'], default: 'nome' },
        ordem: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'consultar_agenda',
    description: 'Consulta eventos publicados da agenda por periodo, incluindo eventos que comecam ou terminam dentro do intervalo. data_inicio e obrigatoria; data_fim e opcional e, se omitida, equivale a data_inicio.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['data_inicio'],
      properties: {
        data_inicio: { type: 'string', format: 'date', description: 'Data inicial ISO AAAA-MM-DD.' },
        data_fim: { type: 'string', format: 'date', description: 'Data final ISO AAAA-MM-DD.' },
        termo: { type: 'string', maxLength: 80, description: 'Busca por titulo, descricao ou local.' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'consultar_ferias',
    description: 'Consulta ferias publicadas que se sobrepoem ao periodo informado. data_inicio e obrigatoria; data_fim e opcional e, se omitida, equivale a data_inicio. Retorna nome, cargo, periodo e status.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['data_inicio'],
      properties: {
        data_inicio: { type: 'string', format: 'date', description: 'Data inicial ISO AAAA-MM-DD.' },
        data_fim: { type: 'string', format: 'date', description: 'Data final ISO AAAA-MM-DD.' },
        termo: { type: 'string', maxLength: 80, description: 'Busca por nome ou cargo.' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'buscar_arquivos',
    description: 'Busca arquivos publicados por termo, tipo e tags. Use primeiro esta ferramenta para descobrir o id de um arquivo; para obter um link assinado temporario, chame obter_link_arquivo com o id retornado.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        termo: { type: 'string', maxLength: 80, description: 'Busca por nome ou nome do arquivo.' },
        tags: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: { type: 'string', maxLength: 40 },
          description: 'Tags que precisam estar presentes no arquivo.',
        },
        tipo: { type: 'string', maxLength: 80, description: 'Filtra por tipo de arquivo.' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'obter_link_arquivo',
    description: 'Gera um link assinado temporario (15 minutos) para um arquivo publicado, a partir do id retornado por buscar_arquivos. Nao aceita caminho, bucket ou URL; nao invente ids.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'integer', minimum: 1, description: 'Id do arquivo publicado.' },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
  {
    name: 'buscar_servicos',
    description: 'Busca servicos publicados e orientacoes de como solicitar, com nome, categoria, descricao, prazo e documentos. Use para explicar como solicitar um servico, como corte ou poda de arvores; nao e um arquivo/anexo.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        termo: { type: 'string', maxLength: 80, description: 'Busca por nome, categoria, descricao ou como solicitar.' },
        categoria: { type: 'string', maxLength: 80, description: 'Filtra por categoria.' },
        pagina: { type: 'integer', minimum: 1, default: 1 },
        limite: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
    annotations: ANOTACOES_LEITURA,
  },
];

export function montarRespostaPaginada({ total, pagina, limite, itens }) {
  const payload = {
    total,
    pagina,
    limite,
    tem_mais: pagina * limite < total,
    itens,
  };
  if (total === 0) payload.aviso = 'Nenhum registro encontrado.';
  return payload;
}

function validarFuncionarios(args) {
  const conhecidos = validarConhecidos(args, ['termo', 'ordenar_por', 'ordem', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const ord = ordenacao(args, ['nome', 'matricula', 'cargo', 'lotacao']);
  if (!ord.ok) return ord;
  const pag = basePaginada(args, LIMITE_PADRAO, LIMITE_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['termo', termo.valor],
    ['ordenar_por', ord.valor.ordenar_por],
    ['ordem', ord.valor.ordem],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

function validarVeiculos(args) {
  const conhecidos = validarConhecidos(args, ['termo', 'tipo', 'placa', 'ordenar_por', 'ordem', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const tipo = textoOpcional(args, 'tipo', { regex: TEXTO_CATEGORIA });
  if (!tipo.ok) return tipo;
  const placa = textoOpcional(args, 'placa', { regex: PLACA_SEGURA, max: 10 });
  if (!placa.ok) return placa;
  const ord = ordenacao(args, ['nome', 'tipo', 'placa', 'modelo', 'ano']);
  if (!ord.ok) return ord;
  const pag = basePaginada(args, LIMITE_PADRAO, LIMITE_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['termo', termo.valor],
    ['tipo', tipo.valor],
    ['placa', placa.valor],
    ['ordenar_por', ord.valor.ordenar_por],
    ['ordem', ord.valor.ordem],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

function validarAgenda(args) {
  const conhecidos = validarConhecidos(args, ['data_inicio', 'data_fim', 'termo', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const per = periodo(args);
  if (!per.ok) return per;
  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const pag = basePaginada(args, LIMITE_PADRAO, LIMITE_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['data_inicio', per.valor.data_inicio],
    ['data_fim', per.valor.data_fim],
    ['termo', termo.valor],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

function validarFerias(args) {
  const conhecidos = validarConhecidos(args, ['data_inicio', 'data_fim', 'termo', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const per = periodo(args);
  if (!per.ok) return per;
  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const pag = basePaginada(args, LIMITE_PADRAO, LIMITE_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['data_inicio', per.valor.data_inicio],
    ['data_fim', per.valor.data_fim],
    ['termo', termo.valor],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

function validarArquivos(args) {
  const conhecidos = validarConhecidos(args, ['termo', 'tags', 'tipo', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const tipo = textoOpcional(args, 'tipo', { regex: TEXTO_CATEGORIA });
  if (!tipo.ok) return tipo;

  let tags;
  if (args.tags !== undefined) {
    if (!Array.isArray(args.tags) || args.tags.length < 1 || args.tags.length > 5) {
      return falha('tags deve conter de 1 a 5 itens.');
    }
    tags = [];
    for (const item of args.tags) {
      if (typeof item !== 'string') return falha('cada tag deve ser texto.');
      const tag = item.trim();
      if (!tag || tag.length > 40 || !TAG_SEGURA.test(tag)) {
        return falha('tag invalida.');
      }
      tags.push(tag);
    }
  }

  const pag = basePaginada(args, LIMITE_ARQUIVOS_PADRAO, LIMITE_ARQUIVOS_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['termo', termo.valor],
    ['tags', tags],
    ['tipo', tipo.valor],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

function validarLinkArquivo(args) {
  const conhecidos = validarConhecidos(args, ['id']);
  if (conhecidos) return conhecidos;

  const id = args.id;
  if (!Number.isInteger(id) || id <= 0) {
    return falha('id deve ser inteiro positivo.');
  }
  return { ok: true, valor: { id } };
}

function validarServicos(args) {
  const conhecidos = validarConhecidos(args, ['termo', 'categoria', 'pagina', 'limite']);
  if (conhecidos) return conhecidos;

  const termo = textoOpcional(args, 'termo');
  if (!termo.ok) return termo;
  const categoria = textoOpcional(args, 'categoria', { regex: TEXTO_CATEGORIA });
  if (!categoria.ok) return categoria;
  const pag = basePaginada(args, LIMITE_ARQUIVOS_PADRAO, LIMITE_ARQUIVOS_MAXIMO);
  if (!pag.ok) return pag;

  return { ok: true, valor: comDefaults(args, [
    ['termo', termo.valor],
    ['categoria', categoria.valor],
    ['pagina', pag.valor.pagina],
    ['limite', pag.valor.limite],
  ]) };
}

export function validarEntrada(nome, args) {
  const entrada = ehObjeto(args) ? args : {};

  switch (nome) {
    case 'listar_funcionarios':
      return validarFuncionarios(entrada);
    case 'consultar_veiculos':
      return validarVeiculos(entrada);
    case 'consultar_agenda':
      return validarAgenda(entrada);
    case 'consultar_ferias':
      return validarFerias(entrada);
    case 'buscar_arquivos':
      return validarArquivos(entrada);
    case 'obter_link_arquivo':
      return validarLinkArquivo(entrada);
    case 'buscar_servicos':
      return validarServicos(entrada);
    default:
      return falha('Ferramenta desconhecida.');
  }
}
