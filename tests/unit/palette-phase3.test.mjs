import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function montar() {
  return carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], { supabase: false });
}

test('atalhoPalette abre/fecha com Ctrl+K, Cmd+K e / fora de campo', () => {
  const h = montar();
  const atalho = h.get('atalhoPalette');
  const div = { tagName: 'DIV', isContentEditable: false };
  const input = { tagName: 'INPUT', isContentEditable: false };

  assert.equal(atalho({ key: 'k', ctrlKey: true }, div), 'toggle');
  assert.equal(atalho({ key: 'K', metaKey: true }, div), 'toggle');
  assert.equal(atalho({ key: 'k', ctrlKey: true, altKey: true }, div), '');
  assert.equal(atalho({ key: '/', ctrlKey: false, metaKey: false, altKey: false }, div), 'abrir');
  assert.equal(atalho({ key: '/', ctrlKey: false, metaKey: false, altKey: false }, input), '');
  assert.equal(atalho({ key: '/', ctrlKey: true }, div), '');
  assert.equal(atalho({ key: 'a', ctrlKey: true }, div), '');
});
