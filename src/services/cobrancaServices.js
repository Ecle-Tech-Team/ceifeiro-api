// Cobrança da assinatura pelo Asaas: contratar (checkout), cancelar, listar faturas, processar os
// avisos (webhooks) e conferir tudo com o Asaas uma vez por dia.
//
// Quem muda status e datas é só o que o Asaas informa (webhook ou conferência). O retorno do
// navegador depois do pagamento nunca ativa nada.
import { limparCnpj } from '../helpers/cnpj.js';
import banco from '../repository/connection.js';
import { createAsaasClient } from './asaas.js';
import { cabe, usoDaRede } from './limitesServices.js';

export class CobrancaError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const FUSO = 'America/Sao_Paulo';
const PAGOS = new Set(['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']);
const ABERTAS = new Set(['PENDING', 'OVERDUE']);

// 'AAAA-MM-DD' de um instante, no horário de Brasília.
export const diaBrasilia = data => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(data);

// Fim do período pago por uma fatura mensal: um mês depois do vencimento, às 23:59:59 de Brasília
// (02:59:59 UTC do dia seguinte). 31/01 vira 28 ou 29/02.
export function fimDoPeriodo(vencimento) {
  const [ano, mes, dia] = String(vencimento).slice(0, 10).split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes, Math.min(dia, ultimoDia), 26, 59, 59));
}

const inicioDoDia = vencimento => new Date(`${String(vencimento).slice(0, 10)}T03:00:00Z`);
const maior = (a, b) => (!a ? b : !b ? a : (a > b ? a : b));
const centavos = valor => Math.round(Number(valor) * 100);
const SEM_PENDENTE = { plano_pendente: null, pendente_valor: null, pendente_desde: null };

// A fatura paga é a do plano escolhido? Mesmo valor e paga depois do pedido de troca (uma fatura
// antiga do mesmo valor não conta). Sem data de pagamento, vale o valor.
function pagouPendente(atual, fato) {
  if (!atual.plano_pendente || fato.valor == null || centavos(fato.valor) !== centavos(atual.pendente_valor)) return false;
  if (!fato.pago_em || !atual.pendente_desde) return true;
  return String(fato.pago_em).slice(0, 10) >= diaBrasilia(new Date(atual.pendente_desde));
}

// Aplica um fato do Asaas à assinatura e devolve só os campos que mudam (ou null).
//   { tipo: 'pago', vencimento, valor, pago_em }  fatura paga; se for a do plano escolhido, ele passa a valer
//   { tipo: 'atraso', vencimento }  fatura vencida sem pagamento
//   { tipo: 'cancelada' }           assinatura removida ou inativada no Asaas
export function aplicarFato(atual, fato, agora = new Date()) {
  const periodo = atual.periodo_fim ? new Date(atual.periodo_fim) : null;
  if (fato.tipo === 'pago') {
    const periodo_fim = maior(periodo, fimDoPeriodo(fato.vencimento));
    const plano = pagouPendente(atual, fato) ? { plano: atual.plano_pendente, ...SEM_PENDENTE } : {};
    // Paga depois de cancelar: estende o acesso, mas continua cancelada.
    if (atual.status === 'cancelada' || atual.status === 'cortesia') return { periodo_fim, ...plano };
    const emDia = periodo_fim > agora;
    return { status: emDia ? 'ativa' : 'atrasada', periodo_fim, atraso_desde: emDia ? null : periodo_fim, ...plano };
  }
  if (fato.tipo === 'atraso') {
    // Só conta atraso de quem já pagou; no teste, o próprio fim do teste já leva ao modo só leitura.
    if (atual.status !== 'ativa' && atual.status !== 'atrasada') return null;
    // Fatura de um período já coberto (paga depois, por exemplo): nada a fazer.
    if (periodo && periodo >= fimDoPeriodo(fato.vencimento)) return null;
    const desde = atual.atraso_desde ? new Date(atual.atraso_desde) : inicioDoDia(fato.vencimento);
    return { status: 'atrasada', atraso_desde: desde };
  }
  if (fato.tipo === 'cancelada') {
    if (atual.status === 'teste' || atual.status === 'cortesia') return { provedor_assinatura: null, ...SEM_PENDENTE };
    return { status: 'cancelada', provedor_assinatura: null, ...SEM_PENDENTE };
  }
  return null;
}

// Fatura do Asaas paga -> fato. originalValue é o valor sem juros e multa de atraso.
const fatoPago = c => ({ tipo: 'pago', vencimento: c.dueDate, valor: c.originalValue ?? c.value ?? null, pago_em: c.confirmedDate ?? c.paymentDate ?? c.clientPaymentDate ?? null });

