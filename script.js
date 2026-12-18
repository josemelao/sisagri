/* ============================================================
   SMADER — script.js
   Lógica principal e navegação SPA.
   Os dados vêm de dados.js (via db.js) — não edite dados aqui.
   Para editar dados, use o painel Admin (/admin.html).
   ============================================================ */

/* ============================================================
   VARIÁVEIS DE DADOS — populadas pelo db.js na inicialização
   Estas variáveis são usadas em todo o script como antes,
   mas agora vêm do DB (localStorage ou Supabase no futuro).
   ============================================================ */
let funcionarios  = [];
let manuais       = [];
let processos     = [];
let arquivos      = [];
let veiculos      = [];
let sistemas      = [];
let servicos      = [];
let infoJuridico  = [];
let infoMunicipio = [];
let infoOrgaos    = [];
let avisos        = [];
let agendaEventos = [];
let escalaFerias  = [];
let acessoRapido  = [];
const modulosInicializados = new Set();
const sincronizacoesEmAndamento = new Set();
let paginaAtiva = "";
let globalSearchIndex = [];
let globalSearchIndexReady = false;
let globalSearchIndexBuilding = false;
let bootHideTimer = null;
let authRecarregando = false;
let identidadeAuthAnterior = null;
const MODULE_SEARCH_STATE_KEY = "smader_module_search_state_v1";

function isPublished(item) {
  if (!item || typeof item !== "object") return false;
  // Fail-closed: só 'published' explícito aparece no site. Registro sem status
  // é rascunho. O formato antigo (dados.js/localStorage sem o campo) é migrado
  // uma vez em db.js antes de chegar aqui.
  return item.publish_status === "published";
}

function filterPublished(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(isPublished);
}

/**
 * Evita trocar o innerHTML quando os dados que alimentam o bloco não mudaram.
 * Sem isso, qualquer evento de coleção (inclusive o sync de foco) re-renderiza
 * férias, acesso rápido, avisos, eventos e calendário, causando flicker.
 */
const RENDER_SIGNATURES = new WeakMap();

function renderSeMudou(container, assinatura, renderFn) {
  if (!container) return false;
  if (RENDER_SIGNATURES.get(container) === assinatura) return false;
  renderFn();
  RENDER_SIGNATURES.set(container, assinatura);
  return true;
}

/** True quando a sessao atual tem acesso administrativo (admin ou servidor). */
function acessoAdministrativoAtivo() {
  return typeof DB !== "undefined"
    && typeof DB.temAcessoInterno === "function"
    && DB.temAcessoInterno() === true;
}

/** True quando a sessao atual pode ver todo o conteudo publicado (inclui consulta). */
function acessoInternoAtivo() {
  if (typeof DB === "undefined") return false;
  if (typeof DB.temAcessoLeitura === "function" && DB.temAcessoLeitura() === true) return true;
  return acessoAdministrativoAtivo();
}

/* ============================================================
   FASE 3 — PII MASCARADA POR PADRAO + TOGGLE DE SESSAO
   ============================================================ */
let piiRevelado = false;
let ultimoDetalhe = null;
let relatorioAtivoTipo = null;

function mascararPii(tipo, valor) {
  const u = window.SisUtils || {};
  if (tipo === "cpf" && u.mascararCpf) return u.mascararCpf(valor);
  if (tipo === "telefone" && u.mascararTelefone) return u.mascararTelefone(valor);
  if (tipo === "email" && u.mascararEmail) return u.mascararEmail(valor);
  if (tipo === "chassi" && u.mascararChassi) return u.mascararChassi(valor);
  if (tipo === "renavam" && u.mascararRenavam) return u.mascararRenavam(valor);
  return valor ? "***" : "—";
}

function valorPii(tipo, valor) {
  if (!acessoInternoAtivo() || valor === null || valor === undefined || String(valor).trim() === "") return null;
  return piiRevelado ? valor : mascararPii(tipo, valor);
}

function valorPiiOuTraco(tipo, valor) {
  if (valor === null || valor === undefined || String(valor).trim() === "") return "-";
  return piiRevelado ? valor : mascararPii(tipo, valor);
}

function piiToggleHTML() {
  return `<div class="detail-actions detail-actions--inline"><button type="button" class="pii-toggle-btn" data-acao="toggle-pii" aria-pressed="${piiRevelado ? "true" : "false"}"><i class="ph-bold ${piiRevelado ? "ph-eye-closed" : "ph-eye"}"></i> ${piiRevelado ? "Ocultar dados" : "Revelar dados"}</button></div>`;
}

function atualizarBotoesPii() {
  const btn = document.getElementById("relatorio-pii-btn");
  if (btn) {
    btn.setAttribute("aria-pressed", piiRevelado ? "true" : "false");
    const label = document.getElementById("relatorio-pii-label");
    if (label) label.textContent = piiRevelado ? "Ocultar dados" : "Revelar dados";
  }
}

function alternarPii() {
  piiRevelado = !piiRevelado;
  atualizarBotoesPii();
  if (ultimoDetalhe?.tipo === "funcionario") {
    openFuncionario(ultimoDetalhe.id);
  } else if (ultimoDetalhe?.tipo === "veiculo") {
    openVeiculo(ultimoDetalhe.id);
  }
  const view = document.getElementById("relatorio-view");
  if (relatorioAtivoTipo && view && !view.hidden) openRelatorio(relatorioAtivoTipo);
}

function resetPiiEstado() {
  piiRevelado = false;
  atualizarBotoesPii();
}

/* ============================================================
   FASE 3 — SAUDACAO DINAMICA, AVISO DISCRETO E ACOES DE DETALHE
   ============================================================ */
function derivarNomeSaudacao(usuario) {
  const nomeMeta = String(usuario?.nome || usuario?.name || usuario?.full_name || "").trim();
  if (nomeMeta) return nomeMeta;
  const email = String(usuario?.email || "").trim();
  const base = email.includes("@") ? email.slice(0, email.indexOf("@")) : email;
  const limpo = base.replace(/[._-]+/g, " ").trim();
  if (!limpo) return "equipe";
  return limpo.split(/\s+/)
    .filter(Boolean)
    .map(p => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

function montarSaudacao(usuario, data = new Date()) {
  const hora = data.getHours();
  const periodo = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
  return `${periodo}, ${derivarNomeSaudacao(usuario)}`;
}

function atualizarSaudacao(data = new Date()) {
  const el = document.getElementById("saudacao-dashboard");
  if (!el) return;
  const autenticado = typeof DB !== "undefined" && typeof DB.autenticado === "function" && DB.autenticado();
  if (!autenticado) {
    el.textContent = "Bom dia, equipe \ud83c\udf3f";
    return;
  }
  const usuario = typeof DB.usuarioAtual === "function" ? DB.usuarioAtual() : null;
  el.textContent = montarSaudacao(usuario, data);
}

let avisoAppTimer = null;
function mostrarAvisoApp(texto, duracao = 2600) {
  const el = document.getElementById("app-notice");
  if (!el) return;
  el.textContent = texto;
  el.hidden = false;
  el.classList.add("visible");
  if (avisoAppTimer) clearTimeout(avisoAppTimer);
  avisoAppTimer = setTimeout(() => {
    el.hidden = true;
    el.classList.remove("visible");
  }, duracao);
}

function linkAbsolutoDetalhe(hash) {
  const base = `${location.origin}${location.pathname}`;
  return new URL(hash || "", base).href;
}

async function copiarLinkDetalhe() {
  const overlay = document.querySelector(".detail-overlay.open");
  const hash = overlay?.dataset?.deepLink || `#/${paginaAtiva || "dashboard"}`;
  const url = linkAbsolutoDetalhe(hash);
  let copiado = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      copiado = true;
    }
  } catch {}
  if (!copiado) {
    try {
      const area = document.createElement("textarea");
      area.value = url;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      copiado = document.execCommand && document.execCommand("copy");
      area.remove();
    } catch {}
  }
  mostrarAvisoApp(copiado ? "Link copiado" : url);
}

async function copiarTextoParaWhatsAppServico(id) {
  const s = getPublishedServicoById(id);
  if (!s || !window.SisUtils?.montarTextoWhatsAppServico) return;
  const processo = (s.processos_ids || [])
    .map((pid) => getPublishedProcessoById(pid))
    .find(Boolean) || null;
  const texto = window.SisUtils.montarTextoWhatsAppServico(s, processo);
  if (!texto) {
    mostrarAvisoApp("Nenhum texto disponível para este serviço.");
    return;
  }
  let copiado = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(texto);
      copiado = true;
    }
  } catch {}
  if (!copiado) {
    try {
      const area = document.createElement("textarea");
      area.value = texto;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      copiado = document.execCommand && document.execCommand("copy");
      area.remove();
    } catch {}
  }
  mostrarAvisoApp(copiado ? "Texto copiado para WhatsApp" : "Não foi possível copiar o texto.");
}

function baixarICSEventoAtual() {
  if (ultimoDetalhe?.tipo !== "evento") return;
  const evento = getPublishedEventoById(ultimoDetalhe.id);
  if (!evento || !window.SisUtils?.gerarICS) return;
  const ics = window.SisUtils.gerarICS(evento, {
    tipo: "evento",
    id: evento.id,
    url: linkAbsolutoDetalhe(`#/agenda/evento/${evento.id}`),
  });
  if (!ics) return;
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `evento-${evento.id}.ics`;
  a.click();
  URL.revokeObjectURL(a.href);
  mostrarAvisoApp("Arquivo .ics gerado");
}

/* ============================================================
   SELO DE FRESCOR / OFFLINE / PENDENCIAS (Fase 2.2)
   ============================================================ */
function formatarHoraSeloBanco(timestamp) {
  const data = new Date(Number(timestamp) || Date.now());
  if (Number.isNaN(data.getTime())) return "";
  return `${String(data.getHours()).padStart(2, "0")}:${String(data.getMinutes()).padStart(2, "0")}`;
}

function formatarDataHoraSeloBanco(timestamp) {
  const data = new Date(Number(timestamp));
  if (!timestamp || Number.isNaN(data.getTime())) return "";
  return `${String(data.getDate()).padStart(2, "0")}/${String(data.getMonth() + 1).padStart(2, "0")} ${formatarHoraSeloBanco(timestamp)}`;
}

function textoStatusBanco(status) {
  if (!status) return "";
  if (status.ultimoConflito) return String(status.ultimoConflito);
  const pendentes = Number(status.pendentes) || 0;
  if (pendentes > 0) return `${pendentes} alteração(ões) pendente(s)`;
  if (status.offline) {
    const quando = formatarDataHoraSeloBanco(status.salvoEm);
    return quando ? `Sem conexão — dados locais de ${quando}` : "Sem conexão — dados locais";
  }
  if (status.provider === "supabase" && status.supabaseConnected) {
    return `Atualizado às ${formatarHoraSeloBanco(status.salvoEm || Date.now())}`;
  }
  if (status.supabaseConfigured) return "Sem conexão — modo local";
  return "";
}

function atualizarSeloBanco() {
  const el = document.getElementById("db-freshness");
  if (!el) return;
  const status = typeof DB !== "undefined" && typeof DB.getStatus === "function"
    ? DB.getStatus()
    : null;
  if (!status) {
    el.hidden = true;
    return;
  }
  const autenticado = typeof DB.autenticado === "function" && DB.autenticado() === true;
  const texto = textoStatusBanco(status);
  const mostrar = Boolean(texto) && (
    autenticado
    || status.offline === true
    || Boolean(status.ultimoConflito)
    || Number(status.pendentes) > 0
  );
  el.hidden = !mostrar;
  if (!mostrar) return;

  const textEl = document.getElementById("db-freshness-text");
  if (textEl) textEl.textContent = texto;
  const retry = document.getElementById("db-freshness-retry");
  if (retry) retry.hidden = !(status.offline === true || Boolean(status.ultimoConflito));
  el.classList.toggle("is-offline", status.offline === true || Boolean(status.ultimoConflito));
  el.title = status.offline ? "Anexos e imagens podem não abrir sem conexão." : "";
}

let seloBancoIniciado = false;
let reconectandoBanco = false;

async function tentarReconectarBanco() {
  if (reconectandoBanco) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    atualizarSeloBanco();
    return;
  }
  const status = typeof DB !== "undefined" && typeof DB.getStatus === "function"
    ? DB.getStatus()
    : null;
  if (!status) return;
  const temPendencias = Number(status.pendentes) > 0;
  if (!status.offline && !temPendencias && !status.ultimoConflito) {
    atualizarSeloBanco();
    return;
  }
  if (status.ultimoConflito && !status.offline && !temPendencias) {
    if (typeof location !== "undefined" && typeof location.reload === "function") location.reload();
    return;
  }
  reconectandoBanco = true;
  try {
    if (temPendencias && typeof DB.flushPendingWrites === "function") {
      await DB.flushPendingWrites();
    }
    const depois = DB.getStatus();
    if (depois?.offline) {
      if (typeof DB.autenticado === "function" && DB.autenticado()) {
        await recarregarAposAuth();
      } else if (typeof location !== "undefined" && typeof location.reload === "function") {
        location.reload();
      }
    }
  } catch (erro) {
    console.warn("[App] Falha ao tentar reconectar:", erro);
  } finally {
    reconectandoBanco = false;
    atualizarSeloBanco();
  }
}

function initSeloBanco() {
  if (seloBancoIniciado) return;
  seloBancoIniciado = true;
  window.addEventListener("db:status-changed", atualizarSeloBanco);
  window.addEventListener("online", tentarReconectarBanco);
  window.addEventListener("focus", tentarReconectarBanco);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      atualizarSaudacao();
      tentarReconectarBanco();
    }
  });
  document.getElementById("db-freshness-retry")?.addEventListener("click", tentarReconectarBanco);
  atualizarSeloBanco();
}

function findPublishedById(list, id) {
  if (!Array.isArray(list)) return null;
  const targetId = String(id);
  return list.find(item => String(item?.id) === targetId && isPublished(item)) || null;
}

function getPublishedFuncionarioById(id) {
  return findPublishedById(funcionarios, id);
}

function getPublishedManualById(id) {
  return findPublishedById(manuais, id);
}

function getPublishedProcessoById(id) {
  return findPublishedById(processos, id);
}

function getPublishedArquivoById(id) {
  return findPublishedById(arquivos, id);
}

async function baixarArquivo(url, nomeArquivo = "arquivo") {
  try {
    const resposta = await fetch(url);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    const blob = await resposta.blob();
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = nomeArquivo || "arquivo";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } catch (erro) {
    console.warn("[Arquivos] Falha no download forçado. Abrindo URL diretamente.", erro);
    window.open(url, "_blank", "noopener");
  }
}

/**
 * Download de arquivo do Storage: renova a URL assinada no clique (o cache do
 * DB devolve a mesma enquanto ela ainda vale) e cai para o href atual se falhar.
 */
async function baixarArquivoStorage(el) {
  let href = el.dataset.baixarHref || "";
  const bucket = el.dataset.storageBucket || "";
  const path = el.dataset.storagePath || "";
  const nome = el.dataset.baixarNome || "arquivo";

  if (path && !href.startsWith("data:")) {
    const assinada = await DB.createSignedUrl(bucket, path);
    if (assinada) href = assinada;
  }

  if (!href || href === "#") {
    console.warn("[Arquivos] Não foi possível obter a URL do arquivo.", { bucket, path });
    return;
  }

  await baixarArquivo(href, nome);
}

function getArquivoLinkMeta(arquivo) {
  if (!arquivo) return { href: "", attrs: "", isDownload: false, isExternal: false };
  const storageBucket = arquivo.storage_bucket || "arquivos-smader";
  const storagePath = arquivo.storage_path || "";
  const href = arquivo.arquivo_data || arquivo.url_assinada || arquivo.url || "";
  const isDownload = !!(arquivo.arquivo_data || storagePath);
  if (!href && !(storagePath && isDownload)) {
    return { href: "", attrs: "", isDownload: false, isExternal: false };
  }
  const nomeArquivo = arquivo.arquivo_nome || arquivo.nome || "arquivo";
  return {
    href: href || "#",
    attrs: isDownload
      ? `download="${escapeAttr(nomeArquivo)}" data-baixar-href="${escapeAttr(href)}" data-baixar-nome="${escapeAttr(nomeArquivo)}" data-storage-bucket="${escapeAttr(storageBucket)}" data-storage-path="${escapeAttr(storagePath)}" data-acao="baixar-arquivo-storage"`
      : 'target="_blank" rel="noopener"',
    isDownload,
    isExternal: !isDownload,
  };
}

/**
 * Detecta o tipo de preview possí­vel para um arquivo.
 * Ordem de prioridade: extensão da URL â†’ extensão do arquivo_nome â†’ campo tipo.
 * Retorna: 'pdf' | 'imagem' | null
 */
