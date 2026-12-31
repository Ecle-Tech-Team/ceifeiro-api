// Limites do plano: quantas filiais e quantos membros cabem na assinatura da matriz.
//
// Vale o mais restritivo entre o plano pago e o escolhido (pendente): quem pediu um plano maior só
// ganha o limite novo depois de pagar, e quem pediu um menor já não cresce além dele.
// Sem plano (teste grátis antes de escolher) e cortesia: sem limite. Passar do limite (por exemplo,
// depois de trocar para um plano menor) nunca apaga nada: só impede cadastrar mais.

import { noRol } from '../helpers/fichaMembro.js';

export class LimiteError extends Error {
  constructor(message) { super(message); this.status = 409; this.code = 'PLANO_LIMITE'; }
}

const menor = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));
const numero = valor => (valor === null || valor === undefined ? null : Number(valor));

// Limites que valem para uma linha de assinaturas com os dois planos (p = pago, pp = pendente).
// Devolve null quando não há limite nenhum.
export function limitesVigentes(linha) {
  if (!linha || linha.status === 'cortesia') return null;
  const planos = [
    linha.plano ? { nome: linha.plano_nome, max_filiais: numero(linha.p_max_filiais), max_membros: numero(linha.p_max_membros) } : null,
    linha.plano_pendente ? { nome: linha.pendente_nome, max_filiais: numero(linha.pp_max_filiais), max_membros: numero(linha.pp_max_membros) } : null,
  ].filter(Boolean);
  if (!planos.length) return null;
  // Para cada limite, o plano que restringe mais (o nome vai nas mensagens).
  const limite = campo => planos.reduce((a, b) => (menor(a[campo], b[campo]) === a[campo] ? a : b));
  const f = limite('max_filiais');
  const m = limite('max_membros');
  return { max_filiais: f.max_filiais, max_membros: m.max_membros, plano_filiais: f.nome, plano_membros: m.nome };
}

// Um plano comporta o uso atual da igreja?
export function cabe(plano, uso) {
  const maxF = numero(plano.max_filiais);
  const maxM = numero(plano.max_membros);
  return (maxF === null || uso.filiais <= maxF) && (maxM === null || uso.membros <= maxM);
}

const SQL_ASSINATURA = `
  SELECT a.status, a.plano, a.plano_pendente,
         p.nome AS plano_nome, p.max_filiais AS p_max_filiais, p.max_membros AS p_max_membros,
         pp.nome AS pendente_nome, pp.max_filiais AS pp_max_filiais, pp.max_membros AS pp_max_membros
  FROM assinaturas a
  LEFT JOIN planos p ON p.codigo = a.plano
  LEFT JOIN planos pp ON pp.codigo = a.plano_pendente
  WHERE a.id_igreja = ?`;

export async function matrizDe(conn, id_igreja) {
  const [[igreja]] = await conn.query('SELECT COALESCE(id_matriz, id_igreja) AS id_matriz FROM igreja WHERE id_igreja = ?', [id_igreja]);
  return igreja ? Number(igreja.id_matriz) : null;
}

// Filiais da matriz e membros da rede toda (matriz e filiais). Quem saiu do rol não ocupa lugar no plano.
export async function usoDaRede(conn, id_matriz) {
  const [[{ filiais }]] = await conn.query('SELECT COUNT(*) AS filiais FROM igreja WHERE id_matriz = ?', [id_matriz]);
  const [[{ membros }]] = await conn.query(
    `SELECT COUNT(*) AS membros FROM membro m JOIN igreja i ON i.id_igreja = m.id_igreja WHERE COALESCE(i.id_matriz, i.id_igreja) = ? AND ${noRol('m')}`, [id_matriz]);
  return { filiais: Number(filiais), membros: Number(membros) };
}

export async function limitesDaMatriz(conn, id_matriz, { travar = false } = {}) {
  const [[linha]] = await conn.query(SQL_ASSINATURA + (travar ? ' FOR UPDATE OF a' : ''), [id_matriz]);
  return limitesVigentes(linha);
}

// O menor plano ativo que comporta mais um (filial ou membro), para sugerir a troca.
async function proximoPlano(conn, uso) {
  const [planos] = await conn.query('SELECT nome, max_filiais, max_membros FROM planos WHERE ativo = 1 ORDER BY ordem');
  return planos.find(p => cabe(p, uso))?.nome ?? null;
}

// Chamar dentro da transação que vai cadastrar a filial ou o membro: trava a assinatura da matriz
// (dois cadastros ao mesmo tempo não passam juntos do limite) e recusa quando já está no limite.
export async function garantirLimite(conn, id_matriz, tipo) {
  const limites = await limitesDaMatriz(conn, id_matriz, { travar: true });
  const max = tipo === 'filial' ? limites?.max_filiais : limites?.max_membros;
  if (max === null || max === undefined) return;
  const uso = await usoDaRede(conn, id_matriz);
  const atual = tipo === 'filial' ? uso.filiais : uso.membros;
  if (atual < max) return;
  const proximo = await proximoPlano(conn, tipo === 'filial' ? { ...uso, filiais: uso.filiais + 1 } : { ...uso, membros: uso.membros + 1 });
  const troca = proximo ? ` O plano ${proximo} comporta mais. Só o pastor da matriz troca de plano, na tela Assinatura.` : '';
  if (tipo === 'filial') {
    throw new LimiteError(max === 0
      ? `O plano ${limites.plano_filiais} é para uma igreja só, sem filiais.${troca}`
      : `O plano ${limites.plano_filiais} permite até ${max} ${max === 1 ? 'filial' : 'filiais'}, e a igreja já tem ${atual}.${troca}`);
  }
  throw new LimiteError(`O plano ${limites.plano_membros} permite até ${max.toLocaleString('pt-BR')} membros na rede, e ela já tem ${atual.toLocaleString('pt-BR')}.${troca}`);
}
