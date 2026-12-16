/**
 * Muse API: seguranca do token (hash, tempo constante e Bearer estrito).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashSha256Hex,
  iguaisTempoConstante,
  extrairBearer,
} from '../../supabase/functions/muse-api/seguranca.mjs';

test('hashSha256Hex gera hex minusculo de 64 caracteres', async () => {
  assert.equal(
    await hashSha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
  const hash = await hashSha256Hex('token-de-teste');
  assert.match(hash, /^[0-9a-f]{64}$/);
});

test('iguaisTempoConstante compara sem atalhos por conteudo', () => {
  assert.equal(iguaisTempoConstante('abc', 'abc'), true);
  assert.equal(iguaisTempoConstante('abc', 'abd'), false);
  assert.equal(iguaisTempoConstante('abc', 'abcd'), false);
  assert.equal(iguaisTempoConstante('', ''), true);
  assert.equal(iguaisTempoConstante(null, 'abc'), false);
  assert.equal(iguaisTempoConstante('abc', undefined), false);
});

test('extrairBearer aceita somente Bearer com token no formato esperado', () => {
  const token = 'a'.repeat(64);
  assert.equal(extrairBearer(`Bearer ${token}`), token);
  assert.equal(extrairBearer(`bearer ${token}`), token);
  assert.equal(extrairBearer(`Bearer ${'A_b-9'.repeat(8)}`), 'A_b-9'.repeat(8));
  assert.equal(extrairBearer(`Bearer ${token}?x=1`), null);

  for (const header of [
    null,
    '',
    'Basic abc',
    `Basic ${token}`,
    `Bearer  ${token}`,
    `Bearer ${'a'.repeat(31)}`,
    `Bearer ${'a'.repeat(129)}`,
    `Bearer ${'a'.repeat(31)} ${'b'.repeat(1)}`,
    `Bearer ${token} extra`,
    `Bearer ${token}\n`,
  ]) {
    assert.equal(extrairBearer(header), null, JSON.stringify(header));
  }
});