function _detectarTipoPreview(a) {
  const IMAGENS  = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
  const OFFICE   = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt'];

  function extDe(str) {
    if (!str) return '';
    const semQuery = str.split('?')[0];
    const partes = semQuery.split('.');
    return partes.length > 1 ? partes[partes.length - 1].toLowerCase() : '';
  }

  // 1. extensão da URL
  const extUrl = extDe(a.url);
  if (extUrl === 'pdf') return 'pdf';
  if (IMAGENS.includes(extUrl)) return 'imagem';
  if (OFFICE.includes(extUrl)) return 'office';

  // 2. extensão do nome original do arquivo
  const extNome = extDe(a.arquivo_nome);
  if (extNome === 'pdf') return 'pdf';
  if (IMAGENS.includes(extNome)) return 'imagem';
  if (OFFICE.includes(extNome)) return 'office';

  // 3. campo tipo como fallback
  const tipo = (a.tipo || '').toUpperCase();
  if (tipo === 'PDF') return 'pdf';
  if (['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'JPG/JPEG'].includes(tipo)) return 'imagem';
  if (['DOCX', 'DOC', 'XLSX', 'XLS', 'PPTX', 'PPT'].includes(tipo)) return 'office';

  return null;
}

/**
 * Retorna o HTML do bloco de preview para o painel de detalhes de arquivo.
 * Nunca quebra o painel — sempre tem fallback.
 * O botão de download/link externo é responsabilidade de quem chama.
 */
function getArquivoPreviewHTML(a) {
  const url = a.arquivo_data || a.url_assinada || a.url || '';
  if (!url) return '';

  const tipo = _detectarTipoPreview(a);
  // Preview Office envia o arquivo ao Microsoft Office Online; so e exibido
  // quando o admin marca explicitamente o arquivo como seguro para isso.
  if (tipo === 'office' && a.permitir_preview_office !== true) return '';

  if (tipo === 'imagem') {
    return `
      <hr class="detail-divider">
      <p class="detail-section-title">Pré-visualização</p>
      <div class="arquivo-preview-container">
        <img
          src="${escapeAttr(urlSegura(url))}"
          alt="${escapeAttr(a.nome || 'Imagem')}"
          class="arquivo-preview-img"
        />
      </div>`;
  }

  if (tipo === 'pdf') {
    return `
      <hr class="detail-divider">
      <p class="detail-section-title">Pré-visualização</p>
      <div class="arquivo-preview-container">
        <iframe
          src="${escapeAttr(urlSegura(url))}"
          class="arquivo-preview-pdf"
          title="${escapeAttr(a.nome || 'PDF')}"
          loading="lazy"
        ></iframe>
        <p class="arquivo-preview-pdf-aviso">
          <i class="ph-bold ph-info"></i>
          Se o documento não carregar, use o botão abaixo para baixar ou abrir.
        </p>
      </div>`;
  }

  if (tipo === 'office') {
    const viewerUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`;
    return `
      <hr class="detail-divider">
      <p class="detail-section-title">Pré-visualização</p>
      <div class="arquivo-preview-container">
        <iframe
          src="${escapeAttr(viewerUrl)}"
          class="arquivo-preview-pdf"
          title="${escapeAttr(a.nome || 'Documento')}"
          loading="lazy"
          allowfullscreen
        ></iframe>
        <p class="arquivo-preview-pdf-aviso">
          <i class="ph-bold ph-info"></i>
          Visualização via Microsoft Office Online. Se não carregar, use o botão abaixo para baixar.
        </p>
      </div>`;
  }

  return `
      <hr class="detail-divider">
      <p class="detail-section-title">Pré-visualização</p>
      <div class="arquivo-preview-container">
        <p class="arquivo-preview-fallback">Pré-visualização não disponível para este tipo de arquivo.</p>
      </div>`;
}

function getPublishedVeiculoById(id) {
  return findPublishedById(veiculos, id);
}

function getPublishedSistemaById(id) {
  return findPublishedById(sistemas, id);
}

function getPublishedServicoById(id) {
  return findPublishedById(servicos, id);
}

function getPublishedAvisoById(id) {
  return findPublishedById(avisos, id);
}

function getPublishedEventoById(id) {
  return findPublishedById(agendaEventos, id);
}

const bootState = {
  screen: null,
  title: null,
  sub: null,
  progressBar: null,
};

let bootProgressTimer = null;
let bootProgressoAtual = 8;
let bootSessaoAtiva = false;
let bootSessaoInicio = 0;
const BOOT_SESSAO_MIN_MS = 450;

function initBootScreen() {
  bootState.screen = document.getElementById("boot-screen");
  bootState.title = document.getElementById("boot-title");
  bootState.sub = document.getElementById("boot-sub");
  bootState.progressBar = document.getElementById("boot-progress-bar");
}

function setBootProgress(percent, title, sub) {
  if (!bootState.screen) return;
  if (title && bootState.title) bootState.title.textContent = title;
  if (sub && bootState.sub) bootState.sub.textContent = sub;
  bootProgressoAtual = Math.max(8, Math.min(100, Number(percent) || 8));
  if (bootState.progressBar) {
    bootState.progressBar.style.width = `${bootProgressoAtual}%`;
  }
}

/**
 * Avança a barra em passos variáveis até 90%. Os marcos do boot (dados,
 * interface) só elevam o mínimo; o restante é imprevisível de propósito.
 */
function iniciarProgressoBoot(titulo, sub, inicio = 8) {
  if (!bootState.screen) initBootScreen();
  if (bootProgressTimer) clearInterval(bootProgressTimer);

  bootProgressoAtual = Math.max(8, Math.min(90, Number(inicio) || 8));
  setBootProgress(bootProgressoAtual, titulo, sub);

  bootProgressTimer = setInterval(() => {
    if (bootProgressoAtual >= 90) return;
    const restante = 90 - bootProgressoAtual;
    const passo = Math.max(0.6, restante * 0.08) * (0.5 + Math.random());
    setBootProgress(Math.min(90, bootProgressoAtual + passo));
  }, 320);
}

function finalizarProgressoBoot(titulo, sub) {
  if (bootProgressTimer) {
    clearInterval(bootProgressTimer);
    bootProgressTimer = null;
  }
  setBootProgress(100, titulo, sub);
}

function hideBootScreen() {
  if (!bootState.screen) return;
  if (bootProgressTimer) {
    clearInterval(bootProgressTimer);
    bootProgressTimer = null;
  }
  if (bootHideTimer) clearTimeout(bootHideTimer);
  bootHideTimer = setTimeout(() => {
    bootState.screen.classList.add("is-hidden");
    document.body.classList.remove("app-loading");
    document.body.style.overflow = "";
  }, 320);
}

/** Reutiliza o boot screen para a transição curta de login/logout. */
function mostrarBootSessao(titulo, sub) {
  initBootScreen();
  if (!bootState.screen) return;

  if (bootSessaoAtiva) {
    setBootProgress(Math.max(bootProgressoAtual, 24), titulo, sub);
    return;
  }

  if (bootHideTimer) {
    clearTimeout(bootHideTimer);
    bootHideTimer = null;
  }

  bootSessaoAtiva = true;
  bootSessaoInicio = Date.now();
  bootState.screen.classList.remove("is-hidden", "is-complete");
  bootState.screen.setAttribute("aria-busy", "true");
  document.body.classList.add("app-loading");
  document.body.style.overflow = "hidden";
  iniciarProgressoBoot(titulo, sub, 18);
}

/** Fecha a transição de sessão respeitando um tempo mínimo legível. */
async function finalizarBootSessao(titulo = "Sessão atualizada", sub = "Os dados foram recarregados.") {
  if (!bootSessaoAtiva) return;
  bootSessaoAtiva = false;

  const restante = Math.max(0, BOOT_SESSAO_MIN_MS - (Date.now() - bootSessaoInicio));
  if (restante > 0) {
    await new Promise(resolve => setTimeout(resolve, restante));
  }

  if (!bootState.screen) return;
  bootState.screen.classList.add("is-complete");
  bootState.screen.setAttribute("aria-busy", "false");
  finalizarProgressoBoot(titulo, sub);
  hideBootScreen();
}

async function waitForInitialPaint() {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch (_) {}
  }
}

/** Carrega todas as coleções do DB para as variáveis locais */
function carregarDados() {
  funcionarios  = filterPublished(DB.get('funcionarios'));
  manuais       = filterPublished(DB.get('manuais'));
  processos     = filterPublished(DB.get('processos'));
  arquivos      = filterPublished(DB.get('arquivos'));
  veiculos      = filterPublished(DB.get('veiculos'));
  sistemas      = filterPublished(DB.get('sistemas'));
  servicos      = filterPublished(DB.get('servicos'));
  infoJuridico  = filterPublished(DB.get('infoJuridico'));
  infoMunicipio = filterPublished(DB.get('infoMunicipio'));
  infoOrgaos    = filterPublished(DB.get('infoOrgaos'));
  avisos        = filterPublished(DB.get('avisos'));
  agendaEventos = filterPublished(DB.get('agendaEventos'));
  escalaFerias  = filterPublished(DB.get('escalaFerias'));
  acessoRapido  = filterPublished(DB.get('acessoRapido'));
}

function refreshLiveSections() {
  renderFerias();
  renderAcessoRapido();
  renderDashAvisos();
  renderDashEventos();
  renderCalendar();
}

const COLECOES_DASHBOARD = new Set([
  'escalaFerias',
  'funcionarios',
  'acessoRapido',
  'avisos',
  'agendaEventos',
]);

const COLECOES_BUSCA_GLOBAL = new Set([
  'funcionarios',
  'manuais',
  'processos',
  'arquivos',
  'veiculos',
  'sistemas',
  'servicos',
  'infoJuridico',
  'infoMunicipio',
  'infoOrgaos',
  'avisos',
  'agendaEventos',
]);

function renderizarColecaoNoDashboard(colecao) {
  if (colecao === 'escalaFerias' || colecao === 'funcionarios') renderFerias();
  if (colecao === 'acessoRapido') renderAcessoRapido();
  if (colecao === 'avisos') renderDashAvisos();
  if (colecao === 'agendaEventos') {
    renderDashEventos();
    renderCalendar();
  }
}

window.addEventListener('db:collection-updated', (event) => {
  const colecao = event?.detail?.colecao;
  carregarDados();

  if (!colecao) {
    refreshLiveSections();
  } else if (COLECOES_DASHBOARD.has(colecao)) {
    renderizarColecaoNoDashboard(colecao);
  } else if (!COLECOES_BUSCA_GLOBAL.has(colecao)) {
    // Coleção nova/desconhecida: mantém o comportamento antigo.
    refreshLiveSections();
  }

  // Escala e acesso rápido não entram na busca global: não invalida o índice.
  if (!colecao || COLECOES_BUSCA_GLOBAL.has(colecao)) {
    invalidateGlobalSearchIndex();
    scheduleGlobalSearchIndexBuild();
  }
});

const SYNC_FERIAS_INTERVALO_MS = 60_000;
const REVALIDACAO_ACESSO_INTERVALO_MS = 60 * 60 * 1000;
let ultimaSyncFeriasEm = 0;
let ultimaRevalidacaoAcessoEm = Date.now();
let revalidandoAcesso = false;

function syncFeriasWhenPageBecomesActive() {
  if (!acessoInternoAtivo()) return;
  if (document.visibilityState === 'hidden' || !window.DB?.refreshCollection) return;

  const agora = Date.now();
  if (agora - ultimaSyncFeriasEm < SYNC_FERIAS_INTERVALO_MS) return;
  ultimaSyncFeriasEm = agora;

  DB.refreshCollection('escalaFerias').catch((error) => {
    ultimaSyncFeriasEm = 0;
    console.warn('[App] Falha ao sincronizar escalaFerias ao reativar a pagina.', error);
  });
}

window.addEventListener('focus', syncFeriasWhenPageBecomesActive);
document.addEventListener('visibilitychange', syncFeriasWhenPageBecomesActive);

/**
 * O Supabase dispara `SIGNED_IN` ao revalidar a mesma sessao quando a aba
 * volta a ficar visivel. Isso nao e um login novo e nao deve recarregar a UI.
 */
function deveRecarregarAposEventoAuth(evento, identidadeAtual, identidadeAnterior) {
  if (evento === "SIGNED_IN") {
    return !!identidadeAtual && identidadeAtual !== identidadeAnterior;
  }
  if (evento === "SIGNED_OUT") return !!identidadeAnterior;
  return false;
}

/** Revalida a permissao no maximo uma vez por hora, sem abrir o boot. */
async function revalidarAcessoWhenPageBecomesActive() {
  if (!acessoAdministrativoAtivo()) return;
  if (document.visibilityState === 'hidden' || authRecarregando || revalidandoAcesso) return;
  if (typeof DB === "undefined" || typeof DB.isStaff !== "function") return;

  const agora = Date.now();
  if (agora - ultimaRevalidacaoAcessoEm < REVALIDACAO_ACESSO_INTERVALO_MS) return;
  ultimaRevalidacaoAcessoEm = agora;
  revalidandoAcesso = true;

  try {
    const staff = await DB.isStaff();
    if (!staff && DB.motivoUltimoAcesso === "sem_sessao") {
      await recarregarAposAuth();
    }
  } catch (error) {
    console.warn("[App] Falha ao revalidar acesso ao reativar a pagina.", error);
  } finally {
    revalidandoAcesso = false;
  }
}

window.addEventListener('focus', revalidarAcessoWhenPageBecomesActive);
document.addEventListener('visibilitychange', revalidarAcessoWhenPageBecomesActive);

function invalidateGlobalSearchIndex() {
  globalSearchIndex = [];
  globalSearchIndexReady = false;
  globalSearchIndexBuilding = false;
}

function scheduleGlobalSearchIndexBuild() {
  if (globalSearchIndexReady || globalSearchIndexBuilding) return;
  globalSearchIndexBuilding = true;

  const run = () => rebuildGlobalSearchIndex();
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 150);
  }
}

/* ============================================================
   INICIALIZAÇÃO
   ============================================================ */
/* ============================================================
   PREVIA DE RASCUNHO (fase 2.3) — modo `?previa=1`
   ------------------------------------------------------------
   O painel abre esta pagina num iframe e manda o rascunho por postMessage.
   Aqui NAO ha boot de dados: a pagina so valida a mensagem (mesma origem,
   window pai e nonce), guarda o registro em memoria (DB.aplicarPrevia) e
   abre o painel de detalhe publico que ja existe. Nada e gravado.
   ============================================================ */
const PREVIA_COLECOES = {
  agendaEventos: "openEvento",
  arquivos: "openArquivo",
  avisos: "openAviso",
  funcionarios: "openFuncionario",
  infoJuridico: "openJuridico",
  infoMunicipio: "openMunicipio",
  infoOrgaos: "openOrgao",
  manuais: "openManual",
  processos: "openProcesso",
  servicos: "openServico",
  sistemas: "openSistema",
  veiculos: "openVeiculo",
};

const PREVIA_OVERLAYS = {
  agendaEventos: "evento-detail-overlay",
  arquivos: "arquivo-detail-overlay",
  avisos: "aviso-detail-overlay",
  funcionarios: "func-detail-overlay",
  infoJuridico: "juridico-detail-overlay",
  infoMunicipio: "municipio-detail-overlay",
  infoOrgaos: "orgaos-detail-overlay",
  manuais: "manual-detail-overlay",
  processos: "processo-detail-overlay",
  servicos: "servico-detail-overlay",
  sistemas: "sistema-detail-overlay",
  veiculos: "veiculo-detail-overlay",
};

const MODO_PREVIA = typeof location !== "undefined"
  && new URLSearchParams(location.search || "").get("previa") === "1";

function origemPostMessagePrevia() {
  return typeof location !== "undefined" && location.protocol === "file:"
    ? "*"
    : location.origin;
}

function origemPreviaCompativel(origem, origemEsperada, protocolo) {
  const proto = typeof protocolo === "string"
    ? protocolo
    : (typeof location !== "undefined" ? location.protocol : "");
  if (proto === "file:") {
    return origem === "null" || origem === "file://" || origem === origemEsperada;
  }
  return origem === origemEsperada;
}

/** Valida a mensagem do painel: origem, janela pai, tipo, nonce e colecao. */
function previaAceitaMensagem(evento, esperado = {}) {
  if (!evento || !evento.data) return false;
  if (!esperado.origin || !origemPreviaCompativel(evento.origin, esperado.origin)) return false;
  if (!esperado.source || evento.source !== esperado.source) return false;

  const dados = evento.data;
  if (dados.tipo !== "sisagri-previa-registro") return false;
  if (!esperado.nonce || dados.nonce !== esperado.nonce) return false;
  if (typeof dados.colecao !== "string" || !PREVIA_COLECOES[dados.colecao]) return false;
  if (!dados.registro || typeof dados.registro !== "object" || Array.isArray(dados.registro)) return false;

  return true;
}

/** Chama o abridor publico da colecao (o mesmo do clique no card). */
function previaDespachar(colecao, id) {
  const nome = PREVIA_COLECOES[colecao];
  if (!nome) return false;
  const abrir = window[nome];
  if (typeof abrir !== "function") return false;
  abrir(id);
  return true;
}

/** Guarda o payload em memoria e abre o painel. */
function previaAplicarPayload(dados) {
  if (!DB.aplicarPrevia(dados.colecao, dados.registro, dados.relacionados || {})) return false;

  // Os abridores publicos leem as listas do modulo (`manuais`, `processos`...),
  // nao o `DB`. Sem isso o registro existiria so no banco em memoria.
  carregarDados();

  // O overlay vive dentro da secao da pagina; no modo previa a secao fica
  // oculta. Mover para o body preserva o `position: fixed` e isola o painel.
  const overlay = document.getElementById(PREVIA_OVERLAYS[dados.colecao]);
  if (overlay && overlay.parentNode && overlay.parentNode !== document.body) {
    document.body.appendChild(overlay);
  }

  return previaDespachar(dados.colecao, dados.registro.id);
}

/** Nonce do handshake. `crypto` pode faltar em contexto antigo/teste. */
function previaGerarNonce() {
  try {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
  } catch {
    // segue para o fallback
  }
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Boot curto do iframe: sem Supabase, sem rota, sem dados publicos. */
function iniciarModoPrevia() {
  const nonce = previaGerarNonce();
  const origemAlvoMensagem = origemPostMessagePrevia();
  const esperado = { origin: location.origin, source: window.parent, nonce };

  _habilitarPrevia(true);
  document.body.classList.add("modo-previa");
  document.body.classList.remove("app-loading");
  document.documentElement.style.background = "transparent";

  const boot = document.getElementById("boot-screen");
  if (boot) {
    boot.classList.add("is-hidden");
    boot.setAttribute("aria-busy", "false");
  }

  const notificarErroPrevia = (mensagem) => {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          tipo: "sisagri-previa-erro",
          nonce,
          mensagem: String(mensagem || "Falha ao renderizar a prévia."),
        }, origemPostMessagePrevia());
      }
    } catch {}
  };
  window.addEventListener("error", (ev) => notificarErroPrevia(ev?.message || "Erro ao carregar a prévia."));
  window.addEventListener("unhandledrejection", (ev) => notificarErroPrevia(ev?.reason?.message || "Erro ao carregar a prévia."));

  initAcoesDelegadas();
  initAcessibilidade();

  window.addEventListener("message", (evento) => {
    if (!previaAceitaMensagem(evento, esperado)) return;
    if (previaAplicarPayload(evento.data)) return;
    // O painel fica esperando; avisa para ele mostrar o estado de erro.
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ tipo: "sisagri-previa-erro", nonce }, origemAlvoMensagem);
    }
  });

  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ tipo: "sisagri-previa-pronta", nonce }, origemAlvoMensagem);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  if (MODO_PREVIA) {
    try {
      iniciarModoPrevia();
    } catch (erro) {
      console.error("[App] Falha ao iniciar a prévia.", erro);
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({
            tipo: "sisagri-previa-erro",
            nonce: "",
            mensagem: erro?.message || "Falha ao iniciar a prévia.",
          }, origemPostMessagePrevia());
        }
      } catch {}
    }
    return;
  }

  window.SisAuth?.registrarRecuperacao?.();
  if (window.SisAuth?.emRecuperacao?.()) {
    initBootScreen();
    iniciarProgressoBoot("Redefinindo senha", "Validando o link de recuperação...", 8);
    DB.prepararRecuperacao?.().catch(() => false).then(() => {
      mostrarGateLogin("");
      if (bootState.screen) {
        bootState.screen.classList.add("is-complete");
        bootState.screen.setAttribute("aria-busy", "false");
      }
      finalizarProgressoBoot("Redefinir senha", "Defina sua nova senha para continuar.");
      hideBootScreen();
    });
    return;
  }

  initBootScreen();
  iniciarProgressoBoot("Carregando sistema", "Conectando ao banco e preparando a p\u00e1gina inicial.", 8);
  // dbInit() carrega os dados (localStorage ou dados.js)
  // e s\u00f3 ent\u00e3o renderiza a aplica\u00e7\u00e3o
  dbInit({ escopo: "publico" }).then(async () => {
    setBootProgress(Math.max(bootProgressoAtual, 46), "Dados carregados", "Organizando os m\u00f3dulos e sincronizando as informa\u00e7\u00f5es iniciais.");
    if (window.SisAuth?.emRecuperacao?.()) {
      mostrarGateLogin("");
      return;
    }
    carregarDados();
    initDate();
    initNavigation();
    initDashboardSide();
    initDashBottom();
    initSearch();
    initPaletteBusca();
    initMobile();
    initAcessibilidade();
    initLightbox();
    initAcoesDelegadas();
    initAuthPublico();
    initSeloBanco();
    modulosInicializados.add("dashboard");
    setBootProgress(Math.max(bootProgressoAtual, 78), "Renderizando interface", "Montando o dashboard inicial e finalizando a experi\u00eancia.");
    await configurarEntradaAuth();
    await abrirDeepLinkDoHash();
    return waitForInitialPaint();
  }).then(() => {
    if (bootState.screen) {
      bootState.screen.classList.add("is-complete");
      bootState.screen.setAttribute("aria-busy", "false");
    }
    finalizarProgressoBoot("Sistema pronto", "Tudo foi carregado com sucesso. Voc\u00ea j\u00e1 pode usar a p\u00e1gina.");
    hideBootScreen();
  }).catch((error) => {
    console.error("[App] Falha ao inicializar a aplica\u00e7\u00e3o.", error);
    if (bootState.screen) {
      bootState.screen.classList.remove("is-complete");
      bootState.screen.setAttribute("aria-busy", "false");
    }
    finalizarProgressoBoot("Falha ao carregar", "O carregamento n\u00e3o foi conclu\u00eddo corretamente. Atualize a p\u00e1gina para tentar novamente.");
    document.body.classList.remove("app-loading");
    document.body.style.overflow = "";
  });
});


/* ============================================================
   DASHBOARD — Escala de Férias + Acesso Rápido
   ============================================================ */
function initDashBottom() {
  renderFerias();
  renderAcessoRapido();
}

/* ---------- ESCALA DE FÉRIAS ---------- */
function getFeriasStatus(periodoInicio, periodoFim) {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const inicio = new Date(periodoInicio + "T00:00:00");
  const fim = new Date(periodoFim + "T00:00:00");

  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) return "agendado";
  if (hoje < inicio) return "agendado";
  if (hoje > fim) return "concluido";
  return "em_curso";
}

function formatDateBR(value) {
  if (!value || typeof value !== "string") return value || "-";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function renderFerias() {
  const container = document.getElementById("ferias-list");
  if (!container) return;

  const hoje = new Date(); hoje.setHours(0,0,0,0);

  // Ordena por data de início, exclui concluí­dos já passados
  const lista = escalaFerias
    .filter(f => {
      if (f.funcionario_id && !getPublishedFuncionarioById(f.funcionario_id)) return false;
      const fim = new Date(f.periodo_fim + "T00:00:00");
      return fim >= hoje || getFeriasStatus(f.periodo_inicio, f.periodo_fim) === "em_curso";
    })
    .sort((a, b) => new Date(a.periodo_inicio) - new Date(b.periodo_inicio));

  const assinatura = JSON.stringify({
    hoje: hoje.toDateString(),
    escalaFerias,
    funcionarios: funcionarios.map(f => [f.id, f.nome, f.foto_url || f.foto]),
  });

  renderSeMudou(container, assinatura, () => {
    if (lista.length === 0) {
      container.innerHTML = `<p class="dash-empty">Nenhuma férias agendada.</p>`;
      return;
    }

    animateGridReflow(container, () => {
    container.innerHTML = lista.map(f => {
    const ini = new Date(f.periodo_inicio + "T00:00:00");
    const fim = new Date(f.periodo_fim    + "T00:00:00");
    const emCurso = getFeriasStatus(f.periodo_inicio, f.periodo_fim) === "em_curso";

    const diaIni = String(ini.getDate()).padStart(2,"0");
    const mesIni = MESES_PT[ini.getMonth()].slice(0,3);
    const diaFim = String(fim.getDate()).padStart(2,"0");
    const mesFim = MESES_PT[fim.getMonth()].slice(0,3);
    const periodo = `${diaIni}/${mesIni} — ${diaFim}/${mesFim}`;

    // Calcula progresso da barra (apenas para em_curso)
    let barraHTML = "";
    if (emCurso) {
      const total    = fim - ini;
      const decorrido = hoje - ini;
      const pct = Math.min(100, Math.round((decorrido / total) * 100));
      barraHTML = `
        <div class="ferias-barra">
          <div class="ferias-barra-fill" style="width:${pct}%"></div>
        </div>`;
    }

    return `
      <div class="ferias-item${emCurso ? " ferias-item--ativo" : ""}">
        ${(() => {
          const func = getPublishedFuncionarioById(f.funcionario_id);
          const foto = func ? (func.foto_url || func.foto) : "";
          return foto
            ? `<img src="${escapeAttr(urlSegura(foto))}" class="ferias-avatar ferias-avatar--foto" alt="${escapeAttr(f.nome)}" />`
            : `<div class="ferias-avatar">${escapeHtml(getInitials(f.nome))}</div>`;
        })()}
        <div class="ferias-info">
          <span class="ferias-nome">${escapeHtml(f.nome)}</span>
          <span class="ferias-cargo">${escapeHtml(f.cargo)}</span>
          <span class="ferias-periodo">
            <i class="ph-bold ph-calendar-blank"></i>${escapeHtml(periodo)}
          </span>
          ${barraHTML}
        </div>
        ${emCurso ? '<span class="ferias-badge-ativo">Em férias</span>' : ""}
      </div>`;
  }).join("");
    });
  });
}

/* ---------- ACESSO RÃPIDO ---------- */
function renderAcessoRapido() {
  const container = document.getElementById("acesso-grid");
  if (!container) return;

  renderSeMudou(container, JSON.stringify(acessoRapido), () => {
    container.innerHTML = acessoRapido.map(a => {
      if (a.coringa) {
        return `
          <div class="acesso-btn acesso-btn--coringa" title="Clique para configurar">
            <i class="ph-bold ph-plus"></i>
            <span>Configurar</span>
          </div>`;
      }
      return `
        <a href="${escapeAttr(urlSegura(a.url))}" target="_blank" rel="noopener" class="acesso-btn" style="--ac:${escapeAttr(a.cor)}">
          <i class="ph-bold ${escapeAttr(a.icone)}"></i>
          <span>${escapeHtml(a.titulo)}</span>
        </a>`;
    }).join("");
  });
}


/* ============================================================
   DATA E HORA NO DASHBOARD
   ============================================================ */
function initDate() {
  const el = document.getElementById("header-date");
  if (!el) return;
  const agora = new Date();
  const opts = { weekday: "long", day: "2-digit", month: "long", year: "numeric" };
  const str = agora.toLocaleDateString("pt-BR", opts);
  el.innerHTML = str.charAt(0).toUpperCase() + str.slice(1);
}


/* ============================================================
   DASHBOARD LATERAL — Calendário, Avisos, Eventos e Instagram
   ============================================================ */

let calYear, calMonth;

function initDashboardSide() {
  const hoje = new Date();
  calYear  = hoje.getFullYear();
  calMonth = hoje.getMonth();

  renderDashboardInstagramWidget();
  renderCalendar();
  renderDashAvisos();
  renderDashEventos();
  initInstagram();
  initWidgetCollapse();

  document.getElementById("cal-prev").addEventListener("click", () => {
    calMonth--;
    if (calMonth < 0) { calMonth = 11; calYear--; }
    renderCalendar();
  });
  document.getElementById("cal-next").addEventListener("click", () => {
    calMonth++;
    if (calMonth > 11) { calMonth = 0; calYear++; }
    renderCalendar();
  });
}

/* ---------- COLLAPSE dos widgets ---------- */
const WIDGET_COLLAPSE_DURATION_MS = 280;

function setWidgetBodyState(widget, body, isOpen, immediate = false) {
  if (!widget || !body) return;

  const shouldAnimate = !immediate;

  body.hidden = false;
  body.style.overflow = 'hidden';

  if (!shouldAnimate) {
    body.style.transition = '';
    body.style.height = isOpen ? 'auto' : '0px';
    body.style.opacity = isOpen ? '1' : '0';
    body.hidden = !isOpen;
    widget.dataset.open = isOpen ? "true" : "false";
    const btn = widget.querySelector(".widget-toggle-btn");
    if (btn) btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    return;
  }

  const currentHeight = body.getBoundingClientRect().height;
  const targetHeight = isOpen ? body.scrollHeight : 0;

  body.style.transition = 'none';
  body.style.height = `${currentHeight}px`;
  body.style.opacity = currentHeight > 0 ? '1' : '0';

  requestAnimationFrame(() => {
    body.style.transition = `height ${WIDGET_COLLAPSE_DURATION_MS}ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease`;
    body.style.height = `${targetHeight}px`;
    body.style.opacity = isOpen ? '1' : '0';
    widget.dataset.open = isOpen ? "true" : "false";
    const btn = widget.querySelector(".widget-toggle-btn");
    if (btn) btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  window.setTimeout(() => {
    if (isOpen) {
      body.style.height = 'auto';
      body.style.overflow = '';
    } else {
      body.hidden = true;
      body.style.overflow = '';
    }
  }, WIDGET_COLLAPSE_DURATION_MS);
}

function initWidgetCollapse() {
  document.querySelectorAll(".side-widget").forEach(widget => {
    const body = widget.querySelector(".side-widget-body");
    const isOpen = widget.dataset.open === "true";
    setWidgetBodyState(widget, body, isOpen, true);
  });

  document.querySelectorAll(".widget-toggle-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const widget = btn.closest(".side-widget");
      const target = btn.dataset.target;
      const body   = document.getElementById("body-" + target);
      const isOpen = widget.dataset.open === "true";
      setWidgetBodyState(widget, body, !isOpen);
    });
  });

  // "Ver todos" links
  document.querySelectorAll(".side-widget-link[data-nav]").forEach(a => {
    a.addEventListener("click", (e) => { e.preventDefault(); navigateTo(a.dataset.nav); });
  });
}

/* ---------- CALENDÁRIO ---------- */

const MESES_PT = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho",
                  "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
const DIAS_PT  = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];

/* ---------- TIPOS de evento e aviso ---------- */

const tipoEvento = {
  reuniao:     { label: "Reunião",     cor: "#3d5c7a", icone: "ph-users-three" },
  evento:      { label: "Evento",      cor: "#3d7a5e", icone: "ph-calendar-check" },
  prazo:       { label: "Prazo",       cor: "#7a3d3d", icone: "ph-clock-countdown" },
  capacitacao: { label: "Capacitação", cor: "#5c3d7a", icone: "ph-graduation-cap" },
  operacao:    { label: "Operação",    cor: "#7a5c3d", icone: "ph-tractor" },
};

function parseEventoDateTime(data, hora = null, usarFimDoDia = false) {
  if (!data) return null;

  const raw = String(data).trim();
  if (!raw) return null;

  const normalizeHora = (valor, fallback) => {
    if (!valor) return fallback;
    const horaLimpa = String(valor).trim();
    if (/^\d{2}:\d{2}$/.test(horaLimpa)) return `${horaLimpa}:00`;
    if (/^\d{2}:\d{2}:\d{2}$/.test(horaLimpa)) return horaLimpa;
    return fallback;
  };

  const fallbackHora = usarFimDoDia ? "23:59:59" : "00:00:00";
  const time = normalizeHora(hora, fallbackHora);

  if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) {
    const [dia, mes, ano] = raw.split("/");
    return new Date(`${ano}-${mes}-${dia}T${time}`);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return new Date(`${raw}T${time}`);
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getEventoTiming(e) {
  const isPrazo = e.tipo === 'prazo';
  const inicioBase = e.data || e.data_fim;
  const inicio = isPrazo
    ? parseEventoDateTime(inicioBase, e.hora, false)
    : parseEventoDateTime(e.data, e.hora, false);
  const fimData = isPrazo
    ? (e.data_fim || e.data)
    : (e.data_fim && (!e.data || e.data_fim >= e.data) ? e.data_fim : e.data);
  const fim = parseEventoDateTime(fimData, e.hora_fim || (isPrazo ? e.hora : null), true);
  const agora = new Date();
  const referenciaFim = fim || inicio;

  const ativo = !!referenciaFim && agora <= referenciaFim;
  const emAndamento = isPrazo
    ? ativo
    : (!!inicio && !!referenciaFim && agora >= inicio && agora <= referenciaFim);
  const encerrado = !!referenciaFim && agora > referenciaFim;
  const dataBadge = isPrazo ? (e.data_fim || e.data) : e.data;
  const sortDate = isPrazo ? (referenciaFim || inicio) : (inicio || referenciaFim);

  return { isPrazo, inicio, fim: referenciaFim, ativo, emAndamento, encerrado, dataBadge, sortDate };
}

function formatEventoPeriodo(e) {
  const t = getEventoTiming(e);
  if (t.isPrazo) {
    const fim = t.fim;
    if (!fim) return '';
    const data = `${String(fim.getDate()).padStart(2,"0")} ${MESES_PT[fim.getMonth()].slice(0,3)} ${fim.getFullYear()}`;
    return e.hora_fim ? `${data} Ã s ${e.hora_fim}` : data;
  }

  const ini = t.inicio;
  const fim = t.fim;
  if (!ini || !fim) return '';

  const dataIni = `${String(ini.getDate()).padStart(2,"0")} ${MESES_PT[ini.getMonth()].slice(0,3)} ${ini.getFullYear()}`;
  const mesmaData = ini.toDateString() === fim.toDateString();

  if (mesmaData) {
    if (e.hora && e.hora_fim) return `${dataIni} · ${e.hora} Ã s ${e.hora_fim}`;
    if (e.hora) return `${dataIni} · ${e.hora}`;
    if (e.hora_fim) return `${dataIni} · até ${e.hora_fim}`;
    return dataIni;
  }

  const dataFim = `${String(fim.getDate()).padStart(2,"0")} ${MESES_PT[fim.getMonth()].slice(0,3)} ${fim.getFullYear()}`;
  const parteIni = e.hora ? `${dataIni} · ${e.hora}` : dataIni;
  const parteFim = e.hora_fim ? `${dataFim} · ${e.hora_fim}` : dataFim;
  return `${parteIni} — ${parteFim}`;
}

const tipoAviso = {
  aviso:      { label: "Aviso",      cor: "#7a6b3d", icone: "ph-megaphone" },
  urgente:    { label: "Urgente",    cor: "#7a3d3d", icone: "ph-warning" },
  comunicado: { label: "Comunicado", cor: "#3d5c7a", icone: "ph-chat-text" },
};

function positionTooltip(tip, cell) {
  tip.hidden = false;
  const rect   = cell.getBoundingClientRect();
  const margin = 8;
  const tipW = tip.offsetWidth;
  const tipH = tip.offsetHeight;
  let left = rect.left + rect.width / 2 - tipW / 2;
  let top  = rect.top  - tipH - margin;
  if (left < margin) left = margin;
  if (left + tipW > window.innerWidth - margin)
    left = window.innerWidth - tipW - margin;
  if (top < margin)
    top = rect.bottom + margin;
  tip.style.left = left + "px";
  tip.style.top  = top  + "px";
}

function avisoItemHTML(a) {
  const tipo = tipoAviso[a.tipo] || tipoAviso.aviso;
  return `
    <div class="aviso-item aviso-item--${escapeAttr(a.tipo)}" data-acao="abrir-aviso-agenda" data-id="${escapeAttr(a.id)}">
      <div class="aviso-icon" style="color:${escapeAttr(tipo.cor)}">
        <i class="ph-bold ${escapeAttr(tipo.icone)}"></i>
      </div>
      <div class="aviso-body">
        <div class="aviso-titulo">
          <span class="aviso-tag" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">${escapeHtml(tipo.label)}</span>
          ${escapeHtml(a.titulo)}
        </div>
        ${a.desc ? `<p class="aviso-desc">${escapeHtml(a.desc)}</p>` : ""}
      </div>
    </div>`;
}

function renderDashAvisos() {
  const container = document.getElementById("dash-avisos-list");
  if (!container) return;

  renderSeMudou(container, JSON.stringify(avisos), () => {
    if (avisos.length === 0) {
      container.innerHTML = `<p class="eventos-vazio">Nenhum aviso no momento.</p>`;
      return;
    }
    container.innerHTML = avisos.map(a => avisoItemHTML(a)).join("");
  });
}

/* ------------------------------------------------------------
   INSTAGRAM — o token NÃO fica no navegador.

   Quem fala com o Instagram é a Edge Function `instagram`
   (supabase/functions/instagram/index.ts), que lê o token de
   Supabase Secrets e devolve só a lista de postagens.
   O front nunca vê o token, e a query string nunca o carrega.
   ------------------------------------------------------------ */

const IG_TOKEN_LS_KEY = "ig_access_token"; // chave de versões antigas: só para apagar
const IG_FUNCTION_PATH = "/functions/v1/instagram";

function getInstagramProxyUrl() {
  const base = (typeof DB_CONFIG !== "undefined" && DB_CONFIG.SUPABASE_URL) || "";
  return base ? base.replace(/\/+$/, "") + IG_FUNCTION_PATH : "";
}

/** Escapa valor para dentro de atributo HTML (mesma regra de `escapeHtml`). */
function escapeAttr(valor) {
  return window.SisUtils.escapeAttr(valor);
}

/** Devolve '' para URL com esquema executavel (javascript:, data:, vbscript:). */
function urlSegura(valor) {
  return window.SisUtils.urlSegura(valor);
}

/** HTML seguro: so `<a href>` sobrevive; o resto vira texto. */
function htmlComLinks(valor) {
  return window.SisUtils.htmlComLinks(valor);
}

function initInstagram() {
  // Versões antigas guardavam o token aqui. Remove de quem já tinha.
  try {
    if (localStorage.getItem(IG_TOKEN_LS_KEY)) {
      localStorage.removeItem(IG_TOKEN_LS_KEY);
      console.info("[Instagram] Token local removido: o feed agora vem do servidor.");
    }
  } catch (_) {
    // localStorage indisponível (modo privado): nada a limpar.
  }

  fetchInstagramPosts();
}

async function fetchInstagramPosts() {
  const grid = document.getElementById("ig-grid");
  if (!grid) return;

  const url = getInstagramProxyUrl();
  if (!url) {
    grid.innerHTML = `<p class="ig-empty">Feed do Instagram indisponível.</p>`;
    return;
  }

  grid.innerHTML = `<div class="ig-loading"><i class="ph-bold ph-spinner"></i> Carregando...</div>`;

  try {
    const res = await fetch(url, {
      headers: {
        apikey: DB_CONFIG.SUPABASE_KEY,
        Authorization: `Bearer ${DB_CONFIG.SUPABASE_KEY}`,
      },
    });
    if (!res.ok) throw new Error(`Feed indisponível (HTTP ${res.status}).`);

    const payload = await res.json();
    const posts = Array.isArray(payload?.data) ? payload.data : [];
    if (posts.length === 0) {
      grid.innerHTML = `<p class="ig-empty">Nenhuma postagem encontrada.</p>`;
      return;
    }

    grid.innerHTML = posts.map(post => {
      const img = post.media_type === "VIDEO" ? post.thumbnail_url : post.media_url;
      const legenda = post.caption || "";
      const cap = legenda.slice(0, 80) + (legenda.length > 80 ? "…" : "");
      return `
        <a href="${escapeAttr(post.permalink)}" target="_blank" rel="noopener" class="ig-post">
          <img src="${escapeAttr(img)}" alt="${escapeAttr(cap)}" loading="lazy" />
          <div class="ig-post-overlay"><i class="ph-bold ph-instagram-logo"></i></div>
        </a>`;
    }).join("");
  } catch (err) {
    // Mensagem para o visitante nao carrega detalhe tecnico (que vai no console).
    console.warn("[Instagram] Falha ao carregar o feed:", err);
    grid.innerHTML = `
      <div class="ig-error">
        <i class="ph-bold ph-warning-circle"></i>
        <p>Feed do Instagram indisponível no momento.</p>
      </div>`;
  }
}

/* ============================================================
   NAVEGAÇÃO SPA
   Troca de páginas sem recarregar — apenas mostra/oculta sections
   ============================================================ */
function initNavigation() {

  // Itens da sidebar
  const navItems = document.querySelectorAll(".nav-item");
  navItems.forEach(item => {
    item.addEventListener("click", (e) => {
      if (!item.dataset.page) return;
      e.preventDefault();
      navigateTo(item.dataset.page);
    });
  });

  // Cards do dashboard que navegam para módulos
  const navCards = document.querySelectorAll(".card-nav");
  navCards.forEach(card => {
    card.setAttribute("role", "link");
    card.setAttribute("tabindex", "0");
    const abrir = () => navigateTo(card.dataset.nav);
    card.addEventListener("click", abrir);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        abrir();
      }
    });
  });

  // Roteamento por hash (T13.1): F5, link direto e voltar/avançar.
  const rotaInicial = rotaDoHash();
  const inicial = paginaDoHash();
  if (inicial) {
    aplicarPagina(inicial, { sincronizar: false });
    if (!rotaInicial.recurso) {
      const canonico = "#/" + inicial;
      if (location.hash !== canonico) history.replaceState(null, "", canonico);
    }
  } else {
    aplicarPagina("dashboard", { sincronizar: false });
    history.replaceState(null, "", "#/dashboard");
  }

  window.addEventListener("hashchange", () => {
    const rota = rotaDoHash();
    if (!rota.pagina) {
      history.replaceState(null, "", "#/dashboard");
      aplicarPagina("dashboard");
      return;
    }
    aplicarPagina(rota.pagina);
    if (rota.recurso) abrirDeepLinkRota(rota);
  });
}

/**
 * Lê a página pedida no hash. Aceita "#/manuais" e "#manuais".
 * Retorna "" quando o hash está vazio ou aponta para página inexistente.
 */
function rotaDoHash(hash = location.hash) {
  const vazia = { pagina: "", recurso: "", id: "" };
  const bruto = String(hash || "").replace(/^#\/?/, "").trim();
  if (!bruto || bruto.startsWith("/")) return vazia;
  const partes = bruto.split("/").filter(Boolean);
  const pagina = partes[0];
  if (!pagina) return vazia;
  if (pagina === "relatorios" && !acessoInternoAtivo()) return vazia;
  if (!document.getElementById("page-" + pagina)) return vazia;
  if (partes.length === 1) return { pagina, recurso: "", id: "" };
  if (pagina === "agenda") {
    if (partes.length === 3 && (partes[1] === "evento" || partes[1] === "aviso") && /^\d+$/.test(partes[2])) {
      return { pagina, recurso: partes[1], id: partes[2] };
    }
    return vazia;
  }
  const recursos = {
    funcionarios: "funcionario",
    manuais: "manual",
    processos: "processo",
    arquivos: "arquivo",
    veiculos: "veiculo",
    sistemas: "sistema",
    servicos: "servico",
  };
  if (recursos[pagina] && partes.length === 2 && /^\d+$/.test(partes[1])) {
    return { pagina, recurso: recursos[pagina], id: partes[1] };
  }
  return vazia;
}

function paginaDoHash() {
  return rotaDoHash().pagina;
}

const DEEP_LINK_ABRIDORES = {
  funcionario: { colecao: "funcionarios", lista: () => funcionarios, abrir: (id) => openFuncionario(id) },
  manual: { colecao: "manuais", lista: () => manuais, abrir: (id) => openManual(id) },
  processo: { colecao: "processos", lista: () => processos, abrir: (id) => openProcesso(id) },
  arquivo: { colecao: "arquivos", lista: () => arquivos, abrir: (id) => openArquivo(id) },
  veiculo: { colecao: "veiculos", lista: () => veiculos, abrir: (id) => openVeiculo(id) },
  sistema: { colecao: "sistemas", lista: () => sistemas, abrir: (id) => openSistema(id) },
  servico: { colecao: "servicos", lista: () => servicos, abrir: (id) => openServico(id) },
  evento: { colecao: "agendaEventos", lista: () => agendaEventos, abrir: (id) => openEvento(id) },
  aviso: { colecao: "avisos", lista: () => avisos, abrir: (id) => openAviso(id) },
};

async function abrirDeepLinkRota(rota) {
  const alvo = DEEP_LINK_ABRIDORES[rota?.recurso];
  if (!alvo) return false;
  try {
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      if (typeof DB !== "undefined" && typeof DB.refreshCollection === "function") {
        await DB.refreshCollection(alvo.colecao);
        carregarDados();
      }
    }
  } catch {
    carregarDados();
  }
  const item = findPublishedById(alvo.lista(), rota.id);
  if (!item) {
    mostrarAvisoApp("Registro não encontrado ou indisponível.");
    return false;
  }
  alvo.abrir(item.id);
  return true;
}

async function abrirDeepLinkDoHash() {
  if (typeof DB !== "undefined" && typeof DB.autenticado === "function" && !DB.autenticado()) return false;
  const rota = rotaDoHash();
  if (!rota.recurso) return false;
  return abrirDeepLinkRota(rota);
}

/* ============================================================
   LOGIN DO INDEX PUBLICO
   Mesma sessao do admin. O login so libera dados internos; o filtro
   de `published` continua valendo no index.
   ============================================================ */
function mostrarGateLogin(mensagem = "") {
  const overlay = document.getElementById("login-overlay");
  const erro = document.getElementById("login-erro");
  const email = document.getElementById("login-email");
  if (!overlay) return;
  overlay.hidden = false;
  document.body.classList.add("auth-gate-open", "auth-modal-open");
  if (erro) {
    erro.textContent = mensagem || "";
    erro.hidden = !mensagem;
  }
  setTimeout(() => email?.focus(), 30);
}

function esconderGateLogin() {
  const overlay = document.getElementById("login-overlay");
  if (overlay) overlay.hidden = true;
  document.body.classList.remove("auth-gate-open", "auth-modal-open");
}

/**
 * Decide a tela inicial depois do boot: gate de login, desafio MFA ou app.
 * Tambem e chamada depois de login/logout para refletir a nova sessao.
 */
async function configurarEntradaAuth() {
  const aviso = window.SisAuth?.consumirAviso ? window.SisAuth.consumirAviso() : "";
  if (DB.motivoUltimoAcesso === "mfa_pendente") {
    mostrarGateLogin("Confirme o codigo do autenticador para continuar.");
    const ok = window.SisAuth?.abrirMfa
      ? await window.SisAuth.abrirMfa("admin", {
        onCancel: async () => { await DB.sair().catch(() => {}); location.reload(); },
      })
      : false;
    if (ok) {
      await recarregarAposAuth();
      esconderGateLogin();
    }
    return;
  }
  if (DB.motivoUltimoAcesso === "offline_sem_sessao") {
    mostrarGateLogin("Sem conexão. Verifique a internet e tente novamente.");
    atualizarSeloBanco();
    return;
  }
  if (DB.motivoUltimoAcesso === "offline_sem_cache") {
    mostrarGateLogin("Sem conexão e sem dados locais desta sessão. Tente novamente.");
    atualizarSeloBanco();
    return;
  }
  if (DB.motivoUltimoAcesso === "erro") {
    mostrarGateLogin("Nao foi possivel validar a sessao. Tente novamente.");
    return;
  }
  if (!DB.autenticado()) {
    const offline = typeof DB.getStatus === "function" && DB.getStatus().offline === true;
    mostrarGateLogin(aviso || (offline ? "Sem conexão. Verifique a internet e tente novamente." : ""));
    atualizarSeloBanco();
    return;
  }
  if (window.SisAuth?.iniciarInatividade) {
    const ativa = await window.SisAuth.iniciarInatividade({ aoExpirar: () => location.reload() });
    if (ativa === false) return;
  }
  esconderGateLogin();
  atualizarAuthUI();
}

function initAuthPublico() {
  const btnSair = document.getElementById("auth-sair");
  const overlay = document.getElementById("login-overlay");
  const form = document.getElementById("login-form");
  const inputEmail = document.getElementById("login-email");
  const inputSenha = document.getElementById("login-senha");
  const erro = document.getElementById("login-erro");
  const submit = document.getElementById("login-submit");
  const fechar = document.getElementById("login-close");
  const forgot = document.getElementById("login-forgot");

  if (!overlay || !form) return;

  fechar?.addEventListener("click", () => {
    if (!document.body.classList.contains("auth-gate-open")) esconderGateLogin();
  });
  forgot?.addEventListener("click", () => {
    if (window.SisAuth?.abrirRecuperacao) window.SisAuth.abrirRecuperacao();
  });

  // O gate nao fecha no backdrop/Esc: a unica saida e autenticar.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !overlay.hidden && !document.body.classList.contains("auth-gate-open")) {
      esconderGateLogin();
    }
  });

  btnSair?.addEventListener("click", async () => {
    btnSair.disabled = true;
    try {
      window.SisAuth?.pararInatividade?.();
      await recarregarAposAuth(() => DB.sair());
      mostrarGateLogin();
    } finally {
      btnSair.disabled = false;
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (erro) erro.hidden = true;
    if (submit) submit.disabled = true;

    let sessaoAtualizada = false;
    authRecarregando = true;
    mostrarBootSessao("Validando acesso", "Conferindo suas credenciais...");

    try {
      const email = String(inputEmail?.value || "").trim();
      const senha = String(inputSenha?.value || "");
      const resultado = await DB.entrar(email, senha);
      if (!resultado.ok) {
        if (erro) {
          erro.textContent = resultado.erro;
          erro.hidden = false;
        }
        return;
      }

      const papel = await DB.carregarPapel();
      if (!papel) {
        if (DB.motivoUltimoAcesso === "erro") {
          if (erro) {
            erro.textContent = "Nao foi possivel validar seu acesso agora. Tente novamente.";
            erro.hidden = false;
          }
          return;
        }
        await DB.sair();
        if (erro) {
          erro.textContent = "Esta conta nao tem acesso ao SisAgri.";
          erro.hidden = false;
        }
        return;
      }

      if (papel === "admin") {
        const okMfa = window.SisAuth?.abrirMfa
          ? await window.SisAuth.abrirMfa("admin", {
            onCancel: async () => { await DB.sair().catch(() => {}); },
          })
          : false;
        if (!okMfa) {
          await DB.sair().catch(() => {});
          if (erro) {
            erro.textContent = "Confirme o autenticador para entrar.";
            erro.hidden = false;
          }
          return;
        }
      }

      window.SisAuth?.pararInatividade?.();
      await recarregarAposAuth();
      sessaoAtualizada = true;
      form.reset();
      esconderGateLogin();
      window.SisAuth?.iniciarInatividade?.({ aoExpirar: () => location.reload() });
    } catch (falhaLogin) {
      console.error("[App] Falha inesperada no login.", falhaLogin);
      if (erro) {
        erro.textContent = "Nao foi possivel concluir o acesso agora. Tente novamente.";
        erro.hidden = false;
      }
    } finally {
      if (!sessaoAtualizada) {
        authRecarregando = false;
        await finalizarBootSessao("Acesso nao concluido", "Confira os dados e tente novamente.");
      }
      if (submit) submit.disabled = false;
    }
  });

  identidadeAuthAnterior = DB.usuarioAtual()?.id || null;
  DB.aoMudarSessao((evento, sessao) => {
    const identidadeAtual = sessao?.user?.id || null;
    const deveRecarregar = deveRecarregarAposEventoAuth(
      evento,
      identidadeAtual,
      identidadeAuthAnterior,
    );
    if (deveRecarregar) {
      identidadeAuthAnterior = evento === "SIGNED_OUT" ? null : identidadeAtual;
    }
    if (!deveRecarregar || authRecarregando) return;
    recarregarAposAuth().catch((e) => console.warn("[App] Falha ao recarregar sessao.", e));
  });

  window.SisAuth?.registrarRecuperacao?.();
  atualizarAuthUI();
}

/** Recarrega os dados e a UI depois de login/logout. */
async function recarregarAposAuth(acao) {
  authRecarregando = true;
  if (bootSessaoAtiva) {
    setBootProgress(Math.max(bootProgressoAtual, 34), "Atualizando sess\u00e3o", "Recarregando os dados com a nova permiss\u00e3o...");
  } else {
    mostrarBootSessao("Atualizando sess\u00e3o", "Recarregando os dados com a nova permiss\u00e3o...");
  }

  try {
    if (typeof acao === "function") await acao();

    // Fecha e limpa detalhes imediatamente: o HTML pode conter PII da sessao
    // anterior (CPF, chassi, RENAVAM) e nao deve ficar no DOM depois do logout.
    document.querySelectorAll(".detail-overlay.open").forEach((el) => el.classList.remove("open"));
    document.querySelectorAll("[id$='-detail-content']").forEach((el) => { el.innerHTML = ""; });
    ultimoDetalhe = null;
    resetRelatoriosView();
    resetPiiEstado();
    invalidateGlobalSearchIndex();
    atualizarAuthUI();

    await dbInit({ escopo: "publico" });

    // Sessao sem papel confirmada pelo banco: encerra. Erro de rede mantem.
    if (DB.usuarioAtual() && !acessoInternoAtivo() && DB.motivoUltimoAcesso === "sem_permissao") {
      await DB.sair();
    }

    carregarDados();
    refreshLiveSections();
    scheduleGlobalSearchIndexBuild();

    resetRelatoriosView();
    atualizarAuthUI();

    if (paginaAtiva === "relatorios" && !acessoInternoAtivo()) {
      navigateTo("dashboard");
      return;
    }

    const config = MODULE_SYNC[paginaAtiva];
    if (config && typeof config.render === "function") config.render();
    await configurarEntradaAuth();
    await abrirDeepLinkDoHash();
  } finally {
    ultimaSyncFeriasEm = 0;
    ultimaRevalidacaoAcessoEm = Date.now();
    identidadeAuthAnterior = DB.usuarioAtual()?.id || null;
    await finalizarBootSessao("Sess\u00e3o atualizada", "Tudo pronto. Voc\u00ea j\u00e1 pode continuar.");
    authRecarregando = false;
  }
}

/** Mostra a sessao; esconde itens restritos para quem nao e staff. */
function atualizarAuthUI() {
  const interno = acessoInternoAtivo();
  const administra = acessoAdministrativoAtivo();
  const autenticado = (typeof DB !== "undefined" && typeof DB.autenticado === "function"
    ? DB.autenticado()
    : false) || interno;
  const usuario = typeof DB !== "undefined" && typeof DB.usuarioAtual === "function"
    ? DB.usuarioAtual()
    : null;
  const btnEntrar = document.getElementById("auth-entrar");
  const box = document.getElementById("auth-usuario");
  const email = document.getElementById("auth-email");
  const navRel = document.getElementById("nav-relatorios");
  const navAdmin = document.getElementById("nav-admin");
  const dashEscala = document.getElementById("dash-escala");
  const dashAcesso = document.getElementById("dash-acesso");

  if (btnEntrar) btnEntrar.hidden = autenticado;
  if (box) box.hidden = !autenticado;
  if (email) email.textContent = autenticado && usuario ? (usuario.email || "Sess\u00e3o interna") : "";
  if (navRel) navRel.hidden = !interno;
  if (navAdmin) navAdmin.hidden = !administra;
  if (dashEscala) dashEscala.hidden = !interno;
  if (dashAcesso) dashAcesso.hidden = !interno;
  atualizarSaudacao();
  atualizarSeloBanco();
}

/**
 * Modulos que ganham frescor ao entrar: mostra o cache na hora e revalida a
 * colecao em segundo plano. `storage` renova as URLs assinadas antes do render.
 */
const MODULE_SYNC = {
  funcionarios: {
    colecao: "funcionarios",
    storage: true,
    render: () => applyFuncionariosSearch(),
  },
  manuais: {
    colecao: "manuais",
    storage: true,
    render: () => applyManuaisSearch(),
  },
  processos: {
    colecao: "processos",
    render: () => applyProcessosSearch(),
  },
  arquivos: {
    colecao: "arquivos",
    storage: true,
    render: () => {
      sanitizeArquivosFilters();
      renderTagFilter();
      renderExtensaoFilter();
      renderArquivos();
    },
  },
  veiculos: {
    colecao: "veiculos",
    render: () => applyVeiculosSearch(),
  },
  sistemas: {
    colecao: "sistemas",
    render: () => applySistemasSearch(),
  },
  servicos: {
    colecao: "servicos",
    render: () => applyServicosSearch(),
  },
};

/**
 * Revalida a colecao do modulo ativo sem bloquear a navegacao.
 * Falha de rede nao limpa a tela: o DOM so e trocado depois do sucesso.
 */
async function sincronizarModulo(pageId) {
  const config = MODULE_SYNC[pageId];
  if (!config || !window.DB?.refreshCollection) return;
  if (navigator.onLine === false) return;
  if (sincronizacoesEmAndamento.has(pageId)) return;

  sincronizacoesEmAndamento.add(pageId);
  try {
    await DB.refreshCollection(config.colecao);

    if (config.storage && typeof DB.resolveStorageUrls === "function") {
      try {
        await DB.resolveStorageUrls(config.colecao);
      } catch (erro) {
        console.warn("[App] Falha ao renovar URLs assinadas; mantendo as atuais.", erro);
      }
    }

    if (paginaAtiva !== pageId) return;
    if (document.querySelector && document.querySelector(".detail-overlay.open")) return;

    carregarDados();
    const main = document.getElementById("main-content");
    const scrollTop = main ? main.scrollTop : 0;
    config.render();
    if (main && typeof main.scrollTo === "function" && scrollTop > 0) {
      main.scrollTo({ top: scrollTop });
    }
  } catch (erro) {
    console.warn(`[App] Falha ao sincronizar ${pageId}; mantendo os dados atuais.`, erro);
  } finally {
    sincronizacoesEmAndamento.delete(pageId);
  }
}

/**
 * Navega para uma página específica pelo ID.
 * @param {string} pageId - Ex: "dashboard", "funcionarios"
 * @param {object} [opcoes]
 * @param {boolean} [opcoes.atualizarHash=true] - grava "#/pagina" no histórico
 */
function navigateTo(pageId, opcoes = {}) {
  // Relatorios e area interna: sem login, volta para o dashboard.
  if (pageId === "relatorios" && !acessoInternoAtivo()) pageId = "dashboard";
  aplicarPagina(pageId);

  if (opcoes.atualizarHash === false) return;
  const alvo = "#/" + pageId;
  if (location.hash === alvo) return;
  history.pushState(null, "", alvo);
}

function aplicarPagina(pageId, opcoes = {}) {
  if (pageId === "relatorios" && !acessoInternoAtivo()) {
    pageId = "dashboard";
    if (location.hash !== "#/dashboard") history.replaceState(null, "", "#/dashboard");
  }
  ensureModuleInitialized(pageId);
  paginaAtiva = pageId;

  // Oculta todas as páginas
  document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
  // Mostra a página selecionada
  const target = document.getElementById("page-" + pageId);
  if (target) target.classList.add("active");

  // Atualiza item ativo na sidebar
  document.querySelectorAll(".nav-item").forEach(n => {
    const ativo = n.dataset.page === pageId;
    n.classList.toggle("active", ativo);
    if (ativo) n.setAttribute("aria-current", "page");
    else n.removeAttribute("aria-current");
  });

  // Fecha sidebar no mobile após navegar
  closeMobileSidebar();

  // Scroll para o topo
  const main = document.getElementById("main-content");
  if (main && typeof main.scrollTo === "function") main.scrollTo({ top: 0 });

  if (opcoes.sincronizar !== false) sincronizarModulo(pageId);
}

function ensureModuleInitialized(pageId) {
  if (modulosInicializados.has(pageId)) return;

  switch (pageId) {
    case "funcionarios":
      initFuncionarios();
      initFuncSearch();
      break;
    case "manuais":
      initManuais();
      break;
    case "processos":
      initProcessos();
      break;
    case "arquivos":
      initArquivos();
      break;
    case "informacoes":
      initInformacoes();
      break;
    case "veiculos":
      initVeiculos();
      break;
    case "sistemas":
      initSistemas();
      break;
    case "servicos":
      initServicos();
      break;
    case "agenda":
      initAgenda();
      break;
    case "relatorios":
      initRelatorios();
      break;
    default:
      return;
  }

  modulosInicializados.add(pageId);
}


/* ============================================================
   MÓDULO: FUNCIONÁRIOS
   ============================================================ */
function initFuncionarios() {
  renderFuncionarios(funcionarios);

  // Botão fechar detalhe
  document.getElementById("func-detail-close").addEventListener("click", closeDetail.bind(null, "func-detail-overlay"));

  // Fechar ao clicar no fundo
  bindDetailBackdropClose("func-detail-overlay");
}


function openFuncionario(id) {
  const f = getPublishedFuncionarioById(id);
  if (!f) return;

  const foto = f.foto_url || f.foto;
  const avatarHTML = foto
    ? `<img src="${escapeAttr(urlSegura(foto))}" class="detail-avatar-large detail-avatar-foto" alt="${escapeAttr(f.nome)}" />`
    : `<div class="detail-avatar-large">${escapeHtml(getInitials(f.nome))}</div>`;
  const lotacao = f.lotacao || f.setor || "";
  const interno = acessoInternoAtivo();
  ultimoDetalhe = { tipo: "funcionario", id: Number(id), overlayId: "func-detail-overlay" };
  const camposInfo = [
    ["Matrí­cula", f.matricula],
    ["Lotação", lotacao],
    ["Vínculo", f.vinculo],
    ["Órgo", f.orgao],
    ["Data de admissão", formatDateBR(f.data_admissao)],
    ["Telefone", valorPii("telefone", f.telefone)],
    ["E-mail institucional", valorPii("email", f.email)],
    ["CPF", valorPii("cpf", f.cpf)],
    ["Departamento", f.departamento],
  ].filter(([, valor]) => valor !== null && valor !== undefined && valor !== "");

  document.getElementById("func-detail-content").innerHTML = `
    ${avatarHTML}
    <div class="detail-name">${escapeHtml(f.nome)}</div>
    <div class="detail-role">${escapeHtml(f.cargo)}</div>
    <span class="detail-badge">${escapeHtml(lotacao)}</span>
    ${interno ? piiToggleHTML() : ""}
    <hr class="detail-divider">
    <p class="detail-section-title">Informações do funcionário</p>
    <div class="detail-info-grid">${camposInfo.map(([label, valor]) => `
      <div class="detail-info-item">
        <label>${escapeHtml(label)}</label>
        <span>${escapeHtml(valor)}</span>
      </div>
    `).join("")}</div>
    <hr class="detail-divider">
    <p class="detail-section-title">O que essa pessoa faz</p>
    <p class="detail-desc">${escapeHtml(f.descricao || "Sem descrição cadastrada.")}</p>
  `;

  openDetail("func-detail-overlay", { link: `#/funcionarios/${encodeURIComponent(f.id)}` });
}

function applyFuncionariosSearch(query = getModuleSearchValue("funcionarios")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? funcionarios.filter(f =>
        String(f.nome || "").toLowerCase().includes(q) ||
        String(f.cargo || "").toLowerCase().includes(q) ||
        String(f.lotacao || f.setor || "").toLowerCase().includes(q) ||
        String(f.departamento || "").toLowerCase().includes(q) ||
        String(f.orgao || "").toLowerCase().includes(q) ||
        String(f.matricula || "").toLowerCase().includes(q)
      )
    : funcionarios;
  renderFuncionarios(filtrados);
}

function limparBuscaFuncionarios() {
  setModuleSearchValue("funcionarios", "");
  const input = document.getElementById("func-search");
  if (input) input.value = "";
  applyFuncionariosSearch("");
}

function initFuncSearch() {
  const input = restoreModuleSearchInput("funcionarios", "func-search");
  if (!input) return;
  applyFuncionariosSearch(input.value);
  input.addEventListener("input", () => {
    setModuleSearchValue("funcionarios", input.value);
    applyFuncionariosSearch(input.value);
  });
}

function renderFuncionarios(lista) {
  const container = document.getElementById("func-list");
  if (!container) return;

  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum funcionário encontrado.</p>`;
    return;
  }

  animateGridReflow(container, () => {
    container.innerHTML = lista.map(f => {
      const foto = f.foto_url || f.foto;
      const avatarHTML = foto
        ? `<img src="${escapeAttr(urlSegura(foto))}" class="list-card-avatar func-foto" alt="${escapeAttr(f.nome)}" />`
        : `<div class="list-card-avatar">${escapeHtml(getInitials(f.nome))}</div>`;
      const lotacao = f.lotacao || f.setor || f.departamento || "";
      return `
        <div class="list-card" data-id="${escapeAttr(f.id)}" data-reflow-id="func-${escapeAttr(f.id)}" data-acao="abrir-funcionario">
          <div class="list-card-header">
            ${avatarHTML}
            <div>
              <div class="list-card-title">${escapeHtml(f.nome)}</div>
              <div class="list-card-sub">${escapeHtml(f.cargo)}</div>
            </div>
          </div>
          <span class="list-card-tag">${escapeHtml(lotacao)}</span>
        </div>
      `;
    }).join("");
  });
}


/* ============================================================
   MÓDULO: MANUAIS
   ============================================================ */
function initManuais() {
  renderManuais(manuais);

  document.getElementById("manual-detail-close").addEventListener("click", closeDetail.bind(null, "manual-detail-overlay"));
  bindDetailBackdropClose("manual-detail-overlay");

  const input = restoreModuleSearchInput("manuais", "manuais-search");
  if (input) {
    applyManuaisSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("manuais", e.target.value);
      applyManuaisSearch(e.target.value);
    });
  }
}

function applyManuaisSearch(query = getModuleSearchValue("manuais")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? manuais.filter(m =>
        textoInclui(m.titulo, q) ||
        textoInclui(m.categoria, q)
      )
    : manuais;
  renderManuais(filtrados);
}

function renderManuais(lista) {
  const container = document.getElementById("manuais-list");
  if (!container) return;
  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum manual encontrado.</p>`;
    return;
  }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(m => {
    const ic  = m.icone || 'ph-book-open';
    const cor = m.cor   || 'var(--accent)';
    return `
    <div class="list-card" data-reflow-id="manual-${escapeAttr(m.id)}" data-acao="abrir-manual" data-id="${escapeAttr(m.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="color:${escapeAttr(cor)}">
          <i class="ph-bold ${escapeAttr(ic)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(m.titulo)}</div>
          <div class="list-card-sub">${(m.passos || []).length} etapas</div>
        </div>
      </div>
      <span class="list-card-tag">${escapeHtml(m.categoria)}</span>
    </div>`;
  }).join("");
  });
}

