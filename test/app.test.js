import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createServer } from 'node:http';

process.env.JWT_SECRET ||= 'x'.repeat(48);
process.env.CORS_ORIGINS = 'http://site.test';

const { gerarCodigo, lerCodigo, lerSenha, lerCelular, lerPedido, perfilDe, mascararCelular } = await import('../src/services/appAcessoServices.js');
const { normalizar, createHinos } = await import('../src/services/hinosAdoracao.js');
const { lerEvento, lerEstrutura, exigirGrupo } = await import('../src/services/grupoAppServices.js');
const { conferir, statusMembro } = await import('../src/services/acessoAppServices.js');
const { anosInforme, lerHino } = await import('../src/services/appServices.js');
const { createAppRouter, COOKIE } = await import('../src/controllers/appController.js');

test('convite: código de 6 sem letras parecidas; leitura tolera espaço e minúscula', () => {
  for (let i = 0; i < 50; i++) assert.match(gerarCodigo(), /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(lerCodigo(' k7m 2qp '), 'K7M2QP');
  assert.throws(() => lerCodigo('ABC'), /6 letras/);
});

test('senha, celular e pedido de acesso', () => {
  assert.throws(() => lerSenha('abcdefgh'), /número/);
  assert.throws(() => lerSenha('abc1'), /8 caracteres/);
  assert.equal(lerSenha('abcdefg1'), 'abcdefg1');
  assert.equal(lerCelular('(11) 98765-4321'), '11987654321');
  assert.throws(() => lerCelular('98765-4321'), /DDD/);
  assert.equal(mascararCelular('11987654321'), '(11) 9••••-4321');
  const ok = { id_igreja: 3, nome: 'Ana Souza', nascimento: '1990-05-02', celular: '11987654321', tipo: 'membro', aceite: true };
  assert.deepEqual(lerPedido(ok), { id_igreja: 3, nome: 'Ana Souza', nascimento: '1990-05-02', celular: '11987654321', tipo: 'membro' });
  assert.throws(() => lerPedido({ ...ok, aceite: undefined }), /aceite/);
  assert.throws(() => lerPedido({ ...ok, nascimento: '1990-02-30' }), /nascimento/);
  assert.throws(() => lerPedido({ ...ok, tipo: 'pastor' }), /membro, congregado/);
});

test('perfil vem do departamento: louvor com regente, louvor e o resto', () => {
  assert.equal(perfilDe({ id_membro: 4, dep_tipo: 'louvor', regente_id: 4 }), 'regente');
  assert.equal(perfilDe({ id_membro: 5, dep_tipo: 'louvor', regente_id: 4 }), 'componente');
  assert.equal(perfilDe({ id_membro: 5, dep_tipo: 'louvor', regente_id: null }), 'componente');
  assert.equal(perfilDe({ id_membro: 6, dep_tipo: 'geral', regente_id: null }), 'adorador');
  assert.equal(perfilDe({ id_membro: 7, dep_tipo: null }), 'adorador');
  assert.throws(() => exigirGrupo({ perfil: 'adorador' }), /grupo de louvor/);
  assert.throws(() => exigirGrupo({ perfil: 'componente' }, true), /regente/);
  exigirGrupo({ perfil: 'regente' }, true);
});

test('hinos: estrofes com o coro depois de cada uma, sem HTML', () => {
  const h = normalizar('harpa', { numero: '1', titulo: ' Chuvas de Graça ', coro: 'Chuvas<br>de graça', versos: { 2: 'b1<br/>b2', 1: 'a1' } });
  assert.deepEqual(h, { hinario: 'harpa', numero: 1, titulo: 'Chuvas de Graça', autor: null, partes: [
    { k: 'estrofe', linhas: ['a1'] }, { k: 'coro', linhas: ['Chuvas', 'de graça'] }, { k: 'estrofe', linhas: ['b1', 'b2'] }, { k: 'coro', linhas: ['Chuvas', 'de graça'] }] });
  assert.equal(normalizar('harpa', { numero: 'x', titulo: 'a' }), null);
  assert.equal(normalizar('geral', { numero: 3, titulo: 'T', autor: 'Fulano', verses: { 1: 'v' } }).autor, 'Fulano');
});

test('hinos: letra só com liberação; busca sem acento; fora do ar segue com a lista em memória', async () => {
  let agora = 0;
  let fora = false;
  let chamadas = 0;
  const fetcher = async () => {
    chamadas++;
    if (fora) throw new Error('offline');
    return { ok: true, json: async () => [{ numero: '2', titulo: 'Ó Deus, Bendito', versos: { 1: 'x' } }, { numero: '1', titulo: 'Graça', versos: { 1: 'y' } }] };
  };
  const liberados = new Set(['harpa:1']);
  const database = { connect: async () => ({ query: async (_s, [hin, num]) => [[liberados.has(`${hin}:${num}`) ? { base: 'dp', credito: 'Domínio público' } : undefined]], end: async () => {} }) };
  const hinos = createHinos({ baseUrl: 'http://adoracao.test/', fetcher, now: () => agora, database });
  assert.deepEqual((await hinos.listar('harpa')).map((h) => h.numero), [1, 2]);
  assert.deepEqual((await hinos.buscar('o deus', ['harpa'])).map((h) => h.numero), [2]);
  assert.equal((await hinos.buscar('graca')).length, 3); // um por hinário
  assert.deepEqual((await hinos.buscar('1', ['harpa'])).map((h) => h.numero), [1]);
  const livre = await hinos.obter('harpa', 1);
  assert.deepEqual(livre.letra, [{ k: 'estrofe', linhas: ['y'] }]);
  const protegido = await hinos.obter('harpa', 2);
  assert.equal(protegido.letra, null);
  assert.deepEqual(protegido.partes, [{ k: 'estrofe' }]);
  assert.equal(chamadas, 3); // uma vez por hinário; o resto vem da memória
  fora = true; agora += 7 * 3600_000;
  assert.equal((await hinos.listar('harpa')).length, 2);
  assert.equal((await hinos.listar('ccb')).length, 2); // também da memória
  await assert.rejects(createHinos({ baseUrl: 'http://adoracao.test', fetcher, database }).listar('ccb'), /fora do ar/);
  await assert.rejects(hinos.obter('harpa', 9), /não encontrado/);
  await assert.rejects(createHinos({ baseUrl: '' }).listar('harpa'), /ainda não está ligado/);
});

test('evento do grupo: tipo, data futura, horário, local e repertório sem repetir', () => {
  const ok = { tipo: 'ensaio', titulo: 'Ensaio geral', data: '2026-12-20', hora: '19:30', local: 'Salão', repertorio: [{ hinario: 'harpa', numero: 15 }, { hinario: 'harpa', numero: '15' }, { hinario: 'ccb', numero: 3 }] };
  const e = lerEvento(ok, '2026-12-11');
  assert.deepEqual(e.repertorio, [{ hinario: 'harpa', numero: 15 }, { hinario: 'ccb', numero: 3 }]);
  assert.equal(e.pedir_presenca, true);
  assert.equal(e.na_igreja, false);
  assert.throws(() => lerEvento({ ...ok, data: '2026-12-10' }, '2026-12-11'), /já passou/);
  assert.throws(() => lerEvento({ ...ok, tipo: 'culto' }, '2026-12-11'), /ensaio ou apresentação/);
  assert.throws(() => lerEvento({ ...ok, hora: '25:00' }, '2026-12-11'), /horário/);
  assert.throws(() => lerEvento({ ...ok, repertorio: Array.from({ length: 21 }, (_, i) => ({ hinario: 'harpa', numero: i + 1 })) }, '2026-12-11'), /20 hinos/);
  assert.throws(() => lerEvento({ ...ok, repertorio: [{ hinario: 'cantor', numero: 1 }] }, '2026-12-11'), /Hinário/);
});

test('estrutura e cifra: tom, andamento, compasso, partes e graus', () => {
  const ok = { tom: 7, bpm: 84, compasso: '3/4', partes: [{ k: 'intro', c: [0, 3, 4, 0] }, { k: 'estrofe', obs: 'só vozes' }], avisar: true, categoria: 'Ceia' };
  assert.deepEqual(lerEstrutura(ok), { tom: 7, bpm: 84, compasso: '3/4', nota: null, partes: [{ k: 'intro', obs: '', c: [0, 3, 4, 0] }, { k: 'estrofe', obs: 'só vozes', c: [] }], avisar: true, categoria: 'Ceia' });
  assert.equal(lerEstrutura({ partes: [{ k: 'coro' }] }).tom, null);
  assert.throws(() => lerEstrutura({ ...ok, tom: 12 }), /Tom/);
  assert.throws(() => lerEstrutura({ ...ok, bpm: 300 }), /40 a 200/);
  assert.throws(() => lerEstrutura({ ...ok, compasso: '5/4' }), /Compasso/);
  assert.throws(() => lerEstrutura({ ...ok, partes: [] }), /1 a 24/);
  assert.throws(() => lerEstrutura({ ...ok, partes: [{ k: 'solo' }] }), /Parte/);
  assert.throws(() => lerEstrutura({ ...ok, partes: [{ k: 'coro', c: [8] }] }), /Acorde/);
  assert.throws(() => lerEstrutura({ ...ok, categoria: 'Outra' }), /Categoria/);
});

test('pedido confere com o cadastro: nome sem acento e nascimento; celular decide ok ou meio', () => {
  const membros = [{ id_membro: 9, cod_membro: 'M-9', nome: 'José  Antônio', birth: '1980-01-02', numero: '(11) 98888-7777' }];
  assert.deepEqual(conferir({ nome: 'jose antonio', nascimento: '1980-01-02', celular: '11988887777' }, membros), { match: 'ok', id_membro: 9, cod_membro: 'M-9' });
  assert.equal(conferir({ nome: 'Jose Antonio', nascimento: '1980-01-02', celular: '11911112222' }, membros).match, 'meio');
  assert.equal(conferir({ nome: 'Jose Antonio', nascimento: '1980-01-03', celular: '11988887777' }, membros).match, 'nao');
});

test('situação do membro no painel de acesso', () => {
  const agora = new Date('2026-12-11T12:00:00Z');
  assert.equal(statusMembro({ id_acesso: 1 }, agora).status, 'ativo');
  assert.equal(statusMembro({ numero: '' }, agora).status, 'semcel');
  assert.equal(statusMembro({ numero: '11987654321', convite_status: 'ativo', expira_em: '2026-12-15T00:00:00Z' }, agora).status, 'conv');
  assert.equal(statusMembro({ numero: '11987654321', convite_status: 'ativo', expira_em: '2026-12-10T00:00:00Z' }, agora).status, 'venc');
  assert.equal(statusMembro({ numero: '11987654321', convite_status: 'bloqueado', expira_em: '2026-12-15T00:00:00Z' }, agora).status, 'venc');
  assert.equal(statusMembro({ numero: '11987654321' }, agora).status, 'sem');
});

test('informe e hino: anos fechados e hinário conhecido', () => {
  assert.deepEqual(anosInforme('2026-12-11'), [2025, 2024, 2023]);
  assert.throws(() => lerHino('cantor', 1), /Hinário/);
  assert.throws(() => lerHino('harpa', 0), /Hino/);
});

// ---- Sessão do app: cookie próprio, nunca o do Ceifeiro ----
async function chamar(router, method, path, { cookie, origin, body } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/app', router);
  const server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const headers = { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) };
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json().catch(() => null), setCookie: res.headers.get('set-cookie') };
  } finally { await new Promise((r) => server.close(r)); }
}

