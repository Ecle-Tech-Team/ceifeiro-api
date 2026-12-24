import banco from '../repository/connection.js';
import { TESTE_DIAS } from '../helpers/assinatura.js';
import { garantirLimite } from './limitesServices.js';
import { CnpjError, lerCnpj, limparCnpj } from '../helpers/cnpj.js';

// O código do cadastro público vale 15 minutos (userFeatures.js). Passado isso com folga, uma igreja
// sem nenhum usuário foi abandonada no meio: ninguém consegue mais entrar nela.
const ABANDONO_MIN = 20;

const emUso = publico => new CnpjError(publico
  ? 'Este CNPJ já tem cadastro no Ceifeiro. Se a igreja é sua, entre com a conta do pastor ou recupere a senha.'
  : 'Este CNPJ já está em uso. Cada igreja precisa de um CNPJ próprio.', 409);

// Recusa um CNPJ que já é de outra igreja; o de um cadastro abandonado é liberado. Quem garante a
// unicidade entre pedidos simultâneos é o índice uq_igreja_cnpj.
async function garantirCnpjLivre(conn, chave, { publico = false } = {}) {
  const [[dona]] = await conn.query(`SELECT i.id_igreja, i.id_matriz, (SELECT COUNT(*) FROM user u WHERE u.id_igreja = i.id_igreja) AS usuarios,
      TIMESTAMPDIFF(MINUTE, COALESCE(i.termos_aceitos_em, '2000-01-01'), UTC_TIMESTAMP()) AS minutos
    FROM igreja i WHERE i.cnpj_chave = ?`, [chave]);
  if (!dona) return;
  if (dona.id_matriz != null || Number(dona.usuarios) > 0) throw emUso(publico);
  const falta = ABANDONO_MIN - Number(dona.minutos);
  if (falta > 0) throw new CnpjError(`Já existe um cadastro em andamento com este CNPJ. Conclua na aba em que começou ou tente de novo em ${falta} ${falta === 1 ? 'minuto' : 'minutos'}.`, 409);
  await conn.query('UPDATE igreja SET cnpj_chave = NULL WHERE id_igreja = ?', [dona.id_igreja]);
}

const comCnpjUnico = async (publico, gravar) => {
  try { return await gravar(); } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') throw emUso(publico);
    throw error;
  }
};

// termos_versao: versão dos termos e do contrato de tratamento de dados aceita no cadastro (null em filial:
// vale o aceite da matriz). A data do aceite é gravada em UTC.
export function createChurchFactory(database) { return async function createIgreja(nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_matriz, termos_versao = null) {
    const sql = "INSERT INTO igreja(nome, cnpj, cnpj_chave, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_matriz, termos_versao, termos_aceitos_em) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? IS NULL, NULL, UTC_TIMESTAMP()))";
    
    const { chave, texto } = lerCnpj(cnpj);
    const values = [nome, texto, chave, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_matriz || null, termos_versao, termos_versao];
    
    const conn = await database.connect();
    try {
        await conn.beginTransaction();
        // Filial nova: respeita o limite de filiais do plano da matriz.
        if (id_matriz) await garantirLimite(conn, Number(id_matriz), 'filial');
        await garantirCnpjLivre(conn, chave, { publico: !id_matriz });
        const [result] = await comCnpjUnico(!id_matriz, () => conn.query(sql, values));
        const [existing] = await conn.query('SELECT id_saldo FROM saldo WHERE id_igreja = ? FOR UPDATE', [result.insertId]);
        if (existing.length > 1) throw new Error('Saldo duplicado para a igreja.');
        if (existing.length === 0) await conn.query('INSERT INTO saldo (saldo_atual, data_atualizacao, id_igreja) VALUES (?, CURDATE(), ?)', ['0.00', result.insertId]);
        // Matriz nova começa no teste grátis; filial usa a assinatura da matriz.
        if (!id_matriz) await conn.query("INSERT INTO assinaturas (id_igreja, status, teste_fim) VALUES (?, 'teste', UTC_TIMESTAMP() + INTERVAL ? DAY)", [result.insertId, TESTE_DIAS]);
        await conn.commit();
        return result.insertId;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        await conn.end();
    }
}; }

const createIgreja = createChurchFactory(banco);

