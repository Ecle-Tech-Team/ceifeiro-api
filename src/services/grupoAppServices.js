import banco from '../repository/connection.js';
import { noRol } from '../helpers/fichaMembro.js';
import hinosPadrao from './hinosAdoracao.js';
import { hojeBrasilia } from '../helpers/consentimento.js';
import { sincronizarMembro } from './visitasServices.js';
import { AppError, lerHino, notificar } from './appServices.js';

// O grupo de louvor no app (canvas: Adoração, perfis Componente e Regente).
// Componente: vê a agenda, confirma presença, vê os componentes e o hinário do grupo com estrutura e cifra.
// Regente: além disso, cria ensaios e apresentações, põe e tira componentes e mantém o hinário e a cifra.
// O grupo é sempre o departamento do membro da sessão, na igreja dele.

export const TIPOS_EVENTO = Object.freeze(['ensaio', 'apresentacao']);
export const CATEGORIAS = Object.freeze(['Ceia', 'Batismo', 'Natal', 'Missões', 'Família', 'Páscoa', 'Louvor']);
export const TIPOS_PARTE = Object.freeze(['intro', 'estrofe', 'coro', 'ponte', 'inter', 'final']);
export const COMPASSOS = Object.freeze(['4/4', '3/4', '6/8', '2/4']);
const MAX_REPERTORIO = 20;

const texto = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const hhmm = (h) => (h == null ? null : String(h).slice(0, 5));

function dataValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function exigirGrupo(m, regente = false) {
  if (m.perfil !== 'componente' && m.perfil !== 'regente') throw new AppError('Você não está num grupo de louvor.', 403);
  if (regente && m.perfil !== 'regente') throw new AppError('Só o regente pode fazer isso.', 403);
}