const membroDemo = { id_acesso: 7, id_membro: 4, id_igreja: 10, session_version: 2, nome: 'Mariana Lima', cod_membro: 'M-4', igreja_nome: 'Sede', perfil: 'componente', dep_nome: 'Louvor', hinario: 'harpa', notificacoes: true };
const acessoFalso = {
  sessao: async (id, igreja, v) => (id === 7 && igreja === 10 && v === 2 ? membroDemo : null),
  login: async (cel, senha) => (cel === '11987654321' && senha === 'senha123' ? { id_acesso: 7, id_igreja: 10, session_version: 2 } : null),
};
const token = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });

test('app do membro: sem cookie, cookie do pastor ou versão antiga não entram', async () => {
  const router = createAppRouter({ acesso: acessoFalso, limitar: false });
  assert.equal((await chamar(router, 'GET', '/app/eu')).status, 401);
  const pastor = token({ id_login: 1, id_igreja: 10 });
  assert.equal((await chamar(router, 'GET', '/app/eu', { cookie: `${COOKIE}=${pastor}` })).status, 401);
  assert.equal((await chamar(router, 'GET', '/app/eu', { cookie: `ceifeiro_session=${token({ purpose: 'membro', id_acesso: 7, id_igreja: 10, sv: 2 })}` })).status, 401);
  const antigo = token({ purpose: 'membro', id_acesso: 7, id_igreja: 10, sv: 1 });
  assert.equal((await chamar(router, 'GET', '/app/eu', { cookie: `${COOKIE}=${antigo}` })).status, 401);
  const ok = token({ purpose: 'membro', id_acesso: 7, id_igreja: 10, sv: 2 });
  const eu = await chamar(router, 'GET', '/app/eu', { cookie: `${COOKIE}=${ok}` });
  assert.equal(eu.status, 200);
  assert.equal(eu.body.perfil, 'componente');
  assert.equal(eu.body.primeiro, 'Mariana');
  assert.equal(eu.body.id_membro, undefined);
});

