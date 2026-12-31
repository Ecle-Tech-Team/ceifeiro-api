import banco from '../repository/connection.js';
import { PASTOR_ROLES } from '../helpers/pastorGuard.js';
import { noRol } from '../helpers/fichaMembro.js';
import { limitesDaMatriz } from './limitesServices.js';

// Relatório da rede: os totais da matriz e de cada filial no período, para o Pastor Matriz.
// Sai daqui só número somado por igreja (e o nome do pastor, que a matriz já vê na tela Igrejas).
// Nunca lançamento, descrição, contribuinte ou nome de membro e visitante: test/rede.test.js confere.

export class RelatorioError extends Error {
  constructor(message, status = 400, code = undefined) { super(message); this.status = status; this.code = code; }
}

export const MAX_DIAS = 366;
const DIA = 86_400_000;
const DIAS_ESPERA = 7; // visitante sem contato e pedido sem resposta viram ponto de atenção

const ms = iso => Date.parse(`${iso}T00:00:00Z`);
const iso = t => new Date(t).toISOString().slice(0, 10);
const somarDias = (data, n) => iso(ms(data) + n * DIA);
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // mes de 1 a 12
const ehData = v => /^20\d{2}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(ms(v)) && iso(ms(v)) === v;

// Mesmo dia, n meses depois (ou antes); 31 vira o último dia do mês mais curto.
function somarMeses(data, n) {
  const [a, m, d] = data.split('-').map(Number);
  const total = a * 12 + (m - 1) + n;
  const [ano, mes] = [Math.floor(total / 12), (total % 12) + 1];
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(d, ultimoDia(ano, mes))).padStart(2, '0')}`;
}

function mesesEntre(de, ate) {
  const meses = [];
  for (let m = `${de.slice(0, 7)}-01`; m <= ate; m = somarMeses(m, 1)) meses.push(m.slice(0, 7));
  return meses;
}

// Período pedido e o anterior, do mesmo tamanho, para comparar. Se o período ainda não acabou, o
// anterior para no dia equivalente a hoje: dez dias deste mês se comparam com dez dias do mês passado.
export function lerPeriodo(de, ate, hoje) {
  if (!ehData(de) || !ehData(ate) || de > ate) throw new RelatorioError('Período inválido.');
  const dias = (ms(ate) - ms(de)) / DIA + 1;
  if (dias > MAX_DIAS) throw new RelatorioError('Escolha um período de até um ano.');
  const meses = mesesEntre(de, ate);
  const emCurso = hoje >= de && hoje < ate;
  const mesesInteiros = de.endsWith('-01') && somarDias(ate, 1).endsWith('-01');
  const inicio = mesesInteiros ? somarMeses(de, -meses.length) : somarDias(de, -dias);
  const fim = !emCurso ? somarDias(de, -1) : mesesInteiros ? somarMeses(hoje, -meses.length) : somarDias(hoje, -dias);
  return { de, ate, meses, anterior: { de: inicio, ate: fim } };
}

const DA_REDE = 'id_igreja IN (:ids)';
const IGREJAS = `SELECT i.id_igreja, i.nome, i.setor, i.bairro, i.cidade,
    (SELECT u.nome FROM user u WHERE u.id_igreja = i.id_igreja AND u.cargo IN (:pastores) ORDER BY u.cargo = 'Pastor Matriz' DESC, u.id_user LIMIT 1) AS pastor
  FROM igreja i WHERE i.id_igreja = :matriz OR i.id_matriz = :matriz ORDER BY i.id_igreja <> :matriz, i.nome, i.id_igreja`;

// Como a igreja está hoje, sem depender do período.
const HOJE = [
  `SELECT id_igreja, COUNT(*) AS membros, SUM(vinculo = 'congregado') AS congregados, SUM(novo_convertido = 'Sim') AS novos_convertidos, SUM(id_departamento IS NULL) AS sem_departamento,
      SUM(idade < 12) AS criancas, SUM(idade BETWEEN 12 AND 17) AS adolescentes, SUM(idade BETWEEN 18 AND 29) AS jovens,
      SUM(idade BETWEEN 30 AND 59) AS adultos, SUM(idade >= 60) AS idosos
    FROM (SELECT id_igreja, vinculo, novo_convertido, id_departamento, TIMESTAMPDIFF(YEAR, birth, :hoje) AS idade FROM membro WHERE ${DA_REDE} AND ${noRol()}) m GROUP BY id_igreja`,
  `SELECT m.id_igreja, COUNT(*) AS no_app FROM membro_acesso a JOIN membro m ON m.id_membro = a.id_membro WHERE m.${DA_REDE} GROUP BY m.id_igreja`,
  `SELECT id_igreja, COUNT(*) AS departamentos FROM departamentos WHERE ${DA_REDE} GROUP BY id_igreja`,
  `SELECT id_igreja, COUNT(*) AS pedidos_parados FROM pedidos
    WHERE ${DA_REDE} AND status_pedido = 'Em Andamento' AND data_pedido < :limite GROUP BY id_igreja`,
];

// Por igreja e mês. O cadastro é gravado em UTC e contado no dia de Brasília.
const CADASTROS = `SELECT id_igreja, DATE_FORMAT(dia, '%Y-%m') AS mes, COUNT(*) AS cadastros
  FROM (SELECT id_igreja, DATE(criado_em - INTERVAL 3 HOUR) AS dia FROM membro WHERE ${DA_REDE} AND criado_em IS NOT NULL) m
  WHERE dia BETWEEN :de AND :ate GROUP BY id_igreja, mes`;
const VISITANTES = `SELECT id_igreja, DATE_FORMAT(data_visita, '%Y-%m') AS mes, COUNT(*) AS visitantes, SUM(etapa <> 'prim') AS contatados,
    SUM(etapa IN ('volt', 'memb')) AS voltaram, SUM(etapa = 'memb') AS viraram_membros, SUM(etapa = 'prim' AND data_visita < :limite) AS sem_contato
  FROM visitante WHERE ${DA_REDE} AND data_visita BETWEEN :de AND :ate GROUP BY id_igreja, mes`;
const FINANCAS = `SELECT id_igreja, DATE_FORMAT(data, '%Y-%m') AS mes, tipo, categoria, SUM(valor) AS valor
  FROM financas WHERE ${DA_REDE} AND data BETWEEN :de AND :ate GROUP BY id_igreja, mes, tipo, categoria`;

// Por igreja, no período inteiro.
const DO_PERIODO = [
  `SELECT id_igreja, COUNT(*) AS eventos FROM eventos WHERE ${DA_REDE} AND data_inicio BETWEEN :de AND :ate GROUP BY id_igreja`,
  `SELECT id_origem AS id_igreja, COUNT(*) AS visitas_feitas FROM visita WHERE id_origem IN (:ids) AND status = 'ok' AND data BETWEEN :de AND :ate GROUP BY id_origem`,
  `SELECT id_destino AS id_igreja, COUNT(*) AS visitas_recebidas FROM visita WHERE id_destino IN (:ids) AND status = 'ok' AND data BETWEEN :de AND :ate GROUP BY id_destino`,
  `SELECT id_igreja, COUNT(*) AS pedidos, SUM(status_pedido = 'Entregue') AS pedidos_entregues, SUM(status_pedido = 'Recusado') AS pedidos_recusados
    FROM pedidos WHERE ${DA_REDE} AND data_pedido BETWEEN :de AND :ate GROUP BY id_igreja`,
  `SELECT id_igreja, COUNT(*) AS cartas, SUM(tipo = 'mud') AS cartas_mudanca FROM carta WHERE ${DA_REDE} AND emitida_em BETWEEN :de AND :ate GROUP BY id_igreja`,
];

// Dinheiro sempre em centavos inteiros. SUM de DECIMAL(10,2) chega como texto com duas casas.
const centavos = v => BigInt(String(v).replace('.', ''));
const reais = c => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;

const NUMEROS = ['membros', 'congregados', 'novos_convertidos', 'sem_departamento', 'no_app', 'cadastros', 'cadastros_antes', 'visitantes', 'visitantes_antes', 'contatados', 'voltaram',
  'viraram_membros', 'sem_contato', 'departamentos', 'eventos', 'visitas_feitas', 'visitas_recebidas', 'pedidos', 'pedidos_entregues', 'pedidos_recusados', 'pedidos_parados',
  'cartas', 'cartas_mudanca'];
const FAIXAS = ['criancas', 'adolescentes', 'jovens', 'adultos', 'idosos'];
const zeros = nomes => Object.fromEntries(nomes.map(n => [n, 0]));

export function createRede(database = banco) {
  async function relatorio(id_matriz, periodo, hoje) {
    const conn = await database.connect();
    const base = { hoje, limite: somarDias(hoje, -DIAS_ESPERA) };
    const ler = async (sql, valores) => (await conn.query({ sql, namedPlaceholders: true }, { ...base, ...valores }))[0];
    try {
      // Uma foto só do banco: os totais de todas as igrejas são do mesmo instante.
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      try {
        // Vale em todo plano com filiais. O Semeadura é para uma igreja só; teste sem plano escolhido e cortesia não têm limite.
        const limites = await limitesDaMatriz(conn, id_matriz);
        if (limites?.max_filiais === 0) throw new RelatorioError(`O plano ${limites.plano_filiais} é para uma igreja só. O relatório da rede vem nos planos com filiais, a partir do plano Lavoura.`, 403, 'PLANO_RECURSO');
        const igrejas = await ler(IGREJAS, { matriz: id_matriz, pastores: PASTOR_ROLES });
        if (!igrejas.length) return null;
        const ids = igrejas.map(i => i.id_igreja);
        const linhas = new Map(igrejas.map(i => [i.id_igreja, {
          ...i, matriz: Number(i.id_igreja) === Number(id_matriz), ...zeros(NUMEROS), faixas: zeros(FAIXAS),
          entradas: 0n, saidas: 0n, entradas_antes: 0n, saidas_antes: 0n, categorias: new Map(),
          meses: periodo.meses.map(mes => ({ mes, entradas: 0n, saidas: 0n, visitantes: 0, cadastros: 0 })),
        }]));
        const mesDe = (igreja, mes) => igreja.meses[periodo.meses.indexOf(mes)];
        // Soma cada coluna da consulta no campo de mesmo nome da igreja (e do mês, se houver).
        const somar = rows => {
          for (const { id_igreja, mes, ...campos } of rows) {
            const igreja = linhas.get(id_igreja);
            for (const [campo, valor] of Object.entries(campos)) {
              const n = Number(valor ?? 0);
              if (campo in igreja.faixas) igreja.faixas[campo] += n; else igreja[campo] += n;
              if (mes && campo in mesDe(igreja, mes)) mesDe(igreja, mes)[campo] += n;
            }
          }
        };

        const atual = { ids, de: periodo.de, ate: periodo.ate };
        for (const sql of [...HOJE, CADASTROS, VISITANTES, ...DO_PERIODO]) somar(await ler(sql, atual));
        for (const f of await ler(FINANCAS, atual)) {
          const igreja = linhas.get(f.id_igreja);
          const campo = f.tipo === 'Entrada' ? 'entradas' : 'saidas';
          const chave = `${f.tipo}|${f.categoria}`;
          const valor = centavos(f.valor);
          igreja[campo] += valor;
          mesDe(igreja, f.mes)[campo] += valor;
          igreja.categorias.set(chave, (igreja.categorias.get(chave) ?? 0n) + valor);
        }

        const antes = { ids, ...periodo.anterior };
        for (const l of await ler(CADASTROS, antes)) linhas.get(l.id_igreja).cadastros_antes += Number(l.cadastros);
        for (const l of await ler(VISITANTES, antes)) linhas.get(l.id_igreja).visitantes_antes += Number(l.visitantes);
        for (const f of await ler(FINANCAS, antes)) linhas.get(f.id_igreja)[f.tipo === 'Entrada' ? 'entradas_antes' : 'saidas_antes'] += centavos(f.valor);

        return {
          periodo, hoje,
          igrejas: [...linhas.values()].map(i => ({
            ...i,
            entradas: reais(i.entradas), saidas: reais(i.saidas), entradas_antes: reais(i.entradas_antes), saidas_antes: reais(i.saidas_antes),
            meses: i.meses.map(m => ({ ...m, entradas: reais(m.entradas), saidas: reais(m.saidas) })),
            categorias: [...i.categorias].map(([chave, valor]) => { const [tipo, categoria] = chave.split('|'); return { tipo, categoria, valor: reais(valor) }; }),
          })),
        };
      } finally { await conn.query('ROLLBACK').catch(() => {}); }
    } finally { await conn.end(); }
  }

  return { relatorio };
}

export default createRede();
