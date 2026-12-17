/**
 * Fluxos compartilhados de autenticacao: MFA do admin, recuperacao de senha,
 * nova senha e logout por inatividade.
 *
 * Depende de `DB` (db.js) e de `SisUtils` (utils.js). Nao usa handler inline:
 * CSP script-src 'self'.
 */
(function () {
  const CHAVE_ATIVIDADE = 'sisagri_ultima_atividade';
  const CHAVE_AVISO = 'sisagri_aviso_sessao';
  let timerInatividade = null;
  let ultimoRegistro = 0;
  let minutosAtuais = 360;
  let aoExpirarAtual = null;
  let recoveryPendente = false;
  let recoveryAberto = false;
  try {
    const hashAtual = typeof location !== 'undefined' ? (location.hash || '') : '';
    const buscaAtual = typeof location !== 'undefined' ? (location.search || '') : '';
    recoveryPendente = /(?:^|[#&?])type=recovery(?:&|$)/.test(hashAtual)
      || /(?:^|[?&])type=recovery(?:&|$)/.test(buscaAtual);
  } catch {
    recoveryPendente = false;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function garantirOverlay() {
    if (el('sis-auth-overlay')) return el('sis-auth-overlay');
    const wrap = document.createElement('div');
    wrap.id = 'sis-auth-overlay';
    wrap.className = 'sis-auth-overlay';
    wrap.hidden = true;
    wrap.innerHTML = `
      <div class="sis-auth-box" role="dialog" aria-modal="true" aria-labelledby="sis-auth-title">
        <h2 id="sis-auth-title"></h2>
        <p id="sis-auth-desc"></p>
        <img id="sis-auth-qr" alt="QR code do autenticador" hidden />
        <code id="sis-auth-secret" hidden></code>
        <form id="sis-auth-form">
          <label id="sis-auth-label" for="sis-auth-input">Codigo</label>
          <input id="sis-auth-input" type="text" autocomplete="one-time-code" inputmode="numeric" />
          <label id="sis-auth-label2" for="sis-auth-input2" hidden>Confirmar senha</label>
          <input id="sis-auth-input2" type="password" autocomplete="new-password" hidden />
          <p id="sis-auth-erro" role="alert" hidden></p>
          <div class="sis-auth-actions">
            <button type="button" id="sis-auth-cancel" class="sis-auth-secondary">Sair</button>
            <button type="submit" id="sis-auth-submit">Confirmar</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(wrap);
    return wrap;
  }

  function resetOverlay() {
    const overlay = garantirOverlay();
    const qr = el('sis-auth-qr');
    const secret = el('sis-auth-secret');
    const input2 = el('sis-auth-input2');
    const label2 = el('sis-auth-label2');
    const erro = el('sis-auth-erro');
    const input = el('sis-auth-input');
    const label = el('sis-auth-label');
    const form = el('sis-auth-form');
    const submit = el('sis-auth-submit');
    const cancel = el('sis-auth-cancel');
    if (qr) { qr.hidden = true; qr.removeAttribute('src'); }
    if (secret) { secret.hidden = true; secret.textContent = ''; }
    if (input2) { input2.hidden = true; input2.type = 'password'; input2.value = ''; input2.placeholder = ''; }
    if (label2) { label2.hidden = true; label2.textContent = 'Confirmar senha'; }
    if (label) { label.hidden = false; label.textContent = 'Codigo'; }
    if (erro) { erro.hidden = true; erro.textContent = ''; }
    if (input) {
      input.hidden = false;
      input.type = 'text';
      input.value = '';
      input.placeholder = '';
      input.autocomplete = 'one-time-code';
      input.removeAttribute('inputmode');
    }
    if (submit) { submit.type = 'submit'; submit.disabled = false; submit.onclick = null; }
    if (cancel) { cancel.hidden = false; cancel.onclick = null; }
    form?.reset();
    overlay.hidden = false;
    document.body.classList.add('sis-auth-open');
  }

  function fecharOverlay() {
    const overlay = el('sis-auth-overlay');
    if (overlay) overlay.hidden = true;
    document.body.classList.remove('sis-auth-open');
  }

  function erroOverlay(mensagem) {
    const erro = el('sis-auth-erro');
    if (!erro) return;
    erro.textContent = mensagem || 'Nao foi possivel concluir agora.';
    erro.hidden = false;
  }

  function limparErro() {
    const erro = el('sis-auth-erro');
    if (!erro) return;
    erro.hidden = true;
    erro.textContent = '';
  }

  function titulo(texto, descricao, submitTexto, cancelarTexto) {
    const t = el('sis-auth-title');
    const d = el('sis-auth-desc');
    const s = el('sis-auth-submit');
    const c = el('sis-auth-cancel');
    if (t) t.textContent = texto || '';
    if (d) d.textContent = descricao || '';
    if (s) s.textContent = submitTexto || 'Confirmar';
    if (c) c.textContent = cancelarTexto || 'Sair';
  }

  function abrirMfa(papel, opcoes = {}) {
    if (papel !== 'admin') return Promise.resolve(true);
    const cancelar = typeof opcoes.onCancel === 'function' ? opcoes.onCancel : null;
    return (async () => {
      const situacao = await DB.mfaSituacao();
      if (!situacao.ok) {
        resetOverlay();
        titulo('Nao foi possivel validar o MFA', situacao.erro || 'Tente novamente.');
        el('sis-auth-input').hidden = true;
        el('sis-auth-label').textContent = '';
        el('sis-auth-submit').disabled = true;
        el('sis-auth-cancel').onclick = () => { fecharOverlay(); cancelar?.(); };
        erroOverlay(situacao.erro || 'Falha ao consultar o autenticador.');
        return false;
      }
      if (!situacao.temFator) {
        const inscricao = await DB.mfaInscreverTotp('SisAgri admin');
        if (!inscricao.ok) {
          resetOverlay();
          titulo('Cadastrar autenticador', inscricao.erro || 'Nao foi possivel iniciar o cadastro.');
          el('sis-auth-input').hidden = true;
          el('sis-auth-submit').disabled = true;
          el('sis-auth-cancel').onclick = () => { fecharOverlay(); cancelar?.(); };
          erroOverlay(inscricao.erro || 'Falha ao iniciar o cadastro.');
          return false;
        }
        resetOverlay();
        titulo(
          'Proteger a conta de administrador',
          'Escaneie o QR code com o aplicativo autenticador e digite o codigo de 6 digitos.'
        );
        el('sis-auth-label').textContent = 'Codigo do autenticador';
        el('sis-auth-input').placeholder = '000000';
        el('sis-auth-input').setAttribute('inputmode', 'numeric');
        const qr = el('sis-auth-qr');
        const secret = el('sis-auth-secret');
        if (qr && inscricao.qrCode) { qr.src = inscricao.qrCode; qr.hidden = false; }
        if (secret && inscricao.secret) {
          secret.textContent = `Ou digite este segredo: ${inscricao.secret}`;
          secret.hidden = false;
        }
        return await(new Promise((resolve) => {
          const form = el('sis-auth-form');
          const input = el('sis-auth-input');
          const cancelarBtn = el('sis-auth-cancel');
          const finalizar = (ok) => {
            form.onsubmit = null;
            cancelarBtn.onclick = null;
            fecharOverlay();
            if (!ok) cancelar?.();
            resolve(ok);
          };
          cancelarBtn.textContent = 'Sair';
          cancelarBtn.onclick = () => finalizar(false);
          form.onsubmit = async (event) => {
            event.preventDefault();
            limparErro();
            const botao = el('sis-auth-submit');
            if (botao) botao.disabled = true;
            const resposta = await DB.mfaConfirmarTotp(inscricao.factorId, input.value);
            if (botao) botao.disabled = false;
            if (!resposta.ok) { erroOverlay(resposta.erro); return; }
            finalizar(true);
          };
          setTimeout(() => input?.focus(), 30);
        }));
      }
      if (!situacao.precisaDesafiar) return true;

      resetOverlay();
      titulo('Codigo do autenticador', 'Digite o codigo de 6 digitos do aplicativo autenticador.');
      el('sis-auth-label').textContent = 'Codigo do autenticador';
      el('sis-auth-input').placeholder = '000000';
      el('sis-auth-input').setAttribute('inputmode', 'numeric');
      return await(new Promise((resolve) => {
        const form = el('sis-auth-form');
        const input = el('sis-auth-input');
        const cancelarBtn = el('sis-auth-cancel');
        const finalizar = (ok) => {
          form.onsubmit = null;
          cancelarBtn.onclick = null;
          fecharOverlay();
          if (!ok) cancelar?.();
          resolve(ok);
        };
        cancelarBtn.textContent = 'Sair';
        cancelarBtn.onclick = () => finalizar(false);
        form.onsubmit = async (event) => {
          event.preventDefault();
          limparErro();
          const botao = el('sis-auth-submit');
          if (botao) botao.disabled = true;
          const resposta = await DB.mfaDesafiarTotp(situacao.fatores?.[0]?.id, input.value);
          if (botao) botao.disabled = false;
          if (!resposta.ok) { erroOverlay(resposta.erro || 'Codigo invalido.'); return; }
          finalizar(true);
        };
        setTimeout(() => input?.focus(), 30);
      }));
    })();
  }

  function abrirRecuperacao() {
    resetOverlay();
    titulo(
      'Recuperar senha',
      'Informe o e-mail da sua conta. Se ele existir, enviaremos um link para definir uma nova senha.',
      'Enviar link'
    );
    const input = el('sis-auth-input');
    const label = el('sis-auth-label');
    if (input) { input.type = 'email'; input.autocomplete = 'email'; input.placeholder = 'seu@email.com'; }
    if (label) label.textContent = 'E-mail';
    const form = el('sis-auth-form');
    const label2Rec = el('sis-auth-label2');
    const input2Rec = el('sis-auth-input2');
    if (label2Rec) label2Rec.hidden = true;
    if (input2Rec) input2Rec.hidden = true;
    const cancelarBtn = el('sis-auth-cancel');
    cancelarBtn.textContent = 'Fechar';
    cancelarBtn.onclick = () => { fecharOverlay(); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      limparErro();
      const botao = el('sis-auth-submit');
      if (botao) botao.disabled = true;
      const resposta = await DB.solicitarRecuperacao(input.value);
      if (botao) botao.disabled = false;
      if (!resposta.ok) { erroOverlay(resposta.erro); return; }
      titulo('Verifique seu e-mail', 'Se o endereco estiver cadastrado, o link de recuperacao chegara em instantes.', 'Fechar', 'Fechar');
      if (input) input.hidden = true;
      if (label) label.hidden = true;
      const submit = el('sis-auth-submit');
      if (submit) {
        submit.type = 'button';
        submit.onclick = () => { fecharOverlay(); };
      }
      const cancel = el('sis-auth-cancel');
      if (cancel) cancel.hidden = true;
    };
    setTimeout(() => input?.focus(), 30);
  }

  function abrirNovaSenha() {
    resetOverlay();
    titulo(
      'Definir nova senha',
      'Escolha uma senha com pelo menos 8 caracteres. Depois de salvar, voce voltara ao login.',
      'Salvar senha'
    );
    const label = el('sis-auth-label');
    const input = el('sis-auth-input');
    const label2 = el('sis-auth-label2');
    const input2 = el('sis-auth-input2');
    if (label) label.textContent = 'Nova senha';
    if (input) { input.type = 'password'; input.autocomplete = 'new-password'; input.placeholder = ''; }
    if (label2) { label2.hidden = false; label2.textContent = 'Confirmar senha'; }
    if (input2) { input2.hidden = false; input2.type = 'password'; }
    const form = el('sis-auth-form');
    const cancelarBtn = el('sis-auth-cancel');
    cancelarBtn.textContent = 'Voltar';
    cancelarBtn.onclick = () => { fecharOverlay(); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      limparErro();
      if (String(input.value || '').length < 8) { erroOverlay('A senha precisa ter pelo menos 8 caracteres.'); return; }
      if (input.value !== input2.value) { erroOverlay('As senhas nao coincidem.'); return; }
      const botao = el('sis-auth-submit');
      if (botao) botao.disabled = true;
      const resposta = await DB.definirNovaSenha(input.value);
      if (botao) botao.disabled = false;
      if (!resposta.ok) { erroOverlay(resposta.erro); return; }
      let papel = '';
      try {
        papel = await DB.carregarPapel?.() || '';
      } catch {
        papel = '';
      }
      await DB.sair().catch(() => {});
      sessionStorage.setItem(CHAVE_AVISO, 'Senha alterada. Entre novamente.');
      const emAdmin = /\/admin\.html$/i.test(location.pathname);
      const destino = emAdmin && papel === 'consulta' ? 'index.html' : location.pathname;
      location.href = destino;
    };
    setTimeout(() => input?.focus(), 30);
  }

  function tentarAbrirNovaSenhaRecuperacao() {
    if (recoveryAberto) return;
    recoveryAberto = true;
    recoveryPendente = false;
    abrirNovaSenha();
  }

  function emRecuperacao() {
    return recoveryAberto || recoveryPendente;
  }

  function registrarRecuperacao() {
    if (window.__sisRecuperacaoRegistrada) return;
    window.__sisRecuperacaoRegistrada = true;
    DB.aoMudarSessao?.((evento) => {
      if (evento === 'PASSWORD_RECOVERY') tentarAbrirNovaSenhaRecuperacao();
    });
    if (recoveryPendente) {
      const abrir = () => {
        if (recoveryAberto) return;
        tentarAbrirNovaSenhaRecuperacao();
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => setTimeout(abrir, 0), { once: true });
      } else {
        setTimeout(abrir, 0);
      }
    }
  }

  function consumirAviso() {
    const aviso = sessionStorage.getItem(CHAVE_AVISO);
    if (aviso) sessionStorage.removeItem(CHAVE_AVISO);
    return aviso;
  }

  function pararInatividade() {
    if (timerInatividade) clearInterval(timerInatividade);
    timerInatividade = null;
    aoExpirarAtual = null;
    try { localStorage.removeItem(CHAVE_ATIVIDADE); } catch { /* modo privado */ }
  }

  function iniciarInatividade(opcoes = {}) {
    pararInatividade();
    aoExpirarAtual = typeof opcoes.aoExpirar === 'function' ? opcoes.aoExpirar : null;
    const registrar = () => {
      const agora = Date.now();
      if (agora - ultimoRegistro < 15000) return;
      ultimoRegistro = agora;
      localStorage.setItem(CHAVE_ATIVIDADE, String(agora));
    };
    registrar();
    ['pointerdown', 'keydown', 'touchstart', 'focus'].forEach((evento) => {
      window.addEventListener(evento, registrar, { passive: true });
    });

    DB.sessaoInatividadeMinutos().then((minutos) => {
      minutosAtuais = [30, 60, 360].includes(Number(minutos)) ? Number(minutos) : 360;
      const ultima = Number(localStorage.getItem(CHAVE_ATIVIDADE) || 0);
      const expirada = ultima > 0 && (Date.now() - ultima) > minutosAtuais * 60000;
      if (expirada) {
        expirar();
        return;
      }
      timerInatividade = setInterval(() => {
        const ultimaAtividade = Number(localStorage.getItem(CHAVE_ATIVIDADE) || ultima || Date.now());
        if (Date.now() - ultimaAtividade > minutosAtuais * 60000) expirar();
      }, 30000);
    });
  }

  async function expirar() {
    pararInatividade();
    sessionStorage.setItem(CHAVE_AVISO, 'Sessao encerrada por inatividade. Entre novamente.');
    try { await DB.logoutPorInatividade?.(); } catch { /* segue para o reload */ }
    if (aoExpirarAtual) aoExpirarAtual();
    else location.reload();
  }

  window.SisAuth = {
    abrirMfa,
    abrirRecuperacao,
    abrirNovaSenha,
    registrarRecuperacao,
    emRecuperacao,
    iniciarInatividade,
    pararInatividade,
    consumirAviso,
  };
})();
