import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVisitas, lerAdicionar, lerMarcacao, lerNovaData, lerPresenca, lerVisita, sincronizarMembro, VisitaError } from '../src/services/visitasServices.js';

const HOJE = '2026-12-10';
const base = { id_destino: '2', id_departamento: 1, data: '2026-12-19', hora: '19:30', ocasiao: ' Culto  de jovens ', id_lider: 4, transporte: 'van', saida: ' da Sede às 18h30 ' };

test('lerVisita: valida igreja, departamento, data, ocasião, líder e transporte', () => {
  const ok = lerVisita(base, HOJE);
  assert.equal(ok.ocasiao, 'Culto de jovens');
  assert.equal(ok.saida, 'da Sede às 18h30');
  assert.equal(ok.id_destino, 2);
  assert.equal(ok.pedir, true);
  assert.equal(ok.perguntar, true);
  assert.equal(lerVisita({ ...base, pedir_confirmacao: false, perguntar_app: false }, HOJE).pedir, false);
  assert.equal(lerVisita({ ...base, saida: '' }, HOJE).saida, null);
  assert.throws(() => lerVisita({ ...base, id_destino: '' }, HOJE), /igreja/);
  assert.throws(() => lerVisita({ ...base, id_departamento: 0 }, HOJE), /departamento/);
  assert.throws(() => lerVisita({ ...base, data: '2026-12-09' }, HOJE), /já passou/);
  assert.throws(() => lerVisita({ ...base, hora: '7h' }, HOJE), /horário/);
  assert.throws(() => lerVisita({ ...base, ocasiao: 'x' }, HOJE), /ocasião/);
  assert.throws(() => lerVisita({ ...base, id_lider: null }, HOJE), /líder/);
  assert.throws(() => lerVisita({ ...base, transporte: 'aviao' }, HOJE), VisitaError);
});

test('lerNovaData e lerPresenca', () => {
  assert.deepEqual(lerNovaData({ data: '2027-01-16', hora: '19:00', mensagem: '  Pode ser em janeiro? ' }, HOJE), { data: '2027-01-16', hora: '19:00', mensagem: 'Pode ser em janeiro?' });
  assert.equal(lerNovaData({ data: '2027-01-16', hora: '19:00' }, HOJE).mensagem, null);
  assert.throws(() => lerNovaData({ data: '2027-01-16', hora: '19:00', mensagem: 'x'.repeat(301) }, HOJE), /300/);
  assert.equal(lerPresenca({ acao: 'nao' }), 'nao');
  assert.throws(() => lerPresenca({ acao: 'talvez' }), VisitaError);
});

function fakeDb(respostas) {
  const sqls = [];
  const conn = {
    query: async (sql, v) => {
      sqls.push([sql.replace(/\s+/g, ' ').trim(), v]);
      for (const [inicio, r] of respostas) if (sqls.at(-1)[0].startsWith(inicio)) return typeof r === 'function' ? r(v) : r;
      return [{ affectedRows: 1, insertId: 50 }];
    },
    beginTransaction: async () => sqls.push(['BEGIN']), commit: async () => sqls.push(['COMMIT']), rollback: async () => sqls.push(['ROLLBACK']),
    end: async () => {},
  };
  return { db: { connect: async () => conn }, sqls };
}

const REDE = 'SELECT i.id_igreja, i.nome';

