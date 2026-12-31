import banco from '../repository/connection.js';
import { createAuditoria } from './auditoriaServices.js';
import { verifyPassword } from '../helpers/password.js';

// Tudo o que a igreja guarda no Ceifeiro (os termos prometem: "a igreja pode exportar seus dados antes
// de encerrar a conta"). Cada consulta usa só a igreja da sessão (:igreja) e escolhe as colunas uma a
// uma: senha, token e código de convite nunca saem.
// Tabela nova com dado da igreja entra aqui; test/exportacao.test.js falha se ela ficar esquecida.
export const CONSULTAS = Object.freeze({
  usuarios: 'SELECT nome, email, cod_membro, birth, cargo FROM user WHERE id_igreja = :igreja ORDER BY nome, id_user',
  membros: `SELECT m.nome, m.numero, m.birth, d.nome AS departamento, m.novo_convertido, m.cod_membro, m.vinculo, m.batismo, m.cargo, m.consagrado_em,
      m.situacao, m.situacao_em, m.responsavel,
      m.consentimento_em, m.consentimento_forma, m.criado_em, a.celular AS app_celular, a.criado_em AS app_desde, a.ultimo_acesso AS app_ultimo_acesso
    FROM membro m LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento LEFT JOIN membro_acesso a ON a.id_membro = m.id_membro
    WHERE m.id_igreja = :igreja ORDER BY m.nome, m.id_membro`,
  departamentos: `SELECT d.nome, d.tipo, d.birth, d.data_congresso, r.nome AS regente,
      (SELECT COUNT(*) FROM membro m WHERE m.id_departamento = d.id_departamento) AS membros
    FROM departamentos d LEFT JOIN departamento_regente dr ON dr.id_departamento = d.id_departamento AND dr.id_igreja = d.id_igreja
    LEFT JOIN membro r ON r.id_membro = dr.id_membro
    WHERE d.id_igreja = :igreja ORDER BY d.nome, d.id_departamento`,
  visitantes: `SELECT v.nome, v.celular, v.cristao, v.data_visita, v.congregacao, v.ministerio, m.nome AS convidado_por, v.etapa, v.membro_em,
      v.consentimento_em, v.consentimento_forma
    FROM visitante v LEFT JOIN membro m ON m.id_membro = v.id_membro WHERE v.id_igreja = :igreja ORDER BY v.data_visita, v.id_visitante`,
  visitante_contatos: `SELECT v.nome AS visitante, c.data, c.tipo, c.nota, c.autor
    FROM visitante_contato c JOIN visitante v ON v.id_visitante = c.id_visitante WHERE v.id_igreja = :igreja ORDER BY c.data, c.id_contato`,
  financas: `SELECT f.data, f.tipo, f.categoria, f.descricao, m.nome AS contribuinte, f.valor
    FROM financas f LEFT JOIN membro m ON m.id_membro = f.id_membro WHERE f.id_igreja = :igreja ORDER BY f.data, f.id_financas`,
  orcamento: 'SELECT ano, tipo, categoria, valor FROM orcamento WHERE id_igreja = :igreja ORDER BY ano, tipo, categoria',
  informes_enviados: `SELECT i.ano, m.nome AS membro, i.total, i.enviado_em
    FROM informe_envio i JOIN membro m ON m.id_membro = i.id_membro WHERE i.id_igreja = :igreja ORDER BY i.ano, m.nome`,
  informes_pedidos: `SELECT i.ano, m.nome AS membro, i.criado_em
    FROM informe_pedido i JOIN membro m ON m.id_membro = i.id_membro WHERE m.id_igreja = :igreja ORDER BY i.ano, m.nome`,
  cartas: `SELECT c.ano, c.numero, c.tipo, m.nome AS membro, c.destino, c.observacao, c.emitida_em, c.validade, c.emitida_por
    FROM carta c JOIN membro m ON m.id_membro = c.id_membro WHERE c.id_igreja = :igreja ORDER BY c.ano, c.numero`,
  eventos: `SELECT nome, data_inicio, horario_inicio, data_fim, horario_fim, local, is_global
    FROM eventos WHERE id_igreja = :igreja ORDER BY data_inicio, horario_inicio, id_evento`,
  avisos: 'SELECT titulo, conteudo, data_criacao, is_global FROM avisos WHERE id_igreja = :igreja ORDER BY data_criacao, id_aviso',
  escalas: `SELECT e.data, e.hora, e.titulo, i.funcao, m.nome AS membro, i.status, i.motivo
    FROM escala e LEFT JOIN escala_item i ON i.id_escala = e.id_escala LEFT JOIN membro m ON m.id_membro = i.id_membro
    WHERE e.id_igreja = :igreja ORDER BY e.data, e.hora, e.id_escala, i.id_item`,
  // Visitas dos dois lados: as que a igreja faz e as que recebe.
  visitas: `SELECT v.data, v.hora, IF(v.id_origem = :igreja, 'vai', 'vem') AS sentido, IF(v.id_origem = :igreja, d.nome, o.nome) AS outra, v.dep_nome,
      v.ocasiao, l.nome AS lider, v.transporte, v.saida, v.status, v.sug_data, v.sug_hora, v.mensagem,
      (SELECT COUNT(*) FROM visita_participante p WHERE p.id_visita = v.id_visita AND p.status = 'vai') AS vao
    FROM visita v JOIN igreja o ON o.id_igreja = v.id_origem JOIN igreja d ON d.id_igreja = v.id_destino LEFT JOIN membro l ON l.id_membro = v.id_lider
    WHERE v.id_origem = :igreja OR v.id_destino = :igreja ORDER BY v.data, v.hora, v.id_visita`,
  // Quem recebe a visita só sabe quantos vêm, não quem (como na tela Congregar).
  visita_participantes: `SELECT v.data, d.nome AS destino, v.ocasiao, m.nome AS membro, p.status
    FROM visita_participante p JOIN visita v ON v.id_visita = p.id_visita JOIN igreja d ON d.id_igreja = v.id_destino JOIN membro m ON m.id_membro = p.id_membro
    WHERE v.id_origem = :igreja ORDER BY v.data, v.id_visita, m.nome`,
  estoque: `SELECT cod_produto, nome_produto, categoria, quantidade, validade, preco_unitario
    FROM estoque WHERE id_igreja = :igreja ORDER BY categoria, nome_produto, id_produto`,
  pedidos: `SELECT data_pedido, nome_produto, categoria_produto, quantidade, status_pedido, data_entrega, motivo_recusa
    FROM pedidos WHERE id_igreja = :igreja ORDER BY data_pedido, id_pedido`,
  grupo_agenda: `SELECT g.data, g.hora, d.nome AS grupo, g.tipo, g.titulo, g.local, g.descricao,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT('ordem', h.ordem, 'hinario', h.hinario, 'numero', h.numero)) FROM grupo_evento_hino h WHERE h.id_gevento = g.id_gevento) AS hinos
    FROM grupo_evento g JOIN departamentos d ON d.id_departamento = g.id_departamento WHERE g.id_igreja = :igreja ORDER BY g.data, g.hora, g.id_gevento`,
  grupo_presencas: `SELECT g.data, d.nome AS grupo, g.titulo, m.nome AS membro, p.status
    FROM grupo_presenca p JOIN grupo_evento g ON g.id_gevento = p.id_gevento JOIN departamentos d ON d.id_departamento = g.id_departamento
    JOIN membro m ON m.id_membro = p.id_membro WHERE g.id_igreja = :igreja ORDER BY g.data, g.id_gevento, m.nome`,
  grupo_hinos: `SELECT d.nome AS grupo, h.hinario, h.numero, h.categoria, h.tom, h.bpm, h.compasso, h.nota, h.partes
    FROM grupo_hino h JOIN departamentos d ON d.id_departamento = h.id_departamento WHERE h.id_igreja = :igreja ORDER BY d.nome, h.hinario, h.numero`,
  app_pedidos: `SELECT nome, nascimento, celular, tipo, status, criado_em, decidido_em
    FROM app_pedido WHERE id_igreja = :igreja ORDER BY criado_em, id_pedido`,
});

