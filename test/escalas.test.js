import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEscalas, EscalaError, lerEscala, lerResposta, somarDias } from '../src/services/escalasServices.js';

const HOJE = '2026-12-10';
const base = { titulo: ' Culto  de domingo ', data: '2026-12-13', hora: '19:00', itens: [{ funcao: 'Recepção', id_membro: '4' }, { funcao: 'Louvor', id_membro: 5 }] };

test('lerEscala: valida culto, data, hora, funções e repetição', () => {
  const ok = lerEscala(base, HOJE);
  assert.equal(ok.titulo, 'Culto de domingo');
  assert.deepEqual(ok.itens, [{ funcao: 'Recepção', id_membro: 4 }, { funcao: 'Louvor', id_membro: 5 }]);
  assert.equal(ok.repetir, 0);
  assert.throws(() => lerEscala({ ...base, titulo: ' ' }, HOJE), EscalaError);
  assert.throws(() => lerEscala({ ...base, data: '2026-02-30' }, HOJE), /data/);
  assert.throws(() => lerEscala({ ...base, data: '2026-12-09' }, HOJE), /já passou/);
  assert.throws(() => lerEscala({ ...base, hora: '25:00' }, HOJE), /horário/);
  assert.throws(() => lerEscala({ ...base, itens: [] }, HOJE), /pelo menos/);
  assert.throws(() => lerEscala({ ...base, itens: [{ funcao: 'Cozinha', id_membro: 1 }] }, HOJE), /função/);
  assert.throws(() => lerEscala({ ...base, itens: [{ funcao: 'Som', id_membro: '' }] }, HOJE), /Som/);
  assert.throws(() => lerEscala({ ...base, itens: [{ funcao: 'Som', id_membro: 1 }, { funcao: 'Som', id_membro: '1' }] }, HOJE), /duas vezes/);
  assert.equal(lerEscala({ ...base, itens: [{ funcao: 'Som', id_membro: 1 }, { funcao: 'Mídia', id_membro: 1 }] }, HOJE).itens.length, 2);
  assert.equal(lerEscala({ ...base, repetir: 3 }, HOJE).repetir, 3);
  assert.throws(() => lerEscala({ ...base, repetir: 4 }, HOJE), /Repetição/);
  assert.equal(lerEscala({ ...base, data: HOJE }, HOJE).data, HOJE);
});

test('lerResposta: confirmar ou pedir troca com motivo', () => {
  assert.deepEqual(lerResposta({ acao: 'ok', motivo: 'ignorado' }), { status: 'ok', motivo: null });
  assert.deepEqual(lerResposta({ acao: 'troca', motivo: '  vou viajar ' }), { status: 'troca', motivo: 'vou viajar' });
  assert.throws(() => lerResposta({ acao: 'troca' }), /motivo/);
  assert.throws(() => lerResposta({ acao: 'troca', motivo: 'x'.repeat(301) }), /300/);
  assert.throws(() => lerResposta({ acao: 'talvez' }), EscalaError);
});

test('somarDias atravessa mês e ano', () => {
  assert.equal(somarDias('2026-12-27', 7), '2027-01-03');
});

// Banco de mentira: responde pelas primeiras palavras do SQL.
function fakeDb(respostas) {
  const sqls = [];
  const conn = {
    query: async (sql, v) => {
      sqls.push([sql.replace(/\s+/g, ' ').trim(), v]);
      for (const [inicio, r] of respostas) if (sqls.at(-1)[0].startsWith(inicio)) return typeof r === 'function' ? r(v) : r;
      return [{ affectedRows: 1, insertId: 1 }];
    },
    beginTransaction: async () => sqls.push(['BEGIN']), commit: async () => sqls.push(['COMMIT']), rollback: async () => sqls.push(['ROLLBACK']),
    end: async () => {},
  };
  return { db: { connect: async () => conn }, sqls };
}

