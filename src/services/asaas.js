// Cliente mínimo da API do Asaas (https://docs.asaas.com). O ambiente sai do prefixo da chave:
// $aact_prod_ = produção; qualquer outra (ex.: $aact_hmlg_) = sandbox. ASAAS_API_URL sobrepõe.
export class AsaasError extends Error {
  constructor(message, status, detalhes) { super(message); this.status = status; this.detalhes = detalhes; }
}

export function asaasConfig(env = process.env) {
  const chave = env.ASAAS_API_KEY?.trim();
  if (!chave) return null;
  const producao = chave.startsWith('$aact_prod_');
  return {
    chave,
    producao,
    url: (env.ASAAS_API_URL || (producao ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3')).replace(/\/$/, ''),
  };
}

export function createAsaasClient(config = asaasConfig(), fetchImpl = fetch) {
  async function chamar(method, path, body) {
    if (!config) throw new AsaasError('Cobrança não configurada (ASAAS_API_KEY).', 503);
    const response = await fetchImpl(`${config.url}${path}`, {
      method,
      headers: {
        access_token: config.chave,
        'content-type': 'application/json',
        // Obrigatório para contas criadas a partir de 13/06/2024.
        'user-agent': 'Ceifeiro/1.0',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const texto = await response.text();
    let dados = null;
    try { dados = texto ? JSON.parse(texto) : null; } catch { /* resposta sem JSON */ }
    if (!response.ok) {
      const motivo = dados?.errors?.map(e => e.description).filter(Boolean).join(' ') || `HTTP ${response.status}`;
      throw new AsaasError(`Asaas: ${motivo}`, response.status, dados?.errors);
    }
    return dados;
  }

  return {
    configurado: !!config,
    criarCliente: dados => chamar('POST', '/customers', dados),
    criarAssinatura: dados => chamar('POST', '/subscriptions', dados),
    atualizarAssinatura: (id, dados) => chamar('PUT', `/subscriptions/${encodeURIComponent(id)}`, dados),
    removerAssinatura: id => chamar('DELETE', `/subscriptions/${encodeURIComponent(id)}`),
    buscarAssinatura: id => chamar('GET', `/subscriptions/${encodeURIComponent(id)}`),
    cobrancasDaAssinatura: id => chamar('GET', `/subscriptions/${encodeURIComponent(id)}/payments?limit=100`),
  };
}