/** Abre o painel de detalhe de um manual */
function openManual(id) {
  const m = getPublishedManualById(id);
  if (!m) return;

  ultimoDetalhe = { tipo: "manual", id: Number(id), overlayId: "manual-detail-overlay" };
  renderManualDetail(m, "resumido");
  openDetail("manual-detail-overlay", { link: `#/manuais/${encodeURIComponent(m.id)}` });
}

/** Prioriza a URL assinada da imagem do passo; cai na URL legada quando existir. */
function getManualPassoImagemUrl(passo) {
  if (!passo || typeof passo !== 'object') return '';
  return passo.imagem_url_assinada || passo.imagem || '';
}

/** Renderiza o conteúdo do manual baseado no modo (resumido ou completo) */
function renderManualDetail(m, modo, passoAtivo = 0) {
  const container = document.getElementById("manual-detail-content");

  // Tabs de navegação entre modos
  const tabsHTML = `
    <div class="manual-tabs">
      <button class="manual-tab ${modo === 'resumido' ? 'active' : ''}" data-acao="manual-modo" data-id="${escapeAttr(m.id)}" data-modo="resumido">
        <i class="ph-bold ph-list-numbers"></i> Resumido
      </button>
      <button class="manual-tab ${modo === 'completo' ? 'active' : ''}" data-acao="manual-modo" data-id="${escapeAttr(m.id)}" data-modo="completo">
        <i class="ph-bold ph-presentation"></i> Completo
      </button>
    </div>
  `;

  let contentHTML = "";

  if (modo === "resumido") {
    const stepsHTML = m.passos.map((p, i) => `
      <div class="manual-step">
        <div class="step-number">${i + 1}</div>
        <div class="step-text">${escapeHtml(typeof p === 'string' ? p : (p || {}).texto)}</div>
      </div>
    `).join("");
    contentHTML = `<div class="manual-content-switch"><div class="manual-steps">${stepsHTML}</div></div>`;
  } else {
    // Paginação horizontal para modo completo
    const passo = m.passos[passoAtivo];
    const texto = typeof passo === 'string' ? passo : passo.texto;
    const imagem = getManualPassoImagemUrl(passo);

    contentHTML = `
      <div class="manual-content-switch"><div class="manual-completo">
        ${buildManualPaginationHTML(m.passos.length, passoAtivo, {
          acao: "manual-passo",
          id: m.id,
        })}

        <div class="manual-passo-card">
          <div class="manual-passo-header">
            <span class="step-number">${passoAtivo + 1}</span>
            <strong>Passo ${passoAtivo + 1} de ${m.passos.length}</strong>
          </div>

          <div class="manual-passo-body">
            <p class="manual-passo-texto">${escapeHtml(texto)}</p>
            ${imagem ? `
              <div class="manual-passo-img-container">
                <img src="${escapeAttr(urlSegura(imagem))}" class="manual-passo-img" alt="Ilustração do passo ${passoAtivo + 1}" />
              </div>
            ` : `
              <div class="manual-passo-no-img">
                <i class="ph-bold ph-image-square"></i>
                <span>Nenhuma imagem disponí­vel para este passo.</span>
              </div>
            `}
          </div>

          <div class="manual-passo-footer">
            <button class="btn-passo" ${passoAtivo === 0 ? 'disabled' : ''} data-acao="manual-passo" data-id="${escapeAttr(m.id)}" data-passo="${passoAtivo - 1}">
              <i class="ph-bold ph-arrow-left"></i> Anterior
            </button>
            <button class="btn-passo btn-passo-primary" ${passoAtivo === m.passos.length - 1 ? 'disabled' : ''} data-acao="manual-passo" data-id="${escapeAttr(m.id)}" data-passo="${passoAtivo + 1}">
              Próximo <i class="ph-bold ph-arrow-right"></i>
            </button>
          </div>
        </div>
      </div></div>
    `;
  }

  const docsHTML = m.documentos.map(d => {
    // Verifica se é um objeto vinculado a arquivo
    const isObj = typeof d === 'object' && d !== null;
    const nome = isObj ? d.nome : d;
    const arquivoId = isObj ? d.arquivo_id : null;
    
    if (arquivoId) {
      // Buscar o arquivo para verificar se tem dados
      const arquivo = getPublishedArquivoById(arquivoId);
      if (arquivo) {
        const linkMeta = getArquivoLinkMeta(arquivo);
        if (!linkMeta.href) return `<span class="doc-tag"><i class="ph-bold ph-file-text"></i>${escapeHtml(nome)}</span>`;
        return `
          <a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="doc-tag doc-tag-link" style="text-decoration:none">
            <i class="ph-bold ph-download-simple"></i>${escapeHtml(nome)}
          </a>`;
      }
    }
    return `<span class="doc-tag"><i class="ph-bold ph-file-text"></i>${escapeHtml(nome)}</span>`;
  }).join("");

  container.innerHTML = `
    <div class="manual-transition-scope">
    <span class="detail-badge">${escapeHtml(m.categoria)}</span>
    <div class="detail-name" style="margin-top:10px">${escapeHtml(m.titulo)}</div>

    ${tabsHTML}

    <hr class="detail-divider">
    <p class="detail-section-title">${modo === 'resumido' ? 'Passo a passo' : 'Visualização Detalhada'}</p>
    ${contentHTML}

    <hr class="detail-divider">
    <p class="detail-section-title">Documentos necessários</p>
    <div class="docs-list">${docsHTML}</div>

    <hr class="detail-divider">
    <p class="detail-section-title">Observações</p>
    <div class="obs-box">${escapeHtml(m.observacoes)}</div>
    </div>
  `;
  animateManualPanelContent(container, modo, passoAtivo);
}

/** Troca o modo de visualização do manual */
window.switchManualMode = function(id, modo) {
  const m = getPublishedManualById(id);
  if (m) renderManualDetail(m, modo);
};

/** Navega entre os passos no modo completo */
window.switchManualPasso = function(id, passoIdx) {
  const m = getPublishedManualById(id);
  if (m) renderManualDetail(m, "completo", passoIdx);
};


/* ============================================================
   MÓDULO: PROCESSOS
   ============================================================ */
function initProcessos() {
  renderProcessos(processos);

  const closeProcesso = () => closeDetail("processo-detail-overlay");

  document.getElementById("processo-detail-close").addEventListener("click", closeProcesso);
  bindDetailBackdropClose("processo-detail-overlay", closeProcesso);

  const input = restoreModuleSearchInput("processos", "processos-search");
  if (input) {
    applyProcessosSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("processos", e.target.value);
      applyProcessosSearch(e.target.value);
    });
  }
}

function applyProcessosSearch(query = getModuleSearchValue("processos")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? processos.filter(p =>
        textoInclui(p.titulo, q) ||
        textoInclui(p.categoria, q) ||
        (Array.isArray(p.etapas) && p.etapas.some(et => textoInclui(et && et.titulo, q)))
      )
    : processos;
  renderProcessos(filtrados);
}

function renderProcessos(lista) {
  const container = document.getElementById("processos-list");
  if (!container) return;
  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum processo encontrado.</p>`;
    return;
  }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(p => {
    const ic  = p.icone || 'ph-flow-arrow';
    const cor = p.cor   || 'var(--accent)';
    return `
    <div class="list-card" data-reflow-id="processo-${escapeAttr(p.id)}" data-acao="abrir-processo" data-id="${escapeAttr(p.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="color:${escapeAttr(cor)}">
          <i class="ph-bold ${escapeAttr(ic)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(p.titulo)}</div>
          <div class="list-card-sub">${(p.etapas || []).length} etapas</div>
        </div>
      </div>
      <span class="list-card-tag">${escapeHtml(p.categoria)}</span>
    </div>`;
  }).join("");
  });
}

/** Abre o painel de detalhe de um processo com chips de manuais vinculados */
function openProcesso(id) {
  const p = getPublishedProcessoById(id);
  if (!p) return;

  // Remove filho residual de sessão anterior
  const filhoAnterior = document.getElementById('manual-filho-panel');
  if (filhoAnterior) filhoAnterior.remove();

  const timelineHTML = p.etapas.map(e => {
    const chips = (e.manuais_ids || []).map(mid => {
      const m = getPublishedManualById(mid);
      if (!m) return '';
      return `<button class="etapa-manual-chip" data-acao="abrir-manual-filho" data-id="${escapeAttr(m.id)}" title="Ver manual">
        <i class="ph-bold ph-book-open"></i>${escapeHtml(m.titulo)}
        <i class="ph-bold ph-arrow-right" style="font-size:.65rem;opacity:.6"></i>
      </button>`;
    }).join('');

    return `
      <div class="timeline-item">
        <div class="timeline-left">
          <div class="timeline-dot"></div>
          <div class="timeline-line"></div>
        </div>
        <div class="timeline-content">
          <strong>${escapeHtml(e.titulo)}</strong>
          <p>${escapeHtml(e.descricao)}</p>
          ${chips ? `<div class="etapa-manuais-row">${chips}</div>` : ''}
        </div>
      </div>`;
  }).join("");

  document.getElementById("processo-detail-content").innerHTML = `
    <span class="detail-badge">${escapeHtml(p.categoria)}</span>
    <div class="detail-name" style="margin-top:10px">${escapeHtml(p.titulo)}</div>
    <hr class="detail-divider">
    <p class="detail-section-title">Fluxo do processo</p>
    <div class="timeline">${timelineHTML}</div>
  `;

  ultimoDetalhe = { tipo: "processo", id: Number(id), overlayId: "processo-detail-overlay" };
  openDetail("processo-detail-overlay", { link: `#/processos/${encodeURIComponent(p.id)}` });
}

/** Abre painel filho de manual por cima do painel de processo */
function openManualFilho(id) {
  const m = getPublishedManualById(id);
  if (!m) return;

  openNestedPanel({
    parentPanelId: 'processo-detail-panel',
    panelId: 'manual-filho-panel',
    renderFn: () => renderManualFilho(m, 'resumido', 0),
  });
}

