// Leitura da assinatura e dos planos. Quem muda o status é só o provedor de pagamento (webhook),
// nunca o navegador.
import banco from '../repository/connection.js';
import { situacao } from '../helpers/assinatura.js';
import { limitesDaMatriz, usoDaRede } from './limitesServices.js';

const iso = value => (value ? new Date(value).toISOString() : null);
// Coluna JSON: o mysql2 já devolve o array; texto (outro driver) é convertido. Sempre { t, breve }.
const lista = valor => {
  let itens = valor;
  if (typeof valor === 'string') { try { itens = JSON.parse(valor); } catch { itens = []; } }
  return Array.isArray(itens) ? itens.filter(i => i?.t).map(i => ({ t: String(i.t), breve: !!i.breve })) : [];
};

export function createAssinaturaService(database) {
  async function query(sql, values) {
    const conn = await database.connect();
    try {
      const [rows] = await conn.query(sql, values);
      return rows;
    } finally { await conn.end(); }
  }

  async function listPlanos() {
    const rows = await query('SELECT codigo, nome, descricao, preco_mensal, max_filiais, max_membros, suporte, recursos FROM planos WHERE ativo = 1 ORDER BY ordem');
    return rows.map(row => ({ ...row, preco_mensal: String(row.preco_mensal), recursos: lista(row.recursos) }));
  }

  // Situação da assinatura que vale para a igreja do usuário (a da matriz, se ele for de uma filial).
  async function resumo(user) {
    const conn = await database.connect();
    let row; let uso = null; let limites = null;
    try {
      [[row]] = await conn.query(
      `SELECT a.id_igreja AS id_matriz, a.status, a.plano, a.provedor_assinatura, a.teste_fim, a.periodo_fim, a.atraso_desde, p.nome AS plano_nome, p.preco_mensal,
              a.plano_pendente, pp.nome AS pendente_nome, a.pendente_valor
       FROM igreja i
       JOIN assinaturas a ON a.id_igreja = COALESCE(i.id_matriz, i.id_igreja)
       LEFT JOIN planos p ON p.codigo = a.plano
       LEFT JOIN planos pp ON pp.codigo = a.plano_pendente
       WHERE i.id_igreja = ?`,
      [user.id_igreja]);
      // Quanto a rede usa e quanto o plano permite (null = sem limite).
      if (row) { uso = await usoDaRede(conn, row.id_matriz); limites = await limitesDaMatriz(conn, row.id_matriz); }
    } finally { await conn.end(); }
    return {
      ...situacao(row),
      // Plano pago (o que vale agora) e o escolhido que passa a valer quando a fatura dele for paga.
      plano: row?.plano ? { codigo: row.plano, nome: row.plano_nome, preco_mensal: String(row.preco_mensal) } : null,
      plano_pendente: row?.plano_pendente ? { codigo: row.plano_pendente, nome: row.pendente_nome, preco_mensal: String(row.pendente_valor) } : null,
      teste_fim: iso(row?.teste_fim),
      periodo_fim: iso(row?.periodo_fim),
      // Já existe assinatura no provedor de pagamento (há faturas e dá para cancelar).
      contratada: !!row?.provedor_assinatura,
      uso,
      limites,
      // Só o Pastor Matriz da própria matriz contrata, troca ou cancela.
      gerencia: !!row && user.cargo === 'Pastor Matriz' && Number(row.id_matriz) === Number(user.id_igreja),
    };
  }

  return { listPlanos, resumo };
}

export default createAssinaturaService(banco);
