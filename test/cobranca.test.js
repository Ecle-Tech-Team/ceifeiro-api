import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { aplicarFato, fatoDoEvento, fimDoPeriodo, createCobrancaService } from '../src/services/cobrancaServices.js';
import { asaasConfig, createAsaasClient } from '../src/services/asaas.js';

const agora = new Date('2026-12-10T15:00:00Z');

test('fim do período: um mês depois do vencimento, 23:59:59 de Brasília', () => {
  assert.equal(fimDoPeriodo('2026-12-07').toISOString(), '2027-01-08T02:59:59.000Z');
  assert.equal(fimDoPeriodo('2027-01-31').toISOString(), '2027-03-01T02:59:59.000Z'); // 28/02 23:59:59 BRT
  assert.equal(fimDoPeriodo('2028-01-31').toISOString(), '2028-03-01T02:59:59.000Z'); // 29/02 (bissexto)
});

test('fatura paga ativa e estende o período, sem encurtar', () => {
  const pago = aplicarFato({ status: 'teste', periodo_fim: null }, { tipo: 'pago', vencimento: '2026-12-07' }, agora);
  assert.deepEqual(pago, { status: 'ativa', periodo_fim: fimDoPeriodo('2026-12-07'), atraso_desde: null });
  const antiga = aplicarFato({ status: 'ativa', periodo_fim: fimDoPeriodo('2027-01-07') }, { tipo: 'pago', vencimento: '2026-12-07' }, agora);
  assert.equal(antiga.periodo_fim.toISOString(), fimDoPeriodo('2027-01-07').toISOString());
});

test('fatura velha paga ainda deixa em atraso se o período não chegou a hoje', () => {
  const r = aplicarFato({ status: 'atrasada', periodo_fim: null }, { tipo: 'pago', vencimento: '2026-10-01' }, agora);
  assert.equal(r.status, 'atrasada');
  assert.equal(r.atraso_desde.toISOString(), fimDoPeriodo('2026-10-01').toISOString());
});

test('atraso: só para quem já pagou, e não para período já coberto', () => {
  assert.equal(aplicarFato({ status: 'teste' }, { tipo: 'atraso', vencimento: '2026-12-07' }, agora), null);
  assert.equal(aplicarFato({ status: 'ativa', periodo_fim: fimDoPeriodo('2026-12-07') }, { tipo: 'atraso', vencimento: '2026-12-07' }, agora), null);
  const r = aplicarFato({ status: 'ativa', periodo_fim: fimDoPeriodo('2026-11-07') }, { tipo: 'atraso', vencimento: '2026-12-07' }, agora);
  assert.equal(r.status, 'atrasada');
  assert.equal(r.atraso_desde.toISOString(), '2026-12-07T03:00:00.000Z');
});

test('cancelamento: teste continua teste; paga vira cancelada; sempre solta a assinatura do provedor', () => {
  assert.deepEqual(aplicarFato({ status: 'teste' }, { tipo: 'cancelada' }), { provedor_assinatura: null, plano_pendente: null, pendente_valor: null, pendente_desde: null });
  assert.deepEqual(aplicarFato({ status: 'ativa' }, { tipo: 'cancelada' }), { status: 'cancelada', provedor_assinatura: null, plano_pendente: null, pendente_valor: null, pendente_desde: null });
});

test('eventos do Asaas viram fatos; os demais são ignorados', () => {
  assert.deepEqual(fatoDoEvento({ event: 'PAYMENT_RECEIVED', payment: { dueDate: '2026-12-07', value: 49.9, paymentDate: '2026-12-05' } }), { tipo: 'pago', vencimento: '2026-12-07', valor: 49.9, pago_em: '2026-12-05' });
  assert.deepEqual(fatoDoEvento({ event: 'PAYMENT_CONFIRMED', payment: { dueDate: '2026-12-07', value: 52, originalValue: 49.9 } }), { tipo: 'pago', vencimento: '2026-12-07', valor: 49.9, pago_em: null });
  assert.deepEqual(fatoDoEvento({ event: 'PAYMENT_OVERDUE', payment: { dueDate: '2026-12-07' } }), { tipo: 'atraso', vencimento: '2026-12-07' });
  assert.deepEqual(fatoDoEvento({ event: 'SUBSCRIPTION_DELETED', subscription: { id: 's' } }), { tipo: 'cancelada' });
  assert.equal(fatoDoEvento({ event: 'PAYMENT_CREATED', payment: {} }), null);
});