/**
 * Helper interno — renderiza um manual (tabs + passos + docs) em qualquer painel filho/neto.
 * Nunca chamar diretamente: use os wrappers pÃºblicos abaixo.
 *
 * @param {object} m           — manual (do DB)
 * @param {string} modo        — 'resumido' | 'completo'
 * @param {number} passoAtivo  — índice do passo atual (modo completo)
 * @param {object} cfg         — configuração do contexto:
 *   {
 *     panelId:     string  — ID do elemento DOM do painel
 *     painel:      string  — chave em PAINEIS_MANUAIS (ex.: 'sistema-neto')
 *     voltarLabel: string  — texto do botão Voltar
 *     processoId:  number  — opcional, apenas para painéis neto
 *   }
 */
function _renderManualEmPainel(m, modo, passoAtivo, cfg) {
  const painel = document.getElementById(cfg.panelId);
  if (!painel) return;

  const processoAttr = cfg.processoId !== undefined ? ` data-processo-id="${escapeAttr(cfg.processoId)}"` : '';
  const detalhe = cfg.painel.startsWith('sistema') ? 'sistema' : cfg.painel.startsWith('servico') ? 'servico' : 'processo';

  const tabs = `
    <div class="manual-tabs" style="margin:0 0 16px">
      <button class="manual-tab ${modo==='resumido'?'active':''}"
              data-acao="manual-painel-modo" data-painel="${escapeAttr(cfg.painel)}" data-id="${escapeAttr(m.id)}"${processoAttr} data-modo="resumido" data-passo="0">
        <i class="ph-bold ph-list-numbers"></i> Resumido
      </button>
      <button class="manual-tab ${modo==='completo'?'active':''}"
              data-acao="manual-painel-modo" data-painel="${escapeAttr(cfg.painel)}" data-id="${escapeAttr(m.id)}"${processoAttr} data-modo="completo" data-passo="0">
        <i class="ph-bold ph-presentation"></i> Completo
      </button>
    </div>`;

  let content = '';
  if (modo === 'resumido') {
    content = `<div class="manual-content-switch"><div class="manual-steps">${m.passos.map((p, i) => `
      <div class="manual-step">
        <div class="step-number">${i + 1}</div>
        <div class="step-text">${escapeHtml(typeof p === 'string' ? p : (p || {}).texto)}</div>
      </div>`).join('')}</div></div>`;
  } else {
    const passo  = m.passos[passoAtivo];
    const texto  = typeof passo === 'string' ? passo : passo.texto;
    const imagem = getManualPassoImagemUrl(passo);
    const total  = m.passos.length;
    content = `
      <div class="manual-content-switch"><div class="manual-completo">
        ${buildManualPaginationHTML(total, passoAtivo, {
          acao: "manual-painel-passo",
          id: m.id,
          painel: cfg.painel,
          processoId: cfg.processoId,
        })}
        <div class="manual-passo-card">
          <div class="manual-passo-header">
            <span class="step-number">${passoAtivo+1}</span>
            <strong>Passo ${passoAtivo+1} de ${total}</strong>
          </div>
          <div class="manual-passo-body">
            <p class="manual-passo-texto">${escapeHtml(texto)}</p>
            ${imagem
              ? `<div class="manual-passo-img-container"><img src="${escapeAttr(urlSegura(imagem))}" class="manual-passo-img"/></div>`
              : `<div class="manual-passo-no-img"><i class="ph-bold ph-image-square"></i><span>Nenhuma imagem para este passo.</span></div>`}
          </div>
          <div class="manual-passo-footer">
            <button class="btn-passo" ${passoAtivo===0?'disabled':''}
                    data-acao="manual-painel-passo" data-modo="completo" data-painel="${escapeAttr(cfg.painel)}" data-id="${escapeAttr(m.id)}"${processoAttr} data-passo="${passoAtivo-1}">
              <i class="ph-bold ph-arrow-left"></i> Anterior</button>
            <button class="btn-passo btn-passo-primary" ${passoAtivo===total-1?'disabled':''}
                    data-acao="manual-painel-passo" data-modo="completo" data-painel="${escapeAttr(cfg.painel)}" data-id="${escapeAttr(m.id)}"${processoAttr} data-passo="${passoAtivo+1}">
              Próximo <i class="ph-bold ph-arrow-right"></i></button>
          </div>
        </div>
      </div></div>`;
  }

  const docs = (m.documentos || []).map(d => {
    const isObj = typeof d === 'object' && d !== null;
    const nome  = isObj ? d.nome : d;
    const aid   = isObj ? d.arquivo_id : null;
    if (aid) {
      const a = getPublishedArquivoById(aid);
      if (a) {
        const linkMeta = getArquivoLinkMeta(a);
        if (!linkMeta.href) return `<span class="doc-tag"><i class="ph-bold ph-file-text"></i>${escapeHtml(nome)}</span>`;
        return `<a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="doc-tag doc-tag-link" style="text-decoration:none">
          <i class="ph-bold ph-download-simple"></i>${escapeHtml(nome)}</a>`;
      }
    }
    return `<span class="doc-tag"><i class="ph-bold ph-file-text"></i>${escapeHtml(nome)}</span>`;
  }).join('');

  painel.innerHTML = `
    <div class="manual-transition-scope">
    <div class="manual-filho-header">
      <button class="manual-filho-back" data-acao="painel-voltar" data-painel="${escapeAttr(cfg.painel)}">
        <i class="ph-bold ph-arrow-left"></i> ${cfg.voltarLabel}
      </button>
      <button class="detail-close" style="position:static;width:32px;height:32px" data-acao="painel-fechar" data-detalhe="${escapeAttr(detalhe)}">
        <i class="ph-bold ph-x"></i>
      </button>
    </div>
    <span class="detail-badge">${escapeHtml(m.categoria)}</span>
    <div class="detail-name" style="margin-top:10px;font-size:1.3rem">${escapeHtml(m.titulo)}</div>
    <hr class="detail-divider">
    ${tabs}${content}
    ${docs ? `<hr class="detail-divider"><p class="detail-section-title">Documentos necessários</p><div class="docs-list">${docs}</div>` : ''}
    ${m.observacoes ? `<hr class="detail-divider"><p class="detail-section-title">Observações</p><div class="obs-box">${escapeHtml(m.observacoes)}</div>` : ''}
    </div>
  `;
  animateManualPanelContent(painel, modo, passoAtivo);
}

function renderManualFilho(m, modo, passoAtivo) {
  _renderManualEmPainel(m, modo, passoAtivo, {
    panelId:     'manual-filho-panel',
    painel:      'manual-filho',
    voltarLabel: 'Voltar ao processo',
  });
}

function fecharManualFilho() {
  closeNestedPanel({ panelId: 'manual-filho-panel' });
}

function fecharProcessoCompleto() {
  closeDetail('processo-detail-overlay');
}



/* ============================================================
   MÓDULO: ARQUIVOS
   Filtro por tags — múltiplas tags por arquivo, multi-seleção
   ============================================================ */

// Estado do filtro: conjunto de tags ativas (Set para facilitar toggle)
let tagsAtivas = new Set();
let extensoesAtivas = new Set();
let arquivoQuery = "";        // texto da busca em lowercase (usado nos filtros)
let arquivoQueryRaw = "";     // texto original digitado pelo usuário (usado no input)
let arquivosPaginaAtual = 1;
const ARQUIVOS_POR_PAGINA = 20;
const ARQUIVOS_UI_STATE_KEY = "smader_arquivos_ui_state_v1";
const ORDEM_EXTENSOES_ARQUIVO = [
  ".pdf",
  ".doc/.docx",
  ".xls/.xlsx",
  ".jpg/.jpeg",
  ".zip/.rar",
  ".png",
  ".txt"
];

function loadArquivosUIState() {
  try {
    const saved = localStorage.getItem(ARQUIVOS_UI_STATE_KEY);
    if (!saved) return;

    const parsed = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return;

    arquivoQueryRaw = typeof parsed.query === "string" ? parsed.query : "";
    arquivoQuery = arquivoQueryRaw.toLowerCase().trim();
    arquivosPaginaAtual = Number.isInteger(parsed.page) && parsed.page > 0 ? parsed.page : 1;
    tagsAtivas = new Set(Array.isArray(parsed.tags) ? parsed.tags.filter(Boolean) : []);
    extensoesAtivas = new Set(Array.isArray(parsed.extensoes) ? parsed.extensoes.filter(Boolean) : []);
  } catch (error) {
    console.warn("[Arquivos] Falha ao restaurar estado da interface:", error);
  }
}

function loadModuleSearchState() {
  try {
    const saved = localStorage.getItem(MODULE_SEARCH_STATE_KEY);
    const parsed = saved ? JSON.parse(saved) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    console.warn("[Busca] Falha ao restaurar estado de busca dos módulos:", error);
    return {};
  }
}

let moduleSearchState = loadModuleSearchState();

function getModuleSearchValue(moduleId) {
  return typeof moduleSearchState[moduleId] === "string" ? moduleSearchState[moduleId] : "";
}

function setModuleSearchValue(moduleId, value) {
  moduleSearchState[moduleId] = String(value || "");
  try {
    localStorage.setItem(MODULE_SEARCH_STATE_KEY, JSON.stringify(moduleSearchState));
  } catch (error) {
    console.warn("[Busca] Falha ao salvar estado de busca dos módulos:", error);
  }
}

/**
 * Compara um campo com a busca em caixa baixa.
 * Campo nulo/ausente vira "" e nunca casa — impede que um registro
 * incompleto lance TypeError e aborte o filtro inteiro.
 */
function textoInclui(valor, queryLower) {
  return String(valor ?? "").toLowerCase().includes(queryLower);
}

function restoreModuleSearchInput(moduleId, inputId) {
  const input = document.getElementById(inputId);
  if (!input) return null;
  input.value = getModuleSearchValue(moduleId);
  return input;
}

function clearModuleSearch(moduleId, inputId, applyFnName) {
  setModuleSearchValue(moduleId, "");
  const input = document.getElementById(inputId);
  if (input) input.value = "";

  const applyFn = window[applyFnName];
  if (typeof applyFn === "function") {
    applyFn("");
  }
}

function persistArquivosUIState() {
  try {
    localStorage.setItem(ARQUIVOS_UI_STATE_KEY, JSON.stringify({
      query: arquivoQueryRaw,
      page: arquivosPaginaAtual,
      tags: Array.from(tagsAtivas),
      extensoes: Array.from(extensoesAtivas),
    }));
  } catch (error) {
    console.warn("[Arquivos] Falha ao salvar estado da interface:", error);
  }
}

function syncArquivosSearchInput() {
  const input = document.getElementById("arquivo-search");
  if (input) input.value = arquivoQueryRaw;
}

function sanitizeArquivosFilters() {
  const tagsDisponiveis = new Set(
    arquivos.flatMap((arquivo) => Array.isArray(arquivo.tags) ? arquivo.tags : [])
  );
  tagsAtivas = new Set(Array.from(tagsAtivas).filter((tag) => tagsDisponiveis.has(tag)));

  const extensoesDisponiveis = new Set(
    arquivos.map((arquivo) => getArquivoExtensaoGrupo(
      getArquivoExtensaoReal(arquivo) || getArquivoExtensaoFallbackPorTipo(arquivo.tipo)
    ))
  );
  extensoesAtivas = new Set(Array.from(extensoesAtivas).filter((grupo) => extensoesDisponiveis.has(grupo)));
}

function initArquivos() {
  loadArquivosUIState();
  sanitizeArquivosFilters();
  syncArquivosSearchInput();
  renderTagFilter();
  renderExtensaoFilter();
  renderArquivos();

  // Overlay de detalhe
  document.getElementById("arquivo-detail-close").addEventListener("click", closeDetail.bind(null, "arquivo-detail-overlay"));
  bindDetailBackdropClose("arquivo-detail-overlay");

  // Busca por texto — filtra em tempo real
  const input = document.getElementById("arquivo-search");
  if (input) {
    input.value = arquivoQueryRaw;
    input.addEventListener("input", () => {
      arquivoQueryRaw = input.value;
      arquivoQuery = arquivoQueryRaw.toLowerCase().trim();
      arquivosPaginaAtual = 1;
      renderArquivos();
    });
  }
}

/**
 * Coleta todas as tags únicas do array arquivos,
 * renderiza os botões de filtro no topo da página.
 */
function renderTagFilter() {
  const container = document.getElementById("arquivos-tags");
  if (!container) return;

  // Extrai todas as tags únicas e ordena alfabeticamente
  const todasTags = [...new Set(arquivos.flatMap(a => a.tags))].sort();

  container.innerHTML = todasTags.map(tag => `
    <button class="tag-filter-btn ${tagsAtivas.has(tag) ? "active" : ""}" data-tag="${escapeAttr(tag)}" data-acao="toggle-tag">
      ${escapeHtml(tag)}
    </button>
  `).join("");
}

/**
 * Ativa ou desativa uma tag no filtro e re-renderiza a lista.
 * @param {string} tag
 */
function toggleTag(tag) {
  if (tagsAtivas.has(tag)) {
    tagsAtivas.delete(tag);
  } else {
    tagsAtivas.add(tag);
  }

  // Atualiza visual dos botões
  document.querySelectorAll("#arquivos-tags .tag-filter-btn").forEach(btn => {
    btn.classList.toggle("active", tagsAtivas.has(btn.dataset.tag));
  });

  // Atualiza contador de resultados e lista
  arquivosPaginaAtual = 1;
  renderArquivos();
}

function getArquivoExtensaoReal(arquivo) {
  const candidatos = [arquivo.arquivo_nome, arquivo.url]
    .filter(Boolean)
    .map(valor => String(valor).trim());

  for (const candidato of candidatos) {
    const semQuery = candidato.split("?")[0].split("#")[0];
    const ultimoTrecho = semQuery.split("/").pop() || semQuery;
    const match = ultimoTrecho.match(/\.([a-z0-9]+)$/i);
    if (match) return `.${match[1].toLowerCase()}`;

    if (/^[a-z0-9]{2,5}$/i.test(ultimoTrecho) && !ultimoTrecho.includes(" ")) {
      return `.${ultimoTrecho.toLowerCase()}`;
    }
  }

  return "";
}

function getArquivoExtensaoFallbackPorTipo(tipo) {
  const normalizado = String(tipo || "").trim().toLowerCase();

  switch (normalizado) {
    case "pdf":
      return ".pdf";
    case "doc":
    case "docx":
      return ".doc/.docx";
    case "xls":
    case "xlsx":
      return ".xls/.xlsx";
    case "jpg":
    case "jpeg":
    case "jpg/jpeg":
      return ".jpg/.jpeg";
    case "zip":
    case "rar":
      return ".zip/.rar";
    case "png":
      return ".png";
    case "txt":
      return ".txt";
    default:
      return normalizado ? `.${normalizado}` : "__sem_extensao__";
  }
}

function getArquivoExtensaoGrupo(extensao) {
  switch (extensao) {
    case ".doc":
    case ".docx":
      return ".doc/.docx";
    case ".xls":
    case ".xlsx":
      return ".xls/.xlsx";
    case ".jpg":
    case ".jpeg":
      return ".jpg/.jpeg";
    case ".zip":
    case ".rar":
      return ".zip/.rar";
    default:
      return extensao;
  }
}

function getArquivoExtensaoLabel(grupo) {
  return grupo === "__sem_extensao__" ? "Sem extensão" : grupo;
}

function renderExtensaoFilter() {
  const container = document.getElementById("arquivos-extensoes");
  if (!container) return;

  const grupos = [...new Set(
    arquivos.map(a => getArquivoExtensaoGrupo(getArquivoExtensaoReal(a) || getArquivoExtensaoFallbackPorTipo(a.tipo)))
  )];

  const ordenados = grupos.sort((a, b) => {
    const ia = ORDEM_EXTENSOES_ARQUIVO.indexOf(a);
    const ib = ORDEM_EXTENSOES_ARQUIVO.indexOf(b);

    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }

    if (a === "__sem_extensao__") return 1;
    if (b === "__sem_extensao__") return -1;
    return a.localeCompare(b, "pt-BR");
  });

  container.innerHTML = ordenados.map(grupo => `
    <button class="tag-filter-btn ${extensoesAtivas.has(grupo) ? "active" : ""}" data-ext="${escapeAttr(grupo)}" data-acao="toggle-extensao">
      ${escapeHtml(getArquivoExtensaoLabel(grupo))}
    </button>
  `).join("");
}

function toggleExtensao(grupo) {
  if (extensoesAtivas.has(grupo)) {
    extensoesAtivas.delete(grupo);
  } else {
    extensoesAtivas.add(grupo);
  }

  document.querySelectorAll("#arquivos-extensoes .tag-filter-btn").forEach(btn => {
    btn.classList.toggle("active", extensoesAtivas.has(btn.dataset.ext));
  });

  arquivosPaginaAtual = 1;
  renderArquivos();
}

/**
 * Limpa todos os filtros ativos.
 */
function limparFiltros() {
  tagsAtivas.clear();
  extensoesAtivas.clear();
  arquivoQuery = "";
  arquivoQueryRaw = "";
  arquivosPaginaAtual = 1;
  const input = document.getElementById("arquivo-search");
  if (input) input.value = "";
  document.querySelectorAll("#arquivos-tags .tag-filter-btn").forEach(btn => btn.classList.remove("active"));
  document.querySelectorAll("#arquivos-extensoes .tag-filter-btn").forEach(btn => btn.classList.remove("active"));
  persistArquivosUIState();
  renderArquivos();
}

function goToArquivosPage(page) {
  arquivosPaginaAtual = page;
  renderArquivos();
}

function getArquivosPaginationItems(totalPaginas, paginaAtual) {
  if (totalPaginas <= 7) {
    return Array.from({ length: totalPaginas }, (_, i) => i + 1);
  }

  if (paginaAtual <= 3) {
    return [1, 2, 3, 4, "...", totalPaginas];
  }

  if (paginaAtual >= totalPaginas - 2) {
    return [1, "...", totalPaginas - 3, totalPaginas - 2, totalPaginas - 1, totalPaginas];
  }

  return [1, "...", paginaAtual - 1, paginaAtual, paginaAtual + 1, "...", totalPaginas];
}

function renderArquivosPagination(totalItens) {
  const container = document.getElementById("arquivos-pagination");
  if (!container) return;

  const totalPaginas = Math.ceil(totalItens / ARQUIVOS_POR_PAGINA);
  if (totalPaginas <= 1) {
    container.innerHTML = "";
    container.hidden = true;
    return;
  }

  const itens = getArquivosPaginationItems(totalPaginas, arquivosPaginaAtual);
  container.hidden = false;
  container.innerHTML = `
    <div class="arquivos-pagination-summary">
      Página ${arquivosPaginaAtual} de ${totalPaginas} · ${totalItens} resultado${totalItens === 1 ? "" : "s"}
    </div>
    <button class="arquivos-page-btn" ${arquivosPaginaAtual === 1 ? "disabled" : ""}
      data-acao="arquivos-pagina" data-pagina="${arquivosPaginaAtual - 1}">
      <i class="ph-bold ph-caret-left"></i>
      Anterior
    </button>
    <div class="arquivos-page-numbers">
      ${itens.map(item => item === "..."
        ? `<span class="arquivos-page-ellipsis">...</span>`
        : `<button class="arquivos-page-btn arquivos-page-btn--number ${item === arquivosPaginaAtual ? "is-active" : ""}"
            data-acao="arquivos-pagina" data-pagina="${item}">${item}</button>`
      ).join("")}
    </div>
    <button class="arquivos-page-btn" ${arquivosPaginaAtual === totalPaginas ? "disabled" : ""}
      data-acao="arquivos-pagina" data-pagina="${arquivosPaginaAtual + 1}">
      Próxima
      <i class="ph-bold ph-caret-right"></i>
    </button>
  `;
}

function animateGridReflow(container, renderFn, selector = "[data-reflow-id]") {

  const anteriores = new Map(
    Array.from(container.querySelectorAll(selector)).map(card => [
      card.dataset.reflowId,
      {
        rect: card.getBoundingClientRect(),
        node: card
      }
    ])
  );

  renderFn();

  const atuais = Array.from(container.querySelectorAll(selector));
  const atuaisIds = new Set(atuais.map(card => card.dataset.reflowId));

  anteriores.forEach((item, id) => {
    if (atuaisIds.has(id)) return;

    const ghost = item.node.cloneNode(true);
    ghost.style.position = "fixed";
    ghost.style.left = `${item.rect.left}px`;
    ghost.style.top = `${item.rect.top}px`;
    ghost.style.width = `${item.rect.width}px`;
    ghost.style.height = `${item.rect.height}px`;
    ghost.style.margin = "0";
    ghost.style.zIndex = "250";
    ghost.style.pointerEvents = "none";
    ghost.style.transformOrigin = "center top";
    document.body.appendChild(ghost);

    const anim = ghost.animate(
      [
        { opacity: 1, transform: "scale(1)" },
        { opacity: 0, transform: "scale(0.96)" }
      ],
      {
        duration: 180,
        easing: "ease-out",
        fill: "forwards"
      }
    );

    anim.onfinish = () => ghost.remove();
  });

  atuais.forEach((card, index) => {
    const anterior = anteriores.get(card.dataset.reflowId);
    const atual = card.getBoundingClientRect();

    if (anterior) {
      const dx = anterior.rect.left - atual.left;
      const dy = anterior.rect.top - atual.top;

      if (dx || dy) {
        card.animate(
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: "translate(0, 0)" }
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)"
          }
        );
      }
      return;
    }

    card.animate(
      [
        { opacity: 0, transform: "translateY(10px) scale(0.985)" },
        { opacity: 1, transform: "translateY(0) scale(1)" }
      ],
      {
        duration: 240,
        delay: Math.min(index * 18, 90),
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both"
      }
    );
  });
}

function animateArquivosGrid(container, renderFn) {
  animateGridReflow(container, renderFn, ".arquivo-card[data-reflow-id]");
}

function buildArquivoCardTagsHTML(tags = []) {
  const normalizedTags = Array.isArray(tags) ? tags.filter(Boolean) : [];
  const visibleTags = normalizedTags.slice(0, 2);
  const hiddenCount = Math.max(0, normalizedTags.length - visibleTags.length);

  const visibleHTML = visibleTags.map((tag) =>
    `<span class="arquivo-tag ${tagsAtivas.has(tag) ? 'highlight' : ''}">${escapeHtml(tag)}</span>`
  ).join("");

  const moreHTML = hiddenCount > 0
    ? `<span class="arquivo-tag arquivo-tag-more">+${hiddenCount}</span>`
    : "";

  return visibleHTML + moreHTML;
}

function getManualPaginationWindow(total, passoAtivo) {
  const visible = window.innerWidth < 640 ? 7 : 9;
  const centro = Math.floor(visible / 2);
  const paginaAtual = passoAtivo + 1;
  const inicio = paginaAtual - centro;

  return Array.from({ length: visible }, (_, i) => {
    const pagina = inicio + i;
    return pagina >= 1 && pagina <= total ? pagina : null;
  });
}

function buildManualPaginationHTML(total, passoAtivo, opts = {}) {
  const paginas = getManualPaginationWindow(total, passoAtivo);
  const acao = opts.acao || "manual-passo";
  const painelAttr = opts.painel ? ` data-painel="${escapeAttr(opts.painel)}"` : "";
  const processoAttr = opts.processoId !== undefined ? ` data-processo-id="${escapeAttr(opts.processoId)}"` : "";
  const attrs = `data-acao="${acao}" data-id="${escapeAttr(opts.id)}" data-modo="completo"${painelAttr}${processoAttr}`;
  return `
    <div class="manual-paginacao">
      <button class="pag-arrow" ${passoAtivo === 0 ? "disabled" : ""} ${attrs} data-passo="${passoAtivo - 1}" aria-label="Passo anterior">
        <i class="ph-bold ph-caret-left"></i>
      </button>
      <div class="manual-paginacao-track">
        ${paginas.map((pagina, i) => pagina
          ? `<button class="pag-dot manual-pag-item ${pagina === passoAtivo + 1 ? "active" : ""}" data-reflow-id="manual-page-${pagina}" ${attrs} data-passo="${pagina - 1}" title="Passo ${pagina}">${pagina}</button>`
          : `<span class="pag-placeholder manual-pag-item" data-reflow-id="manual-gap-${i}"></span>`
        ).join("")}
      </div>
      <button class="pag-arrow" ${passoAtivo === total - 1 ? "disabled" : ""} ${attrs} data-passo="${passoAtivo + 1}" aria-label="Próximo passo">
        <i class="ph-bold ph-caret-right"></i>
      </button>
    </div>
  `;
}

function centerActiveManualPagination(container, direcao = 0) {
  const track = container.querySelector(".manual-paginacao-track");
  if (!track) return;

  const dotSize = 28 + 8; // width + gap em px
  const deslocamento = direcao * dotSize;

  if (deslocamento !== 0) {
    track.animate(
      [
        { transform: `translateX(${deslocamento}px)`, opacity: 0.5 },
        { transform: "translateX(0)",                 opacity: 1   }
      ],
      {
        duration: 320,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both"
      }
    );
  }
}

function animateManualPanelContent(container, modo, passoAtivo = 0) {
  const modoAnterior = container.dataset.manualModo || "";
  const passoAnterior = Number(container.dataset.manualPasso || 0);

  container.dataset.manualModo = modo;
  container.dataset.manualPasso = String(passoAtivo);

  // Direção: positivo = avançando (track desliza da direita), negativo = voltando
  const direcao = passoAtivo - passoAnterior;
  centerActiveManualPagination(container, direcao);

  if (!modoAnterior) return;

  if (modoAnterior !== modo) {
    const scope = container.querySelector(".manual-content-switch");
    if (!scope) return;
    const deslocamento = modo === "completo" ? 28 : -28;
    scope.animate(
      [
        { opacity: 0, transform: `translateX(${deslocamento}px)` },
        { opacity: 1, transform: "translateX(0)" }
      ],
      {
        duration: 240,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both"
      }
    );
    return;
  }

  if (modo === "completo" && passoAnterior !== passoAtivo) {
    const card = container.querySelector(".manual-passo-card");
    if (!card) return;
    const deslocamento = passoAtivo > passoAnterior ? 34 : -34;
    card.animate(
      [
        { opacity: 0, transform: `translateX(${deslocamento}px)` },
        { opacity: 1, transform: "translateX(0)" }
      ],
      {
        duration: 1120,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "both"
      }
    );
  }
}

/**
 * Renderiza os cards de arquivos de acordo com as tags ativas.
 * Se nenhuma tag estiver ativa, mostra todos.
 */
function renderArquivos() {
  const container = document.getElementById("arquivos-list");
  const contador  = document.getElementById("arquivos-contador");
  const paginacao = document.getElementById("arquivos-pagination");
  if (!container) return;

  const filtrados = arquivos.filter(a => {
    const passaTag   = tagsAtivas.size === 0 || (Array.isArray(a.tags) && a.tags.some(t => tagsAtivas.has(t)));
    const extensaoGrupo = getArquivoExtensaoGrupo(getArquivoExtensaoReal(a) || getArquivoExtensaoFallbackPorTipo(a.tipo));
    const passaExtensao = extensoesAtivas.size === 0 || extensoesAtivas.has(extensaoGrupo);
    const passaTexto = arquivoQuery === "" || textoInclui(a.nome, arquivoQuery);
    return passaTag && passaExtensao && passaTexto;
  });

  const totalPaginas = Math.max(1, Math.ceil(filtrados.length / ARQUIVOS_POR_PAGINA));
  arquivosPaginaAtual = Math.min(arquivosPaginaAtual, totalPaginas);
  persistArquivosUIState();

  const inicio = (arquivosPaginaAtual - 1) * ARQUIVOS_POR_PAGINA;
  const fim = inicio + ARQUIVOS_POR_PAGINA;
  const paginaAtualItens = filtrados.slice(inicio, fim);

  if (contador) {
    const filtroAtivo = tagsAtivas.size > 0 || extensoesAtivas.size > 0 || arquivoQuery !== "";
    if (filtrados.length === 0) {
      contador.textContent = filtroAtivo ? "0 resultados" : "0 arquivos";
    } else {
      const inicioLabel = inicio + 1;
      const fimLabel = Math.min(fim, filtrados.length);
      contador.textContent = filtroAtivo
        ? `${inicioLabel}—${fimLabel} de ${filtrados.length} resultados · pág. ${arquivosPaginaAtual}/${totalPaginas}`
        : `${inicioLabel}—${fimLabel} de ${arquivos.length} arquivos · pág. ${arquivosPaginaAtual}/${totalPaginas}`;
    }
  }

  const tipoIcone = {
    PDF: "ph-file-pdf",
    XLSX: "ph-file-xls",
    DOCX: "ph-file-doc",
    PNG: "ph-file-image",
    JPG: "ph-file-image",
    JPEG: "ph-file-image",
    "JPG/JPEG": "ph-file-image",
    ZIP: "ph-file-zip",
    RAR: "ph-file-zip"
  };
  const tipoCor   = {
    PDF: "#7a3d3d",
    XLSX: "#3d7a5e",
    DOCX: "#3d5c7a",
    PNG: "#d97706",
    JPG: "#5a3b2e",
    JPEG: "#5a3b2e",
    "JPG/JPEG": "#5a3b2e",
    ZIP: "#5e4b3c",
    RAR: "#5e4b3c"
  };

  if (filtrados.length === 0) {
    const filtroAtivo = tagsAtivas.size > 0 || extensoesAtivas.size > 0 || arquivoQuery !== "";
    container.innerHTML = `
      <div class="arquivos-vazio">
        <i class="ph-bold ${filtroAtivo ? "ph-funnel-x" : "ph-folder-open"}"></i>
        <p>${filtroAtivo ? "Nenhum arquivo encontrado com os filtros atuais." : "Nenhum arquivo cadastrado no momento."}</p>
        <span>${filtroAtivo ? "Tente ajustar a busca ou limpar os filtros para voltar à listagem completa." : "Quando novos arquivos forem cadastrados, eles aparecerão aqui."}</span>
        ${filtroAtivo ? `<button data-acao="limpar-filtros">Limpar filtros</button>` : ""}
      </div>`;
    if (paginacao) {
      paginacao.innerHTML = "";
      paginacao.hidden = true;
    }
    return;
  }

  animateArquivosGrid(container, () => {
  container.innerHTML = paginaAtualItens.map(a => {
    const cor   = tipoCor[a.tipo]   || "#5a6354";
    const icone = tipoIcone[a.tipo] || "ph-file";
    const temArquivo = !!(
      (typeof a.arquivo_data === "string" && a.arquivo_data.trim()) ||
      (typeof a.storage_path === "string" && a.storage_path.trim()) ||
      (typeof a.url === "string" && a.url.trim())
    );
    const extensaoGrupo = getArquivoExtensaoGrupo(getArquivoExtensaoReal(a) || getArquivoExtensaoFallbackPorTipo(a.tipo));
    const tagsHTML = buildArquivoCardTagsHTML(a.tags);

    return `
      <div class="list-card arquivo-card" data-reflow-id="arquivo-${escapeAttr(a.id)}" data-acao="abrir-arquivo" data-id="${escapeAttr(a.id)}">
        <div class="list-card-header">
          <div class="list-card-avatar icon-avatar" style="color:${escapeAttr(cor)}">
            <i class="ph-bold ${escapeAttr(icone)}"></i>
          </div>
          <div style="min-width:0;flex:1">
            <div class="list-card-title arquivo-nome-clamp">${escapeHtml(a.nome)}</div>
            <div class="list-card-sub">${escapeHtml(getArquivoExtensaoLabel(extensaoGrupo))}${temArquivo ? ' · <span class="arquivo-disponivel">disponível</span>' : ''}</div>
          </div>
        </div>
        <div class="arquivo-tags-row">${tagsHTML}</div>
      </div>`;
  }).join("");
  });

  renderArquivosPagination(filtrados.length);
}

