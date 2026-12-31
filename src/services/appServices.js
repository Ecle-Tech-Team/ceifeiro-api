import banco from '../repository/connection.js';
import { semCredencial } from '../helpers/fichaMembro.js';
import hinosPadrao, { HINARIOS } from './hinosAdoracao.js';
import { hojeBrasilia } from '../helpers/consentimento.js';
import { createFinancialLedger } from './financasServices.js';

// O que todo membro vê no app (canvas: Adoração, perfis Adorador, Componente e Regente):
// a agenda e os avisos da igreja, os hinos, favoritos, playlists, avisos do app, a carteirinha
// e o pedido do informe anual. Tudo usa o membro da sessão; nada vem do navegador.

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const texto = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const hhmm = (h) => (h == null ? null : String(h).slice(0, 5));
export const HINARIOS_APP = Object.keys(HINARIOS);

export function lerHino(hinario, numero) {
  if (!HINARIOS_APP.includes(hinario)) throw new AppError('Hinário não encontrado.', 404);
  const n = Number(numero);
  if (!Number.isSafeInteger(n) || n < 1 || n > 9999) throw new AppError('Hino não encontrado.', 404);
  return { hinario, numero: n };
}

export function lerPlaylist(body) {
  const nome = texto(body?.nome);
  if (nome.length < 2 || nome.length > 80) throw new AppError('Dê um nome à playlist (até 80 caracteres).');
  const descricao = texto(body?.descricao);
  if (descricao.length > 150) throw new AppError('A descrição passa de 150 caracteres.');
  return { nome, descricao: descricao || null };
}

// Anos que já têm informe: só depois que o ano termina (o informe de 2026 sai em janeiro de 2027).
export function anosInforme(hoje) {
  const atual = Number(hoje.slice(0, 4));
  return [atual - 1, atual - 2, atual - 3];
}

export async function notificar(conn, ids, titulo, mensagem) {
  const lista = [...new Set(ids.map(Number))].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (!lista.length) return;
  await conn.query('INSERT INTO app_notificacao (id_membro, titulo, mensagem) VALUES ?', [lista.map((id) => [id, titulo.slice(0, 120), mensagem.slice(0, 300)])]);
}

