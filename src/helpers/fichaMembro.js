// Ficha do membro na igreja: vínculo, batismo, cargo ministerial e situação no rol (migration 026).
import { hojeBrasilia } from './consentimento.js';

export class FichaError extends Error {}

export const VINCULOS = Object.freeze(['membro', 'congregado']);
export const SITUACOES = Object.freeze(['ativo', 'afastado', 'transferido', 'desligado', 'falecido']);
// Cargos ministeriais. É só o registro da igreja: não dá nem tira acesso ao sistema (isso é user.cargo).
export const CARGOS = Object.freeze({
  auxiliar: 'Auxiliar', cooperador: 'Cooperador', cooperadora: 'Cooperadora', diacono: 'Diácono', diaconisa: 'Diaconisa', presbitero: 'Presbítero',
  evangelista: 'Evangelista', missionario: 'Missionário', missionaria: 'Missionária', pastor: 'Pastor', pastora: 'Pastora',
});

// No rol: ativo ou afastado. Transferido, desligado e falecido ficam só guardados.
export const estaNoRol = situacao => situacao === 'ativo' || situacao === 'afastado';
export const noRol = (tabela = '') => `${tabela ? `${tabela}.` : ''}situacao IN ('ativo', 'afastado')`;

// Comparação de nomes sem acento, caixa ou espaços repetidos.
export const chave = texto => String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// Próximo código livre no formato M-0001, para quem não digita um.
export function proximoNumero(codigos) {
  const numeros = codigos.map(c => /^M-(\d+)$/.exec(c ?? '')).filter(Boolean).map(r => Number(r[1]));
  return (numeros.length ? Math.max(...numeros) : 0) + 1;
}
export const codigoDe = numero => `M-${String(numero).padStart(4, '0')}`;

function data(valor, nome, { birth, hoje }) {
  if (valor === undefined || valor === null || valor === '') return null;
  const v = String(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new FichaError(`${nome}: data inválida.`);
  if (v > hoje) throw new FichaError(`${nome}: a data não pode ser no futuro.`);
  if (birth && v < String(birth).slice(0, 10)) throw new FichaError(`${nome}: a data é anterior ao nascimento.`);
  return v;
}

// Lê a ficha do corpo da requisição. Os campos andam juntos: sem "vinculo", devolve undefined
// (cliente antigo: no cadastro valem os padrões e na edição nada muda).
export function lerFicha(body, birth, hoje = hojeBrasilia()) {
  const { vinculo, batismo, cargo, consagrado_em, situacao = 'ativo', situacao_em } = body ?? {};
  if (vinculo === undefined) return undefined;
  if (!VINCULOS.includes(vinculo)) throw new FichaError('Escolha se a pessoa é membro ou congregado.');
  if (!SITUACOES.includes(situacao)) throw new FichaError('Situação inválida.');
  if (cargo && !Object.hasOwn(CARGOS, cargo)) throw new FichaError('Cargo inválido.');
  const limites = { birth, hoje };
  const ficha = {
    vinculo,
    batismo: data(batismo, 'Batismo', limites),
    cargo: cargo || null,
    consagrado_em: cargo ? data(consagrado_em, 'Consagração', limites) : null,
    situacao,
    situacao_em: situacao === 'ativo' ? null : data(situacao_em, 'Situação', limites) ?? hoje,
  };
  if (vinculo === 'congregado' && (ficha.batismo || ficha.cargo)) throw new FichaError('Congregado ainda não é batizado. Para informar batismo ou cargo, mude o vínculo para membro.');
  return ficha;
}

// Por que não dá para emitir a credencial (null = pode).
export function semCredencial(m) {
  if (!m.cargo) return 'Informe o cargo no cadastro antes de gerar a credencial.';
  if (m.situacao !== 'ativo') return 'A credencial é só para obreiros com a situação "Ativo".';
  return null;
}