/** Abre o detail-panel de um arquivo com informações completas e botão de download */
function openArquivo(id) {
  const a = getPublishedArquivoById(id);
  if (!a) return;

  const tipoIcone = {
    PDF: "ph-file-pdf",
    XLSX: "ph-file-xls",
    DOCX: "ph-file-doc",
    PNG: "ph-file-image",
    JPG: "ph-file-image",
    JPEG: "ph-file-image",
    "JPG/JPEG": "ph-file-image",
    ZIP: "ph-file-zip",
    RAR: "ph-file-zip"
  };
  const tipoCor   = {
    PDF: "#7a3d3d",
    XLSX: "#3d7a5e",
    DOCX: "#3d5c7a",
    PNG: "#d97706",
    JPG: "#5a3b2e",
    JPEG: "#5a3b2e",
    "JPG/JPEG": "#5a3b2e",
    ZIP: "#5e4b3c",
    RAR: "#5e4b3c"
  };
  const cor   = tipoCor[a.tipo]   || "#5a6354";
  const icone = tipoIcone[a.tipo] || "ph-file";

  const tagsHTML = (a.tags || []).map(t =>
    `<span class="doc-tag"><i class="ph-bold ph-tag"></i>${escapeHtml(t)}</span>`
  ).join("");

  const linkMeta = getArquivoLinkMeta(a);
  let acaoHTML = '';
  if (linkMeta.isDownload) {
    acaoHTML = `
      <a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="sistema-btn">
        <i class="ph-bold ph-download-simple"></i> Baixar arquivo
      </a>`;
  } else if (linkMeta.isExternal) {
    acaoHTML = `
      <a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="sistema-btn">
        <i class="ph-bold ph-arrow-square-out"></i> Abrir link externo
      </a>`;
  } else {
    acaoHTML = `<p class="detail-desc" style="color:var(--text-muted)">Nenhum arquivo ou link disponí­vel para este registro.</p>`;
  }

  document.getElementById("arquivo-detail-content").innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb,${escapeAttr(cor)} 12%,transparent);color:${escapeAttr(cor)}">
      <i class="ph-bold ${escapeAttr(icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(a.nome)}</div>
    <span class="detail-badge">${escapeHtml(a.tipo)}</span>
    <hr class="detail-divider">
    <p class="detail-section-title">Informações</p>
    <div class="detail-info-grid">
      <div class="detail-info-item">
        <label>Tipo</label>
        <span>${escapeHtml(a.tipo)}</span>
      </div>
      <div class="detail-info-item">
        <label>Origem</label>
        <span>${linkMeta.isDownload ? 'Arquivo para download' : linkMeta.isExternal ? 'Link externo' : 'Não definida'}</span>
      </div>
      ${a.arquivo_nome ? `
      <div class="detail-info-item" style="grid-column:1/-1">
        <label>Nome original do arquivo</label>
        <span>${escapeHtml(a.arquivo_nome)}</span>
      </div>` : ''}
      ${linkMeta.isExternal ? `
      <div class="detail-info-item" style="grid-column:1/-1">
        <label>Link externo</label>
        <span style="word-break:break-all;font-size:.8rem">${escapeHtml(linkMeta.href)}</span>
      </div>` : ''}
    </div>
    ${tagsHTML ? `
    <hr class="detail-divider">
    <p class="detail-section-title">Tags</p>
    <div class="docs-list">${tagsHTML}</div>` : ''}
    ${getArquivoPreviewHTML(a)}
    <hr class="detail-divider">
    ${acaoHTML}
  `;

  ultimoDetalhe = { tipo: "arquivo", id: Number(id), overlayId: "arquivo-detail-overlay" };
  openDetail("arquivo-detail-overlay", { link: `#/arquivos/${encodeURIComponent(a.id)}` });
}


/* ============================================================
   BUSCA GLOBAL (Dashboard)
   Indexa todos os módulos campo a campo.
   Resultado: Módulo > Nome do item > Campo > Valor encontrado
   ============================================================ */
function initSearch() {
  const input     = document.getElementById("global-search");
  const resultsBox = document.getElementById("search-results");
  let searchDebounceTimer = null;
  if (!input || !resultsBox) return;

  scheduleGlobalSearchIndexBuild();

  input.addEventListener("input", () => {
    const q = input.value.trim();
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (q.length < 2) { resultsBox.classList.remove("visible"); resultsBox.innerHTML = ""; return; }

    searchDebounceTimer = setTimeout(() => {
      const results = buildGlobalIndex(q);
      renderGlobalResults(results, resultsBox, input);
    }, 300);
  });

  // Navegar com teclado (â†‘ â†“ Enter)
  input.addEventListener("keydown", (e) => {
    const items = resultsBox.querySelectorAll(".search-result-item");
    let cur = resultsBox.querySelector(".search-result-item.focused");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = cur ? cur.nextElementSibling : items[0];
      if (next) { cur?.classList.remove("focused"); next.classList.add("focused"); next.scrollIntoView({ block: "nearest" }); }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = cur?.previousElementSibling;
      if (prev) { cur.classList.remove("focused"); prev.classList.add("focused"); prev.scrollIntoView({ block: "nearest" }); }
    } else if (e.key === "Enter") {
      const focused = resultsBox.querySelector(".search-result-item.focused");
      if (focused) focused.click();
    } else if (e.key === "Escape") {
      resultsBox.classList.remove("visible");
      input.blur();
    }
  });

  // Fecha ao clicar fora
  document.addEventListener("click", (e) => {
    if (!input.contains(e.target) && !resultsBox.contains(e.target))
      resultsBox.classList.remove("visible");
  });
}

/* ============================================================
   FASE 3 — PALETTE DE BUSCA GLOBAL (Ctrl/Cmd+K e /)
   ============================================================ */
let paletteResultados = [];
let paletteIndice = 0;
let paletteFocoAnterior = null;
let paletteIniciada = false;
let paletteTimer = null;

function atalhoPalette(evento, alvo) {
  const tecla = String(evento?.key || "").toLowerCase();
  if ((evento?.ctrlKey || evento?.metaKey) && !evento?.altKey && tecla === "k") {
    return "toggle";
  }
  if (tecla === "/" && !evento?.ctrlKey && !evento?.metaKey && !evento?.altKey) {
    const tag = String(alvo?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || alvo?.isContentEditable) return "";
    return "abrir";
  }
  return "";
}

function paletteEstaAberta() {
  const overlay = document.getElementById("search-palette");
  return Boolean(overlay && !overlay.hidden);
}

function _paletteNo(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

function _paletteTextoDestacado(el, texto, query) {
  const original = String(texto ?? "");
  const trecho = localizarTrechoSemAcento(original, query);
  if (!trecho) {
    el.textContent = original;
    return;
  }
  el.appendChild(document.createTextNode(original.slice(0, trecho.inicio)));
  const mark = document.createElement("mark");
  mark.textContent = original.slice(trecho.inicio, trecho.fim);
  el.appendChild(mark);
  el.appendChild(document.createTextNode(original.slice(trecho.fim)));
}

function paletteSelecionar(indice) {
  const resultsEl = document.getElementById("palette-results");
  const input = document.getElementById("palette-search");
  if (!resultsEl || !input) return;
  const opcoes = Array.from(resultsEl.querySelectorAll(".palette-item"));
  if (!opcoes.length) return;
  paletteIndice = Math.max(0, Math.min(opcoes.length - 1, indice));
  opcoes.forEach((opcao, i) => {
    const ativo = i === paletteIndice;
    opcao.setAttribute("aria-selected", ativo ? "true" : "false");
    opcao.classList.toggle("active", ativo);
    if (ativo) {
      input.setAttribute("aria-activedescendant", opcao.id);
      if (typeof opcao.scrollIntoView === "function") opcao.scrollIntoView({ block: "nearest" });
    }
  });
}

function paletteExecutar(indice) {
  const item = paletteResultados[indice];
  if (!item) return;
  paletteFecharPalette();
  if (typeof item.action === "function") item.action();
}

function paletteFecharPalette() {
  const overlay = document.getElementById("search-palette");
  const input = document.getElementById("palette-search");
  const resultsEl = document.getElementById("palette-results");
  if (!overlay) return;
  overlay.hidden = true;
  if (input) {
    input.value = "";
    input.removeAttribute("aria-activedescendant");
  }
  if (resultsEl) resultsEl.textContent = "";
  paletteResultados = [];
  if (paletteTimer) {
    clearTimeout(paletteTimer);
    paletteTimer = null;
  }
  if (paletteFocoAnterior && paletteFocoAnterior.isConnected && typeof paletteFocoAnterior.focus === "function") {
    paletteFocoAnterior.focus({ preventScroll: true });
  }
  paletteFocoAnterior = null;
}

function paletteRenderResultados(qBruta) {
  const resultsEl = document.getElementById("palette-results");
  const input = document.getElementById("palette-search");
  const hint = document.getElementById("palette-hint");
  if (!resultsEl || !input) return;
  const q = String(qBruta ?? "").trim();
  resultsEl.textContent = "";
  paletteResultados = [];
  paletteIndice = 0;
  input.removeAttribute("aria-activedescendant");

  if (q.length < 2) {
    if (hint) hint.textContent = "Digite ao menos 2 caracteres";
    resultsEl.appendChild(_paletteNo("div", "palette-empty", "Digite ao menos 2 caracteres para buscar."));
    return;
  }

  const resultados = buildGlobalIndex(q).slice(0, 20);
  if (!resultados.length) {
    if (hint) hint.textContent = "Nenhum resultado";
    resultsEl.appendChild(_paletteNo("div", "palette-empty", `Nenhum resultado para "${q}".`));
    return;
  }

  paletteResultados = resultados;
  if (hint) hint.textContent = `${resultados.length} resultado(s) — use ↑ ↓ e Enter`;
  let moduloAtual = "";
  resultados.forEach((r, i) => {
    if (r.modulo !== moduloAtual) {
      moduloAtual = r.modulo;
      resultsEl.appendChild(_paletteNo("div", "palette-group-label", r.modulo));
    }
    const opcao = _paletteNo("div", "palette-item");
    opcao.id = `palette-opt-${i}`;
    opcao.setAttribute("role", "option");
    opcao.setAttribute("data-index", String(i));
    opcao.setAttribute("aria-selected", i === 0 ? "true" : "false");
    const nomeEl = _paletteNo("span", "palette-item-nome");
    _paletteTextoDestacado(nomeEl, r.itemNome, q);
    opcao.appendChild(nomeEl);
    if (r.contextoLabel || r.contextoValor) {
      const ctx = _paletteNo("span", "palette-item-ctx");
      ctx.textContent = `${r.contextoLabel ? `${r.contextoLabel}: ` : ""}${r.contextoValor || ""}`;
      opcao.appendChild(ctx);
    }
    opcao.addEventListener("click", () => paletteExecutar(Number(opcao.dataset.index)));
    resultsEl.appendChild(opcao);
  });
  paletteSelecionar(0);
}

function paletteAbrir() {
  const overlay = document.getElementById("search-palette");
  const input = document.getElementById("palette-search");
  if (!overlay || !input) return;
  if (!overlay.hidden) {
    input.focus();
    return;
  }
  paletteFocoAnterior = document.activeElement;
  overlay.hidden = false;
  input.value = "";
  paletteRenderResultados("");
  input.focus();
}

function initPaletteBusca() {
  if (paletteIniciada) return;
  paletteIniciada = true;
  const overlay = document.getElementById("search-palette");
  const input = document.getElementById("palette-search");
  const resultsEl = document.getElementById("palette-results");
  if (!overlay || !input || !resultsEl) return;

  input.addEventListener("input", () => {
    if (paletteTimer) clearTimeout(paletteTimer);
    paletteTimer = setTimeout(() => {
      paletteTimer = null;
      paletteRenderResultados(input.value);
    }, 120);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      paletteSelecionar(paletteIndice + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      paletteSelecionar(paletteIndice - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      paletteExecutar(paletteIndice);
    } else if (e.key === "Escape") {
      e.preventDefault();
      paletteFecharPalette();
    }
  });
  resultsEl.addEventListener("click", (e) => {
    const item = e.target?.closest?.(".palette-item");
    if (item) paletteExecutar(Number(item.dataset.index));
  });
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) paletteFecharPalette();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && paletteEstaAberta()) {
      e.preventDefault();
      paletteFecharPalette();
      return;
    }
    const acao = atalhoPalette(e, e.target);
    if (!acao) return;
    e.preventDefault();
    if (acao === "toggle") {
      if (paletteEstaAberta()) paletteFecharPalette();
      else paletteAbrir();
    } else if (acao === "abrir" && !paletteEstaAberta()) {
      paletteAbrir();
    }
  });
}

/** Normaliza texto para busca: sem acento, caixa baixa e sem espaços nas pontas. */
function normalizarBusca(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Busca global rankeada — retorna um resultado por item, ordenado por score.
 *
 * Score por tier:
 *   Tier 1 (nome/tí­tulo principal): 100
 *   Tier 2 (campos secundários identificadores): 50
 *   Tier 3 (texto livre — descrição, observações, passos): 10
 *
 * Dentro do mesmo score, a ordem de inserção no índice é preservada
 * (módulos mais relevantes primeiro: Funcionários, Manuais, etc.).
 */
function buildGlobalIndex(query) {
  const q = normalizarBusca(query);
  if (!globalSearchIndexReady) rebuildGlobalSearchIndex();

  const resultados = [];

  for (const item of globalSearchIndex) {
    // Encontra o tier com maior score que bate com a query.
    // Se o melhor match for o próprio título, tenta mostrar um único
    // contexto complementar do mesmo item sem alterar o ranking.
    const camposComMatch = item.campos.filter(campo => campo.searchText.includes(q));
    if (camposComMatch.length === 0) continue;

    let melhorScore = 0;
    let melhorCampo = null;

    for (const campo of camposComMatch) {
      if (campo.tier > melhorScore) {
        melhorScore = campo.tier;
        melhorCampo = campo;
      }
    }

    if (melhorScore === 0) continue;

    const nomeNormalizado = normalizarBusca(item.itemNome);
    let campoDeContexto = melhorCampo;

    if (melhorCampo && normalizarBusca(melhorCampo.valor) === nomeNormalizado) {
      campoDeContexto =
        camposComMatch.find(campo =>
          campo !== melhorCampo &&
          campo.tier === melhorScore &&
          normalizarBusca(campo.valor) !== nomeNormalizado
        ) ||
        camposComMatch.find(campo =>
          campo !== melhorCampo &&
          normalizarBusca(campo.valor) !== nomeNormalizado
        ) ||
        melhorCampo;
    }

    resultados.push({
      modulo:        item.modulo,
      itemNome:      item.itemNome,
      contextoLabel: campoDeContexto?.label || "",
      contextoValor: campoDeContexto?.valor || "",
      score:         melhorScore,
      action:        item.action,
    });
  }

  // Ordena: maior score primeiro; empate mantém ordem de inserção
  resultados.sort((a, b) => b.score - a.score);
  return resultados;
}

function rebuildGlobalSearchIndex() {
  const entries = [];
  const comoLista = (valor) => (Array.isArray(valor) ? valor : []);
  let falha = null;

  try {
    /**
     * Registra um item no índice.
     * @param {string}   modulo   - Nome do módulo
     * @param {string}   itemNome - Nome/título principal do item
     * @param {Array}    campos   - [{tier, label, valor}] — campos com seus pesos
     * @param {Function} action   - O que fazer ao clicar no resultado
     */
    function addItem(modulo, itemNome, campos, action) {
      const camposValidos = comoLista(campos)
        .filter(c => c && c.valor !== undefined && c.valor !== null && String(c.valor).trim() !== "")
        .map(c => ({
          tier:       c.tier,
          label:      c.label,
          valor:      String(c.valor),
          searchText: normalizarBusca(c.valor),
        }));

      if (camposValidos.length === 0) return;

      entries.push({ modulo, itemNome, campos: camposValidos, action });
    }

    // Atalhos de tier para clareza
    const T1 = 100; // nome/título principal
    const T2 = 50;  // identificadores secundários (cargo, categoria, placa, órgão...)
    const T3 = 10; // texto livre (descrição, observações, passos, campos de contato)
    const interno = acessoInternoAtivo();

    funcionarios.forEach(f => {
    const ir = () => { navigateTo("funcionarios"); setTimeout(() => openFuncionario(f.id), 120); };
    addItem("Funcionários", f.nome, [
      { tier: T1, label: "Nome",        valor: f.nome },
      { tier: T2, label: "Cargo",       valor: f.cargo },
      { tier: T2, label: "Lotação",     valor: f.lotacao || f.setor },
      { tier: T2, label: "Matrícula",   valor: f.matricula },
      { tier: T2, label: "E-mail",      valor: interno ? f.email : "" },
      { tier: T2, label: "Telefone",    valor: interno ? f.telefone : "" },
      { tier: T2, label: "CPF",         valor: interno ? f.cpf : "" },
      { tier: T3, label: "Descrição",   valor: f.descricao },
    ], ir);
  });

  manuais.forEach(m => {
    const ir = () => { navigateTo("manuais"); setTimeout(() => openManual(m.id), 120); };
    const passosCampos = comoLista(m.passos).map((p, i) => ({
      tier: T3,
      label: `Passo ${i + 1}`,
      valor: p && typeof p === "object" ? (p.texto || p.descricao || "") : p,
    }));
    const docsCampos = comoLista(m.documentos).map(d => ({
      tier: T3,
      label: "Documento necessário",
      valor: d && typeof d === "object" ? d.nome : d,
    }));
    addItem("Manuais", m.titulo, [
      { tier: T1, label: "Tí­tulo",       valor: m.titulo },
      { tier: T2, label: "Categoria",    valor: m.categoria },
      { tier: T3, label: "Observações",  valor: m.observacoes },
      ...passosCampos,
      ...docsCampos,
    ], ir);
  });

  processos.forEach(p => {
    const ir = () => { navigateTo("processos"); setTimeout(() => openProcesso(p.id), 120); };
    const etapasCampos = comoLista(p.etapas).flatMap(e => [
      { tier: T2, label: "Etapa",      valor: e?.titulo },
      { tier: T3, label: "Descrição",  valor: e?.descricao },
    ]);
    addItem("Processos", p.titulo, [
      { tier: T1, label: "Título",    valor: p.titulo },
      { tier: T2, label: "Categoria", valor: p.categoria },
      ...etapasCampos,
    ], ir);
  });

  arquivos.forEach(a => {
    const ir = () => { navigateTo("arquivos"); setTimeout(() => openArquivo(a.id), 120); };
    const tagsCampos = comoLista(a.tags).map(t => ({ tier: T2, label: "Tag", valor: t }));
    addItem("Arquivos", a.nome, [
      { tier: T1, label: "Nome", valor: a.nome },
      { tier: T2, label: "Tipo", valor: a.tipo },
      ...tagsCampos,
    ], ir);
  });

  infoJuridico.forEach(item => {
    const ir = () => { navigateTo("informacoes"); setTimeout(() => openJuridico(item.id), 120); };
    const camposCampos = comoLista(item.campos).map(c => ({ tier: T3, label: c?.label, valor: c?.valor }));
    addItem("Secretaria", item.titulo, [
      { tier: T1, label: "Bloco",  valor: item.titulo },
      { tier: T2, label: "Badge", valor: item.badge || item.tag },
      ...camposCampos,
    ], ir);
  });

  infoMunicipio.forEach(item => {
    const ir = () => { navigateTo("informacoes"); setTimeout(() => openMunicipio(item.id), 120); };
    const camposCampos = comoLista(item.campos).map(c => ({ tier: T3, label: c?.label, valor: c?.valor }));
    addItem("Município", item.titulo, [
      { tier: T1, label: "Bloco", valor: item.titulo },
      { tier: T2, label: "Tag",   valor: item.tag || item.badge },
      ...camposCampos,
    ], ir);
  });

  infoOrgaos.forEach(item => {
    const ir = () => { navigateTo("informacoes"); setTimeout(() => openOrgao(item.id), 120); };
    const camposCampos = comoLista(item.campos).map(c => ({ tier: T3, label: c?.label, valor: c?.valor }));
    addItem("Órgãos", item.titulo, [
      { tier: T1, label: "Sigla",        valor: item.titulo },
      { tier: T1, label: "Nome",         valor: item.nome_completo },
      { tier: T3, label: "Atribuição",   valor: item.atribuicao },
      ...camposCampos,
    ], ir);
  });

  veiculos.forEach(v => {
    const ir = () => { navigateTo("veiculos"); setTimeout(() => openVeiculo(v.id), 120); };
    addItem("Veículos", v.nome, [
      { tier: T1, label: "Nome",        valor: v.nome },
      { tier: T2, label: "Placa",       valor: v.placa },
      { tier: T2, label: "Modelo",      valor: `${v.marca} ${v.modelo}`.trim() },
      { tier: T2, label: "Tipo",        valor: v.tipo },
      { tier: T2, label: "Situação",    valor: v.situacao },
      { tier: T2, label: "Patrimônio",  valor: v.patrimonio },
      { tier: T2, label: "Motorista",   valor: v.motorista },
      { tier: T3, label: "Nº Série/Chassi", valor: interno ? v.chassi : "" },
      { tier: T3, label: "RENAVAM",     valor: interno ? v.renavam : "" },
      { tier: T3, label: "Localização", valor: v.localizacao },
      { tier: T3, label: "Observações", valor: v.obs },
    ], ir);
  });

  sistemas.forEach(s => {
    const ir = () => { navigateTo("sistemas"); setTimeout(() => openSistema(s.id), 120); };
    addItem("Sistemas", s.nome, [
      { tier: T1, label: "Nome",        valor: s.nome },
      { tier: T1, label: "Nome completo", valor: s.nome_completo },
      { tier: T2, label: "Órgão",       valor: s.orgao },
      { tier: T2, label: "Acesso",      valor: s.acesso },
      { tier: T3, label: "Descrição",   valor: s.descricao },
      { tier: T3, label: "URL",         valor: s.url },
    ], ir);
  });

  servicos.forEach(s => {
    const ir = () => { navigateTo("servicos"); setTimeout(() => openServico(s.id), 120); };
    const docsCampos = comoLista(s.documentos).map(d => ({
      tier: T3,
      label: "Documento",
      valor: d && typeof d === "object" ? d.nome : d,
    }));
    addItem("Serviços", s.nome, [
      { tier: T1, label: "Nome",           valor: s.nome },
      { tier: T2, label: "Categoria",      valor: s.categoria },
      { tier: T2, label: "Público-alvo",   valor: s.publico },
      { tier: T3, label: "Descrição",      valor: s.descricao },
      { tier: T3, label: "Como solicitar", valor: s.como_solicitar },
      { tier: T3, label: "Prazo",          valor: s.prazo },
      { tier: T3, label: "Observações",    valor: s.obs },
      ...docsCampos,
    ], ir);
  });

  avisos.forEach(a => {
    const ir = () => { navigateTo("agenda"); setTimeout(() => openAviso(a.id), 120); };
    addItem("Avisos", a.titulo, [
      { tier: T1, label: "Título",    valor: a.titulo },
      { tier: T2, label: "Tipo",      valor: tipoAviso[a.tipo]?.label || a.tipo },
      { tier: T2, label: "Local",     valor: a.local },
      { tier: T3, label: "Descrição", valor: a.desc },
    ], ir);
  });

  agendaEventos.forEach(e => {
    const ir = () => { navigateTo("agenda"); setTimeout(() => openEvento(e.id), 120); };
    addItem("Agenda", e.titulo, [
      { tier: T1, label: "Título",    valor: e.titulo },
      { tier: T2, label: "Tipo",      valor: tipoEvento[e.tipo]?.label || e.tipo },
      { tier: T2, label: "Local",     valor: e.local },
      { tier: T2, label: "Data",      valor: formatDateBR(e.data) },
      { tier: T3, label: "Descrição", valor: e.desc },
    ], ir);
  });

  } catch (erro) {
    falha = erro;
    console.error('[Busca] Falha ao montar o indice global.', erro);
  } finally {
    globalSearchIndex = entries;
    // Se falhou antes de indexar qualquer item, deixa o proximo build tentar
    // de novo. Se ja ha itens, a busca continua util mesmo com uma colecao ruim.
    globalSearchIndexReady = entries.length > 0 || !falha;
    globalSearchIndexBuilding = false;
  }
}

/** Localiza a query no texto ignorando acentos, devolvendo os índices originais. */
function localizarTrechoSemAcento(texto, query) {
  const original = String(texto ?? "");
  const q = normalizarBusca(query);
  if (!q) return null;

  const direto = original.toLowerCase().indexOf(q);
  if (direto !== -1) return { inicio: direto, fim: direto + q.length };

  let normalizado = "";
  const mapa = [];
  for (let i = 0; i < original.length; i++) {
    const base = original[i]
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    for (const char of base) {
      normalizado += char;
      mapa.push(i);
    }
  }

  const idx = normalizado.indexOf(q);
  if (idx === -1) return null;

  return {
    inicio: mapa[idx],
    fim: mapa[idx + q.length - 1] + 1,
  };
}

/** Destaca a substring encontrada em negrito */
function highlightMatch(text, query) {
  const original = String(text ?? "");
  const trecho = localizarTrechoSemAcento(original, query);
  if (!trecho) return escapeHtml(original);
  return escapeHtml(original.slice(0, trecho.inicio))
    + `<mark>${escapeHtml(original.slice(trecho.inicio, trecho.fim))}</mark>`
    + escapeHtml(original.slice(trecho.fim));
}

/* Escape unico, definido em `js/core/utils.js` (carregado antes de db.js).
   Nao reimplemente aqui: a versao antiga nao escapava aspas e quebrava em null. */
function escapeHtml(str) {
  return window.SisUtils.escapeHtml(str);
}

/** Renderiza a lista de resultados no dropdown */
function renderGlobalResults(results, resultsBox, input) {
  const q = input.value.trim();

  if (results.length === 0) {
    resultsBox.innerHTML = `
      <div class="search-empty">
        <i class="ph-bold ph-magnifying-glass"></i>
        Nenhum resultado para "<strong>${escapeHtml(q)}</strong>"
      </div>`;
    resultsBox.classList.add("visible");
    return;
  }

  const shown   = results.slice(0, 10);
  const hasMore = results.length > 10;

  // Contexto: se o valor é o pròprio nome do item, não repete — mostra o label do campo
  function buildContexto(r) {
    const valorIgualNome = normalizarBusca(r.contextoValor) === normalizarBusca(r.itemNome);
    if (valorIgualNome) {
      // O match foi no próprio título — contexto fica vazio (nome já aparece acima)
      return "";
    }
    const labelHTML = `<span class="result-ctx-label">${escapeHtml(r.contextoLabel)}:</span>`;
    const valorHTML = highlightMatch(truncarContexto(r.contextoValor, q, 60), q);
    return `${labelHTML} ${valorHTML}`;
  }

  resultsBox.innerHTML = shown.map((r, i) => {
    const contexto = buildContexto(r);
    return `
      <div class="search-result-item search-result-item--enter" data-index="${i}" role="button" tabindex="0" style="--search-enter-delay:${Math.min(i, 5) * 26}ms">
        <div class="result-linha-1">
          <span class="result-modulo">${escapeHtml(r.modulo)}</span>
          <span class="result-item-nome">${highlightMatch(r.itemNome, q)}</span>
        </div>
        ${contexto ? `<div class="result-linha-2">${contexto}</div>` : ""}
      </div>
    `;
  }).join("") + (hasMore ? `
    <div class="search-more">+${results.length - 10} resultados — refine a busca</div>
  ` : "");

  resultsBox.querySelectorAll(".search-result-item").forEach((el, i) => {
    el.addEventListener("click", () => {
      shown[i].action();
      input.value = "";
      resultsBox.classList.remove("visible");
      resultsBox.innerHTML = "";
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.click();
      }
    });
  });

  resultsBox.classList.add("visible");
}

/**
 * Recorta o valor ao redor da query para mostrar contexto relevante.
 * Ex: "...assistência técnica e extensão rural..." ao buscar "extensão"
 */
function truncarContexto(texto, query, maxLen = 60) {
  const trecho = localizarTrechoSemAcento(texto, query);
  const idx = trecho ? trecho.inicio : -1;
  if (idx === -1) return texto.slice(0, maxLen) + (texto.length > maxLen ? "…" : "");

  const meio = Math.floor(maxLen / 2);
  const inicio = Math.max(0, idx - meio);
  const fim = Math.min(texto.length, inicio + maxLen);
  const trechoTexto = texto.slice(inicio, fim);

  return (inicio > 0 ? "…" : "") + trechoTexto + (fim < texto.length ? "…" : "");
}


/* ============================================================
   HELPERS — Overlay de detalhe
   ============================================================ */
const DETAIL_FOCUS_RETURN = new WeakMap();

const DETAIL_LABELS = {
  "func-detail-overlay": "Detalhes do funcionário",
  "manual-detail-overlay": "Detalhes do manual",
  "processo-detail-overlay": "Detalhes do processo",
  "arquivo-detail-overlay": "Detalhes do arquivo",
  "juridico-detail-overlay": "Informações jurídicas",
  "municipio-detail-overlay": "Informações do município",
  "orgaos-detail-overlay": "Órgãos externos",
  "veiculo-detail-overlay": "Detalhes do veículo",
  "sistema-detail-overlay": "Detalhes do sistema",
  "servico-detail-overlay": "Detalhes do serviço",
  "aviso-detail-overlay": "Detalhes do aviso",
  "evento-detail-overlay": "Detalhes do evento",
};

function openDetail(overlayId, opcoes = {}) {
  const overlay = document.getElementById(overlayId);
  if (!overlay) return;

  if (opcoes.link) {
    overlay.dataset.deepLink = opcoes.link;
    const panel = overlay.querySelector ? overlay.querySelector(".detail-panel") : null;
    if (panel) {
      let toolbar = panel.querySelector ? panel.querySelector(".detail-actions, .detail-pii-actions") : null;
      if (!toolbar) {
        toolbar = document.createElement("div");
        toolbar.className = "detail-actions";
        const content = panel.querySelector ? panel.querySelector('[id$="-detail-content"]') : null;
        if (content && content.parentNode === panel) panel.insertBefore(toolbar, content);
        else panel.appendChild(toolbar);
      } else {
        toolbar.classList.add("detail-actions--inline");
      }
      if (!toolbar.querySelector('[data-acao="copiar-link-detalhe"]')) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "detail-action-btn";
        btn.dataset.acao = "copiar-link-detalhe";
        btn.innerHTML = '<i class="ph-bold ph-clipboard-text"></i> Copiar link';
        if (toolbar.firstChild) toolbar.insertBefore(btn, toolbar.firstChild);
        else toolbar.appendChild(btn);
      }
    }
    const ehPrevia = typeof MODO_PREVIA !== "undefined" && MODO_PREVIA;
    if (!ehPrevia && typeof history !== "undefined" && history.replaceState && location.hash !== opcoes.link) {
      try {
        history.replaceState(null, "", opcoes.link);
      } catch {}
    }
  }

  const ativo = document.activeElement;
  if (ativo && ativo !== document.body && !overlay.contains(ativo)) {
    DETAIL_FOCUS_RETURN.set(overlay, ativo);
  }

  document.body.classList.add("detail-open");
  overlay.hidden = false;
  overlay.classList.remove("is-closing");

  requestAnimationFrame(() => {
    overlay.classList.add("open");
    document.body.style.overflow = "hidden"; // previne scroll do fundo
    const painel = overlay.querySelector(".detail-panel");
    if (painel) {
      if (!painel.hasAttribute("tabindex")) painel.setAttribute("tabindex", "-1");
      painel.focus({ preventScroll: true });
    }
  });
}

