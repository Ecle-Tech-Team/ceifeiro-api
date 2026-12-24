import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CnpjError, cnpjValido, formatarCnpj, lerCnpj } from '../src/helpers/cnpj.js';
import { createChurchFactory, createChurchResume, createChurchUpdate } from '../src/services/igrejaServices.js';
import { cnpjDeTeste } from './cnpjDeTeste.mjs';

const CNPJ = '11.222.333/0001-81', OUTRO = '12.345.678/0001-95';

test('CNPJ: confere os dígitos, com ou sem pontuação', () => {
  for (const bom of [CNPJ, '11222333000181', OUTRO, cnpjDeTeste()]) assert.ok(cnpjValido(bom), bom);
  for (const ruim of ['11.222.333/0001-82', '00.000.000/0000-00', '1122233300018', '', null, '11.222.333/0001-8A']) assert.ok(!cnpjValido(ruim), String(ruim));
});

test('CNPJ: aceita o formato com letras (exemplo oficial da Receita)', () => {
  assert.ok(cnpjValido('12.ABC.345/01DE-35'));
  assert.ok(cnpjValido('12abc34501de35'));
  assert.ok(!cnpjValido('12.ABC.345/01DE-36'));
  assert.equal(formatarCnpj('12abc34501de35'), '12.ABC.345/01DE-35');
  assert.deepEqual(lerCnpj('12abc34501de35'), { chave: '12ABC34501DE35', texto: '12.ABC.345/01DE-35' });
});

test('CNPJ: valores que não são texto são recusados', () => {
  for (const v of [undefined, 11222333000181, ['11222333000181'], { a: 1 }]) assert.throws(() => lerCnpj(v), CnpjError);
});

// Banco falso: "dona" é a igreja que já usa o CNPJ pedido.
function banco({ dona = null, atual = { cnpj: OUTRO, cnpj_chave: '12345678000195' }, usuarios = 0, duplicado = false } = {}) {
  const feitos = [];
  const conn = {
    beginTransaction: async () => {}, commit: async () => feitos.push(['commit']), rollback: async () => feitos.push(['rollback']), end: async () => {},
    query: async (sql, values) => {
      feitos.push([sql, values]);
      if (sql.includes('WHERE i.cnpj_chave')) return [dona ? [dona] : []];
      if (sql.startsWith('SELECT cnpj')) return [atual ? [atual] : []];
      if (sql.startsWith('SELECT COUNT(*) AS usuarios')) return [[{ usuarios }]];
      if (sql.startsWith('SELECT id_saldo')) return [[]];
      if (sql.includes('FROM assinaturas a')) return [[]];
      if (duplicado && /^(INSERT INTO igreja|UPDATE igreja SET nome)/.test(sql)) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
      return [{ insertId: 42 }];
    },
  };
  return { database: { connect: async () => conn }, feitos, gravou: inicio => feitos.find(([sql]) => sql.startsWith(inicio)) };
}
const criar = (b, matriz = null, cnpj = CNPJ) => createChurchFactory(b.database)('Nova', cnpj, null, null, 'M', '1', 'Rua', 'B', 'C', matriz, matriz ? null : 'v1');
const status = codigo => error => error instanceof CnpjError && error.status === codigo;

test('cadastro: grava o CNPJ formatado e a chave sem pontuação', async () => {
  const b = banco();
  await criar(b, null, '11222333000181');
  assert.deepEqual(b.gravou('INSERT INTO igreja')[1].slice(1, 3), [CNPJ, '11222333000181']);
});

test('cadastro: CNPJ de igreja com usuários ou de filial é recusado, sem dizer de quem é', async () => {
  for (const dona of [{ id_igreja: 9, id_matriz: null, usuarios: 2, minutos: 9e5 }, { id_igreja: 9, id_matriz: 3, usuarios: 0, minutos: 9e5 }]) {
    for (const matriz of [null, 7]) {
      const b = banco({ dona });
      await assert.rejects(criar(b, matriz), status(409));
      assert.ok(!b.gravou('INSERT INTO igreja') && b.gravou('rollback'));
    }
  }
});

test('cadastro abandonado libera o CNPJ; em andamento, não', async () => {
  const velho = banco({ dona: { id_igreja: 9, id_matriz: null, usuarios: 0, minutos: 21 } });
  assert.equal(await criar(velho), 42);
  assert.deepEqual(velho.gravou('UPDATE igreja SET cnpj_chave = NULL')[1], [9]);
  const agora = banco({ dona: { id_igreja: 9, id_matriz: null, usuarios: 0, minutos: 5 } });
  await assert.rejects(criar(agora), error => status(409)(error) && /15 minutos/.test(error.message));
});

test('dois pedidos ao mesmo tempo: o índice do banco decide', async () => {
  await assert.rejects(criar(banco({ duplicado: true })), status(409));
});

test('voltar e corrigir continua na mesma igreja, só enquanto não há usuários', async () => {
  const dados = { nome: 'Nova', cnpj: CNPJ, ministerio: 'M', cep: '1', endereco: 'R', bairro: 'B', cidade: 'C', termos_versao: 'v1' };
  const b = banco({ atual: { cnpj_chave: '11222333000181' } });
  assert.equal(await createChurchResume(b.database)(9, dados), true);
  assert.ok(!b.gravou('INSERT INTO igreja') && b.gravou('UPDATE igreja SET nome'));
  const pronta = banco({ usuarios: 1 });
  assert.equal(await createChurchResume(pronta.database)(9, dados), false);
  assert.ok(!pronta.gravou('UPDATE igreja'));
});

test('edição: sem mudar o CNPJ, um cadastro antigo inválido corrige os outros dados', async () => {
  const editar = (b, cnpj) => createChurchUpdate(b.database)('N', cnpj, null, null, 'M', '1', 'R', 'B', 'C', 9);
  const antigo = banco({ atual: { cnpj: '123', cnpj_chave: null } });
  await editar(antigo, '123');
  assert.deepEqual(antigo.gravou('UPDATE igreja SET nome')[1].slice(1, 3), ['123', null]);
  await assert.rejects(editar(banco(), '11.222.333/0001-82'), status(400));
  await assert.rejects(editar(banco(), undefined), status(400));
  await assert.rejects(editar(banco({ dona: { id_igreja: 5, id_matriz: null, usuarios: 1, minutos: 0 } }), CNPJ), status(409));
  const livre = banco();
  await editar(livre, CNPJ);
  assert.deepEqual(livre.gravou('UPDATE igreja SET nome')[1].slice(1, 3), [CNPJ, '11222333000181']);
});
