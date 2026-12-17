/**
 * ============================================================
 * SMADER — db.js
 * Camada de abstração de dados.
 *
 * MODO LOCAL (padrão):
 *   Lê de window.DADOS_INICIAIS (dados.js) e persiste no
 *   localStorage. Todas as edições feitas pelo Admin ficam
 *   salvas no browser até o usuário exportar e substituir dados.js.
 *
 * MIGRAÇÃO PARA SUPABASE:
 *   1. Adicionar <script src="supabase-js CDN"></script> no HTML
 *   2. Preencher SUPABASE_URL e SUPABASE_ANON_KEY abaixo
 *   3. Mudar USE_SUPABASE para true
 *   As funções públicas (DB.get, DB.save, DB.delete) não mudam —
 *   o script.js e o admin.js não precisam de nenhuma alteração.
 * ============================================================
 */

const DB_CONFIG = {
  USE_SUPABASE:    true,           // → true para ativar Supabase
  SUPABASE_URL:    'https://yiujxempodimegdoexqo.supabase.co',              // 'https://xxxx.supabase.co'
  SUPABASE_KEY:    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlpdWp4ZW1wb2RpbWVnZG9leHFvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQzNjY2MzEsImV4cCI6MjA4OTk0MjYzMX0.D4cFcM50yJoxGohOfKQ4P7BoJVF60EVZUFMjjPsQZ8o',              // anon public key
  LS_KEY:          'smader_db_v1', // chave principal do localStorage
  LEGACY_LS_KEY:   'seagri_db_v1', // chave antiga para migração segura
  CONFIG_LS_KEY:   'smader_layout_config_v1',
  PENDING_WRITES_KEY: 'smader_pending_writes_v1', // Bloco 8 (T8.2): fila offline
  META_LS_KEY:     'smader_db_meta_v1', // Fase 2.2: metadados do cache por identidade
  BOOT_TIMEOUT_MS: 9000, // Fase 2.2: teto do boot quando o Supabase nao responde
};

const STORAGE_CONFIG = {
  ARQUIVOS_BUCKET: 'arquivos-smader',
  MANUAIS_IMAGENS_BUCKET: 'manuais-imagens-smader',
  FUNCIONARIOS_FOTOS_BUCKET: 'funcionarios-fotos-smader',
};

/* ============================================================
   INICIALIZAÇÃO — carrega dados na memória
   ============================================================ */
let _db = null; // cache em memória
let _sb = null; // cliente Supabase
let _dbStatus = {
  provider: 'local',
  supabaseConfigured: false,
  supabaseConnected: false,
  writesReachSupabase: false,
  offline: false,
  ultimoConflito: '',
  lastError: '',
};

/** Fase 2.2: ultima sincronizacao/gravacao local e geracao de boot. */
let _salvoEm = null;
let _bootGeracao = 0;

/* Listeners de auth registrados antes de `_sb` existir (ex.: recuperacao de
   senha no carregamento da pagina). Sao anexados assim que o cliente nasce. */
const _authListenersPendentes = [];
function _ativarListenersAuthPendentes() {
  if (!_sb?.auth?.onAuthStateChange) return;
  while (_authListenersPendentes.length) {
    const item = _authListenersPendentes.shift();
    if (!item || item.ativo === false) continue;
    const { data } = _sb.auth.onAuthStateChange((evento, sessao) => {
      if (item.ativo) item.cb(evento, sessao);
    });
    item.unsubscribe = () => {
      try { data?.subscription?.unsubscribe?.(); } catch { /* ignore */ }
    };
  }
}

