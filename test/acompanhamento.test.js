import test from 'node:test';
import assert from 'node:assert/strict';
import { lerContato, etapaDepois, createAcompanhamento, virarMembro, AcompanhamentoError } from '../src/services/acompanhamentoServices.js';

test('acompanhamento: valida o contato', () => {
  assert.deepEqual(lerContato({ tipo: 'whatsapp', nota: '  Quer voltar  ', voltou: true }), { tipo: 'whatsapp', nota: 'Quer voltar', voltou: true });
  assert.deepEqual(lerContato({ tipo: 'ligacao' }), { tipo: 'ligacao', nota: null, voltou: false });
  for (const ruim of [{ tipo: 'voltou' }, { tipo: 'membro' }, { tipo: 'ligacao', nota: 3 }, { tipo: 'ligacao', nota: 'x'.repeat(501) }, { tipo: 'ligacao', voltou: 'sim' }]) {
    assert.throws(() => lerContato(ruim), AcompanhamentoError, JSON.stringify(ruim));
  }
});

test('acompanhamento: etapa avança com o contato e com a volta', () => {
  assert.equal(etapaDepois('prim', false), 'cont');
  assert.equal(etapaDepois('cont', false), 'cont');
  assert.equal(etapaDepois('volt', false), 'volt');
  assert.equal(etapaDepois('prim', true), 'volt');
});

function fakeConn(etapa) {
  const log = [];
  const conn = {
    beginTransaction: async () => log.push('begin'), commit: async () => log.push('commit'), rollback: async () => log.push('rollback'), end: async () => {},
    query: async (sql, v) => {
      log.push([sql.trim().replace(/\s+/g, ' '), v]);
      if (/^SELECT etapa/.test(sql.trim())) return [etapa ? [{ etapa }] : []];
      if (/FROM visitante_contato/.test(sql)) return [[{ id_contato: 1, id_visitante: 5, tipo: 'ligacao' }]];
      if (/^SELECT/.test(sql.trim())) return [[{ id_visitante: 5, etapa: 'x' }]];
      if (/^UPDATE visitante SET etapa = 'memb'/.test(sql.trim())) return [{ affectedRows: etapa === 'memb' ? 0 : 1 }];
      return [{ affectedRows: 1 }];
    },
  };
  return { log, conn };
}

test('acompanhamento: contato com volta grava os dois registros e move para "Voltou"', async () => {
  const { log, conn } = fakeConn('prim');
  const v = await createAcompanhamento({ connect: async () => conn }).registrarContato({ id_igreja: 1, id_user: 2, nome: 'Pr. Samuel' }, 5, lerContato({ tipo: 'whatsapp', nota: 'Gostou', voltou: true }), '2026-12-10');
  const inserts = log.filter(l => Array.isArray(l) && l[0].startsWith('INSERT INTO visitante_contato'));
  assert.deepEqual(inserts.map(l => l[1].slice(1, 3)), [['whatsapp', 'Gostou'], ['voltou', null]]);
  assert.deepEqual(log.find(l => Array.isArray(l) && l[0].startsWith('UPDATE visitante SET etapa = ?'))[1], ['volt', 5]);
  assert.equal(v.contatos.length, 1);
  assert.equal(log.at(-1), 'commit');
});

test('acompanhamento: visitante de outra igreja ou que já é membro não recebe contato', async () => {
  const outra = fakeConn(null);
  assert.equal(await createAcompanhamento({ connect: async () => outra.conn }).registrarContato({ id_igreja: 1 }, 5, lerContato({ tipo: 'ligacao' }), '2026-12-10'), null);
  const membro = fakeConn('memb');
  await assert.rejects(createAcompanhamento({ connect: async () => membro.conn }).registrarContato({ id_igreja: 1 }, 5, lerContato({ tipo: 'ligacao' }), '2026-12-10'), AcompanhamentoError);
  assert.ok(!membro.log.some(l => Array.isArray(l) && l[0].startsWith('INSERT')));
});

test('acompanhamento: virar membro liga o visitante só uma vez', async () => {
  const ok = fakeConn('volt');
  await virarMembro(ok.conn, { id_visitante: 5, id_igreja: 1, id_membro: 30, id_user: 2, autor: 'Pr. Samuel', hoje: '2026-12-10' });
  assert.deepEqual(ok.log[0][1], [30, '2026-12-10', 5, 1]);
  assert.ok(ok.log[1][0].includes("'membro'"));
  const jaEra = fakeConn('memb');
  await assert.rejects(virarMembro(jaEra.conn, { id_visitante: 5, id_igreja: 1, id_membro: 30, hoje: '2026-12-10' }), AcompanhamentoError);
});
