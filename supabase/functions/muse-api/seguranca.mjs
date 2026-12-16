/**
 * Seguranca do token do Muse: hash SHA-256, comparacao em tempo constante e
 * extracao estrita do Bearer. Modulo puro (WebCrypto), usado em Node e Deno.
 */

function paraHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashSha256Hex(texto) {
  if (typeof texto !== 'string') {
    throw new TypeError('texto deve ser string');
  }
  const bytes = new TextEncoder().encode(texto);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return paraHex(digest);
}

export function iguaisTempoConstante(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;

  const max = Math.max(a.length, b.length);
  let diferenca = a.length ^ b.length;
  for (let i = 0; i < max; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diferenca |= ca ^ cb;
  }
  return diferenca === 0;
}

export function extrairBearer(header) {
  if (typeof header !== 'string') return null;
  const m = /^Bearer ([A-Za-z0-9_-]{32,128})$/i.exec(header);
  return m ? m[1] : null;
}
