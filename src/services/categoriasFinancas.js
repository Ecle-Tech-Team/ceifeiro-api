import { FinancialValidationError } from './financasServices.js';

// Categorias de cada tipo de lançamento (migration 023). Missões e Obras aparecem nos dois:
// a igreja recebe ofertas para elas e também repassa o dinheiro.
export const ENTRADAS = Object.freeze(['Dízimo', 'Oferta Simples', 'Oferta Especial', 'Contribuição para Missões', 'Contribuição para Obras']);
export const SAIDAS = Object.freeze(['Aluguel e contas', 'Manutenção e limpeza', 'Eventos', 'Ação social', 'Material e escritório', 'Contribuição para Missões', 'Contribuição para Obras', 'Outras despesas']);

export const categoriasDe = tipo => (tipo === 'Entrada' ? ENTRADAS : tipo === 'Saída' ? SAIDAS : []);

// Lançamentos antigos (antes da 023) têm saídas em categorias de entrada: editar sem trocar a categoria continua valendo.
export function validarCategoria(tipo, categoria, atual = null) {
  if (categoriasDe(tipo).includes(categoria)) return categoria;
  if (atual && atual.tipo === tipo && atual.categoria === categoria) return categoria;
  throw new FinancialValidationError(tipo === 'Saída' ? 'Escolha uma categoria de saída.' : 'Escolha uma categoria de entrada.');
}
