import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChurchFactory } from '../src/services/igrejaServices.js';

function fixture(failBalance = false, hasTrigger = false) {
  const calls = [];
  const conn = {
    beginTransaction: async () => calls.push('begin'),
    commit: async () => calls.push('commit'),
    rollback: async () => calls.push('rollback'),
    end: async () => calls.push('end'),
    query: async (sql, values) => {
      calls.push([sql, values]);
      if (sql.startsWith('SELECT id_saldo')) return [hasTrigger ? [{ id_saldo: 7 }] : []];
      if (sql.includes('WHERE i.cnpj_chave')) return [[]]; // CNPJ livre
      if (sql.includes('FROM assinaturas a')) return [[]]; // matriz sem plano: sem limite de filiais
      if (sql.startsWith('INSERT INTO saldo') && failBalance) throw new Error('Saldo indisponível');
      return [{ insertId: 42 }];
    },
  };
  return { database: { connect: async () => conn }, calls };
}

test('igreja nova recebe saldo zero na mesma transação', async () => {
  const { database, calls } = fixture();
  const id = await createChurchFactory(database)('Nova', '11.222.333/0001-81', null, null, 'M', '1', 'Rua', 'B', 'C', null);
  assert.equal(id, 42);
  assert.ok(calls.some(call => Array.isArray(call) && call[0].startsWith('INSERT INTO saldo') && call[1][1] === 42));
  assert.ok(calls.includes('commit'));
});

test('falha ao criar saldo desfaz a igreja', async () => {
  const { database, calls } = fixture(true);
  await assert.rejects(createChurchFactory(database)('Nova', '11.222.333/0001-81', null, null, 'M', '1', 'Rua', 'B', 'C', null));
  assert.ok(calls.includes('rollback'));
  assert.ok(!calls.includes('commit'));
});

test('trigger existente não cria saldo duplicado', async () => {
  const { database, calls } = fixture(false, true);
  await createChurchFactory(database)('Nova', '11.222.333/0001-81', null, null, 'M', '1', 'Rua', 'B', 'C', null);
  assert.ok(!calls.some(call => Array.isArray(call) && call[0].startsWith('INSERT INTO saldo')));
});

test('matriz nova começa no teste grátis; filial não ganha assinatura própria', async () => {
  const matriz = fixture();
  await createChurchFactory(matriz.database)('Nova', '11.222.333/0001-81', null, null, 'M', '1', 'Rua', 'B', 'C', null);
  const trial = matriz.calls.find(call => Array.isArray(call) && call[0].startsWith('INSERT INTO assinaturas'));
  assert.ok(trial, 'deveria criar a assinatura em teste');
  assert.equal(trial[1][0], 42);
  assert.ok(matriz.calls.indexOf(trial) < matriz.calls.indexOf('commit'));

  const filial = fixture();
  await createChurchFactory(filial.database)('Filial', '11.222.333/0001-81', null, null, 'M', '1', 'Rua', 'B', 'C', 7);
  assert.ok(!filial.calls.some(call => Array.isArray(call) && call[0].startsWith('INSERT INTO assinaturas')));
});
