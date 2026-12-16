import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function montar() {
  return carregarScripts(['js/core/utils.js', 'db.js', 'script.js'], { supabase: false });
}

test('getEventoTiming ignora data_fim anterior a data (legado) e usa o dia inicial', () => {
  const h = montar();
  const timing = h.get('getEventoTiming')({
    id: 1,
    titulo: 'Teste',
    tipo: 'evento',
    data: '2026-12-17',
    data_fim: '2026-12-16',
  });
  assert.ok(timing.inicio);
  assert.ok(timing.fim);
  assert.equal(timing.inicio.getDate(), 17);
  assert.equal(timing.fim.getDate(), 17);
  assert.equal(timing.inicio.getMonth(), 11);
});

test('getEventoTiming mantem intervalo valido de multiplos dias', () => {
  const h = montar();
  const timing = h.get('getEventoTiming')({
    id: 2,
    titulo: 'Teste',
    tipo: 'evento',
    data: '2026-12-17',
    data_fim: '2026-12-18',
  });
  assert.equal(timing.inicio.getDate(), 17);
  assert.equal(timing.fim.getDate(), 18);
});
