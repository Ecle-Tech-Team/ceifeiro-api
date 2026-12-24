import { createHash, randomBytes, randomInt } from 'node:crypto';
import banco from '../repository/connection.js';
import { hashPassword, verifyPassword } from '../helpers/password.js';

// Acesso do membro ao app (canvas: Onboarding e Acesso ao app).
// Três entradas: o convite da secretaria (código + data de nascimento do cadastro), o login com
// celular e senha, e o pedido de acesso de quem não tem convite (a secretaria confere).
// O perfil vem do departamento: grupo de louvor → Componente ou Regente; o resto → Adorador.

export class AcessoError extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}

export const VALIDADE_CONVITE_DIAS = 7;
export const TENTATIVAS_CONVITE = 3;
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I, que confundem
const DUMMY_HASH = `$scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;

const texto = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
export const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

export function gerarCodigo(rand = randomInt) {
  let c = '';
  for (let i = 0; i < 6; i++) c += ALFABETO[rand(ALFABETO.length)];
  return c;
}

export function lerCodigo(v) {
  const c = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 6) throw new AcessoError('O código tem 6 letras e números.');
  return c;
}

export function dataValida(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && a >= 1900;
}

export function lerCelular(v) {
  const d = soDigitos(v);
  if (d.length < 10 || d.length > 11) throw new AcessoError('Informe o celular com DDD.');
  return d;
}

// Regra do desenho: pelo menos 8 caracteres e um número.
export function lerSenha(v) {
  if (typeof v !== 'string' || v.length < 8 || !/\d/.test(v)) throw new AcessoError('A senha precisa de pelo menos 8 caracteres e um número.');
  if (v.length > 200) throw new AcessoError('Senha longa demais.');
  return v;
}

export const mascararCelular = (d) => (d && d.length >= 10 ? `(${d.slice(0, 2)}) ${d.length === 11 ? `${d[2]}••••` : '••••'}-${d.slice(-4)}` : null);
export const primeiroNome = (nome) => String(nome ?? '').trim().split(/\s+/)[0] || '';

export function perfilDe(row) {
  if (row.dep_tipo === 'louvor') return Number(row.regente_id) === Number(row.id_membro) ? 'regente' : 'componente';
  return 'adorador';
}

export function lerPedido(body) {
  const id_igreja = Number(body?.id_igreja);
  if (!Number.isSafeInteger(id_igreja) || id_igreja < 1) throw new AcessoError('Escolha a sua igreja.');
  const nome = texto(body?.nome);
  if (nome.length < 3 || nome.length > 150) throw new AcessoError('Informe o nome completo.');
  if (!dataValida(body?.nascimento)) throw new AcessoError('Informe a data de nascimento.');
  const celular = lerCelular(body?.celular);
  const tipo = ['membro', 'congregado', 'visitante'].includes(body?.tipo) ? body.tipo : null;
  if (!tipo) throw new AcessoError('Diga se você é membro, congregado ou visitante.');
  if (body?.aceite !== true) throw new AcessoError('Para enviar o pedido, aceite os termos e a política de privacidade.');
  return { id_igreja, nome, nascimento: body.nascimento, celular, tipo };
}

// Membro + departamento + regente + igreja: tudo o que o app precisa saber de quem entrou.
export const SQL_MEMBRO = `
  SELECT m.id_membro, m.cod_membro, m.nome, m.birth, m.numero, m.id_igreja, m.id_departamento,
         d.nome AS dep_nome, d.tipo AS dep_tipo, r.id_membro AS regente_id,
         i.nome AS igreja_nome, i.cidade AS igreja_cidade, i.id_matriz
  FROM membro m
  JOIN igreja i ON i.id_igreja = m.id_igreja
  LEFT JOIN departamentos d ON d.id_departamento = m.id_departamento
  LEFT JOIN departamento_regente r ON r.id_departamento = m.id_departamento AND r.id_igreja = m.id_igreja`;

export function createAppAcesso(database = banco, { now = () => new Date(), rand = randomInt } = {}) {
  async function comConexao(fn) {
    const conn = await database.connect();
    try { return await fn(conn); } finally { await conn.end(); }
  }

  async function conviteAtivo(conn, codigo, lock = false) {
    const [[c]] = await conn.query(
      `SELECT c.id_convite, c.id_membro, c.id_igreja, c.tentativas, c.status, c.expira_em, m.nome, m.birth, m.numero,
              i.nome AS igreja_nome, i.cidade AS igreja_cidade
       FROM app_convite c JOIN membro m ON m.id_membro = c.id_membro JOIN igreja i ON i.id_igreja = c.id_igreja
       WHERE c.codigo = ?${lock ? ' FOR UPDATE' : ''}`, [codigo]);
    if (!c || c.status === 'usado' || c.status === 'cancelado' || new Date(c.expira_em) <= now()) {
      throw new AcessoError('Código não encontrado ou vencido. Os convites valem por 7 dias. Peça um novo à secretaria.', 404);
    }
    if (c.status === 'bloqueado' || c.tentativas <= 0) throw new AcessoError('Convite bloqueado por segurança. Peça um novo à secretaria.', 423, { tentativas: 0 });
    return c;
  }

  return {
    // 3 · Convite encontrado: mostra a igreja e o primeiro nome, nada mais.
    async validarConvite(codigoBruto) {
      const codigo = lerCodigo(codigoBruto);
      return comConexao(async (conn) => {
        const c = await conviteAtivo(conn, codigo);
        return { igreja: c.igreja_nome, cidade: c.igreja_cidade, primeiro: primeiroNome(c.nome), tentativas: c.tentativas };
      });
    },

    // 4 · Nascimento: confere com o cadastro; 3 erros bloqueiam o convite.
    async confirmarNascimento(codigoBruto, nascimento) {
      const codigo = lerCodigo(codigoBruto);
      if (!dataValida(nascimento)) throw new AcessoError('Informe a data de nascimento.');
      return comConexao(async (conn) => {
        await conn.beginTransaction();
        let c;
        try {
          c = await conviteAtivo(conn, codigo, true);
          if (String(c.birth).slice(0, 10) !== nascimento) {
            const restam = c.tentativas - 1;
            await conn.query("UPDATE app_convite SET tentativas = ?, status = IF(? <= 0, 'bloqueado', status) WHERE id_convite = ?", [restam, restam, c.id_convite]);
            await conn.commit();
            throw new AcessoError(restam > 0 ? 'A data não confere com o cadastro.' : 'Convite bloqueado por segurança. Peça um novo à secretaria.', restam > 0 ? 400 : 423, { tentativas: Math.max(0, restam) });
          }
          await conn.commit();
        } catch (error) {
          await conn.rollback().catch(() => {}); // sem efeito depois do commit
          throw error;
        }
        const celular = soDigitos(c.numero);
        const [[conta]] = await conn.query('SELECT id_acesso FROM membro_acesso WHERE id_membro = ?', [c.id_membro]);
        return { id_convite: c.id_convite, nome: c.nome, primeiro: primeiroNome(c.nome), celular: mascararCelular(celular), semCelular: celular.length < 10, jaTemConta: !!conta };
      });
    },

    // 5 · Criar acesso: o celular vem do cadastro; a senha é nova. Com conta antiga, troca a senha.
    async criarAcesso(id_convite, senhaBruta, aceite) {
      const senha = lerSenha(senhaBruta);
      if (aceite !== true) throw new AcessoError('Para criar o acesso, aceite os termos e a política de privacidade.');
      const hash = await hashPassword(senha, { allowShort: true });
      return comConexao(async (conn) => {
        await conn.beginTransaction();
        try {
          const [[c]] = await conn.query(
            "SELECT c.id_convite, c.id_membro, c.id_igreja, c.status, c.expira_em, m.numero FROM app_convite c JOIN membro m ON m.id_membro = c.id_membro WHERE c.id_convite = ? FOR UPDATE", [id_convite]);
          if (!c || c.status !== 'ativo' || new Date(c.expira_em) <= now()) throw new AcessoError('Este convite não vale mais. Peça um novo à secretaria.', 410);
          const celular = soDigitos(c.numero);
          if (celular.length < 10 || celular.length > 11) throw new AcessoError('O seu cadastro está sem celular. Fale com a secretaria para completar.', 409);
          const [[outro]] = await conn.query('SELECT id_membro FROM membro_acesso WHERE celular = ? AND id_membro <> ?', [celular, c.id_membro]);
          if (outro) throw new AcessoError('Este celular já tem acesso com outro cadastro. Fale com a secretaria.', 409);
          await conn.query(
            `INSERT INTO membro_acesso (id_membro, id_igreja, celular, senha, termos_em) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE celular = VALUES(celular), senha = VALUES(senha), session_version = session_version + 1, termos_em = VALUES(termos_em)`,
            [c.id_membro, c.id_igreja, celular, hash]);
          await conn.query("UPDATE app_convite SET status = 'usado' WHERE id_convite = ?", [c.id_convite]);
          await conn.query("UPDATE app_convite SET status = 'cancelado' WHERE id_membro = ? AND status = 'ativo'", [c.id_membro]);
          const [[conta]] = await conn.query('SELECT id_acesso, id_igreja, session_version FROM membro_acesso WHERE id_membro = ?', [c.id_membro]);
          await conn.commit();
          return conta;
        } catch (error) { await conn.rollback(); throw error; }
      });
    },

    // 8 · Entrar: celular + senha. Mesmo custo para celular sem conta.
    async login(celularBruto, senha) {
      const celular = soDigitos(celularBruto);
      const conta = await comConexao(async (conn) => {
        const [[row]] = await conn.query('SELECT id_acesso, id_igreja, senha, session_version FROM membro_acesso WHERE celular = ?', [celular]);
        return row;
      });
      if (!conta) { await verifyPassword(String(senha ?? ''), DUMMY_HASH); return null; }
      if (!await verifyPassword(String(senha ?? ''), conta.senha)) return null;
      await comConexao((conn) => conn.query('UPDATE membro_acesso SET ultimo_acesso = UTC_TIMESTAMP() WHERE id_acesso = ?', [conta.id_acesso]));
      return { id_acesso: conta.id_acesso, id_igreja: conta.id_igreja, session_version: conta.session_version };
    },

    async sair(id_acesso, versao) {
      return comConexao(async (conn) => {
        const [r] = await conn.query('UPDATE membro_acesso SET session_version = session_version + 1 WHERE id_acesso = ? AND session_version = ?', [id_acesso, versao]);
        return r.affectedRows === 1;
      });
    },

    // Sessão do app: confere a conta e devolve o membro com o perfil atual (o departamento pode mudar).
    async sessao(id_acesso, id_igreja, versao) {
      return comConexao(async (conn) => {
        const [[a]] = await conn.query('SELECT id_acesso, id_membro, id_igreja, session_version, hinario, notificacoes FROM membro_acesso WHERE id_acesso = ?', [id_acesso]);
        if (!a || Number(a.id_igreja) !== Number(id_igreja) || Number(a.session_version) !== Number(versao)) return null;
        const [[m]] = await conn.query(`${SQL_MEMBRO} WHERE m.id_membro = ? AND m.id_igreja = ?`, [a.id_membro, a.id_igreja]);
        if (!m) return null;
        return { ...m, id_acesso: a.id_acesso, session_version: a.session_version, hinario: a.hinario, notificacoes: !!a.notificacoes, perfil: perfilDe(m) };
      });
    },

    async preferencias(id_acesso, body) {
      const campos = [];
      const valores = [];
      if (body?.hinario !== undefined) {
        if (!['harpa', 'ccb'].includes(body.hinario)) throw new AcessoError('Hinário inválido.');
        campos.push('hinario = ?'); valores.push(body.hinario);
      }
      if (body?.notificacoes !== undefined) { campos.push('notificacoes = ?'); valores.push(body.notificacoes ? 1 : 0); }
      if (!campos.length) throw new AcessoError('Nada para mudar.');
      await comConexao((conn) => conn.query(`UPDATE membro_acesso SET ${campos.join(', ')} WHERE id_acesso = ?`, [...valores, id_acesso]));
    },

    // 9 · Buscar a igreja: nome ou cidade, poucos resultados.
    async buscarIgrejas(q) {
      const termo = texto(q);
      if (termo.length < 3) return [];
      const like = `%${termo.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
      return comConexao(async (conn) => {
        const [rows] = await conn.query('SELECT id_igreja, nome, cidade FROM igreja WHERE nome LIKE ? OR cidade LIKE ? ORDER BY nome LIMIT 10', [like, like]);
        return rows;
      });
    },

    // 10 · Pedir acesso. Devolve o token que o celular guarda para acompanhar o pedido.
    async pedir(body) {
      const p = lerPedido(body);
      const token = randomBytes(24).toString('hex');
      await comConexao(async (conn) => {
        const [[ig]] = await conn.query('SELECT id_igreja FROM igreja WHERE id_igreja = ?', [p.id_igreja]);
        if (!ig) throw new AcessoError('Igreja não encontrada.', 404);
        const [[aberto]] = await conn.query("SELECT COUNT(*) AS n FROM app_pedido WHERE id_igreja = ? AND celular = ? AND status = 'pendente'", [p.id_igreja, p.celular]);
        if (aberto.n > 0) throw new AcessoError('Já existe um pedido com este celular esperando a secretaria.', 409);
        await conn.query('INSERT INTO app_pedido (id_igreja, nome, nascimento, celular, tipo, token_hash) VALUES (?, ?, ?, ?, ?, ?)',
          [p.id_igreja, p.nome, p.nascimento, p.celular, p.tipo, sha256(token)]);
      });
      return { token };
    },

    async statusPedido(token) {
      if (!/^[a-f0-9]{48}$/.test(String(token ?? ''))) throw new AcessoError('Pedido não encontrado.', 404);
      return comConexao(async (conn) => {
        const [[p]] = await conn.query(
          'SELECT p.status, p.mensagem, p.criado_em, p.nome, i.nome AS igreja FROM app_pedido p JOIN igreja i ON i.id_igreja = p.id_igreja WHERE p.token_hash = ?', [sha256(token)]);
        if (!p) throw new AcessoError('Pedido não encontrado.', 404);
        return { status: p.status, mensagem: p.mensagem, criado_em: p.criado_em, primeiro: primeiroNome(p.nome), igreja: p.igreja };
      });
    },

    gerarCodigo: () => gerarCodigo(rand),
  };
}

export default createAppAcesso();
