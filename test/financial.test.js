import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFinancialLedger } from '../src/services/financasServices.js';

function database({ failAfterInsert = false, membros = {} } = {}) {
  const state = { balance: 10000n, entries: [], committed: false, rolledBack: false };
  const conn = {
    async beginTransaction() { this.backup = { balance: state.balance, entries: [...state.entries] }; },
    async commit() { state.committed = true; },
    async rollback() { state.balance = this.backup.balance; state.entries = this.backup.entries; state.rolledBack = true; },
    async end() {},
    async query(sql, values) {
      if (sql.includes('FROM saldo') && sql.includes('FOR UPDATE')) return [[{ id_saldo: 5, saldo_atual: '100.00' }]];
      if (sql.startsWith('SELECT id_igreja FROM membro')) return [[membros[values[0]] ? { id_igreja: membros[values[0]] } : undefined].filter(Boolean)];
      if (sql.startsWith('SELECT tipo, categoria, valor, id_saldo, id_membro FROM financas')) return [[{ tipo: 'Entrada', categoria: 'Dízimo', valor: '50.00', id_saldo: 5, id_membro: 7 }]];
      if (sql.startsWith('UPDATE financas')) { state.update = values; return [{ affectedRows: 1 }]; }
      if (sql.startsWith('INSERT INTO financas')) { state.entries.push(values); if (failAfterInsert) throw new Error('falha simulada'); return [{ insertId: 9 }]; }
      if (sql.startsWith('UPDATE saldo')) { state.balance = BigInt(values[0].replace('.', '')); return [{ affectedRows: 1 }]; }
      throw new Error(`Consulta inesperada: ${sql}`);
    },
  };
  return { state, connect: async () => conn };
}

test('lançamento financeiro usa saldo da igreja e confirma as duas gravações', async () => {
  const db = database();
  const ledger = createFinancialLedger(db);
  assert.equal(await ledger.createFinancas('Entrada', 'Dízimo', '10.25', 'teste', '2026-10-05', 10), 9);
  assert.equal(db.state.balance, 11025n);
  assert.equal(db.state.entries[0].at(-1), 5);
  assert.equal(db.state.entries[0][5], 10);
  assert.equal(db.state.committed, true);
});

test('falha na gravação reverte lançamento e saldo; valor negativo rejeitado', async () => {
  const db = database({ failAfterInsert: true });
  const ledger = createFinancialLedger(db);
  await assert.rejects(ledger.createFinancas('Saída', 'Aluguel e contas', '2.00', 'teste', '2026-10-05', 10));
  assert.equal(db.state.entries.length, 0);
  assert.equal(db.state.balance, 10000n);
  assert.equal(db.state.rolledBack, true);
  await assert.rejects(ledger.createFinancas('Entrada', 'Dízimo', '-2.00', 'teste', '2026-10-05', 10));
});

test('contribuinte: só membro da própria igreja e só em entradas', async () => {
  const db = database({ membros: { 7: 10, 8: 20 } });
  const ledger = createFinancialLedger(db);
  await ledger.createFinancas('Entrada', 'Dízimo', '10.00', 'teste', '2026-10-05', 10, 7);
  assert.equal(db.state.entries[0][6], 7);
  await ledger.createFinancas('Saída', 'Aluguel e contas', '1.00', 'teste', '2026-10-05', 10, 7);
  assert.equal(db.state.entries[1][6], null);
  await assert.rejects(ledger.createFinancas('Entrada', 'Dízimo', '1.00', 'teste', '2026-10-05', 10, 8), /não encontrado/);
  await assert.rejects(ledger.createFinancas('Entrada', 'Dízimo', '1.00', 'teste', '2026-10-05', 10, 99), /não encontrado/);
  await assert.rejects(ledger.createFinancas('Entrada', 'Dízimo', '1.00', 'teste', '2026-10-05', 10, 'abc'), /inválido/);
  assert.equal(db.state.entries.length, 2);
});

test('editar sem mandar contribuinte mantém o atual; null remove; saída remove', async () => {
  const db = database({ membros: { 7: 10 } });
  const ledger = createFinancialLedger(db);
  await ledger.updateFinancas(3, 'Entrada', 'Dízimo', '50.00', 'teste', '2026-10-05', 10);
  assert.equal(db.state.update[5], 7);
  await ledger.updateFinancas(3, 'Entrada', 'Dízimo', '50.00', 'teste', '2026-10-05', 10, null);
  assert.equal(db.state.update[5], null);
  await ledger.updateFinancas(3, 'Saída', 'Eventos', '50.00', 'teste', '2026-10-05', 10);
  assert.equal(db.state.update[5], null);
  // Virar saída exige categoria de saída (a de entrada só vale mantendo o mesmo tipo).
  await assert.rejects(ledger.updateFinancas(3, 'Saída', 'Dízimo', '50.00', 'teste', '2026-10-05', 10), /categoria de saída/);
});

