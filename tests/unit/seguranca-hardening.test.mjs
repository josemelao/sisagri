/**
 * Hardening de seguranca (deep analysis 2026-12-17): bloqueio de iframe.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function utils() {
  return carregarScripts(['js/core/utils.js'], { supabase: false }).get('SisUtils');
}

test('deveBloquearIframe: top-level nao bloqueia; iframe bloqueia; previa e permitida', () => {
  const u = utils();
  const self = {};
  assert.equal(u.deveBloquearIframe(self, self, ''), false);
  assert.equal(u.deveBloquearIframe(undefined, self, ''), false);
  assert.equal(u.deveBloquearIframe({}, self, ''), true);
  assert.equal(u.deveBloquearIframe({}, self, '?previa=1'), false);
  assert.equal(u.deveBloquearIframe({}, self, '?foo=1&previa=1'), false);
  assert.equal(u.deveBloquearIframe({}, self, '?previa=0'), true);
});
