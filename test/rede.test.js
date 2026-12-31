import test from 'node:test';
import assert from 'node:assert/strict';
import { RelatorioError, createRede, lerPeriodo } from '../src/services/redeServices.js';

test('período: meses inteiros se comparam com os meses de antes', () => {
  assert.deepEqual(lerPeriodo('2026-03-01', '2026-03-31', '2026-06-10'), { de: '2026-03-01', ate: '2026-03-31', meses: ['2026-03'], anterior: { de: '2026-02-01', ate: '2026-02-28' } });
  const doze = lerPeriodo('2026-01-01', '2026-12-31', '2027-02-01');
  assert.deepEqual([doze.meses.length, doze.anterior], [12, { de: '2025-01-01', ate: '2025-12-31' }]);
});

test('período em curso: o anterior para no dia equivalente a hoje', () => {
  assert.deepEqual(lerPeriodo('2026-12-01', '2026-12-31', '2026-12-10').anterior, { de: '2026-11-01', ate: '2026-11-10' });
  // 31 de março se compara com o último dia de fevereiro, e o ano vira junto.
  assert.deepEqual(lerPeriodo('2026-03-01', '2026-04-30', '2026-03-31').anterior, { de: '2026-01-01', ate: '2026-01-31' });
  assert.deepEqual(lerPeriodo('2026-01-01', '2026-01-31', '2026-01-30').anterior, { de: '2025-12-01', ate: '2025-12-30' });
  // No último dia o período já está completo.
  assert.deepEqual(lerPeriodo('2026-11-01', '2026-11-30', '2026-11-30').anterior, { de: '2026-10-01', ate: '2026-10-31' });
});

test('período solto: compara com a mesma quantidade de dias', () => {
  assert.deepEqual(lerPeriodo('2026-05-10', '2026-05-19', '2026-06-01').anterior, { de: '2026-04-30', ate: '2026-05-09' });
  assert.deepEqual(lerPeriodo('2026-05-10', '2026-05-19', '2026-05-12').anterior, { de: '2026-04-30', ate: '2026-05-02' });
  assert.deepEqual(lerPeriodo('2026-01-20', '2026-03-05', '2026-06-01').meses, ['2026-01', '2026-02', '2026-03']);
});

test('período inválido é recusado', () => {
  for (const [de, ate] of [['2026-02-30', '2026-03-01'], ['2026-03-02', '2026-03-01'], ['2026-3-1', '2026-03-31'], ['', ''], [undefined, '2026-01-01'], ["2026-01-01' OR 1=1", '2026-01-31'], ['2025-01-01', '2026-01-02']]) {
    assert.throws(() => lerPeriodo(de, ate, '2026-06-01'), RelatorioError, `${de} ${ate}`);
  }
  assert.equal(lerPeriodo('2024-01-01', '2024-12-31', '2026-06-01').meses.length, 12); // ano bissexto cabe
});

const periodo = lerPeriodo('2026-01-01', '2026-02-28', '2026-06-01');
const NA_REDE = [{ id_igreja: 1, nome: 'Sede', pastor: 'Daniel' }, { id_igreja: 2, nome: 'Vila Nova', pastor: null }];

function banco({ igrejas = NA_REDE, falha = null, assinatura = undefined } = {}) {
  const chamadas = [];
  let abertas = 0;
  const conn = {
    query: async (sql, valores) => {
      const texto = typeof sql === 'string' ? sql : sql.sql;
      chamadas.push([texto, valores]);
      if (falha && falha.test(texto)) throw new Error('caiu');
      const antes = valores?.de === periodo.anterior.de;
      if (/FROM assinaturas a/.test(texto)) return [assinatura ? [assinatura] : []];
      if (/FROM igreja i/.test(texto)) return [igrejas];
      if (/AS criancas/.test(texto)) return [[{ id_igreja: 1, membros: 12, novos_convertidos: '3', sem_departamento: '2', criancas: '1', adolescentes: '1', jovens: '4', adultos: '4', idosos: '2' }]];
      if (/AS cadastros/.test(texto)) return [antes ? [{ id_igreja: 1, mes: '2025-12', cadastros: 1 }] : [{ id_igreja: 1, mes: '2026-01', cadastros: 2 }, { id_igreja: 1, mes: '2026-02', cadastros: 3 }]];
      if (/AS visitantes/.test(texto)) return [antes ? [] : [{ id_igreja: 2, mes: '2026-02', visitantes: 4, contatados: '3', voltaram: '2', viraram_membros: '1', sem_contato: '1' }]];
      if (/FROM financas/.test(texto)) {
        return [antes ? [{ id_igreja: 2, mes: '2025-11', tipo: 'Entrada', categoria: 'Dízimo', valor: '10.05' }] : [
          { id_igreja: 1, mes: '2026-01', tipo: 'Entrada', categoria: 'Dízimo', valor: '0.10' }, { id_igreja: 1, mes: '2026-02', tipo: 'Entrada', categoria: 'Dízimo', valor: '0.20' },
          { id_igreja: 1, mes: '2026-02', tipo: 'Saída', categoria: 'Eventos', valor: '1000.00' }]];
      }
      if (/AS pedidos_parados/.test(texto)) return [[{ id_igreja: 2, pedidos_parados: 1 }]];
      return [[]];
    },
    end: async () => { abertas -= 1; },
  };
  return { chamadas, abertas: () => abertas, connect: async () => { abertas += 1; return conn; } };
}