export function createApp(database = banco, { hinos = hinosPadrao, hoje = hojeBrasilia, ledger = createFinancialLedger(database) } = {}) {
  async function comConexao(fn) {
    const conn = await database.connect();
    try { return await fn(conn); } finally { await conn.end(); }
  }
  const matrizDe = (m) => m.id_matriz || m.id_igreja;

  // Agenda da igreja: eventos da própria igreja e os globais da rede, mais apresentações de grupos
  // marcadas para aparecer na igreja; avisos dos últimos 30 dias.
  async function igreja(m, { limite = 40 } = {}) {
    const dia = hoje();
    return comConexao(async (conn) => {
      const [eventos] = await conn.query(
        `SELECT id_evento AS id, nome AS titulo, DATE_FORMAT(data_inicio, '%Y-%m-%d') AS data, horario_inicio AS hora, local,
                IF(is_global = 1, 'matriz', 'local') AS origem
         FROM eventos WHERE (id_igreja = ? OR (is_global = 1 AND id_matriz = ?)) AND COALESCE(data_fim, data_inicio) >= ?
         ORDER BY data_inicio, horario_inicio LIMIT ?`, [m.id_igreja, matrizDe(m), dia, limite]);
      const [grupos] = await conn.query(
        `SELECT g.id_gevento AS id, g.titulo, DATE_FORMAT(g.data, '%Y-%m-%d') AS data, g.hora, g.local, g.descricao, d.nome AS dep_nome
         FROM grupo_evento g JOIN departamentos d ON d.id_departamento = g.id_departamento
         WHERE g.id_igreja = ? AND g.na_igreja = 1 AND g.data >= ? ORDER BY g.data, g.hora LIMIT ?`, [m.id_igreja, dia, limite]);
      const [avisos] = await conn.query(
        `SELECT id_aviso AS id, titulo, conteudo, DATE_FORMAT(data_criacao, '%Y-%m-%dT%H:%i:%sZ') AS criado_em, IF(is_global = 1, 'matriz', 'local') AS origem
         FROM avisos WHERE (id_igreja = ? OR (is_global = 1 AND id_matriz = ?)) AND data_criacao >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)
         ORDER BY data_criacao DESC LIMIT 20`, [m.id_igreja, matrizDe(m)]);
      const agenda = [
        ...eventos.map((e) => ({ tipo: 'evento', id: e.id, titulo: e.titulo, data: e.data, hora: hhmm(e.hora), local: e.local, origem: e.origem })),
        ...grupos.map((g) => ({ tipo: 'apresentacao', id: g.id, titulo: g.titulo, data: g.data, hora: hhmm(g.hora), local: g.local, descricao: g.descricao, origem: 'grupo', dep_nome: g.dep_nome })),
      ].sort((a, b) => `${a.data}${a.hora}`.localeCompare(`${b.data}${b.hora}`));
      return { agenda, avisos };
    });
  }

  async function marcados(conn, id_membro) {
    const [fav] = await conn.query('SELECT hinario, numero FROM membro_favorito WHERE id_membro = ?', [id_membro]);
    return new Set(fav.map((f) => `${f.hinario}:${f.numero}`));
  }

  return {
    igreja,

    async inicio(m) {
      const { agenda, avisos } = await igreja(m, { limite: 6 });
      const extra = await comConexao(async (conn) => {
        const [recentes] = await conn.query('SELECT hinario, numero FROM membro_recente WHERE id_membro = ? ORDER BY visto_em DESC LIMIT 6', [m.id_membro]);
        const [playlists] = await conn.query(
          `SELECT p.id_playlist, p.nome, p.descricao, COUNT(h.numero) AS n FROM membro_playlist p LEFT JOIN membro_playlist_hino h ON h.id_playlist = p.id_playlist
           WHERE p.id_membro = ? GROUP BY p.id_playlist ORDER BY p.criado_em DESC LIMIT 6`, [m.id_membro]);
        const [[{ nao_lidas }]] = await conn.query('SELECT COUNT(*) AS nao_lidas FROM app_notificacao WHERE id_membro = ? AND lida = 0', [m.id_membro]);
        return { recentes, playlists, nao_lidas };
      });
      return { agenda, avisos, recentes: await hinos.resumos(extra.recentes), playlists: extra.playlists.map((p) => ({ ...p, n: Number(p.n) })), nao_lidas: Number(extra.nao_lidas) };
    },

    async listarHinos(m, hinario, q) {
      if (!HINARIOS_APP.includes(hinario)) throw new AppError('Hinário não encontrado.', 404);
      const lista = q ? await hinos.buscar(q, [hinario], 200) : await hinos.listar(hinario);
      const fav = await comConexao((conn) => marcados(conn, m.id_membro));
      return lista.map((h) => ({ ...h, fav: fav.has(`${h.hinario}:${h.numero}`) }));
    },

    async buscar(m, q) {
      const lista = await hinos.buscar(q, [m.hinario || 'harpa', ...HINARIOS_APP.filter((h) => h !== (m.hinario || 'harpa'))]);
      const fav = await comConexao((conn) => marcados(conn, m.id_membro));
      return lista.map((h) => ({ ...h, fav: fav.has(`${h.hinario}:${h.numero}`) }));
    },

    // Hino aberto: entra nos "vistos recentemente". Quem é de grupo vê a estrutura e a cifra do grupo.
    async hino(m, hinarioBruto, numeroBruto) {
      const { hinario, numero } = lerHino(hinarioBruto, numeroBruto);
      const h = await hinos.obter(hinario, numero);
      return comConexao(async (conn) => {
        await conn.query('INSERT INTO membro_recente (id_membro, hinario, numero, visto_em) VALUES (?, ?, ?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE visto_em = UTC_TIMESTAMP()', [m.id_membro, hinario, numero]);
        await conn.query('DELETE FROM membro_recente WHERE id_membro = ? AND visto_em < (SELECT corte FROM (SELECT visto_em AS corte FROM membro_recente WHERE id_membro = ? ORDER BY visto_em DESC LIMIT 1 OFFSET 29) x)', [m.id_membro, m.id_membro]);
        const [[fav]] = await conn.query('SELECT 1 AS ok FROM membro_favorito WHERE id_membro = ? AND hinario = ? AND numero = ?', [m.id_membro, hinario, numero]);
        let grupo = null;
        if (m.perfil !== 'adorador') {
          const [[g]] = await conn.query(
            `SELECT g.id_ghino, g.categoria, g.tom, g.bpm, g.compasso, g.nota, g.partes, DATE_FORMAT(g.atualizado_em, '%Y-%m-%dT%H:%i:%sZ') AS atualizado_em, a.nome AS atualizado_por
             FROM grupo_hino g LEFT JOIN membro a ON a.id_membro = g.atualizado_por
             WHERE g.id_departamento = ? AND g.id_igreja = ? AND g.hinario = ? AND g.numero = ?`, [m.id_departamento, m.id_igreja, hinario, numero]);
          if (g) grupo = { ...g, partes: typeof g.partes === 'string' ? JSON.parse(g.partes) : g.partes };
        }
        const [listas] = await conn.query('SELECT id_playlist, nome FROM membro_playlist WHERE id_membro = ? ORDER BY nome', [m.id_membro]);
        return { ...h, fav: !!fav, grupo, playlists: listas };
      });
    },

    async favoritar(m, hinarioBruto, numeroBruto, ligar) {
      const { hinario, numero } = lerHino(hinarioBruto, numeroBruto);
      if (ligar && !await hinos.existe(hinario, numero)) throw new AppError('Hino não encontrado.', 404);
      await comConexao((conn) => (ligar
        ? conn.query('INSERT IGNORE INTO membro_favorito (id_membro, hinario, numero) VALUES (?, ?, ?)', [m.id_membro, hinario, numero])
        : conn.query('DELETE FROM membro_favorito WHERE id_membro = ? AND hinario = ? AND numero = ?', [m.id_membro, hinario, numero])));
      return { fav: !!ligar };
    },

    async favoritos(m) {
      const rows = await comConexao(async (conn) => (await conn.query('SELECT hinario, numero FROM membro_favorito WHERE id_membro = ? ORDER BY criado_em DESC', [m.id_membro]))[0]);
      return (await hinos.resumos(rows)).map((h) => ({ ...h, fav: true }));
    },

    async playlists(m) {
      return comConexao(async (conn) => {
        const [pl] = await conn.query('SELECT id_playlist, nome, descricao FROM membro_playlist WHERE id_membro = ? ORDER BY criado_em DESC', [m.id_membro]);
        const [itens] = await conn.query(
          'SELECT h.id_playlist, h.hinario, h.numero FROM membro_playlist_hino h JOIN membro_playlist p ON p.id_playlist = h.id_playlist WHERE p.id_membro = ? ORDER BY h.criado_em', [m.id_membro]);
        const resumos = await hinos.resumos(itens);
        const chave = (h) => `${h.hinario}:${h.numero}`;
        const porChave = new Map(resumos.map((h) => [chave(h), h]));
        return pl.map((p) => ({ ...p, hinos: itens.filter((i) => i.id_playlist === p.id_playlist).map((i) => porChave.get(chave(i))).filter(Boolean) }));
      });
    },

    async criarPlaylist(m, body) {
      const p = lerPlaylist(body);
      return comConexao(async (conn) => {
        const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM membro_playlist WHERE id_membro = ?', [m.id_membro]);
        if (n >= 50) throw new AppError('Você já tem 50 playlists.');
        const [r] = await conn.query('INSERT INTO membro_playlist (id_membro, nome, descricao) VALUES (?, ?, ?)', [m.id_membro, p.nome, p.descricao]);
        return { id_playlist: r.insertId, ...p, hinos: [] };
      });
    },

    async apagarPlaylist(m, id) {
      const [r] = await comConexao((conn) => conn.query('DELETE FROM membro_playlist WHERE id_playlist = ? AND id_membro = ?', [id, m.id_membro]));
      if (r.affectedRows !== 1) throw new AppError('Playlist não encontrada.', 404);
    },

    async hinoNaPlaylist(m, id, hinarioBruto, numeroBruto, por) {
      const { hinario, numero } = lerHino(hinarioBruto, numeroBruto);
      if (por && !await hinos.existe(hinario, numero)) throw new AppError('Hino não encontrado.', 404);
      return comConexao(async (conn) => {
        const [[p]] = await conn.query('SELECT id_playlist, nome FROM membro_playlist WHERE id_playlist = ? AND id_membro = ?', [id, m.id_membro]);
        if (!p) throw new AppError('Playlist não encontrada.', 404);
        if (por) {
          const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM membro_playlist_hino WHERE id_playlist = ?', [id]);
          if (n >= 200) throw new AppError('A playlist já tem 200 hinos.');
          await conn.query('INSERT IGNORE INTO membro_playlist_hino (id_playlist, hinario, numero) VALUES (?, ?, ?)', [id, hinario, numero]);
        } else {
          await conn.query('DELETE FROM membro_playlist_hino WHERE id_playlist = ? AND hinario = ? AND numero = ?', [id, hinario, numero]);
        }
        return { nome: p.nome };
      });
    },

    async notificacoes(m) {
      return comConexao(async (conn) => {
        const [rows] = await conn.query(
          "SELECT id_notif, titulo, mensagem, lida, DATE_FORMAT(criado_em, '%Y-%m-%dT%H:%i:%sZ') AS criado_em FROM app_notificacao WHERE id_membro = ? ORDER BY criado_em DESC, id_notif DESC LIMIT 50", [m.id_membro]);
        await conn.query('UPDATE app_notificacao SET lida = 1 WHERE id_membro = ? AND lida = 0', [m.id_membro]);
        return rows.map((r) => ({ ...r, lida: !!r.lida }));
      });
    },

    async carteirinha(m) {
      return comConexao(async (conn) => {
        const [[row]] = await conn.query(
          `SELECT m.nome, m.cod_membro, DATE_FORMAT(m.birth, '%Y-%m-%d') AS birth, m.vinculo, m.cargo, m.batismo, m.consagrado_em, m.situacao,
                  d.nome AS departamento, i.nome AS igreja, i.setor,
                  (SELECT u.nome FROM user u WHERE u.id_igreja = m.id_igreja AND u.cargo IN ('Pastor', 'Pastor Matriz') ORDER BY u.cargo = 'Pastor Matriz' DESC, u.id_user LIMIT 1) AS pastor
           FROM membro m JOIN igreja i ON i.id_igreja = m.id_igreja LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
           WHERE m.id_membro = ? AND m.id_igreja = ?`, [m.id_membro, m.id_igreja]);
        // credencial: a tela mostra a credencial de obreiro junto da carteirinha.
        return row && { ...row, credencial: !semCredencial(row) };
      });
    },

    // Informe: pedido → a tesouraria prepara (marca o envio no Ceifeiro) → pronto para ver no app.
    async informes(m) {
      const anos = anosInforme(hoje());
      return comConexao(async (conn) => {
        const [pedidos] = await conn.query("SELECT ano, DATE_FORMAT(criado_em, '%Y-%m-%dT%H:%i:%sZ') AS pedido_em FROM informe_pedido WHERE id_membro = ?", [m.id_membro]);
        const [envios] = await conn.query("SELECT ano, DATE_FORMAT(enviado_em, '%Y-%m-%dT%H:%i:%sZ') AS pronto_em FROM informe_envio WHERE id_membro = ? AND id_igreja = ?", [m.id_membro, m.id_igreja]);
        const ped = new Map(pedidos.map((p) => [Number(p.ano), p.pedido_em]));
        const env = new Map(envios.map((e) => [Number(e.ano), e.pronto_em]));
        const todos = [...new Set([...anos, ...ped.keys(), ...env.keys()])].sort((a, b) => b - a);
        return {
          anos,
          igreja: m.igreja_nome,
          lista: todos.map((ano) => ({ ano, pedido_em: ped.get(ano) ?? null, pronto_em: env.get(ano) ?? null, status: env.has(ano) ? 'pronto' : ped.has(ano) ? 'preparo' : 'nenhum' })),
        };
      });
    },

    async pedirInforme(m, anoBruto) {
      const ano = Number(anoBruto);
      if (!anosInforme(hoje()).includes(ano)) throw new AppError('Escolha um ano que já terminou.');
      return comConexao(async (conn) => {
        const [[env]] = await conn.query('SELECT 1 AS ok FROM informe_envio WHERE id_membro = ? AND id_igreja = ? AND ano = ?', [m.id_membro, m.id_igreja, ano]);
        if (env) throw new AppError('O informe deste ano já está pronto.', 409);
        await conn.query('INSERT IGNORE INTO informe_pedido (id_membro, ano) VALUES (?, ?)', [m.id_membro, ano]);
        return { ano, status: 'preparo' };
      });
    },

    // O informe só abre depois que a tesouraria registrou o envio daquele ano.
    async verInforme(m, anoBruto) {
      const ano = Number(anoBruto);
      if (!Number.isSafeInteger(ano)) throw new AppError('Ano inválido.');
      const pronto = await comConexao(async (conn) => (await conn.query('SELECT 1 AS ok FROM informe_envio WHERE id_membro = ? AND id_igreja = ? AND ano = ?', [m.id_membro, m.id_igreja, ano]))[0][0]);
      if (!pronto) throw new AppError('O informe deste ano ainda não está pronto.', 404);
      const dados = await ledger.getInformes(m.id_igreja, ano);
      const meu = dados?.contribuintes.find((c) => Number(c.id_membro) === Number(m.id_membro));
      if (!meu) throw new AppError('Não há contribuições registradas com o seu nome neste ano.', 404);
      const { contribuintes, sem_contribuinte, ...igreja } = dados;
      return { ...igreja, contribuinte: meu };
    },
  };
}

export default createApp();