// Evento do webhook -> fato. Eventos que não mudam o acesso devolvem null.
export function fatoDoEvento(evento) {
  const pagamento = evento?.payment;
  switch (evento?.event) {
    case 'PAYMENT_CONFIRMED':
    case 'PAYMENT_RECEIVED':
      return pagamento?.dueDate ? fatoPago(pagamento) : null;
    case 'PAYMENT_OVERDUE':
      return pagamento?.dueDate ? { tipo: 'atraso', vencimento: pagamento.dueDate } : null;
    case 'SUBSCRIPTION_DELETED':
    case 'SUBSCRIPTION_INACTIVATED':
      return { tipo: 'cancelada' };
    default:
      return null;
  }
}

// Por que o plano não comporta a igreja, em uma frase.
function foraDoPlano(plano, uso) {
  const partes = [];
  if (plano.max_filiais !== null && uso.filiais > Number(plano.max_filiais)) {
    partes.push(Number(plano.max_filiais) === 0 ? `é para uma igreja só, e a sua tem ${uso.filiais} ${uso.filiais === 1 ? 'filial' : 'filiais'}` : `permite até ${plano.max_filiais} filiais, e a sua igreja tem ${uso.filiais}`);
  }
  if (plano.max_membros !== null && uso.membros > Number(plano.max_membros)) partes.push(`vai até ${plano.max_membros} membros, e a rede tem ${uso.membros}`);
  return `O plano ${plano.nome} ${partes.join('; e ')}. Escolha um plano maior.`;
}

const idDaIgreja = referencia => { const m = /^igreja-(\d+)$/.exec(String(referencia ?? '')); return m ? Number(m[1]) : null; };

