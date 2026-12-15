import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function criarOverlayComEventos() {
  const ouvintes = new Map();
  return {
    addEventListener(tipo, fn) {
      if (!ouvintes.has(tipo)) ouvintes.set(tipo, []);
      ouvintes.get(tipo).push(fn);
    },
    disparar(tipo, target) {
      (ouvintes.get(tipo) || []).forEach((fn) => fn({ target }));
    },
  };
}

function carregarApp(overlay) {
  return carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], {
    supabase: false,
    elementos: { 'teste-detail-overlay': overlay },
  });
}

test('detail-panel: fecha quando pointerdown e pointerup acontecem no backdrop', () => {
  const overlay = criarOverlayComEventos();
  const h = carregarApp(overlay);
  let fechou = 0;

  h.get('bindDetailBackdropClose')('teste-detail-overlay', () => { fechou += 1; });
  overlay.disparar('pointerdown', overlay);
  overlay.disparar('pointerup', overlay);

  assert.equal(fechou, 1);
});

test('detail-panel: nao fecha quando o gesto comeca dentro do painel e termina fora', () => {
  const overlay = criarOverlayComEventos();
  const painel = { id: 'painel' };
  const h = carregarApp(overlay);
  let fechou = 0;

  h.get('bindDetailBackdropClose')('teste-detail-overlay', () => { fechou += 1; });
  overlay.disparar('pointerdown', painel);
  overlay.disparar('pointerup', overlay);

  assert.equal(fechou, 0);
});

test('detail-panel: nao fecha quando pointerdown comeca fora e pointerup termina no painel', () => {
  const overlay = criarOverlayComEventos();
  const painel = { id: 'painel' };
  const h = carregarApp(overlay);
  let fechou = 0;

  h.get('bindDetailBackdropClose')('teste-detail-overlay', () => { fechou += 1; });
  overlay.disparar('pointerdown', overlay);
  overlay.disparar('pointerup', painel);

  assert.equal(fechou, 0);
});

test('detail-panel: pointercancel limpa o estado do gesto', () => {
  const overlay = criarOverlayComEventos();
  const h = carregarApp(overlay);
  let fechou = 0;

  h.get('bindDetailBackdropClose')('teste-detail-overlay', () => { fechou += 1; });
  overlay.disparar('pointerdown', overlay);
  overlay.disparar('pointercancel', overlay);
  overlay.disparar('pointerup', overlay);

  assert.equal(fechou, 0);
});
