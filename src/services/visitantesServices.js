import banco from '../repository/connection.js';
import { noRol } from '../helpers/fichaMembro.js';

async function createVisitante(nome, cristao, data_visita, congregacao, ministerio, convidado_por, id_igreja, consentimento = null, celular = null) {
  const sql = "INSERT INTO visitante(nome, cristao, data_visita, congregacao, ministerio, id_membro, id_igreja, consentimento_em, consentimento_forma, celular) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

  const values = [nome, cristao, data_visita, congregacao, ministerio, convidado_por || null, id_igreja, consentimento?.em ?? null, consentimento?.forma ?? null, celular];

  const conn = await banco.connect();
  try {
  await conn.query(sql, values);


  } finally { await conn.end(); }
};

async function getIgrejas() {
  const sql = "SELECT * FROM igreja";

  const conn = await banco.connect();

  try {
      const [rows] = await conn.query(sql);
      return rows;
  } catch (error) {
      throw error;
  } finally {
      await conn.end();
  }
}

async function selectMembros(id_igreja) {
  // Para o campo "Convidado por", que os ceifeiros também usam: só o nome.
  const sql = `SELECT id_membro, nome, id_igreja FROM membro WHERE id_igreja = ? AND ${noRol()}`

  const conn = await banco.connect();
  try {
  const [rows] = await conn.query(sql, [id_igreja]);


  return rows;

  } finally { await conn.end(); }
};

async function selectVisitantes(id_igreja){
  const sql = "SELECT * FROM visitante WHERE id_igreja = ?"

  const conn = await banco.connect();

  try {
    const [rows] = await conn.query(sql, [id_igreja]);
    return rows;
  } catch (error) {
    throw error;
  } finally {
    await conn.end();
  }
};

async function countVisitantes(id_igreja) {
  const sql = "SELECT COUNT(*) as total FROM visitante WHERE id_igreja = ?";

  const conn = await banco.connect();

  try {
    const [rows] = await conn.query(sql, [id_igreja]);
    return rows[0].total;
  } catch (error) {
      throw error;
  } finally {
      await conn.end();
  }
};

// Exclui o visitante (direito de exclusão).
async function deleteVisitante(id_visitante, id_igreja) {
  const conn = await banco.connect();
  try {
    const [result] = await conn.query('DELETE FROM visitante WHERE id_visitante = ? AND id_igreja = ?', [id_visitante, id_igreja]);
    return result.affectedRows === 1;
  } finally { await conn.end(); }
}

export default { createVisitante, getIgrejas, selectMembros, selectVisitantes, countVisitantes, deleteVisitante}