test('informe anual: dízimos e ofertas por mês, sem contribuinte e envio, só entradas do ano e da igreja', async () => {
  const consultas = [];
  const linhas = [
    { id_membro: 7, nome: 'Ana', cod_membro: 'M1', celular: '11999990000', categoria: 'Dízimo', valor: '100.10', mes: 1 },
    { id_membro: 7, nome: 'Ana', cod_membro: 'M1', celular: '11999990000', categoria: 'Dízimo', valor: '100.20', mes: 1 },
    { id_membro: 7, nome: 'Ana', cod_membro: 'M1', celular: '11999990000', categoria: 'Oferta Simples', valor: '300.00', mes: 12 },
    { id_membro: 7, nome: 'Ana', cod_membro: 'M1', celular: '11999990000', categoria: 'Contribuição para Missões', valor: '0.50', mes: 12 },
    { id_membro: 8, nome: 'Bruno', cod_membro: 'M2', celular: null, categoria: 'Dízimo', valor: '0.05', mes: 6 },
  ];
  const conn = {
    async end() {},
    async query(sql, values) {
      consultas.push({ sql, values });
      if (sql.startsWith('SELECT nome AS igreja')) return [[values[0] === 10 ? { igreja: 'Sede', cnpj: '1', endereco: 'R', bairro: 'B', cidade: 'C' } : undefined].filter(Boolean)];
      if (sql.includes('FROM financas f JOIN membro')) return [linhas];
      if (sql.includes('id_membro IS NULL')) return [[{ valor: '10.00' }, { valor: '0.25' }]];
      if (sql.includes('FROM informe_envio')) return [[{ id_membro: 8, enviado_em: '2026-01-12T13:00:00Z', total: '0.05' }]];
      throw new Error(`Consulta inesperada: ${sql}`);
    },
  };
  const ledger = createFinancialLedger({ connect: async () => conn });
  const r = await ledger.getInformes(10, 2025);
  assert.equal(r.igreja, 'Sede');
  assert.equal(r.sem_contribuinte, '10.25');
  assert.equal(r.contribuintes.length, 2);
  const [ana, bruno] = r.contribuintes;
  assert.equal(ana.total, '500.80');
  assert.equal(ana.quantidade, 4);
  assert.deepEqual(ana.meses[0], { dizimos: '200.30', ofertas: '0.00' });
  assert.deepEqual(ana.meses[11], { dizimos: '0.00', ofertas: '300.50' });
  assert.deepEqual(ana.meses[5], { dizimos: '0.00', ofertas: '0.00' });
  assert.equal(ana.enviado_em, null);
  assert.equal(bruno.enviado_em, '2026-01-12T13:00:00Z');
  assert.equal(bruno.total_enviado, '0.05');
  assert.equal(ana.total_enviado, null);
  const consulta = consultas.find(c => c.sql.includes('FROM financas f JOIN membro'));
  assert.match(consulta.sql, /f\.tipo = 'Entrada'/);
  assert.deepEqual(consulta.values, [10, '2025-01-01', '2026-01-01']);
  assert.deepEqual(consultas.find(c => c.sql.includes('FROM informe_envio')).values, [10, 2025]);
  assert.equal(await ledger.getInformes(99, 2025), null);
});

test('envio do informe: total calculado no servidor; sem contribuição no ano não marca', async () => {
  const gravado = [];
  let linhas = [{ valor: '100.10' }, { valor: '0.90' }];
  const conn = {
    async end() {},
    async query(sql, values) {
      if (sql.includes('FROM financas')) { assert.match(sql, /tipo = 'Entrada'/); assert.deepEqual(values, [10, 7, '2025-01-01', '2026-01-01']); return [linhas]; }
      if (sql.startsWith('INSERT INTO informe_envio')) { gravado.push(values); return [{}]; }
      if (sql.includes('FROM informe_envio')) return [[{ enviado_em: '2026-01-12T13:00:00Z', total: gravado.at(-1)[3] }]];
      throw new Error(`Consulta inesperada: ${sql}`);
    },
  };
  const ledger = createFinancialLedger({ connect: async () => conn });
  assert.deepEqual(await ledger.marcarInformeEnviado(10, 7, 2025), { enviado_em: '2026-01-12T13:00:00Z', total_enviado: '101.00' });
  assert.deepEqual(gravado[0], [10, 7, 2025, '101.00']);
  linhas = [];
  assert.equal(await ledger.marcarInformeEnviado(10, 7, 2025), null);
  assert.equal(gravado.length, 1);
});