// Quem começou o cadastro público e voltou para corrigir (mesma aba, código ainda válido) continua na
// mesma igreja, em vez de criar outra. Devolve false se ela já tem usuários.
export function createChurchResume(database) { return async function retomarCadastro(id_igreja, { nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, termos_versao }) {
    const { chave, texto } = lerCnpj(cnpj);
    const conn = await database.connect();
    try {
        await conn.beginTransaction();
        const [[igreja]] = await conn.query('SELECT cnpj_chave FROM igreja WHERE id_igreja = ? AND id_matriz IS NULL FOR UPDATE', [id_igreja]);
        const [[{ usuarios }]] = await conn.query('SELECT COUNT(*) AS usuarios FROM user WHERE id_igreja = ?', [id_igreja]);
        if (!igreja || Number(usuarios) > 0) { await conn.rollback(); return false; }
        if (igreja.cnpj_chave !== chave) await garantirCnpjLivre(conn, chave, { publico: true });
        await comCnpjUnico(true, () => conn.query(`UPDATE igreja SET nome = ?, cnpj = ?, cnpj_chave = ?, data_fundacao = ?, setor = ?, ministerio = ?, cep = ?, endereco = ?, bairro = ?, cidade = ?,
            termos_versao = ?, termos_aceitos_em = UTC_TIMESTAMP() WHERE id_igreja = ?`,
            [nome, texto, chave, data_fundacao, setor ?? null, ministerio, cep, endereco, bairro, cidade, termos_versao, id_igreja]));
        await conn.commit();
        return true;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        await conn.end();
    }
}; }

const retomarCadastro = createChurchResume(banco);

export function createChurchUpdate(database) { return async function updateIgreja(nome, cnpj, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_igreja) {
    const conn = await database.connect();
    try {
        const [[atual]] = await conn.query('SELECT cnpj, cnpj_chave FROM igreja WHERE id_igreja = ?', [id_igreja]);
        let texto = atual?.cnpj, chave = atual?.cnpj_chave ?? null;
        // Sem mudar o CNPJ, um cadastro antigo (inválido ou repetido) ainda pode corrigir os outros dados.
        if (limparCnpj(cnpj) !== limparCnpj(texto)) {
            ({ chave, texto } = lerCnpj(cnpj));
            await garantirCnpjLivre(conn, chave);
        }
        await comCnpjUnico(false, () => conn.query('UPDATE igreja SET nome = ?, cnpj = ?, cnpj_chave = ?, data_fundacao = ?, setor = ?, ministerio = ?, cep = ?, endereco = ?, bairro = ?, cidade = ? WHERE id_igreja = ?',
            [nome, texto, chave, data_fundacao, setor, ministerio, cep, endereco, bairro, cidade, id_igreja]));
    } finally { await conn.end(); }
}; }

const updateIgreja = createChurchUpdate(banco);

async function listarIgrejasSubordinadas(id_matriz) {
  const sql = "SELECT * FROM igreja WHERE id_matriz = ?";
  const conn = await banco.connect();
  try { const [rows] = await conn.query(sql, [id_matriz]); return rows; }
  finally { await conn.end(); }
}

async function vincularIgrejaAMatriz(id_igreja, id_matriz) {
  const sql = "UPDATE igreja SET id_matriz = ? WHERE id_igreja = ?";
  const conn = await banco.connect();
  try { await conn.query(sql, [id_matriz, id_igreja]); }
  finally { await conn.end(); }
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

async function getIgrejaById(id_igreja) {
  const sql = "SELECT * FROM igreja WHERE id_igreja = ?";
  
  const conn = await banco.connect();
  try {
    const [rows] = await conn.query(sql, [id_igreja]);
    return rows[0];
  } catch (error) {
    throw error;
  } finally {
    await conn.end();
  }
}

async function countIgrejasSubordinadas(id_matriz) {
  const sql = "SELECT COUNT(*) as total FROM igreja WHERE id_matriz = ?";
  const conn = await banco.connect();
  try {
    const [rows] = await conn.query(sql, [id_matriz]);
    return rows[0].total;
  } catch (error) {
    throw error;
  } finally {
    await conn.end();
  }
}

export default { createIgreja, retomarCadastro, updateIgreja, listarIgrejasSubordinadas, vincularIgrejaAMatriz, getIgrejas, getIgrejaById, countIgrejasSubordinadas };
