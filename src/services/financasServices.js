import banco from '../repository/connection.js';
import { validarCategoria } from './categoriasFinancas.js';

export class FinancialValidationError extends Error {}

function cents(value) {
  const text = String(value);
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(text)) throw new FinancialValidationError('Valor financeiro inválido.');
  const [integer, fractional = ''] = text.split('.');
  const result = BigInt(integer) * 100n + BigInt(fractional.padEnd(2, '0') || '0');
  if (result <= 0n) throw new FinancialValidationError('Valor financeiro inválido.');
  return result;
}

const money = value => `${value < 0n ? '-' : ''}${(value < 0n ? -value : value) / 100n}.${String((value < 0n ? -value : value) % 100n).padStart(2, '0')}`;
const signed = (tipo, value) => tipo === 'Entrada' ? value : tipo === 'Saída' ? -value : (() => { throw new FinancialValidationError('Tipo financeiro inválido.'); })();

export function createFinancialLedger(database) {
  async function transaction(action) {
    const conn = await database.connect();
    try {
      await conn.beginTransaction();
      const result = await action(conn);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { await conn.end(); }
  }

  async function lockedBalance(conn, id_igreja) {
    const [rows] = await conn.query('SELECT id_saldo, saldo_atual FROM saldo WHERE id_igreja = ? FOR UPDATE', [id_igreja]);
    if (rows.length !== 1) throw new Error('Saldo da igreja indisponível ou duplicado.');
    return rows[0];
  }

  async function writeBalance(conn, id_saldo, balance) {
    if (balance < -9999999999n || balance > 9999999999n) throw new Error('Saldo fora do limite.');
    const [result] = await conn.query('UPDATE saldo SET saldo_atual = ?, data_atualizacao = CURDATE() WHERE id_saldo = ?', [money(balance), id_saldo]);
    if (result.affectedRows !== 1) throw new Error('Saldo não atualizado.');
  }

  // Contribuinte: só em entradas e só um membro da própria igreja. Saída nunca tem contribuinte.
  async function contributor(conn, tipo, id_membro, id_igreja) {
    if (id_membro == null || id_membro === '' || tipo !== 'Entrada') return null;
    if (!/^[1-9]\d*$/.test(String(id_membro))) throw new FinancialValidationError('Contribuinte inválido.');
    const [[membro]] = await conn.query('SELECT id_igreja FROM membro WHERE id_membro = ?', [id_membro]);
    if (!membro || Number(membro.id_igreja) !== Number(id_igreja)) throw new FinancialValidationError('Contribuinte não encontrado nesta igreja.');
    return Number(id_membro);
  }

  async function createFinancas(tipo, categoria, valor, descricao, data, id_igreja, id_membro = null) {
    const amount = cents(valor);
    const change = signed(tipo, amount);
    validarCategoria(tipo, categoria);
    return transaction(async conn => {
      const saldo = await lockedBalance(conn, id_igreja);
      const membro = await contributor(conn, tipo, id_membro, id_igreja);
      const [result] = await conn.query('INSERT INTO financas (tipo, categoria, valor, descricao, data, id_igreja, id_membro, id_saldo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [tipo, categoria, money(amount), descricao, data, id_igreja, membro, saldo.id_saldo]);
      await writeBalance(conn, saldo.id_saldo, BigInt(String(saldo.saldo_atual).replace('.', '')) + change);
      return result.insertId;
    });
  }

  // id_membro undefined mantém o contribuinte atual (clientes antigos não mandam o campo); null remove.
  async function updateFinancas(id_financas, tipo, categoria, valor, descricao, data, id_igreja, id_membro) {
    const amount = cents(valor);
    const replacement = signed(tipo, amount);
    return transaction(async conn => {
      const saldo = await lockedBalance(conn, id_igreja);
      const [[original]] = await conn.query('SELECT tipo, categoria, valor, id_saldo, id_membro FROM financas WHERE id_financas = ? AND id_igreja = ? FOR UPDATE', [id_financas, id_igreja]);
      if (!original || Number(original.id_saldo) !== Number(saldo.id_saldo)) throw new Error('Lançamento não encontrado na igreja.');
      validarCategoria(tipo, categoria, original);
      const before = signed(original.tipo, cents(original.valor));
      const membro = id_membro === undefined ? (tipo === 'Entrada' ? original.id_membro ?? null : null) : await contributor(conn, tipo, id_membro, id_igreja);
      const [result] = await conn.query('UPDATE financas SET tipo = ?, categoria = ?, valor = ?, descricao = ?, data = ?, id_membro = ? WHERE id_financas = ? AND id_igreja = ?', [tipo, categoria, money(amount), descricao, data, membro, id_financas, id_igreja]);
      if (result.affectedRows !== 1) throw new Error('Lançamento não atualizado.');
      await writeBalance(conn, saldo.id_saldo, BigInt(String(saldo.saldo_atual).replace('.', '')) + replacement - before);
    });
  }

  async function getFinancas(id_igreja) {
    const conn = await database.connect();
    try {
      const [rows] = await conn.query('SELECT f.*, m.nome AS contribuinte FROM financas f LEFT JOIN membro m ON m.id_membro = f.id_membro WHERE f.id_igreja = ?', [id_igreja]);
      return rows;
    } finally { await conn.end(); }
  }

  // Dados do recibo de uma entrada com contribuinte. Nº = ano da entrega / código do lançamento.
  async function getRecibo(id_financas, id_igreja) {
    const conn = await database.connect();
    try {
      const [[row]] = await conn.query(`SELECT f.id_financas, f.tipo, f.categoria, f.valor, f.descricao, DATE_FORMAT(f.data, '%Y-%m-%d') AS data,
          m.nome AS contribuinte, m.numero AS celular, i.nome AS igreja, i.cnpj, i.endereco, i.bairro, i.cidade
        FROM financas f JOIN igreja i ON i.id_igreja = f.id_igreja LEFT JOIN membro m ON m.id_membro = f.id_membro
        WHERE f.id_financas = ? AND f.id_igreja = ?`, [id_financas, id_igreja]);
      if (!row) return null;
      // Nº sequencial por igreja e ano (não expõe o id global, que revela o volume do sistema todo).
      const [[{ seq }]] = await conn.query(`SELECT COUNT(*) AS seq FROM financas
        WHERE id_igreja = ? AND data >= ? AND data < ? AND id_financas <= ?`, [id_igreja, `${row.data.slice(0, 4)}-01-01`, `${Number(row.data.slice(0, 4)) + 1}-01-01`, id_financas]);
      return { ...row, numero: `${row.data.slice(0, 4)}/${String(seq).padStart(4, '0')}` };
    } finally { await conn.end(); }
  }

  // Informe anual: dízimos e ofertas por mês de cada contribuinte no ano, só da própria igreja, com a data do envio.
  // "Ofertas" junta tudo que não é dízimo (ofertas, missões, obras). sem_contribuinte: entradas do ano sem membro.
  async function getInformes(id_igreja, ano) {
    const conn = await database.connect();
    try {
      const [[igreja]] = await conn.query('SELECT nome AS igreja, cnpj, endereco, bairro, cidade FROM igreja WHERE id_igreja = ?', [id_igreja]);
      if (!igreja) return null;
      const periodo = [id_igreja, `${ano}-01-01`, `${ano + 1}-01-01`];
      const [rows] = await conn.query(`SELECT f.id_membro, m.nome, m.cod_membro, m.numero AS celular, f.categoria, f.valor, MONTH(f.data) AS mes
        FROM financas f JOIN membro m ON m.id_membro = f.id_membro
        WHERE f.id_igreja = ? AND f.tipo = 'Entrada' AND f.data >= ? AND f.data < ?
        ORDER BY m.nome, f.id_membro, f.data, f.id_financas`, periodo);
      const [semMembro] = await conn.query(`SELECT valor FROM financas
        WHERE id_igreja = ? AND tipo = 'Entrada' AND data >= ? AND data < ? AND id_membro IS NULL`, periodo);
      const [envios] = await conn.query(`SELECT id_membro, DATE_FORMAT(enviado_em, '%Y-%m-%dT%H:%i:%sZ') AS enviado_em, total
        FROM informe_envio WHERE id_igreja = ? AND ano = ?`, [id_igreja, ano]);
      const enviado = new Map(envios.map(e => [Number(e.id_membro), e]));
      const porMembro = new Map();
      for (const r of rows) {
        let c = porMembro.get(r.id_membro);
        if (!c) {
          c = { id_membro: r.id_membro, nome: r.nome, cod_membro: r.cod_membro, celular: r.celular, total: 0n, quantidade: 0,
            meses: Array.from({ length: 12 }, () => ({ dizimos: 0n, ofertas: 0n })),
            enviado_em: enviado.get(Number(r.id_membro))?.enviado_em ?? null, total_enviado: enviado.get(Number(r.id_membro))?.total ?? null };
          porMembro.set(r.id_membro, c);
        }
        const v = cents(r.valor);
        c.total += v; c.quantidade += 1;
        c.meses[r.mes - 1][r.categoria === 'Dízimo' ? 'dizimos' : 'ofertas'] += v;
      }
      const contribuintes = [...porMembro.values()].map(c => ({
        ...c, total: money(c.total), meses: c.meses.map(m => ({ dizimos: money(m.dizimos), ofertas: money(m.ofertas) })),
      }));
      const sem_contribuinte = money(semMembro.reduce((t, r) => t + cents(r.valor), 0n));
      return { ano, ...igreja, sem_contribuinte, contribuintes };
    } finally { await conn.end(); }
  }

  // Marca o informe do membro como enviado (de novo, se já tinha sido), guardando o total que foi no informe.
  // O total é calculado aqui, não vem do navegador. Sem contribuição no ano, não há informe: devolve null.
  async function marcarInformeEnviado(id_igreja, id_membro, ano) {
    const conn = await database.connect();
    try {
      const [linhas] = await conn.query(`SELECT valor FROM financas
        WHERE id_igreja = ? AND id_membro = ? AND tipo = 'Entrada' AND data >= ? AND data < ?`, [id_igreja, id_membro, `${ano}-01-01`, `${ano + 1}-01-01`]);
      if (!linhas.length) return null;
      const total = money(linhas.reduce((t, r) => t + cents(r.valor), 0n));
      await conn.query(`INSERT INTO informe_envio (id_igreja, id_membro, ano, enviado_em, total) VALUES (?, ?, ?, UTC_TIMESTAMP(), ?)
        ON DUPLICATE KEY UPDATE enviado_em = UTC_TIMESTAMP(), total = VALUES(total)`, [id_igreja, id_membro, ano, total]);
      const [[row]] = await conn.query(`SELECT DATE_FORMAT(enviado_em, '%Y-%m-%dT%H:%i:%sZ') AS enviado_em, total FROM informe_envio
        WHERE id_igreja = ? AND id_membro = ? AND ano = ?`, [id_igreja, id_membro, ano]);
      return { enviado_em: row.enviado_em, total_enviado: row.total };
    } finally { await conn.end(); }
  }

  async function getSaldo(id_igreja) {
    const conn = await database.connect();
    try {
      const [rows] = await conn.query('SELECT saldo_atual FROM saldo WHERE id_igreja = ?', [id_igreja]);
      if (rows.length !== 1) throw new Error('Saldo da igreja indisponível ou duplicado.');
      return rows[0].saldo_atual;
    } finally { await conn.end(); }
  }

  return { createFinancas, updateFinancas, getFinancas, getSaldo, getRecibo, getInformes, marcarInformeEnviado };
}

export default createFinancialLedger(banco);