export function createCobrancaService({ database = banco, asaas = createAsaasClient(), agora = () => new Date() } = {}) {
  async function transacao(acao) {
    const conn = await database.connect();
    try {
      await conn.beginTransaction();
      const resultado = await acao(conn);
      await conn.commit();
      return resultado;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { await conn.end(); }
  }

  async function gravar(conn, id_igreja, mudancas) {
    const campos = Object.keys(mudancas ?? {});
    if (!campos.length) return;
    await conn.query(`UPDATE assinaturas SET ${campos.map(c => `${c} = ?`).join(', ')} WHERE id_igreja = ?`, [...campos.map(c => mudancas[c]), id_igreja]);
  }

  // A assinatura da matriz do usuário, travada até o fim da transação.
  async function travarAssinatura(conn, id_igreja) {
    const [[linha]] = await conn.query(
      `SELECT a.*, i.nome, i.cnpj FROM assinaturas a JOIN igreja i ON i.id_igreja = a.id_igreja
       WHERE a.id_igreja = ? FOR UPDATE`, [id_igreja]);
    if (!linha) throw new CobrancaError('Esta igreja não tem assinatura.', 404);
    return linha;
  }

  async function faturaAberta(id_assinatura) {
    const lista = await asaas.cobrancasDaAssinatura(id_assinatura);
    const abertas = (lista?.data ?? []).filter(c => ABERTAS.has(c.status)).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    return abertas[0]?.invoiceUrl ?? null;
  }

  // Contrata ou troca de plano. O plano escolhido só passa a valer quando a fatura com o novo valor
  // for paga (até lá fica em plano_pendente). Devolve { url, acao }: url é a fatura em aberto (Pix,
  // boleto ou cartão no Asaas); acao é 'contratada', 'troca' ou 'mantida' (desistiu da troca).
  async function checkout(user, codigoPlano) {
    if (!asaas.configurado) throw new CobrancaError('O pagamento online ainda não está configurado.', 503);
    const [[plano]] = await (async () => {
      const conn = await database.connect();
      try { return await conn.query('SELECT codigo, nome, preco_mensal, max_filiais, max_membros FROM planos WHERE codigo = ? AND ativo = 1', [String(codigoPlano ?? '')]); }
      finally { await conn.end(); }
    })();
    if (!plano) throw new CobrancaError('Plano inválido.');

    // Cliente no Asaas: criado antes de travar a assinatura e gravado na hora, para uma nova
    // tentativa reaproveitar o mesmo cliente se algo falhar depois.
    const conn0 = await database.connect();
    let base;
    try { [[base]] = await conn0.query('SELECT a.id_igreja, a.status, a.provedor_cliente, i.nome, i.cnpj FROM assinaturas a JOIN igreja i ON i.id_igreja = a.id_igreja WHERE a.id_igreja = ?', [user.id_igreja]); }
    finally { await conn0.end(); }
    if (!base) throw new CobrancaError('Esta igreja não tem assinatura.', 404);
    if (base.status === 'cortesia') throw new CobrancaError('Sua igreja tem cortesia: não há o que pagar.', 409);
    if (!base.provedor_cliente) {
      const criado = await asaas.criarCliente({
        name: base.nome,
        cpfCnpj: limparCnpj(base.cnpj),
        email: user.email,
        externalReference: `igreja-${base.id_igreja}`,
      });
      const conn1 = await database.connect();
      try { await conn1.query('UPDATE assinaturas SET provedor = ?, provedor_cliente = ? WHERE id_igreja = ? AND provedor_cliente IS NULL', ['asaas', criado.id, base.id_igreja]); }
      finally { await conn1.end(); }
    }

    return transacao(async conn => {
      const atual = await travarAssinatura(conn, user.id_igreja);
      if (atual.status === 'cortesia') throw new CobrancaError('Sua igreja tem cortesia: não há o que pagar.', 409);
      const valor = Number(plano.preco_mensal);
      const descricao = `Ceifeiro: plano ${plano.nome}`;

      // Um plano menor que o tamanho atual da igreja não pode ser escolhido (manter o que já paga, sim).
      if (plano.codigo !== atual.plano) {
        const uso = await usoDaRede(conn, atual.id_igreja);
        if (!cabe(plano, uso)) throw new CobrancaError(foraDoPlano(plano, uso), 409);
      }

      if (atual.provedor_assinatura) {
        // Voltou para o plano que já paga: desfaz a troca e a fatura em aberto volta ao valor dele.
        if (atual.plano === plano.codigo) {
          if (atual.plano_pendente) {
            await asaas.atualizarAssinatura(atual.provedor_assinatura, { value: valor, description: descricao, updatePendingPayments: true });
            await gravar(conn, atual.id_igreja, SEM_PENDENTE);
          }
          return { url: null, acao: 'mantida' };
        }
        // Troca: o novo valor vale para a fatura em aberto e as próximas; o plano, só depois de pagar.
        if (atual.plano_pendente !== plano.codigo) {
          await asaas.atualizarAssinatura(atual.provedor_assinatura, { value: valor, description: descricao, updatePendingPayments: true });
          await gravar(conn, atual.id_igreja, { plano_pendente: plano.codigo, pendente_valor: plano.preco_mensal, pendente_desde: agora() });
        }
        return { url: await faturaAberta(atual.provedor_assinatura), acao: 'troca' };
      }

      const cliente = atual.provedor_cliente;
      if (!cliente) throw new CobrancaError('Não foi possível registrar a igreja no sistema de pagamento. Tente de novo.', 409);

      // Primeira cobrança: no fim do teste (ou do período já pago), ou hoje se já passou.
      const hoje = diaBrasilia(agora());
      const inicio = [hoje, atual.status === 'teste' && atual.teste_fim ? diaBrasilia(new Date(atual.teste_fim)) : null, atual.periodo_fim ? diaBrasilia(new Date(atual.periodo_fim)) : null]
        .filter(Boolean).sort().at(-1);
      const assinatura = await asaas.criarAssinatura({
        customer: cliente,
        billingType: 'UNDEFINED', // a igreja escolhe Pix, boleto ou cartão na fatura
        value: valor,
        nextDueDate: inicio,
        cycle: 'MONTHLY',
        description: descricao,
        externalReference: `igreja-${atual.id_igreja}`,
      });
      // Voltou depois de cancelar: deixa de ser "cancelada"; o período já pago continua valendo.
      const reativada = atual.status === 'cancelada' ? { status: 'ativa' } : {};
      const escolha = atual.plano === plano.codigo ? SEM_PENDENTE : { plano_pendente: plano.codigo, pendente_valor: plano.preco_mensal, pendente_desde: agora() };
      await gravar(conn, atual.id_igreja, { provedor: 'asaas', provedor_cliente: cliente, provedor_assinatura: assinatura.id, ...escolha, ...reativada });
      return { url: (await faturaAberta(assinatura.id)) ?? assinatura.paymentLink ?? null, acao: 'contratada' };
    });
  }

  async function cancelar(user) {
    return transacao(async conn => {
      const atual = await travarAssinatura(conn, user.id_igreja);
      if (!atual.provedor_assinatura) throw new CobrancaError('Não há assinatura paga para cancelar.', 409);
      try { await asaas.removerAssinatura(atual.provedor_assinatura); }
      catch (error) { if (error.status !== 404) throw error; } // já removida no Asaas
      const mudancas = aplicarFato(atual, { tipo: 'cancelada' }, agora());
      await gravar(conn, atual.id_igreja, mudancas);
      return { status: mudancas.status ?? atual.status };
    });
  }

  async function faturas(user) {
    const conn = await database.connect();
    let atual;
    try { [[atual]] = await conn.query('SELECT provedor_assinatura FROM assinaturas WHERE id_igreja = ?', [user.id_igreja]); }
    finally { await conn.end(); }
    if (!atual?.provedor_assinatura || !asaas.configurado) return [];
    const lista = await asaas.cobrancasDaAssinatura(atual.provedor_assinatura);
    return (lista?.data ?? [])
      .map(c => ({ id: c.id, valor: String(c.value), vencimento: c.dueDate, status: c.status, pago_em: c.paymentDate ?? null, url: c.invoiceUrl ?? null }))
      .sort((a, b) => String(b.vencimento).localeCompare(String(a.vencimento)));
  }

  // Webhook. Devolve 'processado', 'duplicado' ou 'ignorado'. Um erro aqui faz o Asaas reenviar.
  async function processarEvento(evento) {
    if (!evento?.id || !evento?.event) return 'ignorado';
    const fato = fatoDoEvento(evento);
    const idAssinatura = evento.payment?.subscription ?? evento.subscription?.id ?? null;
    const referencia = evento.payment?.externalReference ?? evento.subscription?.externalReference;
    return transacao(async conn => {
      const [linhas] = idAssinatura
        ? await conn.query('SELECT * FROM assinaturas WHERE provedor_assinatura = ? FOR UPDATE', [idAssinatura])
        : [[]];
      let atual = linhas[0];
      // Cancelamento já tratado aqui (provedor_assinatura foi limpo): acha a igreja pela referência.
      if (!atual && fato?.tipo === 'cancelada' && idDaIgreja(referencia)) {
        [[atual]] = await conn.query('SELECT * FROM assinaturas WHERE id_igreja = ? FOR UPDATE', [idDaIgreja(referencia)]);
        if (atual && atual.provedor_assinatura && atual.provedor_assinatura !== idAssinatura) atual = undefined; // já tem outra assinatura
      }
      const [registro] = await conn.query(
        'INSERT IGNORE INTO assinatura_eventos (id_evento, provedor, evento, id_igreja, referencia) VALUES (?, ?, ?, ?, ?)',
        [String(evento.id).slice(0, 120), 'asaas', String(evento.event).slice(0, 60), atual?.id_igreja ?? null, String(evento.payment?.id ?? idAssinatura ?? '').slice(0, 64) || null]);
      if (registro.affectedRows === 0) return 'duplicado';
      if (!atual || !fato) return 'ignorado';
      await gravar(conn, atual.id_igreja, aplicarFato(atual, fato, agora()));
      return 'processado';
    });
  }

  // Conferência com o Asaas: aplica todas as faturas e o estado da assinatura, para o caso de
  // algum webhook ter se perdido. Devolve quantas assinaturas mudaram.
  async function conferir({ log = console.log } = {}) {
    if (!asaas.configurado) return 0;
    const conn = await database.connect();
    let linhas;
    try { [linhas] = await conn.query("SELECT id_igreja FROM assinaturas WHERE provedor = 'asaas' AND provedor_assinatura IS NOT NULL"); }
    finally { await conn.end(); }
    let mudaram = 0;
    for (const { id_igreja } of linhas) {
      try {
        const mudou = await transacao(async conn2 => {
          const [[atual]] = await conn2.query('SELECT * FROM assinaturas WHERE id_igreja = ? FOR UPDATE', [id_igreja]);
          if (!atual?.provedor_assinatura) return false;
          const remota = await asaas.buscarAssinatura(atual.provedor_assinatura);
          const cobrancas = (await asaas.cobrancasDaAssinatura(atual.provedor_assinatura))?.data ?? [];
          let estado = { ...atual };
          const fatos = [
            ...cobrancas.filter(c => PAGOS.has(c.status)).map(fatoPago),
            ...cobrancas.filter(c => c.status === 'OVERDUE').map(c => ({ tipo: 'atraso', vencimento: c.dueDate })),
          ].sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)) || (a.tipo === 'pago' ? -1 : 1));
          if (remota?.deleted || remota?.status === 'INACTIVE') fatos.push({ tipo: 'cancelada' });
          for (const fato of fatos) estado = { ...estado, ...(aplicarFato(estado, fato, agora()) ?? {}) };
          const mudancas = Object.fromEntries(['status', 'periodo_fim', 'atraso_desde', 'provedor_assinatura', 'plano', 'plano_pendente', 'pendente_valor', 'pendente_desde']
            .filter(c => String(estado[c] ?? '') !== String(atual[c] ?? '') && !(estado[c] instanceof Date && atual[c] instanceof Date && estado[c].getTime() === atual[c].getTime()))
            .map(c => [c, estado[c]]));
          if (!Object.keys(mudancas).length) return false;
          await gravar(conn2, id_igreja, mudancas);
          return true;
        });
        if (mudou) { mudaram++; log(`Assinatura da igreja ${id_igreja} atualizada pela conferência com o Asaas.`); }
      } catch (error) {
        log(`Falha ao conferir a assinatura da igreja ${id_igreja}: ${error.message}`);
      }
    }
    return mudaram;
  }

  return { checkout, cancelar, faturas, processarEvento, conferir };
}

export default createCobrancaService();
