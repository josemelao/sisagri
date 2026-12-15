/**
 * Guarda de layout dos dois repositorios.
 *
 * O repo publico (`josemelao/sisagri`) fica somente com o runtime, codigo e
 * testes tecnicos. A documentacao operacional vive no repo privado
 * `josemelao/sisagri-operacao` (docs/, supabase/README.md e o seed de contas
 * de teste).
 *
 * Falha se caminhos privados reaparecerem no publico. Rodado por
 * `npm run check:repo`, que faz parte de `npm run check`.
 */

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const proibidos = [
  'docs',
  'supabase/README.md',
  'supabase/tests/00a_seed_auth.sql',
];

const obrigatorios = [
  '.github/workflows/pages.yml',
  'index.html',
  'admin.html',
  'script.js',
  'admin.js',
  'db.js',
  'dados.js',
  'admin.css',
];

const encontrados = proibidos.filter((caminho) => existsSync(resolve(raiz, caminho)));
const faltando = obrigatorios.filter((caminho) => !existsSync(resolve(raiz, caminho)));

if (encontrados.length) {
  console.error('ERRO: caminho de documentacao operacional no repo publico:');
  encontrados.forEach((caminho) => console.error(`  - ${caminho}`));
  console.error('Mova para o repo privado `sisagri-operacao` (ver AGENTS.md).');
}

if (faltando.length) {
  console.error('ERRO: arquivo de runtime obrigatorio ausente:');
  faltando.forEach((caminho) => console.error(`  - ${caminho}`));
}

if (encontrados.length || faltando.length) {
  process.exit(1);
}

console.log('OK — layout do repo publico correto (runtime aqui; operacao no privado).');
