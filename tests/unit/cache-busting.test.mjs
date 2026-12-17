/**
 * Fase 4.2 — cache busting dos assets locais.
 *
 * Garante que CSS e JS locais carregados por index.html/admin.html tenham a
 * mesma query `?v=<package.json version>`, evitando cache antigo entre deploys.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HTMLS = ['index.html', 'admin.html'];
const versao = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version;

function assetsLocais(html) {
  const estilos = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  return [...estilos, ...scripts].filter((url) => !/^https?:\/\//i.test(url));
}

test('assets locais usam ?v=<versao do package.json> nos dois HTMLs', () => {
  for (const arquivo of HTMLS) {
    const html = fs.readFileSync(path.join(RAIZ, arquivo), 'utf8');
    const assets = assetsLocais(html);
    assert.ok(assets.length > 0, `${arquivo}: nenhum asset local encontrado`);
    for (const url of assets) {
      assert.equal(
        url.endsWith(`?v=${versao}`),
        true,
        `${arquivo}: asset sem cache busting (${url})`,
      );
      const caminho = url.split('?')[0];
      assert.ok(fs.existsSync(path.join(RAIZ, caminho)), `${arquivo}: asset inexistente ${caminho}`);
    }
  }
});
