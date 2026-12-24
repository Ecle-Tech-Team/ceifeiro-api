// Regras da assinatura do Ceifeiro. Uma assinatura por matriz; as filiais usam a da matriz.
//
// acesso:
//   total   - usa tudo
//   aviso   - usa tudo, com aviso de pagamento em atraso
//   leitura - só consulta: a API recusa criar, editar e excluir (402)
export const TESTE_DIAS = 14;
export const TOLERANCIA_DIAS = 7;

const DIA = 86_400_000;
const data = valor => (valor ? new Date(valor) : null);
const diasAte = (limite, agora) => Math.max(0, Math.ceil((limite - agora) / DIA));

export function situacao(assinatura, agora = new Date()) {
  const resultado = (acesso, motivo, limite = null) => ({
    status: assinatura?.status ?? null, acesso, motivo,
    limite: limite ? limite.toISOString() : null,
    dias: limite ? diasAte(limite, agora) : null,
  });
  // Sem registro (igreja anterior às assinaturas e não migrada): não bloqueia.
  if (!assinatura) return resultado('total', 'sem_assinatura');

  const testeFim = data(assinatura.teste_fim);
  const periodoFim = data(assinatura.periodo_fim);
  const atraso = desde => {
    const bloqueio = new Date(desde.getTime() + TOLERANCIA_DIAS * DIA);
    return agora < bloqueio ? resultado('aviso', 'atraso', bloqueio) : resultado('leitura', 'atraso');
  };

  switch (assinatura.status) {
    case 'cortesia':
      return resultado('total', 'cortesia');
    case 'teste':
      return testeFim && agora < testeFim ? resultado('total', 'teste', testeFim) : resultado('leitura', 'teste_fim');
    case 'ativa':
      if (!periodoFim || agora < periodoFim) return resultado('total', 'ativa', periodoFim);
      return atraso(periodoFim);
    case 'atrasada':
      return atraso(data(assinatura.atraso_desde) ?? periodoFim ?? agora);
    case 'cancelada':
      return periodoFim && agora < periodoFim ? resultado('total', 'cancelada', periodoFim) : resultado('leitura', 'cancelada');
    default:
      return resultado('leitura', 'desconhecido');
  }
}

// Métodos que só consultam: liberados mesmo em modo só leitura.
export const leitura = method => method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