/**
 * Fecha o detail-panel apenas quando o gesto inteiro (pointerdown + pointerup)
 * acontece no backdrop. Arrastar selecao de dentro do painel e soltar fora
 * nao deve fechar o detalhe.
 */
function bindDetailBackdropClose(overlayId, fecharFn = () => closeDetail(overlayId)) {
  const overlay = document.getElementById(overlayId);
  if (!overlay) return;

  let pointerDownNoBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pointerDownNoBackdrop = event.target === overlay;
  });
  overlay.addEventListener("pointerup", (event) => {
    const fecharAgora = pointerDownNoBackdrop && event.target === overlay;
    pointerDownNoBackdrop = false;
    if (fecharAgora) fecharFn();
  });
  overlay.addEventListener("pointercancel", () => {
    pointerDownNoBackdrop = false;
  });
}

function resetDetailPanels(overlayId) {
  const panelMap = {
    "processo-detail-overlay": ["manual-filho-panel"],
    "sistema-detail-overlay": ["sistema-filho-panel", "sistema-neto-panel"],
    "servico-detail-overlay": ["servico-filho-panel", "servico-neto-panel"],
  };

  (panelMap[overlayId] || []).forEach((panelId) => {
    const panel = document.getElementById(panelId);
    if (panel) panel.remove();
  });
}

const DETAIL_CLOSE_TRANSITION_MS = 200;

function getInstagramWidgetHTML() {
  return `
    <div class="side-widget dash-instagram-widget" data-widget="instagram" data-open="true">
      <div class="side-widget-header">
        <button class="widget-toggle-btn" data-target="instagram" aria-expanded="true">
          <i class="ph-bold ph-instagram-logo"></i>
          <span>Instagram</span>
          <i class="ph-bold ph-caret-down widget-chevron"></i>
        </button>
        <a href="https://instagram.com/smader_luziania" target="_blank" rel="noopener" class="ig-follow-btn">
          <i class="ph-bold ph-arrow-square-out"></i> Ver perfil
        </a>
      </div>
      <div class="side-widget-body" id="body-instagram">
        <div class="ig-grid" id="ig-grid"></div>
      </div>
    </div>
  `;
}

function renderDashboardInstagramWidget() {
  const belowSlot = document.getElementById('instagram-below-slot');
  const sidebarSlot = document.getElementById('instagram-sidebar-slot');
  if (!belowSlot || !sidebarSlot) return;

  belowSlot.innerHTML = '';
  sidebarSlot.innerHTML = '';

  const config = DB.getLayoutConfig ? DB.getLayoutConfig() : {};
  const targetSlot = config.instagramPosition === 'sidebar' ? sidebarSlot : belowSlot;
  targetSlot.innerHTML = getInstagramWidgetHTML();
}

function closeDetail(overlayId) {
  const overlay = document.getElementById(overlayId);
  if (!overlay) return;
  if (overlay.classList.contains("is-closing")) return;

  const panelMap = {
    "processo-detail-overlay": ["manual-filho-panel"],
    "sistema-detail-overlay": ["sistema-filho-panel", "sistema-neto-panel"],
    "servico-detail-overlay": ["servico-filho-panel", "servico-neto-panel"],
  };

  (panelMap[overlayId] || []).forEach((panelId) => {
    const panel = document.getElementById(panelId);
    if (panel) panel.classList.remove("open");
  });

  const returnFocus = DETAIL_FOCUS_RETURN.get(overlay);
  overlay.classList.add("is-closing");

  window.setTimeout(() => {
    overlay.hidden = true;
    resetDetailPanels(overlayId);
    document.body.style.overflow = "";

    if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === "function") {
      returnFocus.focus({ preventScroll: true });
    }
    DETAIL_FOCUS_RETURN.delete(overlay);
    if (ultimoDetalhe?.overlayId === overlayId) ultimoDetalhe = null;
    if (!document.querySelector(".detail-overlay.open")) document.body.classList.remove("detail-open");
    if (typeof rotaDoHash === "function" && rotaDoHash().recurso && typeof history !== "undefined" && history.replaceState) {
      try {
        history.replaceState(null, "", "#/" + (paginaAtiva || "dashboard"));
      } catch {}
    }

    requestAnimationFrame(() => {
      overlay.classList.remove("open", "is-closing");
    });
  }, DETAIL_CLOSE_TRANSITION_MS);
}

const CHILD_PANEL_TRANSITION_MS = 280;

function animateChildPanelSwap(panel, renderFn) {
  if (!panel) return;

  if (!panel.classList.contains('open')) {
    renderFn();
    requestAnimationFrame(() => panel.classList.add('open'));
    return;
  }

  panel.classList.remove('open');
  setTimeout(() => {
    renderFn();
    requestAnimationFrame(() => panel.classList.add('open'));
  }, CHILD_PANEL_TRANSITION_MS);
}

function closeChildPanel(panelId, nestedPanelIds = []) {
  const panel = document.getElementById(panelId);
  if (!panel) return;

  // Posicao do pai guardada em openNestedPanel (o filho e absoluto dentro
  // de um pai rolavel, entao sobe junto com o scroll do pai).
  const pai = document.getElementById(panel.dataset.paiPanel || '');
  const paiScroll = panel.dataset.paiScroll;

  nestedPanelIds.forEach((nestedId) => {
    const nested = document.getElementById(nestedId);
    if (nested) nested.remove();
  });

  panel.classList.remove('open');
  setTimeout(() => {
    if (panel.isConnected) panel.remove();
    if (pai && paiScroll !== undefined) pai.scrollTop = Number(paiScroll);
  }, CHILD_PANEL_TRANSITION_MS);
}

function ensureChildPanel(parentPanelId, panelId, className = 'manual-filho-panel') {
  let panel = document.getElementById(panelId);
  if (panel) return panel;

  const parent = document.getElementById(parentPanelId);
  if (!parent) return null;

  panel = document.createElement('div');
  panel.id = panelId;
  panel.className = className;
  parent.appendChild(panel);
  return panel;
}

function openNestedPanel({ parentPanelId, panelId, renderFn, className = 'manual-filho-panel' }) {
  const panel = ensureChildPanel(parentPanelId, panelId, className);
  if (!panel) return null;

  // O filho e `position: absolute` dentro de um pai rolavel: se o pai estiver
  // rolado, o filho sobe junto e o conteudo do pai reaparece por baixo dele.
  // Guardar a posicao e voltar ao topo mantem o filho cobrindo o painel
  // inteiro; closeChildPanel devolve a posicao ao fechar.
  const pai = document.getElementById(parentPanelId);
  if (pai) {
    if (panel.dataset.paiPanel === undefined) {
      panel.dataset.paiPanel = parentPanelId;
      panel.dataset.paiScroll = String(pai.scrollTop);
    }
    pai.scrollTop = 0;
  }

  animateChildPanelSwap(panel, () => renderFn(panel));
  return panel;
}

function closeNestedPanel({ panelId, nestedPanelIds = [] }) {
  closeChildPanel(panelId, nestedPanelIds);
}

// Fechar qualquer detalhe com Escape
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;

  document.querySelectorAll(".detail-overlay.open").forEach((overlay) => {
    closeDetail(overlay.id);
  });
  document.body.style.overflow = "";
});

// Mantém o Tab dentro do painel de detalhe aberto
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;

  const overlay = document.querySelector(".detail-overlay.open");
  if (!overlay) return;

  const painel = overlay.querySelector(".detail-panel") || overlay;
  const focaveis = Array.from(overlay.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  ));
  if (!focaveis.length) {
    e.preventDefault();
    painel.focus({ preventScroll: true });
    return;
  }

  const primeiro = focaveis[0];
  const ultimo = focaveis[focaveis.length - 1];

  if (!overlay.contains(document.activeElement)) {
    e.preventDefault();
    primeiro.focus();
    return;
  }

  if (e.shiftKey && (document.activeElement === primeiro || document.activeElement === painel)) {
    e.preventDefault();
    ultimo.focus();
  } else if (!e.shiftKey && document.activeElement === ultimo) {
    e.preventDefault();
    primeiro.focus();
  }
});


/* ============================================================
   MÓDULO: INFORMAÇÕES
   Três seções: Secretaria · Município/Prefeitura · Órgãos Externos
   ============================================================ */
function initInformacoes() {
  renderJuridico(infoJuridico);
  renderMunicipio(infoMunicipio);
  renderOrgaos(infoOrgaos);

  // Fechar overlays
  [
    ["juridico-detail-close",  "juridico-detail-overlay"],
    ["municipio-detail-close", "municipio-detail-overlay"],
    ["orgaos-detail-close",    "orgaos-detail-overlay"],
  ].forEach(([btnId, overlayId]) => {
    document.getElementById(btnId).addEventListener("click", closeDetail.bind(null, overlayId));
    bindDetailBackdropClose(overlayId);
  });

  // Busca global que filtra as três seções simultaneamente
  const input = restoreModuleSearchInput("informacoes", "info-search");
  if (input) {
    applyInformacoesSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("informacoes", e.target.value);
      applyInformacoesSearch(e.target.value);
    });
  }
}

function applyInformacoesSearch(query = getModuleSearchValue("informacoes")) {
  const q = String(query || "").toLowerCase().trim();
  const matchItem = item =>
    textoInclui(item.titulo, q) ||
    textoInclui(item.tag, q) ||
    textoInclui(item.nome_completo, q) ||
    (Array.isArray(item.campos) && item.campos.some(c =>
      textoInclui(c && c.label, q) || textoInclui(c && c.valor, q)
    ));

  renderJuridico(q ? infoJuridico.filter(matchItem) : infoJuridico);
  renderMunicipio(q ? infoMunicipio.filter(matchItem) : infoMunicipio);
  renderOrgaos(q ? infoOrgaos.filter(matchItem) : infoOrgaos);
}

/* ---------- helpers compartilhados ---------- */

/** Monta o HTML de uma grade de campos (label + valor) */
function camposGridHTML(campos) {
  return (campos || []).map(c => {
    const isFullWidth = !!(c && (c.full_width || c.fullWidth || c.linha_inteira || c.texto_longo || c.bloco_texto));
    const fullWidthStyle = isFullWidth ? ' style="grid-column:1/-1"' : "";
    const spanStyle = isFullWidth ? ' style="white-space:pre-wrap"' : "";
    const labelHTML = c?.label ? `<label>${escapeHtml(c.label)}</label>` : "";
    return `
      <div class="detail-info-item"${fullWidthStyle}>
        ${labelHTML}
        <span${spanStyle}>${htmlComLinks(c?.valor)}</span>
      </div>
    `;
  }).join("");
}

/** Abre um overlay genérico de informações (campos simples) */
function openInfoCard({ overlayId, contentId, item, badgeLabel }) {
  document.getElementById(contentId).innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb,${escapeAttr(item.cor)} 12%,transparent);color:${escapeAttr(item.cor)}">
      <i class="ph-bold ${escapeAttr(item.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(item.titulo)}</div>
    ${item.nome_completo ? `<div class="detail-role">${escapeHtml(item.nome_completo)}</div>` : ""}
    <span class="detail-badge">${escapeHtml(badgeLabel)}</span>
    ${item.atribuicao ? `
      <hr class="detail-divider">
      <p class="detail-section-title">Atribuição / O que fazem</p>
      <p class="detail-desc">${escapeHtml(item.atribuicao)}</p>` : ""}
    <hr class="detail-divider">
    <div class="detail-info-grid">${camposGridHTML(item.campos)}</div>
  `;
  openDetail(overlayId, { link: "#/informacoes" });
}

/* ---------- SEÇÃO 1 — Secretaria ---------- */

function renderJuridico(lista = infoJuridico) {
  const container = document.getElementById("juridico-list");
  if (!container) return;
  if (lista.length === 0) { container.innerHTML = `<p class="modulo-vazio">Nenhum resultado.</p>`; return; }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(item => `
    <div class="list-card" data-reflow-id="juridico-${escapeAttr(item.id)}" data-acao="abrir-juridico" data-id="${escapeAttr(item.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="background:color-mix(in srgb,${escapeAttr(item.cor)} 12%,transparent);color:${escapeAttr(item.cor)}">
          <i class="ph-bold ${escapeAttr(item.icone)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(item.titulo)}</div>
          <div class="list-card-sub">${(item.campos || []).length} informações</div>
        </div>
      </div>
      <span class="list-card-tag">Secretaria</span>
    </div>
  `).join("");
  });
}

function openJuridico(id) {
  const item = findPublishedById(infoJuridico, id);
  if (!item) return;
  openInfoCard({ overlayId: "juridico-detail-overlay", contentId: "juridico-detail-content", item, badgeLabel: item.badge || item.tag || "SMADER" });
}

/* ---------- SEÇÃO 2 — Município e Prefeitura ---------- */

function renderMunicipio(lista = infoMunicipio) {
  const container = document.getElementById("municipio-list");
  if (!container) return;
  if (lista.length === 0) { container.innerHTML = `<p class="modulo-vazio">Nenhum resultado.</p>`; return; }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(item => `
    <div class="list-card" data-reflow-id="municipio-${escapeAttr(item.id)}" data-acao="abrir-municipio" data-id="${escapeAttr(item.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="background:color-mix(in srgb,${escapeAttr(item.cor)} 12%,transparent);color:${escapeAttr(item.cor)}">
          <i class="ph-bold ${escapeAttr(item.icone)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(item.titulo)}</div>
          <div class="list-card-sub">${(item.campos || []).length} informações</div>
        </div>
      </div>
      <span class="list-card-tag">${escapeHtml(item.tag)}</span>
    </div>
  `).join("");
  });
}

function openMunicipio(id) {
  const item = findPublishedById(infoMunicipio, id);
  if (!item) return;
  openInfoCard({ overlayId: "municipio-detail-overlay", contentId: "municipio-detail-content", item, badgeLabel: item.badge || item.tag || "Município" });
}

/* ---------- SEÇÃO 3 — Órgãos Externos ---------- */

function renderOrgaos(lista = infoOrgaos) {
  const container = document.getElementById("orgaos-list");
  if (!container) return;
  if (lista.length === 0) { container.innerHTML = `<p class="modulo-vazio">Nenhum resultado.</p>`; return; }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(item => `
    <div class="list-card" data-reflow-id="orgao-${escapeAttr(item.id)}" data-acao="abrir-orgao" data-id="${escapeAttr(item.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="background:color-mix(in srgb,${escapeAttr(item.cor)} 12%,transparent);color:${escapeAttr(item.cor)}">
          <i class="ph-bold ${escapeAttr(item.icone)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(item.titulo)}</div>
          <div class="list-card-sub">${escapeHtml(item.nome_completo)}</div>
        </div>
      </div>
      <span class="list-card-tag">Externo</span>
    </div>
  `).join("");
  });
}

function openOrgao(id) {
  const item = findPublishedById(infoOrgaos, id);
  if (!item) return;
  openInfoCard({ overlayId: "orgaos-detail-overlay", contentId: "orgaos-detail-content", item, badgeLabel: item.badge || "Órgão Externo" });
}

/* ============================================================
   MÓDULO: VEÍCULOS
   Frota e patrimônio oficial da secretaria
   ============================================================ */
function initVeiculos() {
  renderVeiculos(veiculos);

  document.getElementById("veiculo-detail-close").addEventListener("click", closeDetail.bind(null, "veiculo-detail-overlay"));
  bindDetailBackdropClose("veiculo-detail-overlay");

  const input = restoreModuleSearchInput("veiculos", "veiculos-search");
  if (input) {
    applyVeiculosSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("veiculos", e.target.value);
      applyVeiculosSearch(e.target.value);
    });
  }
}

function applyVeiculosSearch(query = getModuleSearchValue("veiculos")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? veiculos.filter(v =>
        textoInclui(v.nome, q) ||
        textoInclui(v.marca, q) ||
        textoInclui(v.modelo, q) ||
        textoInclui(v.placa, q) ||
        textoInclui(v.tipo, q) ||
        textoInclui(v.situacao, q)
      )
    : veiculos;
  renderVeiculos(filtrados);
}

/** Renderiza cards de veículos */
function renderVeiculos(lista = veiculos) {
  const container = document.getElementById("veiculos-list");
  if (!container) return;
  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum veículo encontrado.</p>`;
    return;
  }

  const situacaoBadge = (s) => s === "Em operação"
    ? `<span class="list-card-tag" style="background:#e6f4ea;color:#2d6a4f">${escapeHtml(s)}</span>`
    : `<span class="list-card-tag" style="background:#fff3e0;color:#7a4f00">${escapeHtml(s)}</span>`;

  animateGridReflow(container, () => {
  container.innerHTML = lista.map(v => `
    <div class="list-card" data-reflow-id="veiculo-${escapeAttr(v.id)}" data-acao="abrir-veiculo" data-id="${escapeAttr(v.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="background:color-mix(in srgb, ${escapeAttr(v.cor)} 12%, transparent);color:${escapeAttr(v.cor)}">
          <i class="ph-bold ${escapeAttr(v.icone)}"></i>
        </div>
        <div>
          <div class="list-card-title">${escapeHtml(v.nome)}</div>
          <div class="list-card-sub">${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} · ${escapeHtml(v.ano)}</div>
        </div>
      </div>
      ${situacaoBadge(v.situacao)}
    </div>
  `).join("");
  });
}

/** Abre detalhe de um veículos */
function openVeiculo(id) {
  const v = getPublishedVeiculoById(id);
  if (!v) return;

  const interno = acessoInternoAtivo();
  ultimoDetalhe = { tipo: "veiculo", id: Number(id), overlayId: "veiculo-detail-overlay" };
  const chassiVisivel = interno ? (piiRevelado ? v.chassi : mascararPii("chassi", v.chassi)) : "";
  const renavamVisivel = interno ? (piiRevelado ? v.renavam : mascararPii("renavam", v.renavam)) : "";

  const situacaoStyle = v.situacao === "Em operação"
    ? "background:#e6f4ea;color:#2d6a4f"
    : "background:#fff3e0;color:#7a4f00";

  // Motoristas: IDs vinculados ou string legada
  let motoristasHTML = '';
  if (Array.isArray(v.motorista_ids) && v.motorista_ids.length) {
    const itens = v.motorista_ids.map(mid => {
      const f = getPublishedFuncionarioById(mid);
      return f
        ? `<span style="display:flex;align-items:center;gap:6px"><i class="ph-bold ph-user"></i>${escapeHtml(f.nome)} <small style="color:var(--text-muted)">${escapeHtml(f.cargo)}</small></span>`
        : '';
    }).filter(Boolean).join('');
    motoristasHTML = itens || '—';
  } else {
    motoristasHTML = escapeHtml(v.motorista || '—');
  }

  // Arquivos vinculados
  const tipoIcone = {
    PDF: "ph-file-pdf",
    XLSX: "ph-file-xls",
    DOCX: "ph-file-doc",
    PNG: "ph-file-image",
    JPG: "ph-file-image",
    JPEG: "ph-file-image",
    "JPG/JPEG": "ph-file-image",
    ZIP: "ph-file-zip",
    RAR: "ph-file-zip"
  };
  const arquivosLinks = (v.arquivo_ids || []).map(aid => {
    const a = getPublishedArquivoById(aid);
    if (!a) return '';
    const icone = tipoIcone[a.tipo] || "ph-file";
    const linkMeta = getArquivoLinkMeta(a);
    if (linkMeta.isDownload) {
      return `<a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="veiculo-arquivo-link">
        <i class="ph-bold ${escapeAttr(icone)}"></i>${escapeHtml(a.nome)}
        <i class="ph-bold ph-download-simple" style="font-size:.7rem;opacity:.6;margin-left:auto"></i>
      </a>`;
    } else if (linkMeta.isExternal) {
      return `<a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="veiculo-arquivo-link">
        <i class="ph-bold ${escapeAttr(icone)}"></i>${escapeHtml(a.nome)}
        <i class="ph-bold ph-arrow-square-out" style="font-size:.7rem;opacity:.6;margin-left:auto"></i>
      </a>`;
    }
    return `<span class="veiculo-arquivo-link veiculo-arquivo-indisponivel">
      <i class="ph-bold ${escapeAttr(icone)}"></i>${escapeHtml(a.nome)}
    </span>`;
  }).filter(Boolean);

  document.getElementById("veiculo-detail-content").innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb, ${escapeAttr(v.cor)} 12%, transparent);color:${escapeAttr(v.cor)};font-size:2rem">
      <i class="ph-bold ${escapeAttr(v.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(v.nome)}</div>
    <div class="detail-role">${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} · ${escapeHtml(v.ano)}</div>
    <span class="detail-badge" style="${situacaoStyle}">${escapeHtml(v.situacao)}</span>
    ${interno ? piiToggleHTML() : ""}
    <hr class="detail-divider">
    <p class="detail-section-title">Identificação do veículo</p>
    <div class="detail-info-grid">
      <div class="detail-info-item"><label>Placa</label><span>${escapeHtml(v.placa)}</span></div>
      <div class="detail-info-item"><label>Nº Patrimônio</label><span>${escapeHtml(v.patrimonio)}</span></div>
      <div class="detail-info-item"><label>Nº Série/Chassi</label><span style="font-size:.78rem">${escapeHtml(chassiVisivel)}</span></div>
      <div class="detail-info-item"><label>RENAVAM</label><span>${escapeHtml(renavamVisivel)}</span></div>
      <div class="detail-info-item"><label>Cor</label><span>${escapeHtml(v.cor_veiculo)}</span></div>
      <div class="detail-info-item"><label>Combustível</label><span>${escapeHtml(v.combustivel)}</span></div>
    </div>
    <hr class="detail-divider">
    <p class="detail-section-title">Operação</p>
    <div class="detail-info-grid">
      <div class="detail-info-item" style="grid-column:1/-1">
        <label>Motorista(s) habilitado(s)</label>
        <div style="display:flex;flex-direction:column;gap:4px;margin-top:2px">${motoristasHTML}</div>
      </div>
      <div class="detail-info-item" style="grid-column:1/-1"><label>Localização atual</label><span>${escapeHtml(v.localizacao)}</span></div>
    </div>
    ${arquivosLinks.length ? `
    <hr class="detail-divider">
    <p class="detail-section-title">Documentos do veículos</p>
    <div class="veiculo-arquivos-list">${arquivosLinks.join('')}</div>` : ''}
    <hr class="detail-divider">
    <div class="obs-box">${escapeHtml(v.obs)}</div>
  `;
  if (!interno) {
    document.querySelectorAll("#veiculo-detail-content .detail-info-item").forEach((item) => {
      const label = item.querySelector("label")?.textContent || "";
      if (label.includes("Chassi") || label.includes("RENAVAM")) item.remove();
    });
  }
  openDetail("veiculo-detail-overlay", { link: `#/veiculos/${encodeURIComponent(v.id)}` });
}


/* ============================================================
   MÓDULO: SISTEMAS
   Links e informações dos sistemas externos utilizados
   ============================================================ */
function initSistemas() {
  renderSistemas(sistemas);

  const closeSistema = () => {
    const filho = document.getElementById('sistema-filho-panel');
    if (filho) filho.remove();
    closeDetail("sistema-detail-overlay");
  };
  document.getElementById("sistema-detail-close").addEventListener("click", closeSistema);
  bindDetailBackdropClose("sistema-detail-overlay", closeSistema);

  const input = restoreModuleSearchInput("sistemas", "sistemas-search");
  if (input) {
    applySistemasSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("sistemas", e.target.value);
      applySistemasSearch(e.target.value);
    });
  }
}

function applySistemasSearch(query = getModuleSearchValue("sistemas")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? sistemas.filter(s =>
        textoInclui(s.nome, q) ||
        textoInclui(s.nome_completo, q) ||
        textoInclui(s.descricao, q) ||
        textoInclui(s.orgao, q)
      )
    : sistemas;
  renderSistemas(filtrados);
}

function renderSistemas(lista = sistemas) {
  const container = document.getElementById("sistemas-list");
  if (!container) return;
  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum sistema encontrado.</p>`;
    return;
  }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(s => `
    <div class="sistema-card list-card" data-reflow-id="sistema-${escapeAttr(s.id)}" data-acao="abrir-sistema" data-id="${escapeAttr(s.id)}">
      <div class="list-card-header">
        <div class="list-card-avatar icon-avatar" style="color:${escapeAttr(s.cor)}">
          <i class="ph-bold ${escapeAttr(s.icone)}"></i>
        </div>
        <div style="flex:1">
          <div class="list-card-title">${escapeHtml(s.nome)}</div>
          <div class="list-card-sub">${escapeHtml(s.nome_completo)}</div>
        </div>
      </div>
      <p class="sistema-desc">${escapeHtml(s.descricao)}</p>
      <div class="sistema-footer">
        <span class="list-card-tag">${escapeHtml(s.orgao)}</span>
        <a href="${escapeAttr(urlSegura(s.url))}" target="_blank" rel="noopener" class="sistema-btn" data-acao="ignorar">
          <i class="ph-bold ph-arrow-square-out"></i> Acessar
        </a>
      </div>
    </div>
  `).join("");
  });
}

function openSistema(id) {
  const s = getPublishedSistemaById(id);
  if (!s) return;

  // Limpa filho residual de sessão anterior
  const filhoAnterior = document.getElementById('sistema-filho-panel');
  if (filhoAnterior) filhoAnterior.remove();
  const netoAnterior = document.getElementById('sistema-neto-panel');
  if (netoAnterior) netoAnterior.remove();

  // Chips de manuais vinculados
  const manuaisChips = (s.manuais_ids || []).map(mid => {
    const m = getPublishedManualById(mid);
    if (!m) return '';
    return `<button class="etapa-manual-chip" data-acao="abrir-sistema-filho" data-tipo="manual" data-id="${escapeAttr(m.id)}">
      <i class="ph-bold ph-book-open"></i>${escapeHtml(m.titulo)}
      <i class="ph-bold ph-arrow-right" style="font-size:.65rem;opacity:.6"></i>
    </button>`;
  }).filter(Boolean).join('');

  // Chips de processos vinculados
  const processosChips = (s.processos_ids || []).map(pid => {
    const p = getPublishedProcessoById(pid);
    if (!p) return '';
    return `<button class="etapa-manual-chip" style="background:color-mix(in srgb,#7a5c3d 10%,transparent);color:#7a5c3d;border-color:color-mix(in srgb,#7a5c3d 25%,transparent)" data-acao="abrir-sistema-filho" data-tipo="processo" data-id="${escapeAttr(p.id)}">
      <i class="ph-bold ph-flow-arrow"></i>${escapeHtml(p.titulo)}
      <i class="ph-bold ph-arrow-right" style="font-size:.65rem;opacity:.6"></i>
    </button>`;
  }).filter(Boolean).join('');

  const linksSection = (manuaisChips || processosChips) ? `
    <hr class="detail-divider">
    <p class="detail-section-title">Links relacionados</p>
    ${manuaisChips ? `
      <p style="font-size:.7rem;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Manuais</p>
      <div class="etapa-manuais-row" style="margin-bottom:12px">${manuaisChips}</div>` : ''}
    ${processosChips ? `
      <p style="font-size:.7rem;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px">Processos</p>
      <div class="etapa-manuais-row">${processosChips}</div>` : ''}
  ` : '';

  document.getElementById("sistema-detail-content").innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb,${escapeAttr(s.cor)} 12%,transparent);color:${escapeAttr(s.cor)}">
      <i class="ph-bold ${escapeAttr(s.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(s.nome)}</div>
    <div class="detail-role">${escapeHtml(s.nome_completo)}</div>
    <span class="detail-badge">${escapeHtml(s.orgao)}</span>
    <hr class="detail-divider">
    <p class="detail-section-title">Descrição</p>
    <p class="detail-desc">${escapeHtml(s.descricao)}</p>
    <hr class="detail-divider">
    <p class="detail-section-title">Acesso</p>
    <p class="detail-desc" style="display:flex;align-items:flex-start;gap:6px">
      <i class="ph-bold ph-key" style="margin-top:2px;flex-shrink:0"></i>${escapeHtml(s.acesso)}
    </p>
    <a href="${escapeAttr(urlSegura(s.url))}" target="_blank" rel="noopener" class="sistema-btn" style="margin-top:14px;display:inline-flex">
      <i class="ph-bold ph-arrow-square-out"></i> Acessar sistema
    </a>
    ${linksSection}
  `;

  ultimoDetalhe = { tipo: "sistema", id: Number(id), overlayId: "sistema-detail-overlay" };
  openDetail("sistema-detail-overlay", { link: `#/sistemas/${encodeURIComponent(s.id)}` });
}

/** Abre painel filho (manual ou processo) dentro do detail do sistema */
function openSistemaFilho(tipo, id) {
  openNestedPanel({
    parentPanelId: 'sistema-detail-panel',
    panelId: 'sistema-filho-panel',
    renderFn: () => {
      if (tipo === 'manual') {
        const m = getPublishedManualById(id);
        if (m) renderSistemaFilhoManual(m, 'resumido', 0);
      } else {
        const p = getPublishedProcessoById(id);
        if (p) renderSistemaFilhoProcesso(p);
      }
    },
  });
}

function renderSistemaFilhoManual(m, modo, passoAtivo) {
  _renderManualEmPainel(m, modo, passoAtivo, {
    panelId:     'sistema-filho-panel',
    painel:      'sistema-filho',
    voltarLabel: 'Voltar ao sistema',
  });
}