test('criar: só igreja da rede, departamento e líder da própria igreja; pergunta ao departamento', async () => {
  const fora = fakeDb([[REDE, [[{ id_igreja: 3 }]]]]);
  await assert.rejects(createVisitas(fora.db).criar({ id_igreja: 1, id_user: 9 }, lerVisita(base, HOJE)), /rede/);
  assert.equal(fora.sqls.at(-1)[0], 'ROLLBACK');

  const semDep = fakeDb([[REDE, [[{ id_igreja: 2 }]]], ['SELECT nome FROM departamentos', [[]]]]);
  await assert.rejects(createVisitas(semDep.db).criar({ id_igreja: 1, id_user: 9 }, lerVisita(base, HOJE)), /Departamento/);

  const ok = fakeDb([[REDE, [[{ id_igreja: 2 }]]], ['SELECT nome FROM departamentos', [[{ nome: 'Jovens' }]]], ['SELECT id_membro FROM membro', [[{ id_membro: 4 }]]]]);
  assert.deepEqual(await createVisitas(ok.db).criar({ id_igreja: 1, id_user: 9 }, lerVisita(base, HOJE)), { id_visita: 50 });
  const insert = ok.sqls.find(([s]) => s.startsWith('INSERT INTO visita ('));
  assert.equal(insert[1][3], 'Jovens');
  assert.equal(insert[1][10], 1); // perguntar
  assert.equal(insert[1][11], 'aguarda');
  assert.match(ok.sqls.find(([s]) => s.startsWith('INSERT INTO visita_participante'))[0], /'vai', UTC_TIMESTAMP\(\), 1\)/); // líder, posto à mão
  assert.ok(ok.sqls.some(([s]) => s.startsWith('INSERT IGNORE INTO visita_participante')));
  assert.equal(ok.sqls.at(-1)[0], 'COMMIT');

  const sem = fakeDb([[REDE, [[{ id_igreja: 2 }]]], ['SELECT nome FROM departamentos', [[{ nome: 'Jovens' }]]], ['SELECT id_membro FROM membro', [[{ id_membro: 4 }]]]]);
  await createVisitas(sem.db).criar({ id_igreja: 1, id_user: 9 }, lerVisita({ ...base, pedir_confirmacao: false, perguntar_app: false }, HOJE));
  assert.equal(sem.sqls.find(([s]) => s.startsWith('INSERT INTO visita ('))[1][10], 0);
  assert.equal(sem.sqls.find(([s]) => s.startsWith('INSERT INTO visita ('))[1][11], 'ok');
  assert.ok(!sem.sqls.some(([s]) => s.startsWith('INSERT IGNORE')));
});

test('mudar: cada ação só do lado certo e da situação certa', async () => {
  const igual = [[{ data: '2026-12-19', hora: '19:30:00' }]];
  const { db, sqls } = fakeDb([['SELECT data, hora FROM visita WHERE id_visita = ? AND', igual], ['SELECT data, hora FROM visita WHERE id_visita = ?', igual]]);
  const v = createVisitas(db);
  assert.equal(await v.mudar(2, 7, 'aceitar'), true);
  const trava = sqls.find(([s]) => s.includes('FOR UPDATE'));
  assert.match(trava[0], /id_destino = \? AND status IN \(\?\) FOR UPDATE$/);
  assert.deepEqual(trava[1], [7, 2, ['aguarda']]);
  assert.ok(!sqls.some(([s]) => s.startsWith('UPDATE visita_participante')), 'data igual: respostas ficam');
  sqls.length = 0;
  await v.mudar(1, 7, 'cancelar');
  assert.match(sqls.find(([s]) => s.includes('FOR UPDATE'))[0], /id_origem = \?/);
  await v.mudar(2, 7, 'sugerir', { data: '2027-01-16', hora: '19:00', mensagem: 'oi' });
  assert.deepEqual(sqls.find(([s]) => s.startsWith('UPDATE visita SET status = \'sugerida\''))[1], ['2027-01-16', '19:00', 'oi', 7]);
  await assert.rejects(v.mudar(1, 7, 'apagar'), VisitaError);

  const nada = fakeDb([['SELECT data, hora FROM visita', [[]]]]);
  assert.equal(await createVisitas(nada.db).mudar(3, 7, 'aceitar'), false);
  assert.ok(!nada.sqls.some(([s]) => s.startsWith('UPDATE')));
});

test('mudar: data nova zera as respostas, menos a do líder, e pede para responder de novo', async () => {
  let n = 0;
  const datas = () => [[n++ === 0 ? { data: '2026-12-19', hora: '19:30:00' } : { data: '2027-01-16', hora: '19:00:00' }]];
  const { db, sqls } = fakeDb([['SELECT data, hora FROM visita', datas]]);
  assert.equal(await createVisitas(db).mudar(1, 7, 'remarcar', { data: '2027-01-16', hora: '19:00', mensagem: null }), true);
  const reset = sqls.find(([s]) => s.startsWith('UPDATE visita_participante'));
  assert.match(reset[0], /p\.status = 'sem', p\.respondido_em = NULL, p\.refazer = 1/);
  assert.match(reset[0], /p\.id_membro <> v\.id_lider/);
  assert.equal(sqls.at(-1)[0], 'COMMIT');
});