const IGREJA = `SELECT i.nome, i.cnpj, i.data_fundacao, i.setor, i.ministerio, i.cep, i.endereco, i.bairro, i.cidade, m.nome AS matriz,
    i.termos_versao, i.termos_aceitos_em, s.saldo_atual
  FROM igreja i LEFT JOIN igreja m ON m.id_igreja = i.id_matriz LEFT JOIN saldo s ON s.id_igreja = i.id_igreja WHERE i.id_igreja = :igreja`;

export function createExportacao(database = banco) {
  const auditoria = createAuditoria(database);

  // O arquivo leva todos os membros e as contribuições: além da sessão aberta, pede a senha de novo.
  async function confirmarSenha(id_user, senha) {
    const conn = await database.connect();
    try {
      const [[user]] = await conn.query('SELECT senha FROM user WHERE id_user = ?', [id_user]);
      return await verifyPassword(senha, user?.senha);
    } finally { await conn.end(); }
  }

  async function exportar(id_igreja) {
    const conn = await database.connect();
    const ler = async sql => (await conn.query({ sql, namedPlaceholders: true }, { igreja: id_igreja }))[0];
    const dados = {};
    try {
      // Uma foto só do banco: o que for salvo durante a exportação não aparece pela metade.
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      try {
        [dados.igreja] = await ler(IGREJA);
        if (!dados.igreja) return null;
        for (const [parte, sql] of Object.entries(CONSULTAS)) dados[parte] = await ler(sql);
      } finally { await conn.query('ROLLBACK').catch(() => {}); }
    } finally { await conn.end(); }
    const registros = await auditoria.listar(id_igreja, 1_000_000);
    dados.atividades = registros.reverse().map(({ criado_em, usuario, descricao, detalhe, alvo_id }) => ({ criado_em, usuario, descricao, detalhe, alvo_id }));
    return dados;
  }

  return { confirmarSenha, exportar };
}

export default createExportacao();