test('ambiente do Asaas sai do prefixo da chave', () => {
  assert.equal(asaasConfig({}), null);
  assert.equal(asaasConfig({ ASAAS_API_KEY: '$aact_hmlg_x' }).url, 'https://api-sandbox.asaas.com/v3');
  assert.equal(asaasConfig({ ASAAS_API_KEY: '$aact_prod_x' }).url, 'https://api.asaas.com/v3');
});

test('cliente do Asaas manda access_token e User-Agent', async () => {
  let pedido;
  const cliente = createAsaasClient(asaasConfig({ ASAAS_API_KEY: '$aact_hmlg_x' }), async (url, init) => {
    pedido = { url, init };
    return new Response(JSON.stringify({ id: 'cus_1' }), { status: 200 });
  });
  assert.deepEqual(await cliente.criarCliente({ name: 'A' }), { id: 'cus_1' });
  assert.equal(pedido.url, 'https://api-sandbox.asaas.com/v3/customers');
  assert.equal(pedido.init.headers.access_token, '$aact_hmlg_x');
  assert.ok(pedido.init.headers['user-agent']);
  const erro = createAsaasClient(asaasConfig({ ASAAS_API_KEY: '$aact_hmlg_x' }), async () => new Response(JSON.stringify({ errors: [{ description: 'CPF/CNPJ inválido.' }] }), { status: 400 }));
  await assert.rejects(erro.criarCliente({}), /CPF\/CNPJ inválido/);
});

test('troca de plano só vale quando a fatura com o novo valor é paga', () => {
  const pedido = { status: 'ativa', plano: 'crescer', plano_pendente: 'rede', pendente_valor: '199.90', pendente_desde: new Date('2026-11-27T15:00:00Z'), periodo_fim: fimDoPeriodo('2026-12-07') };
  // Fatura antiga do plano atual: estende o período, mas o plano não muda.
  assert.equal(aplicarFato(pedido, { tipo: 'pago', vencimento: '2026-12-07', valor: 99.9, pago_em: '2026-11-28' }, agora).plano, undefined);
  // Mesmo valor, mas paga antes do pedido de troca: não conta.
  assert.equal(aplicarFato(pedido, { tipo: 'pago', vencimento: '2026-11-07', valor: 199.9, pago_em: '2026-11-05' }, agora).plano, undefined);
  // A fatura do novo valor, paga depois do pedido: o plano passa a valer.
  const pago = aplicarFato(pedido, { tipo: 'pago', vencimento: '2027-01-07', valor: 199.9, pago_em: '2026-11-28' }, agora);
  assert.deepEqual([pago.plano, pago.plano_pendente, pago.pendente_valor], ['rede', null, null]);
  // No teste grátis, o plano escolhido vale com a primeira fatura paga.
  assert.equal(aplicarFato({ status: 'teste', plano: null, plano_pendente: 'essencial', pendente_valor: '49.90', pendente_desde: agora }, { tipo: 'pago', vencimento: '2026-12-07', valor: 49.9, pago_em: '2026-12-10' }, agora).plano, 'essencial');
});

