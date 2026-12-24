// Gera um CNPJ válido e diferente a cada chamada, só para testes.
import { cnpjValido, formatarCnpj } from '../src/helpers/cnpj.js';

let n = Date.now() % 1e8;

export function cnpjDeTeste() {
  const base = `${String(n++ % 1e8).padStart(8, '0')}0001`;
  for (let dv = 0; dv < 100; dv++) {
    const c = base + String(dv).padStart(2, '0');
    if (cnpjValido(c)) return formatarCnpj(c);
  }
  throw new Error('CNPJ de teste não gerado.');
}
