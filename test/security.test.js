import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { createSecurityGate } from '../src/middlewares/security.js';
import { generateRegistrationToken } from '../src/helpers/userFeatures.js';
import { randomBytes } from 'node:crypto';

const users = {
  1: { id_user: 1, id_igreja: 10, cargo: 'Pastor' },
  2: { id_user: 2, id_igreja: 20, cargo: 'Pastor' },
  3: { id_user: 3, id_igreja: 10, cargo: 'Ceifeiro' },
  4: { id_user: 4, id_igreja: 30, cargo: 'Ceifeiro Matriz' },
  5: { id_user: 5, id_igreja: 30, cargo: 'Pastor Matriz' },
};
const owners = {
  financas: { 101: 10, 201: 20 }, membro: { 101: 10, 201: 20, 301: 31, 302: 30 },
  departamentos: { 101: 10, 201: 20 }, estoque: { 101: 10, 201: 20 },
  pedidos: { 101: 10, 201: 20, 301: 31 }, eventos: { 101: 10, 201: 20 }, avisos: { 101: 10, 201: 20 },
  visitante: { 101: 10, 201: 20 },
};

async function runRequest(method, path, userId, body = {}) {
  let writes = 0;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (userId) req.user = { ...users[userId] }; next(); });
  app.use(createSecurityGate({
    getUser: async id => users[id],
    getOwner: async (table, id) => owners[table]?.[id],
    getChurch: async id => ({ id_igreja: Number(id), id_matriz: Number(id) === 10 ? 1 : Number(id) === 31 ? 30 : null }),
    countUsers: async () => 0,
  }));
  app.all('*', (_req, res) => { writes++; res.json({ ok: true }); });
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { 'content-type': 'application/json' },
      ...(['GET', 'HEAD'].includes(method) ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, writes };
  } finally { await new Promise(resolve => server.close(resolve)); }
}

test('finanças: autenticação, igreja A/B e papel', async () => {
  assert.deepEqual(await runRequest('GET', '/financas/10'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/10', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/financas/20', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/20', 2), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/financas/10', 2), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas', 3, { id_igreja: 10 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas', 1, { id_igreja: 20 }), { status: 403, writes: 0 });
});

