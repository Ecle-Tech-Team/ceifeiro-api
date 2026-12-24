// Consentimento do titular (LGPD art. 11: dado religioso é sensível) e do responsável pelo menor
// de 12 anos (art. 14). A igreja registra quando e como colheu; o Ceifeiro só guarda o registro.
export class ConsentimentoError extends Error {}

export const FORMAS = Object.freeze(['assinado', 'verbal', 'online']);
export const IDADE_RESPONSAVEL = 12;

// Hoje no calendário de Brasília (AAAA-MM-DD).
export function hojeBrasilia(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

// Idade completa em `ref` (AAAA-MM-DD) de quem nasceu em `birth` (AAAA-MM-DD).
export function idade(birth, ref = hojeBrasilia()) {
  const [a, m, d] = String(birth).slice(0, 10).split('-').map(Number);
  const [ra, rm, rd] = String(ref).slice(0, 10).split('-').map(Number);
  if (!a || !m || !d) return null;
  return ra - a - (rm < m || (rm === m && rd < d) ? 1 : 0);
}

// Lê consentimento_em/consentimento_forma do corpo da requisição.
// undefined nos dois = não mexer (cliente antigo); obrigatorio = cadastro novo.
// Devolve { em, forma } | null (sem registro) | undefined (manter o atual).
export function lerConsentimento(body, { obrigatorio = false } = {}) {
  const { consentimento_em: em, consentimento_forma: forma } = body ?? {};
  if (em === undefined && forma === undefined) {
    if (obrigatorio) throw new ConsentimentoError('Registre o consentimento para o uso dos dados.');
    return undefined;
  }
  if (!em && !forma) {
    if (obrigatorio) throw new ConsentimentoError('Registre o consentimento para o uso dos dados.');
    return null;
  }
  if (!FORMAS.includes(forma)) throw new ConsentimentoError('Forma de consentimento inválida.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(em)) || Number.isNaN(Date.parse(em))) throw new ConsentimentoError('Data do consentimento inválida.');
  if (String(em) > hojeBrasilia()) throw new ConsentimentoError('A data do consentimento não pode ser no futuro.');
  return { em: String(em), forma };
}

// Responsável: obrigatório quando há consentimento e o membro tem menos de 12 anos.
export function lerResponsavel(body, birth, consentimento) {
  const texto = typeof body?.responsavel === 'string' ? body.responsavel.trim() : body?.responsavel;
  if (texto !== undefined && texto !== null && typeof texto !== 'string') throw new ConsentimentoError('Responsável inválido.');
  if (texto && texto.length > 150) throw new ConsentimentoError('Nome do responsável com mais de 150 letras.');
  const menor = (idade(birth) ?? 99) < IDADE_RESPONSAVEL;
  if (menor && consentimento && !texto) throw new ConsentimentoError(`Menor de ${IDADE_RESPONSAVEL} anos: informe o responsável que autorizou.`);
  return texto === undefined ? undefined : (texto || null);
}
