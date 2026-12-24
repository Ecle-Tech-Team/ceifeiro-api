// Hinos do projeto Adoração, lidos pela API pública dele (ADORACAO_API_URL).
// O Ceifeiro guarda a lista em memória por algumas horas e entrega só número, título, autor e a
// estrutura (estrofes e coro). A letra só sai quando o hino está liberado em hino_liberacao
// (domínio público ou licença da igreja), como no desenho do app.
import banco from '../repository/connection.js';

export const HINARIOS = Object.freeze({
  harpa: { nome: 'Harpa Cristã', caminho: '/hinos/harpa' },
  ccb: { nome: 'Hinário 5 CCB', caminho: '/hinos/ccb' },
  geral: { nome: 'Hinário geral', caminho: '/hinario' },
});

export class HinosError extends Error {
  constructor(message, status = 503) { super(message); this.status = status; }
}

const TTL = 6 * 60 * 60_000;
const semHtml = (texto) => String(texto ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
const chaves = (obj) => Object.keys(obj && typeof obj === 'object' ? obj : {}).sort((a, b) => Number(a) - Number(b));

// Estrofes em ordem; o coro (se houver) vem depois de cada estrofe, como se canta.
export function normalizar(hinario, doc) {
  const numero = Number(doc?.numero);
  if (!Number.isSafeInteger(numero) || numero < 1 || !doc?.titulo) return null;
  const versos = doc.versos ?? doc.verses ?? {};
  const coro = semHtml(doc.coro);
  const partes = [];
  for (const k of chaves(versos)) {
    const linhas = semHtml(versos[k]);
    if (!linhas.length) continue;
    partes.push({ k: 'estrofe', linhas });
    if (coro.length) partes.push({ k: 'coro', linhas: coro });
  }
  if (!partes.length && coro.length) partes.push({ k: 'coro', linhas: coro });
  return { hinario, numero, titulo: String(doc.titulo).trim(), autor: doc.autor ? String(doc.autor).trim() : null, partes };
}

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function createHinos({ baseUrl = process.env.ADORACAO_API_URL, fetcher = globalThis.fetch, now = Date.now, database = banco } = {}) {
  const cache = new Map(); // hinario -> { em, lista, porNumero }
  const pendente = new Map();

  async function baixar(hinario) {
    const info = HINARIOS[hinario];
    if (!info) throw new HinosError('Hinário não encontrado.', 404);
    if (!baseUrl) throw new HinosError('O hinário ainda não está ligado a este Ceifeiro.');
    let resposta;
    try { resposta = await fetcher(`${String(baseUrl).replace(/\/+$/, '')}${info.caminho}`, { signal: AbortSignal.timeout(8000) }); }
    catch { throw new HinosError('O hinário está fora do ar. Tente de novo em instantes.'); }
    if (!resposta.ok) throw new HinosError('O hinário está fora do ar. Tente de novo em instantes.');
    const dados = await resposta.json();
    if (!Array.isArray(dados)) throw new HinosError('O hinário está fora do ar. Tente de novo em instantes.');
    const lista = dados.map((d) => normalizar(hinario, d)).filter(Boolean).sort((a, b) => a.numero - b.numero);
    if (!lista.length) throw new HinosError('O hinário ainda não tem hinos cadastrados.');
    return { em: now(), lista, porNumero: new Map(lista.map((h) => [h.numero, h])) };
  }

  async function carregar(hinario) {
    const atual = cache.get(hinario);
    if (atual && now() - atual.em < TTL) return atual;
    if (!pendente.has(hinario)) {
      pendente.set(hinario, baixar(hinario)
        .then((novo) => { cache.set(hinario, novo); return novo; })
        .catch((erro) => { if (atual) return atual; throw erro; }) // fora do ar: segue com a lista que já tinha
        .finally(() => pendente.delete(hinario)));
    }
    return pendente.get(hinario);
  }

  const resumo = (h) => ({ hinario: h.hinario, numero: h.numero, titulo: h.titulo, autor: h.autor });

  async function liberacao(hinario, numero) {
    const conn = await database.connect();
    try {
      const [[row]] = await conn.query('SELECT base, credito FROM hino_liberacao WHERE hinario = ? AND numero = ?', [hinario, numero]);
      return row ?? null;
    } finally { await conn.end(); }
  }

  return {
    async listar(hinario) {
      return (await carregar(hinario)).lista.map(resumo);
    },
    // Busca por número, título ou autor, sem diferenciar acentos.
    async buscar(termo, hinarios = Object.keys(HINARIOS), limite = 60) {
      const q = semAcento(termo).trim();
      if (!q) return [];
      const saida = [];
      for (const hinario of hinarios) {
        let lista;
        try { ({ lista } = await carregar(hinario)); } catch { continue; }
        for (const h of lista) {
          if (String(h.numero) === q || semAcento(`${h.titulo} ${h.autor ?? ''}`).includes(q)) saida.push(resumo(h));
          if (saida.length >= limite) return saida;
        }
      }
      return saida;
    },
    // Vários hinos de uma vez (favoritos, playlists, agenda); os que não existem mais ficam de fora.
    async resumos(itens) {
      const saida = [];
      for (const { hinario, numero } of itens) {
        let dados;
        try { dados = await carregar(hinario); } catch { saida.push({ hinario, numero: Number(numero), titulo: `Hino nº ${numero}`, autor: null, indisponivel: true }); continue; }
        const h = dados.porNumero.get(Number(numero));
        if (h) saida.push(resumo(h));
      }
      return saida;
    },
    async obter(hinario, numero) {
      const { porNumero } = await carregar(hinario);
      const h = porNumero.get(Number(numero));
      if (!h) throw new HinosError('Hino não encontrado.', 404);
      const lib = await liberacao(hinario, h.numero);
      return {
        ...resumo(h),
        partes: h.partes.map((p) => ({ k: p.k })),
        letra: lib ? h.partes.map((p) => ({ k: p.k, linhas: p.linhas })) : null,
        liberacao: lib ? { base: lib.base, credito: lib.credito } : null,
      };
    },
    async existe(hinario, numero) {
      try { return (await carregar(hinario)).porNumero.has(Number(numero)); } catch { return false; }
    },
  };
}

export default createHinos();