// Banco falso: uma assinatura e a tabela de eventos.
const PLANOS = {
  semente: { codigo: 'semente', nome: 'Semeadura', preco_mensal: '29.90', max_filiais: 0, max_membros: 150 },
  essencial: { codigo: 'essencial', nome: 'Lavoura', preco_mensal: '49.90', max_filiais: 3, max_membros: 300 },
  crescer: { codigo: 'crescer', nome: 'Colheita', preco_mensal: '99.90', max_filiais: 10, max_membros: null },
  rede: { codigo: 'rede', nome: 'Seara', preco_mensal: '199.90', max_filiais: null, max_membros: null },
};
function bancoFalso(assinatura) {
  const eventos = new Set();
  const updates = [];
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, end: async () => {},
    query: async (sql, values) => {
      if (sql.startsWith('SELECT * FROM assinaturas WHERE provedor_assinatura')) return [assinatura.provedor_assinatura === values[0] ? [{ ...assinatura }] : []];
      if (sql.startsWith('SELECT * FROM assinaturas WHERE id_igreja') || sql.startsWith('SELECT a.')) return [[{ ...assinatura }]];
      if (sql.startsWith('SELECT codigo, nome, preco_mensal')) return [[PLANOS[values[0]]].filter(Boolean)];
      if (sql.includes('AS filiais')) return [[{ filiais: assinatura.uso?.filiais ?? 0 }]];
      if (sql.includes('AS membros')) return [[{ membros: assinatura.uso?.membros ?? 0 }]];
      if (sql.startsWith('INSERT IGNORE INTO assinatura_eventos')) {
        const novo = !eventos.has(values[0]);
        eventos.add(values[0]);
        return [{ affectedRows: novo ? 1 : 0 }];
      }
      if (sql.startsWith('UPDATE assinaturas')) {
        updates.push([sql, values]);
        const campos = sql.match(/SET (.*) WHERE/)[1].split(', ').map(c => c.split(' = ')[0]);
        campos.forEach((c, i) => { assinatura[c] = values[i]; });
        return [{ affectedRows: 1 }];
      }
      throw new Error(`SQL inesperado: ${sql}`);
    },
  };
  return { database: { connect: async () => conn }, updates, assinatura };
}

test('webhook: pagamento ativa uma vez só, mesmo reenviado', async () => {
  const fake = bancoFalso({ id_igreja: 1, status: 'teste', periodo_fim: null, provedor_assinatura: 'sub_1' });
  const servico = createCobrancaService({ database: fake.database, asaas: { configurado: true }, agora: () => agora });
  const evento = { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', subscription: 'sub_1', dueDate: '2026-12-07' } };
  assert.equal(await servico.processarEvento(evento), 'processado');
  assert.equal(fake.assinatura.status, 'ativa');
  assert.equal(await servico.processarEvento(evento), 'duplicado');
  assert.equal(fake.updates.length, 1);
  assert.equal(await servico.processarEvento({ id: 'evt_2', event: 'PAYMENT_CREATED', payment: { subscription: 'sub_1' } }), 'ignorado');
  assert.equal(await servico.processarEvento({ id: 'evt_3', event: 'PAYMENT_RECEIVED', payment: { subscription: 'sub_outra', dueDate: '2026-12-07' } }), 'ignorado');
});

test('conferência aplica o que o Asaas tem, sem depender do webhook', async () => {
  const fake = bancoFalso({ id_igreja: 1, status: 'teste', periodo_fim: null, atraso_desde: null, provedor_assinatura: 'sub_1' });
  fake.database.connect = (orig => async () => {
    const conn = await orig();
    return { ...conn, query: async (sql, values) => sql.startsWith("SELECT id_igreja FROM assinaturas WHERE provedor = 'asaas'") ? [[{ id_igreja: 1 }]] : conn.query(sql, values) };
  })(fake.database.connect);
  const asaas = {
    configurado: true,
    buscarAssinatura: async () => ({ id: 'sub_1', status: 'ACTIVE', deleted: false }),
    cobrancasDaAssinatura: async () => ({ data: [{ status: 'RECEIVED', dueDate: '2026-12-07' }, { status: 'PENDING', dueDate: '2027-01-07' }] }),
  };
  const servico = createCobrancaService({ database: fake.database, asaas, agora: () => agora });
  assert.equal(await servico.conferir({ log: () => {} }), 1);
  assert.equal(fake.assinatura.status, 'ativa');
  assert.equal(await servico.conferir({ log: () => {} }), 0); // nada mudou na segunda vez
});

test('webhook exige o token do Asaas', async () => {
  process.env.ASAAS_WEBHOOK_TOKEN = 'x'.repeat(40);
  const { default: webhooks } = await import('../src/controllers/webhookController.js');
  const app = express();
  app.use(express.json());
  app.use('/webhooks', webhooks);
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const enviar = token => fetch(`http://127.0.0.1:${server.address().port}/webhooks/asaas`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'asaas-access-token': token } : {}) }, body: '{}',
  }).then(r => r.status);
  try {
    assert.equal(await enviar(), 401);
    assert.equal(await enviar('y'.repeat(40)), 401);
    assert.equal(await enviar('x'.repeat(40)), 200); // corpo vazio: ignorado, mas entregue
  } finally {
    await new Promise(resolve => server.close(resolve));
    delete process.env.ASAAS_WEBHOOK_TOKEN;
  }
});