test('relatório: soma por igreja, por mês e por categoria, em centavos exatos', async () => {
  const db = banco();
  const { igrejas: [sede, vila] } = await createRede(db).relatorio(1, periodo, '2026-06-01');
  assert.deepEqual([sede.matriz, vila.matriz], [true, false]);
  assert.deepEqual([sede.entradas, sede.saidas, sede.entradas_antes], ['0.30', '1000.00', '0.00']);
  assert.deepEqual(sede.meses, [{ mes: '2026-01', entradas: '0.10', saidas: '0.00', visitantes: 0, cadastros: 2 }, { mes: '2026-02', entradas: '0.20', saidas: '1000.00', visitantes: 0, cadastros: 3 }]);
  assert.deepEqual(sede.categorias, [{ tipo: 'Entrada', categoria: 'Dízimo', valor: '0.30' }, { tipo: 'Saída', categoria: 'Eventos', valor: '1000.00' }]);
  assert.deepEqual([sede.membros, sede.cadastros, sede.cadastros_antes, sede.faixas.jovens], [12, 5, 1, 4]);
  // Igreja sem nada cadastrado aparece com zeros, não some da lista.
  assert.deepEqual([vila.membros, vila.visitantes, vila.voltaram, vila.sem_contato, vila.pedidos_parados, vila.entradas_antes], [0, 4, 2, 1, 1, '10.05']);
  assert.equal(vila.meses[1].visitantes, 4);
  assert.match(db.chamadas[0][0], /CONSISTENT SNAPSHOT, READ ONLY/);
  assert.equal(db.chamadas.at(-1)[0], 'ROLLBACK');
  assert.equal(db.abertas(), 0);
});

test('relatório: toda consulta fica presa às igrejas da rede e não lê nada que identifique pessoas', async () => {
  const db = banco();
  await createRede(db).relatorio(1, periodo, '2026-06-01');
  const consultas = db.chamadas.filter(([sql]) => /^SELECT/.test(sql) && !/FROM assinaturas/.test(sql));
  assert.ok(consultas.length > 10);
  const [igrejas, ...resto] = consultas;
  assert.equal(igrejas[1].matriz, 1);
  for (const [sql, valores] of resto) {
    assert.match(sql, /IN \(:ids\)/); assert.deepEqual(valores.ids, [1, 2]);
    assert.match(sql, /GROUP BY/);
    assert.doesNotMatch(sql, /\bnome\b|descricao|numero|celular|cod_membro|observacao|nota|motivo|destino,|\bf?\*(?!\))/i, sql);
  }
  assert.doesNotMatch(igrejas[0], /cnpj|email|senha/i);
});

test('relatório: vale em todo plano com filiais, menos no Semeadura', async () => {
  const plano = (plano_nome, p_max_filiais, status = 'ativa') => ({ status, plano: plano_nome, plano_nome, p_max_filiais, p_max_membros: null });
  const pedir = assinatura => { const db = banco({ assinatura }); return createRede(db).relatorio(1, periodo, '2026-06-01').finally(() => assert.equal(db.abertas(), 0)); };
  await assert.rejects(pedir(plano('Semeadura', 0)), e => e instanceof RelatorioError && e.status === 403 && e.code === 'PLANO_RECURSO' && /Semeadura.*Lavoura/.test(e.message));
  // Escolheu o Semeadura no teste grátis: já vale o limite dele.
  await assert.rejects(pedir({ status: 'teste', plano: null, plano_pendente: 'semente', pendente_nome: 'Semeadura', pp_max_filiais: 0, pp_max_membros: 150 }), /Semeadura/);
  for (const a of [undefined, plano('Lavoura', 3), plano('Colheita', 10), plano('Seara', null), plano('Semeadura', 0, 'cortesia'), { status: 'teste', plano: null }]) assert.equal((await pedir(a)).igrejas.length, 2);
});

test('relatório: igreja inexistente devolve null; erro devolve a conexão', async () => {
  assert.equal(await createRede(banco({ igrejas: [] })).relatorio(9, periodo, '2026-06-01'), null);
  const db = banco({ falha: /FROM financas/ });
  await assert.rejects(createRede(db).relatorio(1, periodo, '2026-06-01'), /caiu/);
  assert.equal(db.chamadas.at(-1)[0], 'ROLLBACK');
  assert.equal(db.abertas(), 0);
});