test('criar: confere os membros na igreja e grava as semanas seguintes', async () => {
  let id = 40;
  const { db, sqls } = fakeDb([['SELECT COUNT(*) AS n FROM membro', [[{ n: 2 }]]], ['INSERT INTO escala (', () => [{ insertId: ++id }]]]);
  const criadas = await createEscalas(db).criar({ id_igreja: 1, id_user: 9 }, lerEscala({ ...base, data: '2026-12-27', repetir: 1 }, HOJE));
  assert.deepEqual(criadas, [{ id_escala: 41, data: '2026-12-27' }, { id_escala: 42, data: '2027-01-03' }]);
  assert.deepEqual(sqls.find(([s]) => s.startsWith('SELECT COUNT'))[1], [[4, 5], 1]);
  assert.equal(sqls.filter(([s]) => s.startsWith('INSERT INTO escala_item')).length, 2);
  assert.equal(sqls.at(-1)[0], 'COMMIT');

  const outro = fakeDb([['SELECT COUNT(*) AS n FROM membro', [[{ n: 1 }]]]]);
  await assert.rejects(createEscalas(outro.db).criar({ id_igreja: 1, id_user: 9 }, lerEscala(base, HOJE)), /nesta igreja/);
  assert.equal(outro.sqls.at(-1)[0], 'ROLLBACK');
  assert.ok(!outro.sqls.some(([s]) => s.startsWith('INSERT')));
});

test('trocar: linha de outra igreja some; membro de fora e repetido são recusados', async () => {
  const semItem = fakeDb([['SELECT i.id_item', [[]]]]);
  assert.equal(await createEscalas(semItem.db).trocar(1, 7, 3), null);
  assert.deepEqual(semItem.sqls[0][1], [7, 1]);

  const linha = [[{ id_item: 7, id_escala: 2, funcao: 'Som', id_membro: 3 }]];
  const fora = fakeDb([['SELECT i.id_item', linha], ['SELECT id_membro, nome FROM membro', [[]]]]);
  await assert.rejects(createEscalas(fora.db).trocar(1, 7, 99), /nesta igreja/);

  const dup = fakeDb([['SELECT i.id_item', linha], ['SELECT id_membro, nome FROM membro', [[{ id_membro: 8, nome: 'Ana' }]]], ['SELECT 1 AS x', [[{ x: 1 }]]]]);
  await assert.rejects(createEscalas(dup.db).trocar(1, 7, 8), /Ana já está em Som/);

  const ok = fakeDb([['SELECT i.id_item', linha], ['SELECT id_membro, nome FROM membro', [[{ id_membro: 8, nome: 'Ana' }]]], ['SELECT 1 AS x', [[]]]]);
  assert.deepEqual(await createEscalas(ok.db).trocar(1, 7, 8), { id_item: 7, id_membro: 8, nome: 'Ana' });
  assert.match(ok.sqls.at(-1)[0], /status = 'pend', motivo = NULL/);
});

test('remover: a escala que fica vazia some junto', async () => {
  const linha = [[{ id_item: 7, id_escala: 2, funcao: 'Som', id_membro: 3 }]];
  const vazia = fakeDb([['SELECT i.id_item', linha], ['SELECT COUNT(*) AS n FROM escala_item', [[{ n: 0 }]]]]);
  assert.deepEqual(await createEscalas(vazia.db).remover(1, 7), { escala_removida: true });
  assert.ok(vazia.sqls.some(([s]) => s === 'DELETE FROM escala WHERE id_escala = ?'));
  const cheia = fakeDb([['SELECT i.id_item', linha], ['SELECT COUNT(*) AS n FROM escala_item', [[{ n: 3 }]]]]);
  assert.deepEqual(await createEscalas(cheia.db).remover(1, 7), { escala_removida: false });
  assert.ok(!cheia.sqls.some(([s]) => s === 'DELETE FROM escala WHERE id_escala = ?'));
});

test('minhas e responder: só as linhas do membro ligado ao usuário', async () => {
  const solto = fakeDb([['SELECT cod_membro FROM user', [[{ cod_membro: 'U-04' }]]], ['SELECT m.id_membro FROM membro m JOIN user', [[]]]]);
  assert.deepEqual(await createEscalas(solto.db).minhas({ id_user: 4, id_igreja: 2 }, HOJE), { vinculado: false, cod_membro: 'U-04', itens: [] });

  const alheio = fakeDb([['SELECT i.id_item FROM escala_item', [[]]]]);
  assert.equal(await createEscalas(alheio.db).responder({ id_user: 4, id_igreja: 2 }, 9, { status: 'ok', motivo: null }, HOJE), null);
  assert.deepEqual(alheio.sqls[0][1], [9, 2, HOJE, 4]);
  assert.match(alheio.sqls[0][0], /u\.id_user = \?/);
  assert.ok(!alheio.sqls.some(([s]) => s.startsWith('UPDATE')));
});
