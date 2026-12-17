/**
 * `SisUtils` — utilitarios compartilhados entre o site publico e o painel.
 *
 * Existe porque cada arquivo tinha a sua propria copia de "escapar HTML", e as
 * duas estavam erradas de formas diferentes:
 *
 *   - `script.js`: nao escapava aspas e lancava TypeError quando o valor era
 *     `null`/`undefined` (um dado faltando quebrava o render inteiro);
 *   - `admin.js`: nao escapava apostrofo e transformava `0`/`false` em ''.
 *
 * Ordem de carga: este arquivo entra ANTES de `db.js` nos dois HTMLs.
 * Esposto como `window.SisUtils`.
 */

(function (global) {
  'use strict';

  const ENTIDADES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  /**
   * Converte qualquer valor em texto seguro para HTML.
   * `null`/`undefined` viram '' — ausencia de dado nao deve derrubar a tela.
   *
   * @param {unknown} valor
   * @returns {string}
   */
  function escapeHtml(valor) {
    if (valor === null || valor === undefined) return '';
    return String(valor).replace(/[&<>"']/g, (caractere) => ENTIDADES[caractere]);
  }

  /**
   * O mesmo escape, com nome explicito para uso dentro de atributos
   * (`href="..."`, `alt="..."`). Aspas ja saem escapadas em `escapeHtml`;
   * a funcao existe para deixar a intencao visivel no ponto de uso.
   *
   * @param {unknown} valor
   * @returns {string}
   */
  function escapeAttr(valor) {
    return escapeHtml(valor);
  }

  /**
   * Barra esquemas que executam codigo quando viram `href`/`src`.
   * Nao mexe em URL normal (`https:`, `mailto:`, caminho relativo).
   *
   * @param {unknown} valor
   * @returns {string} a URL original, ou '' se o esquema for perigoso
   */
  function urlSegura(valor) {
    const texto = valor === null || valor === undefined ? '' : String(valor).trim();
    if (!texto) return '';
    // O navegador ignora espacos/controle ao ler o esquema ("java\tscript:").
    const semControle = texto.replace(/[\u0000-\u0020]+/g, '');
    if (/^(javascript|vbscript|data):/i.test(semControle)) return '';
    return texto;
  }

  /**
   * Unico ponto do app que aceita um pouquinho de HTML: campos de informacao
   * que hoje carregam link (info_juridico / info_municipio).
   *
   * Aceita SOMENTE `<a href="...">texto</a>` com esquema http/https/mailto/tel
   * (ou caminho relativo). Todo o resto — inclusive tag dentro do texto — vira
   * texto literal. O `style` e fixo: o visual de hoje nao muda.
   *
   * @param {unknown} valor
   * @returns {string} HTML seguro
   */
  function htmlComLinks(valor) {
    if (valor === null || valor === undefined) return '';
    const texto = String(valor);
    const reLink = /<a\s+([^>]*?)>([\s\S]*?)<\/a\s*>/gi;

    let saida = '';
    let ultimo = 0;
    let achado;

    while ((achado = reLink.exec(texto)) !== null) {
      saida += escapeHtml(texto.slice(ultimo, achado.index));

      const atributos = achado[1] || '';
      const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(atributos);
      const bruto = href ? (href[1] ?? href[2] ?? href[3] ?? '') : '';
      const url = urlSegura(bruto);

      const temEsquema = /^[a-z][a-z0-9+.-]*:/i.test(url);
      const esquemaPermitido = !temEsquema || /^(https?|mailto|tel):/i.test(url);

      if (url && esquemaPermitido) {
        saida += `<a href="${escapeAttr(url)}" style="text-decoration: underline;">${escapeHtml(achado[2])}</a>`;
      } else {
        saida += escapeHtml(achado[0]);
      }

      ultimo = achado.index + achado[0].length;
    }

    saida += escapeHtml(texto.slice(ultimo));
    return saida;
  }

  /* ---------- Fase 3: mascaramento de PII ---------- */
  function _temValorPii(valor) {
    return valor !== null && valor !== undefined && String(valor).trim() !== '';
  }

  function mascararCpf(valor) {
    return _temValorPii(valor) ? '***.***.***-**' : '—';
  }

  function mascararTelefone(valor) {
    return _temValorPii(valor) ? '(**) ****-****' : '—';
  }

  function mascararEmail(valor) {
    return _temValorPii(valor) ? '***@***' : '—';
  }

  function mascararChassi(valor) {
    return _temValorPii(valor) ? '****************' : '—';
  }

  function mascararRenavam(valor) {
    return _temValorPii(valor) ? '***********' : '—';
  }

  /* ---------- Fase 3: CSV (Excel pt-BR: ; + BOM + CRLF) ---------- */
  function csvCampo(valor) {
    if (valor === null || valor === undefined) return '';
    const texto = String(valor);
    return /[;"\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
  }

  function montarCSV(colunas, linhas) {
    const cabecalho = (colunas || []).map(csvCampo).join(';');
    const corpo = (linhas || []).map((linha) => (linha || []).map(csvCampo).join(';'));
    return `\uFEFF${[cabecalho, ...corpo].join('\r\n')}\r\n`;
  }

  /* ---------- Fase 3: ICS RFC 5545 ---------- */
  function _icsEscapar(valor) {
    return String(valor ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function _icsBytes(texto) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(texto).length;
    return unescape(encodeURIComponent(texto)).length;
  }

  function _icsDobrarLinha(linha) {
    if (_icsBytes(linha) <= 75) return linha;
    const partes = [];
    let atual = '';
    for (const caractere of linha) {
      if (_icsBytes(atual + caractere) > 75) {
        partes.push(atual);
        atual = ` ${caractere}`;
      } else {
        atual += caractere;
      }
    }
    if (atual) partes.push(atual);
    return partes.join('\r\n');
  }

  function _icsData(valor) {
    const texto = String(valor || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return '';
    const data = new Date(`${texto}T00:00:00Z`);
    return Number.isNaN(data.getTime()) ? '' : texto;
  }

  function _icsSomarDia(dataIso, dias = 1) {
    const [ano, mes, dia] = dataIso.split('-').map(Number);
    const data = new Date(Date.UTC(ano, mes - 1, dia + dias));
    return `${String(data.getUTCFullYear()).padStart(4, '0')}${String(data.getUTCMonth() + 1).padStart(2, '0')}${String(data.getUTCDate()).padStart(2, '0')}`;
  }

  function _icsCompactarData(dataIso) {
    return dataIso.replace(/-/g, '');
  }

  function _icsHora(valor) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(valor || '').trim());
    if (!m) return '';
    const h = Number(m[1]);
    const min = Number(m[2]);
    const s = Number(m[3] || 0);
    if (h > 23 || min > 59 || s > 59) return '';
    return `${String(h).padStart(2, '0')}${String(min).padStart(2, '0')}${String(s).padStart(2, '0')}`;
  }

  function _icsSomarHora(dataIso, horasTexto, minutosAdicionais = 60) {
    const hh = _icsHora(horasTexto);
    if (!hh) return null;
    const [ano, mes, dia] = dataIso.split('-').map(Number);
    const data = new Date(Date.UTC(
      ano, mes - 1, dia,
      Number(hh.slice(0, 2)), Number(hh.slice(2, 4)) + minutosAdicionais, Number(hh.slice(4, 6)),
    ));
    return {
      data: `${String(data.getUTCFullYear()).padStart(4, '0')}-${String(data.getUTCMonth() + 1).padStart(2, '0')}-${String(data.getUTCDate()).padStart(2, '0')}`,
      hora: `${String(data.getUTCHours()).padStart(2, '0')}${String(data.getUTCMinutes()).padStart(2, '0')}${String(data.getUTCSeconds()).padStart(2, '0')}`,
    };
  }

  function _icsStampUtc(agora) {
    const data = agora ? new Date(agora) : new Date();
    const valida = Number.isNaN(data.getTime()) ? new Date() : data;
    return `${valida.getUTCFullYear()}${String(valida.getUTCMonth() + 1).padStart(2, '0')}${String(valida.getUTCDate()).padStart(2, '0')}T${String(valida.getUTCHours()).padStart(2, '0')}${String(valida.getUTCMinutes()).padStart(2, '0')}${String(valida.getUTCSeconds()).padStart(2, '0')}Z`;
  }

  function gerarICS(evento, opcoes = {}) {
    const item = evento && typeof evento === 'object' ? evento : {};
    const dataInicio = _icsData(item.data);
    if (!dataInicio) return '';
    const id = item.id ?? opcoes.id ?? '0';
    const tipo = opcoes.tipo || 'evento';
    const uid = `sisagri-${tipo}-${id}@cidadeocidental`;
    const horaInicio = _icsHora(item.hora);
    const horaFim = _icsHora(item.hora_fim);
    const dataFimInformada = _icsData(item.data_fim);
    const linhas = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SisAgri SMADER//PT-BR',
      'CALSCALE:GREGORIAN',
    ];

    if (horaInicio) {
      linhas.push(
        'BEGIN:VTIMEZONE',
        'TZID:America/Sao_Paulo',
        'BEGIN:STANDARD',
        'DTSTART:19700101T000000',
        'TZOFFSETFROM:-0300',
        'TZOFFSETTO:-0300',
        'TZNAME:BRT',
        'END:STANDARD',
        'END:VTIMEZONE',
      );
    }

    linhas.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${_icsStampUtc(opcoes.agora)}`);

    if (horaInicio) {
      const fim = (horaFim && dataFimInformada)
        ? { data: dataFimInformada, hora: horaFim }
        : (horaFim && !dataFimInformada
          ? { data: dataInicio, hora: horaFim }
          : _icsSomarHora(dataInicio, item.hora, 60));
      linhas.push(
        `DTSTART;TZID=America/Sao_Paulo:${_icsCompactarData(dataInicio)}T${horaInicio}`,
        `DTEND;TZID=America/Sao_Paulo:${_icsCompactarData(fim.data)}T${fim.hora}`,
      );
    } else {
      const dataFimBase = dataFimInformada || dataInicio;
      linhas.push(
        `DTSTART;VALUE=DATE:${_icsCompactarData(dataInicio)}`,
        `DTEND;VALUE=DATE:${_icsSomarDia(dataFimBase, 1)}`,
      );
    }

    linhas.push(`SUMMARY:${_icsEscapar(item.titulo || opcoes.titulo || 'Evento')}`);
    if (item.local) linhas.push(`LOCATION:${_icsEscapar(item.local)}`);
    if (item.desc || item.descricao) linhas.push(`DESCRIPTION:${_icsEscapar(item.desc || item.descricao)}`);
    if (opcoes.url) linhas.push(`URL:${String(opcoes.url).replace(/\r|\n/g, '')}`);
    linhas.push('END:VEVENT', 'END:VCALENDAR');

    return linhas.map(_icsDobrarLinha).join('\r\n') + '\r\n';
  }

  /* ---------- Fase 4.1: uploads (allowlist espelhada no Storage) ---------- */
  const UPLOAD_MIMES_ARQUIVO = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'application/zip',
    'image/jpeg',
    'image/png',
    'image/webp',
  ];
  const UPLOAD_MIMES_IMAGEM = ['image/jpeg', 'image/png', 'image/webp'];
  const UPLOAD_EXT_MIME = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain',
    zip: 'application/zip',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  const UPLOAD_REGRAS = {
    arquivo: {
      rotulo: 'Arquivo',
      maxMB: 10,
      mimes: UPLOAD_MIMES_ARQUIVO,
      extensoes: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'zip', 'jpg', 'jpeg', 'png', 'webp'],
      formatos: 'PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, ZIP, JPG, PNG ou WebP',
    },
    foto: {
      rotulo: 'Imagem',
      maxMB: 10,
      mimes: UPLOAD_MIMES_IMAGEM,
      extensoes: ['jpg', 'jpeg', 'png', 'webp'],
      formatos: 'JPG, PNG ou WebP',
    },
    manualImagem: {
      rotulo: 'Imagem',
      maxMB: 10,
      mimes: UPLOAD_MIMES_IMAGEM,
      extensoes: ['jpg', 'jpeg', 'png', 'webp'],
      formatos: 'JPG, PNG ou WebP',
    },
  };

  function uploadAceitos(contexto) {
    const regra = UPLOAD_REGRAS[contexto] || UPLOAD_REGRAS.arquivo;
    return [...regra.mimes, ...regra.extensoes.map((ext) => `.${ext}`)].join(',');
  }

  function validarUpload(file, contexto) {
    const regra = UPLOAD_REGRAS[contexto] || UPLOAD_REGRAS.arquivo;
    if (!file || typeof file !== 'object' || !file.name) {
      return { ok: false, erro: `${regra.rotulo} inválido.` };
    }
    if (Number(file.size) > regra.maxMB * 1024 * 1024) {
      return { ok: false, erro: `${regra.rotulo} maior que ${regra.maxMB} MB.` };
    }
    const extensao = (/\.([a-z0-9]+)$/i.exec(String(file.name))?.[1] || '').toLowerCase();
    if (!regra.extensoes.includes(extensao)) {
      return { ok: false, erro: `${regra.rotulo} não permitido. Formatos aceitos: ${regra.formatos}.` };
    }
    const tipo = String(file.type || '').trim().toLowerCase();
    const generico = !tipo || tipo === 'application/octet-stream';
    if (!generico && !regra.mimes.includes(tipo)) {
      return { ok: false, erro: `${regra.rotulo} não permitido. Formatos aceitos: ${regra.formatos}.` };
    }
    return { ok: true, mime: generico ? UPLOAD_EXT_MIME[extensao] : tipo };
  }

  function mensagemErroUpload(error) {
    const texto = String(error?.message || error || '').trim();
    if (/mime|not supported|content.?type|invalid.*type/i.test(texto)) {
      return 'Tipo de arquivo não permitido pelo servidor.';
    }
    if (/size|too large|payload|exceeded|maximum allowed/i.test(texto)) {
      return 'Arquivo maior que o limite permitido (10 MB).';
    }
    if (/failed to fetch|network|load failed|fetch/i.test(texto)) {
      return 'Falha de conexão ao enviar o arquivo.';
    }
    return texto || 'Falha no upload.';
  }

  /* ---------- Fase 4.1b: validacoes de formulario ---------- */
  const CAMPOS_LIMITE_500 = new Set([
    'titulo', 'nome', 'nome_completo', 'categoria', 'orgao', 'local',
    'url', 'prazo', 'publico', 'acesso',
  ]);
  const CAMPOS_LIMITE_10000 = new Set([
    'descricao', 'desc', 'observacoes', 'obs', 'como_solicitar', 'texto',
  ]);

  function normalizarNomeRegistro(valor) {
    return String(valor ?? '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  function encontrarRegistroDuplicado(itens, idAtual, nome, campo = 'titulo') {
    const alvo = normalizarNomeRegistro(nome);
    if (!alvo) return null;
    const id = Number(idAtual) || 0;
    return (Array.isArray(itens) ? itens : []).find((item) => {
      if (!item || typeof item !== 'object') return false;
      if (id && Number(item.id) === id) return false;
      return normalizarNomeRegistro(item[campo]) === alvo;
    }) || null;
  }

  function validarUrlHttps(valor) {
    const texto = String(valor ?? '').trim();
    if (!texto) return '';
    try {
      const url = new URL(texto);
      if (url.protocol === 'https:' && url.hostname) return '';
    } catch {
      // cai no retorno padrao abaixo
    }
    return 'Informe uma URL https:// válida.';
  }

  function _validarLimitesValor(valor) {
    if (Array.isArray(valor)) {
      for (const item of valor) {
        const erro = _validarLimitesValor(item);
        if (erro) return erro;
      }
      return '';
    }
    if (!valor || typeof valor !== 'object') return '';
    for (const [chave, v] of Object.entries(valor)) {
      if (typeof v === 'string') {
        if (CAMPOS_LIMITE_500.has(chave) && v.length > 500) {
          return `O campo "${chave}" excede o limite de 500 caracteres.`;
        }
        if (CAMPOS_LIMITE_10000.has(chave) && v.length > 10000) {
          return `O campo "${chave}" excede o limite de 10.000 caracteres.`;
        }
      } else {
        const erro = _validarLimitesValor(v);
        if (erro) return erro;
      }
    }
    return '';
  }

  function validarLimitesTexto(dados) {
    return _validarLimitesValor(dados);
  }

  /* ---------- Fase 5.4: texto resumido do servico para WhatsApp ---------- */
  function _truncarWhatsApp(valor, max) {
    const texto = String(valor ?? '').replace(/\s+/g, ' ').trim();
    if (texto.length <= max) return texto;
    return `${texto.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
  }

  function montarTextoWhatsAppServico(servico, processo) {
    if (!servico || typeof servico !== 'object') return '';
    const linhas = [];
    const nome = String(servico.nome || '').trim();
    if (nome) linhas.push(`*${nome}*`);
    const descricao = _truncarWhatsApp(servico.descricao, 300);
    if (descricao) linhas.push(`O que é: ${descricao}`);
    const publico = _truncarWhatsApp(servico.publico, 160);
    if (publico) linhas.push(`Público-alvo: ${publico}`);

    const docs = (Array.isArray(servico.documentos) ? servico.documentos : [])
      .map((doc) => (doc && typeof doc === 'object' ? doc.nome : doc))
      .map((nomeDoc) => String(nomeDoc || '').trim())
      .filter(Boolean)
      .map((nomeDoc) => `• ${_truncarWhatsApp(nomeDoc, 120)}`);
    if (docs.length) linhas.push(`Documentos necessários:\n${docs.join('\n')}`);

    const etapas = (Array.isArray(processo?.etapas) ? processo.etapas : [])
      .map((etapa) => {
        if (!etapa) return '';
        if (typeof etapa === 'string') return _truncarWhatsApp(etapa, 140);
        return _truncarWhatsApp(etapa.titulo || etapa.descricao || '', 140);
      })
      .filter(Boolean);
    if (etapas.length) {
      linhas.push(`Passo a passo:\n${etapas.map((etapa, i) => `${i + 1}. ${etapa}`).join('\n')}`);
    } else {
      const como = _truncarWhatsApp(servico.como_solicitar, 500);
      if (como) linhas.push(`Como solicitar: ${como}`);
    }

    const prazo = _truncarWhatsApp(servico.prazo, 120);
    if (prazo) linhas.push(`Prazo estimado: ${prazo}`);

    const texto = linhas.join('\n\n').trim();
    if (texto.length <= 1500) return texto;
    return `${texto.slice(0, 1499).trimEnd()}…`;
  }

  /* ---------- Seguranca: bloqueio de exibicao em iframe (clickjacking) ---------- */
  function deveBloquearIframe(topRef, selfRef, search) {
    if (!topRef || topRef === selfRef) return false;
    try {
      if (new URLSearchParams(search || '').get('previa') === '1') return false;
    } catch {
      // sem URLSearchParams: mantem bloqueio
    }
    return true;
  }

  function _aplicarBloqueioIframe() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.classList.add('sis-framed');
    const style = document.createElement('style');
    style.textContent = [
      'html.sis-framed body{display:none!important}',
      'html.sis-framed::after{content:"Esta página não pode ser exibida dentro de outra página. Abra o SisAgri diretamente no endereço dele.";',
      'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;',
      'background:#f5f4ef;color:#1f2933;font:600 16px/1.5 system-ui,sans-serif;text-align:center;z-index:2147483647}',
    ].join('');
    if (document.head) document.head.appendChild(style);
    try {
      if (window.top) window.top.location = window.self.location.href;
    } catch {
      // navegacao do topo bloqueada por origem diferente: mantem o aviso
    }
    const montarAviso = () => {
      if (!document.body) return;
      const aviso = document.createElement('div');
      aviso.setAttribute('role', 'alert');
      aviso.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;background:#f5f4ef;color:#1f2933;font:600 16px/1.5 system-ui,sans-serif;text-align:center;z-index:2147483647';
      aviso.textContent = 'Esta página não pode ser exibida dentro de outra página. Abra o SisAgri diretamente no endereço dele.';
      document.body.replaceChildren(aviso);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', montarAviso, { once: true });
    } else {
      montarAviso();
    }
  }

  if (
    typeof window !== 'undefined'
    && deveBloquearIframe(window.top, window.self, typeof location !== 'undefined' ? location.search : '')
  ) {
    _aplicarBloqueioIframe();
  }

  global.SisUtils = {
    escapeHtml,
    escapeAttr,
    urlSegura,
    htmlComLinks,
    mascararCpf,
    mascararTelefone,
    mascararEmail,
    mascararChassi,
    mascararRenavam,
    csvCampo,
    montarCSV,
    gerarICS,
    uploadAceitos,
    validarUpload,
    mensagemErroUpload,
    normalizarNomeRegistro,
    encontrarRegistroDuplicado,
    validarUrlHttps,
    validarLimitesTexto,
    montarTextoWhatsAppServico,
    deveBloquearIframe,
  };
})(typeof window !== 'undefined' ? window : globalThis);