function _sanitizeStorageFileName(nome = 'arquivo') {
  return (nome || 'arquivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'arquivo';
}

function _validarUploadStorage(file, contexto) {
  const validar = window.SisUtils?.validarUpload;
  return typeof validar === 'function' ? validar(file, contexto) : null;
}

function _prepararUploadStorage(file, contexto) {
  const validacao = _validarUploadStorage(file, contexto);
  if (validacao && !validacao.ok) throw new Error(validacao.erro);
  let arquivo = file;
  if (
    validacao?.mime
    && String(file.type || '').trim().toLowerCase() !== validacao.mime
    && typeof File === 'function'
  ) {
    try {
      arquivo = new File([file], file.name || 'arquivo', {
        type: validacao.mime,
        lastModified: file.lastModified,
      });
    } catch {
      arquivo = file;
    }
  }
  return { validacao, arquivo };
}

function _erroUploadStorage(error) {
  const traduzir = window.SisUtils?.mensagemErroUpload;
  const mensagem = typeof traduzir === 'function'
    ? traduzir(error)
    : (error?.message || 'Falha no upload.');
  return new Error(mensagem);
}

/* ============================================================
   URL assinada (Bloco 3b parte 2)
   ------------------------------------------------------------
   Cache SOMENTE em memoria. URL assinada nunca vai para _db,
   localStorage ou dados.js: ela expira e viraria lixo persistido.
   ============================================================ */
const SIGNED_URL_TTL = 3600;
const SIGNED_URL_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const _signedUrlCache = new Map();

function _signedUrlCacheKey(bucket, path) {
  return `${bucket}/${path}`;
}

function _getCachedSignedUrl(bucket, path) {
  if (!bucket || !path) return '';
  const item = _signedUrlCache.get(_signedUrlCacheKey(bucket, path));
  if (!item) return '';
  if (item.expiresAt - Date.now() <= SIGNED_URL_REFRESH_MARGIN_MS) return '';
  return item.url;
}

function _storeSignedUrl(bucket, path, url, expiresIn) {
  if (!bucket || !path || !url) return;
  _signedUrlCache.set(_signedUrlCacheKey(bucket, path), {
    url,
    expiresAt: Date.now() + (Number(expiresIn) || SIGNED_URL_TTL) * 1000,
  });
}

function _absoluteSignedUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  const base = (_sb && _sb.supabaseUrl) || DB_CONFIG.SUPABASE_URL || '';
  if (!base) return url;
  return `${String(base).replace(/\/+$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
}

function _decorateRuntimeUrls(colecao, item) {
  if (!item || typeof item !== 'object') return item;
  if (colecao === 'funcionarios' && item.foto_storage_path) {
    const bucket = item.foto_storage_bucket || STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET;
    const url = _getCachedSignedUrl(bucket, item.foto_storage_path);
    if (url) item.foto_url = url;
  }
  if (colecao === 'arquivos' && item.storage_path) {
    const bucket = item.storage_bucket || STORAGE_CONFIG.ARQUIVOS_BUCKET;
    const url = _getCachedSignedUrl(bucket, item.storage_path);
    if (url) item.url_assinada = url;
  }
  if (colecao === 'manuais' && Array.isArray(item.passos)) {
    item.passos = item.passos.map((passo) => {
      if (!passo || typeof passo !== 'object') return passo;
      const path = passo.imagem_storage_path;
      if (!path) return passo;
      const bucket = passo.imagem_storage_bucket || STORAGE_CONFIG.MANUAIS_IMAGENS_BUCKET;
      const url = _getCachedSignedUrl(bucket, path);
      if (!url) return passo;
      return { ...passo, imagem_url_assinada: url };
    });
  }
  return item;
}

function _ensureAppConfig() {
  if (!_db || typeof _db !== 'object') _db = {};
  if (!_db.layoutConfig || typeof _db.layoutConfig !== 'object' || Array.isArray(_db.layoutConfig)) {
    _db.layoutConfig = {};
  }
  if (!_db.layoutConfig.instagramPosition) {
    _db.layoutConfig.instagramPosition = 'belowQuickAccess';
  }
  if (_db.layoutConfig.defaultSortMode !== 'id' && _db.layoutConfig.defaultSortMode !== 'nome') {
    _db.layoutConfig.defaultSortMode = 'nome';
  }
}

function _loadLocalAppConfig() {
  try {
    const saved = localStorage.getItem(DB_CONFIG.CONFIG_LS_KEY);
    if (!saved) return {};
    const parsed = JSON.parse(saved);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    console.warn('[DB] Falha ao ler layoutConfig do localStorage:', e);
    return {};
  }
}

function _applyLocalAppConfig() {
  _ensureAppConfig();
  _db.layoutConfig = {
    ..._db.layoutConfig,
    ..._loadLocalAppConfig(),
  };
  _ensureAppConfig();
}

function _persistLocalAppConfig() {
  try {
    _ensureAppConfig();
    localStorage.setItem(DB_CONFIG.CONFIG_LS_KEY, JSON.stringify(_db.layoutConfig));
  } catch (e) {
    console.error('[DB] Falha ao salvar layoutConfig no localStorage:', e);
  }
}

function _normalizeRemoteLayoutConfig(payload = {}) {
  const normalized = {};
  if (payload.default_sort_mode === 'id' || payload.default_sort_mode === 'nome') {
    normalized.defaultSortMode = payload.default_sort_mode;
  }
  return normalized;
}

async function _loadSupabaseLayoutConfig() {
  if (!_sb) return {};
  try {
    const { data, error } = await _sb
      .from('admin_settings')
      .select('default_sort_mode')
      .eq('scope', 'global')
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return _normalizeRemoteLayoutConfig(data || {});
  } catch (e) {
    console.warn('[DB] Falha ao carregar admin_settings do Supabase. Mantendo fallback local.', e);
    return {};
  }
}

function _persistSupabaseLayoutConfig() {
  if (!_sb) return;
  _ensureAppConfig();
  const payload = {
    scope: 'global',
    default_sort_mode: _db.layoutConfig.defaultSortMode === 'id' ? 'id' : 'nome',
    updated_at: new Date().toISOString(),
  };

  _sb
    .from('admin_settings')
    .update({
      default_sort_mode: payload.default_sort_mode,
      updated_at: payload.updated_at,
    })
    .eq('scope', payload.scope)
    .select('scope')
    .then(({ data, error }) => {
      if (error) throw error;
      if (Array.isArray(data) && data.length > 0) {
        _setDbStatus({
          provider: 'supabase',
          supabaseConnected: true,
          writesReachSupabase: true,
          lastError: '',
        });
        return;
      }

      return _sb
        .from('admin_settings')
        .insert(payload)
        .select('scope')
        .then(({ error: insertError }) => {
          if (insertError) throw insertError;
          _setDbStatus({
            provider: 'supabase',
            supabaseConnected: true,
            writesReachSupabase: true,
            lastError: '',
          });
        });
    })
    .catch((e) => {
      _setDbStatus({
        provider: 'local',
        supabaseConnected: false,
        writesReachSupabase: false,
        lastError: e?.message || 'Falha ao salvar admin_settings no Supabase.',
      });
      console.warn('[DB] Falha ao sincronizar admin_settings no Supabase. Mantendo fallback local.', e);
    });
}
function _notifyCollectionUpdated(colecao) {
  window.dispatchEvent(new CustomEvent('db:collection-updated', { detail: { colecao } }));
}

function _emitStatusChanged() {
  window.dispatchEvent(new CustomEvent('db:status-changed', { detail: DB.getStatus() }));
}

function _setDbStatus(patch) {
  _dbStatus = { ..._dbStatus, ...patch };
  _emitStatusChanged();
}

const SUPABASE_TABLES = {
  funcionarios: 'funcionarios',
  veiculos: 'veiculos',
  escalaFerias: 'escala_ferias',
  agendaEventos: 'agenda_eventos',
  infoJuridico: 'info_juridico',
  infoMunicipio: 'info_municipio',
  infoOrgaos: 'info_orgaos',
  servicos: 'servicos',
  sistemas: 'sistemas',
  avisos: 'avisos',
  acessoRapido: 'acesso_rapido',
  arquivos: 'arquivos',
  manuais: 'manuais',
  processos: 'processos',
};

/**
 * Colunas que o visitante anonimo pode ler.
 *
 * A RLS continua sendo a barreira principal; esta lista e a segunda camada e
 * existe porque a partir da migration 0015 o papel `anon` perde o SELECT de
 * tabela em `funcionarios` e `veiculos` e passa a ter apenas estas colunas.
 * Nunca incluir cpf, telefone, email, chassi ou renavam aqui.
 */
const CAMPOS_PUBLICOS = {
  funcionarios:
    'id,nome,cargo,matricula,lotacao,departamento,orgao,vinculo,data_admissao,' +
    'descricao,foto,foto_storage_path,foto_storage_bucket,publish_status,updated_at',
  veiculos:
    'id,nome,tipo,marca,modelo,ano,placa,patrimonio,combustivel,situacao,' +
    'localizacao,motoristas,observacoes,arquivo_ids,motorista_ids,icone,cor,' +
    'cor_veiculo,publish_status,updated_at',
};

/** Colecoes que so existem para quem tem login interno (admin/servidor). */
const COLECOES_INTERNAS = new Set(['escalaFerias']);

/**
 * Fase 2.1 — allowlist do snapshot publico exportado pelo painel.
 * Mesmas colecoes publicas do fallback versionado; nunca inclui PII, escala
 * de ferias, configuracoes, rascunhos ou URLs assinadas/base64.
 */
const EXPORT_SNAPSHOT_COLECOES = [
  {
    chave: 'funcionarios',
    colunas: [
      'id', 'nome', 'cargo', 'matricula', 'lotacao', 'departamento', 'orgao',
      'vinculo', 'descricao', 'foto_storage_path',
    ],
  },
  {
    chave: 'manuais',
    colunas: ['id', 'titulo', 'categoria', 'descricao', 'observacoes', 'passos', 'documentos'],
  },
  {
    chave: 'processos',
    colunas: ['id', 'titulo', 'categoria', 'descricao', 'etapas'],
  },
  {
    chave: 'arquivos',
    colunas: ['id', 'nome', 'tipo', 'tags', 'arquivo_nome', 'storage_bucket', 'storage_path', 'permitir_preview_office'],
  },
  {
    chave: 'veiculos',
    colunas: [
      'id', 'nome', 'tipo', 'marca', 'modelo', 'ano', 'placa', 'patrimonio',
      'combustivel', 'situacao', 'localizacao', 'motoristas', 'observacoes',
      'arquivo_ids', 'motorista_ids', 'icone', 'cor', 'cor_veiculo',
    ],
  },
  {
    chave: 'sistemas',
    colunas: [
      'id', 'nome', 'nome_completo', 'icone', 'cor', 'descricao', 'url',
      'acesso', 'orgao', 'manuais_ids', 'processos_ids',
    ],
  },
  {
    chave: 'servicos',
    colunas: [
      'id', 'nome', 'categoria', 'categoria_outro', 'icone', 'cor', 'descricao',
      'publico', 'como_solicitar', 'prazo', 'obs', 'documentos', 'processos_ids',
    ],
  },
  {
    chave: 'infoJuridico',
    colunas: ['id', 'titulo', 'icone', 'cor', 'tag', 'badge', 'campos'],
  },
  {
    chave: 'infoMunicipio',
    colunas: ['id', 'titulo', 'icone', 'cor', 'tag', 'badge', 'campos'],
  },
  {
    chave: 'infoOrgaos',
    colunas: ['id', 'titulo', 'nome_completo', 'icone', 'cor', 'atribuicao', 'campos'],
  },
  {
    chave: 'avisos',
    colunas: ['id', 'titulo', 'tipo', 'local', 'descricao', 'desc'],
  },
  {
    chave: 'agendaEventos',
    colunas: ['id', 'titulo', 'data', 'data_fim', 'hora', 'hora_fim', 'tipo', 'local', 'descricao', 'desc'],
  },
  {
    chave: 'acessoRapido',
    colunas: ['id', 'titulo', 'url', 'descricao', 'icone', 'cor', 'coringa'],
  },
];

const EXPORT_SNAPSHOT_CHAVES_PROIBIDAS = new Set([
  'cpf', 'telefone', 'email', 'chassi', 'renavam', 'arquivo_data',
  'url_assinada', 'imagem_url_assinada', 'foto_url', 'publish_status',
]);

function _valorSensivelSnapshot(valor) {
  if (typeof valor !== 'string') return false;
  return /^data:/i.test(valor)
    || /\/storage\/v1\/object\/sign\//i.test(valor)
    || /[?&](token|X-Amz-Signature|X-Amz-Credential)=/i.test(valor);
}

function _sanitizarValorSnapshot(valor) {
  if (Array.isArray(valor)) {
    return valor
      .map((item) => _sanitizarValorSnapshot(item))
      .filter((item) => item !== undefined);
  }
  if (valor && typeof valor === 'object') {
    const saida = {};
    for (const [chave, filho] of Object.entries(valor)) {
      if (EXPORT_SNAPSHOT_CHAVES_PROIBIDAS.has(chave)) continue;
      if (_valorSensivelSnapshot(filho)) continue;
      const limpo = _sanitizarValorSnapshot(filho);
      if (limpo !== undefined) saida[chave] = limpo;
    }
    return saida;
  }
  if (_valorSensivelSnapshot(valor)) return undefined;
  return valor;
}


function _isSupabaseCollection(colecao) {
  return !!SUPABASE_TABLES[colecao];
}

/**
 * Bloco 7 (T7.1): decide, uma vez por boot, se a sessao atual pode ver rascunho.
 * Sem sessao -> nao. Sessao sem `pode_editar` -> nao. Erro de rede/RPC -> nao
 * (fail-closed). O painel admin chama `dbInit()` de novo apos o login, entao a
 * mesma resolucao passa a devolver `true` para admin/servidor.
 */
let _podeVerRascunhos = false;

/** True quando ha sessao com `pode_editar()` (admin ou servidor). */
let _acessoInterno = false;

/** True quando a sessao validada (com MFA quando exigido) pode ler todo o conteudo publicado. */
let _acessoLeitura = false;

/** True quando existe qualquer sessao com papel (admin, servidor ou consulta). */
let _autenticado = false;

/** True quando a sessao pode ler o conteudo publicado (qualquer papel). */
let _podeConsultar = false;

/** True quando a pagina e o index publico (nunca mostra rascunho). */
let _modoPublico = false;

/**
 * Situacao de MFA do usuario logado. Nao lanca: devolve ok:false em falha.
 * `precisaDesafiar` = tem fator verificado e o JWT ainda esta em aal1.
 * `precisaCadastrar` = admin ainda sem fator (o app exige o cadastro).
 */
async function _mfaSituacao() {
  if (!_sb?.auth?.mfa) {
    return { ok: false, erro: 'MFA indisponivel.', currentLevel: 'aal1', nextLevel: 'aal1', temFator: false, precisaDesafiar: false, precisaCadastrar: false, fatores: [] };
  }
  try {
    const [nivel, fatores] = await Promise.all([
      _sb.auth.mfa.getAuthenticatorAssuranceLevel(),
      _sb.auth.mfa.listFactors(),
    ]);
    if (nivel?.error) throw nivel.error;
    if (fatores?.error) throw fatores.error;
    const totp = (fatores?.data?.totp || []).filter((f) => f && f.status === 'verified');
    const currentLevel = nivel?.data?.currentLevel || 'aal1';
    const nextLevel = nivel?.data?.nextLevel || currentLevel;
    return {
      ok: true,
      currentLevel,
      nextLevel,
      temFator: totp.length > 0,
      precisaDesafiar: totp.length > 0 && currentLevel !== 'aal2',
      precisaCadastrar: totp.length === 0,
      fatores: totp,
    };
  } catch (e) {
    console.warn('[DB] Falha ao consultar MFA:', e);
    return { ok: false, erro: e?.message || 'Falha ao consultar MFA.', currentLevel: 'aal1', nextLevel: 'aal1', temFator: false, precisaDesafiar: false, precisaCadastrar: false, fatores: [] };
  }
}

/**
 * Resolve a sessao e o papel de UMA vez por boot. Diferente da resolucao
 * historica por `pode_editar()`, aqui o papel `consulta` tambem conta como
 * sessao autenticada. Admin com MFA pendente nao carrega dados (fail-closed).
 */
async function _resolverSessao() {
  const geracao = _geracaoAuth;
  _usuarioAtual = null;
  _autenticado = false;
  _podeConsultar = false;
  _acessoInterno = false;
  _acessoLeitura = false;
  DB.papel = null;
  if (!_sb) {
    DB.motivoUltimoAcesso = 'sem_sessao';
    return false;
  }
  try {
    const { data: sessao, error: erroSessao } = await _sb.auth.getSession();
    if (geracao !== _geracaoAuth) return false;
    if (erroSessao || !sessao?.session) {
      DB.motivoUltimoAcesso = erroSessao ? 'erro' : 'sem_sessao';
      return false;
    }
    _usuarioAtual = {
      id: sessao.session.user?.id || null,
      email: sessao.session.user?.email || '',
      nome: _nomeMetaUsuario(sessao.session.user),
    };
    const { data: papel, error: erroRpc } = await _sb.rpc('meu_papel');
    if (geracao !== _geracaoAuth) return false;
    if (erroRpc) {
      DB.motivoUltimoAcesso = 'erro';
      return false;
    }
    const valido = papel === 'admin' || papel === 'servidor' || papel === 'consulta';
    DB.papel = valido ? papel : null;
    if (!DB.papel) {
      DB.motivoUltimoAcesso = 'sem_permissao';
      return false;
    }
    _autenticado = true;
    _podeConsultar = true;
    _acessoInterno = papel === 'admin' || papel === 'servidor';
    if (papel === 'admin') {
      const mfa = await _mfaSituacao();
      if (geracao !== _geracaoAuth) return false;
      if (!mfa.ok) {
        DB.motivoUltimoAcesso = 'erro';
        return false;
      }
      if (mfa.precisaDesafiar || mfa.precisaCadastrar) {
        DB.motivoUltimoAcesso = 'mfa_pendente';
        return false;
      }
    }
    _acessoLeitura = true;
    DB.motivoUltimoAcesso = 'ok';
    return true;
  } catch (e) {
    if (geracao !== _geracaoAuth) return false;
    console.warn('[DB] Falha ao resolver a sessao:', e);
    DB.motivoUltimoAcesso = 'erro';
    return false;
  }
}

/** Dados basicos do usuario logado: { id, email, nome } ou null. */
let _usuarioAtual = null;

function _nomeMetaUsuario(user) {
  const meta = user?.user_metadata || {};
  return meta.nome || meta.name || meta.full_name || '';
}

/**
 * Geracao da sessao. Cada boot/logout incrementa; cargas iniciadas na geracao
 * anterior sao descartadas para nao gravar dados de staff no cache anonimo.
 */
let _geracaoAuth = 0;

async function _resolverAcessoInterno() {
  _usuarioAtual = null;
  if (!_sb) {
    DB.motivoUltimoAcesso = 'sem_sessao';
    return false;
  }
  try {
    const { data: sessao, error: erroSessao } = await _sb.auth.getSession();
    if (erroSessao || !sessao?.session) {
      DB.motivoUltimoAcesso = erroSessao ? 'erro' : 'sem_sessao';
      return false;
    }
    _usuarioAtual = {
      id: sessao.session.user?.id || null,
      email: sessao.session.user?.email || '',
      nome: _nomeMetaUsuario(sessao.session.user),
    };
    const { data: podeEditar, error: erroRpc } = await _sb.rpc('pode_editar');
    if (erroRpc) {
      DB.motivoUltimoAcesso = 'erro';
      return false;
    }
    DB.motivoUltimoAcesso = podeEditar === true ? 'ok' : 'sem_permissao';
    return podeEditar === true;
  } catch (e) {
    console.warn('[DB] Falha ao verificar acesso interno; aplicando visao publica.', e);
    DB.motivoUltimoAcesso = 'erro';
    return false;
  }
}

async function _resolverPodeVerRascunhos() {
  return _resolverAcessoInterno();
}

function _createSupabaseClient() {
  const factory = window.supabase?.createClient;
  if (!factory || !DB_CONFIG.SUPABASE_URL || !DB_CONFIG.SUPABASE_KEY) return null;
  return factory(DB_CONFIG.SUPABASE_URL, DB_CONFIG.SUPABASE_KEY);
}

const PUBLISH_STATUS = {
  PUBLISHED: 'published',
  DRAFT: 'draft',
};

function _normalizePublishStatus(value) {
  // Fail-closed: só 'published' explícito publica. Ausente, vazio ou valor
  // desconhecido fica em rascunho — nunca aparece no site público por engano.
  return value === PUBLISH_STATUS.PUBLISHED
    ? PUBLISH_STATUS.PUBLISHED
    : PUBLISH_STATUS.DRAFT;
}

function _withPublishStatus(registro) {
  if (!registro || typeof registro !== 'object' || Array.isArray(registro)) return registro;
  return {
    ...registro,
    publish_status: _normalizePublishStatus(registro.publish_status),
  };
}

function _normalizeCollectionRecord(colecao, row) {
  return _normalizeSupabaseRow(colecao, _withPublishStatus(row));
}

function _normalizeCollectionData(colecao, lista) {
  if (!Array.isArray(lista)) return [];
  return lista.map(item => _normalizeCollectionRecord(colecao, item));
}

function _normalizeDbCollections() {
  if (!_db || typeof _db !== 'object') return;
  Object.keys(SUPABASE_TABLES).forEach((colecao) => {
    _db[colecao] = _normalizeCollectionData(colecao, _db[colecao]);
  });
}

/**
 * Migração de formato antigo.
 *
 * `dados.js` e localStorage gravados ANTES de `publish_status` existir não têm
 * o campo. Esses registros já eram exibidos no site, então a migração os marca
 * como 'published' uma vez, preservando o que o usuário já via.
 *
 * Isto vale SOMENTE para dados locais (dados.js / localStorage). Linha vinda do
 * Supabase não passa por aqui: se vier sem status, é rascunho.
 */
function _migrarPublishStatusLegado(colecoes) {
  if (!colecoes || typeof colecoes !== 'object') return;
  Object.keys(SUPABASE_TABLES).forEach((colecao) => {
    const lista = colecoes[colecao];
    if (!Array.isArray(lista)) return;
    lista.forEach((registro) => {
      if (!registro || typeof registro !== 'object' || Array.isArray(registro)) return;
      const status = registro.publish_status;
      if (status === undefined || status === null || status === '') {
        registro.publish_status = PUBLISH_STATUS.PUBLISHED;
      }
    });
  });
}

function _normalizeSupabaseRow(colecao, row) {
  if (!row) return row;
  const normalizado = _normalizarCamposSupabase(colecao, row);
  // Bloco 8 (T8.5): preserva updated_at mesmo nos casos que montam o objeto
  // campo a campo (sem spread), para a deteccao de conflito funcionar.
  if (normalizado && typeof normalizado === 'object' && !Array.isArray(normalizado) && 'updated_at' in row) {
    return { ...normalizado, updated_at: row.updated_at };
  }
  return normalizado;
}

function _normalizarCamposSupabase(colecao, row) {
  switch (colecao) {
    case 'funcionarios':
      return {
        ...row,
        setor: row.setor || row.lotacao || '',
        lotacao: row.lotacao || row.setor || '',
        foto: row.foto || '',
        foto_storage_path: row.foto_storage_path || '',
        foto_storage_bucket: row.foto_storage_bucket || STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET,
      };
    case 'veiculos':
      return {
        ...row,
        icone: row.icone || 'ph-truck',
        cor: row.cor || '#5c7a3d',
        cor_veiculo: row.cor_veiculo || '',
        motorista: row.motorista || row.motoristas || '',
        motoristas: row.motoristas || row.motorista || '',
        motorista_ids: Array.isArray(row.motorista_ids) ? row.motorista_ids : [],
        obs: row.obs || row.observacoes || '',
        observacoes: row.observacoes || row.obs || '',
        arquivo_ids: Array.isArray(row.arquivo_ids) ? row.arquivo_ids : [],
      };
    case 'agendaEventos':
      return {
        ...row,
        desc: row.desc || row.descricao || '',
        descricao: row.descricao || row.desc || '',
      };
    case 'avisos':
      return {
        ...row,
        desc: row.desc || row.descricao || '',
        descricao: row.descricao || row.desc || '',
      };
    case 'infoJuridico':
    case 'infoMunicipio':
      return {
        ...row,
        badge: row.badge || row.tag || '',
        tag: row.tag || row.badge || '',
        campos: Array.isArray(row.campos) ? row.campos : [],
      };
    case 'infoOrgaos':
      return {
        ...row,
        campos: Array.isArray(row.campos) ? row.campos : [],
      };
    case 'servicos':
      return {
        ...row,
        categoria_outro: row.categoria_outro || '',
        documentos: Array.isArray(row.documentos) ? row.documentos : [],
        obs: row.obs || '',
        processos_ids: Array.isArray(row.processos_ids) ? row.processos_ids : [],
      };
    case 'sistemas':
      return {
        ...row,
        manuais_ids: Array.isArray(row.manuais_ids) ? row.manuais_ids : [],
        processos_ids: Array.isArray(row.processos_ids) ? row.processos_ids : [],
      };
    case 'acessoRapido':
      return {
        ...row,
        descricao: row.descricao || '',
        coringa: !!row.coringa,
      };
    case 'arquivos':
      return {
        ...row,
        tags: Array.isArray(row.tags) ? row.tags : [],
        url: row.url || '',
        arquivo_data: row.arquivo_data || '',
        arquivo_nome: row.arquivo_nome || '',
        storage_path: row.storage_path || '',
        storage_bucket: row.storage_bucket || STORAGE_CONFIG.ARQUIVOS_BUCKET,
        permitir_preview_office: row.permitir_preview_office === true,
      };
    case 'manuais':
      return {
        ...row,
        descricao: row.descricao || '',
        observacoes: row.observacoes || '',
        passos: Array.isArray(row.passos) ? row.passos : [],
        documentos: Array.isArray(row.documentos) ? row.documentos : [],
      };
    case 'processos':
      return {
        ...row,
        descricao: row.descricao || '',
        etapas: Array.isArray(row.etapas) ? row.etapas : [],
      };
    default:
      return { ...row };
  }
}

function _toSupabasePayload(colecao, registro) {
  switch (colecao) {
    case 'funcionarios':
      return {
        id: registro.id,
        nome: registro.nome || null,
        matricula: registro.matricula || null,
        cargo: registro.cargo || null,
        lotacao: registro.lotacao || registro.setor || null,
        vinculo: registro.vinculo || null,
        orgao: registro.orgao || null,
        data_admissao: registro.data_admissao || null,
        telefone: registro.telefone || null,
        email: registro.email || null,
        cpf: registro.cpf || null,
        departamento: registro.departamento || null,
        descricao: registro.descricao || null,
        foto: registro.foto || null,
        foto_storage_path: registro.foto_storage_path || null,
        foto_storage_bucket: registro.foto_storage_bucket || null,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'veiculos':
      return {
        id: registro.id,
        nome: registro.nome || null,
        tipo: registro.tipo || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        marca: registro.marca || null,
        modelo: registro.modelo || null,
        ano: registro.ano || null,
        cor_veiculo: registro.cor_veiculo || null,
        placa: registro.placa || null,
        patrimonio: registro.patrimonio || null,
        chassi: registro.chassi || null,
        renavam: registro.renavam || null,
        combustivel: registro.combustivel || null,
        situacao: registro.situacao || null,
        localizacao: registro.localizacao || null,
        motoristas: registro.motoristas || registro.motorista || null,
        motorista_ids: Array.isArray(registro.motorista_ids) ? registro.motorista_ids : [],
        observacoes: registro.observacoes || registro.obs || null,
        arquivo_ids: Array.isArray(registro.arquivo_ids) ? registro.arquivo_ids : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'escalaFerias':
      return {
        id: registro.id,
        funcionario_id: registro.funcionario_id || null,
        nome: registro.nome || null,
        cargo: registro.cargo || null,
        periodo_inicio: registro.periodo_inicio || null,
        periodo_fim: registro.periodo_fim || null,
        status: registro.status || null,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'agendaEventos':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        data: registro.data || null,
        data_fim: registro.data_fim || null,
        hora: registro.hora || null,
        hora_fim: registro.hora_fim || null,
        tipo: registro.tipo || null,
        local: registro.local || null,
        descricao: registro.descricao || registro.desc || null,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'infoJuridico':
    case 'infoMunicipio':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        badge: registro.badge || null,
        tag: registro.tag || null,
        campos: Array.isArray(registro.campos) ? registro.campos : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'infoOrgaos':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        nome_completo: registro.nome_completo || null,
        atribuicao: registro.atribuicao || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        campos: Array.isArray(registro.campos) ? registro.campos : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'servicos':
      return {
        id: registro.id,
        nome: registro.nome || null,
        categoria: registro.categoria || null,
        categoria_outro: registro.categoria_outro || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        descricao: registro.descricao || null,
        publico: registro.publico || null,
        como_solicitar: registro.como_solicitar || null,
        prazo: registro.prazo || null,
        obs: registro.obs || null,
        documentos: Array.isArray(registro.documentos) ? registro.documentos : [],
        processos_ids: Array.isArray(registro.processos_ids) ? registro.processos_ids : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'sistemas':
      return {
        id: registro.id,
        nome: registro.nome || null,
        nome_completo: registro.nome_completo || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        descricao: registro.descricao || null,
        url: registro.url || null,
        acesso: registro.acesso || null,
        orgao: registro.orgao || null,
        manuais_ids: Array.isArray(registro.manuais_ids) ? registro.manuais_ids : [],
        processos_ids: Array.isArray(registro.processos_ids) ? registro.processos_ids : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'avisos':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        tipo: registro.tipo || null,
        local: registro.local || null,
        descricao: registro.descricao || registro.desc || null,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'acessoRapido':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        url: registro.url || null,
        descricao: registro.descricao || null,
        icone: registro.icone || null,
        cor: registro.cor || null,
        coringa: !!registro.coringa,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'arquivos':
      return {
        id: registro.id,
        nome: registro.nome || null,
        tipo: registro.tipo || null,
        tags: Array.isArray(registro.tags) ? registro.tags : [],
        url: registro.url || null,
        arquivo_data: registro.arquivo_data || null,
        arquivo_nome: registro.arquivo_nome || null,
        storage_path: registro.storage_path || null,
        storage_bucket: registro.storage_bucket || null,
        permitir_preview_office: registro.permitir_preview_office === true,
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'manuais':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        categoria: registro.categoria || null,
        descricao: registro.descricao || null,
        observacoes: registro.observacoes || null,
        passos: Array.isArray(registro.passos) ? registro.passos : [],
        documentos: Array.isArray(registro.documentos) ? registro.documentos : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    case 'processos':
      return {
        id: registro.id,
        titulo: registro.titulo || null,
        categoria: registro.categoria || null,
        descricao: registro.descricao || null,
        etapas: Array.isArray(registro.etapas) ? registro.etapas : [],
        publish_status: _normalizePublishStatus(registro.publish_status),
      };
    default:
      return _withPublishStatus(registro);
  }
}

/** Colunas do SELECT conforme o perfil. `arquivos` mantem a lista historica. */
function _colunasDaColecao(colecao, interno) {
  if (colecao === 'arquivos') {
    return 'id,nome,tipo,tags,url,arquivo_nome,storage_path,storage_bucket,permitir_preview_office,publish_status'
      + (interno ? ',updated_at' : '');
  }
  if (interno) return '*';
  return CAMPOS_PUBLICOS[colecao] || '*';
}

async function _loadSupabaseCollection(colecao) {
  if (!_sb || !_isSupabaseCollection(colecao)) return;
  const geracao = _geracaoAuth;

  const podeLerTudo = _acessoLeitura || _acessoInterno;
  // Colecao interna (escala) nao e buscada no modo publico. Zera para nao
  // herdar o snapshot do dados.js/localStorage.
  if (!podeLerTudo && COLECOES_INTERNAS.has(colecao)) {
    _db[colecao] = [];
    return;
  }

  const tabela = SUPABASE_TABLES[colecao];
  const columns = _colunasDaColecao(colecao, podeLerTudo);
  let consulta = _sb.from(tabela).select(columns);
  // Bloco 7 (T7.1): segunda camada do gate de rascunho. A RLS ja bloqueia o
  // anonimo; aqui evitamos ate o download do rascunho. Fail-closed: na duvida
  // (_podeVerRascunhos=false), filtra por publicado.
  if (!_podeVerRascunhos) consulta = consulta.eq('publish_status', 'published');
  const { data, error } = await consulta.order('id', { ascending: true });
  // Logout/login durante a consulta: a resposta pertence a outra identidade.
  if (geracao !== _geracaoAuth) return;
  if (error) throw error;
  _db[colecao] = _normalizeCollectionData(colecao, data || []);
}

/**
 * Carrega varias colecoes sem que uma falha derrube as demais.
 *
 * Caso tipico: o anon recebe 403 em uma colecao restrita. O boot segue com as
 * outras. So rejeita quando TODAS falham, o que indica Supabase fora do ar e
 * justifica o fallback local.
 */
async function _carregarColecoesSupabase(colecoes) {
  const geracao = _geracaoAuth;
  const resultados = await Promise.allSettled(
    colecoes.map((colecao) => _loadSupabaseCollection(colecao))
  );
  // Outro boot/login/logout aconteceu: nao mexe no _db da geracao nova.
  if (geracao !== _geracaoAuth) return resultados;
  const falhas = resultados.filter((resultado) => resultado.status === 'rejected');
  if (resultados.length > 0 && falhas.length === resultados.length) {
    throw falhas[0].reason;
  }
  const semSnapshot = [];

  resultados.forEach((resultado, indice) => {
    if (resultado.status !== 'rejected') return;
    const colecao = colecoes[indice];
    const codigo = String(resultado.reason?.code || '');
    const status = Number(resultado.reason?.status || 0);
    const negado = codigo === '42501' || codigo === 'PGRST301'
      || status === 401 || status === 403;
    // Negado: zera (perfil sem acesso). Falha transitoria: mantem o snapshot
    // de dados.js em vez de sumir com a lista inteira.
    if (negado) {
      _db[colecao] = [];
    } else if (!_db[colecao]) {
      semSnapshot.push(colecao);
    }
    console.warn(
      '[DB] Colecao indisponivel para este perfil:',
      resultado.reason?.message || resultado.reason
    );
  });

  // Falha transitoria sem snapshot em memoria: carrega o fallback uma vez.
  if (semSnapshot.length) {
    const carregou = await _carregarDadosFallback();
    semSnapshot.forEach((colecao) => {
      const snapshot = carregou ? window.DADOS_INICIAIS?.[colecao] : null;
      _db[colecao] = Array.isArray(snapshot) ? JSON.parse(JSON.stringify(snapshot)) : [];
    });
  }

  return resultados;
}

async function _refreshSupabaseCollectionsForExport() {
  if (!_sb) return;
  await Promise.all(Object.keys(SUPABASE_TABLES).map(colecao => _loadSupabaseCollection(colecao)));
  _persistLocal();
  _notifyCollectionUpdated('arquivos');
}

async function _refreshSupabaseCollection(colecao) {
  if (!_sb || !_isSupabaseCollection(colecao)) return;
  await _loadSupabaseCollection(colecao);
  _persistLocal();
  _notifyCollectionUpdated(colecao);
}

/**
 * Bloco 8 (T8.1): rastreia cada escrita remota para que a UI possa esperar a
 * resposta real do banco antes de dizer "salvo".
 */
const _escritasPendentes = new Map();

function _chaveEscrita(colecao, id) {
  return `${colecao}:${id}`;
}

function _registrarEscrita(colecao, id, promessa) {
  const chave = _chaveEscrita(colecao, id);
  _escritasPendentes.set(chave, promessa);
  promessa.finally(() => {
    if (_escritasPendentes.get(chave) === promessa) _escritasPendentes.delete(chave);
  });
  return promessa;
}

function _confirmacaoDaEscrita(colecao, id) {
  return _escritasPendentes.get(_chaveEscrita(colecao, id)) || Promise.resolve({ ok: true });
}

/**
 * Bloco 8 (T8.2): fila de escrita offline.
 * Guarda a operacao que falhou por motivo transitorio (rede/5xx) e tenta de
 * novo no boot e quando o navegador volta a ficar online, sem duplicar.
 */
function _erroTransiente(error) {
  const codigo = String(error?.code || '');
  if (!codigo) return true; // erro de rede/timeout nao tem code
  if (codigo.startsWith('22') || codigo.startsWith('23')) return false; // dados invalidos
  if (codigo === '42501' || codigo === 'PGRST301' || codigo === 'PGRST204') return false; // permissao/coluna
  return true;
}

/** Identidade dona do cache local. Visitante anonimo usa "anon". */
function _uidCache() {
  if (_usuarioAtual?.id) return _usuarioAtual.id;
  // Sem sessao: o index publico usa "anon"; o admin local usa "local" para
  // nao contaminar o cache que o index le no fallback offline.
  return _modoPublico ? 'anon' : 'local';
}

/** Chave do snapshot local, separada por identidade. */
function _chaveCacheDb() {
  return `${DB_CONFIG.LS_KEY}:${_uidCache()}`;
}

/** Chave dos metadados do cache (Fase 2.2): {salvoEm, papel, atualizadoEm}. */
function _chaveMetaCache(uid) {
  return `${DB_CONFIG.META_LS_KEY}:${uid}`;
}

function _lerMetaCache(uid) {
  if (!uid) return null;
  try {
    const bruto = localStorage.getItem(_chaveMetaCache(uid));
    if (!bruto) return null;
    const meta = JSON.parse(bruto);
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
    return meta;
  } catch {
    return null;
  }
}

function _gravarMetaCache() {
  if (!_usuarioAtual?.id) return;
  try {
    localStorage.setItem(_chaveMetaCache(_usuarioAtual.id), JSON.stringify({
      salvoEm: _salvoEm,
      papel: DB.papel || null,
      atualizadoEm: new Date(_salvoEm || Date.now()).toISOString(),
    }));
  } catch (e) {
    console.warn('[DB] Falha ao gravar metadados do cache:', e);
  }
}

/** Tenta descobrir a identidade de uma sessao local do Supabase sem rede. */
function _uidSessaoLocalSupabase() {
  try {
    const ref = (DB_CONFIG.SUPABASE_URL.match(/^https?:\/\/([^.]+)/) || [])[1];
    if (!ref) return null;
    const bruto = localStorage.getItem(`sb-${ref}-auth-token`);
    if (!bruto) return null;
    const dados = JSON.parse(bruto);
    const sessao = dados?.currentSession || dados;
    const uid = sessao?.user?.id || dados?.user?.id || null;
    if (!uid) return null;
    const expira = Number(sessao?.expires_at || dados?.expires_at || 0);
    if (expira && expira * 1000 < Date.now()) return null;
    return uid;
  } catch {
    return null;
  }
}

/** Chave da fila de escritas pendentes, separada por identidade. */
function _chavePendentes() {
  return `${DB_CONFIG.PENDING_WRITES_KEY}:${_uidCache()}`;
}

/** Remove o cache (e a fila) de uma identidade, inclusive chaves antigas. */
function _limparCacheIdentidade(uid) {
  try {
    const identidade = uid || 'anon';
    [
      `${DB_CONFIG.LS_KEY}:${identidade}`,
      `${DB_CONFIG.PENDING_WRITES_KEY}:${identidade}`,
      `${DB_CONFIG.META_LS_KEY}:${identidade}`,
      `${DB_CONFIG.LS_KEY}:local`,
      `${DB_CONFIG.PENDING_WRITES_KEY}:local`,
      `${DB_CONFIG.LS_KEY}:anon`,
      `${DB_CONFIG.PENDING_WRITES_KEY}:anon`,
      `${DB_CONFIG.META_LS_KEY}:local`,
      `${DB_CONFIG.META_LS_KEY}:anon`,
      DB_CONFIG.LS_KEY,
      DB_CONFIG.PENDING_WRITES_KEY,
      DB_CONFIG.LEGACY_LS_KEY,
    ].forEach((chave) => localStorage.removeItem(chave));
  } catch (e) {
    console.warn('[DB] Falha ao limpar o cache local:', e);
  }
}

function _lerPendentes() {
  try {
    const chave = _chavePendentes();
    let bruto = localStorage.getItem(chave);
    // Migra a fila global antiga uma unica vez, so no admin. No index publico
    // ela pode conter payload de staff e nao deve ir para o cache anonimo.
    if (!bruto && !_modoPublico) {
      const legado = localStorage.getItem(DB_CONFIG.PENDING_WRITES_KEY);
      if (legado) {
        localStorage.setItem(chave, legado);
        localStorage.removeItem(DB_CONFIG.PENDING_WRITES_KEY);
        bruto = legado;
      }
    }
    const lista = JSON.parse(bruto || '[]');
    return Array.isArray(lista) ? lista : [];
  } catch {
    return [];
  }
}

function _gravarPendentes(lista) {
  try {
    localStorage.setItem(_chavePendentes(), JSON.stringify(lista));
  } catch (e) {
    console.warn('[DB] Nao foi possivel gravar a fila de escritas pendentes:', e);
  }
  _emitStatusChanged();
}

function _enfileirarPendente(item) {
  if (!item || !_isSupabaseCollection(item.colecao)) return;
  const lista = _lerPendentes();
  const chave = `${item.op}:${item.colecao}:${item.id ?? ''}`;
  const existente = lista.findIndex(x => `${x.op}:${x.colecao}:${x.id ?? ''}` === chave);
  if (existente >= 0) lista[existente] = item;
  else lista.push(item);
  _gravarPendentes(lista);
}

async function _executarPendente(item) {
  if (!_sb || !_isSupabaseCollection(item.colecao)) return { ok: false, transiente: true };
  const tabela = SUPABASE_TABLES[item.colecao];
  let requisicao;
  if (item.op === 'delete') {
    requisicao = _sb.from(tabela).delete().eq('id', item.id);
  } else if (item.op === 'update') {
    let reqUpdate = _sb.from(tabela).update(item.payload).eq('id', item.id);
    if (item.updatedAtAnterior) {
      reqUpdate = reqUpdate.eq('updated_at', item.updatedAtAnterior).select('id');
    }
    requisicao = reqUpdate;
  } else if (item.payload && item.payload.id != null) {
    requisicao = _sb.from(tabela).upsert(item.payload, { onConflict: 'id' });
  } else {
    requisicao = _sb.from(tabela).insert(item.payload);
  }
  try {
    const { data, error } = await Promise.resolve(requisicao);
    if (error) return { ok: false, transiente: _erroTransiente(error), error };
    if (item.op === 'update' && item.updatedAtAnterior && Array.isArray(data) && data.length === 0) {
      return {
        ok: false,
        transiente: false,
        conflito: true,
        error: {
          code: 'CONFLITO',
          message: 'Registro alterado por outro usuário; recarregue.',
        },
      };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, transiente: true, error };
  }
}

async function _reprocessarPendentes() {
  if (!_sb) return;
  const pendentes = _lerPendentes();
  if (!pendentes.length) return;
  const restantes = [];
  const colecoes = new Set();
  let conflitoMsg = '';
  for (const item of pendentes) {
    const resultado = await _executarPendente(item);
    if (resultado.ok) {
      colecoes.add(item.colecao);
    } else if (resultado.conflito) {
      conflitoMsg = resultado.error?.message || 'Registro alterado por outro usuário; recarregue.';
      colecoes.add(item.colecao);
      console.warn(`[DB] Conflito no replay de ${item.colecao}:${item.id}:`, conflitoMsg);
    } else if (resultado.transiente) {
      restantes.push(item);
    } else {
      console.warn('[DB] Escrita pendente descartada (erro permanente):', item, resultado.error);
    }
  }
  if (conflitoMsg) {
    _setDbStatus({
      provider: 'supabase',
      supabaseConnected: true,
      offline: false,
      lastError: conflitoMsg,
      ultimoConflito: conflitoMsg,
    });
  }
  _gravarPendentes(restantes);
  for (const colecao of colecoes) {
    await _refreshSupabaseCollection(colecao).catch((e) => {
      console.warn(`[DB] Falha ao recarregar ${colecao} apos replay da fila:`, e);
    });
  }
  if (colecoes.size) _persistLocal();
}

/**
 * Envia uma operacao ao Supabase e devolve `{ ok, error }` (nunca rejeita).
 * O status do banco e a recarga da colecao continuam centralizados aqui.
 */
function _enviarParaSupabase(colecao, tipo, id, registro, opcoes = {}) {
  if (!_sb || !_isSupabaseCollection(colecao)) return Promise.resolve({ ok: true, skipped: true });
  const tabela = SUPABASE_TABLES[colecao];
  const payload = tipo === 'delete' ? null : _toSupabasePayload(colecao, registro);
  // Na fila offline o insert carrega o id temporario para o replay ser
  // idempotente (upsert); no envio online o id e gerado pelo banco.
  const payloadFila = (tipo === 'insert' && opcoes.idTemporario != null && payload)
    ? { ...payload, id: opcoes.idTemporario }
    : payload;
  let requisicao;

  if (tipo === 'insert') {
    const { id: _idIgnorado, ...semId } = payload;
    requisicao = _sb.from(tabela).insert(semId).select('id').single();
  } else if (tipo === 'update') {
    requisicao = _sb.from(tabela).update(payload).eq('id', id);
    if (opcoes.updatedAtAnterior) {
      requisicao = requisicao.eq('updated_at', opcoes.updatedAtAnterior);
    }
    requisicao = requisicao.select('id');
  } else {
    requisicao = _sb.from(tabela).delete().eq('id', id);
  }

  return Promise.resolve(requisicao)
    .then(({ data, error }) => {
      if (error) {
        const transiente = _erroTransiente(error);
        _setDbStatus({
          provider: 'local',
          supabaseConnected: false,
          writesReachSupabase: false,
          offline: transiente,
          lastError: error.message || `Falha ao gravar em ${tabela}.`,
        });
        console.error(`[DB] Falha ao gravar em ${tabela} (${tipo} ${id}):`, error);
        if (transiente) {
          _enfileirarPendente({ op: tipo, colecao, id, payload: payloadFila, ts: Date.now(), updatedAtAnterior: opcoes.updatedAtAnterior || null });
          return { ok: false, error, enfileirado: true };
        }
        return { ok: false, error };
      }

      // T8.5: update filtrado pelo updated_at esperado nao achou a linha =
      // outro editor salvou antes. Nao enfileira (nao adianta repetir).
      if (tipo === 'update' && opcoes.updatedAtAnterior && Array.isArray(data) && data.length === 0) {
        const conflito = {
          code: 'CONFLITO',
          message: 'O registro foi alterado por outro usuario. Recarregue e edite novamente.',
        };
        _setDbStatus({ provider: 'local', lastError: conflito.message, ultimoConflito: conflito.message });
        console.warn(`[DB] Conflito de edicao em ${tabela}:${id}`);
        _refreshSupabaseCollection(colecao).catch((refreshError) => {
          console.warn(`[DB] Falha ao recarregar ${tabela} apos conflito:`, refreshError);
        });
        return { ok: false, error: conflito, conflito: true };
      }

      _setDbStatus({
        provider: 'supabase',
        supabaseConnected: true,
        writesReachSupabase: true,
        offline: false,
        lastError: '',
        ultimoConflito: '',
      });
      _refreshSupabaseCollection(colecao).catch((refreshError) => {
        console.warn(`[DB] Falha ao recarregar ${tabela} apos ${tipo}:`, refreshError);
      });
      return { ok: true, id: tipo === 'insert' ? data?.id : null };
    })
    .catch((error) => {
      _setDbStatus({
        provider: 'local',
        supabaseConnected: false,
        writesReachSupabase: false,
        offline: true,
        lastError: error?.message || `Falha ao gravar em ${tabela}.`,
      });
      console.error(`[DB] Erro inesperado ao gravar em ${tabela} (${tipo} ${id}):`, error);
      _enfileirarPendente({ op: tipo, colecao, id, payload: payloadFila, ts: Date.now(), updatedAtAnterior: opcoes.updatedAtAnterior || null });
      return { ok: false, error, enfileirado: true };
    });
}

/**
 * Inicializa o banco.
 * Retorna uma Promise que resolve quando os dados estão prontos.
 * O script.js chama DB.init().then(() => renderApp()).
 */
async function dbInit(opcoes = {}) {
  const escopo = opcoes.escopo === 'publico' ? 'publico' : 'admin';
  _modoPublico = escopo === 'publico';
  const pronto = DB_CONFIG.USE_SUPABASE
    ? await _initSupabase(escopo)
    : await _initLocal();

  // No fallback local o _initSupabase nao chega a assinar as URLs do Storage.
  // Sem isso, manual/arquivo carregam do localStorage com path, mas sem
  // imagem_url_assinada/url_assinada (bucket privado) e o publico nao ve
  // imagem nem preview. Assinar aqui cobre os dois caminhos; no caminho
  // Supabase as URLs ja estao no cache e a chamada e praticamente gratuita.
  if (_sb) {
    try {
      await DB.resolveStorageUrls();
    } catch (erro) {
      console.warn('[DB] Falha ao assinar URLs do Storage no boot:', erro);
    }
  }

  return pronto;
}

/**
 * Carrega `dados.js` sob demanda (fase 1.2 do plano de evolucao).
 *
 * O arquivo e a rede de seguranca para quando o Supabase nao responde; no
 * caminho normal ele nao pesa no boot. A promessa e memoizada para que boot,
 * retry e falha parcial reaproveitem a mesma injecao (e liberada se falhar).
 */
let _dadosFallbackPromessa = null;

function _carregarDadosFallback() {
  if (window.DADOS_INICIAIS) return Promise.resolve(true);
  if (_dadosFallbackPromessa) return _dadosFallbackPromessa;

  _dadosFallbackPromessa = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'dados.js';
    script.async = true;
    // Se a carga falhar, libera a promessa: um retry (login, volta da rede)
    // ainda pode carregar o fallback nesta mesma sessao.
    const concluir = (ok) => {
      if (!ok) _dadosFallbackPromessa = null;
      resolve(ok);
    };
    script.onload = () => concluir(!!window.DADOS_INICIAIS);
    script.onerror = () => {
      console.warn('[DB] Falha ao carregar dados.js (fallback).');
      concluir(false);
    };
    document.head.appendChild(script);
  });

  return _dadosFallbackPromessa;
}

function _initLocal() {
  _geracaoAuth += 1;
  _acessoInterno = false;
  _acessoLeitura = false;
  _podeVerRascunhos = false;
  _usuarioAtual = null;

  // Index publico nunca le a chave global antiga: ela pode conter dados de uma
  // sessao admin. O cache publico fica em smader_db_v1:anon.
  if (_modoPublico) {
    localStorage.removeItem(DB_CONFIG.LS_KEY);
    localStorage.removeItem(DB_CONFIG.LEGACY_LS_KEY);
  }

  // 1. Tenta a chave atual, escopada por identidade
  const saved = localStorage.getItem(_chaveCacheDb());
  if (saved) {
    try {
      _db = JSON.parse(saved);
      _migrarPublishStatusLegado(_db);
      _ensureAppConfig();
      _normalizeDbCollections();
      _applyLocalAppConfig();
      // Apos a primeira leitura escopada, a chave global antiga nao e mais
      // necessaria (e pode conter PII).
      localStorage.removeItem(DB_CONFIG.LS_KEY);
      localStorage.removeItem(DB_CONFIG.LEGACY_LS_KEY);
      console.info('[DB] Dados carregados do localStorage (identidade).');
      return Promise.resolve();
    } catch (e) {
      console.warn('[DB] localStorage atual corrompido. Tentando migração/backup.');
    }
  }

  // 2. Compatibilidade: migra a chave global/antiga para a chave por identidade
  const legacySaved = localStorage.getItem(DB_CONFIG.LS_KEY)
    || localStorage.getItem(DB_CONFIG.LEGACY_LS_KEY);
  if (legacySaved) {
    try {
      _db = JSON.parse(legacySaved);
      _migrarPublishStatusLegado(_db);
      _ensureAppConfig();
      _normalizeDbCollections();
      _applyLocalAppConfig();
      _persistLocal();
      localStorage.removeItem(DB_CONFIG.LEGACY_LS_KEY);
      localStorage.removeItem(DB_CONFIG.LS_KEY);
      console.info('[DB] Dados migrados para a chave por identidade.');
      return Promise.resolve();
    } catch (e) {
      console.warn('[DB] localStorage legado corrompido. Usando dados padrão.');
    }
  }

  // 3. Fallback: dados iniciais de dados.js (carregado sob demanda)
  return _carregarDadosFallback().then((disponivel) => {
    if (!disponivel) {
      console.error('[DB] dados.js indisponível; iniciando com a base vazia.');
      _db = {};
      _ensureAppConfig();
      return;
    }
    _db = JSON.parse(JSON.stringify(window.DADOS_INICIAIS)); // deep clone
    _migrarPublishStatusLegado(_db);
    _ensureAppConfig();
    _normalizeDbCollections();
    _applyLocalAppConfig();
    console.info('[DB] Dados carregados de dados.js (padrão).');
  });
}

/**
 * Fase 2.2: boot pela cache da identidade quando o Supabase da timeout.
 * So abre dados se existirem cache + meta da mesma identidade local; nunca
 * usa dados.js nem cache de outra pessoa/sem sessao.
 */
function _aplicarFallbackOfflineBoot(escopo = 'publico') {
  const uid = _usuarioAtual?.id || _uidSessaoLocalSupabase();
  const meta = uid ? _lerMetaCache(uid) : null;
  const cacheBruto = uid ? localStorage.getItem(`${DB_CONFIG.LS_KEY}:${uid}`) : null;
  const papel = meta?.papel;
  const papelValido = papel === 'admin' || papel === 'servidor' || papel === 'consulta';

  if (uid && meta && papelValido && cacheBruto) {
    try {
      const dados = JSON.parse(cacheBruto);
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
        throw new Error('cache invalido');
      }
      if (!_usuarioAtual) _usuarioAtual = { id: uid, email: '', nome: '' };
      _db = dados;
      _migrarPublishStatusLegado(_db);
      _ensureAppConfig();
      _normalizeDbCollections();
      _applyLocalAppConfig();
      DB.papel = papel;
      _autenticado = true;
      _podeConsultar = true;
      _acessoLeitura = true;
      _acessoInterno = papel === 'admin' || papel === 'servidor';
      _podeVerRascunhos = escopo === 'admin' && _acessoInterno;
      _salvoEm = Number(meta.salvoEm) || null;

      if (escopo === 'admin' && !_acessoInterno) {
        DB.motivoUltimoAcesso = 'sem_permissao_admin';
        _db = {};
        _setDbStatus({
          provider: 'local',
          supabaseConfigured: true,
          supabaseConnected: false,
          writesReachSupabase: false,
          offline: true,
          lastError: 'Sem conexão.',
        });
        return Promise.resolve();
      }

      DB.motivoUltimoAcesso = 'offline_cache';
      _setDbStatus({
        provider: 'local',
        supabaseConfigured: true,
        supabaseConnected: false,
        writesReachSupabase: false,
        offline: true,
        lastError: 'Sem conexão — usando dados locais.',
      });
      console.info('[DB] Sem conexão: usando cache local da sessão.');
      return Promise.resolve();
    } catch (e) {
      console.warn('[DB] Cache offline invalido; descartando.', e);
    }
  }

  _db = {};
  _ensureAppConfig();
  _normalizeDbCollections();
  _autenticado = false;
  _podeConsultar = false;
  _acessoLeitura = false;
  _acessoInterno = false;
  _podeVerRascunhos = false;
  DB.papel = null;
  if (uid) {
    DB.motivoUltimoAcesso = 'offline_sem_cache';
  } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    DB.motivoUltimoAcesso = 'offline_sem_sessao';
  } else {
    DB.motivoUltimoAcesso = 'erro';
  }
  _setDbStatus({
    provider: 'local',
    supabaseConfigured: true,
    supabaseConnected: false,
    writesReachSupabase: false,
    offline: true,
    lastError: uid
      ? 'Sem conexão e sem dados locais desta sessão. Tente novamente.'
      : 'Sem conexão.',
  });
  return Promise.resolve();
}

function _bootAtual(bootGeracao, geracaoAuth) {
  return bootGeracao === _bootGeracao && geracaoAuth === _geracaoAuth;
}

async function _carregarBootSupabase(escopo, bootGeracao, geracaoAuth) {
  const temSessao = await _resolverSessao();
  if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
  // Rascunho so no painel. No index publico, mesmo logado, o filtro de
  // `published` continua valendo.
  _podeVerRascunhos = escopo === 'admin' ? _acessoInterno : false;

  // Sem sessao (ou sem papel/MFA pendente), nao baixa conteudo publico:
  // o app inteiro agora exige login e a tela de entrada decide o que fazer.
  if (!temSessao) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    _setDbStatus({
      provider: 'supabase',
      supabaseConnected: !offline,
      writesReachSupabase: false,
      offline,
      lastError: DB.motivoUltimoAcesso === 'erro'
        ? 'Nao foi possivel validar a sessao.'
        : (offline ? 'Sem conexão.' : ''),
    });
    return Promise.resolve();
  }

  // O painel administrativo e so para admin/servidor. O index aceita consulta.
  if (escopo === 'admin' && !_acessoInterno) {
    DB.motivoUltimoAcesso = 'sem_permissao_admin';
    return Promise.resolve();
  }

  try {
    const colecoes = Object.keys(SUPABASE_TABLES).filter(
      (colecao) => _acessoLeitura || _acessoInterno || !COLECOES_INTERNAS.has(colecao)
    );
    await _carregarColecoesSupabase(colecoes.filter((colecao) => colecao !== 'arquivos'));
    if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
    await _carregarColecoesSupabase(['arquivos']);
    if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
    const remoteLayoutConfig = await _loadSupabaseLayoutConfig();
    if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
    if (Object.keys(remoteLayoutConfig).length) {
      _db.layoutConfig = { ..._db.layoutConfig, ...remoteLayoutConfig };
      _ensureAppConfig();
      _persistLocalAppConfig();
    }
    // Buckets privados: assina em memoria o que a sessao pode ler. Se falhar,
    // o app cai no fallback legado (foto/url) ou no placeholder; nunca quebra o boot.
    try {
      await DB.resolveStorageUrls();
    } catch (e) {
      console.warn('[DB] Falha ao assinar URLs do Storage:', e);
    }
    if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
    // Apos o Supabase carregar, a chave global antiga nao e mais necessaria e
    // pode conter PII de sessoes anteriores.
    try {
      localStorage.removeItem(DB_CONFIG.LS_KEY);
      localStorage.removeItem(DB_CONFIG.LEGACY_LS_KEY);
    } catch (e) {
      console.warn('[DB] Falha ao remover chaves antigas do cache:', e);
    }
    _persistLocal();
    _setDbStatus({
      provider: 'supabase',
      supabaseConnected: true,
      writesReachSupabase: true,
      offline: false,
      lastError: '',
      ultimoConflito: '',
    });
    console.info('[DB] Dados carregados do Supabase.');

    // T8.2: tenta enviar o que ficou pendente de sessoes offline.
    _reprocessarPendentes().catch((e) => {
      console.warn('[DB] Falha ao reprocessar escritas pendentes:', e);
    });

    return Promise.resolve();
  } catch (e) {
    if (!_bootAtual(bootGeracao, geracaoAuth)) return Promise.resolve();
    console.warn('[DB] Falha ao carregar do Supabase. Tentando cache/fallback local.', e);
    const uid = _usuarioAtual?.id || _uidSessaoLocalSupabase();
    const temCache = Boolean(uid && _lerMetaCache(uid) && localStorage.getItem(`${DB_CONFIG.LS_KEY}:${uid}`));
    if (temCache) {
      return _aplicarFallbackOfflineBoot(escopo);
    }
    _setDbStatus({
      provider: 'local',
      supabaseConnected: false,
      writesReachSupabase: false,
      offline: true,
      lastError: e?.message || 'Falha ao carregar dados do Supabase.',
    });
    return _initLocal();
  }
}

async function _initSupabase(escopo = 'admin') {
  const bootGeracao = ++_bootGeracao;
  _geracaoAuth += 1;
  const geracaoAuth = _geracaoAuth;
  _sb = _createSupabaseClient();
  _ativarListenersAuthPendentes();
  // Reinit (ex.: apos login) nao pode anunciar fallback antes de tentar
  // carregar: mantem o status atual se a conexao ja estava provada.
  if (_dbStatus.provider !== 'supabase') {
    _setDbStatus({
      provider: 'local',
      supabaseConfigured: !!(DB_CONFIG.SUPABASE_URL && DB_CONFIG.SUPABASE_KEY),
      supabaseConnected: false,
      writesReachSupabase: false,
      offline: false,
      lastError: '',
    });
  }
  if (!_sb) {
    console.warn('[DB] Cliente Supabase indisponível. Usando localStorage como fallback.');
    _setDbStatus({
      provider: 'local',
      supabaseConnected: false,
      writesReachSupabase: false,
      lastError: 'Cliente Supabase indisponível.',
    });
    return _initLocal();
  }

  // Sem snapshot em memoria: o fallback (dados.js) entra sob demanda, so no
  // caminho de falha. No boot normal a base comeca vazia e o Supabase preenche.
  _db = {};
  _ensureAppConfig();
  _normalizeDbCollections();
  _applyLocalAppConfig();

  const timeoutMs = Number(DB_CONFIG.BOOT_TIMEOUT_MS) > 0
    ? Number(DB_CONFIG.BOOT_TIMEOUT_MS)
    : 9000;
  let timerId = null;
  try {
    const tarefa = _carregarBootSupabase(escopo, bootGeracao, geracaoAuth);
    const limite = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        if (bootGeracao !== _bootGeracao) return;
        const erro = new Error('Tempo limite ao carregar o Supabase.');
        erro.code = 'BOOT_TIMEOUT';
        reject(erro);
      }, timeoutMs);
    });
    return await Promise.race([tarefa, limite]);
  } catch (e) {
    if (e?.code === 'BOOT_TIMEOUT') {
      if (bootGeracao !== _bootGeracao) return Promise.resolve();
      // Invalida respostas atrasadas da carga que ficou pendente.
      _geracaoAuth += 1;
      console.warn('[DB] Tempo limite do Supabase no boot; tentando cache local.');
      return _aplicarFallbackOfflineBoot(escopo);
    }
    throw e;
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

/* ============================================================
   PREVIA DE RASCUNHO (fase 2.3) — seed em memoria
   ------------------------------------------------------------
   O iframe de previa (`index.html?previa=1`) nao faz boot do Supabase:
   recebe o rascunho do painel por postMessage e o coloca SO na memoria
   deste processo. Nada e persistido, nada vai para o localStorage e o
   registro principal e marcado como publicado para as buscas fail-closed
   do app publico (`getPublished*ById`) funcionarem.
   ============================================================ */
let _previaHabilitada = false;

/** Liga o seed de previa. So o modo `?previa=1` liga; o padrao e desligado. */
function _habilitarPrevia(habilitar) {
  _previaHabilitada = !!habilitar;
}

/* ============================================================
   AUDITORIA (fase 2.2) — leitura do historico de alteracoes
   ------------------------------------------------------------
   A gravacao e do banco: trigger `auditar_alteracoes` nas 14 tabelas de
   SUPABASE_TABLES (supabase/migrations/0016_audit_log.sql). Aqui so existe
   leitura, para a tela "Historico" do admin. Nada de escrita pelo cliente.
   ============================================================ */
const AUDITORIA_TABELAS = [
  ...Object.values(SUPABASE_TABLES),
  'app_admins',
  'app_seguranca',
];
// Teto de leitura da tela de Historico. A busca e a paginacao sao no cliente,
// entao tudo que passa disso fica invisivel para a busca (ver PENDENTE no
// handoff: quando o dono relatar "nao acha registro antigo", propor a busca
// no servidor com coluna gerada + indice trigram).
const AUDITORIA_LIMITE_PADRAO = 1000;
const AUDITORIA_LIMITE_MAXIMO = 1000;
const AUDITORIA_DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/* ---- Fase 5.1: revisao periodica de conteudo (Admin Hoje) ---- */
const REVISOES_CONTEUDO_TABELAS = [
  'manuais',
  'processos',
  'servicos',
  'sistemas',
  'acessoRapido',
  'veiculos',
];

function _normalizarRevisaoConteudo(registro) {
  const item = registro && typeof registro === 'object' ? registro : {};
  return {
    tabela: String(item.tabela || ''),
    registro_id: Number(item.registro_id) || 0,
    revisado_em: item.revisado_em || '',
    revisado_por: item.revisado_por || '',
    revisao_desativada: item.revisao_desativada === true,
  };
}

/** Converte `YYYY-MM-DD` no comeco/fim do dia. Valor invalido vira ''. */
function _limiteDoDiaAuditoria(valor, hora) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  return AUDITORIA_DATA_ISO.test(texto) ? `${texto}T${hora}` : '';
}

/**
 * Normaliza os filtros da tela. Tabela fora da allowlist e ignorada (nunca
 * vira consulta arbitraria) e o limite tem teto fixo.
 */
function _normalizarFiltrosAuditoria(filtros = {}) {
  const dados = filtros && typeof filtros === 'object' ? filtros : {};
  const tabela = typeof dados.tabela === 'string' ? dados.tabela.trim() : '';
  const email = typeof dados.email === 'string' ? dados.email.trim() : '';
  const limitePedido = Number(dados.limite);
  const limite = Number.isFinite(limitePedido) && limitePedido > 0
    ? Math.min(Math.trunc(limitePedido), AUDITORIA_LIMITE_MAXIMO)
    : AUDITORIA_LIMITE_PADRAO;

  return {
    tabela: AUDITORIA_TABELAS.includes(tabela) ? tabela : '',
    email,
    de: _limiteDoDiaAuditoria(dados.de, '00:00:00'),
    ate: _limiteDoDiaAuditoria(dados.ate, '23:59:59.999'),
    limite,
  };
}

/** Deixa a linha do log previsivel para a tela (campos sempre array). */
function _normalizarRegistroAuditoria(registro) {
  const item = registro && typeof registro === 'object' ? registro : {};
  return {
    id: item.id ?? null,
    tabela: item.tabela || '',
    registro_id: item.registro_id ?? null,
    operacao: item.operacao || '',
    campos: Array.isArray(item.campos) ? item.campos.map(String) : [],
    rotulo: item.rotulo || '',
    usuario_email: item.usuario_email || '',
    em: item.em || '',
  };
}

/* ============================================================
   API PÚBLICA — usada pelo script.js e admin.js
   ============================================================ */
const DB = {

  /** True quando ha sessao com `pode_editar()` (admin ou servidor). */
  temAcessoInterno() {
    return _acessoInterno === true;
  },

  /** True quando a sessao validada pode ler todo o conteudo publicado (inclui consulta). */
  temAcessoLeitura() {
    return _acessoLeitura === true;
  },

  /** Dados basicos do usuario logado: { id, email } ou null. */
  usuarioAtual() {
    return _usuarioAtual ? { ..._usuarioAtual } : null;
  },

  /** Retorna uma cópia de uma coleção */
  get(colecao) {
    // Defesa em profundidade: no index publico, colecao interna nao existe.
    if (COLECOES_INTERNAS.has(colecao) && _modoPublico && !(_acessoLeitura || _acessoInterno)) return [];
    if (!_db || !_db[colecao]) return [];
    const lista = JSON.parse(JSON.stringify(_normalizeCollectionData(colecao, _db[colecao])));
    return lista.map(item => _decorateRuntimeUrls(colecao, item));
  },

  /** Retorna um registro pelo id */
  getById(colecao, id) {
    const lista = DB.get(colecao);
    return lista.find(r => r.id === id) || null;
  },

  /** Cria (ou reutiliza do cache) uma URL assinada de um objeto do Storage. */
  async createSignedUrl(bucket, path, expiresIn = SIGNED_URL_TTL) {
    if (!_sb || !bucket || !path) return '';
    const cached = _getCachedSignedUrl(bucket, path);
    if (cached) return cached;
    try {
      const { data, error } = await _sb.storage.from(bucket).createSignedUrl(path, expiresIn);
      if (error || !data?.signedUrl) return '';
      const url = _absoluteSignedUrl(data.signedUrl);
      _storeSignedUrl(bucket, path, url, expiresIn);
      return url;
    } catch (erro) {
      console.warn('[DB] Falha ao assinar URL do Storage:', erro);
      return '';
    }
  },

  /** Cria URLs assinadas em lote (ate 100 por chamada). */
  async createSignedUrls(bucket, paths, expiresIn = SIGNED_URL_TTL) {
    const resultado = {};
    if (!_sb || !bucket || !Array.isArray(paths)) return resultado;

    const unicos = [...new Set(paths.filter(Boolean))];
    const faltando = [];
    unicos.forEach((path) => {
      const cached = _getCachedSignedUrl(bucket, path);
      if (cached) resultado[path] = cached;
      else faltando.push(path);
    });

    try {
      for (let i = 0; i < faltando.length; i += 100) {
        const lote = faltando.slice(i, i + 100);
        const { data, error } = await _sb.storage.from(bucket).createSignedUrls(lote, expiresIn);
        if (error || !Array.isArray(data)) continue;
        data.forEach((item) => {
          if (!item?.path || !item?.signedUrl) return;
          const url = _absoluteSignedUrl(item.signedUrl);
          _storeSignedUrl(bucket, item.path, url, expiresIn);
          resultado[item.path] = url;
        });
      }
    } catch (erro) {
      console.warn('[DB] Falha ao assinar URLs do Storage em lote:', erro);
    }

    return resultado;
  },

  /**
   * Preenche o cache de URLs assinadas para as colecoes com Storage.
   * Sem `colecao`, resolve funcionarios, arquivos e manuais.
   */
  async resolveStorageUrls(colecao) {
    if (!_sb || !_db) return;
    const colecoes = colecao ? [colecao] : ['funcionarios', 'arquivos', 'manuais'];

    await Promise.all(colecoes.map(async (nome) => {
      const lista = Array.isArray(_db[nome]) ? _db[nome] : [];
      const porBucket = new Map();
      const adicionarPath = (bucket, path) => {
        if (!bucket || !path) return;
        if (!porBucket.has(bucket)) porBucket.set(bucket, []);
        porBucket.get(bucket).push(path);
      };

      lista.forEach((registro) => {
        if (!registro) return;
        if (nome === 'manuais') {
          const passos = Array.isArray(registro.passos) ? registro.passos : [];
          passos.forEach((passo) => {
            if (!passo || typeof passo !== 'object' || !passo.imagem_storage_path) return;
            adicionarPath(
              passo.imagem_storage_bucket || STORAGE_CONFIG.MANUAIS_IMAGENS_BUCKET,
              passo.imagem_storage_path
            );
          });
          return;
        }
        const path = nome === 'funcionarios'
          ? registro.foto_storage_path
          : registro.storage_path;
        if (!path) return;
        const bucket = nome === 'funcionarios'
          ? (registro.foto_storage_bucket || STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET)
          : (registro.storage_bucket || STORAGE_CONFIG.ARQUIVOS_BUCKET);
        adicionarPath(bucket, path);
      });

      await Promise.all(
        [...porBucket.entries()].map(([bucket, paths]) => DB.createSignedUrls(bucket, paths))
      );
    }));
  },

  /** Insere um novo registro (gera id automático) */
  insert(colecao, registro) {
    if (!_db[colecao]) _db[colecao] = [];
    const ids = _db[colecao].map(r => r.id || 0);
    const novoId = ids.length > 0 ? Math.max(...ids) + 1 : 1;
    const novoRegistro = _normalizeCollectionRecord(colecao, { ...registro, id: novoId });
    _db[colecao].push(novoRegistro);
    _persistLocal();
    _notifyCollectionUpdated(colecao);
    if (_sb && _isSupabaseCollection(colecao)) {
      const idTemporario = novoRegistro.id;
      const promessa = _enviarParaSupabase(
        colecao,
        'insert',
        idTemporario,
        novoRegistro,
        { idTemporario }
      ).then((resultado) => {
        // T8.3: o id definitivo vem do banco. O temporario so existiu para a
        // UI responder na hora.
        if (resultado?.ok && resultado.id != null) {
          novoRegistro.id = resultado.id;
          _persistLocal();
        }
        return resultado;
      });
      _registrarEscrita(colecao, idTemporario, promessa);
    }
    return novoRegistro;
  },

  /** Atualiza um registro existente pelo id */
  update(colecao, id, dados) {
    if (!_db[colecao]) return null;
    const idx = _db[colecao].findIndex(r => r.id === id);
    if (idx === -1) return null;
    // T8.5: guarda o updated_at ANTERIOR antes de sobrescrever o registro.
    const updatedAtAnterior = _db[colecao][idx]?.updated_at || null;
    _db[colecao][idx] = _normalizeCollectionRecord(colecao, { ..._db[colecao][idx], ...dados, id });
    _persistLocal();
    _notifyCollectionUpdated(colecao);
    if (_sb && _isSupabaseCollection(colecao)) {
      _registrarEscrita(
        colecao,
        id,
        _enviarParaSupabase(colecao, 'update', id, _db[colecao][idx], { updatedAtAnterior })
      );
    }
    return _db[colecao][idx];
  },

  /** Remove um registro pelo id */
  delete(colecao, id) {
    if (!_db[colecao]) return false;
    const antes = _db[colecao].length;
    _db[colecao] = _db[colecao].filter(r => r.id !== id);
    _persistLocal();
    _notifyCollectionUpdated(colecao);
    if (_sb && _isSupabaseCollection(colecao)) {
      _registrarEscrita(colecao, id, _enviarParaSupabase(colecao, 'delete', id, null));
    }
    return _db[colecao].length < antes;
  },

  /**
   * Bloco 8 (T8.1): salva e espera a resposta real do banco.
   * `insert`/`update` continuam sincronos (compatibilidade); a UI do painel
   * usa `save` para so confirmar depois do Supabase responder.
   */
  async save(colecao, id, dados) {
    if (!_db[colecao]) _db[colecao] = [];
    const registro = id ? DB.update(colecao, id, dados) : DB.insert(colecao, dados);
    if (!registro) throw new Error('Registro nao encontrado.');
    const resultado = await _confirmacaoDaEscrita(colecao, registro.id);
    if (!resultado.ok) {
      const erro = new Error(resultado.error?.message || `Falha ao salvar em ${colecao}.`);
      erro.cause = resultado.error;
      throw erro;
    }
    return registro;
  },

  /** Bloco 8 (T8.1): exclui aguardando o banco e devolve o registro ao cache se falhar. */
  async remove(colecao, id) {
    const antes = _db[colecao] ? _db[colecao].find(r => r.id === id) : null;
    const removido = DB.delete(colecao, id);
    if (!removido) return false;
    const resultado = await _confirmacaoDaEscrita(colecao, id);
    if (!resultado.ok) {
      if (antes) {
        _db[colecao].push(antes);
        _persistLocal();
        _notifyCollectionUpdated(colecao);
      }
      const erro = new Error(resultado.error?.message || `Falha ao excluir de ${colecao}.`);
      erro.cause = resultado.error;
      throw erro;
    }
    return true;
  },

  /**
   * Substitui uma coleção inteira (usado pelo admin ao importar).
   * Bloco 8 (T8.4): usa a RPC `replace_collection`, que faz delete + insert
   * numa transação. Nunca apaga antes pelo cliente.
   */
  async replaceCollection(colecao, lista) {
    _db[colecao] = _normalizeCollectionData(colecao, JSON.parse(JSON.stringify(lista || [])));
    _persistLocal();
    _notifyCollectionUpdated(colecao);
    if (!_sb || !_isSupabaseCollection(colecao)) return DB.get(colecao);

    const tabela = SUPABASE_TABLES[colecao];
    const payload = _db[colecao].map(item => _toSupabasePayload(colecao, item));
    const { data, error } = await _sb.rpc('replace_collection', {
      p_tabela: tabela,
      p_payload: payload,
    });
    if (error) {
      _setDbStatus({
        provider: 'local',
        supabaseConnected: false,
        writesReachSupabase: false,
        lastError: error.message || `Falha ao substituir ${tabela}.`,
      });
      console.error(`[DB] Falha ao substituir ${tabela}:`, error);
      throw error;
    }
    _setDbStatus({
      provider: 'supabase',
      supabaseConnected: true,
      writesReachSupabase: true,
      offline: false,
      lastError: '',
    });
    await _refreshSupabaseCollection(colecao);
    return DB.get(colecao);
  },

  /** Retorna o banco completo (para exportação) */
  exportAll() {
    return JSON.parse(JSON.stringify(_db));
  },

  /**
   * Fase 2.3: coloca o rascunho na memoria do iframe de previa. Sem
   * persistencia e sem Supabase. Fora do modo previa, nao faz nada.
   */
  aplicarPrevia(colecao, registro, relacionados = {}) {
    if (!_previaHabilitada) return false;
    if (typeof colecao !== 'string' || !colecao) return false;
    if (!registro || typeof registro !== 'object' || Array.isArray(registro)) return false;

    if (!_db) _db = {};
    // O registro principal precisa passar pelas buscas fail-closed do app
    // publico; a copia vive so aqui dentro.
    const principal = { ...registro, publish_status: 'published' };
    const listaPrincipal = [principal];

    if (relacionados && typeof relacionados === 'object' && !Array.isArray(relacionados)) {
      Object.entries(relacionados).forEach(([nome, itens]) => {
        if (!Array.isArray(itens)) return;
        const publicados = itens
          .filter((item) => item && typeof item === 'object' && item.publish_status === 'published')
          .map((item) => ({ ...item }));

        if (nome === colecao) {
          // Irmaos publicados da mesma colecao entram DEPOIS do registro da
          // previa: sem isso a lista publicada sobrescreveria o rascunho, e
          // os paineis filhos perderiam os registros navegaveis.
          publicados.forEach((item) => {
            if (String(item.id) !== String(principal.id)) listaPrincipal.push(item);
          });
          return;
        }

        _db[nome] = publicados;
      });
    }

    _db[colecao] = listaPrincipal;
    return true;
  },

  /* ---- Fase 2.2: historico de alteracoes (somente leitura) ---- */
  auditoria: {
    /** Tabelas auditadas pelo trigger, na ordem de SUPABASE_TABLES. */
    tabelas() {
      return AUDITORIA_TABELAS.slice();
    },

    /**
     * Le o log de auditoria. Nunca lanca: devolve `{ ok, itens, erro }` para a
     * tela mostrar o motivo sem derrubar o painel.
     */
    async listar(filtros = {}) {
      const params = _normalizarFiltrosAuditoria(filtros);
      if (!_sb) {
        return {
          ok: false,
          itens: [],
          erro: 'Supabase indisponivel: o historico vem do banco.',
        };
      }

      try {
        let consulta = _sb
          .from('audit_log')
          .select('id, tabela, registro_id, operacao, campos, rotulo, usuario_email, em')
          .order('em', { ascending: false })
          .limit(params.limite);

        if (params.tabela) consulta = consulta.eq('tabela', params.tabela);
        if (params.email) consulta = consulta.ilike('usuario_email', `%${params.email}%`);
        if (params.de) consulta = consulta.gte('em', params.de);
        if (params.ate) consulta = consulta.lte('em', params.ate);

        const { data, error } = await consulta;
        if (error) throw error;

        return {
          ok: true,
          itens: (Array.isArray(data) ? data : []).map(_normalizarRegistroAuditoria),
          erro: '',
        };
      } catch (e) {
        return {
          ok: false,
          itens: [],
          erro: e?.message || 'Falha ao carregar o historico.',
        };
      }
    },
  },

  /* ---- Fase 5.1: revisao periodica de conteudo ---- */
  revisoes: {
    tabelas() {
      return REVISOES_CONTEUDO_TABELAS.slice();
    },

    async listar() {
      if (!_sb) {
        return { ok: false, itens: [], erro: 'Supabase indisponivel: revisoes vem do banco.' };
      }
      try {
        const { data, error } = await _sb
          .from('revisoes_conteudo')
          .select('tabela, registro_id, revisado_em, revisado_por, revisao_desativada');
        if (error) throw error;
        return {
          ok: true,
          itens: (Array.isArray(data) ? data : [])
            .map(_normalizarRevisaoConteudo)
            .filter((item) => REVISOES_CONTEUDO_TABELAS.includes(item.tabela)),
          erro: '',
        };
      } catch (e) {
        return {
          ok: false,
          itens: [],
          erro: e?.message || 'Falha ao carregar as revisoes.',
        };
      }
    },

    async _salvar(tabela, registroId, revisaoDesativada) {
      const tabelaNorm = String(tabela || '');
      if (!REVISOES_CONTEUDO_TABELAS.includes(tabelaNorm)) {
        return { ok: false, erro: 'Colecao invalida para revisao.' };
      }
      const id = Number(registroId);
      if (!Number.isFinite(id) || id <= 0) {
        return { ok: false, erro: 'Registro invalido.' };
      }
      if (!_sb) {
        return { ok: false, erro: 'Supabase indisponivel: revisoes vem do banco.' };
      }
      try {
        const agora = new Date().toISOString();
        const payload = {
          tabela: tabelaNorm,
          registro_id: id,
          revisado_em: agora,
          revisado_por: _usuarioAtual?.email || '',
          revisao_desativada: revisaoDesativada === true,
          updated_at: agora,
        };
        const { data, error } = await _sb
          .from('revisoes_conteudo')
          .upsert(payload, { onConflict: 'tabela,registro_id' })
          .select('tabela, registro_id, revisado_em, revisado_por, revisao_desativada')
          .single();
        if (error) throw error;
        return { ok: true, item: _normalizarRevisaoConteudo(data || payload), erro: '' };
      } catch (e) {
        return {
          ok: false,
          erro: e?.message || 'Falha ao salvar a revisao.',
        };
      }
    },

    marcar(tabela, registroId) {
      return DB.revisoes._salvar(tabela, registroId, false);
    },

    desativar(tabela, registroId) {
      return DB.revisoes._salvar(tabela, registroId, true);
    },

    reativar(tabela, registroId) {
      return DB.revisoes._salvar(tabela, registroId, false);
    },
  },

  getLayoutConfig() {
    _ensureAppConfig();
    return JSON.parse(JSON.stringify(_db.layoutConfig));
  },

  updateLayoutConfig(patch = {}) {
    _ensureAppConfig();
    _db.layoutConfig = { ..._db.layoutConfig, ...patch };
    _ensureAppConfig();
    _persistLocalAppConfig();
    _persistLocal();
    _persistSupabaseLayoutConfig();
    _notifyCollectionUpdated('layoutConfig');
    return DB.getLayoutConfig();
  },

  /** Retorna o status atual da conexão/persistência */
  getStatus() {
    const status = JSON.parse(JSON.stringify(_dbStatus));
    status.offline = status.offline === true;
    status.ultimoConflito = status.ultimoConflito || '';
    status.salvoEm = _salvoEm != null
      ? _salvoEm
      : (_usuarioAtual?.id ? (_lerMetaCache(_usuarioAtual.id)?.salvoEm ?? null) : null);
    status.pendentes = _lerPendentes().length;
    return status;
  },

  /** Bloco 8 (T8.2): operacoes aguardando reconexao. */
  getPendingWrites() {
    return _lerPendentes();
  },

  /** Bloco 8 (T8.2): tenta enviar a fila agora e devolve o que restou. */
  async flushPendingWrites() {
    await _reprocessarPendentes();
    return _lerPendentes();
  },

  async refreshCollection(colecao) {
    if (!_isSupabaseCollection(colecao) || !_sb) return DB.get(colecao);
    await _refreshSupabaseCollection(colecao);
    return DB.get(colecao);
  },

  async uploadArquivoStorage(file) {
    if (!_sb) throw new Error('Supabase indisponivel.');
    if (!file) throw new Error('Arquivo invalido.');
    const { validacao, arquivo } = _prepararUploadStorage(file, 'arquivo');
    const bucket = STORAGE_CONFIG.ARQUIVOS_BUCKET;
    const path = `arquivos/${Date.now()}-${_sanitizeStorageFileName(file.name)}`;
    const opcoes = { cacheControl: '3600', upsert: false };
    if (validacao?.mime) opcoes.contentType = validacao.mime;
    const { error } = await _sb.storage.from(bucket).upload(path, arquivo, opcoes);
    if (error) throw _erroUploadStorage(error);
    return {
      url: '',
      storage_path: path,
      storage_bucket: bucket,
      arquivo_nome: file.name || 'arquivo',
    };
  },

  async uploadManualImageStorage(file) {
    if (!_sb) throw new Error('Supabase indisponivel.');
    if (!file) throw new Error('Imagem invalida.');
    const { validacao, arquivo } = _prepararUploadStorage(file, 'manualImagem');
    const bucket = STORAGE_CONFIG.MANUAIS_IMAGENS_BUCKET;
    const path = `manuais/${Date.now()}-${_sanitizeStorageFileName(file.name || 'imagem')}`;
    const opcoes = { cacheControl: '3600', upsert: false };
    if (validacao?.mime) opcoes.contentType = validacao.mime;
    const { error } = await _sb.storage.from(bucket).upload(path, arquivo, opcoes);
    if (error) throw _erroUploadStorage(error);
    return {
      url: '',
      storage_path: path,
      storage_bucket: bucket,
    };
  },

  async uploadFuncionarioFotoStorage(file) {
    if (!_sb) throw new Error('Supabase indisponivel.');
    if (!file) throw new Error('Imagem invalida.');
    const { validacao, arquivo } = _prepararUploadStorage(file, 'foto');
    const bucket = STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET;
    const path = `funcionarios/${Date.now()}-${_sanitizeStorageFileName(file.name || 'foto')}`;
    const opcoes = { cacheControl: '3600', upsert: false };
    if (validacao?.mime) opcoes.contentType = validacao.mime;
    const { error } = await _sb.storage.from(bucket).upload(path, arquivo, opcoes);
    if (error) throw _erroUploadStorage(error);
    return {
      url: '',
      storage_path: path,
      storage_bucket: bucket,
    };
  },

  async deleteArquivoStorage(path, bucket = STORAGE_CONFIG.ARQUIVOS_BUCKET) {
    if (!_sb || !path) return;
    const { error } = await _sb.storage.from(bucket || STORAGE_CONFIG.ARQUIVOS_BUCKET).remove([path]);
    if (error) throw error;
  },

  async deleteManualImageStorage(path, bucket = STORAGE_CONFIG.MANUAIS_IMAGENS_BUCKET) {
    if (!_sb || !path) return;
    const { error } = await _sb.storage.from(bucket || STORAGE_CONFIG.MANUAIS_IMAGENS_BUCKET).remove([path]);
    if (error) throw error;
  },

  async deleteFuncionarioFotoStorage(path, bucket = STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET) {
    if (!_sb || !path) return;
    const { error } = await _sb.storage.from(bucket || STORAGE_CONFIG.FUNCIONARIOS_FOTOS_BUCKET).remove([path]);
    if (error) throw error;
  },

  /** Importa um banco completo (substitui tudo, usado no admin) */
  async importAll(dados) {
    _db = JSON.parse(JSON.stringify(dados));
    _ensureAppConfig();
    _normalizeDbCollections();
    _persistLocal();
    if (!_sb) return DB.exportAll();

    // T8.4: cada colecao e trocada numa transacao (RPC), em paralelo.
    await Promise.all(
      Object.keys(SUPABASE_TABLES).map(colecao => DB.replaceCollection(colecao, _db[colecao] || []))
    );
    return DB.exportAll();
  },

  /* ---- Autenticação admin (Supabase Auth) ---- */

  /** Verifica se a sessão admin está ativa */
  /**
   * Só é admin quem o BANCO disser que é.
   *
   * Estar autenticado NÃO basta: a resposta vem de `public.is_admin()`, que
   * consulta `public.app_admins` com security definer. É a mesma função que as
   * policies de RLS usam, então front e banco concordam.
   *
   * `motivoUltimoAcesso` fica disponível para o painel explicar a recusa.
   */
  motivoUltimoAcesso: 'sem_sessao',

  /** Papel do usuário logado: 'admin', 'servidor', 'consulta' ou null. */
  papel: null,

  /** True quando existe sessao com qualquer papel. */
  autenticado() {
    return _autenticado === true;
  },

  /** True quando a sessao pode ler conteudo publicado (qualquer papel). */
  podeConsultar() {
    return _podeConsultar === true;
  },

  /** Situacao de MFA para a UI (desafio/cadastro). */
  mfaSituacao() {
    return _mfaSituacao();
  },

  /**
   * Login/recovery/MFA. Wrappers finos: nunca derrubam a UI; devolvem
   * { ok, erro } para o fluxo de autenticacao decidir.
   */
  async mfaInscreverTotp(nome = 'SisAgri') {
    if (!_sb?.auth?.mfa) return { ok: false, erro: 'MFA indisponivel.' };
    try {
      const { data, error } = await _sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: nome });
      if (error) return { ok: false, erro: error.message || 'Falha ao iniciar MFA.' };
      return { ok: true, factorId: data?.id, qrCode: data?.totp?.qr_code, secret: data?.totp?.secret };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao iniciar MFA.' };
    }
  },

  async mfaConfirmarTotp(factorId, codigo) {
    if (!_sb?.auth?.mfa || !factorId) return { ok: false, erro: 'MFA indisponivel.' };
    try {
      const challenge = await _sb.auth.mfa.challenge({ factorId });
      if (challenge?.error) return { ok: false, erro: challenge.error.message || 'Falha no desafio MFA.' };
      const verify = await _sb.auth.mfa.verify({
        factorId,
        challengeId: challenge?.data?.id,
        code: String(codigo || '').trim(),
      });
      if (verify?.error) return { ok: false, erro: verify.error.message || 'Codigo invalido.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao confirmar MFA.' };
    }
  },

  async mfaDesafiarTotp(factorId, codigo) {
    return DB.mfaConfirmarTotp(factorId, codigo);
  },

  async mfaListarFatores() {
    if (!_sb?.auth?.mfa) return { ok: false, erro: 'MFA indisponivel.', fatores: [] };
    try {
      const { data, error } = await _sb.auth.mfa.listFactors();
      if (error) return { ok: false, erro: error.message, fatores: [] };
      return { ok: true, fatores: (data?.totp || []).filter((f) => f?.status === 'verified') };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao listar MFA.', fatores: [] };
    }
  },

  async mfaRemoverFator(factorId) {
    if (!_sb?.auth?.mfa || !factorId) return { ok: false, erro: 'MFA indisponivel.' };
    try {
      const { error } = await _sb.auth.mfa.unenroll({ factorId });
      if (error) return { ok: false, erro: error.message || 'Falha ao remover MFA.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao remover MFA.' };
    }
  },

  async solicitarRecuperacao(email) {
    if (!_sb?.auth?.resetPasswordForEmail) return { ok: false, erro: 'Recuperacao indisponivel.' };
    const alvo = new URL('admin.html', `${location.origin}${location.pathname}`).href;
    try {
      const { error } = await _sb.auth.resetPasswordForEmail(String(email || '').trim(), { redirectTo: alvo });
      if (error) return { ok: false, erro: error.message || 'Falha ao enviar recuperacao.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao enviar recuperacao.' };
    }
  },

  async definirNovaSenha(senha) {
    if (!_sb?.auth?.updateUser) return { ok: false, erro: 'Recuperacao indisponivel.' };
    try {
      const { error } = await _sb.auth.updateUser({ password: String(senha || '') });
      if (error) return { ok: false, erro: error.message || 'Falha ao alterar a senha.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao alterar a senha.' };
    }
  },

  /** Minutos de inatividade configurados (fallback 360). */
  async sessaoInatividadeMinutos() {
    if (!_sb) return 360;
    try {
      const { data, error } = await _sb.from('app_seguranca')
        .select('inatividade_minutos')
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      const valor = Number(data?.inatividade_minutos);
      return [30, 60, 360].includes(valor) ? valor : 360;
    } catch {
      return 360;
    }
  },

  async salvarSessaoInatividade(minutos) {
    const valor = Number(minutos);
    if (![30, 60, 360].includes(valor)) return { ok: false, erro: 'Valor invalido.' };
    if (!_sb) return { ok: false, erro: 'Banco indisponivel.' };
    try {
      const { error } = await _sb.from('app_seguranca')
        .update({ inatividade_minutos: valor, updated_by: _usuarioAtual?.email || null })
        .eq('id', true);
      if (error) throw error;
      return { ok: true };
    } catch (e) {
      return { ok: false, erro: e?.message || 'Falha ao salvar a configuracao.' };
    }
  },

  /** Chamadas da tela de usuarios via Edge Function (service_role no servidor). */
  usuarios: {
    async _chamar(acao, payload = {}) {
      if (!_sb?.functions?.invoke) return { ok: false, erro: 'Funcao de usuarios indisponivel.' };
      try {
        const { data, error } = await _sb.functions.invoke('admin-users', {
          body: { acao, ...payload },
        });
        if (error) return { ok: false, erro: error.message || 'Falha na funcao de usuarios.' };
        if (data && data.ok === false) return { ok: false, erro: data.erro || 'Falha na funcao de usuarios.' };
        return { ok: true, dados: data };
      } catch (e) {
        return { ok: false, erro: e?.message || 'Falha na funcao de usuarios.' };
      }
    },
    listar() { return DB.usuarios._chamar('listar'); },
    criar(email, papel) { return DB.usuarios._chamar('criar', { email, papel }); },
    alterarPapel(userId, papel) { return DB.usuarios._chamar('alterar-papel', { userId, papel }); },
    removerAcesso(userId) { return DB.usuarios._chamar('remover-acesso', { userId }); },
    gerarLink(email) { return DB.usuarios._chamar('gerar-link', { email }); },
    revogarSessoes(userId) { return DB.usuarios._chamar('revogar-sessoes', { userId }); },
  },

  async isAdminLoggedIn() {
    if (!_sb) {
      DB.motivoUltimoAcesso = 'sem_sessao';
      return false;
    }

    const { data, error } = await _sb.auth.getSession();
    if (error) {
      console.error('[DB] Falha ao verificar sessão admin:', error);
      DB.motivoUltimoAcesso = 'erro';
      return false;
    }
    if (!data.session) {
      DB.motivoUltimoAcesso = 'sem_sessao';
      return false;
    }

    let resposta;
    try {
      resposta = await _sb.rpc('is_admin');
    } catch (e) {
      console.error('[DB] Falha ao consultar permissão de admin:', e);
      DB.motivoUltimoAcesso = 'erro';
      return false;
    }

    const { data: ehAdmin, error: erroPermissao } = resposta || {};
    if (erroPermissao) {
      console.error('[DB] Falha ao consultar permissão de admin:', erroPermissao);
      DB.motivoUltimoAcesso = 'erro';
      return false;
    }

    if (ehAdmin !== true) {
      // Sessão válida, mas sem permissão: não deixa sessão órfã no navegador.
      DB.motivoUltimoAcesso = 'sem_permissao';
      await DB.adminLogout();
      return false;
    }

    DB.motivoUltimoAcesso = 'ok';
    return true;
  },

  /**
   * Lê o papel do usuário logado direto do banco (`rpc('meu_papel')`).
   * Fonte de verdade é `public.app_admins`, a mesma das policies.
   * Erro de rede NÃO derruba a sessão; sessão sem papel é 'sem_permissao'.
   */
  async carregarPapel() {
    // Fase 2.2: offline valido usa o papel da meta da sessao sem chamar a rede.
    if (DB.motivoUltimoAcesso === 'offline_cache' && DB.papel) {
      return DB.papel;
    }
    DB.papel = null;
    if (!_sb) {
      DB.motivoUltimoAcesso = 'sem_sessao';
      return null;
    }

    const { data: sessao, error } = await _sb.auth.getSession();
    if (error) {
      console.error('[DB] Falha ao verificar sessão:', error);
      DB.motivoUltimoAcesso = 'erro';
      return null;
    }
    if (!sessao?.session) {
      DB.motivoUltimoAcesso = 'sem_sessao';
      return null;
    }

    let resposta;
    try {
      resposta = await _sb.rpc('meu_papel');
    } catch (e) {
      console.error('[DB] Falha ao consultar o papel:', e);
      DB.motivoUltimoAcesso = 'erro';
      return null;
    }

    const { data, error: erroPapel } = resposta || {};
    if (erroPapel) {
      console.error('[DB] Falha ao consultar o papel:', erroPapel);
      DB.motivoUltimoAcesso = 'erro';
      return null;
    }

    DB.papel = (data === 'admin' || data === 'servidor' || data === 'consulta') ? data : null;
    _autenticado = !!DB.papel;
    _podeConsultar = !!DB.papel;
    _acessoLeitura = !!DB.papel;
    _acessoInterno = DB.papel === 'admin' || DB.papel === 'servidor';
    DB.motivoUltimoAcesso = DB.papel ? 'ok' : 'sem_permissao';
    return DB.papel;
  },

  /** true para admin e servidor. Consulta nao entra no painel, mas mantem a sessao. */
  async isStaff() {
    const papel = await DB.carregarPapel();
    if (papel === 'admin' || papel === 'servidor') return true;
    if (papel === 'consulta') {
      DB.motivoUltimoAcesso = 'sem_permissao_admin';
      return false;
    }
    if (DB.motivoUltimoAcesso === 'sem_permissao') await DB.adminLogout();
    return false;
  },

  /** Só admin exclui; o banco garante o mesmo (DELETE usa is_admin()). */
  podeExcluir() {
    return DB.papel === 'admin';
  },

  /**
   * Cria o cliente Supabase sem carregar dados, para processar links de
   * recuperacao/primeiro acesso (tokens no hash da URL) antes do boot normal.
   */
  async prepararRecuperacao() {
    if (!DB_CONFIG.USE_SUPABASE) return false;
    if (!_sb) {
      _sb = _createSupabaseClient();
      _ativarListenersAuthPendentes();
    }
    if (!_sb?.auth?.getSession) return false;
    try {
      const { data, error } = await _sb.auth.getSession();
      return !error && Boolean(data?.session);
    } catch {
      return false;
    }
  },

  /** Tenta fazer login com email e senha */
  async adminLogin(email, senha) {
    if (!_sb) return false;
    const { error } = await _sb.auth.signInWithPassword({ email, password: senha });
    if (error) {
      console.error('[DB] Falha no login admin:', error);
      return false;
    }
    return true;
  },

  /**
   * Login do index publico (mesma sessao do admin).
   * Devolve { ok, erro } para a UI mostrar a mensagem sem logar PII.
   */
  async entrar(email, senha) {
    if (!_sb) return { ok: false, erro: 'Banco de dados indisponível.' };
    try {
      const { data, error } = await _sb.auth.signInWithPassword({
        email,
        password: senha,
      });
      if (error) {
        return { ok: false, erro: error.message || 'Não foi possível entrar.' };
      }
      if (data?.user) {
        _usuarioAtual = {
          id: data.user.id || null,
          email: data.user.email || email,
          nome: _nomeMetaUsuario(data.user),
        };
      }
      return { ok: true };
    } catch (e) {
      console.error('[DB] Falha no login:', e);
      return { ok: false, erro: 'Falha de conexão. Tente novamente.' };
    }
  },

  /** Assina mudancas de sessao. Devolve a funcao de cancelamento. */
  aoMudarSessao(cb) {
    if (typeof cb !== 'function') return () => {};
    if (!_sb?.auth?.onAuthStateChange) {
      const item = { cb, ativo: true, unsubscribe: null };
      _authListenersPendentes.push(item);
      return () => {
        item.ativo = false;
        if (item.unsubscribe) item.unsubscribe();
      };
    }
    const { data } = _sb.auth.onAuthStateChange((evento, sessao) => cb(evento, sessao));
    return () => data?.subscription?.unsubscribe?.();
  },

  async adminLogout() {
    DB.papel = null;
    _acessoInterno = false;
    _acessoLeitura = false;
    _autenticado = false;
    _podeConsultar = false;
    _podeVerRascunhos = false;
    _geracaoAuth += 1;
    if (!_sb) {
      // Modo local puro: nao existe sessao nem cache de PII separado. Nao apaga
      // o banco local do admin.
      _usuarioAtual = null;
      return;
    }
    let uid = _usuarioAtual?.id || null;
    // Fallback: se a identidade ainda nao foi resolvida, le a sessao antes de
    // sair para apagar o cache correto.
    if (!uid && _sb.auth?.getSession) {
      try {
        const { data } = await _sb.auth.getSession();
        uid = data?.session?.user?.id || null;
      } catch {
        uid = null;
      }
    }
    _limparCacheIdentidade(uid);
    _usuarioAtual = null;
    const { error } = await _sb.auth.signOut();
    if (error) {
      console.error('[DB] Falha no logout admin:', error);
    }
  },

  /** Logout do index publico (alias do logout da sessao compartilhada). */
  async sair() {
    return DB.adminLogout();
  },

  /** Logout chamado pelo timer de inatividade; limpa cache e sessao. */
  async logoutPorInatividade() {
    await DB.adminLogout();
  },

  /** Fase 2.1: monta o snapshot publico sanitizado a partir do _db atual. */
  montarSnapshotPublico() {
    const snapshot = {};
    for (const definicao of EXPORT_SNAPSHOT_COLECOES) {
      const lista = Array.isArray(_db?.[definicao.chave]) ? _db[definicao.chave] : [];
      snapshot[definicao.chave] = lista
        .filter((registro) => registro && registro.publish_status === 'published')
        .map((registro) => {
          const item = {};
          for (const coluna of definicao.colunas) {
            if (!(coluna in registro)) continue;
            if (EXPORT_SNAPSHOT_CHAVES_PROIBIDAS.has(coluna)) continue;
            const valor = _sanitizarValorSnapshot(registro[coluna]);
            if (valor !== undefined) item[coluna] = valor;
          }
          return item;
        });
    }
    return JSON.parse(JSON.stringify(snapshot));
  },

  /** Fase 2.1: gera o texto do dados.js publico com aviso e timestamp. */
  gerarSnapshotPublicoJS() {
    const dados = DB.montarSnapshotPublico();
    const geradoEm = new Date().toISOString();
    return `/**\n * SMADER — snapshot público — sem dados pessoais\n * Gerado em ${geradoEm}\n * Snapshot somente de registros publicados, sem PII, rascunhos, escala de férias ou configurações.\n */\n\nwindow.DADOS_INICIAIS = ${JSON.stringify(dados, null, 2)};\n`;
  },

  /**
   * Fase 2.1: exporta o snapshot publico seguro. Mantem o nome historico
   * `exportarDadosJS` como alias para nao quebrar chamadas antigas.
   */
  async exportarSnapshotPublicoJS(opcoes = {}) {
    try {
      if (_sb && opcoes.atualizar !== false) {
        await _refreshSupabaseCollectionsForExport();
      }
    } catch (e) {
      console.error('[DB] Falha ao atualizar dados do Supabase antes da exportacao.', e);
      if (!confirm('Falha ao atualizar os dados direto do Supabase antes da exportacao. Deseja exportar mesmo assim com os dados em memoria?')) {
        return;
      }
    }

    const dados = DB.montarSnapshotPublico();
    const conteudo = DB.gerarSnapshotPublicoJS();
    if (opcoes.baixar !== false) {
      const blob = new Blob([conteudo], { type: 'text/javascript' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'dados.js';
      a.click();
      URL.revokeObjectURL(a.href);
    }
    return { nome: 'dados.js', conteudo, dados };
  },

  /** Alias historico; aponta para o snapshot publico seguro. */
  async exportarDadosJS(opcoes = {}) {
    return DB.exportarSnapshotPublicoJS(opcoes);
  },

};

/* ============================================================
   INTERNO — persiste no localStorage
   ============================================================ */
function _persistLocal() {
  try {
    _persistLocalAppConfig();
    localStorage.setItem(_chaveCacheDb(), JSON.stringify(_db));
    _salvoEm = Date.now();
    _gravarMetaCache();
  } catch (e) {
    console.error('[DB] Falha ao salvar no localStorage:', e);
  }
}

/* Bloco 8 (T8.2): ao voltar a conexao, tenta a fila de novo. */
window.addEventListener('online', () => {
  _reprocessarPendentes().catch((e) => {
    console.warn('[DB] Falha ao reprocessar escritas pendentes ao reconectar:', e);
  });
});

window.addEventListener('storage', (event) => {
  if (event.key === _chaveCacheDb() && event.newValue) {
    try {
      _db = JSON.parse(event.newValue);
      _ensureAppConfig();
      _normalizeDbCollections();
      _applyLocalAppConfig();
      _notifyCollectionUpdated('sync');
    } catch (e) {
      console.warn('[DB] Falha ao sincronizar dados via storage event:', e);
    }
    return;
  }

  if (event.key === DB_CONFIG.CONFIG_LS_KEY) {
    try {
      _applyLocalAppConfig();
      _notifyCollectionUpdated('layoutConfig');
    } catch (e) {
      console.warn('[DB] Falha ao sincronizar layoutConfig via storage event:', e);
    }
  }
});

/* Expõe globalmente */
window.DB     = DB;
window.dbInit = dbInit;
