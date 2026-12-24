import test from 'node:test';
import assert from 'node:assert/strict';
import { idade, lerConsentimento, lerResponsavel, hojeBrasilia, ConsentimentoError } from '../src/helpers/consentimento.js';
import { prazos, createRetencao } from '../src/services/retencaoServices.js';
import { createAuditoria } from '../src/services/auditoriaServices.js';

test('idade completa considera mês e dia', () => {
  assert.equal(idade('2014-12-11', '2026-12-10'), 11);
  assert.equal(idade('2014-12-10', '2026-12-10'), 12);
  assert.equal(idade('', '2026-12-10'), null);
});

test('consentimento: obrigatório no cadastro, opcional na edição, validado', () => {
  assert.throws(() => lerConsentimento({}, { obrigatorio: true }), ConsentimentoError);
  assert.throws(() => lerConsentimento({ consentimento_em: '', consentimento_forma: '' }, { obrigatorio: true }), ConsentimentoError);
  assert.equal(lerConsentimento({}), undefined);
  assert.equal(lerConsentimento({ consentimento_em: null, consentimento_forma: null }), null);
  assert.deepEqual(lerConsentimento({ consentimento_em: '2026-01-05', consentimento_forma: 'assinado' }), { em: '2026-01-05', forma: 'assinado' });
  assert.throws(() => lerConsentimento({ consentimento_em: '2026-01-05', consentimento_forma: 'importacao' }), /Forma/);
  assert.throws(() => lerConsentimento({ consentimento_em: '05/01/2026', consentimento_forma: 'verbal' }), /Data/);
  assert.throws(() => lerConsentimento({ consentimento_em: '2999-01-01', consentimento_forma: 'verbal' }), /futuro/);
});

test('responsável: obrigatório para menor de 12 com consentimento', () => {
  const c = { em: hojeBrasilia(), forma: 'assinado' };
  const ano = Number(hojeBrasilia().slice(0, 4));
  assert.throws(() => lerResponsavel({}, `${ano - 5}-01-01`, c), /responsável/);
  assert.equal(lerResponsavel({ responsavel: '  Ana Souza ' }, `${ano - 5}-01-01`, c), 'Ana Souza');
  assert.equal(lerResponsavel({}, `${ano - 30}-01-01`, c), undefined);
  assert.equal(lerResponsavel({ responsavel: '' }, `${ano - 30}-01-01`, c), null);
  assert.throws(() => lerResponsavel({ responsavel: 'x'.repeat(151) }, `${ano - 30}-01-01`, c), /150/);
});

test('retenção: prazos do ambiente e apaga só o que está ligado', async () => {
  assert.deepEqual(prazos({}), { visitantes: 24, bugs: 12, auditoria: 24, escalas: 12, pedidos: 90, notificacoes: 6 });
  assert.deepEqual(prazos({ RETENCAO_VISITANTES_MESES: '0', RETENCAO_BUGS_MESES: 'abc' }), { visitantes: 0, bugs: 12, auditoria: 24, escalas: 12, pedidos: 90, notificacoes: 6 });
  const sqls = [];
  const conn = { query: async (sql, v) => { sqls.push([sql, v]); return [{ affectedRows: 2 }]; }, end: async () => {} };
  const r = await createRetencao({ connect: async () => conn }).limpar({ visitantes: 0, bugs: 12, auditoria: 24, escalas: 0, pedidos: 0, notificacoes: 0 });
  assert.deepEqual(r, { visitantes: 0, bugs: 2, auditoria: 2, escalas: 0, pedidos: 0, notificacoes: 0 });
  assert.equal(sqls.length, 2);
  assert.ok(sqls.every(([sql]) => !/visitante/.test(sql)));
});

test('auditoria: só ações conhecidas, detalhe curto e sem quebra de linha', async () => {
  const valores = [];
  const conn = { query: async (_sql, v) => { valores.push(v); return [{}]; }, end: async () => {} };
  const aud = createAuditoria({ connect: async () => conn });
  await aud.registrar({ id_igreja: 1, id_user: 2, acao: 'membro.exportar', alvo_id: 3, detalhe: 'a\nb'.padEnd(200, 'x') });
  assert.equal(valores[0][4].length, 120);
  assert.ok(!valores[0][4].includes('\n'));
  await assert.rejects(aud.registrar({ id_igreja: 1, acao: 'qualquer' }), /desconhecida/);
});
