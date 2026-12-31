import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import { cnpjDeTeste } from './cnpjDeTeste.mjs';

test('HTTP e MySQL: isolamento A/B, identidade e transação financeira', { skip: process.env.SECURITY_INTEGRATION !== '1' }, async () => {
  dotenv.config({ path: '../.env' });
  process.env.DB_HOST = '127.0.0.1';
  process.env.DB_PORT = process.env.INTEGRATION_DB_PORT || '3307';
  // Emails do teste vão para uma porta fechada: falham na hora, sem sair da máquina.
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = '9';
  const { default: routes } = await import('../src/routes.js');
  const { default: verifyJWT } = await import('../src/middlewares/jwt.js');
  const { createSecurityGate } = await import('../src/middlewares/security.js');
  const { default: securityRepository } = await import('../src/repository/securityRepository.js');
  const { hashPassword } = await import('../src/helpers/password.js');
  const { hashResetCode } = await import('../src/helpers/resetCode.js');
  const { migratePasswords } = await import('../src/scripts/migratePasswords.js');
  const { default: applicationDatabase } = await import('../src/repository/connection.js');
  const db = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  const [[reportColumn]] = await db.query("SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'bug_reports' AND COLUMN_NAME = 'id_user'", [process.env.DB_NAME]);
  assert.equal(reportColumn?.IS_NULLABLE, 'YES', 'Banco de teste deve conter a migration 001.');
  const app = express(); app.use(express.json());
  // Mesmas rotas públicas da API (index.js) usadas neste teste.
  const isPublic = req => req.method === 'POST' && (req.path === '/login' || req.path === '/convite/validar' || (req.path === '/cadastro' && !!req.body?.convite_token) || req.path.startsWith('/recuperarLogin'));
  app.use((req, res, next) => isPublic(req) ? next() : verifyJWT(req, res, next));
  app.use(createSecurityGate(securityRepository)); app.use(routes);
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const churchIds = []; const userIds = []; const departmentIds = []; const memberIds = [];
  const sessionToken = setCookie => /ceifeiro_session=([^;]+)/.exec(setCookie || '')?.[1];
  const call = async (method, path, token, body) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    let parsed;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: response.status, body: parsed, setCookie: response.headers.get('set-cookie') };
  };
  try {
    const [withoutBalance] = await db.query('INSERT INTO igreja (nome,cnpj,cep,endereco,bairro,cidade,ministerio) VALUES (?,?,?,?,?,?,?)', ['Balance migration test', `b-${Date.now()}`, '00000000', 'Rua teste', 'Bairro', 'Cidade', 'Teste']);
    churchIds.push(withoutBalance.insertId);
    const migration = readFileSync(new URL('../src/repository/migrations/002_backfill_missing_balances.sql', import.meta.url), 'utf8');
    const start = migration.indexOf('INSERT INTO');
    const backfill = migration.slice(start, migration.indexOf(';', start) + 1);
    await db.query(backfill);
    await db.query(backfill);
    const [[backfilled]] = await db.query('SELECT COUNT(*) AS total FROM saldo WHERE id_igreja = ?', [withoutBalance.insertId]);
    assert.equal(backfilled.total, 1);
    for (const suffix of ['A', 'B']) {
      const [result] = await db.query('INSERT INTO igreja (nome,cnpj,cep,endereco,bairro,cidade,ministerio) VALUES (?,?,?,?,?,?,?)', [`Security Test ${suffix}`, `test-${Date.now()}-${suffix}`, '00000000', 'Rua teste', 'Bairro', 'Cidade', 'Teste']);
      churchIds.push(result.insertId);
      await db.query('INSERT INTO saldo (saldo_atual,data_atualizacao,id_igreja) VALUES (0,CURDATE(),?)', [result.insertId]);
      const email = `security-${Date.now()}-${suffix}@example.invalid`;
      const [created] = await db.query('INSERT INTO user(cod_membro,nome,email,senha,birth,cargo,id_igreja) VALUES (?,?,?,?,?,?,?)', [`test-${suffix}`, `Pastor ${suffix}`, email, await hashPassword('senha-de-teste-123'), '2000-01-01', 'Pastor', result.insertId]);
      userIds.push({ id: created.insertId, email });
      const [department] = await db.query('INSERT INTO departamentos(nome,birth,id_igreja) VALUES (?,?,?)', [`Departamento ${suffix}`, '2000-01-01', result.insertId]);
      departmentIds.push(department.insertId);
      const [member] = await db.query('INSERT INTO membro(cod_membro,nome,birth,novo_convertido,id_departamento,id_igreja) VALUES (?,?,?,?,?,?)', [`member-${suffix}`, `Membro ${suffix}`, '2000-01-01', 'Sim', department.insertId, result.insertId]);
      memberIds.push(member.insertId);
    }
    const [a,b] = churchIds.slice(-2);
    const [legacy] = await db.query('INSERT INTO user(cod_membro,nome,email,senha,birth,cargo,id_igreja) VALUES (?,?,?,?,?,?,?)', ['legacy', 'Legado', `legacy-${Date.now()}@example.invalid`, 'senha-legada', '2000-01-01', 'Ceifeiro', a]);
    assert.ok((await migratePasswords(applicationDatabase)) >= 1);
    const [[migrated]] = await db.query('SELECT senha FROM user WHERE id_user = ?', [legacy.insertId]);
    assert.match(migrated.senha, /^\$scrypt\$/);
    const loginA = await call('POST', '/login', null, { email: userIds[0].email, senha: 'senha-de-teste-123' });
    const loginB = await call('POST', '/login', null, { email: userIds[1].email, senha: 'senha-de-teste-123' });
    assert.equal(loginA.status, 200); assert.equal(loginB.status, 200);
    assert.match(loginA.setCookie || '', /ceifeiro_session=.*HttpOnly.*SameSite=Lax/i);
    let tokenA = sessionToken(loginA.setCookie);
    const tokenB = sessionToken(loginB.setCookie);
    const cookieA = loginA.setCookie.split(';')[0];
    assert.equal((await fetch(base + `/financas/${a}`, { headers: { Cookie: cookieA } })).status, 200);
    const logout = await fetch(base + '/login/logout', { method: 'POST', headers: { Cookie: cookieA, Origin: 'http://localhost:3000' } });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') || '', /ceifeiro_session=.*Expires=/i);
    assert.equal((await call('GET', `/financas/${a}`)).status, 401);
    assert.equal((await call('GET', `/financas/${a}`, tokenA)).status, 401);
    const reloginA = await call('POST', '/login', null, { email: userIds[0].email, senha: 'senha-de-teste-123' });
    assert.equal(reloginA.status, 200);
    tokenA = sessionToken(reloginA.setCookie);
    assert.equal((await call('GET', `/financas/${a}`, tokenA)).status, 200);
    assert.equal((await call('GET', `/financas/${b}`, tokenA)).status, 403);
    assert.equal((await call('GET', `/financas/${b}`, tokenB)).status, 200);
    assert.equal((await call('GET', `/financas/${a}`, tokenB)).status, 403);
    const ownUser = await call('GET', '/cadastro', tokenA);
    assert.equal(ownUser.status, 201); assert.equal(ownUser.body.id_user, userIds[0].id); assert(!('senha' in ownUser.body));
    const ownUsers = await call('GET', '/cadastro/cadastro', tokenA);
    assert.equal(ownUsers.status, 200);
    assert(ownUsers.body.every(row => row.id_igreja === a && !('senha' in row)));
    assert.equal(loginA.body.token, undefined, 'login não deve expor o token no corpo');
    assert.equal((await call('PUT', `/cadastro/${userIds[0].id}`, tokenA, { senha: 'outra-senha-123' })).status, 403);
    assert.equal((await call('PUT', `/cadastro/${userIds[0].id}`, tokenA, { senha: 'outra-senha-123', senha_atual: 'errada' })).status, 403);
    assert.equal((await call('PUT', `/cadastro/${userIds[0].id}`, tokenA, { email: 'novo@example.invalid' })).status, 403);
    // Único pastor da igreja A não pode se excluir nem se rebaixar.
    const lastDelete = await call('DELETE', `/cadastro/${userIds[0].id}`, tokenA);
    assert.equal(lastDelete.status, 409); assert.match(lastDelete.body.message, /pelo menos um pastor/);
    assert.equal((await call('PUT', `/cadastro/${userIds[0].id}`, tokenA, { cargo: 'Ceifeiro' })).status, 409);
    // Celular com DDD e formatado é aceito e guardado só com dígitos; número inválido recebe 400.
    const memberWithPhone = await call('POST', '/membro', tokenA, { consentimento_em: '2026-01-01', consentimento_forma: 'assinado', cod_membro: 'tel', nome: 'Membro Celular', numero: '(11) 98765-4321', birth: '2000-01-01', novo_convertido: 'Não' });
    assert.equal(memberWithPhone.status, 201, JSON.stringify(memberWithPhone.body));
    const [[savedPhone]] = await db.query("SELECT numero FROM membro WHERE id_igreja = ? AND cod_membro = 'tel'", [a]);
    assert.equal(savedPhone.numero, '11987654321');
    assert.equal((await call('POST', '/membro', tokenA, { consentimento_em: '2026-01-01', consentimento_forma: 'assinado', cod_membro: 'tel2', nome: 'Membro Errado', numero: '1234', birth: '2000-01-01', novo_convertido: 'Não' })).status, 400);
    // Ficha do membro: código automático, duplicado, credencial, saída e volta ao rol.
    const pessoa = { consentimento_em: '2026-01-01', consentimento_forma: 'assinado', nome: 'Jônatas Ficha', numero: '11987650001', birth: '1980-01-01', novo_convertido: 'Não', id_departamento: departmentIds[0],
      vinculo: 'membro', batismo: '1999-01-02', cargo: 'presbitero', consagrado_em: '2010-01-02', situacao: 'ativo' };
    const jonatas = await call('POST', '/membro', tokenA, pessoa);
    assert.equal(jonatas.status, 201, JSON.stringify(jonatas.body)); assert.match(jonatas.body.cod_membro, /^M-\d{4}$/);
    const idJ = jonatas.body.id_membro;
    const repetido = await call('POST', '/membro', tokenA, { ...pessoa, nome: ' jonatas  FICHA' });
    assert.equal(repetido.status, 409); assert.equal(repetido.body.code, 'MEMBRO_DUPLICADO'); assert.equal(repetido.body.duplicado.id_membro, idJ);
    const mesmoAssim = await call('POST', '/membro', tokenA, { ...pessoa, numero: '', cargo: null, consagrado_em: null, confirmar_duplicado: true });
    assert.equal(mesmoAssim.status, 201); assert.notEqual(mesmoAssim.body.cod_membro, jonatas.body.cod_membro);
    assert.equal((await call('POST', '/membro', tokenA, { ...pessoa, nome: 'Outro', vinculo: 'congregado' })).status, 400);
    const credencial = await call('GET', `/membro/${idJ}/credencial`, tokenA);
    assert.equal(credencial.status, 200); assert.deepEqual([credencial.body.cargo, credencial.body.consagrado_em, credencial.body.batismo], ['presbitero', '2010-01-02', '1999-01-02']);
    assert.equal((await call('GET', `/membro/${mesmoAssim.body.id_membro}/credencial`, tokenA)).status, 409);
    const contar = async () => (await call('GET', `/membro/count/${a}`, tokenA)).body;
    const noRolAntes = await contar();
    await db.query("INSERT INTO membro_acesso (id_membro,id_igreja,celular,senha,termos_em) VALUES (?,?,'11987650001','x',UTC_TIMESTAMP())", [idJ, a]);
    const editar = dados => call('PUT', `/membro/${idJ}/${a}`, tokenA, { ...pessoa, cod_membro: jonatas.body.cod_membro, ...dados });
    assert.equal((await editar({ situacao: 'transferido', situacao_em: '2026-02-02' })).status, 200);
    const ficha = async () => (await db.query("SELECT situacao, DATE_FORMAT(situacao_em,'%Y-%m-%d') AS desde, id_departamento, cargo, (SELECT COUNT(*) FROM membro_acesso x WHERE x.id_membro = m.id_membro) AS app FROM membro m WHERE id_membro = ?", [idJ]))[0][0];
    assert.deepEqual({ ...await ficha() }, { situacao: 'transferido', desde: '2026-02-02', id_departamento: null, cargo: 'presbitero', app: 0 });
    assert.equal(await contar(), noRolAntes - 1);
    assert.equal((await call('GET', `/membro/${idJ}/credencial`, tokenA)).status, 409);
    assert.ok(!(await call('GET', '/membro/aniversariantes/1', tokenA)).body.some(m => m.id_membro === idJ));
    assert.ok(!(await call('GET', '/visitante/membros', tokenA)).body.some(m => m.id_membro === idJ));
    // Cliente antigo, sem a ficha no corpo, não muda o que está gravado.
    const { vinculo, batismo, cargo, consagrado_em, situacao, ...antigo } = pessoa;
    assert.equal((await call('PUT', `/membro/${idJ}/${a}`, tokenA, { ...antigo, id_departamento: null, cod_membro: jonatas.body.cod_membro })).status, 200);
    assert.equal((await ficha()).situacao, 'transferido');
    assert.equal((await editar({ situacao: 'ativo' })).status, 200);
    assert.equal(await contar(), noRolAntes);
    const planilha = await call('GET', `/membro/${idJ}/dados`, tokenA);
    assert.deepEqual([planilha.body.membro.vinculo, planilha.body.membro.cargo, planilha.body.membro.situacao], ['membro', 'presbitero', 'ativo']);
    await db.query('DELETE FROM membro WHERE id_membro IN (?, ?)', [idJ, mesmoAssim.body.id_membro]);
    const create = await call('POST', '/financas', tokenA, { tipo: 'Entrada', categoria: 'Oferta Simples', valor: '10.25', descricao: 'teste', data: '2026-10-05', id_igreja: a });
    assert.equal(create.status, 201, String(create.body));
    const invalidAmount = await call('POST', '/financas', tokenA, { tipo: 'Entrada', categoria: 'Oferta Simples', valor: '-1.00', descricao: 'teste', data: '2026-10-05', id_igreja: a });
    assert.equal(invalidAmount.status, 400);
    assert.equal(invalidAmount.body.message, 'Valor financeiro inválido.');
    assert.equal((await call('POST', '/financas', tokenA, { tipo: 'Entrada', categoria: 'Oferta Simples', valor: '99.00', descricao: 'teste', data: '2026-10-05', id_igreja: b })).status, 403);
    assert.equal((await call('PUT', `/financas/${create.body.financasId}/${b}`, tokenB, { tipo: 'Saída', categoria: 'Oferta Simples', valor: '1.00', descricao: 'teste', data: '2026-10-05' })).status, 403);
    assert.equal((await call('PUT', `/financas/${create.body.financasId}/${a}`, tokenA, { tipo: 'Entrada', categoria: 'Oferta Simples', valor: '12.25', descricao: 'teste', data: '2026-10-05' })).status, 200);
    const balanceA = await call('GET', `/financas/saldo/${a}`, tokenA);
    const balanceB = await call('GET', `/financas/saldo/${b}`, tokenB);
    assert.equal(Number(balanceA.body.saldo), 12.25); assert.equal(Number(balanceB.body.saldo), 0);
    const pedido = await call('POST', '/pedido', tokenA, { nome_produto: 'Material', categoria_produto: 'Teste', quantidade: 1, data_pedido: '2026-10-05' });
    assert.equal(pedido.status, 201);
    const [[createdPedido]] = await db.query('SELECT id_pedido FROM pedidos WHERE id_igreja = ? ORDER BY id_pedido DESC LIMIT 1', [a]);
    assert.equal((await call('PUT', `/pedido/${createdPedido.id_pedido}/responder`, tokenB, { status_pedido: 'Entregue', data_entrega: '2026-10-06' })).status, 403);
    assert.equal((await call('PUT', `/pedido/${createdPedido.id_pedido}/responder`, tokenA, { status_pedido: 'Entregue', data_entrega: '2026-10-06' })).status, 200);
    assert.equal((await call('PUT', `/pedido/${createdPedido.id_pedido}/responder`, tokenA, { status_pedido: 'Recusado', motivo_recusa: 'repetido' })).status, 409);
    assert.equal((await call('PUT', `/pedido/${createdPedido.id_pedido}/${a}`, tokenA, { nome_produto: 'x', categoria_produto: 'y', quantidade: 2, data_pedido: '2026-10-05' })).status, 409);
    const recebidos = await call('GET', '/pedido/recebidos', tokenA);
    assert.equal(recebidos.status, 200); assert.ok(recebidos.body.some(p => p.id_pedido === createdPedido.id_pedido && p.nome_igreja));
    assert.equal((await call('DELETE', `/cadastro/${userIds[1].id}`, tokenA)).status, 403);
    assert.equal((await call('GET', `/membro/${memberIds[0]}`, tokenA)).status, 201);
    assert.equal((await call('GET', `/membro/${memberIds[1]}`, tokenA)).status, 403);
    assert.equal((await call('GET', `/membro/${memberIds[1]}`, tokenB)).status, 201);
    assert.equal((await call('DELETE', `/membro/${memberIds[1]}`, tokenA)).status, 403);
    assert.equal((await call('PUT', `/departamento/${departmentIds[1]}/${b}`, tokenA, { nome: 'Invadido', birth: '2000-01-01' })).status, 403);
    assert.equal((await call('PUT', `/departamento/${departmentIds[0]}/${a}`, tokenA, { nome: 'Atualizado', birth: '2000-01-01', data_congresso: null })).status, 200);
    const [[ownDepartment]] = await db.query('SELECT nome FROM departamentos WHERE id_departamento = ?', [departmentIds[0]]);
    assert.equal(ownDepartment.nome, 'Atualizado');
    const visitors = await call('GET', '/visitante/membros', tokenA);
    assert.equal(visitors.status, 201);
    assert(visitors.body.every(row => row.id_igreja === a));
    const usersB = await call('GET', `/cadastro/ceifeiros/${b}`, tokenA);
    assert.equal(usersB.status, 403);
    await db.query('UPDATE user SET senha = ? WHERE id_user = ?', [await hashPassword('senha-nova-para-teste'), userIds[0].id]);
    assert.equal((await call('GET', `/financas/${a}`, tokenA)).status, 401);
    const [report] = await db.query('INSERT INTO bug_reports(id_user,motivo,descricao,data_criacao) VALUES (?,?,?,NOW())', [userIds[1].id, 'teste', 'teste']);
    // Filial: o Pastor Matriz cria a igreja e convida o pastor por link de uso único.
    const pmEmail = `pm-${Date.now()}@example.invalid`;
    await db.query('INSERT INTO user(cod_membro,nome,email,senha,birth,cargo,id_igreja) VALUES (?,?,?,?,?,?,?)', ['pm', 'Pastor Matriz', pmEmail, await hashPassword('senha-de-teste-123'), '2000-01-01', 'Pastor Matriz', a]);
    const pmToken = sessionToken((await call('POST', '/login', null, { email: pmEmail, senha: 'senha-de-teste-123' })).setCookie);
    const filialData = { nome: 'Filial Teste', cnpj: cnpjDeTeste(), data_fundacao: '2020-02-02', setor: 'Norte', ministerio: 'Teste', cep: '01001000', endereco: 'Rua B', bairro: 'Centro', cidade: 'São Paulo' };
    assert.equal((await call('POST', '/igreja/filial', tokenB, filialData)).status, 403); // Pastor comum não cria filial
    const filial = await call('POST', '/igreja/filial', pmToken, filialData);
    assert.equal(filial.status, 201, JSON.stringify(filial.body));
    const idFilial = filial.body.id_igreja; churchIds.push(idFilial);
    const [[filialRow]] = await db.query('SELECT id_matriz FROM igreja WHERE id_igreja = ?', [idFilial]);
    assert.equal(filialRow.id_matriz, a);
    const [[filialSaldo]] = await db.query('SELECT COUNT(*) AS total FROM saldo WHERE id_igreja = ?', [idFilial]);
    assert.equal(filialSaldo.total, 1);
    const listed = await call('GET', '/igreja/filiais', pmToken);
    assert.ok(listed.body.some(row => row.id_igreja === idFilial && row.total_pastores === 0));
    // Das pessoas da filial a matriz só recebe os totais.
    const [naFilial] = await db.query("INSERT INTO membro(cod_membro,nome,birth,novo_convertido,id_igreja) VALUES ('mf','Membro da Filial','2000-01-01','Sim',?)", [idFilial]);
    const comTotais = await call('GET', '/igreja/filiais', pmToken);
    const linhaFilial = comTotais.body.find(row => row.id_igreja === idFilial);
    assert.deepEqual([linhaFilial.total_membros, linhaFilial.total_ceifeiros, linhaFilial.total_departamentos], [1, 0, 0]);
    assert.ok(!JSON.stringify(comTotais.body).includes('Membro da Filial'));
    for (const path of [`/membro/matriz/${idFilial}`, `/cadastro/matriz/${idFilial}`, `/departamento/matriz/${idFilial}`, `/membro/${naFilial.insertId}`]) assert.equal((await call('GET', path, pmToken)).status, 403, path);
    assert.equal((await call('PUT', '/mover/membro', pmToken, { id_membro: naFilial.insertId, nova_igreja_id: a })).status, 403);
    // Relatório da rede: totais por igreja, sem lançamento nem nome de pessoa.
    await db.query('UPDATE membro SET criado_em = ? WHERE id_membro = ?', ['2026-02-01 01:30:00', naFilial.insertId]); // 31/01 em Brasília
    const [visFilial] = await db.query("INSERT INTO visitante(nome,data_visita,id_igreja,etapa) VALUES ('Visitante da Filial','2026-01-10',?,'volt')", [idFilial]);
    for (const [tipo, categoria, valor, data, membro] of [['Entrada', 'Dízimo', '100.10', '2026-01-05', naFilial.insertId], ['Entrada', 'Dízimo', '50.05', '2026-02-05', null], ['Saída', 'Eventos', '30.00', '2026-02-06', null], ['Entrada', 'Dízimo', '7.00', '2025-12-31', null]]) {
      await db.query("INSERT INTO financas(tipo,categoria,valor,descricao,data,id_membro,id_igreja) VALUES (?,?,?,'Descrição da Filial',?,?,?)", [tipo, categoria, valor, data, membro, idFilial]);
    }
    const rede = await call('GET', '/rede/relatorio/2026-01-01/2026-02-28', pmToken);
    assert.equal(rede.status, 200, JSON.stringify(rede.body));
    assert.deepEqual(rede.body.igrejas.map(i => [i.id_igreja, i.matriz]), [[a, true], [idFilial, false]]);
    const daFilial = rede.body.igrejas[1];
    assert.deepEqual([daFilial.entradas, daFilial.saidas, daFilial.entradas_antes], ['150.15', '30.00', '7.00']);
    assert.deepEqual(daFilial.meses, [{ mes: '2026-01', entradas: '100.10', saidas: '0.00', visitantes: 1, cadastros: 1 }, { mes: '2026-02', entradas: '50.05', saidas: '30.00', visitantes: 0, cadastros: 0 }]);
    assert.deepEqual([daFilial.membros, daFilial.faixas.jovens, daFilial.visitantes, daFilial.voltaram, daFilial.cadastros], [1, 1, 1, 1, 1]);
    for (const texto of ['Membro da Filial', 'Visitante da Filial', 'Descrição da Filial']) assert.ok(!JSON.stringify(rede.body).includes(texto), texto);
    assert.equal((await call('GET', '/rede/relatorio/2026-02-30/2026-03-01', pmToken)).status, 400);
    assert.equal((await call('GET', '/rede/relatorio/2026-01-01/2026-02-28', tokenB)).status, 403);
    await db.query('DELETE FROM financas WHERE id_igreja = ?', [idFilial]);
    await db.query('DELETE FROM visitante WHERE id_visitante = ?', [visFilial.insertId]);
    await db.query('DELETE FROM membro WHERE id_membro = ?', [naFilial.insertId]);
    const invite1 = await call('POST', '/convite', pmToken, { id_igreja: idFilial });
    assert.equal(invite1.status, 201); assert.ok(invite1.body.token.length >= 40);
    const [[storedInvite]] = await db.query('SELECT token_hash FROM convites WHERE id_igreja = ? LIMIT 1', [idFilial]);
    assert.notEqual(storedInvite.token_hash, invite1.body.token); // só o hash é guardado
    assert.equal((await call('POST', '/convite/validar', null, { token: invite1.body.token })).body.igreja, 'Filial Teste');
    const invite2 = await call('POST', '/convite', pmToken, { id_igreja: idFilial });
    assert.equal((await call('POST', '/convite/validar', null, { token: invite1.body.token })).status, 404); // convite anterior revogado
    assert.equal((await call('POST', '/convite', tokenB, { id_igreja: idFilial })).status, 403); // outra igreja
    const pastorFilial = { cod_membro: 'pf', nome: 'Pastor Filial', email: `pf-${Date.now()}@example.invalid`, birth: '1990-01-01' };
    assert.equal((await call('POST', '/cadastro', null, { ...pastorFilial, senha: 'curta', convite_token: invite2.body.token })).status, 400);
    assert.equal((await call('POST', '/cadastro', null, { ...pastorFilial, senha: 'senha-do-pastor-123', convite_token: invite2.body.token })).status, 201);
    const [[newPastor]] = await db.query('SELECT cargo, id_igreja FROM user WHERE email = ?', [pastorFilial.email]);
    assert.deepEqual({ ...newPastor }, { cargo: 'Pastor', id_igreja: idFilial });
    assert.equal((await call('POST', '/login', null, { email: pastorFilial.email, senha: 'senha-do-pastor-123' })).status, 200);
    assert.equal((await call('POST', '/cadastro', null, { ...pastorFilial, email: 'outro@example.invalid', senha: 'senha-do-pastor-123', convite_token: invite2.body.token })).status, 404); // uso único
    assert.equal((await call('POST', '/convite', pmToken, { id_igreja: idFilial })).status, 409); // filial já tem pastor
    // Recuperação de senha com código de 6 dígitos.
    assert.equal((await call('POST', '/recuperarLogin', null, { email: 'ninguem@example.invalid' })).status, 202);
    assert.equal((await call('POST', '/recuperarLogin', null, { email: pastorFilial.email })).status, 202);
    const [[resetRow]] = await db.query('SELECT r.id_user FROM password_resets r JOIN user u ON u.id_user = r.id_user WHERE u.email = ?', [pastorFilial.email]);
    assert.ok(resetRow, 'o pedido grava um código para a conta');
    const knownCode = () => db.query('UPDATE password_resets SET code_hash = ? WHERE id_user = ?', [hashResetCode(resetRow.id_user, '246810'), resetRow.id_user]);
    await knownCode();
    const confirm = (code, newPassword = 'senha-recuperada-123') => call('POST', '/recuperarLogin/confirm', null, { email: pastorFilial.email, code, newPassword });
    assert.equal((await confirm('246810', 'curta')).status, 400);
    assert.equal((await confirm('24681')).status, 400);
    for (let i = 0; i < 5; i += 1) assert.equal((await confirm('000000')).status, 400);
    assert.equal((await confirm('246810')).status, 400, 'após 5 erros o código fica bloqueado');
    assert.equal((await call('POST', '/recuperarLogin', null, { email: pastorFilial.email })).status, 202);
    await knownCode();
    assert.equal((await confirm('246810')).status, 400, 'pedir outro código não devolve as tentativas');
    await db.query('UPDATE password_resets SET tentativas = 0, expira_em = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id_user = ?', [resetRow.id_user]);
    assert.equal((await confirm('246810')).status, 400, 'código expirado');
    await db.query('UPDATE password_resets SET expira_em = UTC_TIMESTAMP() + INTERVAL 15 MINUTE WHERE id_user = ?', [resetRow.id_user]);
    assert.equal((await confirm('246810')).status, 200);
    assert.equal((await confirm('246810')).status, 400, 'uso único');
    assert.equal((await call('POST', '/login', null, { email: pastorFilial.email, senha: 'senha-do-pastor-123' })).status, 401);
    assert.equal((await call('POST', '/login', null, { email: pastorFilial.email, senha: 'senha-recuperada-123' })).status, 200);
    // Sem outro pastor a exclusão é bloqueada; com um segundo pastor ela é permitida.
    assert.equal((await call('DELETE', `/cadastro/${userIds[1].id}`, tokenB)).status, 409);
    await db.query('INSERT INTO user(cod_membro,nome,email,senha,birth,cargo,id_igreja) VALUES (?,?,?,?,?,?,?)', ['test-B2', 'Pastor B2', `security-${Date.now()}-B2@example.invalid`, await hashPassword('senha-de-teste-123'), '2000-01-01', 'Pastor', b]);
    assert.equal((await call('DELETE', `/cadastro/${userIds[1].id}`, tokenB)).status, 200);
    const [[removed]] = await db.query('SELECT COUNT(*) AS total FROM user WHERE id_user = ?', [userIds[1].id]);
    assert.equal(removed.total, 0);
    const [[retained]] = await db.query('SELECT id_user FROM bug_reports WHERE id_report = ?', [report.insertId]);
    assert.equal(retained.id_user, null);
    await db.query('DELETE FROM bug_reports WHERE id_report = ?', [report.insertId]);
  } finally {
    for (const churchId of churchIds) {
      await db.query('DELETE FROM membro WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM departamentos WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM financas WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM pedidos WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM saldo WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM convites WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM bug_reports WHERE id_user IN (SELECT id_user FROM user WHERE id_igreja = ?)', [churchId]);
      await db.query('DELETE FROM user WHERE id_igreja = ?', [churchId]);
      await db.query('DELETE FROM igreja WHERE id_igreja = ?', [churchId]);
    }
    await db.end(); await applicationDatabase.close(); await new Promise(resolve => server.close(resolve));
  }
});
