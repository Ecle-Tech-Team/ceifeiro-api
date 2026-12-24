import banco from '../repository/connection.js';
import { ENTRADAS, SAIDAS } from './categoriasFinancas.js';

// Orçamento anual da igreja: quanto planeja receber e gastar por categoria, comparado com o que já foi lançado.
// A igreja vem sempre da sessão; o valor é do ano todo (o front calcula o ritmo esperado pelo dia do ano).

export class OrcamentoError extends Error {}

const MAX_CENTAVOS = 9999999999; // R$ 99.999.999,99

// Ano válido: de 2000 até o próximo (o orçamento de janeiro é feito em dezembro).
export function lerAno(valor, anoAtual) {
  const ano = Number(valor);
  if (!Number.isInteger(ano) || ano < 2000 || ano > anoAtual + 1) throw new OrcamentoError('Ano inválido.');
  return ano;
}

// Valor em reais com até 2 casas, sem negativos. Devolve centavos (inteiro) para não somar com erro de ponto flutuante.
export function centavos(valor) {
  if (valor === '' || valor == null) return 0;
  const texto = typeof valor === 'number' ? String(valor) : String(valor).trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(texto)) throw new OrcamentoError('Valor inválido no orçamento.');
  const [inteiro, frac = ''] = texto.split('.');
  const c = Number(inteiro) * 100 + Number(frac.padEnd(2, '0'));
  if (c > MAX_CENTAVOS) throw new OrcamentoError('Valor alto demais no orçamento.');
  return c;
}

// Corpo do PUT: { entradas: { categoria: valor }, saidas: { categoria: valor } }. Categoria fora da lista é recusada;
// valor zero ou vazio tira a categoria do orçamento.
export function lerOrcamento(body) {
  const linhas = [];
  for (const [chave, tipo, lista] of [['entradas', 'Entrada', ENTRADAS], ['saidas', 'Saída', SAIDAS]]) {
    const obj = body?.[chave] ?? {};
    if (typeof obj !== 'object' || Array.isArray(obj)) throw new OrcamentoError('Orçamento inválido.');
    for (const [categoria, valor] of Object.entries(obj)) {
      if (!lista.includes(categoria)) throw new OrcamentoError(`Categoria inválida: ${categoria}.`);
      const c = centavos(valor);
      if (c > 0) linhas.push({ tipo, categoria, centavos: c });
    }
  }
  if (!linhas.length) throw new OrcamentoError('Preencha pelo menos um valor.');
  return linhas;
}

const reais = c => Math.round(c) / 100;
const emCentavos = v => Math.round(Number(v) * 100);

// Linhas para a tela: categorias com valor previsto ou já lançado, na ordem da lista do tipo.
function montar(lista, previsto, realizado) {
  const nomes = [...lista, ...Object.keys(previsto), ...Object.keys(realizado)].filter((n, i, a) => a.indexOf(n) === i);
  return nomes
    .filter(n => (previsto[n] ?? 0) > 0 || (realizado[n] ?? 0) > 0)
    .map(n => ({ categoria: n, previsto: reais(previsto[n] ?? 0), realizado: reais(realizado[n] ?? 0) }));
}

function porCategoria(rows, campo) {
  const r = { 'Entrada': {}, 'Saída': {} };
  for (const row of rows) r[row.tipo][row.categoria] = (r[row.tipo][row.categoria] ?? 0) + emCentavos(row[campo]);
  return r;
}

export function createOrcamento(database = banco) {
  async function comConexao(acao) {
    const conn = await database.connect();
    try { return await acao(conn); } finally { await conn.end(); }
  }

  async function ver(id_igreja, ano) {
    return comConexao(async (conn) => {
      const periodo = [id_igreja, `${ano}-01-01`, `${ano + 1}-01-01`];
      const [orc] = await conn.query('SELECT tipo, categoria, valor, atualizado_em FROM orcamento WHERE id_igreja = ? AND ano = ?', [id_igreja, ano]);
      const [real] = await conn.query(`SELECT tipo, categoria, SUM(valor) AS valor FROM financas
        WHERE id_igreja = ? AND data >= ? AND data < ? GROUP BY tipo, categoria`, periodo);
      const prev = porCategoria(orc, 'valor');
      const feito = porCategoria(real, 'valor');
      const dados = {
        ano,
        existe: orc.length > 0,
        atualizado_em: orc.reduce((m, r) => (!m || r.atualizado_em > m ? r.atualizado_em : m), null),
        entradas: montar(ENTRADAS, prev['Entrada'], feito['Entrada']),
        saidas: montar(SAIDAS, prev['Saída'], feito['Saída']),
        sugestao: null,
      };
      if (!dados.existe) {
        // Sugestão para começar: o orçamento do ano anterior; sem ele, o que foi lançado no ano anterior.
        const [orcAnt] = await conn.query('SELECT tipo, categoria, valor FROM orcamento WHERE id_igreja = ? AND ano = ?', [id_igreja, ano - 1]);
        const [realAnt] = orcAnt.length ? [[]] : await conn.query(`SELECT tipo, categoria, SUM(valor) AS valor FROM financas
          WHERE id_igreja = ? AND data >= ? AND data < ? GROUP BY tipo, categoria`, [id_igreja, `${ano - 1}-01-01`, `${ano}-01-01`]);
        const base = orcAnt.length ? 'orcamento' : realAnt.length ? 'realizado' : null;
        const v = porCategoria(orcAnt.length ? orcAnt : realAnt, 'valor');
        // Só categorias que ainda existem na lista do tipo (saídas antigas em categorias de entrada ficam de fora).
        const filtrar = (obj, lista) => Object.fromEntries(Object.entries(obj).filter(([c]) => lista.includes(c)).map(([c, x]) => [c, reais(x)]));
        dados.sugestao = { ano: ano - 1, base, entradas: filtrar(v['Entrada'], ENTRADAS), saidas: filtrar(v['Saída'], SAIDAS) };
      }
      return dados;
    });
  }

  // Troca o orçamento do ano inteiro de uma vez (o que não veio sai).
  async function salvar(id_igreja, ano, linhas) {
    return comConexao(async (conn) => {
      await conn.beginTransaction();
      try {
        await conn.query('DELETE FROM orcamento WHERE id_igreja = ? AND ano = ?', [id_igreja, ano]);
        for (const l of linhas) {
          await conn.query('INSERT INTO orcamento (id_igreja, ano, tipo, categoria, valor) VALUES (?, ?, ?, ?, ?)',
            [id_igreja, ano, l.tipo, l.categoria, (l.centavos / 100).toFixed(2)]);
        }
        await conn.commit();
      } catch (error) { await conn.rollback(); throw error; }
    });
  }

  return { ver, salvar };
}

export default createOrcamento();