function _renderProcessoEmPainel(p, cfg) {
  const painel = document.getElementById(cfg.panelId);
  if (!painel) return;

  const timeline = (p.etapas || []).map(e => {
    const chips = (e.manuais_ids || []).map(mid => {
      const m = getPublishedManualById(mid);
      if (!m) return '';
      return `<button class="etapa-manual-chip" data-acao="abrir-manual-contexto" data-contexto="${escapeAttr(cfg.contexto)}" data-id="${escapeAttr(m.id)}" data-processo-id="${escapeAttr(p.id)}" title="Ver manual">
        <i class="ph-bold ph-book-open"></i>${escapeHtml(m.titulo)}
        <i class="ph-bold ph-arrow-right" style="font-size:.65rem;opacity:.6"></i>
      </button>`;
    }).join('');

    return `
      <div class="timeline-item">
        <div class="timeline-left">
          <div class="timeline-dot"></div>
          <div class="timeline-line"></div>
        </div>
        <div class="timeline-content">
          <strong>${escapeHtml(e.titulo)}</strong>
          <p>${escapeHtml(e.descricao)}</p>
          ${chips ? `<div class="etapa-manuais-row">${chips}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  const scopeStart = cfg.wrapScope ? '<div class="manual-transition-scope">' : '';
  const scopeEnd = cfg.wrapScope ? '</div>' : '';

  painel.innerHTML = `
    ${scopeStart}
    <div class="manual-filho-header">
      <button class="manual-filho-back" data-acao="painel-voltar" data-painel="${escapeAttr(cfg.painel)}">
        <i class="ph-bold ph-arrow-left"></i> ${cfg.voltarLabel}
      </button>
      <button class="detail-close" style="position:static;width:32px;height:32px" data-acao="painel-fechar" data-detalhe="${escapeAttr(cfg.contexto)}">
        <i class="ph-bold ph-x"></i>
      </button>
    </div>
    <span class="detail-badge">${escapeHtml(p.categoria)}</span>
    <div class="detail-name" style="margin-top:10px;font-size:1.3rem">${escapeHtml(p.titulo)}</div>
    <hr class="detail-divider">
    <p class="detail-section-title">Fluxo do processo</p>
    <div class="timeline">${timeline}</div>
    ${scopeEnd}
  `;
}
function renderSistemaFilhoProcesso(p) {
  _renderProcessoEmPainel(p, {
    panelId: 'sistema-filho-panel',
    painel: 'sistema-filho',
    contexto: 'sistema',
    voltarLabel: 'Voltar ao sistema',
    wrapScope: false,
  });
}

/**
 * Abre manual no painel filho de sistema, a partir de um chip de etapa
 * dentro de um processo. Guarda o processo pai para o botão "Voltar".
 */
function abrirManualNoSistemaFilho(manualId, processoId) {
  const m = getPublishedManualById(manualId);
  if (!m) return;

  const filho = document.getElementById('sistema-filho-panel');
  if (!filho) return;

  openNestedPanel({
    parentPanelId: 'sistema-filho-panel',
    panelId: 'sistema-neto-panel',
    renderFn: () => renderSistemaNetoManual(m, 'resumido', processoId, 0),
  });
}

function fecharSistemaFilho() {
  closeNestedPanel({ panelId: 'sistema-filho-panel', nestedPanelIds: ['sistema-neto-panel'] });
}

function fecharSistemaCompleto() {
  closeDetail('sistema-detail-overlay');
}


/* ============================================================
   MÓDULO: SERVIÇOS
   Serviços prestados pela secretaria à população
   ============================================================ */

// Mapa de cores por categoria para os badges
const catCores = {
  "Trator":       { bg: "#e8f3ec", fg: "#2d6a4f" },
  "Arborização":  { bg: "#eaf3e8", fg: "#3d7a5e" },
  "Capacitação":  { bg: "#e8ecf3", fg: "#3d5c7a" },
  "Insumos":      { bg: "#f3f0e8", fg: "#7a6b3d" },
};

function initServicos() {
  renderServicos(servicos);
  const closeServicoDetail = () => closeDetail("servico-detail-overlay");

  // Fechar overlay
  document.getElementById("servico-detail-close")
    .addEventListener("click", closeServicoDetail);
  bindDetailBackdropClose("servico-detail-overlay", closeServicoDetail);

  const input = restoreModuleSearchInput("servicos", "servicos-search");
  if (input) {
    applyServicosSearch(input.value);
    input.addEventListener("input", (e) => {
      setModuleSearchValue("servicos", e.target.value);
      applyServicosSearch(e.target.value);
    });
  }
}

function applyServicosSearch(query = getModuleSearchValue("servicos")) {
  const q = String(query || "").toLowerCase().trim();
  const filtrados = q
    ? servicos.filter(s =>
        textoInclui(s.nome, q) ||
        textoInclui(s.categoria, q) ||
        textoInclui(s.descricao, q) ||
        textoInclui(s.publico, q)
      )
    : servicos;
  renderServicos(filtrados);
}

function renderServicos(lista = servicos) {
  const container = document.getElementById("servicos-list");
  if (!container) return;
  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum serviço encontrado.</p>`;
    return;
  }
  animateGridReflow(container, () => {
  container.innerHTML = lista.map(s => {
    const cat = catCores[s.categoria] || { bg: "var(--accent-light)", fg: "var(--accent)" };
    return `
      <div class="list-card servico-card" data-reflow-id="servico-${escapeAttr(s.id)}" data-acao="abrir-servico" data-id="${escapeAttr(s.id)}">
        <div class="list-card-header">
          <div class="list-card-avatar icon-avatar"
               style="background:color-mix(in srgb,${escapeAttr(s.cor)} 12%,transparent);color:${escapeAttr(s.cor)}">
            <i class="ph-bold ${escapeAttr(s.icone)}"></i>
          </div>
          <div>
            <div class="list-card-title">${escapeHtml(s.nome)}</div>
            <div class="list-card-sub">${escapeHtml(s.publico)}</div>
          </div>
        </div>
        <p class="servico-desc-preview">${escapeHtml(s.descricao)}</p>
        <span class="list-card-tag" style="background:${escapeAttr(cat.bg)};color:${escapeAttr(cat.fg)}">${escapeHtml(s.categoria)}</span>
      </div>
    `;
  }).join("");
  });
}

/** Abre o painel lateral com todos os detalhes do serviço */
function openServico(id) {
  const s = getPublishedServicoById(id);
  if (!s) return;

  const filhoAnterior = document.getElementById('servico-filho-panel');
  if (filhoAnterior) filhoAnterior.remove();
  const netoAnterior = document.getElementById('servico-neto-panel');
  if (netoAnterior) netoAnterior.remove();

  const cat  = catCores[s.categoria] || { bg: "var(--accent-light)", fg: "var(--accent)" };
  const docs = (s.documentos || []).map(d => {
    const isObj = typeof d === 'object' && d !== null;
    const nome = isObj ? d.nome : d;
    const arquivoId = isObj ? d.arquivo_id : null;

    if (arquivoId) {
      const arquivo = getPublishedArquivoById(arquivoId);
      if (arquivo) {
        const linkMeta = getArquivoLinkMeta(arquivo);
        if (linkMeta.href) return `<a href="${escapeAttr(urlSegura(linkMeta.href))}" ${linkMeta.attrs} class="doc-tag doc-tag-link" style="text-decoration:none">
          <i class="ph-bold ph-download-simple"></i>${escapeHtml(nome)}</a>`;
      }
    }

    return `<span class="doc-tag"><i class="ph-bold ph-file-text"></i>${escapeHtml(nome)}</span>`;
  }).join("");

  const processosChips = (s.processos_ids || []).map(pid => {
    const p = getPublishedProcessoById(pid);
    if (!p) return '';
    return `<button class="etapa-manual-chip" style="background:color-mix(in srgb,#7a5c3d 10%,transparent);color:#7a5c3d;border-color:color-mix(in srgb,#7a5c3d 25%,transparent)" data-acao="abrir-servico-filho" data-tipo="processo" data-id="${escapeAttr(p.id)}">
      <i class="ph-bold ph-flow-arrow"></i>${escapeHtml(p.titulo)}
      <i class="ph-bold ph-arrow-right" style="font-size:.65rem;opacity:.6"></i>
    </button>`;
  }).join("");

  document.getElementById("servico-detail-content").innerHTML = `
    <div class="detail-avatar-large"
         style="background:color-mix(in srgb,${escapeAttr(s.cor)} 12%,transparent);color:${escapeAttr(s.cor)};font-size:1.8rem">
      <i class="ph-bold ${escapeAttr(s.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(s.nome)}</div>
    <span class="detail-badge" style="background:${escapeAttr(cat.bg)};color:${escapeAttr(cat.fg)}">${escapeHtml(s.categoria)}</span>

    <div class="detail-actions detail-actions--inline">
      <button type="button" class="detail-action-btn" data-acao="copiar-whatsapp-servico" data-id="${escapeAttr(s.id)}">
        <i class="ph-bold ph-clipboard-text"></i> Copiar para WhatsApp
      </button>
    </div>

    <hr class="detail-divider">
    <p class="detail-section-title">Descrição do serviço</p>
    <p class="detail-desc">${escapeHtml(s.descricao)}</p>

    <hr class="detail-divider">
    <p class="detail-section-title">Público-alvo</p>
    <p class="detail-desc">${escapeHtml(s.publico)}</p>

    <hr class="detail-divider">
    <p class="detail-section-title">Como solicitar</p>
    <p class="detail-desc">${escapeHtml(s.como_solicitar)}</p>

    <hr class="detail-divider">
    <p class="detail-section-title">Documentos necessários</p>
    <div class="docs-list">${docs}</div>

    ${processosChips ? `
    <hr class="detail-divider">
    <p class="detail-section-title">Processos relacionados</p>
    <div class="etapa-manuais-row">${processosChips}</div>` : ''}

    <hr class="detail-divider">
    <p class="detail-section-title">Prazo estimado</p>
    <p class="detail-desc">${escapeHtml(s.prazo)}</p>

    <hr class="detail-divider">
    <div class="detail-ausencia">
      <strong><i class="ph-bold ph-note"></i> Observações</strong>
      <p>${escapeHtml(s.obs)}</p>
    </div>
  `;

  ultimoDetalhe = { tipo: "servico", id: Number(id), overlayId: "servico-detail-overlay" };
  openDetail("servico-detail-overlay", { link: `#/servicos/${encodeURIComponent(s.id)}` });
}

function openServicoFilho(tipo, id) {
  openNestedPanel({
    parentPanelId: 'servico-detail-panel',
    panelId: 'servico-filho-panel',
    renderFn: () => {
      if (tipo === 'processo') {
        const p = getPublishedProcessoById(id);
        if (p) renderServicoFilhoProcesso(p);
      } else {
        const m = getPublishedManualById(id);
        if (m) renderServicoFilhoManual(m, 'resumido', 0);
      }
    },
  });
}

function renderServicoFilhoProcesso(p) {
  _renderProcessoEmPainel(p, {
    panelId: 'servico-filho-panel',
    painel: 'servico-filho',
    contexto: 'servico',
    voltarLabel: 'Voltar ao servi\u00e7o',
    wrapScope: true,
  });
}

function renderServicoFilhoManual(m, modo, passoAtivo) {
  _renderManualEmPainel(m, modo, passoAtivo, {
    panelId:     'servico-filho-panel',
    painel:      'servico-filho',
    voltarLabel: 'Voltar ao servi\u00e7o',
  });
}

function abrirManualNoServicoFilho(manualId, processoId) {
  const m = getPublishedManualById(manualId);
  if (!m) return;

  const filho = document.getElementById('servico-filho-panel');
  if (!filho) return;

  openNestedPanel({
    parentPanelId: 'servico-filho-panel',
    panelId: 'servico-neto-panel',
    renderFn: () => renderServicoNetoManual(m, 'resumido', processoId, 0),
  });
}



/* ============================================================
   MOBILE — Hamburger menu
   ============================================================ */
function renderSistemaNetoManual(m, modo, processoId, passoAtivo = 0) {
  _renderManualEmPainel(m, modo, passoAtivo, {
    panelId:     'sistema-neto-panel',
    painel:      'sistema-neto',
    voltarLabel: 'Voltar ao processo',
    processoId,
  });
}

function fecharSistemaNetoFilho() {
  closeChildPanel('sistema-neto-panel');
}

function renderServicoNetoManual(m, modo, processoId, passoAtivo = 0) {
  _renderManualEmPainel(m, modo, passoAtivo, {
    panelId:     'servico-neto-panel',
    painel:      'servico-neto',
    voltarLabel: 'Voltar ao processo',
    processoId,
  });
}

function fecharServicoFilho() {
  closeNestedPanel({ panelId: 'servico-filho-panel', nestedPanelIds: ['servico-neto-panel'] });
}

function fecharServicoNetoFilho() {
  closeChildPanel('servico-neto-panel');
}

function fecharServicoCompleto() {
  closeDetail('servico-detail-overlay');
}

function eventoItemHTML(e, mostrarData = true) {
  const tipo  = tipoEvento[e.tipo] || tipoEvento.evento;
  const timing = getEventoTiming(e);
  const badgeDate = timing.dataBadge ? new Date(timing.dataBadge + "T00:00:00") : null;
  const isHoje = badgeDate ? badgeDate.toDateString() === new Date().toDateString() : false;
  const dia   = badgeDate ? String(badgeDate.getDate()).padStart(2, "0") : "--";
  const mes   = badgeDate ? MESES_PT[badgeDate.getMonth()].slice(0, 3) : "---";
  const duracao = e.tipo !== 'prazo' && e.data_fim
    ? ` <span class="evento-duracao">até ${new Date(e.data_fim+"T00:00:00").getDate()}/${MESES_PT[new Date(e.data_fim+"T00:00:00").getMonth()].slice(0,3)}</span>`
    : "";
  const horaMeta = e.tipo === 'prazo'
    ? (e.hora_fim ? `<span><i class="ph-bold ph-clock"></i> ${escapeHtml(e.hora_fim)}</span>` : "")
    : [e.hora, e.hora_fim].filter(Boolean).length
      ? `<span><i class="ph-bold ph-clock"></i> ${escapeHtml([e.hora, e.hora_fim].filter(Boolean).join(" - "))}</span>`
      : "";

  return `
    <div class="evento-item" data-acao="abrir-evento-agenda" data-id="${escapeAttr(e.id)}">
      ${mostrarData ? `
      <div class="evento-date-badge" style="color:${escapeAttr(tipo.cor)};background:color-mix(in srgb,${escapeAttr(tipo.cor)} 10%,transparent)">
        <span class="evento-dia">${escapeHtml(dia)}</span>
        <span class="evento-mes">${escapeHtml(mes)}</span>
      </div>` : ""}
      <div class="evento-body">
        <div class="evento-titulo">
          ${isHoje ? '<span class="evento-hoje-tag">Hoje</span>' : ""}
          ${escapeHtml(e.titulo)}${duracao}
        </div>
        <div class="evento-meta">
          <span style="color:${escapeAttr(tipo.cor)}"><i class="ph-bold ${escapeAttr(tipo.icone)}"></i> ${escapeHtml(tipo.label)}</span>
          <span><i class="ph-bold ph-map-pin"></i> ${escapeHtml(e.local)}</span>
          ${horaMeta}
        </div>
        ${e.desc ? `<p class="evento-desc">${escapeHtml(e.desc)}</p>` : ""}
      </div>
    </div>`;
}

function renderDashEventos() {
  const container = document.getElementById("dash-eventos-list");
  if (!container) return;

  const proximos = agendaEventos
    .filter(e => {
      const timing = getEventoTiming(e);
      return !!timing.fim && timing.fim >= new Date();
    })
    .sort((a, b) => getEventoTiming(a).sortDate - getEventoTiming(b).sortDate);

  const assinatura = JSON.stringify({
    minuto: new Date().toISOString().slice(0, 16),
    proximos,
  });

  renderSeMudou(container, assinatura, () => {
    if (proximos.length === 0) {
      container.innerHTML = `<p class="eventos-vazio">Nenhum evento próximo.</p>`;
      return;
    }
    container.innerHTML = proximos.map(e => eventoItemHTML(e)).join("");
  });
}

function renderCalendar() {
  const label = document.getElementById("cal-month-label");
  const grid  = document.getElementById("cal-grid");
  if (!label || !grid) return;

  const hoje = new Date();
  const assinatura = JSON.stringify({
    calYear,
    calMonth,
    hoje: hoje.toDateString(),
    agendaEventos,
  });

  renderSeMudou(grid, assinatura, () => {
  label.textContent = `${MESES_PT[calMonth]} ${calYear}`;

  const primeiroDia = new Date(calYear, calMonth, 1).getDay();
  const diasNoMes   = new Date(calYear, calMonth + 1, 0).getDate();

  const eventosPorDia = {};
  agendaEventos.forEach(e => {
    const timing = getEventoTiming(e);
    const inicio = timing.isPrazo ? timing.fim : timing.inicio;
    const fim = timing.fim;
    if (!inicio || !fim) return;

    for (let d = new Date(inicio); d <= fim; d.setDate(d.getDate() + 1)) {
      if (d.getFullYear() === calYear && d.getMonth() === calMonth) {
        const dia = d.getDate();
        if (!eventosPorDia[dia]) eventosPorDia[dia] = [];
        eventosPorDia[dia].push(e);
      }
    }
  });

  let html = DIAS_PT.map(d => `<span class="cal-dow">${d}</span>`).join("");
  for (let i = 0; i < primeiroDia; i++) html += `<span class="cal-cell empty"></span>`;

  for (let d = 1; d <= diasNoMes; d++) {
    const isHoje    = d === hoje.getDate() && calMonth === hoje.getMonth() && calYear === hoje.getFullYear();
    const evs       = eventosPorDia[d];
    const temEvento = !!evs;

    if (temEvento) {
      const indicadores = evs.map(e => {
        const cor = (tipoEvento[e.tipo] || tipoEvento.evento).cor;
        return `<span class="cal-marker" style="--mc:${cor}"></span>`;
      }).join("");
      const payload = JSON.stringify(evs.map(e => ({
        titulo: e.titulo,
        tipo: e.tipo,
        hora: e.hora || null,
        hora_fim: e.hora_fim || null,
        local: e.local || null,
        multi: !!e.data_fim && e.tipo !== 'prazo',
      })));
      html += `
        <span class="cal-cell has-event${isHoje ? " today" : ""}" data-eventos='${payload.replace(/'/g, "&#39;")}'>
          <span class="cal-day-num">${d}</span>
          <span class="cal-markers">${indicadores}</span>
        </span>`;
    } else {
      html += `<span class="cal-cell${isHoje ? " today" : ""}"><span class="cal-day-num">${d}</span></span>`;
    }
  }

  grid.innerHTML = html;
  initCalTooltip(grid);
  });
}

function initCalTooltip(grid) {
  const old = document.getElementById("cal-tooltip");
  if (old) old.remove();

  const tip = document.createElement("div");
  tip.id = "cal-tooltip";
  tip.className = "cal-tooltip";
  tip.hidden = true;
  document.body.appendChild(tip);

  grid.addEventListener("mouseenter", (e) => {
    const cell = e.target.closest(".cal-cell.has-event");
    if (!cell) return;

    const evs = JSON.parse(cell.dataset.eventos);
    tip.innerHTML = evs.map(ev => {
      const tipo = tipoEvento[ev.tipo] || tipoEvento.evento;
      const horas = [ev.hora, ev.hora_fim].filter(Boolean).map(h => `<span class="cal-tip-hora">${escapeHtml(h)}</span>`).join("");
      const multi = ev.multi ? `<span class="cal-tip-multi">Multi-dia</span>` : "";
      return `
        <div class="cal-tip-item">
          <span class="cal-tip-dot" style="background:${escapeAttr(tipo.cor)}"></span>
          <div class="cal-tip-info">
            <span class="cal-tip-titulo">${escapeHtml(ev.titulo)}</span>
            <span class="cal-tip-meta">
              <span class="cal-tip-tag" style="--ct:${escapeAttr(tipo.cor)}">${escapeHtml(tipo.label)}</span>
              ${horas}${multi}
              ${ev.local ? `· ${escapeHtml(ev.local)}` : ""}
            </span>
          </div>
        </div>`;
    }).join("");

    tip.hidden = false;
    positionTooltip(tip, cell);
  }, true);

  grid.addEventListener("mouseleave", (e) => {
    if (e.target.closest(".cal-cell.has-event")) tip.hidden = true;
  }, true);

  grid.addEventListener("mousemove", (e) => {
    const cell = e.target.closest(".cal-cell.has-event");
    if (cell && !tip.hidden) positionTooltip(tip, cell);
  }, true);
}

function initAgenda() {
  renderAvisos(avisos);
  renderAgendaEventos(agendaEventos);
  renderAgendaHistorico(agendaEventos);

  // Restaura estado do toggle do histórico
  _restoreAgendaHistoricoState();

  const agendaSearch = restoreModuleSearchInput("agenda", "agenda-search");
  if (agendaSearch) {
    applyAgendaSearch(agendaSearch.value);
    agendaSearch.addEventListener("input", (e) => {
      setModuleSearchValue("agenda", e.target.value);
      applyAgendaSearch(e.target.value);
    });
  }

  [
    ["aviso-detail-close", "aviso-detail-overlay"],
    ["evento-detail-close", "evento-detail-overlay"],
  ].forEach(([btnId, overlayId]) => {
    const btn = document.getElementById(btnId);
    const overlay = document.getElementById(overlayId);
    if (!btn || !overlay) return;

    btn.addEventListener("click", closeDetail.bind(null, overlayId));
    bindDetailBackdropClose(overlayId);
  });
}

const AGENDA_UI_STATE_KEY = "smader_agenda_ui_state_v1";

function _loadAgendaUIState() {
  try {
    const saved = localStorage.getItem(AGENDA_UI_STATE_KEY);
    if (!saved) return {};
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function _persistAgendaHistoricoState(aberto) {
  try {
    const state = _loadAgendaUIState();
    state.historicoAberto = aberto;
    localStorage.setItem(AGENDA_UI_STATE_KEY, JSON.stringify(state));
  } catch (error) {
    console.warn("[Agenda] Falha ao salvar estado do histórico:", error);
  }
}

function _restoreAgendaHistoricoState() {
  const state = _loadAgendaUIState();
  const aberto = state.historicoAberto === true;
  const wrap    = document.getElementById("historico-eventos-wrap");
  const chevron = document.getElementById("historico-chevron");
  const label   = document.getElementById("historico-toggle-label");

  if (!wrap) return;

  wrap.hidden = !aberto;
  if (chevron) chevron.style.transform = aberto ? "rotate(180deg)" : "";

  // Atualiza label com contagem — o container já foi preenchido por renderAgendaHistorico
  if (label) {
    const container = document.getElementById("agenda-historico-list");
    const total = container ? container.querySelectorAll(".agenda-card").length : 0;
    label.textContent = aberto ? `Ocultar (${total})` : `Mostrar (${total})`;
  }
}

function applyAgendaSearch(query = getModuleSearchValue("agenda")) {
  const q = String(query || "").toLowerCase().trim();

  const avisosFiltrados = q
    ? avisos.filter(a =>
        textoInclui(a.titulo, q) ||
        (a.desc || "").toLowerCase().includes(q) ||
        (a.local || "").toLowerCase().includes(q) ||
        (a.tipo || "").toLowerCase().includes(q)
      )
    : avisos;

  const eventosFiltrados = q
    ? agendaEventos.filter(ev =>
        textoInclui(ev.titulo, q) ||
        (ev.desc || "").toLowerCase().includes(q) ||
        (ev.local || "").toLowerCase().includes(q) ||
        (ev.tipo || "").toLowerCase().includes(q)
      )
    : agendaEventos;

  renderAvisos(avisosFiltrados);
  renderAgendaEventos(eventosFiltrados);
  renderAgendaHistorico(eventosFiltrados);
}

function renderAvisos(lista = avisos) {
  const container = document.getElementById("avisos-list");
  if (!container) return;

  if (lista.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum aviso encontrado.</p>`;
    return;
  }

  animateGridReflow(container, () => {
    container.innerHTML = lista.map(a => {
      const tipo = tipoAviso[a.tipo] || tipoAviso.aviso;
      return `
        <div class="agenda-card card" data-reflow-id="aviso-${escapeAttr(a.id)}" data-acao="abrir-aviso" data-id="${escapeAttr(a.id)}" style="cursor:pointer">
          <div class="agenda-card-header">
            <div class="agenda-date-badge" style="color:${escapeAttr(tipo.cor)};background:color-mix(in srgb,${escapeAttr(tipo.cor)} 10%,transparent)">
              <i class="ph-bold ${escapeAttr(tipo.icone)}"></i>
            </div>
            <div class="agenda-card-meta">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
                <span class="agenda-tag" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">
                  <i class="ph-bold ${escapeAttr(tipo.icone)}"></i> ${escapeHtml(tipo.label)}
                </span>
              </div>
              <strong class="agenda-card-titulo">${escapeHtml(a.titulo)}</strong>
            </div>
          </div>
          <div class="agenda-card-local">
            ${a.local ? `<i class="ph-bold ph-map-pin"></i>${escapeHtml(a.local)}` : `<i class="ph-bold ph-info"></i>Comunicado interno`}
          </div>
          ${a.desc ? `<p class="agenda-card-desc">${escapeHtml(a.desc)}</p>` : ""}
        </div>
      `;
    }).join("");
  }, ".agenda-card[data-reflow-id]");
}

function openAviso(id) {
  const a = getPublishedAvisoById(id);
  if (!a) return;

  const tipo = tipoAviso[a.tipo] || tipoAviso.aviso;

  document.getElementById("aviso-detail-content").innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">
      <i class="ph-bold ${escapeAttr(tipo.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(a.titulo)}</div>
    <span class="detail-badge" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">${escapeHtml(tipo.label)}</span>
    <hr class="detail-divider">
    <p class="detail-section-title">Local / contexto</p>
    <div class="detail-info-grid">
      <div class="detail-info-item" style="grid-column:1/-1">
        <label>Referência</label>
        <span>${escapeHtml(a.local || "Comunicado interno")}</span>
      </div>
    </div>
    ${a.desc ? `
      <hr class="detail-divider">
      <p class="detail-section-title">Descrição</p>
      <p class="detail-desc">${escapeHtml(a.desc)}</p>` : ""}
  `;

  ultimoDetalhe = { tipo: "aviso", id: Number(id), overlayId: "aviso-detail-overlay" };
  openDetail("aviso-detail-overlay", { link: `#/agenda/aviso/${encodeURIComponent(a.id)}` });
}

function renderAgendaEventos(lista) {
  const container = document.getElementById("agenda-eventos-list");
  if (!container) return;

  // Apenas eventos ativos ou futuros
  const ativos = lista.filter(e => !getEventoTiming(e).encerrado);

  if (ativos.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum evento ativo ou futuro encontrado.</p>`;
    return;
  }

  const sorted = [...ativos].sort((a, b) => getEventoTiming(a).sortDate - getEventoTiming(b).sortDate);

  animateGridReflow(container, () => {
    container.innerHTML = sorted.map(e => _agendaEventoCardHTML(e)).join("");
  }, ".agenda-card[data-reflow-id]");
}

/* Renderiza histórico (encerrados, do mais recente ao mais antigo) */
function renderAgendaHistorico(lista) {
  const container = document.getElementById("agenda-historico-list");
  if (!container) return;

  const encerrados = lista.filter(e => getEventoTiming(e).encerrado);

  if (encerrados.length === 0) {
    container.innerHTML = `<p class="modulo-vazio">Nenhum evento encerrado.</p>`;
    // Atualiza o contador no botão
    const label = document.getElementById("historico-toggle-label");
    if (label) label.textContent = "Mostrar (0)";
    return;
  }

  // Mais recente primeiro
  const sorted = [...encerrados].sort((a, b) => getEventoTiming(b).sortDate - getEventoTiming(a).sortDate);

  // Atualiza contador no botão toggle
  const label = document.getElementById("historico-toggle-label");
  if (label) {
    const wrap = document.getElementById("historico-eventos-wrap");
    const aberto = wrap && !wrap.hidden;
    label.textContent = aberto ? `Ocultar (${encerrados.length})` : `Mostrar (${encerrados.length})`;
  }

  animateGridReflow(container, () => {
    container.innerHTML = sorted.map(e => _agendaEventoCardHTML(e, true)).join("");
  }, ".agenda-card[data-reflow-id]");
}

/* Toggle de visibilidade do histórico */
function toggleHistorico() {
  const wrap     = document.getElementById("historico-eventos-wrap");
  const chevron  = document.getElementById("historico-chevron");
  const label    = document.getElementById("historico-toggle-label");
  if (!wrap) return;

  const abrindo = wrap.hidden;
  wrap.hidden = !abrindo;

  if (chevron) chevron.style.transform = abrindo ? "rotate(180deg)" : "";

  // Atualiza label com contagem
  const container = document.getElementById("agenda-historico-list");
  const total = container ? container.querySelectorAll(".agenda-card").length : 0;
  if (label) label.textContent = abrindo ? `Ocultar (${total})` : `Mostrar (${total})`;

  // Persiste o novo estado
  _persistAgendaHistoricoState(abrindo);
}

/* —— HTML compartilhado de card de evento (ativo ou histórico) —— */
function _agendaEventoCardHTML(e, isHistorico = false) {
  const tipo   = tipoEvento[e.tipo] || tipoEvento.evento;
  const timing = getEventoTiming(e);
  const baseDate = timing.dataBadge ? new Date(timing.dataBadge + "T00:00:00") : new Date();
  const dia  = String(baseDate.getDate()).padStart(2,"0");
  const mes  = MESES_PT[baseDate.getMonth()].slice(0,3);
  const periodoHTML = escapeHtml(formatEventoPeriodo(e));
  const horarioLinha = e.tipo === 'prazo'
    ? (e.hora_fim ? ` · <i class="ph-bold ph-clock"></i>${escapeHtml(e.hora_fim)}` : "")
    : [e.hora, e.hora_fim].filter(Boolean).length
      ? ` · <i class="ph-bold ph-clock"></i>${escapeHtml([e.hora, e.hora_fim].filter(Boolean).join(" - "))}`
      : "";

  return `
    <div class="agenda-card card${isHistorico ? " agenda-card--passado" : ""}" data-reflow-id="evento-${escapeAttr(e.id)}" data-acao="abrir-evento" data-id="${escapeAttr(e.id)}" style="cursor:pointer">
      <div class="agenda-card-header">
        <div class="agenda-date-badge" style="color:${isHistorico ? 'var(--text-muted)' : escapeAttr(tipo.cor)};background:color-mix(in srgb,${isHistorico ? '#8a9482' : escapeAttr(tipo.cor)} 10%,transparent)">
          <span class="evento-dia">${escapeHtml(dia)}</span>
          <span class="evento-mes">${escapeHtml(mes)}</span>
        </div>
        <div class="agenda-card-meta">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span class="agenda-tag" style="background:color-mix(in srgb,${isHistorico ? '#8a9482' : escapeAttr(tipo.cor)} 12%,transparent);color:${isHistorico ? 'var(--text-muted)' : escapeAttr(tipo.cor)}">
              <i class="ph-bold ${escapeAttr(tipo.icone)}"></i> ${escapeHtml(tipo.label)}
            </span>
            ${timing.emAndamento ? '<span class="evento-hoje-tag">Em andamento</span>' : ""}
            ${isHistorico ? '<span class="agenda-passado-tag">Encerrado</span>' : ""}
          </div>
          <strong class="agenda-card-titulo">${escapeHtml(e.titulo)}</strong>
        </div>
      </div>
      <div class="agenda-card-local">
        <i class="ph-bold ph-calendar-blank"></i>${periodoHTML}
        ${horarioLinha}
        ${e.local ? ` &nbsp;·&nbsp;<i class="ph-bold ph-map-pin"></i>${escapeHtml(e.local)}` : ""}
      </div>
      ${e.desc ? `<p class="agenda-card-desc">${escapeHtml(e.desc)}</p>` : ""}
    </div>
  `;
}

function openEvento(id) {
  const e = getPublishedEventoById(id);
  if (!e) return;

  const tipo  = tipoEvento[e.tipo] || tipoEvento.evento;
  const timing = getEventoTiming(e);
  const periodoLabel = escapeHtml(formatEventoPeriodo(e));

  const statusBadge = timing.emAndamento
    ? `<span class="detail-badge" style="background:#e8f5ee;color:#2d6a4f">Em andamento</span>`
    : timing.encerrado
      ? `<span class="detail-badge" style="background:var(--surface-2);color:var(--text-muted)">Encerrado</span>`
      : `<span class="detail-badge" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">${escapeHtml(tipo.label)}</span>`;

  document.getElementById("evento-detail-content").innerHTML = `
    <div class="detail-avatar-large" style="background:color-mix(in srgb,${escapeAttr(tipo.cor)} 12%,transparent);color:${escapeAttr(tipo.cor)}">
      <i class="ph-bold ${escapeAttr(tipo.icone)}"></i>
    </div>
    <div class="detail-name">${escapeHtml(e.titulo)}</div>
    ${statusBadge}
    <hr class="detail-divider">
    <p class="detail-section-title">Data e local</p>
    <div class="detail-info-grid">
      <div class="detail-info-item" style="grid-column:1/-1">
        <label>${timing.isPrazo ? 'Prazo final' : 'Período'}</label>
        <span>${periodoLabel}</span>
      </div>
      ${!timing.isPrazo && e.hora ? `<div class="detail-info-item"><label>Hora inicial</label><span>${escapeHtml(e.hora)}</span></div>` : ""}
      ${e.hora_fim ? `<div class="detail-info-item"><label>Hora final</label><span>${escapeHtml(e.hora_fim)}</span></div>` : ""}
      ${e.local ? `<div class="detail-info-item"><label>Local</label><span>${escapeHtml(e.local)}</span></div>` : ""}
    </div>
    ${e.desc ? `
      <hr class="detail-divider">
      <p class="detail-section-title">Descrição</p>
      <p class="detail-desc">${escapeHtml(e.desc)}</p>` : ""}
    <hr class="detail-divider">
    <div class="detail-actions detail-actions--inline">
      <button type="button" class="detail-action-btn" data-acao="baixar-ics-evento">
        <i class="ph-bold ph-calendar-check"></i> Adicionar ao calendário
      </button>
    </div>
  `;
  ultimoDetalhe = { tipo: "evento", id: Number(id), overlayId: "evento-detail-overlay" };
  openDetail("evento-detail-overlay", { link: `#/agenda/evento/${encodeURIComponent(e.id)}` });
}

function initRelatorios() {
  if (!acessoInternoAtivo()) {
    navigateTo("dashboard");
    return;
  }
  const grid = document.getElementById("relatorios-grid");
  const backBtn = document.getElementById("relatorio-back-btn");
  const printBtn = document.getElementById("relatorio-print-btn");
  const piiBtn = document.getElementById("relatorio-pii-btn");
  const csvBtn = document.getElementById("relatorio-csv-btn");

  if (grid) {
    grid.querySelectorAll("[data-relatorio]").forEach(btn => {
      btn.addEventListener("click", () => openRelatorio(btn.dataset.relatorio));
    });
  }

  if (backBtn) {
    backBtn.addEventListener("click", resetRelatoriosView);
  }

  if (piiBtn) {
    piiBtn.addEventListener("click", alternarPii);
  }

  if (csvBtn) {
    csvBtn.addEventListener("click", baixarCSVRelatorio);
  }

  if (printBtn) {
    printBtn.addEventListener("click", () => window.print());
  }
}

function resetRelatoriosView() {
  const grid = document.getElementById("relatorios-grid");
  const view = document.getElementById("relatorio-view");
  const area = document.getElementById("relatorio-print-area");
  if (grid) grid.hidden = false;
  if (view) view.hidden = true;
  if (area) area.innerHTML = "";
  relatorioAtivoTipo = null;
  resetPiiEstado();
}

function openRelatorio(tipo) {
  if (!acessoInternoAtivo()) {
    navigateTo("dashboard");
    return;
  }
  const grid = document.getElementById("relatorios-grid");
  const view = document.getElementById("relatorio-view");
  const area = document.getElementById("relatorio-print-area");
  if (!grid || !view || !area) return;

  const renderers = {
    funcionarios: renderRelatorioFuncionarios,
    veiculos: renderRelatorioVeiculos,
    secretaria: renderRelatorioSecretaria,
    municipio: renderRelatorioMunicipio,
    orgaos: renderRelatorioOrgaos,
    servicos: renderRelatorioServicos,
    agenda: renderRelatorioAgenda,
    "historico-agenda": renderRelatorioHistoricoAgenda,
    ferias: renderRelatorioFerias,
  };

  const renderer = renderers[tipo];
  if (!renderer) return;

  relatorioAtivoTipo = tipo;
  atualizarBotoesPii();
  area.innerHTML = renderer();
  grid.hidden = true;
  view.hidden = false;
  area.scrollIntoView({ block: "start", behavior: "smooth" });
}

function relatorioLayoutHTML({ titulo, descricao, total, conteudo }) {
  return `
    <article class="relatorio-print-doc">
      <header class="relatorio-print-header">
        <div>
      <span class="relatorio-print-kicker">SMADER \u00b7 Relat\u00f3rio</span>
          <h2 class="relatorio-print-title">${escapeHtml(titulo)}</h2>
          <p class="relatorio-print-subtitle">${escapeHtml(descricao)}</p>
        </div>
        <div class="relatorio-print-meta">
          <span><strong>Emitido em:</strong> ${new Date().toLocaleString("pt-BR")}</span>
          <span><strong>Total de registros:</strong> ${total}</span>
        </div>
      </header>
      ${conteudo}
    </article>
  `;
}

function relatorioValorImpresso(valor) {
  if (valor == null || valor === "") return "-";
  const texto = String(valor);
  if (!texto.includes("<a")) return texto;
  const box = document.createElement("div");
  box.innerHTML = texto;
  const links = Array.from(box.querySelectorAll("a"));
  if (!links.length) {
    const limpo = (box.textContent || "").replace(/\s+/g, " ").trim();
    return limpo || "-";
  }
  return links
    .map(link => (link.getAttribute("href") || "").trim())
    .filter(Boolean)
    .join(" | ") || "-";
}

function relatorioTabelaHTML(colunas, linhas, tableClass = "") {
  const classes = ["relatorio-table"];
  if (tableClass) classes.push(tableClass);
  return `
    <div class="relatorio-table-wrap">
      <table class="${classes.join(" ")}">
        <thead>
          <tr>${colunas.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${linhas.map(linha => `
            <tr>${linha.map(valor => `<td>${escapeHtml(relatorioValorImpresso(valor))}</td>`).join("")}</tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function relatorioBlocosHTML(blocos) {
  return `
    <div class="relatorio-blocks">
      ${blocos.map(bloco => `
        <section class="relatorio-block">
          <div class="relatorio-block-head">
            <h3>${escapeHtml(bloco.titulo)}</h3>
            ${bloco.subtitulo ? `<p>${escapeHtml(bloco.subtitulo)}</p>` : ""}
          </div>
          <div class="relatorio-block-fields">
            ${bloco.campos.map(campo => `
              <div class="relatorio-field">
                <span class="relatorio-field-label">${escapeHtml(campo.label)}</span>
                <span class="relatorio-field-value">${escapeHtml(relatorioValorImpresso(campo.valor))}</span>
              </div>
            `).join("")}
          </div>
        </section>
      `).join("")}
    </div>
  `;
}

function dadosRelatorioFuncionarios() {
  const interno = acessoInternoAtivo();
  const colunas = ["Nome", "Matr\u00edcula", "Cargo", "Data de admiss\u00e3o"];
  if (interno) colunas.push("Telefone", "E-mail", "CPF");
  colunas.push("Departamento");

  const linhas = funcionarios.map(f => {
    const linha = [
      f.nome || "-",
      f.matricula || "-",
      f.cargo || "-",
      formatDateBR(f.data_admissao),
    ];
    if (interno) {
      linha.push(
        valorPiiOuTraco("telefone", f.telefone),
        valorPiiOuTraco("email", f.email),
        valorPiiOuTraco("cpf", f.cpf),
      );
    }
    linha.push(f.departamento || "-");
    return linha;
  });
  return { colunas, linhas };
}

function renderRelatorioFuncionarios() {
  const { colunas, linhas } = dadosRelatorioFuncionarios();
  return relatorioLayoutHTML({
    titulo: "Rela\u00e7\u00e3o de Funcion\u00e1rios",
    descricao: "Listagem textual completa dos funcion\u00e1rios cadastrados.",
    total: linhas.length,
    conteudo: relatorioTabelaHTML(colunas, linhas, "relatorio-table--funcionarios"),
  });
}


function renderRelatorioSecretaria() {
  const blocos = infoJuridico.map(item => ({
    titulo: item.titulo || "Bloco",
    subtitulo: item.nome_completo || item.badge || item.tag || "",
    campos: (item.campos || []).map(campo => ({
      label: campo.label || "Campo",
      valor: campo.valor || "-",
    })),
  }));

  return relatorioLayoutHTML({
    titulo: "Dados da Secretaria",
    descricao: "Informa\u00e7\u00f5es institucionais e contatos cadastrados para a secretaria.",
    total: blocos.length,
    conteudo: relatorioBlocosHTML(blocos),
  });
}

function renderRelatorioMunicipio() {
  const blocos = infoMunicipio.map(item => ({
    titulo: item.titulo || "Bloco",
    subtitulo: item.nome_completo || item.badge || item.tag || "",
    campos: (item.campos || []).map(campo => ({
      label: campo.label || "Campo",
      valor: campo.valor || "-",
    })),
  }));

  return relatorioLayoutHTML({
    titulo: "Munic\u00edpio e Prefeitura",
    descricao: "Dados administrativos e contatos cadastrados para o munic\u00edpio e a prefeitura.",
    total: blocos.length,
    conteudo: relatorioBlocosHTML(blocos),
  });
}

function renderRelatorioOrgaos() {
  const blocos = infoOrgaos.map(item => ({
    titulo: item.titulo || "\u00d3rg\u00e3o",
    subtitulo: item.nome_completo || "",
    campos: [
      ...(item.atribuicao ? [{ label: "Atribui\u00e7\u00e3o", valor: item.atribuicao }] : []),
      ...((item.campos || []).map(campo => ({
        label: campo.label || "Campo",
        valor: campo.valor || "-",
      }))),
    ],
  }));

  return relatorioLayoutHTML({
    titulo: "\u00d3rg\u00e3os Parceiros",
    descricao: "Listagem dos \u00f3rg\u00e3os parceiros e seus dados de contato.",
    total: blocos.length,
    conteudo: relatorioBlocosHTML(blocos),
  });
}

function renderRelatorioServicos() {
  const blocosHTML = servicos.map(servico => {
    const campos = [
      { label: "P\u00fablico-alvo", valor: servico.publico || "-" },
      { label: "Como solicitar", valor: servico.como_solicitar || "-" },
      { label: "Prazo", valor: servico.prazo || "-" },
      { label: "Descri\u00e7\u00e3o", valor: servico.descricao || "-" },
      ...(servico.obs ? [{ label: "Observa\u00e7\u00f5es", valor: servico.obs }] : []),
    ];

    const documentos = (servico.documentos || []).map(doc =>
      typeof doc === "object" && doc !== null ? (doc.nome || "-") : (doc || "-")
    ).filter(Boolean);

    return `
      <section class="relatorio-block">
        <div class="relatorio-block-head">
          <h3>${escapeHtml(servico.nome || "Servi\u00e7o")}</h3>
          ${servico.categoria ? `<p>${escapeHtml(servico.categoria)}</p>` : ""}
        </div>
        <div class="relatorio-block-fields">
          ${campos.map(campo => `
            <div class="relatorio-field">
              <span class="relatorio-field-label">${escapeHtml(campo.label)}</span>
              <span class="relatorio-field-value">${escapeHtml(relatorioValorImpresso(campo.valor))}</span>
            </div>
          `).join("")}
        </div>
        ${documentos.length ? `
          <div class="relatorio-subsection">
            <div class="relatorio-subsection-title">Documenta\u00e7\u00e3o</div>
            <div class="relatorio-doc-list">
              ${documentos.map((doc, index) => `
                <div class="relatorio-doc-item">
                  <span class="relatorio-doc-index">${index + 1}.</span>
                  <span class="relatorio-doc-text">${escapeHtml(doc)}</span>
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </section>
    `;
  }).join("");

  return relatorioLayoutHTML({
    titulo: "Servi\u00e7os Cadastrados",
    descricao: "Listagem textual dos servi\u00e7os cadastrados pela secretaria.",
    total: servicos.length,
    conteudo: `<div class="relatorio-blocks">${blocosHTML}</div>`,
  });
}

function getEventoStatusLabel(evento) {
  const timing = getEventoTiming(evento);
  if (timing.encerrado) return "Encerrado";
  if (timing.emAndamento) return "Em andamento";
  return "Agendado";
}

function buildRelatorioAgendaRows(listaEventos) {
  return listaEventos.map(evento => [
    evento.titulo || "-",
    tipoEvento[evento.tipo]?.label || evento.tipo || "-",
    formatDateBR(evento.data),
    formatDateBR(evento.data_fim),
    evento.hora || "-",
    evento.hora_fim || "-",
    evento.local || "-",
    getEventoStatusLabel(evento),
    evento.desc || "-",
  ]);
}

function dadosRelatorioAgenda(historico = false) {
  const eventos = [...agendaEventos]
    .filter(evento => getEventoTiming(evento).encerrado === historico)
    .sort((a, b) => historico
      ? getEventoTiming(b).sortDate - getEventoTiming(a).sortDate
      : getEventoTiming(a).sortDate - getEventoTiming(b).sortDate);
  const colunas = ["T\u00edtulo", "Tipo", "Data inicial", "Data final", "Hora inicial", "Hora final", "Local", "Status", "Descri\u00e7\u00e3o"];
  return { colunas, linhas: buildRelatorioAgendaRows(eventos), total: eventos.length };
}

function renderRelatorioAgenda() {
  const { colunas, linhas, total } = dadosRelatorioAgenda(false);
  return relatorioLayoutHTML({
    titulo: "Agenda",
    descricao: "Eventos em andamento e eventos futuros, ordenados do mais pr\u00f3ximo para o mais distante.",
    total,
    conteudo: relatorioTabelaHTML(colunas, linhas, "relatorio-table--agenda"),
  });
}

function renderRelatorioHistoricoAgenda() {
  const { colunas, linhas, total } = dadosRelatorioAgenda(true);
  return relatorioLayoutHTML({
    titulo: "Hist\u00f3rico de Agenda",
    descricao: "Eventos encerrados, ordenados do mais recente para o mais antigo.",
    total,
    conteudo: relatorioTabelaHTML(colunas, linhas, "relatorio-table--agenda"),
  });
}

function nomeArquivoCSVRelatorio(tipo) {
  const data = new Date().toISOString().slice(0, 10);
  return `relatorio-${tipo}-${data}.csv`;
}

function montarCSVRelatorio(tipo) {
  const u = window.SisUtils;
  if (!u || typeof u.montarCSV !== "function") return "";
  if (tipo === "funcionarios") {
    const d = dadosRelatorioFuncionarios();
    return u.montarCSV(d.colunas, d.linhas);
  }
  if (tipo === "veiculos") {
    const d = dadosRelatorioVeiculos();
    return u.montarCSV(d.colunas, d.linhas);
  }
  if (tipo === "agenda") {
    const d = dadosRelatorioAgenda(false);
    return u.montarCSV(d.colunas, d.linhas);
  }
  if (tipo === "historico-agenda") {
    const d = dadosRelatorioAgenda(true);
    return u.montarCSV(d.colunas, d.linhas);
  }
  if (tipo === "ferias") {
    const d = dadosRelatorioFerias();
    return u.montarCSV(d.colunas, d.linhas);
  }

  const linhasBlocos = [];
  const addBloco = (titulo, campos, subtitulo = "") => {
    if (subtitulo) linhasBlocos.push([titulo, "Subt\u00edtulo", subtitulo]);
    (campos || []).forEach(campo => {
      linhasBlocos.push([titulo, campo.label || "Campo", relatorioValorImpresso(campo.valor || "-")]);
    });
  };
  if (tipo === "secretaria" || tipo === "municipio" || tipo === "orgaos") {
    const lista = tipo === "secretaria" ? infoJuridico : tipo === "municipio" ? infoMunicipio : infoOrgaos;
    lista.forEach(item => {
      const subtitulo = item.nome_completo || item.badge || item.tag || "";
      const campos = [
        ...(item.atribuicao ? [{ label: "Atribui\u00e7\u00e3o", valor: item.atribuicao }] : []),
        ...((item.campos || []).map(c => ({ label: c?.label || "Campo", valor: c?.valor || "-" }))),
      ];
      addBloco(item.titulo || "Bloco", campos, subtitulo);
    });
    return u.montarCSV(["Bloco", "Campo", "Valor"], linhasBlocos);
  }
  if (tipo === "servicos") {
    servicos.forEach(servico => {
      const campos = [
        { label: "Categoria", valor: servico.categoria || "-" },
        { label: "P\u00fablico-alvo", valor: servico.publico || "-" },
        { label: "Como solicitar", valor: servico.como_solicitar || "-" },
        { label: "Prazo", valor: servico.prazo || "-" },
        { label: "Descri\u00e7\u00e3o", valor: servico.descricao || "-" },
        ...(servico.obs ? [{ label: "Observa\u00e7\u00f5es", valor: servico.obs }] : []),
      ];
      addBloco(servico.nome || "Servi\u00e7o", campos, servico.categoria || "");
    });
    return u.montarCSV(["Bloco", "Campo", "Valor"], linhasBlocos);
  }
  return "";
}

function baixarCSVRelatorio() {
  if (!relatorioAtivoTipo) return;
  const conteudo = montarCSVRelatorio(relatorioAtivoTipo);
  if (!conteudo) return;
  const blob = new Blob([conteudo], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nomeArquivoCSVRelatorio(relatorioAtivoTipo);
  a.click();
  URL.revokeObjectURL(a.href);
}

function dadosRelatorioVeiculos() {
  const interno = acessoInternoAtivo();
  const colunas = ["Nome", "Tipo", "Marca", "Modelo", "Ano", "Placa", "Patrim\u00f4nio"];
  if (interno) colunas.push("N\u00ba S\u00e9rie/Chassi", "RENAVAM");
  colunas.push("Combust\u00edvel", "Motorista(s)");

  const linhas = veiculos.map(v => {
    const motoristasPublicados = Array.isArray(v.motorista_ids) && v.motorista_ids.length
      ? v.motorista_ids
          .map(mid => getPublishedFuncionarioById(mid))
          .filter(Boolean)
          .map(f => f.nome)
          .join(",\n")
      : String(v.motorista || "").replace(/\s*,\s*/g, ",\n");

    const linha = [
      v.nome || "-",
      v.tipo || "-",
      v.marca || "-",
      v.modelo || "-",
      v.ano || "-",
      v.placa || "-",
      v.patrimonio || "-",
    ];
    if (interno) {
      linha.push(valorPiiOuTraco("chassi", v.chassi), valorPiiOuTraco("renavam", v.renavam));
    }
    linha.push(v.combustivel || "-", motoristasPublicados || v.motorista || "-");
    return linha;
  });
  return { colunas, linhas };
}

function renderRelatorioVeiculos() {
  const { colunas, linhas } = dadosRelatorioVeiculos();
  return relatorioLayoutHTML({
    titulo: "Rela\u00e7\u00e3o de Ve\u00edculos",
    descricao: "Listagem da frota e dos principais dados patrimoniais cadastrados.",
    total: linhas.length,
    conteudo: relatorioTabelaHTML(colunas, linhas, "relatorio-table--veiculos"),
  });
}

function dadosRelatorioFerias() {
  const colunas = ["Funcion\u00e1rio", "Cargo", "In\u00edcio", "Fim", "Status"];
  const linhas = escalaFerias
    .filter(f => !f.funcionario_id || getPublishedFuncionarioById(f.funcionario_id))
    .map(f => [
      f.nome || "\u2014",
      f.cargo || "\u2014",
      formatDateBR(f.periodo_inicio),
      formatDateBR(f.periodo_fim),
      getFeriasStatus(f.periodo_inicio, f.periodo_fim),
    ]);
  return { colunas, linhas };
}

function renderRelatorioFerias() {
  const { colunas, linhas } = dadosRelatorioFerias();
  return relatorioLayoutHTML({
    titulo: "Escala de F\u00e9rias",
    descricao: "Rela\u00e7\u00e3o dos per\u00edodos de f\u00e9rias cadastrados com status calculado automaticamente.",
    total: linhas.length,
    conteudo: relatorioTabelaHTML(colunas, linhas),
  });
}

function initMobile() {
  const hamburger = document.getElementById("hamburger");
  const sidebar = document.getElementById("sidebar");

  // Cria backdrop para fechar sidebar
  const backdrop = document.createElement("div");
  backdrop.classList.add("sidebar-backdrop");
  document.body.appendChild(backdrop);

  hamburger.setAttribute("aria-expanded", sidebar.classList.contains("open") ? "true" : "false");

  hamburger.addEventListener("click", () => {
    const aberto = sidebar.classList.toggle("open");
    backdrop.classList.toggle("visible", aberto);
    hamburger.setAttribute("aria-expanded", aberto ? "true" : "false");
    hamburger.setAttribute("aria-label", aberto ? "Fechar menu" : "Abrir menu");
  });

  backdrop.addEventListener("click", closeMobileSidebar);
}

function closeMobileSidebar() {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.querySelector(".sidebar-backdrop");
  const hamburger = document.getElementById("hamburger");
  if (sidebar) sidebar.classList.remove("open");
  if (backdrop) backdrop.classList.remove("visible");
  if (hamburger) {
    hamburger.setAttribute("aria-expanded", "false");
    hamburger.setAttribute("aria-label", "Abrir menu");
  }
}

/* ============================================================
   ACESSIBILIDADE — atributos e teclado dos componentes públicos
   ============================================================ */
function initAcessibilidade() {
  document.querySelectorAll(".detail-overlay").forEach((overlay) => {
    overlay.hidden = true;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    if (!overlay.hasAttribute("aria-label")) {
      overlay.setAttribute("aria-label", DETAIL_LABELS[overlay.id] || "Detalhes");
    }
    overlay.querySelectorAll(".detail-close").forEach((btn) => {
      if (!btn.hasAttribute("aria-label")) btn.setAttribute("aria-label", "Fechar");
    });
  });

  document.querySelectorAll(".widget-toggle-btn[data-target]").forEach((btn) => {
    if (!btn.hasAttribute("aria-controls")) {
      btn.setAttribute("aria-controls", "body-" + btn.dataset.target);
    }
  });

  document.querySelectorAll("input[placeholder]:not([aria-label])").forEach((input) => {
    input.setAttribute("aria-label", input.placeholder);
  });

  const aplicarCards = (raiz = document) => {
    raiz.querySelectorAll("[data-acao]").forEach((el) => {
      if (el.matches("button, a, input, select, textarea")) return;
      if (!el.hasAttribute("role")) el.setAttribute("role", "button");
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
    });
  };
  aplicarCards();

  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(() => aplicarCards()).observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const alvo = e.target && typeof e.target.closest === "function"
      ? e.target.closest('[role="button"][data-acao]')
      : null;
    if (!alvo || alvo.matches("button, a, input, select, textarea")) return;
    e.preventDefault();
    alvo.click();
  });
}


/* ============================================================
   LIGHTBOX — zoom de imagens dos manuais
   ============================================================ */
function initLightbox() {
  // Cria o overlay uma única vez
  const overlay = document.createElement("div");
  overlay.id = "lightbox-overlay";
  overlay.className = "lightbox-overlay";
  overlay.innerHTML = `
    <button class="lightbox-close" id="lightbox-close" aria-label="Fechar">
      <i class="ph-bold ph-x"></i>
    </button>
    <img class="lightbox-img" id="lightbox-img" src="" alt="" />
  `;
  document.body.appendChild(overlay);

  // Fechar ao clicar no fundo ou no botão X
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target.closest(".lightbox-close")) {
      closeLightbox();
    }
  });

  // Fechar com Escape (prioridade menor que outros overlays — não interrompe)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay.classList.contains("open")) {
      closeLightbox();
    }
  });

  // Delegação de eventos — captura cliques em imagens ampliáveis
  document.addEventListener("click", (e) => {
    const img = e.target.closest(".manual-passo-img, .detail-avatar-foto");
    if (img && img.src) openLightbox(img.src, img.alt);
  });
}

function openLightbox(src, alt = "") {
  const overlay = document.getElementById("lightbox-overlay");
  const img     = document.getElementById("lightbox-img");
  if (!overlay || !img) return;
  img.src = src;
  img.alt = alt;
  overlay.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeLightbox() {
  const overlay = document.getElementById("lightbox-overlay");
  if (!overlay) return;
  overlay.classList.remove("open");
  document.body.style.overflow = "";
}

/* ============================================================
   ACOES DELEGADAS — um unico listener para os templates publicos
   ------------------------------------------------------------
   Os cards/botoes carregam `data-acao` + `data-*`; nenhum handler
   inline e emitido. A acao e resolvida por uma tabela fechada, entao
   dado de usuario nunca vira codigo executavel.
   ============================================================ */

const PAINEIS_MANUAIS = {
  "manual-filho": renderManualFilho,
  "sistema-filho": renderSistemaFilhoManual,
  "sistema-neto": renderSistemaNetoManual,
  "servico-filho": renderServicoFilhoManual,
  "servico-neto": renderServicoNetoManual,
};

const PAINEIS_VOLTAR = {
  "manual-filho": fecharManualFilho,
  "sistema-filho": fecharSistemaFilho,
  "sistema-neto": fecharSistemaNetoFilho,
  "servico-filho": fecharServicoFilho,
  "servico-neto": fecharServicoNetoFilho,
};

const DETALHES = {
  processo: "processo-detail-overlay",
  sistema: "sistema-detail-overlay",
  servico: "servico-detail-overlay",
};

function _renderManualNoPainel(el, passo) {
  const render = PAINEIS_MANUAIS[el.dataset.painel];
  if (!render) return;
  const m = manuais.find((item) => String(item.id) === String(el.dataset.id));
  if (!m) return;
  // Passo so existe na visao completa; sem data-modo (botoes antigos ou
  // template novo) mantem o modo em vez de voltar para "resumido".
  const modo = el.dataset.modo
    || (el.dataset.acao === "manual-painel-passo" ? "completo" : "resumido");
  if (el.dataset.painel.endsWith("-neto")) {
    render(m, modo, el.dataset.processoId, passo);
  } else {
    render(m, modo, passo);
  }
}

const ACOES_CLIQUE = {
  "baixar-arquivo-storage": (el, evento) => {
    evento.preventDefault();
    return baixarArquivoStorage(el);
  },
  "abrir-aviso-agenda": (el) => {
    navigateTo("agenda");
    setTimeout(() => openAviso(el.dataset.id), 120);
  },
  "abrir-evento-agenda": (el) => {
    navigateTo("agenda");
    setTimeout(() => openEvento(el.dataset.id), 120);
  },
  "abrir-funcionario": (el) => openFuncionario(el.dataset.id),
  "navegar": (el, evento) => {
    evento.preventDefault();
    navigateTo(el.dataset.page);
  },
  "limpar-busca-funcionarios": () => limparBuscaFuncionarios(),
  "limpar-busca-modulo": (el) => clearModuleSearch(el.dataset.modulo, el.dataset.input, el.dataset.apply),
  "abrir-manual": (el) => openManual(el.dataset.id),
  "abrir-processo": (el) => openProcesso(el.dataset.id),
  "abrir-arquivo": (el) => openArquivo(el.dataset.id),
  "abrir-juridico": (el) => openJuridico(el.dataset.id),
  "abrir-municipio": (el) => openMunicipio(el.dataset.id),
  "abrir-orgao": (el) => openOrgao(el.dataset.id),
  "abrir-veiculo": (el) => openVeiculo(el.dataset.id),
  "abrir-sistema": (el) => openSistema(el.dataset.id),
  "abrir-servico": (el) => openServico(el.dataset.id),
  "abrir-aviso": (el) => openAviso(el.dataset.id),
  "abrir-evento": (el) => openEvento(el.dataset.id),
  "abrir-manual-filho": (el) => openManualFilho(el.dataset.id),
  "abrir-manual-contexto": (el) => {
    const abrir = el.dataset.contexto === "sistema"
      ? abrirManualNoSistemaFilho
      : abrirManualNoServicoFilho;
    abrir(el.dataset.id, el.dataset.processoId);
  },
  "abrir-sistema-filho": (el) => openSistemaFilho(el.dataset.tipo, el.dataset.id),
  "abrir-servico-filho": (el) => openServicoFilho(el.dataset.tipo, el.dataset.id),
  "manual-modo": (el) => window.switchManualMode(el.dataset.id, el.dataset.modo),
  "manual-passo": (el) => window.switchManualPasso(el.dataset.id, Number(el.dataset.passo)),
  "manual-painel-modo": (el) => _renderManualNoPainel(el, Number(el.dataset.passo) || 0),
  "manual-painel-passo": (el) => _renderManualNoPainel(el, Number(el.dataset.passo)),
  "painel-voltar": (el) => {
    const voltar = PAINEIS_VOLTAR[el.dataset.painel];
    if (voltar) voltar();
  },
  "painel-fechar": (el) => {
    const overlay = DETALHES[el.dataset.detalhe];
    if (overlay) closeDetail(overlay);
  },
  "toggle-tag": (el) => toggleTag(el.dataset.tag),
  "toggle-extensao": (el) => toggleExtensao(el.dataset.ext),
  "arquivos-pagina": (el) => goToArquivosPage(Number(el.dataset.pagina)),
  "limpar-filtros": () => limparFiltros(),
  "toggle-historico": () => toggleHistorico(),
  "toggle-pii": () => alternarPii(),
  "copiar-link-detalhe": () => copiarLinkDetalhe(),
  "copiar-whatsapp-servico": (el) => copiarTextoParaWhatsAppServico(el.dataset.id),
  "baixar-ics-evento": () => baixarICSEventoAtual(),
  "ignorar": () => {},
};

function despacharAcaoClique(evento) {
  const alvo = evento.target && typeof evento.target.closest === "function"
    ? evento.target.closest("[data-acao]")
    : null;
  if (!alvo || alvo.disabled) return;
  const acao = ACOES_CLIQUE[alvo.dataset.acao];
  if (acao) acao(alvo, evento);
}

function initAcoesDelegadas() {
  document.addEventListener("click", despacharAcaoClique);
  // A CSP bloqueia `onerror` inline; o fallback do preview usa delegacao.
  // O evento `error` nao borbulha, por isso a fase de captura.
  document.addEventListener("error", tratarErroImagemPreview, true);
}

function tratarErroImagemPreview(evento) {
  const alvo = evento.target;
  if (!alvo || !alvo.classList || !alvo.classList.contains("arquivo-preview-img")) return;
  const container = alvo.closest ? alvo.closest(".arquivo-preview-container") : null;
  if (!container) return;
  container.innerHTML = '<p class="arquivo-preview-fallback">Não foi possível carregar a imagem.</p>';
}

/* ============================================================
   UTILITÁRIO — Iniciais do nome para avatar
   ============================================================ */
function getInitials(nome) {
  const partes = nome.trim().split(" ");
  if (partes.length === 1) return partes[0][0].toUpperCase();
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

