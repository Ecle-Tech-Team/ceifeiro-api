// Importação de membros por planilha. O navegador lê o arquivo (.xlsx, .xls ou .csv) e manda as
// linhas como texto; aqui cada linha é conferida de novo e as prontas entram numa transação só.
//
// conferir: diz o que entraria, sem salvar nada.
// importar: confere de novo (os dados podem ter mudado) e grava as linhas prontas.
import banco from '../repository/connection.js';
import { normalizePhone } from '../helpers/phone.js';
import { CARGOS, chave, codigoDe, FichaError, lerFicha, proximoNumero } from '../helpers/fichaMembro.js';
import { limitesDaMatriz, matrizDe, usoDaRede } from './limitesServices.js';

export const MAX_LINHAS = 2000;

export class ImportacaoError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export { chave };
const texto = valor => String(valor ?? '').trim();
const pad = n => String(n).padStart(2, '0');

// Data de nascimento: AAAA-MM-DD (o navegador converte as datas do Excel) ou DD/MM/AAAA.
// Ano com 2 dígitos vira 19xx ou 20xx, o que não ficar no futuro.
export function lerData(valor, hoje = new Date()) {
  const v = texto(valor);
  if (!v) return { erro: 'Nascimento em branco' };
  let a; let m; let d;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (r) [, a, m, d] = r.map(Number);
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v))) {
    [, d, m, a] = r.map(Number);
    if (r[3].length === 2) a += a + 2000 > hoje.getFullYear() ? 1900 : 2000;
  } else return { erro: 'Nascimento inválido (use DD/MM/AAAA)' };
  const data = new Date(Date.UTC(a, m - 1, d));
  if (data.getUTCFullYear() !== a || data.getUTCMonth() !== m - 1 || data.getUTCDate() !== d) return { erro: 'Nascimento inválido (use DD/MM/AAAA)' };
  const iso = `${a}-${pad(m)}-${pad(d)}`;
  const hojeIso = `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}`;
  if (a < 1900 || iso > hojeIso) return { erro: 'Nascimento fora do esperado' };
  return { data: iso };
}

// Vínculo e cargo por extenso, como a secretaria escreve. Em branco: membro, sem cargo.
export function lerVinculo(valor) {
  const v = chave(valor);
  if (!v || ['membro', 'membra', 'batizado', 'batizada'].includes(v)) return { valor: 'membro' };
  if (['congregado', 'congregada', 'nao batizado', 'nao batizada'].includes(v)) return { valor: 'congregado' };
  return { erro: 'Vínculo deve ser Membro ou Congregado' };
}

const CARGO_POR_NOME = new Map(Object.entries(CARGOS).flatMap(([k, nome]) => [[k, k], [chave(nome), k]]));
export function lerCargo(valor) {
  const v = chave(valor).replace(/^pr\.?$/, 'pastor').replace(/^auxiliar de trabalho$/, 'auxiliar');
  if (!v || ['-', 'nenhum', 'sem cargo'].includes(v)) return { valor: null };
  const cargo = CARGO_POR_NOME.get(v);
  return cargo ? { valor: cargo } : { erro: `Cargo "${texto(valor)}" não existe` };
}

export function lerNovoConvertido(valor) {
  const v = chave(valor);
  if (!v || ['nao', 'n', 'false', '0', '-'].includes(v)) return { valor: 'Não' };
  if (['sim', 's', 'x', 'true', '1'].includes(v)) return { valor: 'Sim' };
  return { erro: 'Novo convertido deve ser Sim ou Não' };
}

// Confere as linhas contra os dados da igreja. Devolve cada linha com ok/motivo e, nas prontas, o
// que será gravado. contexto: { departamentos: [{id_departamento, nome}], existentes: Set(chave
// nome|nascimento), codigos: Set(códigos em uso), proximoCodigo: n, cabem: número ou null }.
export function conferirLinhas(linhas, contexto, hoje = new Date()) {
  const deps = new Map(contexto.departamentos.map(d => [chave(d.nome), d.id_departamento]));
  const vistos = new Map();
  const codigos = new Set(contexto.codigos);
  let proximo = contexto.proximoCodigo;
  let prontas = 0;
  const novoCodigo = () => { let c; do { c = codigoDe(proximo++); } while (codigos.has(c)); codigos.add(c); return c; };

  return linhas.map((bruta, i) => {
    const linha = Number.isInteger(Number(bruta?.linha)) ? Number(bruta.linha) : i + 2;
    const nome = texto(bruta?.nome).replace(/\s+/g, ' ');
    const celular = texto(bruta?.celular);
    const resultado = { linha, nome, celular, ok: false, motivo: null };
    const falha = motivo => ({ ...resultado, motivo });

    if (!nome) return falha('Nome em branco');
    if (nome.length > 150) return falha('Nome com mais de 150 letras');
    const nascimento = lerData(bruta?.nascimento, hoje);
    if (nascimento.erro) return falha(nascimento.erro);
    let numero = null;
    try { numero = normalizePhone(celular); } catch { return falha('Celular incompleto'); }
    const novo = lerNovoConvertido(bruta?.novo_convertido);
    if (novo.erro) return falha(novo.erro);
    const vinculo = lerVinculo(bruta?.vinculo);
    if (vinculo.erro) return falha(vinculo.erro);
    const cargo = lerCargo(bruta?.cargo);
    if (cargo.erro) return falha(cargo.erro);
    const datas = {};
    for (const [campo, rotulo] of [['batismo', 'Batismo'], ['consagrado_em', 'Consagração']]) {
      const d = texto(bruta?.[campo]) ? lerData(bruta[campo], hoje) : { data: null };
      if (d.erro) return falha(d.erro.replace('Nascimento', rotulo));
      datas[campo] = d.data;
    }
    let ficha;
    try { ficha = lerFicha({ vinculo: vinculo.valor, cargo: cargo.valor, ...datas }, nascimento.data); }
    catch (e) { if (e instanceof FichaError) return falha(e.message.replace(/\.$/, '')); throw e; }
    let id_departamento = null;
    const dep = texto(bruta?.departamento);
    if (dep) {
      id_departamento = deps.get(chave(dep)) ?? null;
      if (!id_departamento) return falha(`Departamento "${dep}" não existe`);
    }
    const quem = `${chave(nome)}|${nascimento.data}`;
    if (contexto.existentes.has(quem)) return falha('Já cadastrado');
    if (vistos.has(quem)) return falha(`Repetido na planilha (linha ${vistos.get(quem)})`);
    let cod = texto(bruta?.codigo);
    if (cod) {
      if (cod.length > 16) return falha('Código com mais de 16 caracteres');
      if (codigos.has(cod)) return falha(`Código ${cod} já usado`);
    }
    if (contexto.cabem !== null && prontas >= contexto.cabem) return falha('Acima do limite de membros do plano');

    vistos.set(quem, linha);
    if (cod) codigos.add(cod); else cod = novoCodigo();
    prontas++;
    return { ...resultado, ok: true, dados: { cod_membro: cod, nome, numero, birth: nascimento.data, novo_convertido: novo.valor, id_departamento, vinculo: ficha.vinculo, batismo: ficha.batismo, cargo: ficha.cargo, consagrado_em: ficha.consagrado_em } };
  });
}

