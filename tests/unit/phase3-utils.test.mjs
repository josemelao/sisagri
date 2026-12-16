/**
 * Fase 3 — helpers puros: mascaramento de PII, CSV e ICS (RFC 5545).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { carregarScripts } from '../helpers/load-script.mjs';

function utils() {
  const h = carregarScripts(['js/core/utils.js'], { supabase: false });
  return h.get('SisUtils');
}

test('mascaras de PII nao expoem digitos e tratam vazio', () => {
  const u = utils();
  assert.equal(u.mascararCpf('111.222.333-44'), '***.***.***-**');
  assert.equal(u.mascararCpf(''), '—');
  assert.equal(u.mascararTelefone('61 99999-0000'), '(**) ****-****');
  assert.equal(u.mascararTelefone(null), '—');
  assert.equal(u.mascararEmail('ana@exemplo.test'), '***@***');
  assert.equal(u.mascararEmail(''), '—');
  assert.equal(u.mascararChassi('9BWZZZ377VT004251'), '****************');
  assert.equal(u.mascararChassi(''), '—');
  assert.equal(u.mascararRenavam('12345678901'), '***********');
});

test('csvCampo e montarCSV usam ; aspas duplas BOM e CRLF', () => {
  const u = utils();
  assert.equal(u.csvCampo('simples'), 'simples');
  assert.equal(u.csvCampo('com;ponto'), '"com;ponto"');
  assert.equal(u.csvCampo('diz "oi"'), '"diz ""oi"""');
  assert.equal(u.csvCampo('linha1\nlinha2'), '"linha1\nlinha2"');
  assert.equal(u.csvCampo(null), '');

  const csv = u.montarCSV(['Nome', 'Obs'], [['Ana', 'a;b'], ['Bia', 'ok']]);
  assert.equal(csv.charCodeAt(0), 0xFEFF);
  assert.ok(csv.includes('Nome;Obs\r\n'));
  assert.ok(csv.includes('Ana;"a;b"\r\n'));
  assert.ok(csv.endsWith('\r\n'));
});

test('gerarICS all-day usa VALUE=DATE e DTEND no dia seguinte', () => {
  const u = utils();
  const ics = u.gerarICS({
    id: 3,
    titulo: 'Reunião, técnica; teste',
    data: '2026-12-20',
    local: 'Sala A',
    desc: 'Linha 1\nLinha 2',
  }, { agora: '2026-12-15T12:00:00Z', url: 'https://exemplo/sisagri/#/agenda/evento/3' });

  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.includes('PRODID:-//SisAgri SMADER//PT-BR'));
  assert.ok(ics.includes('UID:sisagri-evento-3@cidadeocidental'));
  assert.ok(ics.includes('DTSTAMP:20261215T120000Z'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261220'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261221'));
  assert.ok(ics.includes('SUMMARY:Reunião\\, técnica\\; teste'));
  assert.ok(ics.includes('DESCRIPTION:Linha 1\\nLinha 2'));
  assert.ok(ics.includes('LOCATION:Sala A'));
  assert.ok(ics.includes('URL:https://exemplo/sisagri/#/agenda/evento/3'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(ics.includes('\r\n'));
});

test('gerarICS com hora usa America/Sao_Paulo e DTEND com hora_fim', () => {
  const u = utils();
  const ics = u.gerarICS({
    id: 8,
    titulo: 'Evento com hora',
    data: '2026-12-20',
    hora: '09:30',
    hora_fim: '11:00',
  }, { agora: '2026-12-15T12:00:00Z' });

  assert.ok(ics.includes('BEGIN:VTIMEZONE'));
  assert.ok(ics.includes('TZID:America/Sao_Paulo'));
  assert.ok(ics.includes('DTSTART;TZID=America/Sao_Paulo:20261220T093000'));
  assert.ok(ics.includes('DTEND;TZID=America/Sao_Paulo:20261220T110000'));
  assert.ok(!ics.includes('DTSTART;VALUE=DATE'));
});

test('gerarICS dobra linhas longas e escapa barra invertida', () => {
  const u = utils();
  const ics = u.gerarICS({
    id: 9,
    titulo: 'A'.repeat(120),
    data: '2026-12-20',
    desc: 'C:\\pasta\\arquivo',
  }, { agora: '2026-12-15T12:00:00Z' });

  assert.ok(ics.includes('DESCRIPTION:C:\\\\pasta\\\\arquivo'));
  const linhas = ics.split('\r\n');
  for (const linha of linhas) {
    assert.ok(Buffer.byteLength(linha, 'utf8') <= 75, `linha ICS passou de 75 octetos: ${linha.length}`);
  }
});
