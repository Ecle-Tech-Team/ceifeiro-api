import banco from '../repository/connection.js';
import { noRol } from '../helpers/fichaMembro.js';
import { AcessoError, VALIDADE_CONVITE_DIAS, gerarCodigo, perfilDe, primeiroNome, soDigitos } from './appAcessoServices.js';
import { notificar } from './appServices.js';

// Acesso ao app, no Ceifeiro (canvas: Acesso ao app). O pastor convida membros (WhatsApp ou QR),
// confere os pedidos de quem não tinha convite e pode tirar o acesso de alguém.
// Toda consulta usa a igreja da sessão.

const MAX_MENSAGEM = 300;
const texto = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Confere o pedido com o cadastro: mesmo nome e nascimento; o celular pode ser outro.
export function conferir(pedido, membros) {
  const nome = semAcento(pedido.nome);
  const achado = membros.find((m) => semAcento(m.nome) === nome && String(m.birth).slice(0, 10) === String(pedido.nascimento).slice(0, 10));
  if (!achado) return { match: 'nao', id_membro: null, cod_membro: null };
  return { match: soDigitos(achado.numero) === soDigitos(pedido.celular) ? 'ok' : 'meio', id_membro: achado.id_membro, cod_membro: achado.cod_membro };
}

export function statusMembro(m, agora) {
  if (m.id_acesso) return { status: 'ativo', desde: m.ultimo_acesso ?? m.criado_em };
  const cel = soDigitos(m.numero);
  if (cel.length < 10 || cel.length > 11) return { status: 'semcel' };
  if (m.convite_status === 'ativo' && new Date(m.expira_em) > agora) return { status: 'conv', enviado_em: m.convite_em, expira_em: m.expira_em };
  if (m.convite_status) return { status: 'venc', enviado_em: m.convite_em };
  return { status: 'sem' };
}