// Problemas primeiro, depois as prontas, cada grupo na ordem da planilha.
const resumo = conferidas => {
  const prontas = conferidas.filter(l => l.ok).length;
  const linhas = [...conferidas].sort((a, b) => (a.ok - b.ok) || (a.linha - b.linha)).map(({ dados, ...l }) => l);
  return { total: conferidas.length, prontas, problemas: conferidas.length - prontas, linhas };
};

export function createImportacaoService(database = banco) {
  function validarEntrada(linhas) {
    if (!Array.isArray(linhas) || linhas.length === 0) throw new ImportacaoError('A planilha não tem linhas para importar.');
    if (linhas.length > MAX_LINHAS) throw new ImportacaoError(`Envie até ${MAX_LINHAS.toLocaleString('pt-BR')} linhas por vez.`);
  }

  // Tudo o que a conferência precisa saber da igreja (e da rede, para o limite do plano).
  async function contexto(conn, id_igreja, travar = false) {
    const id_matriz = await matrizDe(conn, id_igreja);
    const limites = id_matriz ? await limitesDaMatriz(conn, id_matriz, { travar }) : null;
    const uso = id_matriz && limites?.max_membros != null ? await usoDaRede(conn, id_matriz) : null;
    const [departamentos] = await conn.query('SELECT id_departamento, nome FROM departamentos WHERE id_igreja = ?', [id_igreja]);
    const [membros] = await conn.query("SELECT nome, DATE_FORMAT(birth, '%Y-%m-%d') AS birth, cod_membro FROM membro WHERE id_igreja = ?", [id_igreja]);
    return {
      departamentos,
      existentes: new Set(membros.map(m => `${chave(m.nome)}|${m.birth}`)),
      codigos: new Set(membros.map(m => m.cod_membro)),
      proximoCodigo: proximoNumero(membros.map(m => m.cod_membro)),
      cabem: uso ? Math.max(0, limites.max_membros - uso.membros) : null,
    };
  }

  async function conferir(user, linhas) {
    validarEntrada(linhas);
    const conn = await database.connect();
    try { return resumo(conferirLinhas(linhas, await contexto(conn, user.id_igreja))); }
    finally { await conn.end(); }
  }

  // consentimento_em: data em que a igreja declarou ter o consentimento de todos da planilha.
  async function importar(user, linhas, consentimento_em) {
    validarEntrada(linhas);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(consentimento_em ?? ''))) throw new ImportacaoError('Confirme que a igreja tem o consentimento dos membros da planilha.');
    const conn = await database.connect();
    try {
      await conn.beginTransaction();
      // Trava a assinatura da matriz: outro cadastro ao mesmo tempo não passa do limite do plano.
      const conferidas = conferirLinhas(linhas, await contexto(conn, user.id_igreja, true));
      const prontas = conferidas.filter(l => l.ok);
      if (prontas.length) {
        await conn.query('INSERT INTO membro (cod_membro, nome, numero, birth, novo_convertido, id_departamento, id_igreja, vinculo, batismo, cargo, consagrado_em, consentimento_em, consentimento_forma) VALUES ?',
          [prontas.map(({ dados: d }) => [d.cod_membro, d.nome, d.numero, d.birth, d.novo_convertido, d.id_departamento, user.id_igreja, d.vinculo, d.batismo, d.cargo, d.consagrado_em, consentimento_em, 'importacao'])]);
      }
      await conn.commit();
      const r = resumo(conferidas);
      return { importados: r.prontas, problemas: r.problemas, linhas: r.linhas.filter(l => !l.ok) };
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { await conn.end(); }
  }

  return { conferir, importar };
}

export default createImportacaoService();
