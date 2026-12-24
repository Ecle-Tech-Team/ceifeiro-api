// CNPJ: 12 caracteres (números e, desde julho de 2026, também letras: IN RFB 2.229/2024) e 2 dígitos
// verificadores, sempre numéricos. Na conta, cada caractere vale o código ASCII menos 48.
export class CnpjError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.code = 'CNPJ'; }
}

export const limparCnpj = valor => String(valor ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

function digito(base) {
  let soma = 0;
  for (let i = base.length - 1, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += (base.charCodeAt(i) - 48) * peso;
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

export function cnpjValido(valor) {
  const c = limparCnpj(valor);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
  const base = c.slice(0, 12);
  const d1 = digito(base);
  return c.endsWith(`${d1}${digito(base + d1)}`);
}

export const formatarCnpj = valor => limparCnpj(valor).replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');

// chave: como o banco compara (sem pontuação); texto: como é guardado e impresso nos documentos.
export function lerCnpj(valor) {
  if (typeof valor !== 'string' || valor.length > 40 || !cnpjValido(valor)) throw new CnpjError('CNPJ inválido. Confira os números.');
  return { chave: limparCnpj(valor), texto: formatarCnpj(valor) };
}
