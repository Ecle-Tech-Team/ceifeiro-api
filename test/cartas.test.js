import test from 'node:test';
import assert from 'node:assert/strict';
import { lerCarta, somarDias, numeroCarta, createCartas, CartaError } from '../src/services/cartasServices.js';

const valida = { tipo: 'rec', id_membro: 7, destino: '  Igreja  Batista Esperança ', observacao: '', dias: '60' };

test('cartas: valida tipo, membro, destino, observação e validade', () => {
  assert.deepEqual(lerCarta(valida), { tipo: 'rec', id_membro: 7, destino: 'Igreja Batista Esperança', observacao: null, dias: 60 });
  for (const ruim of [{ tipo: 'x' }, { id_membro: 0 }, { id_membro: '7a' }, { destino: ' ' }, { destino: 'x'.repeat(151) },
    { observacao: 'x'.repeat(501) }, { observacao: 3 }, { dias: 45 }]) {
    assert.throws(() => lerCarta({ ...valida, ...ruim }), CartaError, JSON.stringify(ruim));
  }
});

test('cartas: validade conta dias de calendário e o número tem o ano', () => {
  assert.equal(somarDias('2026-11-17', 30), '2026-12-17');
  assert.equal(somarDias('2026-12-10', 60), '2027-02-08');
  assert.equal(somarDias('2028-02-01', 30), '2028-03-02');
  assert.equal(numeroCarta(2026, 15), '2026/015');
  assert.equal(numeroCarta(2026, 1234), '2026/1234');
});

function fakeDb({ membroDaIgreja = true, maior = 14 } = {}) {
  const log = [];
  const conn = {
    beginTransaction: async () => log.push('begin'), commit: async () => log.push('commit'), rollback: async () => log.push('rollback'), end: async () => {},
    query: async (sql, v) => {
      log.push([sql.trim().split(/\s+/).slice(0, 2).join(' '), v]);
      if (/FROM membro/.test(sql)) return [membroDaIgreja ? [{ id_membro: v[0] }] : []];
      if (/MAX\(numero\)/.test(sql)) return [[{ proximo: maior + 1 }]];
      if (/^INSERT/.test(sql.trim())) return [{ insertId: 99 }];
      return [[{ id_carta: 99, ano: 2026, numero: maior + 1, tipo: 'rec', nome: 'Débora' }]];
    },
  };
  return { log, db: { connect: async () => conn } };
}

test('cartas: emite com o próximo número do ano da igreja e grava quem assinou', async () => {
  const { log, db } = fakeDb();
  const carta = await createCartas(db).emitir({ id_igreja: 1, id_user: 2, nome: 'Pr. Samuel' }, lerCarta(valida), '2026-12-10');
  assert.equal(carta.num, '2026/015');
  const insert = log.find(l => Array.isArray(l) && l[0] === 'INSERT INTO');
  assert.deepEqual(insert[1], [1, 2026, 15, 'rec', 7, 'Igreja Batista Esperança', null, '2026-12-10', '2027-02-08', 2, 'Pr. Samuel']);
  assert.equal(log.at(-1), 'commit');
});

test('cartas: membro de outra igreja não recebe carta', async () => {
  const { log, db } = fakeDb({ membroDaIgreja: false });
  await assert.rejects(createCartas(db).emitir({ id_igreja: 1, id_user: 2 }, lerCarta(valida), '2026-12-10'), CartaError);
  assert.ok(log.includes('rollback'));
  assert.ok(!log.some(l => Array.isArray(l) && l[0] === 'INSERT INTO'));
});
