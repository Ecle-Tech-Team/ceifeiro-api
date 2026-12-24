import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrcamentoError, centavos, createOrcamento, lerAno, lerOrcamento } from '../src/services/orcamentoServices.js';
import { validarCategoria } from '../src/services/categoriasFinancas.js';
import { FinancialValidationError } from '../src/services/financasServices.js';

test('ano: de 2000 até o próximo ano', () => {
  assert.equal(lerAno('2026', 2026), 2026);
  assert.equal(lerAno('2027', 2026), 2027);
  assert.throws(() => lerAno('2028', 2026), OrcamentoError);
  assert.throws(() => lerAno('1999', 2026), OrcamentoError);
  assert.throws(() => lerAno('20x6', 2026), OrcamentoError);
});

test('valor: reais com até 2 casas, em centavos inteiros', () => {
  assert.equal(centavos('1200.50'), 120050);
  assert.equal(centavos(36000), 3600000);
  assert.equal(centavos(''), 0);
  assert.equal(centavos(0.1), 10);
  assert.throws(() => centavos('-5'), OrcamentoError);
  assert.throws(() => centavos('1.234'), OrcamentoError);
  assert.throws(() => centavos('1,50'), OrcamentoError);
  assert.throws(() => centavos('999999999'), OrcamentoError);
});

test('orçamento: categoria precisa ser do tipo e zero tira a linha', () => {
  const linhas = lerOrcamento({ entradas: { 'Dízimo': '110000', 'Oferta Simples': 0 }, saidas: { 'Aluguel e contas': 36000, 'Eventos': '' } });
  assert.deepEqual(linhas, [
    { tipo: 'Entrada', categoria: 'Dízimo', centavos: 11000000 },
    { tipo: 'Saída', categoria: 'Aluguel e contas', centavos: 3600000 },
  ]);
  assert.throws(() => lerOrcamento({ saidas: { 'Dízimo': 100 } }), /Categoria inválida/);
  assert.throws(() => lerOrcamento({ entradas: { 'Eventos': 100 } }), /Categoria inválida/);
  assert.throws(() => lerOrcamento({ entradas: {}, saidas: {} }), /pelo menos um valor/);
  assert.throws(() => lerOrcamento({ entradas: [1] }), OrcamentoError);
});

test('lançamento: saída usa categorias de saída; edição antiga pode manter a categoria', () => {
  assert.equal(validarCategoria('Saída', 'Aluguel e contas'), 'Aluguel e contas');
  assert.equal(validarCategoria('Saída', 'Contribuição para Missões'), 'Contribuição para Missões');
  assert.equal(validarCategoria('Entrada', 'Dízimo'), 'Dízimo');
  assert.throws(() => validarCategoria('Saída', 'Dízimo'), FinancialValidationError);
  assert.throws(() => validarCategoria('Entrada', 'Eventos'), FinancialValidationError);
  assert.equal(validarCategoria('Saída', 'Oferta Simples', { tipo: 'Saída', categoria: 'Oferta Simples' }), 'Oferta Simples');
  assert.throws(() => validarCategoria('Saída', 'Dízimo', { tipo: 'Saída', categoria: 'Oferta Simples' }), FinancialValidationError);
});

// Banco falso: devolve as linhas conforme a consulta (orçamento do ano, lançamentos do ano e do anterior).
function fakeDb({ orc = {}, real = {} }) {
  const conn = {
    async query(sql, params) {
      if (sql.startsWith('SELECT tipo, categoria, valor, atualizado_em FROM orcamento')) return [orc[params[1]] ?? []];
      if (sql.startsWith('SELECT tipo, categoria, valor FROM orcamento')) return [orc[params[1]] ?? []];
      if (sql.includes('FROM financas')) return [real[params[1].slice(0, 4)] ?? []];
      throw new Error(`consulta inesperada: ${sql}`);
    },
    async end() {},
  };
  return { connect: async () => conn };
}

test('ver: junta previsto e lançado por categoria, inclusive gasto sem orçamento', async () => {
  const orc = createOrcamento(fakeDb({
    orc: { 2026: [{ tipo: 'Saída', categoria: 'Eventos', valor: '10000.00', atualizado_em: new Date('2026-01-10') }, { tipo: 'Entrada', categoria: 'Dízimo', valor: '110000.00', atualizado_em: new Date('2026-01-12') }] },
    real: { 2026: [{ tipo: 'Saída', categoria: 'Eventos', valor: '7900.10' }, { tipo: 'Saída', categoria: 'Ação social', valor: '150.00' }, { tipo: 'Entrada', categoria: 'Dízimo', valor: '99970.00' }] },
  }));
  const d = await orc.ver(1, 2026);
  assert.equal(d.existe, true);
  assert.equal(d.sugestao, null);
  assert.deepEqual(d.saidas, [{ categoria: 'Eventos', previsto: 10000, realizado: 7900.1 }, { categoria: 'Ação social', previsto: 0, realizado: 150 }]);
  assert.deepEqual(d.entradas, [{ categoria: 'Dízimo', previsto: 110000, realizado: 99970 }]);
});

test('ver sem orçamento: sugere o do ano anterior; sem ele, o que foi lançado', async () => {
  const comAnterior = createOrcamento(fakeDb({ orc: { 2026: [{ tipo: 'Saída', categoria: 'Eventos', valor: '10000.00' }] } }));
  assert.deepEqual((await comAnterior.ver(1, 2027)).sugestao, { ano: 2026, base: 'orcamento', entradas: {}, saidas: { Eventos: 10000 } });
  const soLancado = createOrcamento(fakeDb({ real: { 2026: [{ tipo: 'Saída', categoria: 'Oferta Simples', valor: '50.00' }, { tipo: 'Entrada', categoria: 'Dízimo', valor: '1234.56' }] } }));
  // A saída antiga em categoria de entrada não entra na sugestão.
  assert.deepEqual((await soLancado.ver(1, 2027)).sugestao, { ano: 2026, base: 'realizado', entradas: { 'Dízimo': 1234.56 }, saidas: {} });
  const vazio = createOrcamento(fakeDb({}));
  assert.equal((await vazio.ver(1, 2027)).sugestao.base, null);
});