test('mutações verificam dono real do registro e não aceitam troca de igreja', async () => {
  assert.deepEqual(await runRequest('PUT', '/financas/101/10', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/financas/201/10', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/financas/101/20', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/membro/201', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/membro/101', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('DELETE', '/membro/101', 2), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/membro/101/10', 1, { id_departamento: 201 }), { status: 403, writes: 0 });
});

test('cadastro público não pode criar cargo em igreja existente', async () => {
  assert.deepEqual(await runRequest('POST', '/cadastro', undefined, { cargo: 'Pastor Matriz', id_igreja: 10 }), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/cadastro/2', 1), { status: 403, writes: 0 });
});

test('rotas sem regra explícita são negadas por padrão', async () => {
  assert.deepEqual(await runRequest('GET', '/rota-inexistente', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/financas/101', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/report', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/report', 3, { motivo: 'x', descricao: 'y' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/cadastro/cadastro', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/cadastro/cadastro/igreja', 3), { status: 200, writes: 1 });
});

test('conta de usuário só pode ser alterada pelo próprio usuário ou por pastor', async () => {
  // Ceifeiro (3) não pode trocar senha/email do pastor (1) da mesma igreja
  assert.deepEqual(await runRequest('PUT', '/cadastro/1', 3, { senha: 'nova-senha-123' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/cadastro/1', 3, { email: 'x@example.invalid' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/cadastro/1', 3), { status: 403, writes: 0 });
  // O próprio usuário e o pastor da igreja podem
  assert.deepEqual(await runRequest('PUT', '/cadastro/3', 3, { senha: 'nova-senha-123' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/cadastro/3', 1, { nome: 'Novo nome' }), { status: 200, writes: 1 });
  // Pastor de outra igreja não pode
  assert.deepEqual(await runRequest('PUT', '/cadastro/3', 2, { nome: 'Novo nome' }), { status: 403, writes: 0 });
  // Ceifeiro Matriz (4) não pode alterar o Pastor Matriz (5)
  assert.deepEqual(await runRequest('PUT', '/cadastro/5', 4, { senha: 'nova-senha-123' }), { status: 403, writes: 0 });
});

test('cadastro inicial exige prova emitida para a própria igreja', async () => {
  process.env.JWT_SECRET = randomBytes(48).toString('hex');
  const registration_token = generateRegistrationToken(30);
  assert.deepEqual(await runRequest('POST', '/cadastro', undefined, { id_igreja: 30, cargo: 'Pastor Matriz', registration_token }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/cadastro', undefined, { id_igreja: 20, cargo: 'Pastor Matriz', registration_token }), { status: 403, writes: 0 });
});

test('filial aceita sua matriz na semana e rejeita matriz alheia', async () => {
  assert.deepEqual(await runRequest('GET', '/evento/semana/10/1', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/evento/semana/10/2', 1), { status: 403, writes: 0 });
});

test('publicação global exige pastor matriz autenticado', async () => {
  assert.deepEqual(await runRequest('POST', '/evento', 4, { is_global: true }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/avisos', 4, { is_global: true }), { status: 403, writes: 0 });
});

test('movimentação exige pastor matriz, pessoa da própria igreja e destino da mesma hierarquia', async () => {
  assert.deepEqual(await runRequest('PUT', '/mover/membro', 5, { id_membro: 302, nova_igreja_id: 31 }), { status: 200, writes: 1 });
  // Pessoa da filial: a matriz não puxa para si nem leva para outro lugar.
  assert.deepEqual(await runRequest('PUT', '/mover/membro', 5, { id_membro: 301, nova_igreja_id: 30 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/mover/membro', 4, { id_membro: 101, nova_igreja_id: 30 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/mover/membro', 5, { id_membro: 201, nova_igreja_id: 30 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/mover/membro', 5, { id_membro: 101, nova_igreja_id: 20 }), { status: 403, writes: 0 });
});

test('matriz não alcança as pessoas nem o conteúdo das filiais, só o cadastro da igreja', async () => {
  for (const user of [4, 5]) {
    for (const path of ['/membro/matriz/31', '/cadastro/matriz/31', '/departamento/matriz/31', '/evento/matriz/31', '/avisos/matriz/31',
      '/membro/igreja/31', '/cadastro/ceifeiros/31', '/departamento/31', '/membro/301', '/membro/301/carteirinha', '/membro/count/31', '/visitante/31', '/estoque/31']) {
      assert.deepEqual(await runRequest('GET', path, user), { status: 403, writes: 0 }, `${user} ${path}`);
    }
    assert.deepEqual(await runRequest('GET', '/igreja/31', user), { status: 200, writes: 1 });
    assert.deepEqual(await runRequest('GET', '/igreja/filiais', user), { status: 200, writes: 1 });
    assert.deepEqual(await runRequest('GET', '/evento/matriz/30', user), { status: 200, writes: 1 });
  }
});

test('estoque, pedidos, eventos, avisos e visitantes isolam igrejas A e B', async () => {
  for (const module of ['estoque', 'pedido', 'evento', 'avisos', 'visitante']) {
    assert.deepEqual(await runRequest('GET', `/${module}/10`, 1), { status: 200, writes: 1 });
    assert.deepEqual(await runRequest('GET', `/${module}/20`, 1), { status: 403, writes: 0 });
    assert.deepEqual(await runRequest('GET', `/${module}/20`, 2), { status: 200, writes: 1 });
    assert.deepEqual(await runRequest('GET', `/${module}/10`, 2), { status: 403, writes: 0 });
    assert.deepEqual(await runRequest('GET', `/${module}/10`), { status: 401, writes: 0 });
  }
  for (const module of ['estoque', 'pedido', 'evento', 'avisos']) {
    assert.deepEqual(await runRequest('DELETE', `/${module}/101`, 1), { status: 200, writes: 1 });
    assert.deepEqual(await runRequest('DELETE', `/${module}/201`, 1), { status: 403, writes: 0 });
  }
});

test('catálogo local de departamentos continua acessível somente com JWT', async () => {
  assert.deepEqual(await runRequest('GET', '/departamento', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/departamento'), { status: 401, writes: 0 });
});

test('pedido é respondido pela igreja responsável (matriz) e nunca pela filial que pediu', async () => {
  // Igreja 10 é filial (matriz 1): o pastor da filial não aprova o próprio pedido.
  assert.deepEqual(await runRequest('PUT', '/pedido/101/responder', 1, { status_pedido: 'Entregue' }), { status: 403, writes: 0 });
  // Igreja 20 não tem matriz: o próprio pastor responde.
  assert.deepEqual(await runRequest('PUT', '/pedido/201/responder', 2, { status_pedido: 'Entregue' }), { status: 200, writes: 1 });
  // Igreja 31 é filial da matriz 30: Pastor Matriz e Ceifeiro Matriz respondem; ceifeiro comum e outra igreja não.
  assert.deepEqual(await runRequest('PUT', '/pedido/301/responder', 5, { status_pedido: 'Entregue' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/pedido/301/responder', 4, { status_pedido: 'Entregue' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/pedido/301/responder', 2, { status_pedido: 'Entregue' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/pedido/101/responder', 3, { status_pedido: 'Entregue' }), { status: 403, writes: 0 });
  // Lista de pedidos a responder: só pastores e usuários Matriz.
  assert.deepEqual(await runRequest('GET', '/pedido/recebidos', 5), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/pedido/recebidos', 3), { status: 403, writes: 0 });
});

test('só o Pastor Matriz de uma matriz cria filiais e convida pastores', async () => {
  // Usuário 5: Pastor Matriz da igreja 30 (sem matriz). Usuário 4: Ceifeiro Matriz. Usuário 1: Pastor da filial 10.
  assert.deepEqual(await runRequest('POST', '/igreja/filial', 5, { nome: 'Filial' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/igreja/filial', 4, { nome: 'Filial' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/igreja/filial', 1, { nome: 'Filial' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/igreja/filial', undefined, { nome: 'Filial' }), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/convite', 5, { id_igreja: 31 }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/convite', 4, { id_igreja: 31 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/convite', 2, { id_igreja: 31 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/igreja/filiais', 4), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/igreja/filiais', 1), { status: 403, writes: 0 });
});

test('validar e aceitar convite são públicos; o resto exige login', async () => {
  assert.deepEqual(await runRequest('POST', '/convite/validar', undefined, { token: 'x' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/cadastro', undefined, { convite_token: 'x' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/convite/validar', undefined), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/convite', undefined, { id_igreja: 31 }), { status: 401, writes: 0 });
});

test('carteirinha: só membro da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/membro/101/carteirinha'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/101/carteirinha', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/membro/201/carteirinha', 3), { status: 403, writes: 0 });
});

test('recibo: só pastor, só lançamento da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/financas/recibo/101'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/recibo/101', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/financas/recibo/101', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/recibo/201', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/recibo/101/x', 1), { status: 403, writes: 0 });
});

test('informes: só pastor; igreja da sessão; envio só para membro da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/financas/informes/2025'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/informes/2025', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/financas/informes/2025', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/financas/informes/2025/101', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas/informes/2025/101/envio', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/financas/informes/2025/101/envio', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas/informes/2025/201/envio', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas/informes/2025/abc/envio', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/financas/informes/2025/101', 1), { status: 403, writes: 0 });
});

test('aniversariantes: qualquer usuário logado, só a própria igreja (sem id na rota)', async () => {
  assert.deepEqual(await runRequest('GET', '/membro/aniversariantes/12'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/aniversariantes/12', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/membro/aniversariantes/12/20', 1), { status: 403, writes: 0 });
});

test('LGPD: exportar dados do membro só pastor e só da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/membro/101/dados'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/101/dados', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/membro/101/dados', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/201/dados', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/101/dados/x', 1), { status: 403, writes: 0 });
});

test('LGPD: exportar todos os dados da igreja só pastor, só por POST e sem escolher a igreja', async () => {
  assert.deepEqual(await runRequest('POST', '/exportacao'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/exportacao', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/exportacao', 5), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/exportacao', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/exportacao', 4), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/exportacao', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/exportacao/31', 5), { status: 403, writes: 0 });
});

test('LGPD: excluir visitante só da própria igreja', async () => {
  assert.deepEqual(await runRequest('DELETE', '/visitante/101', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('DELETE', '/visitante/201', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/visitante/101/x', 1), { status: 403, writes: 0 });
});

test('LGPD: registro de atividades só pastor', async () => {
  assert.deepEqual(await runRequest('GET', '/auditoria', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/auditoria', 1, { acao: 'relatorio.exportar' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/auditoria', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/auditoria', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/auditoria/1', 1), { status: 403, writes: 0 });
});

test('orçamento: só pastor, ano no caminho e igreja da sessão', async () => {
  assert.deepEqual(await runRequest('GET', '/orcamento/2026'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/orcamento/2026', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/orcamento/2026', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/orcamento/2026', 1, {}), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/orcamento/2026', 3, {}), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/orcamento/abc', 1, {}), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/orcamento/2026', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/orcamento/2026/1', 1), { status: 403, writes: 0 });
});

test('cartas: só pastor, igreja da sessão e membro da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/carta'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/carta', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/carta', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/carta', 1, { id_membro: 101 }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/carta', 1, { id_membro: 201 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/carta', 3, { id_membro: 101 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/carta/1', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/carta', 1), { status: 403, writes: 0 });
});

test('acompanhamento de visitantes: igreja da sessão e visitante da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/visitante/acompanhamento', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/visitante/acompanhamento/x', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/visitante/101/contato', 3, { tipo: 'ligacao' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/visitante/201/contato', 1, { tipo: 'ligacao' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/visitante/101/contato/x', 1, {}), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/membro', 1, { id_visitante: 101 }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/membro', 1, { id_visitante: 201 }), { status: 403, writes: 0 });
});

test('escalas: pastor monta e ajusta; o ceifeiro só vê e responde as próprias', async () => {
  assert.deepEqual(await runRequest('GET', '/escala'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/escala', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/escala', 1, {}), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/escala', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/escala', 3, {}), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/escala/item/5/substitutos', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/item/5', 1, { id_membro: 101 }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/item/5/confirmar', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('DELETE', '/escala/item/5', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/item/5', 3, { id_membro: 101 }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/escala/item/5', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/escala/item/abc', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/escala/5', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/escala/minhas', 3), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/minhas/5', 3, { acao: 'ok' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/minhas/x', 3, { acao: 'ok' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/escala/minhas', 3, {}), { status: 403, writes: 0 });
});

test('visitas entre igrejas: só pastor; o ceifeiro responde só pela rota dele', async () => {
  assert.deepEqual(await runRequest('GET', '/visita'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/visita', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/visita', 1, {}), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/visita/7/aceitar', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/visita', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/visita/7/aceitar', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/visita/x/aceitar', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/visita/7', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/visita/7/participante', 1, { id_membro: 5 }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/visita/7/participante/9', 1, { status: 'vai' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('DELETE', '/visita/7/participante/9', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/visita/7/participante/9', 3, { status: 'vai' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/visita/7/participante/x', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/visita/7/outra', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/escala/minhas/visita/9', 3, { acao: 'vai' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/escala/minhas/visita/x', 3, { acao: 'vai' }), { status: 403, writes: 0 });
});

test('acesso ao app: só pastor; convite e conta só de membro da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/acesso'), { status: 401, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/acesso', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/acesso', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/acesso/convite/101', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/acesso/convite/201', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/acesso/convite/101', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('POST', '/acesso/convites', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/acesso/pedido/5/aprovar', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('POST', '/acesso/pedido/5/apagar', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('DELETE', '/acesso/conta/101', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('DELETE', '/acesso/conta/201', 1), { status: 403, writes: 0 });
});

test('departamento de louvor e regente: só pastor e só departamento da própria igreja', async () => {
  assert.deepEqual(await runRequest('PUT', '/departamento/101/app', 1, { tipo: 'louvor' }), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('PUT', '/departamento/201/app', 1, { tipo: 'louvor' }), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('PUT', '/departamento/101/app', 3, { tipo: 'louvor' }), { status: 403, writes: 0 });
});

test('relatório da rede: só o Pastor Matriz, e só leitura', async () => {
  const url = '/rede/relatorio/2026-01-01/2026-12-31';
  assert.deepEqual(await runRequest('GET', url, 5), { status: 200, writes: 1 });
  for (const user of [1, 3, 4]) assert.deepEqual(await runRequest('GET', url, user), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', url), { status: 401, writes: 0 });
  for (const [metodo, rota] of [['POST', url], ['GET', '/rede'], ['GET', '/rede/relatorio'], ['GET', '/rede/relatorio/2026-01-01'], ['GET', `${url}/31`], ['GET', '/rede/outra/a/b']]) {
    assert.deepEqual(await runRequest(metodo, rota, 5), { status: 403, writes: 0 }, `${metodo} ${rota}`);
  }
});

test('credencial de obreiro: só pastor, só membro da própria igreja', async () => {
  assert.deepEqual(await runRequest('GET', '/membro/101/credencial', 1), { status: 200, writes: 1 });
  assert.deepEqual(await runRequest('GET', '/membro/101/credencial', 3), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/201/credencial', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/301/credencial', 5), { status: 403, writes: 0 }); // matriz e membro da filial
  assert.deepEqual(await runRequest('GET', '/membro/101/credencial/x', 1), { status: 403, writes: 0 });
  assert.deepEqual(await runRequest('GET', '/membro/101/credencial'), { status: 401, writes: 0 });
});
