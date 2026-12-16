import banco from '../repository/connection.js';

// Prazos de retenção (LGPD art. 15/16: guardar só enquanto for necessário). Em meses; 0 desliga.
//   RETENCAO_VISITANTES_MESES  visitante sem nova visita há mais tempo é apagado (padrão 24)
//   RETENCAO_BUGS_MESES        relatos de problema (texto livre) (padrão 12)
//   RETENCAO_AUDITORIA_MESES   registro de atividades (padrão 24)
//   RETENCAO_ESCALAS_MESES     escalas e visitas entre igrejas que já passaram (padrão 12)
//   RETENCAO_PEDIDOS_DIAS      pedidos de acesso ao app e convites vencidos, em DIAS (padrão 90)
//   RETENCAO_NOTIFICACOES_MESES avisos do app do membro (padrão 6)
export function prazos(env = process.env) {
  const meses = (nome, padrao) => {
    const v = env[nome];
    if (v === undefined || v === '') return padrao;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 ? n : padrao;
  };
  return {
    visitantes: meses('RETENCAO_VISITANTES_MESES', 24),
    bugs: meses('RETENCAO_BUGS_MESES', 12),
    auditoria: meses('RETENCAO_AUDITORIA_MESES', 24),
    escalas: meses('RETENCAO_ESCALAS_MESES', 12),
    pedidos: meses('RETENCAO_PEDIDOS_DIAS', 90),
    notificacoes: meses('RETENCAO_NOTIFICACOES_MESES', 6),
  };
}

export function createRetencao(database = banco) {
  async function limpar(p = prazos()) {
    const conn = await database.connect();
    const apagados = { visitantes: 0, bugs: 0, auditoria: 0, escalas: 0, pedidos: 0, notificacoes: 0 };
    try {
      if (p.visitantes > 0) [{ affectedRows: apagados.visitantes }] = await conn.query('DELETE FROM visitante WHERE data_visita < DATE_SUB(CURDATE(), INTERVAL ? MONTH)', [p.visitantes]);
      if (p.bugs > 0) [{ affectedRows: apagados.bugs }] = await conn.query('DELETE FROM bug_reports WHERE data_criacao < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MONTH)', [p.bugs]);
      if (p.auditoria > 0) [{ affectedRows: apagados.auditoria }] = await conn.query('DELETE FROM auditoria WHERE criado_em < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MONTH)', [p.auditoria]);
      if (p.escalas > 0) {
        [{ affectedRows: apagados.escalas }] = await conn.query('DELETE FROM escala WHERE data < DATE_SUB(CURDATE(), INTERVAL ? MONTH)', [p.escalas]);
        const [{ affectedRows: visitas }] = await conn.query('DELETE FROM visita WHERE data < DATE_SUB(CURDATE(), INTERVAL ? MONTH)', [p.escalas]);
        apagados.escalas += visitas;
      }
      if (p.pedidos > 0) {
        [{ affectedRows: apagados.pedidos }] = await conn.query('DELETE FROM app_pedido WHERE criado_em < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)', [p.pedidos]);
        await conn.query("DELETE FROM app_convite WHERE status <> 'ativo' AND criado_em < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? DAY)", [p.pedidos]);
      }
      if (p.notificacoes > 0) [{ affectedRows: apagados.notificacoes }] = await conn.query('DELETE FROM app_notificacao WHERE criado_em < DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MONTH)', [p.notificacoes]);
      return apagados;
    } finally { await conn.end(); }
  }
  return { limpar };
}

export default createRetencao();
