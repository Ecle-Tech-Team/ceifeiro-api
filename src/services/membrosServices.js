import banco from '../repository/connection.js';
import { garantirLimite, matrizDe } from './limitesServices.js';
import { virarMembro } from './acompanhamentoServices.js';
import { sincronizarMembro } from './visitasServices.js';
import { hojeBrasilia } from '../helpers/consentimento.js';
import { chave, codigoDe, estaNoRol, noRol, proximoNumero, semCredencial } from '../helpers/fichaMembro.js';

// Pessoa com o mesmo nome (sem acento e caixa) e o mesmo nascimento já cadastrada na igreja.
export class DuplicadoError extends Error {
    constructor(membro) {
        super(`${membro.nome} já tem cadastro com este nascimento (cód. ${membro.cod_membro}).`);
        this.membro = membro;
    }
}

// ficha: vínculo, batismo, cargo e situação (lerFicha). Sem ela valem os padrões do banco (membro ativo).
// visitante: quando o membro vem de um visitante ({ id_visitante, id_user, autor, hoje }), o visitante passa a "Virou membro".
// Sem cod_membro, usa o próximo código livre.
async function createMembro({ cod_membro, nome, numero, birth, novo_convertido, id_departamento, id_igreja, responsavel = null, consentimento = null, ficha = null, visitante = null, confirmar_duplicado = false }) {
    const conn = await banco.connect();
    try {
        await conn.beginTransaction();
        // Respeita o limite de membros do plano (contado na rede toda) na mesma transação do cadastro.
        const id_matriz = await matrizDe(conn, id_igreja);
        if (id_matriz && estaNoRol(ficha?.situacao ?? 'ativo')) await garantirLimite(conn, id_matriz, 'membro');
        const [cadastrados] = await conn.query('SELECT id_membro, nome, cod_membro, birth, situacao FROM membro WHERE id_igreja = ?', [id_igreja]);
        const igual = cadastrados.find(m => m.birth === String(birth).slice(0, 10) && chave(m.nome) === chave(nome));
        if (igual && !confirmar_duplicado) throw new DuplicadoError({ id_membro: igual.id_membro, nome: igual.nome, cod_membro: igual.cod_membro, situacao: igual.situacao });
        const valores = {
            cod_membro: String(cod_membro ?? '').trim() || codigoDe(proximoNumero(cadastrados.map(m => m.cod_membro))),
            nome, numero, birth, novo_convertido, id_departamento: estaNoRol(ficha?.situacao ?? 'ativo') ? id_departamento ?? null : null, id_igreja, responsavel,
            consentimento_em: consentimento?.em ?? null, consentimento_forma: consentimento?.forma ?? null, ...(ficha ?? {}),
        };
        const [res] = await conn.query(`INSERT INTO membro (${Object.keys(valores).join(', ')}, criado_em) VALUES (${Object.keys(valores).map(() => '?').join(', ')}, UTC_TIMESTAMP())`, Object.values(valores));
        if (visitante) await virarMembro(conn, { ...visitante, id_igreja, id_membro: res.insertId });
        if (valores.id_departamento) await sincronizarMembro(conn, res.insertId, id_igreja, hojeBrasilia());
        await conn.commit();
        return { id_membro: res.insertId, cod_membro: valores.cod_membro };
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally { await conn.end(); }
}

async function selectDepartamentos(id_igreja) {
    const sql = "SELECT * FROM departamentos WHERE id_igreja = ?"

    const conn = await banco.connect();
  try {
    const [rows] = await conn.query(sql, [id_igreja]);


    return rows;

  } finally { await conn.end(); }
}

async function countMembros(id_igreja) {
    const sql = `SELECT COUNT(*) as total FROM membro WHERE id_igreja = ? AND ${noRol()}`;

    const conn = await banco.connect();

    try {
        const [rows] = await conn.query(sql, [id_igreja]);
        return rows[0].total;
    } catch (error) {
        throw error;
    } finally {
        await conn.end();
    }
}

// consentimento/responsavel/ficha undefined = mantém o que está gravado (clientes antigos não mandam os campos).
// Sair do rol (transferido, desligado, falecido) tira do departamento e do app; o cadastro e as contribuições ficam.
export class MembroCelularError extends Error {}

async function updateMembro(id_membro, cod_membro, nome, numero, birth, novo_convertido, id_departamento, id_igreja, consentimento, responsavel, ficha) {
    const foraDoRol = ficha && !estaNoRol(ficha.situacao);
    if (foraDoRol) id_departamento = null;
    const campos = ['cod_membro = ?', 'nome = ?', 'numero = ?', 'birth = ?', 'novo_convertido = ?', 'id_departamento = ?'];
    const valores = [cod_membro, nome, numero, birth, novo_convertido, id_departamento];
    if (consentimento !== undefined) { campos.push('consentimento_em = ?', 'consentimento_forma = ?'); valores.push(consentimento?.em ?? null, consentimento?.forma ?? null); }
    if (responsavel !== undefined) { campos.push('responsavel = ?'); valores.push(responsavel); }
    for (const [campo, valor] of Object.entries(ficha ?? {})) { campos.push(`${campo} = ?`); valores.push(valor); }
    const sql = `UPDATE membro SET ${campos.join(', ')} WHERE id_membro = ? AND id_igreja = ?`;
    const values = [...valores, id_membro, id_igreja];

    // As visitas futuras acompanham o departamento novo, na mesma transação.
    const conn = await banco.connect();
    try {
        await conn.beginTransaction();
        const [[antes]] = await conn.query('SELECT situacao FROM membro WHERE id_membro = ? AND id_igreja = ? FOR UPDATE', [id_membro, id_igreja]);
        if (!antes) throw new Error('Membro não encontrado.');
        // Voltar ao rol ocupa de novo um lugar no plano.
        if (ficha && !foraDoRol && !estaNoRol(antes.situacao)) await garantirLimite(conn, await matrizDe(conn, id_igreja), 'membro');
        const [result] = await conn.query(sql, values);
        if (result.affectedRows !== 1) throw new Error('Membro não encontrado.');
        await sincronizarMembro(conn, id_membro, id_igreja, hojeBrasilia());
        // O app entra com o celular do cadastro: se mudou aqui, muda lá (e derruba a sessão antiga).
        const celular = String(numero ?? '').replace(/\D/g, '');
        if (celular.length >= 10 && celular.length <= 11) {
            const [[outro]] = await conn.query('SELECT id_membro FROM membro_acesso WHERE celular = ? AND id_membro <> ?', [celular, id_membro]);
            if (outro) throw new MembroCelularError('Este celular já é usado para entrar no app por outro membro.');
            await conn.query('UPDATE membro_acesso SET session_version = session_version + IF(celular = ?, 0, 1), celular = ? WHERE id_membro = ?', [celular, celular, id_membro]);
        }
        if (foraDoRol) {
            await conn.query('DELETE FROM membro_acesso WHERE id_membro = ?', [id_membro]);
            await conn.query("UPDATE app_convite SET status = 'cancelado' WHERE id_membro = ? AND status = 'ativo'", [id_membro]);
        }
        // Mudou de departamento: deixa de ser regente do grupo antigo.
        await conn.query('DELETE FROM departamento_regente WHERE id_membro = ? AND (? IS NULL OR id_departamento <> ?)', [id_membro, id_departamento ?? null, id_departamento ?? null]);
        await conn.commit();
    } catch (error) {
        await conn.rollback().catch(() => {});
        throw error;
    } finally { await conn.end(); }
}

// Aniversariantes de um mês (1 a 12) na igreja, em ordem de dia. A data vai como texto
// (AAAA-MM-DD): DATE não tem fuso, e um Date em UTC mostraria o dia anterior no Brasil.
async function selectAniversariantes(id_igreja, mes) {
    const sql = `SELECT m.id_membro, m.nome, m.numero, DATE_FORMAT(m.birth, '%Y-%m-%d') AS birth, d.nome AS departamento
                 FROM membro m LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
                 WHERE m.id_igreja = ? AND MONTH(m.birth) = ? AND ${noRol('m')}
                 ORDER BY DAY(m.birth), m.nome`;
    const conn = await banco.connect();
    try { const [rows] = await conn.query(sql, [id_igreja, mes]); return rows; }
    finally { await conn.end(); }
}

// Dados da carteirinha e da credencial: membro, departamento, igreja e o pastor responsável (o Pastor
// Matriz, se houver, senão o primeiro pastor cadastrado na igreja do membro).
async function selectCarteirinha(id_membro, id_igreja) {
    const sql = `SELECT m.id_membro, m.nome, m.cod_membro, DATE_FORMAT(m.birth, '%Y-%m-%d') AS birth, m.vinculo,
                        m.cargo, m.batismo, m.consagrado_em, m.situacao, d.nome AS departamento, i.nome AS igreja, i.setor,
                        (SELECT u.nome FROM user u WHERE u.id_igreja = m.id_igreja AND u.cargo IN ('Pastor', 'Pastor Matriz')
                          ORDER BY u.cargo = 'Pastor Matriz' DESC, u.id_user LIMIT 1) AS pastor
                 FROM membro m
                 JOIN igreja i ON i.id_igreja = m.id_igreja
                 LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
                 WHERE m.id_membro = ? AND m.id_igreja = ?`;
    const conn = await banco.connect();
    try { const [rows] = await conn.query(sql, [id_membro, id_igreja]); return rows[0] ?? null; }
    finally { await conn.end(); }
}

export class CredencialError extends Error {}

// Credencial de obreiro: só para quem tem cargo e está ativo.
async function selectCredencial(id_membro, id_igreja) {
    const dados = await selectCarteirinha(id_membro, id_igreja);
    const motivo = dados && semCredencial(dados);
    if (motivo) throw new CredencialError(motivo);
    return dados;
}

async function selectMembro(id_igreja) {
    const sql = "SELECT * FROM membro WHERE id_igreja = ?";

    const conn = await banco.connect();
    try {
        const [rows] = await conn.query(sql, [id_igreja]);
        return rows;
    } catch (error) {
        console.error('Erro na query:', error);
        throw error;
    } finally {
        await conn.end();
    }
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

async function selectMembroOnly(id_membro) {
    const sql = "SELECT m.id_membro, m.cod_membro, m.nome, m.numero, m.birth, m.novo_convertido, m.id_departamento, d.nome AS nome_departamento FROM membro AS m JOIN departamentos AS d ON m.id_departamento = d.id_departamento WHERE m.id_membro = ?";

    const conn = await banco.connect();

    try {
        const [rows] = await conn.query(sql, [id_membro]);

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

// Tudo o que a igreja guarda sobre o membro, para atender ao pedido de acesso/portabilidade (LGPD art. 18).
async function exportarDados(id_membro, id_igreja) {
    const conn = await banco.connect();
    try {
        const [[membro]] = await conn.query(`SELECT m.cod_membro, m.nome, m.numero, DATE_FORMAT(m.birth, '%Y-%m-%d') AS birth, m.novo_convertido, d.nome AS departamento,
              m.vinculo, m.batismo, m.cargo, m.consagrado_em, m.situacao, m.situacao_em, m.responsavel, DATE_FORMAT(m.consentimento_em, '%Y-%m-%d') AS consentimento_em, m.consentimento_forma, m.criado_em, i.nome AS igreja
            FROM membro m JOIN igreja i ON i.id_igreja = m.id_igreja LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
            WHERE m.id_membro = ? AND m.id_igreja = ?`, [id_membro, id_igreja]);
        if (!membro) return null;
        const [contribuicoes] = await conn.query(`SELECT DATE_FORMAT(data, '%Y-%m-%d') AS data, categoria, valor, descricao FROM financas
            WHERE id_membro = ? AND id_igreja = ? AND tipo = 'Entrada' ORDER BY data, id_financas`, [id_membro, id_igreja]);
        const [visitantes] = await conn.query(`SELECT nome, DATE_FORMAT(data_visita, '%Y-%m-%d') AS data_visita FROM visitante
            WHERE id_membro = ? AND id_igreja = ? ORDER BY data_visita`, [id_membro, id_igreja]);
        const [informes] = await conn.query(`SELECT ano, DATE_FORMAT(enviado_em, '%Y-%m-%dT%H:%i:%sZ') AS enviado_em, total FROM informe_envio
            WHERE id_membro = ? AND id_igreja = ? ORDER BY ano`, [id_membro, id_igreja]);
        const [cartas] = await conn.query(`SELECT ano, numero, tipo, destino, observacao, emitida_em, validade, emitida_por FROM carta
            WHERE id_membro = ? AND id_igreja = ? ORDER BY ano, numero`, [id_membro, id_igreja]);
        const [escalas] = await conn.query(`SELECT e.data, e.hora, e.titulo, i.funcao, i.status, i.motivo FROM escala_item i
            JOIN escala e ON e.id_escala = i.id_escala WHERE i.id_membro = ? AND e.id_igreja = ? ORDER BY e.data, e.hora, i.id_item`, [id_membro, id_igreja]);
        const [visitas] = await conn.query(`SELECT v.data, d.nome AS destino, v.ocasiao, p.status FROM visita_participante p
            JOIN visita v ON v.id_visita = p.id_visita JOIN igreja d ON d.id_igreja = v.id_destino
            WHERE p.id_membro = ? AND v.id_origem = ? ORDER BY v.data, v.id_visita`, [id_membro, id_igreja]);
        // App do membro: a conta (sem a senha), o que a pessoa guardou e o que respondeu.
        const [[conta]] = await conn.query(`SELECT celular, hinario, notificacoes, DATE_FORMAT(termos_em, '%Y-%m-%dT%H:%i:%sZ') AS termos_em,
              DATE_FORMAT(criado_em, '%Y-%m-%dT%H:%i:%sZ') AS criado_em, DATE_FORMAT(ultimo_acesso, '%Y-%m-%dT%H:%i:%sZ') AS ultimo_acesso
            FROM membro_acesso WHERE id_membro = ?`, [id_membro]);
        const [favoritos] = await conn.query('SELECT hinario, numero FROM membro_favorito WHERE id_membro = ? ORDER BY criado_em', [id_membro]);
        const [recentes] = await conn.query('SELECT hinario, numero, visto_em FROM membro_recente WHERE id_membro = ? ORDER BY visto_em', [id_membro]);
        const [playlists] = await conn.query(`SELECT p.nome, p.descricao, h.hinario, h.numero FROM membro_playlist p
            LEFT JOIN membro_playlist_hino h ON h.id_playlist = p.id_playlist WHERE p.id_membro = ? ORDER BY p.id_playlist, h.criado_em`, [id_membro]);
        const [presencas] = await conn.query(`SELECT g.titulo, DATE_FORMAT(g.data, '%Y-%m-%d') AS data, p.status FROM grupo_presenca p
            JOIN grupo_evento g ON g.id_gevento = p.id_gevento WHERE p.id_membro = ? ORDER BY g.data`, [id_membro]);
        const [pedidosInforme] = await conn.query('SELECT ano FROM informe_pedido WHERE id_membro = ? ORDER BY ano', [id_membro]);
        // Tirar o acesso apaga só a conta: o que a pessoa guardou no app continua aqui e também é dela.
        const usou = conta || [favoritos, recentes, playlists, presencas, pedidosInforme].some(l => l.length);
        return { membro, contribuicoes, visitantes_convidados: visitantes, informes_enviados: informes, cartas, escalas, visitas,
            app: usou ? { conta: conta ?? null, favoritos, recentes, playlists, presencas, informes_pedidos: pedidosInforme.map(r => r.ano) } : null };
    } finally { await conn.end(); }
}

// Exclui o membro (direito de exclusão). Visitantes que ele convidou continuam, sem o vínculo;
// lançamentos ficam sem contribuinte (FK SET NULL) e os registros de envio do informe somem (CASCADE).
async function deleteMembro(id_membro, id_igreja) {
    const conn = await banco.connect();
    try {
        await conn.beginTransaction();
        const [[membro]] = await conn.query('SELECT id_membro FROM membro WHERE id_membro = ? AND id_igreja = ? FOR UPDATE', [id_membro, id_igreja]);
        if (!membro) throw new Error('Membro não encontrado.');
        await conn.query('UPDATE visitante SET id_membro = NULL WHERE id_membro = ?', [id_membro]);
        const [result] = await conn.query('DELETE FROM membro WHERE id_membro = ? AND id_igreja = ?', [id_membro, id_igreja]);
        if (result.affectedRows !== 1) throw new Error('Membro não encontrado.');
        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        await conn.end();
    }
}

export default {
    selectAniversariantes, selectCarteirinha, selectCredencial, exportarDados, createMembro, countMembros, updateMembro, selectMembro, selectMembroOnly, getIgrejas, selectDepartamentos, deleteMembro};
