// @ts-nocheck
/**
 * Edge Function `muse-api` - conector MCP somente leitura do SisAgri.
 *
 * Rotas:
 *   GET  /saude  (autenticada) -> { ok: true, servico: "muse-api" }
 *   POST /mcp    (autenticada) -> MCP Streamable HTTP stateless (JSON-RPC 2.0)
 *
 * Autenticacao: token proprio do Muse em Authorization: Bearer; o servidor
 * compara SHA-256(token) com MUSE_API_TOKEN_SHA256 em tempo constante.
 * Consultas usam login user-scoped da conta `consulta` (RLS/views publicas).
 * service_role so e usada no servidor para o log minimo em muse_api_log.
 *
 * Deploy: supabase functions deploy muse-api --no-verify-jwt
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  NOMES_FERRAMENTAS,
  PROTOCOLOS_MCP,
  DEFINICOES_FERRAMENTAS,
  validarEntrada,
  montarRespostaPaginada,
} from "./ferramentas.mjs";
import { hashSha256Hex, iguaisTempoConstante, extrairBearer } from "./seguranca.mjs";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TOKEN_HASH = (Deno.env.get("MUSE_API_TOKEN_SHA256") ?? "").toLowerCase();
const CONSULTA_EMAIL = Deno.env.get("MUSE_CONSULTA_EMAIL") ?? "";
const CONSULTA_PASSWORD = Deno.env.get("MUSE_CONSULTA_PASSWORD") ?? "";

const MAX_BODY_BYTES = 32 * 1024;
const TTL_LINK_SEGUNDOS = 900;
const BUCKET_ARQUIVOS = "arquivos-smader";

const HEADERS_JSON = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function json(corpo, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: HEADERS_JSON });
}

function semConteudo() {
  return new Response(null, { status: 202, headers: { "Cache-Control": "no-store" } });
}

function naoAutorizado() {
  return json({ erro: "Nao autorizado." }, 401);
}

function erroJsonRpc(id, code, message, status = 200) {
  return json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);
}

function configuracaoValida() {
  return Boolean(
    SUPABASE_URL
    && ANON_KEY
    && SERVICE_KEY
    && /^[0-9a-f]{64}$/.test(TOKEN_HASH)
    && CONSULTA_EMAIL
    && CONSULTA_PASSWORD,
  );
}

function recursoDaRota(pathname) {
  const partes = pathname.split("/").filter(Boolean);
  return partes.length ? partes[partes.length - 1] : "";
}

async function lerJsonLimitado(req) {
  let buffer;
  try {
    buffer = await req.arrayBuffer();
  } catch {
    return { ok: false, motivo: "invalido" };
  }
  if (buffer.byteLength > MAX_BODY_BYTES) {
    return { ok: false, motivo: "grande" };
  }
  try {
    return { ok: true, valor: JSON.parse(new TextDecoder().decode(buffer)) };
  } catch {
    return { ok: false, motivo: "invalido" };
  }
}

async function tokenValido(req) {
  const token = extrairBearer(req.headers.get("authorization"));
  if (!token) return false;
  const hash = await hashSha256Hex(token);
  return iguaisTempoConstante(hash, TOKEN_HASH);
}

function clienteAdmin() {
  return createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function registrarLog(admin, registro) {
  try {
    const { error } = await admin.from("muse_api_log").insert(registro);
    if (error) console.warn("[muse-api] falha ao registrar log");
  } catch {
    console.warn("[muse-api] falha ao registrar log");
  }
}

async function criarClienteConsulta() {
  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await authClient.auth.signInWithPassword({
    email: CONSULTA_EMAIL,
    password: CONSULTA_PASSWORD,
  });
  if (error || !data?.session?.access_token) {
    throw new Error("falha_login");
  }
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

function filtroIlike(colunas, termo) {
  return colunas.map((coluna) => `${coluna}.ilike.%${termo}%`).join(",");
}

function erroFerramenta(codigo, mensagem) {
  const e = new Error(codigo);
  e.codigo = codigo;
  e.mensagemPublica = mensagem;
  return e;
}

function falhaConsulta() {
  return erroFerramenta("falha_consulta", "Nao foi possivel concluir a consulta.");
}

function rangeDe(pagina, limite) {
  return [(pagina - 1) * limite, pagina * limite - 1];
}

function itensOuErro(resultado) {
  if (resultado.error) throw falhaConsulta();
  return { data: resultado.data ?? [], total: resultado.count ?? 0 };
}

async function listarFuncionarios(cliente, valor) {
  let query = cliente
    .from("funcionarios_publico")
    .select("id,nome,matricula,cargo,lotacao", { count: "exact" })
    .eq("publish_status", "published");
  if (valor.termo) {
    query = query.or(filtroIlike(["nome", "matricula", "cargo", "lotacao"], valor.termo));
  }
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order(valor.ordenar_por, { ascending: valor.ordem === "asc" })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      nome: r.nome ?? "",
      matricula: r.matricula ?? "",
      cargo: r.cargo ?? "",
      lotacao: r.lotacao ?? "",
    })),
  };
}

async function consultarVeiculos(cliente, valor) {
  let query = cliente
    .from("veiculos_publico")
    .select("id,nome,tipo,placa,marca,modelo,ano,situacao", { count: "exact" })
    .eq("publish_status", "published");
  if (valor.termo) {
    query = query.or(filtroIlike(["nome", "tipo", "marca", "modelo", "placa"], valor.termo));
  }
  if (valor.tipo) query = query.ilike("tipo", `%${valor.tipo}%`);
  if (valor.placa) query = query.ilike("placa", `%${valor.placa}%`);
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order(valor.ordenar_por, { ascending: valor.ordem === "asc" })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      nome: r.nome ?? "",
      tipo: r.tipo ?? "",
      placa: r.placa ?? "",
      marca: r.marca ?? "",
      modelo: r.modelo ?? "",
      ano: r.ano ?? null,
      situacao: r.situacao ?? "",
    })),
  };
}

async function consultarAgenda(cliente, valor) {
  let query = cliente
    .from("agenda_eventos")
    .select("id,titulo,data,data_fim,hora,hora_fim,tipo,local,descricao", { count: "exact" })
    .eq("publish_status", "published")
    .lte("data", valor.data_fim)
    .or(`data_fim.gte.${valor.data_inicio},and(data_fim.is.null,data.gte.${valor.data_inicio})`);
  if (valor.termo) {
    query = query.or(filtroIlike(["titulo", "descricao", "local"], valor.termo));
  }
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order("data", { ascending: true })
    .order("hora", { ascending: true })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      titulo: r.titulo ?? "",
      data: r.data ?? null,
      data_fim: r.data_fim ?? null,
      hora: r.hora ?? null,
      hora_fim: r.hora_fim ?? null,
      tipo: r.tipo ?? "",
      local: r.local ?? "",
      descricao: r.descricao ?? "",
    })),
  };
}

async function consultarFerias(cliente, valor) {
  let query = cliente
    .from("escala_ferias")
    .select("id,nome,cargo,periodo_inicio,periodo_fim,status", { count: "exact" })
    .eq("publish_status", "published")
    .lte("periodo_inicio", valor.data_fim)
    .gte("periodo_fim", valor.data_inicio);
  if (valor.termo) {
    query = query.or(filtroIlike(["nome", "cargo"], valor.termo));
  }
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order("periodo_inicio", { ascending: true })
    .order("nome", { ascending: true })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      nome: r.nome ?? "",
      cargo: r.cargo ?? "",
      periodo_inicio: r.periodo_inicio ?? null,
      periodo_fim: r.periodo_fim ?? null,
      status: r.status ?? "",
    })),
  };
}

async function buscarArquivos(cliente, valor) {
  let query = cliente
    .from("arquivos")
    .select("id,nome,tipo,tags,arquivo_nome", { count: "exact" })
    .eq("publish_status", "published");
  if (valor.termo) {
    query = query.or(filtroIlike(["nome", "arquivo_nome"], valor.termo));
  }
  if (valor.tags?.length) query = query.contains("tags", valor.tags);
  if (valor.tipo) query = query.ilike("tipo", `%${valor.tipo}%`);
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order("nome", { ascending: true })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      nome: r.nome ?? "",
      tipo: r.tipo ?? "",
      tags: Array.isArray(r.tags) ? r.tags : [],
      arquivo_nome: r.arquivo_nome ?? "",
    })),
  };
}

async function obterLinkArquivo(cliente, valor) {
  const { data, error } = await cliente
    .from("arquivos")
    .select("id,nome,tipo,arquivo_nome,storage_path,storage_bucket")
    .eq("id", valor.id)
    .eq("publish_status", "published")
    .maybeSingle();
  if (error) throw falhaConsulta();
  if (!data) {
    throw erroFerramenta("nao_encontrado", "Arquivo nao encontrado.");
  }

  const bucket = data.storage_bucket || BUCKET_ARQUIVOS;
  const path = data.storage_path;
  if (bucket !== BUCKET_ARQUIVOS || typeof path !== "string" || !path.trim()) {
    throw erroFerramenta("falha_assinatura", "Nao foi possivel gerar o link do arquivo.");
  }

  const { data: assinado, error: erroAssinatura } = await cliente.storage
    .from(bucket)
    .createSignedUrl(path, TTL_LINK_SEGUNDOS);
  if (erroAssinatura || !assinado?.signedUrl) {
    throw erroFerramenta("falha_assinatura", "Nao foi possivel gerar o link do arquivo.");
  }

  return {
    id: data.id,
    nome: data.nome ?? "",
    tipo: data.tipo ?? "",
    arquivo_nome: data.arquivo_nome ?? "",
    url_assinada: assinado.signedUrl,
    expira_em: new Date(Date.now() + TTL_LINK_SEGUNDOS * 1000).toISOString(),
  };
}

async function buscarServicos(cliente, valor) {
  let query = cliente
    .from("servicos")
    .select("id,nome,categoria,descricao,publico,como_solicitar,documentos,prazo,obs", { count: "exact" })
    .eq("publish_status", "published");
  if (valor.termo) {
    query = query.or(filtroIlike(["nome", "categoria", "descricao", "como_solicitar"], valor.termo));
  }
  if (valor.categoria) query = query.ilike("categoria", `%${valor.categoria}%`);
  const [de, ate] = rangeDe(valor.pagina, valor.limite);
  const resultado = await query
    .order("nome", { ascending: true })
    .order("id", { ascending: true })
    .range(de, ate);
  const { data, total } = itensOuErro(resultado);
  return {
    total,
    itens: data.map((r) => ({
      id: r.id,
      nome: r.nome ?? "",
      categoria: r.categoria ?? "",
      descricao: r.descricao ?? "",
      publico: r.publico ?? "",
      como_solicitar: r.como_solicitar ?? "",
      documentos: Array.isArray(r.documentos) ? r.documentos : [],
      prazo: r.prazo ?? "",
      obs: r.obs ?? "",
    })),
  };
}

async function executarFerramenta(nome, valor, cliente) {
  switch (nome) {
    case "listar_funcionarios":
      return listarFuncionarios(cliente, valor);
    case "consultar_veiculos":
      return consultarVeiculos(cliente, valor);
    case "consultar_agenda":
      return consultarAgenda(cliente, valor);
    case "consultar_ferias":
      return consultarFerias(cliente, valor);
    case "buscar_arquivos":
      return buscarArquivos(cliente, valor);
    case "obter_link_arquivo":
      return obterLinkArquivo(cliente, valor);
    case "buscar_servicos":
      return buscarServicos(cliente, valor);
    default:
      throw erroFerramenta("parametro_invalido", "Ferramenta desconhecida.");
  }
}

function resultadoFerramenta(payload, isError) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError,
  };
}

async function chamarFerramenta(nome, args, admin) {
  const inicio = Date.now();
  const validacao = validarEntrada(nome, args);
  if (!validacao.ok) {
    await registrarLog(admin, {
      ferramenta: nome,
      status: "erro",
      codigo_erro: "parametro_invalido",
      total_itens: null,
      duracao_ms: Math.max(0, Date.now() - inicio),
    });
    return resultadoFerramenta({ erro: validacao.erro }, true);
  }

  try {
    const cliente = await criarClienteConsulta();
    const bruto = await executarFerramenta(nome, validacao.valor, cliente);
    const ehLink = nome === "obter_link_arquivo";
    const payload = ehLink
      ? bruto
      : montarRespostaPaginada({
          total: bruto.total,
          pagina: validacao.valor.pagina,
          limite: validacao.valor.limite,
          itens: bruto.itens,
        });
    const total = ehLink ? 1 : payload.total;
    await registrarLog(admin, {
      ferramenta: nome,
      status: "ok",
      codigo_erro: null,
      total_itens: total,
      duracao_ms: Math.max(0, Date.now() - inicio),
    });
    return resultadoFerramenta(payload, false);
  } catch (e) {
    const codigo = e?.codigo || "falha_consulta";
    const mensagem = e?.mensagemPublica || "Nao foi possivel concluir a consulta.";
    await registrarLog(admin, {
      ferramenta: nome,
      status: "erro",
      codigo_erro: codigo,
      total_itens: null,
      duracao_ms: Math.max(0, Date.now() - inicio),
    });
    return resultadoFerramenta({ erro: { codigo, mensagem } }, true);
  }
}

async function tratarMcp(req, admin) {
  const corpo = await lerJsonLimitado(req);
  if (!corpo.ok) {
    if (corpo.motivo === "grande") {
      return erroJsonRpc(null, -32600, "Requisicao grande demais.", 413);
    }
    return erroJsonRpc(null, -32700, "JSON invalido.", 400);
  }

  const msg = corpo.valor;
  if (
    !msg || typeof msg !== "object" || Array.isArray(msg)
    || msg.jsonrpc !== "2.0" || typeof msg.method !== "string"
  ) {
    const id = msg && typeof msg === "object" && !Array.isArray(msg) ? msg.id : null;
    return erroJsonRpc(id, -32600, "Requisicao JSON-RPC invalida.", 400);
  }

  const temId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = temId ? msg.id : null;

  if (msg.method.startsWith("notifications/")) {
    return semConteudo();
  }
  if (!temId) return semConteudo();

  if (msg.method === "initialize") {
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};
    const pedido = params.protocolVersion;
    const protocolo = PROTOCOLOS_MCP.includes(pedido) ? pedido : PROTOCOLOS_MCP[0];
    return json({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: protocolo,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "sisagri-muse-api", version: "1.0.0" },
      },
    });
  }

  if (msg.method === "ping") {
    return json({ jsonrpc: "2.0", id, result: {} });
  }

  if (msg.method === "tools/list") {
    return json({ jsonrpc: "2.0", id, result: { tools: DEFINICOES_FERRAMENTAS } });
  }

  if (msg.method === "tools/call") {
    const params = msg.params;
    if (!params || typeof params !== "object" || Array.isArray(params) || typeof params.name !== "string") {
      return erroJsonRpc(id, -32602, "Parametros invalidos.");
    }
    if (!NOMES_FERRAMENTAS.includes(params.name)) {
      return erroJsonRpc(id, -32602, "Ferramenta desconhecida.");
    }
    if (params.arguments !== undefined && params.arguments !== null && (typeof params.arguments !== "object" || Array.isArray(params.arguments))) {
      return erroJsonRpc(id, -32602, "Argumentos invalidos.");
    }
    const result = await chamarFerramenta(params.name, params.arguments ?? {}, admin);
    return json({ jsonrpc: "2.0", id, result });
  }

  return erroJsonRpc(id, -32601, "Metodo nao encontrado.");
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }

    if (!configuracaoValida()) {
      return json({ erro: "Muse API nao configurada." }, 500);
    }

    const pathname = new URL(req.url).pathname;
    const recurso = recursoDaRota(pathname);

    if (recurso !== "mcp" && recurso !== "saude") {
      return json({ erro: "Rota nao encontrada." }, 404);
    }

    if (recurso === "saude" && req.method !== "GET") {
      return json({ erro: "Metodo nao permitido." }, 405);
    }
    if (recurso === "mcp" && req.method !== "POST") {
      return json({ erro: "Metodo nao permitido." }, 405);
    }

    if (!(await tokenValido(req))) return naoAutorizado();

    if (recurso === "saude") {
      return json({ ok: true, servico: "muse-api" });
    }

    const admin = clienteAdmin();
    return await tratarMcp(req, admin);
  } catch {
    return json({ erro: "Erro interno." }, 500);
  }
});
