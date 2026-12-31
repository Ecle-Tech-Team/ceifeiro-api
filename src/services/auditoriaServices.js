import banco from '../repository/connection.js';

// Registro de atividades com dados pessoais (LGPD: prestação de contas e segurança).
// O texto não leva dado pessoal: o alvo vai pelo id (membro, lançamento) e o detalhe é curto e técnico.

// Ações que o navegador pode registrar (exportações feitas no próprio navegador).
export const ACOES_DO_NAVEGADOR = Object.freeze(['relatorio.exportar', 'rede.exportar', 'informes.baixar']);

const ACOES = Object.freeze({
  'igreja.exportar': 'Exportou todos os dados da igreja',
  'membro.exportar': 'Exportou os dados de um membro',
  'membro.excluir': 'Excluiu um membro',
  'membro.importar': 'Importou membros por planilha',
  'visitante.excluir': 'Excluiu um visitante',
  'recibo.emitir': 'Gerou um recibo',
  'informe.enviar': 'Enviou um informe pelo WhatsApp',
  'informes.baixar': 'Baixou informes em PDF',
  'relatorio.exportar': 'Exportou o relatório financeiro',
  'rede.exportar': 'Exportou o relatório da rede',
  'carta.emitir': 'Emitiu uma carta',
  'credencial.emitir': 'Gerou uma credencial de obreiro',
  'orcamento.salvar': 'Salvou o orçamento do ano',
  'app.convidar': 'Convidou um membro para o app',
  'app.convidar_lote': 'Convidou membros para o app em lote',
  'app.aprovar': 'Aprovou um pedido de acesso ao app',
  'app.recusar': 'Recusou um pedido de acesso ao app',
  'app.revogar': 'Tirou o acesso de um membro ao app',
});

const textoCurto = valor => (valor == null ? null : String(valor).replace(/[\r\n\t]+/g, ' ').slice(0, 120));

export function createAuditoria(database = banco) {
  // Falha no registro não derruba a ação principal: só avisa no log (sem dado pessoal).
  async function registrar({ id_igreja, id_user = null, acao, alvo_id = null, detalhe = null }) {
    if (!ACOES[acao]) throw new Error(`Ação de auditoria desconhecida: ${acao}`);
    const conn = await database.connect();
    try {
      await conn.query('INSERT INTO auditoria (id_igreja, id_user, acao, alvo_id, detalhe, criado_em) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())',
        [id_igreja, id_user, acao, alvo_id, textoCurto(detalhe)]);
    } catch (error) {
      console.error(`Falha ao registrar auditoria (${acao}):`, error?.code || error?.message);
    } finally { await conn.end(); }
  }

  async function listar(id_igreja, limite = 200) {
    const conn = await database.connect();
    try {
      const [rows] = await conn.query(`SELECT a.id_auditoria, a.acao, a.alvo_id, a.detalhe, DATE_FORMAT(a.criado_em, '%Y-%m-%dT%H:%i:%sZ') AS criado_em, u.nome AS usuario
        FROM auditoria a LEFT JOIN user u ON u.id_user = a.id_user
        WHERE a.id_igreja = ? ORDER BY a.criado_em DESC, a.id_auditoria DESC LIMIT ?`, [id_igreja, limite]);
      return rows.map(r => ({ ...r, descricao: ACOES[r.acao] ?? r.acao }));
    } finally { await conn.end(); }
  }

  return { registrar, listar };
}

export default createAuditoria();