test('checkout: trocar deixa o plano pendente; voltar ao plano pago desfaz a troca', async () => {
  const fake = bancoFalso({ id_igreja: 1, status: 'ativa', plano: 'crescer', plano_pendente: null, provedor_cliente: 'cus_1', provedor_assinatura: 'sub_1', periodo_fim: fimDoPeriodo('2026-12-07') });
  const valores = [];
  const asaas = {
    configurado: true,
    atualizarAssinatura: async (_id, dados) => { valores.push(dados.value); },
    cobrancasDaAssinatura: async () => ({ data: [{ status: 'PENDING', dueDate: '2026-12-07', invoiceUrl: 'https://fatura' }] }),
  };
  const servico = createCobrancaService({ database: fake.database, asaas, agora: () => agora });
  const user = { id_igreja: 1, email: 'p@x.invalid' };
  assert.deepEqual(await servico.checkout(user, 'rede'), { url: 'https://fatura', acao: 'troca' });
  assert.deepEqual([fake.assinatura.plano, fake.assinatura.plano_pendente, fake.assinatura.pendente_valor], ['crescer', 'rede', '199.90']);
  await servico.checkout(user, 'rede'); // repetir não chama o Asaas de novo
  assert.deepEqual(valores, [199.9]);
  assert.deepEqual(await servico.checkout(user, 'crescer'), { url: null, acao: 'mantida' });
  assert.deepEqual([fake.assinatura.plano, fake.assinatura.plano_pendente], ['crescer', null]);
  assert.deepEqual(valores, [199.9, 99.9]);
});

test('webhook: pagamento da fatura nova aplica o plano escolhido', async () => {
  const fake = bancoFalso({ id_igreja: 1, status: 'ativa', plano: 'crescer', plano_pendente: 'rede', pendente_valor: '199.90', pendente_desde: agora, periodo_fim: fimDoPeriodo('2026-12-07'), provedor_assinatura: 'sub_1' });
  const servico = createCobrancaService({ database: fake.database, asaas: { configurado: true }, agora: () => agora });
  await servico.processarEvento({ id: 'evt_9', event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_9', subscription: 'sub_1', dueDate: '2026-12-07', value: 199.9, confirmedDate: '2026-12-11' } });
  assert.deepEqual([fake.assinatura.plano, fake.assinatura.plano_pendente], ['rede', null]);
});

test('checkout: plano menor que o tamanho da igreja é recusado antes de falar com o Asaas', async () => {
  const fake = bancoFalso({ id_igreja: 1, status: 'ativa', plano: 'crescer', plano_pendente: null, provedor_cliente: 'cus_1', provedor_assinatura: 'sub_1', uso: { filiais: 4, membros: 200 } });
  let chamou = false;
  const asaas = { configurado: true, atualizarAssinatura: async () => { chamou = true; }, cobrancasDaAssinatura: async () => ({ data: [] }) };
  const servico = createCobrancaService({ database: fake.database, asaas, agora: () => agora });
  const user = { id_igreja: 1, email: 'p@x.invalid' };
  await assert.rejects(servico.checkout(user, 'semente'), e => e.status === 409 && /Semeadura é para uma igreja só, e a sua tem 4 filiais/.test(e.message));
  await assert.rejects(servico.checkout(user, 'essencial'), /permite até 3 filiais/);
  assert.equal(chamou, false);
  assert.equal(fake.assinatura.plano_pendente, null);
  assert.equal((await servico.checkout(user, 'rede')).acao, 'troca');
});
