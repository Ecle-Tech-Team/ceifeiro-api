import banco from '../repository/connection.js';

async function createDepartamentos(nome, birth, data_congresso, id_igreja) {
    const sql = "INSERT INTO departamentos(nome, birth, data_congresso, id_igreja) VALUES(?, ?, ?, ?)";
    
    const values = [nome, birth, data_congresso, id_igreja];

    const conn = await banco.connect();
    try { await conn.query(sql, values); }
    finally { await conn.end(); }
}  

async function updateDepartamento(id_departamento, nome, birth, data_congresso, id_igreja) {
    const sql = "UPDATE departamentos SET nome = ?, birth = ?, data_congresso = ? WHERE id_departamento = ? AND id_igreja = ?";
    
    const values = [nome, birth, data_congresso, id_departamento, id_igreja];

    const conn = await banco.connect();
    try { const [result] = await conn.query(sql, values); if (result.affectedRows !== 1) throw new Error('Departamento não encontrado.'); }
    finally { await conn.end(); }
}

async function selectDepartamento(id_igreja) {
    const sql = `      
        SELECT d.id_departamento,
            d.nome,
            d.birth,
            d.data_congresso,
            d.id_igreja,
            d.tipo,
            r.id_membro AS id_regente,
            (SELECT rm.nome FROM membro rm WHERE rm.id_membro = r.id_membro) AS regente,
            COUNT(m.id_membro) AS qtd_membros
        FROM departamentos d
        LEFT JOIN membro m 
            ON m.id_departamento = d.id_departamento
        LEFT JOIN departamento_regente r ON r.id_departamento = d.id_departamento AND r.id_igreja = d.id_igreja
        WHERE d.id_igreja = ?
        GROUP BY d.id_departamento, d.nome, d.birth, d.data_congresso, d.id_igreja, d.tipo, r.id_membro
    `;

    const conn = await banco.connect();
    
    try {
        const [rows] = await conn.query(sql, [id_igreja]);
        return rows;
    } catch (error) {
        throw error;
    } finally {
        await conn.end();
    }
}

// App do membro: departamento de louvor vira grupo; o regente precisa ser do próprio departamento.
export class DepartamentoAppError extends Error {}
async function setApp(id_departamento, id_igreja, tipo, id_regente) {
    if (!['geral', 'louvor'].includes(tipo)) throw new DepartamentoAppError('Tipo de departamento inválido.');
    const conn = await banco.connect();
    try {
        await conn.beginTransaction();
        try {
            const [[dep]] = await conn.query('SELECT id_departamento FROM departamentos WHERE id_departamento = ? AND id_igreja = ? FOR UPDATE', [id_departamento, id_igreja]);
            if (!dep) throw new DepartamentoAppError('Departamento não encontrado.');
            await conn.query('UPDATE departamentos SET tipo = ? WHERE id_departamento = ?', [tipo, id_departamento]);
            if (tipo === 'geral' || id_regente == null) {
                await conn.query('DELETE FROM departamento_regente WHERE id_departamento = ? AND id_igreja = ?', [id_departamento, id_igreja]);
            } else {
                const [[m]] = await conn.query('SELECT id_membro FROM membro WHERE id_membro = ? AND id_igreja = ? AND id_departamento = ?', [id_regente, id_igreja, id_departamento]);
                if (!m) throw new DepartamentoAppError('O regente precisa ser um membro deste departamento.');
                const [[outro]] = await conn.query('SELECT id_departamento FROM departamento_regente WHERE id_membro = ? AND id_departamento <> ?', [id_regente, id_departamento]);
                if (outro) throw new DepartamentoAppError('Esta pessoa já é regente de outro departamento.');
                await conn.query('INSERT INTO departamento_regente (id_departamento, id_igreja, id_membro) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE id_membro = VALUES(id_membro)', [id_departamento, id_igreja, id_regente]);
            }
            await conn.commit();
        } catch (error) { await conn.rollback(); throw error; }
    } finally { await conn.end(); }
}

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

async function selectDepartamentoOnly(id_departamento) {
    const sql = 'SELECT d.id_departamento, d.nome AS nome_departamento, d.birth, d.data_congresso, d.id_membro, m.id_membro AS id_membro_associado, m.nome AS nome_membro_associado FROM departamentos AS d LEFT JOIN membro AS m ON d.id_membro = m.id_membro WHERE d.id_departamento = ?';

    const conn = await banco.connect();

    try {
        const [rows] = await conn.query(sql, [id_departamento]);

        if (rows.length > 0) {
            return rows[0];
        } else {
            return false;
        }
    } catch (error) {
        throw error;
    } finally {
        await conn.end();
    }
}

async function selectDepartamentosPorMatriz(id_matriz) {
  const sql = `
   SELECT * FROM departamentos 
    WHERE id_igreja = ? 
    OR id_igreja IN (
      SELECT id_igreja FROM igreja WHERE id_matriz = ?
    )
  `;

  const conn = await banco.connect();
  try {
    const [rows] = await conn.query(sql, [id_matriz, id_matriz]);
    return rows;
  } catch (error) {
    throw error;
  } finally {
    await conn.end();
  }
}

export default {createDepartamentos, updateDepartamento, selectDepartamento, getIgrejas, selectDepartamentoOnly, selectDepartamentosPorMatriz, setApp};