export function createAcessoApp(database = banco, { now = () => new Date(), codigo = () => gerarCodigo() } = {}) {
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

  // Novo convite: cancela os anteriores ativos e gera um código que ainda não existe.
  async function convidar(conn, id_membro, id_igreja, id_user) {
    await conn.query("UPDATE app_convite SET status = 'cancelado' WHERE id_membro = ? AND status = 'ativo'", [id_membro]);
    for (let i = 0; i < 8; i++) {
      const c = codigo();
      try {
        await conn.query('INSERT INTO app_convite (id_membro, id_igreja, codigo, expira_em, id_user) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY), ?)',
          [id_membro, id_igreja, c, VALIDADE_CONVITE_DIAS, id_user]);
        return c;
      } catch (e) { if (e?.code !== 'ER_DUP_ENTRY') throw e; }
    }
    throw new AcessoError('Não foi possível gerar o código. Tente de novo.', 500);
  }

  const SQL_LISTA = `
    SELECT m.id_membro, m.nome, m.cod_membro, m.numero, m.birth, m.id_departamento, d.nome AS dep_nome, d.tipo AS dep_tipo, r.id_membro AS regente_id,
           a.id_acesso, DATE_FORMAT(a.ultimo_acesso, '%Y-%m-%dT%H:%i:%sZ') AS ultimo_acesso, DATE_FORMAT(a.criado_em, '%Y-%m-%dT%H:%i:%sZ') AS criado_em,
           c.status AS convite_status, DATE_FORMAT(c.criado_em, '%Y-%m-%dT%H:%i:%sZ') AS convite_em, DATE_FORMAT(c.expira_em, '%Y-%m-%dT%H:%i:%sZ') AS expira_em
    FROM membro m
    LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
    LEFT JOIN departamento_regente r ON r.id_departamento = m.id_departamento AND r.id_igreja = m.id_igreja
    LEFT JOIN membro_acesso a ON a.id_membro = m.id_membro
    LEFT JOIN app_convite c ON c.id_convite = (SELECT MAX(c2.id_convite) FROM app_convite c2 WHERE c2.id_membro = m.id_membro)
    WHERE m.id_igreja = ? AND ${noRol('m')}`;

  return {
    async painel(id_igreja) {
      return comConexao(async (conn) => {
        const [[ig]] = await conn.query('SELECT nome FROM igreja WHERE id_igreja = ?', [id_igreja]);
        const [membros] = await conn.query(`${SQL_LISTA} ORDER BY m.nome`, [id_igreja]);
        const [pedidos] = await conn.query(
          `SELECT id_pedido, nome, DATE_FORMAT(nascimento, '%Y-%m-%d') AS nascimento, celular, tipo, DATE_FORMAT(criado_em, '%Y-%m-%dT%H:%i:%sZ') AS criado_em
           FROM app_pedido WHERE id_igreja = ? AND status = 'pendente' ORDER BY criado_em`, [id_igreja]);
        const agora = now();
        const lista = membros.map((m) => ({
          id_membro: m.id_membro, nome: m.nome, cod_membro: m.cod_membro, departamento: m.dep_nome ?? null,
          perfil: perfilDe(m), celular: soDigitos(m.numero) || null, ...statusMembro(m, agora),
        }));
        const k = { ativos: 0, conv: 0, sem: 0, ped: pedidos.length };
        for (const m of lista) { if (m.status === 'ativo') k.ativos++; else if (m.status === 'conv') k.conv++; else k.sem++; }
        return {
          igreja: ig?.nome ?? '',
          k,
          pedidos: pedidos.map((p) => ({ ...p, ...conferir(p, membros) })),
          membros: lista,
        };
      });
    },

    async convidar(user, id_membro) {
      return transacao(async (conn) => {
        const [[m]] = await conn.query(`SELECT m.id_membro, m.nome, m.numero, a.id_acesso FROM membro m LEFT JOIN membro_acesso a ON a.id_membro = m.id_membro WHERE m.id_membro = ? AND m.id_igreja = ? AND ${noRol('m')} FOR UPDATE`, [id_membro, user.id_igreja]);
        if (!m) throw new AcessoError('Membro não encontrado.', 404);
        const celular = soDigitos(m.numero);
        if (celular.length < 10 || celular.length > 11) throw new AcessoError('Este membro está sem celular no cadastro. Complete o cadastro antes de convidar.', 409);
        const c = await convidar(conn, m.id_membro, user.id_igreja, user.id_user);
        return { id_membro: m.id_membro, nome: m.nome, primeiro: primeiroNome(m.nome), celular, codigo: c, validade_dias: VALIDADE_CONVITE_DIAS, reenvio_senha: !!m.id_acesso };
      });
    },

    // Convite em lote: quem ainda não usa o app, tem celular e não tem convite válido.
    async convidarLote(user) {
      return transacao(async (conn) => {
        const [membros] = await conn.query(`${SQL_LISTA} ORDER BY m.nome FOR UPDATE`, [user.id_igreja]);
        const agora = now();
        const alvo = membros.filter((m) => ['sem', 'venc'].includes(statusMembro(m, agora).status));
        if (alvo.length > 500) throw new AcessoError('São mais de 500 convites de uma vez. Convide por departamento.', 409);
        const saida = [];
        for (const m of alvo) {
          saida.push({ id_membro: m.id_membro, nome: m.nome, primeiro: primeiroNome(m.nome), celular: soDigitos(m.numero), codigo: await convidar(conn, m.id_membro, user.id_igreja, user.id_user) });
        }
        return { convites: saida, validade_dias: VALIDADE_CONVITE_DIAS };
      });
    },

    // Aprovar: o pedido precisa bater com um cadastro. Com "atualizar_celular", o cadastro passa a ter
    // o celular do pedido (o acesso usa sempre o celular do cadastro).
    async aprovar(user, id_pedido, { atualizar_celular = false } = {}) {
      return transacao(async (conn) => {
        const [[p]] = await conn.query("SELECT * FROM app_pedido WHERE id_pedido = ? AND id_igreja = ? AND status = 'pendente' FOR UPDATE", [id_pedido, user.id_igreja]);
        if (!p) throw new AcessoError('Pedido não encontrado ou já decidido.', 404);
        const [membros] = await conn.query(`SELECT id_membro, nome, cod_membro, numero, birth FROM membro WHERE id_igreja = ? AND ${noRol()}`, [user.id_igreja]);
        const cf = conferir(p, membros);
        if (cf.match === 'nao') throw new AcessoError('Este pedido não bate com nenhum cadastro. Cadastre a pessoa em Membros antes de aprovar.', 409);
        if (cf.match === 'meio') {
          if (!atualizar_celular) throw new AcessoError('O celular do pedido é diferente do cadastro. Confirme a troca do celular para aprovar.', 409);
          const [[dono]] = await conn.query('SELECT id_membro FROM membro_acesso WHERE celular = ? AND id_membro <> ?', [soDigitos(p.celular), cf.id_membro]);
          if (dono) throw new AcessoError('Este celular já tem acesso com outro cadastro.', 409);
          await conn.query('UPDATE membro SET numero = ? WHERE id_membro = ? AND id_igreja = ?', [soDigitos(p.celular), cf.id_membro, user.id_igreja]);
        }
        const c = await convidar(conn, cf.id_membro, user.id_igreja, user.id_user);
        await conn.query("UPDATE app_pedido SET status = 'aprovado', id_membro = ?, decidido_em = UTC_TIMESTAMP(), id_user = ? WHERE id_pedido = ?", [cf.id_membro, user.id_user, id_pedido]);
        return { id_membro: cf.id_membro, nome: p.nome, primeiro: primeiroNome(p.nome), celular: soDigitos(p.celular), codigo: c, validade_dias: VALIDADE_CONVITE_DIAS };
      });
    },

    async recusar(user, id_pedido, mensagemBruta) {
      const mensagem = texto(mensagemBruta);
      if (mensagem.length < 5) throw new AcessoError('Escreva uma mensagem para a pessoa.');
      if (mensagem.length > MAX_MENSAGEM) throw new AcessoError(`A mensagem passa de ${MAX_MENSAGEM} caracteres.`);
      const [r] = await comConexao((conn) => conn.query(
        "UPDATE app_pedido SET status = 'recusado', mensagem = ?, decidido_em = UTC_TIMESTAMP(), id_user = ? WHERE id_pedido = ? AND id_igreja = ? AND status = 'pendente'",
        [mensagem, user.id_user, id_pedido, user.id_igreja]));
      if (r.affectedRows !== 1) throw new AcessoError('Pedido não encontrado ou já decidido.', 404);
    },

    // Tira o acesso: apaga a conta do app (favoritos e playlists continuam, ligados ao membro).
    async revogar(user, id_membro) {
      return transacao(async (conn) => {
        const [r] = await conn.query('DELETE a FROM membro_acesso a JOIN membro m ON m.id_membro = a.id_membro WHERE a.id_membro = ? AND m.id_igreja = ?', [id_membro, user.id_igreja]);
        await conn.query("UPDATE app_convite c JOIN membro m ON m.id_membro = c.id_membro SET c.status = 'cancelado' WHERE c.id_membro = ? AND m.id_igreja = ? AND c.status = 'ativo'", [id_membro, user.id_igreja]);
        if (r.affectedRows !== 1) throw new AcessoError('Este membro não tem acesso ao app.', 404);
      });
    },

    async pedidosInforme(id_igreja, ano) {
      return comConexao(async (conn) => (await conn.query('SELECT p.id_membro FROM informe_pedido p JOIN membro m ON m.id_membro = p.id_membro WHERE m.id_igreja = ? AND p.ano = ?', [id_igreja, ano]))[0].map((r) => Number(r.id_membro)));
    },

    // Avisa no app quem pediu o informe daquele ano, quando a tesouraria registra o envio.
    async informePronto(id_igreja, id_membro, ano) {
      await comConexao(async (conn) => {
        const [[p]] = await conn.query('SELECT 1 AS ok FROM informe_pedido p JOIN membro m ON m.id_membro = p.id_membro WHERE p.id_membro = ? AND p.ano = ? AND m.id_igreja = ?', [id_membro, ano, id_igreja]);
        if (p) await notificar(conn, [id_membro], 'Informe anual pronto', `O seu informe de ${ano} está pronto. Abra em Mais › Informe anual.`);
      });
    },
  };
}

export default createAcessoApp();