test('marcar, adicionar e remover: só na visita da própria igreja; tira só quem foi posto à mão', async () => {
  assert.equal(lerMarcacao({ status: 'sem' }), 'sem');
  assert.throws(() => lerMarcacao({ status: 'talvez' }), VisitaError);
  assert.deepEqual(lerAdicionar({ id_membro: '5' }), { id_membro: 5, status: 'vai' });
  assert.throws(() => lerAdicionar({ id_membro: 'x' }), /pessoa/);
  assert.throws(() => lerAdicionar({ id_membro: 5, status: 'nao' }), VisitaError);

  const m = fakeDb([]);
  assert.equal(await createVisitas(m.db).marcar(1, 7, 9, 'nao'), true);
  assert.deepEqual(m.sqls[0][1], ['nao', 'nao', 9, 7, 1]);
  assert.match(m.sqls[0][0], /v\.id_origem = \? AND v\.status <> 'cancelada'/);

  const outra = fakeDb([['SELECT id_visita FROM visita', [[]]]]);
  assert.equal(await createVisitas(outra.db).adicionar(2, 7, { id_membro: 5, status: 'vai' }), null);
  const fora = fakeDb([['SELECT id_visita FROM visita', [[{ id_visita: 7 }]]], ['SELECT id_membro FROM membro', [[]]]]);
  await assert.rejects(createVisitas(fora.db).adicionar(1, 7, { id_membro: 99, status: 'vai' }), /nesta igreja/);
  const repetido = fakeDb([['SELECT id_visita FROM visita', [[{ id_visita: 7 }]]], ['SELECT id_membro FROM membro', [[{ id_membro: 5 }]]], ['SELECT id_part', [[{ id_part: 3 }]]]]);
  await assert.rejects(createVisitas(repetido.db).adicionar(1, 7, { id_membro: 5, status: 'vai' }), /já está/);
  const ok = fakeDb([['SELECT id_visita FROM visita', [[{ id_visita: 7 }]]], ['SELECT id_membro FROM membro', [[{ id_membro: 5 }]]], ['SELECT id_part', [[]]]]);
  assert.deepEqual(await createVisitas(ok.db).adicionar(1, 7, { id_membro: 5, status: 'vai' }), { id_part: 50 });
  assert.match(ok.sqls.at(-1)[0], /adicionado\) VALUES/);

  const r = fakeDb([['DELETE p', [{ affectedRows: 0 }]]]);
  assert.equal(await createVisitas(r.db).remover(1, 7, 9), false);
  assert.match(r.sqls[0][0], /p\.adicionado = 1 AND \(v\.id_lider IS NULL OR p\.id_membro <> v\.id_lider\)/);
});

test('sincronizarMembro: sai quem deixou o departamento e não respondeu; entra quem chegou', async () => {
  const sqls = [];
  await sincronizarMembro({ query: async (sql, v) => { sqls.push([sql.replace(/\s+/g, ' '), v]); return [{}]; } }, 25, 1, HOJE);
  assert.deepEqual(sqls[0][1], [25, 1, HOJE]);
  assert.match(sqls[0][0], /p\.status = 'sem' AND p\.adicionado = 0/);
  assert.match(sqls[0][0], /m\.id_departamento <> v\.id_departamento/);
  assert.match(sqls[1][0], /^INSERT IGNORE INTO visita_participante/);
  assert.match(sqls[1][0], /v\.perguntar = 1 AND v\.status <> 'cancelada' AND v\.data >= \?/);
});

test('responder: só a linha do membro ligado ao usuário, de visita da própria igreja', async () => {
  const { db, sqls } = fakeDb([['UPDATE visita_participante', [{ affectedRows: 0 }]]]);
  assert.equal(await createVisitas(db).responder({ id_user: 4, id_igreja: 1 }, 9, 'vai', HOJE), null);
  assert.deepEqual(sqls[0][1], ['vai', 9, 1, HOJE, 4]);
  assert.match(sqls[0][0], /p\.refazer = 0/);
  assert.match(sqls[0][0], /u\.id_user = \?/);
});
