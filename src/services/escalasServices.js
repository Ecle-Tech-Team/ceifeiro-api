import banco from '../repository/connection.js';
import { noRol } from '../helpers/fichaMembro.js';

// Escalas dos cultos (canvas: Escalas e Minhas escalas).
// O pastor monta a escala; o ceifeiro vê as dele no app (ligado ao membro pelo código de membro) e confirma
// ou pede troca. Toda consulta usa a igreja da sessão: o id que vem do navegador nunca basta sozinho.

export class EscalaError extends Error {}

export const FUNCOES = Object.freeze(['Recepção', 'Portaria', 'Louvor', 'Som', 'Mídia', 'Intercessão', 'Santa Ceia']);
const MAX_TITULO = 100;
const MAX_ITENS = 30;
const MAX_MOTIVO = 300;
export const MAX_REPETIR = 3; // semanas seguintes além da primeira

const texto = valor => (typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim() : '');
const isId = valor => /^[1-9]\d*$/.test(String(valor ?? ''));

// AAAA-MM-DD + dias, sem fuso (datas de calendário).
export function somarDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

function dataValida(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Valida a escala que vem do navegador. Os membros ainda são conferidos contra a igreja ao gravar.
export function lerEscala(body, hoje) {
  const { titulo, data, hora, itens, repetir } = body ?? {};
  const nome = texto(titulo);
  if (nome.length < 2) throw new EscalaError('Informe o culto.');
  if (nome.length > MAX_TITULO) throw new EscalaError(`O nome do culto passa de ${MAX_TITULO} caracteres.`);
  if (typeof data !== 'string' || !dataValida(data)) throw new EscalaError('Informe a data do culto.');
  if (data < hoje) throw new EscalaError('A data do culto já passou.');
  if (typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new EscalaError('Informe o horário do culto.');
  if (!Array.isArray(itens) || itens.length === 0) throw new EscalaError('Escale pelo menos uma pessoa.');
  if (itens.length > MAX_ITENS) throw new EscalaError(`Uma escala vai até ${MAX_ITENS} pessoas.`);
  const vistos = new Set();
  const lista = itens.map(item => {
    const funcao = item?.funcao;
    if (!FUNCOES.includes(funcao)) throw new EscalaError('Escolha a função de cada pessoa.');
    if (!isId(item?.id_membro)) throw new EscalaError(`Escolha quem serve em ${funcao}.`);
    const chave = `${funcao}|${item.id_membro}`;
    if (vistos.has(chave)) throw new EscalaError(`A mesma pessoa aparece duas vezes em ${funcao}.`);
    vistos.add(chave);
    return { funcao, id_membro: Number(item.id_membro) };
  });
  const semanas = repetir == null || repetir === '' ? 0 : Number(repetir);
  if (!Number.isInteger(semanas) || semanas < 0 || semanas > MAX_REPETIR) throw new EscalaError('Repetição inválida.');
  return { titulo: nome, data, hora, itens: lista, repetir: semanas };
}

// Resposta do ceifeiro: confirmar ou pedir troca (com o motivo, que o pastor vê).
export function lerResposta(body) {
  const { acao, motivo } = body ?? {};
  if (acao === 'ok') return { status: 'ok', motivo: null };
  if (acao !== 'troca') throw new EscalaError('Resposta inválida.');
  if (motivo != null && typeof motivo !== 'string') throw new EscalaError('Motivo inválido.');
  const m = (motivo ?? '').trim();
  if (m.length < 3) throw new EscalaError('Conte o motivo para o pastor.');
  if (m.length > MAX_MOTIVO) throw new EscalaError(`O motivo passa de ${MAX_MOTIVO} caracteres.`);
  return { status: 'troca', motivo: m };
}

const hhmm = hora => String(hora ?? '').slice(0, 5);

export function createEscalas(database = banco) {
  const comConexao = async fn => {
    const conn = await database.connect();
    try { return await fn(conn); } finally { await conn.end(); }
  };

  // Escalas de hoje em diante, com quem serve em cada função.
  const listar = (id_igreja, hoje) => comConexao(async conn => {
    const [escalas] = await conn.query('SELECT id_escala, titulo, data, hora FROM escala WHERE id_igreja = ? AND data >= ? ORDER BY data, hora, id_escala', [id_igreja, hoje]);
    if (!escalas.length) return [];
    const [itens] = await conn.query(`SELECT i.id_item, i.id_escala, i.funcao, i.id_membro, m.nome, m.numero AS celular, i.status, i.motivo
      FROM escala_item i JOIN membro m ON m.id_membro = i.id_membro
      WHERE i.id_escala IN (?) ORDER BY i.id_item`, [escalas.map(e => e.id_escala)]);
    return escalas.map(e => ({ ...e, hora: hhmm(e.hora), itens: itens.filter(i => i.id_escala === e.id_escala).map(({ id_escala, ...i }) => i) }));
  });

  // Grava a escala (e as cópias das semanas seguintes) numa transação só.
  const criar = (user, dados) => comConexao(async conn => {
    try {
      await conn.beginTransaction();
      const ids = [...new Set(dados.itens.map(i => i.id_membro))];
      const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM membro WHERE id_membro IN (?) AND id_igreja = ?', [ids, user.id_igreja]);
      if (Number(n) !== ids.length) throw new EscalaError('Membro não encontrado nesta igreja.');
      const criadas = [];
      for (let semana = 0; semana <= dados.repetir; semana += 1) {
        const data = somarDias(dados.data, semana * 7);
        const [res] = await conn.query('INSERT INTO escala (id_igreja, titulo, data, hora, id_user, criado_em) VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP())',
          [user.id_igreja, dados.titulo, data, dados.hora, user.id_user]);
        await conn.query('INSERT INTO escala_item (id_escala, funcao, id_membro) VALUES ?', [dados.itens.map(i => [res.insertId, i.funcao, i.id_membro])]);
        criadas.push({ id_escala: res.insertId, data });
      }
      await conn.commit();
      return criadas;
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    }
  });

  // Linha da escala, só se for da igreja da sessão.
  const item = async (conn, id_igreja, id_item, bloquear = false) => {
    const [[row]] = await conn.query(`SELECT i.id_item, i.id_escala, i.funcao, i.id_membro, e.data, e.hora FROM escala_item i
      JOIN escala e ON e.id_escala = i.id_escala WHERE i.id_item = ? AND e.id_igreja = ?${bloquear ? ' FOR UPDATE' : ''}`, [id_item, id_igreja]);
    return row ?? null;
  };

  // Quem pode substituir: livre nesse dia primeiro, depois quem serviu há mais tempo.
  const substitutos = (id_igreja, id_item) => comConexao(async conn => {
    const atual = await item(conn, id_igreja, id_item);
    if (!atual) return null;
    const [rows] = await conn.query(`SELECT m.id_membro, m.nome,
        EXISTS(SELECT 1 FROM escala_item x WHERE x.id_escala = ? AND x.id_membro = m.id_membro) AS nesta,
        EXISTS(SELECT 1 FROM escala_item x JOIN escala e ON e.id_escala = x.id_escala
          WHERE e.id_igreja = ? AND e.data = ? AND x.id_escala <> ? AND x.id_membro = m.id_membro AND x.status <> 'troca') AS ocupado,
        (SELECT MAX(e.data) FROM escala_item x JOIN escala e ON e.id_escala = x.id_escala
          WHERE e.id_igreja = ? AND e.data < ? AND x.id_membro = m.id_membro AND x.status <> 'troca') AS ultima
      FROM membro m WHERE m.id_igreja = ? AND m.id_membro <> ? AND ${noRol('m')}`,
      [atual.id_escala, id_igreja, atual.data, atual.id_escala, id_igreja, atual.data, id_igreja, atual.id_membro]);
    const peso = r => (r.nesta ? 2 : 0) + (r.ocupado ? 1 : 0);
    return rows
      .map(r => ({ id_membro: r.id_membro, nome: r.nome, nesta: !!r.nesta, ocupado: !!r.ocupado, ultima: r.ultima ?? null }))
      .sort((a, b) => peso(a) - peso(b) || String(a.ultima ?? '').localeCompare(String(b.ultima ?? '')) || a.nome.localeCompare(b.nome, 'pt-BR'));
  });

  // Troca a pessoa: a nova começa aguardando a confirmação dela.
  const trocar = (id_igreja, id_item, id_membro) => comConexao(async conn => {
    const atual = await item(conn, id_igreja, id_item);
    if (!atual) return null;
    const [[membro]] = await conn.query('SELECT id_membro, nome FROM membro WHERE id_membro = ? AND id_igreja = ?', [id_membro, id_igreja]);
    if (!membro) throw new EscalaError('Membro não encontrado nesta igreja.');
    if (Number(membro.id_membro) === Number(atual.id_membro)) throw new EscalaError('Essa pessoa já está nessa função.');
    const [[dup]] = await conn.query('SELECT 1 AS x FROM escala_item WHERE id_escala = ? AND funcao = ? AND id_membro = ?', [atual.id_escala, atual.funcao, id_membro]);
    if (dup) throw new EscalaError(`${membro.nome} já está em ${atual.funcao} nesse culto.`);
    await conn.query("UPDATE escala_item SET id_membro = ?, status = 'pend', motivo = NULL, respondido_em = NULL WHERE id_item = ?", [id_membro, id_item]);
    return { id_item: Number(id_item), id_membro: Number(id_membro), nome: membro.nome };
  });

  // O pastor marca a presença de quem confirmou fora do app (ex.: pelo WhatsApp).
  const confirmar = (id_igreja, id_item) => comConexao(async conn => {
    const atual = await item(conn, id_igreja, id_item);
    if (!atual) return null;
    await conn.query("UPDATE escala_item SET status = 'ok', motivo = NULL, respondido_em = UTC_TIMESTAMP() WHERE id_item = ?", [id_item]);
    return { id_item: Number(id_item) };
  });

  // Tira a pessoa da escala; a escala que fica vazia some junto.
  const remover = (id_igreja, id_item) => comConexao(async conn => {
    try {
      await conn.beginTransaction();
      const atual = await item(conn, id_igreja, id_item, true);
      if (!atual) { await conn.rollback(); return null; }
      await conn.query('DELETE FROM escala_item WHERE id_item = ?', [id_item]);
      const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM escala_item WHERE id_escala = ?', [atual.id_escala]);
      if (Number(n) === 0) await conn.query('DELETE FROM escala WHERE id_escala = ?', [atual.id_escala]);
      await conn.commit();
      return { escala_removida: Number(n) === 0 };
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    }
  });

  // Membros ligados ao usuário: mesmo código de membro, na mesma igreja.
  const MEUS = 'SELECT m.id_membro FROM membro m JOIN user u ON u.cod_membro = m.cod_membro AND u.id_igreja = m.id_igreja WHERE u.id_user = ?';

  const minhas = (user, hoje) => comConexao(async conn => {
    const [[{ cod_membro } = {}]] = await conn.query('SELECT cod_membro FROM user WHERE id_user = ?', [user.id_user]);
    const [meus] = await conn.query(MEUS, [user.id_user]);
    if (!meus.length) return { vinculado: false, cod_membro: cod_membro ?? null, itens: [] };
    const [itens] = await conn.query(`SELECT i.id_item, i.funcao, i.status, i.motivo, e.titulo, e.data, e.hora
      FROM escala_item i JOIN escala e ON e.id_escala = i.id_escala
      WHERE e.id_igreja = ? AND e.data >= ? AND i.id_membro IN (?) ORDER BY e.data, e.hora, i.id_item`,
      [user.id_igreja, hoje, meus.map(m => m.id_membro)]);
    return { vinculado: true, cod_membro, itens: itens.map(i => ({ ...i, hora: hhmm(i.hora) })) };
  });

  // O ceifeiro só responde à própria linha, e só de escalas de hoje em diante.
  const responder = (user, id_item, resposta, hoje) => comConexao(async conn => {
    const [[row]] = await conn.query(`SELECT i.id_item FROM escala_item i JOIN escala e ON e.id_escala = i.id_escala
      WHERE i.id_item = ? AND e.id_igreja = ? AND e.data >= ? AND i.id_membro IN (${MEUS})`, [id_item, user.id_igreja, hoje, user.id_user]);
    if (!row) return null;
    await conn.query('UPDATE escala_item SET status = ?, motivo = ?, respondido_em = UTC_TIMESTAMP() WHERE id_item = ?', [resposta.status, resposta.motivo, id_item]);
    return { id_item: Number(id_item), status: resposta.status, motivo: resposta.motivo };
  });

  return { listar, criar, substitutos, trocar, confirmar, remover, minhas, responder };
}

export default createEscalas();
