import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { situacao, TOLERANCIA_DIAS } from '../src/helpers/assinatura.js';
import { createSecurityGate } from '../src/middlewares/security.js';

const agora = new Date('2026-12-01T12:00:00Z');
const dias = n => new Date(agora.getTime() + n * 86_400_000);

test('sem registro e cortesia: acesso total', () => {
  assert.equal(situacao(undefined, agora).acesso, 'total');
  assert.equal(situacao({ status: 'cortesia' }, agora).acesso, 'total');
});

test('teste grátis: total até o fim, depois só leitura', () => {
  const ativo = situacao({ status: 'teste', teste_fim: dias(3) }, agora);
  assert.deepEqual([ativo.acesso, ativo.motivo, ativo.dias], ['total', 'teste', 3]);
  assert.deepEqual([situacao({ status: 'teste', teste_fim: dias(-1) }, agora).acesso, situacao({ status: 'teste', teste_fim: dias(-1) }, agora).motivo], ['leitura', 'teste_fim']);
  assert.equal(situacao({ status: 'teste', teste_fim: null }, agora).acesso, 'leitura');
});

test('ativa: total no período pago; depois tolerância com aviso e então só leitura', () => {
  assert.equal(situacao({ status: 'ativa', periodo_fim: dias(10) }, agora).acesso, 'total');
  assert.equal(situacao({ status: 'ativa', periodo_fim: null }, agora).acesso, 'total');
  const vencida = situacao({ status: 'ativa', periodo_fim: dias(-2) }, agora);
  assert.deepEqual([vencida.acesso, vencida.dias], ['aviso', TOLERANCIA_DIAS - 2]);
  assert.equal(situacao({ status: 'ativa', periodo_fim: dias(-TOLERANCIA_DIAS - 1) }, agora).acesso, 'leitura');
});

test('atrasada: conta a tolerância desde o atraso', () => {
  assert.equal(situacao({ status: 'atrasada', atraso_desde: dias(-1) }, agora).acesso, 'aviso');
  assert.equal(situacao({ status: 'atrasada', atraso_desde: dias(-TOLERANCIA_DIAS) }, agora).acesso, 'leitura');
  assert.equal(situacao({ status: 'atrasada', periodo_fim: dias(-3) }, agora).acesso, 'aviso');
});

test('cancelada: usa até o fim do período pago', () => {
  assert.equal(situacao({ status: 'cancelada', periodo_fim: dias(5) }, agora).acesso, 'total');
  assert.equal(situacao({ status: 'cancelada', periodo_fim: dias(-1) }, agora).acesso, 'leitura');
  assert.equal(situacao({ status: 'cancelada' }, agora).acesso, 'leitura');
});

// Igreja 10 com teste vencido; igreja 20 com teste em andamento.
const users = {
  1: { id_user: 1, id_igreja: 10, cargo: 'Pastor Matriz' },
  2: { id_user: 2, id_igreja: 20, cargo: 'Pastor Matriz' },
};
const subscriptions = {
  10: { status: 'teste', teste_fim: new Date(Date.now() - 86_400_000) },
  20: { status: 'teste', teste_fim: new Date(Date.now() + 86_400_000) },
};

async function call(method, path, userId, body = {}) {
  let reached = 0;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { ...users[userId] }; next(); });
  app.use(createSecurityGate({
    getUser: async id => users[id],
    getOwner: async () => users[userId].id_igreja,
    getChurch: async id => ({ id_igreja: Number(id), id_matriz: null }),
    getSubscription: async id => subscriptions[id],
  }));
  app.all('*', (_req, res) => { reached++; res.json({ ok: true }); });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'content-type': 'application/json' },
      ...(['GET', 'HEAD'].includes(method) ? {} : { body: JSON.stringify(body) }),
    });
    const json = await response.json();
    return { status: response.status, reached, code: json.code };
  } finally { await new Promise(resolve => server.close(resolve)); }
}

test('assinatura vencida: consulta passa, alteração recebe 402', async () => {
  assert.deepEqual(await call('GET', '/evento/igreja/10', 1), { status: 200, reached: 1, code: undefined });
  assert.deepEqual(await call('POST', '/evento', 1, { nome: 'Culto' }), { status: 402, reached: 0, code: 'ASSINATURA_INATIVA' });
  assert.deepEqual(await call('DELETE', '/membro/5', 1), { status: 402, reached: 0, code: 'ASSINATURA_INATIVA' });
});

test('assinatura vencida: tela de assinatura, relato de erro e a própria conta continuam abertos', async () => {
  assert.equal((await call('GET', '/assinatura', 1)).status, 200);
  assert.equal((await call('GET', '/assinatura/planos', 1)).status, 200);
  assert.equal((await call('POST', '/report', 1, { motivo: 'x' })).status, 200);
  assert.equal((await call('PUT', '/cadastro/1', 1, { nome: 'Novo' })).status, 200);
  // Quem está saindo ainda precisa levar os dados da igreja (termos, seção 7).
  assert.equal((await call('POST', '/exportacao', 1)).status, 200);
});

test('teste em andamento não bloqueia; rotas de assinatura só aceitam GET por enquanto', async () => {
  assert.equal((await call('POST', '/evento', 2, { nome: 'Culto' })).status, 200);
  assert.equal((await call('POST', '/assinatura', 2)).status, 403);
  assert.equal((await call('GET', '/assinatura/x/y', 2)).status, 403);
});

test('contratar, cancelar e faturas: só o Pastor Matriz da matriz', async () => {
  users[6] = { id_user: 6, id_igreja: 20, cargo: 'Pastor' };
  users[7] = { id_user: 7, id_igreja: 20, cargo: 'Ceifeiro Matriz' };
  assert.equal((await call('POST', '/assinatura/checkout', 2, { plano: 'essencial' })).status, 200);
  assert.equal((await call('POST', '/assinatura/cancelar', 2)).status, 200);
  assert.equal((await call('GET', '/assinatura/faturas', 2)).status, 200);
  assert.equal((await call('POST', '/assinatura/checkout', 6, { plano: 'essencial' })).status, 403);
  assert.equal((await call('GET', '/assinatura/faturas', 7)).status, 403);
  // Com a assinatura vencida, contratar continua possível (é o jeito de sair do modo só leitura).
  assert.equal((await call('POST', '/assinatura/checkout', 1, { plano: 'essencial' })).status, 200);
});
