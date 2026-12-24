import banco from '../repository/connection.js';

// Acompanhamento de visitantes (canvas: Visitantes): da primeira visita até virar membro.
// Etapas: prim (primeira visita) → cont (contato feito) → volt (voltou) → memb (virou membro).

export class AcompanhamentoError extends Error {}

export const TIPOS_CONTATO = Object.freeze(['ligacao', 'whatsapp', 'visita']);
const MAX_NOTA = 500;

export function lerContato(body) {
  const { tipo, nota, voltou } = body ?? {};
  if (!TIPOS_CONTATO.includes(tipo)) throw new AcompanhamentoError('Escolha como foi o contato.');
  if (nota != null && typeof nota !== 'string') throw new AcompanhamentoError('Anotação inválida.');
  const texto = (nota ?? '').trim();
  if (texto.length > MAX_NOTA) throw new AcompanhamentoError(`A anotação passa de ${MAX_NOTA} caracteres.`);
  if (voltou != null && typeof voltou !== 'boolean') throw new AcompanhamentoError('Informe se o visitante voltou.');
  return { tipo, nota: texto || null, voltou: voltou === true };
}

// Próxima etapa depois de um contato: voltou leva a "Voltou"; o primeiro contato tira de "Primeira visita".
export function etapaDepois(etapa, voltou) {
  if (voltou) return 'volt';
  return etapa === 'prim' ? 'cont' : etapa;
}

const CAMPOS = `v.id_visitante, v.nome, v.celular, v.cristao, v.congregacao, v.data_visita, v.etapa, v.membro_em,
  v.id_membro_criado, m.nome AS convidado_por`;

async function contatosDe(conn, where, valores) {
  const [rows] = await conn.query(`SELECT c.id_contato, c.id_visitante, c.tipo, c.nota, c.data, c.autor
    FROM visitante_contato c JOIN visitante v ON v.id_visitante = c.id_visitante
    WHERE ${where} ORDER BY c.criado_em, c.id_contato`, valores);
  return rows;
}

const juntar = (visitantes, contatos) => visitantes.map(v => ({ ...v, contatos: contatos.filter(c => c.id_visitante === v.id_visitante).map(({ id_visitante, ...c }) => c) }));

export function createAcompanhamento(database = banco) {
  async function listar(id_igreja) {
    const conn = await database.connect();
    try {
      const [visitantes] = await conn.query(`SELECT ${CAMPOS} FROM visitante v LEFT JOIN membro m ON m.id_membro = v.id_membro
        WHERE v.id_igreja = ? ORDER BY v.data_visita DESC, v.id_visitante DESC`, [id_igreja]);
      return juntar(visitantes, await contatosDe(conn, 'v.id_igreja = ?', [id_igreja]));
    } finally { await conn.end(); }
  }

  // Registra o contato (e a volta, se marcada) e avança a etapa. null se o visitante não é da igreja.
  async function registrarContato(user, id_visitante, dados, hoje) {
    const conn = await database.connect();
    try {
      await conn.beginTransaction();
      const [[v]] = await conn.query('SELECT etapa FROM visitante WHERE id_visitante = ? AND id_igreja = ? FOR UPDATE', [id_visitante, user.id_igreja]);
      if (!v) { await conn.rollback(); return null; }
      if (v.etapa === 'memb') throw new AcompanhamentoError('Este visitante já virou membro.');
      const inserir = (tipo, nota) => conn.query(`INSERT INTO visitante_contato (id_visitante, tipo, nota, data, id_user, autor, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`, [id_visitante, tipo, nota, hoje, user.id_user, user.nome ?? null]);
      await inserir(dados.tipo, dados.nota);
      if (dados.voltou) await inserir('voltou', null);
      await conn.query('UPDATE visitante SET etapa = ? WHERE id_visitante = ?', [etapaDepois(v.etapa, dados.voltou), id_visitante]);
      const [[atual]] = await conn.query(`SELECT ${CAMPOS} FROM visitante v LEFT JOIN membro m ON m.id_membro = v.id_membro WHERE v.id_visitante = ?`, [id_visitante]);
      const [registro] = juntar([atual], await contatosDe(conn, 'v.id_visitante = ?', [id_visitante]));
      await conn.commit();
      return registro;
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally { await conn.end(); }
  }

  return { listar, registrarContato };
}

// Dentro da transação do cadastro do membro: liga o visitante ao membro novo e registra no histórico.
export async function virarMembro(conn, { id_visitante, id_igreja, id_membro, id_user, autor, hoje }) {
  const [res] = await conn.query(`UPDATE visitante SET etapa = 'memb', id_membro_criado = ?, membro_em = ?
    WHERE id_visitante = ? AND id_igreja = ? AND etapa <> 'memb'`, [id_membro, hoje, id_visitante, id_igreja]);
  if (res.affectedRows !== 1) throw new AcompanhamentoError('Visitante não encontrado ou já cadastrado como membro.');
  // O cadastro de membro passa pelo verifyJWT, que não traz o nome: sem autor, busca pelo usuário.
  await conn.query(`INSERT INTO visitante_contato (id_visitante, tipo, nota, data, id_user, autor, criado_em)
    VALUES (?, 'membro', NULL, ?, ?, COALESCE(?, (SELECT u.nome FROM user u WHERE u.id_user = ?)), UTC_TIMESTAMP())`, [id_visitante, hoje, id_user, autor ?? null, id_user]);
}

export default createAcompanhamento();
