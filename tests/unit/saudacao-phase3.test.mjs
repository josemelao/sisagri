import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts, criarElemento } from '../helpers/load-script.mjs';

function montar() {
  const h1 = criarElemento('h1');
  const h = carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], {
    supabase: false,
    elementos: { 'saudacao-dashboard': h1 },
  });
  return { h, h1 };
}

test('montarSaudacao usa hora e nome do email', () => {
  const { h } = montar();
  const montarTexto = h.get('montarSaudacao');
  const manha = new Date(2026, 0, 1, 9, 0, 0);
  const tarde = new Date(2026, 0, 1, 15, 0, 0);
  const noite = new Date(2026, 0, 1, 21, 0, 0);
  assert.equal(montarTexto({ email: 'ana.paula@exemplo.test' }, manha), 'Bom dia, Ana Paula');
  assert.equal(montarTexto({ email: 'ana_paula-silva@exemplo.test' }, tarde), 'Boa tarde, Ana Paula Silva');
  assert.equal(montarTexto({ email: 'joao@exemplo.test' }, noite), 'Boa noite, Joao');
  assert.equal(montarTexto({ nome: 'Maria Clara', email: 'x@y.test' }, manha), 'Bom dia, Maria Clara');
  assert.equal(montarTexto(null, manha), 'Bom dia, equipe');
});

test('atualizarSaudacao usa usuario autenticado e mantem equipe sem nome', () => {
  const { h, h1 } = montar();
  h.run('DB.autenticado = () => true; DB.usuarioAtual = () => ({ email: "carlos.souza@x.test" });');
  h.get('atualizarSaudacao')(new Date(2026, 0, 1, 10));
  assert.equal(h1.textContent, 'Bom dia, Carlos Souza');

  h.run('DB.usuarioAtual = () => ({});');
  h.get('atualizarSaudacao')(new Date(2026, 0, 1, 10));
  assert.equal(h1.textContent, 'Bom dia, equipe');
});