test('app do membro: mudança exige origem do site; login abre o cookie ceifeiro_app', async () => {
  const grupo = { presenca: async (_m, id, status) => ({ id, minha: status }) };
  const router = createAppRouter({ acesso: acessoFalso, grupo, limitar: false });
  const ok = `${COOKIE}=${token({ purpose: 'membro', id_acesso: 7, id_igreja: 10, sv: 2 })}`;
  assert.equal((await chamar(router, 'PUT', '/app/grupo/agenda/3/presenca', { cookie: ok, body: { status: 'vai' } })).status, 403);
  assert.equal((await chamar(router, 'PUT', '/app/grupo/agenda/3/presenca', { cookie: ok, origin: 'http://outro.test', body: { status: 'vai' } })).status, 403);
  const r = await chamar(router, 'PUT', '/app/grupo/agenda/3/presenca', { cookie: ok, origin: 'http://site.test', body: { status: 'vai' } });
  assert.deepEqual([r.status, r.body], [200, { id: 3, minha: 'vai' }]);
  assert.equal((await chamar(router, 'PUT', '/app/grupo/agenda/abc/presenca', { cookie: ok, origin: 'http://site.test', body: { status: 'vai' } })).status, 404);

  assert.equal((await chamar(router, 'POST', '/app/login', { body: { celular: '11987654321', senha: 'errada12' } })).status, 401);
  const login = await chamar(router, 'POST', '/app/login', { body: { celular: '11987654321', senha: 'senha123' } });
  assert.equal(login.status, 200);
  assert.match(login.setCookie, /^ceifeiro_app=[^;]+;.*HttpOnly/i);
  assert.match(login.setCookie, /SameSite=Lax/i);
});

test('criar acesso só com a etapa do nascimento, dentro do prazo', async () => {
  let criado = null;
  const acesso = { ...acessoFalso, criarAcesso: async (id_convite, senha, aceite) => { criado = { id_convite, senha, aceite }; return { id_acesso: 7, id_igreja: 10, session_version: 2 }; } };
  const router = createAppRouter({ acesso, limitar: false });
  assert.equal((await chamar(router, 'POST', '/app/acesso', { body: { etapa: 'qualquer', senha: 'senha123', aceite: true } })).status, 401);
  const sessaoComoEtapa = token({ purpose: 'membro', id_acesso: 7, id_igreja: 10, sv: 2 });
  assert.equal((await chamar(router, 'POST', '/app/acesso', { body: { etapa: sessaoComoEtapa, senha: 'senha123', aceite: true } })).status, 401);
  assert.equal(criado, null);
  const etapa = token({ purpose: 'app-convite', id_convite: 55 });
  const r = await chamar(router, 'POST', '/app/acesso', { body: { etapa, senha: 'senha123', aceite: true } });
  assert.equal(r.status, 201);
  assert.deepEqual(criado, { id_convite: 55, senha: 'senha123', aceite: true });
  assert.match(r.setCookie, /^ceifeiro_app=/);
});