export function lerEvento(body, hoje) {
  const tipo = TIPOS_EVENTO.includes(body?.tipo) ? body.tipo : null;
  if (!tipo) throw new AppError('Escolha se é ensaio ou apresentação.');
  const titulo = texto(body?.titulo);
  if (titulo.length < 3 || titulo.length > 120) throw new AppError('Dê um título (3 a 120 caracteres).');
  if (!dataValida(body?.data)) throw new AppError('Informe a data.');
  if (body.data < hoje) throw new AppError('A data já passou.');
  if (typeof body?.hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.hora)) throw new AppError('Informe o horário.');
  const local = texto(body?.local);
  if (local.length < 2 || local.length > 150) throw new AppError('Informe o local.');
  const descricao = texto(body?.descricao);
  if (descricao.length > 500) throw new AppError('A descrição passa de 500 caracteres.');
  const rep = Array.isArray(body?.repertorio) ? body.repertorio : [];
  if (rep.length > MAX_REPERTORIO) throw new AppError(`O repertório tem no máximo ${MAX_REPERTORIO} hinos.`);
  const vistos = new Set();
  const repertorio = rep.map((h) => lerHino(h?.hinario, h?.numero)).filter((h) => { const k = `${h.hinario}:${h.numero}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  return { tipo, titulo, data: body.data, hora: body.hora, local, descricao: descricao || null, pedir_presenca: body?.pedir_presenca !== false, na_igreja: body?.na_igreja === true, repertorio };
}

// Estrutura e cifra: graus do campo harmônico (0 = I ... 7 = I7), para a cifra acompanhar o tom do grupo.
export function lerEstrutura(body) {
  const tom = body?.tom == null ? null : Number(body.tom);
  if (tom != null && (!Number.isInteger(tom) || tom < 0 || tom > 11)) throw new AppError('Tom inválido.');
  const bpm = body?.bpm == null ? null : Number(body.bpm);
  if (bpm != null && (!Number.isInteger(bpm) || bpm < 40 || bpm > 200)) throw new AppError('O andamento vai de 40 a 200 bpm.');
  const compasso = body?.compasso == null ? null : String(body.compasso);
  if (compasso != null && !COMPASSOS.includes(compasso)) throw new AppError('Compasso inválido.');
  const nota = texto(body?.nota);
  if (nota.length > 500) throw new AppError('A anotação passa de 500 caracteres.');
  const partesBrutas = Array.isArray(body?.partes) ? body.partes : [];
  if (!partesBrutas.length || partesBrutas.length > 24) throw new AppError('O hino precisa de 1 a 24 partes.');
  const partes = partesBrutas.map((p) => {
    if (!TIPOS_PARTE.includes(p?.k)) throw new AppError('Parte inválida.');
    const obs = texto(p?.obs);
    if (obs.length > 60) throw new AppError('A observação de uma parte passa de 60 caracteres.');
    const c = Array.isArray(p?.c) ? p.c : [];
    if (c.length > 16 || c.some((g) => !Number.isInteger(g) || g < 0 || g > 7)) throw new AppError('Acorde inválido.');
    return { k: p.k, obs, c };
  });
  const categoria = body?.categoria == null || body.categoria === '' ? undefined : String(body.categoria);
  if (categoria !== undefined && !CATEGORIAS.includes(categoria)) throw new AppError('Categoria inválida.');
  return { tom, bpm, compasso, nota: nota || null, partes, avisar: body?.avisar === true, categoria };
}

export function createGrupoApp(database = banco, { hinos = hinosPadrao, hoje = hojeBrasilia } = {}) {
  async function comConexao(fn) {
    const conn = await database.connect();
    try { return await fn(conn); } finally { await conn.end(); }
  }
  async function transacao(fn) {
    return comConexao(async (conn) => {
      await conn.beginTransaction();
      try { const r = await fn(conn); await conn.commit(); return r; }
      catch (e) { await conn.rollback(); throw e; }
    });
  }
  const componentesIds = async (conn, m) => (await conn.query('SELECT id_membro FROM membro WHERE id_departamento = ? AND id_igreja = ?', [m.id_departamento, m.id_igreja]))[0].map((r) => r.id_membro);

  async function eventoDoGrupo(conn, m, id, lock = false) {
    const [[e]] = await conn.query(`SELECT * FROM grupo_evento WHERE id_gevento = ? AND id_departamento = ? AND id_igreja = ?${lock ? ' FOR UPDATE' : ''}`, [id, m.id_departamento, m.id_igreja]);
    if (!e) throw new AppError('Ensaio ou evento não encontrado.', 404);
    return e;
  }

  async function montarEventos(conn, m, eventos) {
    if (!eventos.length) return [];
    const ids = eventos.map((e) => e.id_gevento);
    const [reps] = await conn.query('SELECT id_gevento, hinario, numero FROM grupo_evento_hino WHERE id_gevento IN (?) ORDER BY id_gevento, ordem', [ids]);
    const [pres] = await conn.query('SELECT id_gevento, id_membro, status FROM grupo_presenca WHERE id_gevento IN (?)', [ids]);
    const resumos = await hinos.resumos(reps);
    const nome = new Map(resumos.map((h) => [`${h.hinario}:${h.numero}`, h]));
    return eventos.map((e) => {
      const p = pres.filter((x) => x.id_gevento === e.id_gevento);
      return {
        id: e.id_gevento, tipo: e.tipo, titulo: e.titulo, data: typeof e.data === 'string' ? e.data.slice(0, 10) : e.data, hora: hhmm(e.hora), local: e.local, descricao: e.descricao,
        pedir_presenca: !!e.pedir_presenca, na_igreja: !!e.na_igreja,
        repertorio: reps.filter((r) => r.id_gevento === e.id_gevento).map((r) => nome.get(`${r.hinario}:${r.numero}`) ?? { hinario: r.hinario, numero: r.numero, titulo: `Hino nº ${r.numero}` }),
        vao: p.filter((x) => x.status === 'vai').length, nao_vao: p.filter((x) => x.status === 'nao').length,
        minha: p.find((x) => Number(x.id_membro) === Number(m.id_membro))?.status ?? null,
      };
    });
  }

  async function salvarRepertorio(conn, id, repertorio) {
    await conn.query('DELETE FROM grupo_evento_hino WHERE id_gevento = ?', [id]);
    if (repertorio.length) await conn.query('INSERT INTO grupo_evento_hino (id_gevento, ordem, hinario, numero) VALUES ?', [repertorio.map((h, i) => [id, i + 1, h.hinario, h.numero])]);
  }

  return {
    async grupo(m) {
      exigirGrupo(m);
      return comConexao(async (conn) => {
        const [comp] = await conn.query('SELECT id_membro, nome FROM membro WHERE id_departamento = ? AND id_igreja = ? ORDER BY nome', [m.id_departamento, m.id_igreja]);
        const [[{ n_hinos }]] = await conn.query('SELECT COUNT(*) AS n_hinos FROM grupo_hino WHERE id_departamento = ? AND id_igreja = ?', [m.id_departamento, m.id_igreja]);
        const [cats] = await conn.query('SELECT DISTINCT categoria FROM grupo_hino WHERE id_departamento = ? AND id_igreja = ? AND categoria IS NOT NULL', [m.id_departamento, m.id_igreja]);
        return {
          nome: m.dep_nome, igreja: m.igreja_nome, papel: m.perfil,
          componentes: comp.map((c) => ({ id_membro: c.id_membro, nome: c.nome, regente: Number(c.id_membro) === Number(m.regente_id) })),
          n_hinos: Number(n_hinos), n_categorias: cats.length, categorias: CATEGORIAS,
        };
      });
    },

    // Agenda do grupo a partir de hoje (e da última semana, para ver o que passou).
    async agenda(m) {
      exigirGrupo(m);
      return comConexao(async (conn) => {
        const [rows] = await conn.query(
          "SELECT * FROM grupo_evento WHERE id_departamento = ? AND id_igreja = ? AND data >= DATE_SUB(?, INTERVAL 7 DAY) ORDER BY data, hora LIMIT 60", [m.id_departamento, m.id_igreja, hoje()]);
        return montarEventos(conn, m, rows);
      });
    },

    async criarEvento(m, body) {
      exigirGrupo(m, true);
      const e = lerEvento(body, hoje());
      for (const h of e.repertorio) if (!await hinos.existe(h.hinario, h.numero)) throw new AppError(`O hino nº ${h.numero} não foi encontrado.`);
      return transacao(async (conn) => {
        const [r] = await conn.query(
          'INSERT INTO grupo_evento (id_departamento, id_igreja, tipo, titulo, data, hora, local, descricao, pedir_presenca, na_igreja, criado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [m.id_departamento, m.id_igreja, e.tipo, e.titulo, e.data, e.hora, e.local, e.descricao, e.pedir_presenca ? 1 : 0, e.na_igreja ? 1 : 0, m.id_membro]);
        await salvarRepertorio(conn, r.insertId, e.repertorio);
        const quando = `${e.data.slice(8, 10)}/${e.data.slice(5, 7)} às ${e.hora}`;
        await notificar(conn, (await componentesIds(conn, m)).filter((id) => id !== m.id_membro),
          e.tipo === 'ensaio' ? 'Novo ensaio' : 'Nova apresentação', `${e.titulo}: ${quando}, ${e.local}.`);
        const [[row]] = await conn.query('SELECT * FROM grupo_evento WHERE id_gevento = ?', [r.insertId]);
        return (await montarEventos(conn, m, [row]))[0];
      });
    },

    async editarEvento(m, id, body) {
      exigirGrupo(m, true);
      const e = lerEvento(body, hoje());
      for (const h of e.repertorio) if (!await hinos.existe(h.hinario, h.numero)) throw new AppError(`O hino nº ${h.numero} não foi encontrado.`);
      return transacao(async (conn) => {
        const antes = await eventoDoGrupo(conn, m, id, true);
        await conn.query('UPDATE grupo_evento SET tipo = ?, titulo = ?, data = ?, hora = ?, local = ?, descricao = ?, pedir_presenca = ?, na_igreja = ? WHERE id_gevento = ?',
          [e.tipo, e.titulo, e.data, e.hora, e.local, e.descricao, e.pedir_presenca ? 1 : 0, e.na_igreja ? 1 : 0, id]);
        await salvarRepertorio(conn, id, e.repertorio);
        const mudouData = String(antes.data).slice(0, 10) !== e.data || hhmm(antes.hora) !== e.hora;
        if (mudouData) {
          await conn.query('DELETE FROM grupo_presenca WHERE id_gevento = ?', [id]); // nova data: cada um responde de novo
          await notificar(conn, (await componentesIds(conn, m)).filter((x) => x !== m.id_membro), 'Mudança na agenda',
            `${e.titulo} mudou para ${e.data.slice(8, 10)}/${e.data.slice(5, 7)} às ${e.hora}. Confirme de novo se você vai.`);
        }
        const [[row]] = await conn.query('SELECT * FROM grupo_evento WHERE id_gevento = ?', [id]);
        return (await montarEventos(conn, m, [row]))[0];
      });
    },

    async apagarEvento(m, id) {
      exigirGrupo(m, true);
      return transacao(async (conn) => {
        const e = await eventoDoGrupo(conn, m, id, true);
        await conn.query('DELETE FROM grupo_evento WHERE id_gevento = ?', [id]);
        if (String(e.data).slice(0, 10) >= hoje()) {
          await notificar(conn, (await componentesIds(conn, m)).filter((x) => x !== m.id_membro), 'Cancelado', `${e.titulo} foi cancelado.`);
        }
      });
    },

    async presenca(m, id, status) {
      exigirGrupo(m);
      if (!['vai', 'nao'].includes(status)) throw new AppError('Resposta inválida.');
      return comConexao(async (conn) => {
        const e = await eventoDoGrupo(conn, m, id);
        if (!e.pedir_presenca) throw new AppError('Este evento não pede confirmação.');
        if (String(e.data).slice(0, 10) < hoje()) throw new AppError('Este evento já passou.');
        await conn.query('INSERT INTO grupo_presenca (id_gevento, id_membro, status, respondido_em) VALUES (?, ?, ?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE status = VALUES(status), respondido_em = VALUES(respondido_em)',
          [id, m.id_membro, status]);
        return (await montarEventos(conn, m, [e]))[0];
      });
    },

    // Membros da igreja para pôr no grupo (só nome e departamento atual).
    async candidatos(m, q) {
      exigirGrupo(m, true);
      const termo = texto(q);
      if (termo.length < 2) return [];
      const like = `%${termo.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
      return comConexao(async (conn) => (await conn.query(
        `SELECT m.id_membro, m.nome, d.nome AS dep_nome FROM membro m LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
         WHERE m.id_igreja = ? AND ${noRol('m')} AND m.nome LIKE ? AND (m.id_departamento IS NULL OR m.id_departamento <> ?) ORDER BY m.nome LIMIT 15`,
        [m.id_igreja, like, m.id_departamento]))[0]);
    },

    // Pôr no grupo muda o departamento da pessoa (cada membro tem um departamento só).
    async adicionarComponente(m, id_membro) {
      exigirGrupo(m, true);
      return transacao(async (conn) => {
        const [[alvo]] = await conn.query(`SELECT id_membro, nome, id_departamento FROM membro WHERE id_membro = ? AND id_igreja = ? AND ${noRol()} FOR UPDATE`, [id_membro, m.id_igreja]);
        if (!alvo) throw new AppError('Membro não encontrado.', 404);
        if (Number(alvo.id_departamento) === Number(m.id_departamento)) throw new AppError('Essa pessoa já está no grupo.', 409);
        const [[reg]] = await conn.query('SELECT 1 AS ok FROM departamento_regente WHERE id_membro = ?', [id_membro]);
        if (reg) throw new AppError('Essa pessoa é regente de outro grupo. Peça à secretaria para trocar.', 409);
        await conn.query('UPDATE membro SET id_departamento = ? WHERE id_membro = ?', [m.id_departamento, id_membro]);
        await sincronizarMembro(conn, id_membro, m.id_igreja, hoje());
        await notificar(conn, [id_membro], 'Bem-vindo ao grupo', `Você agora faz parte do ${m.dep_nome}. Veja a agenda e o hinário do grupo na aba Grupo.`);
        return { id_membro: alvo.id_membro, nome: alvo.nome };
      });
    },

    async removerComponente(m, id_membro) {
      exigirGrupo(m, true);
      if (Number(id_membro) === Number(m.id_membro)) throw new AppError('O regente não sai do próprio grupo por aqui. Fale com a secretaria.', 409);
      return transacao(async (conn) => {
        const [r] = await conn.query('UPDATE membro SET id_departamento = NULL WHERE id_membro = ? AND id_igreja = ? AND id_departamento = ?', [id_membro, m.id_igreja, m.id_departamento]);
        if (r.affectedRows !== 1) throw new AppError('Essa pessoa não está no grupo.', 404);
        await sincronizarMembro(conn, id_membro, m.id_igreja, hoje());
      });
    },

    async hinario(m) {
      exigirGrupo(m);
      const rows = await comConexao(async (conn) => (await conn.query(
        'SELECT hinario, numero, categoria FROM grupo_hino WHERE id_departamento = ? AND id_igreja = ? ORDER BY categoria IS NULL, categoria, numero', [m.id_departamento, m.id_igreja]))[0]);
      const resumos = await hinos.resumos(rows);
      const cat = new Map(rows.map((r) => [`${r.hinario}:${r.numero}`, r.categoria]));
      return resumos.map((h) => ({ ...h, categoria: cat.get(`${h.hinario}:${h.numero}`) ?? null }));
    },

    async porNoHinario(m, body) {
      exigirGrupo(m, true);
      const { hinario, numero } = lerHino(body?.hinario, body?.numero);
      const categoria = body?.categoria ? String(body.categoria) : null;
      if (categoria && !CATEGORIAS.includes(categoria)) throw new AppError('Categoria inválida.');
      if (!await hinos.existe(hinario, numero)) throw new AppError('Hino não encontrado.', 404);
      await comConexao((conn) => conn.query(
        'INSERT INTO grupo_hino (id_departamento, id_igreja, hinario, numero, categoria) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE categoria = VALUES(categoria)',
        [m.id_departamento, m.id_igreja, hinario, numero, categoria]));
      return { hinario, numero, categoria };
    },

    async tirarDoHinario(m, hinarioBruto, numeroBruto) {
      exigirGrupo(m, true);
      const { hinario, numero } = lerHino(hinarioBruto, numeroBruto);
      const [r] = await comConexao((conn) => conn.query('DELETE FROM grupo_hino WHERE id_departamento = ? AND id_igreja = ? AND hinario = ? AND numero = ?', [m.id_departamento, m.id_igreja, hinario, numero]));
      if (r.affectedRows !== 1) throw new AppError('Este hino não está no hinário do grupo.', 404);
    },

    // Salva a estrutura e a cifra do grupo (e põe o hino no hinário do grupo, se ainda não estava).
    async salvarEstrutura(m, hinarioBruto, numeroBruto, body) {
      exigirGrupo(m, true);
      const { hinario, numero } = lerHino(hinarioBruto, numeroBruto);
      const e = lerEstrutura(body);
      const h = await hinos.obter(hinario, numero);
      return transacao(async (conn) => {
        await conn.query(
          `INSERT INTO grupo_hino (id_departamento, id_igreja, hinario, numero, categoria, tom, bpm, compasso, nota, partes, atualizado_em, atualizado_por)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?)
           ON DUPLICATE KEY UPDATE categoria = COALESCE(VALUES(categoria), categoria), tom = VALUES(tom), bpm = VALUES(bpm), compasso = VALUES(compasso),
             nota = VALUES(nota), partes = VALUES(partes), atualizado_em = VALUES(atualizado_em), atualizado_por = VALUES(atualizado_por)`,
          [m.id_departamento, m.id_igreja, hinario, numero, e.categoria ?? null, e.tom, e.bpm, e.compasso, e.nota, JSON.stringify(e.partes), m.id_membro]);
        if (e.avisar) {
          await notificar(conn, (await componentesIds(conn, m)).filter((x) => x !== m.id_membro), 'Cifra atualizada', `${h.titulo}: o regente mudou a estrutura e a cifra.`);
        }
        return { ok: true };
      });
    },
  };
}

export default createGrupoApp();
