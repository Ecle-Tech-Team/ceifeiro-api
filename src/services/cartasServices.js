import banco from '../repository/connection.js';

// Cartas de recomendação, mudança e apresentação (canvas: Cartas).
// O número é sequencial por igreja e ano e fica gravado na carta: é o que a outra igreja confere com a secretaria.

export class CartaError extends Error {}

export const TIPOS = Object.freeze(['rec', 'mud', 'apr']);
export const VALIDADES = Object.freeze([30, 60, 90]);
const MAX_DESTINO = 150;
const MAX_OBS = 500;

export const numeroCarta = (ano, numero) => `${ano}/${String(numero).padStart(3, '0')}`;

// AAAA-MM-DD + dias, sem fuso (datas de calendário).
export function somarDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}

const texto = valor => (typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim() : '');

// Valida o que vem do navegador. O membro ainda é conferido contra a igreja na hora de emitir.
export function lerCarta(body) {
  const { tipo, id_membro, destino, observacao, dias } = body ?? {};
  if (!TIPOS.includes(tipo)) throw new CartaError('Escolha o tipo da carta.');
  if (!/^[1-9]\d*$/.test(String(id_membro ?? ''))) throw new CartaError('Escolha o membro.');
  const para = texto(destino);
  if (para.length < 2) throw new CartaError('Informe a igreja que vai receber a carta.');
  if (para.length > MAX_DESTINO) throw new CartaError(`O nome da igreja passa de ${MAX_DESTINO} caracteres.`);
  if (observacao != null && typeof observacao !== 'string') throw new CartaError('Observação inválida.');
  const obs = (observacao ?? '').trim();
  if (obs.length > MAX_OBS) throw new CartaError(`A observação passa de ${MAX_OBS} caracteres.`);
  const validade = Number(dias);
  if (!VALIDADES.includes(validade)) throw new CartaError('Escolha a validade da carta.');
  return { tipo, id_membro: Number(id_membro), destino: para, observacao: obs || null, dias: validade };
}

const CAMPOS = `c.id_carta, c.ano, c.numero, c.tipo, c.id_membro, m.nome, m.numero AS celular, c.destino, c.observacao,
  c.emitida_em, c.validade, c.emitida_por`;
const formatar = ({ ano, numero, ...c }) => ({ ...c, num: numeroCarta(ano, numero) });

export function createCartas(database = banco) {
  async function listar(id_igreja) {
    const conn = await database.connect();
    try {
      const [[igreja]] = await conn.query('SELECT nome AS igreja, cnpj, endereco, bairro, cidade FROM igreja WHERE id_igreja = ?', [id_igreja]);
      if (!igreja) return null;
      const [rows] = await conn.query(`SELECT ${CAMPOS} FROM carta c JOIN membro m ON m.id_membro = c.id_membro
        WHERE c.id_igreja = ? ORDER BY c.ano DESC, c.numero DESC`, [id_igreja]);
      return { ...igreja, cartas: rows.map(formatar) };
    } finally { await conn.end(); }
  }

  // Emite a carta com o próximo número do ano. O bloqueio na leitura do maior número evita dois iguais;
  // a chave única garante o resto.
  async function emitir(user, dados, hoje) {
    const conn = await database.connect();
    try {
      await conn.beginTransaction();
      const [[membro]] = await conn.query('SELECT id_membro FROM membro WHERE id_membro = ? AND id_igreja = ?', [dados.id_membro, user.id_igreja]);
      if (!membro) throw new CartaError('Membro não encontrado nesta igreja.');
      const ano = Number(hoje.slice(0, 4));
      const [[{ proximo }]] = await conn.query('SELECT COALESCE(MAX(numero), 0) + 1 AS proximo FROM carta WHERE id_igreja = ? AND ano = ? FOR UPDATE', [user.id_igreja, ano]);
      const [res] = await conn.query(`INSERT INTO carta (id_igreja, ano, numero, tipo, id_membro, destino, observacao, emitida_em, validade, id_user, emitida_por, criado_em)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [user.id_igreja, ano, Number(proximo), dados.tipo, dados.id_membro, dados.destino, dados.observacao, hoje, somarDias(hoje, dados.dias), user.id_user, user.nome ?? null]);
      const [[carta]] = await conn.query(`SELECT ${CAMPOS} FROM carta c JOIN membro m ON m.id_membro = c.id_membro WHERE c.id_carta = ?`, [res.insertId]);
      await conn.commit();
      return formatar(carta);
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally { await conn.end(); }
  }

  return { listar, emitir };
}

export default createCartas();
