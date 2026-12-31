# Assinatura

A matriz assina, e as filiais usam a assinatura dela. A situação fica na tabela `assinaturas`, uma linha por matriz. Os planos ficam em `planos`, e os avisos do Asaas já processados em `assinatura_eventos`. As tabelas vêm das migrations `010` a `013`.

## Planos

Todo plano tem o sistema completo; muda quantas igrejas e membros cabem, as funções de rede e o suporte. Os valores vêm do documento "Ceifeiro — planos de assinatura" (27/11/2026) e estão na migration `013` (os recursos listados foram ajustados na `025`). O relatório da rede vale em todos os planos, menos no Semeadura, que é para uma igreja só: `GET /rede/relatorio` responde **403** (`code: PLANO_RECURSO`) quando o plano não permite filiais.

| Plano | Mensal | Igrejas | Membros | Suporte |
| --- | --- | --- | --- | --- |
| Semeadura | R$ 29,90 | 1 | Até 150 | Email |
| Lavoura | R$ 49,90 | Matriz + até 3 filiais | Até 300 | Email |
| Colheita | R$ 89,90 | Matriz + até 10 filiais | Sem limite | Email e WhatsApp |
| Seara | R$ 199,90 | Matriz + filiais sem limite | Sem limite | WhatsApp prioritário |

- **Nomes e códigos:** os nomes mudaram em 31/12/2026 (migration `026`), mas o `codigo` continua o antigo, porque as assinaturas apontam para ele: `semente` = Semeadura, `essencial` = Lavoura, `crescer` = Colheita, `rede` = Seara.
- **Colunas de `planos`:**
  - `max_filiais` e `max_membros`: `NULL` é sem limite;
  - `suporte`: o texto do suporte;
  - `recursos`: o que o card lista além dos limites, como `[{"t": "texto", "breve": true}]`, em que `breve` marca "Em breve".

### Limites

A regra está em `src/services/limitesServices.js`.

- **O que conta:**
  - **filiais:** igrejas com `id_matriz` igual ao da matriz;
  - **membros:** quem está no rol (ativo ou afastado) na rede toda, matriz e filiais. Transferido, desligado e falecido não contam; voltar ao rol confere o limite de novo.
- **Plano que vale:** o mais restritivo entre o plano pago e o escolhido (`plano_pendente`).
  - Quem pediu um plano maior só ganha o limite novo depois de pagar.
  - Quem pediu um menor já não cresce além dele.
- **Sem limite:** cortesia, e o teste grátis antes de escolher um plano. Depois de escolher, o limite do plano escolhido já vale no teste.
- **No limite:** cadastrar filial (`POST /igreja/filial`) ou membro (`POST /membro`) responde **409** (`code: PLANO_LIMITE`), com uma mensagem que sugere o próximo plano.
  - A checagem roda na mesma transação do cadastro, com a assinatura da matriz travada.
  - Mover membros entre igrejas da rede não muda a contagem.
- **Trocar de plano:** um plano menor que o uso atual é recusado (409). Voltar ao plano que já está pago sempre pode.
- **Acima do limite:** pode acontecer se uma troca para um plano menor for paga depois de a rede crescer. Nada é apagado; só não dá para cadastrar mais.
- **Avisos:**
  - A tela Assinatura mostra o uso, em barras.
  - Uma faixa no topo das telas avisa a 90% do limite e quando ele é atingido.
- **Ainda não existem:** o plano anual (pague 10 meses, use 12) e o preço de fundador.

## Situações

| `status` | Acesso |
| --- | --- |
| `teste` | Tudo até `teste_fim` (14 dias depois do cadastro da igreja); depois, só leitura |
| `ativa` | Tudo até `periodo_fim`; vencido sem pagamento, 7 dias com aviso e depois só leitura |
| `atrasada` | 7 dias com aviso, contados de `atraso_desde`; depois, só leitura |
| `cancelada` | Tudo até `periodo_fim`; depois, só leitura |
| `cortesia` | Tudo, sem cobrança. As igrejas que já existiam antes da migration ficaram assim |

- A regra está em `src/helpers/assinatura.js`, onde também ficam os prazos `TESTE_DIAS` e `TOLERANCIA_DIAS`.
- **Só leitura:** o gate (`src/middlewares/security.js`) responde **402** (`code: ASSINATURA_INATIVA`) a qualquer POST, PUT ou DELETE. Continuam abertos:
  - as rotas `/assinatura`;
  - o relato de erro;
  - a edição da própria conta.
- **Nenhum dado é apagado.**

## Pagamento (Asaas)

O código está em `src/services/asaas.js` (cliente da API) e `src/services/cobrancaServices.js` (regras).

- **Contratar:** `POST /assinatura/checkout { plano }`.
  - Cria o cliente no Asaas com o CNPJ da igreja.
  - Cria uma assinatura mensal com `billingType: UNDEFINED`, em que a igreja escolhe Pix, boleto ou cartão na fatura.
  - Devolve o link da fatura em aberto.
  - A primeira cobrança vence no fim do teste. Se a igreja pagar antes, o plano já fica ativo.
- **O plano só vale depois de pago.** O plano escolhido fica em `plano_pendente`, com o valor (`pendente_valor`) e a data do pedido (`pendente_desde`). `plano` continua sendo o que está pago. Quando o Asaas confirma uma fatura com esse valor, paga depois do pedido, o plano escolhido passa para `plano`.
- **Trocar de plano:** chamar o mesmo checkout com outro plano.
  - O novo valor vale para a fatura em aberto e as próximas.
  - O plano atual continua valendo até essa fatura ser paga.
  - Voltar ao plano pago desfaz a troca, e a fatura em aberto volta ao valor dele.
- **Cancelar:** `POST /assinatura/cancelar`. Remove a assinatura no Asaas e cancela as faturas em aberto. O acesso continua até o fim do período pago.
- **Faturas:** `GET /assinatura/faturas`.
- **Permissão:** contratar, cancelar e ver faturas são só do Pastor Matriz da própria matriz.

**Quem muda o status é só o Asaas, nunca o navegador:**
- **Webhook:** `POST /webhooks/asaas`. Ele confere o header `asaas-access-token` contra `ASAAS_WEBHOOK_TOKEN`. Cada evento é processado uma vez, pelo id do evento.
  - `PAYMENT_CONFIRMED` e `PAYMENT_RECEIVED` deixam a assinatura ativa até um mês depois do vencimento da fatura e, se for a fatura do plano escolhido, aplicam a troca.
  - `PAYMENT_OVERDUE` marca o atraso.
  - `SUBSCRIPTION_DELETED` e `SUBSCRIPTION_INACTIVATED` cancelam.
  - Os demais eventos só são registrados.
- **Conferência diária:** um minuto depois de a API subir e depois a cada 24 h, ela relê todas as faturas e assinaturas no Asaas e aplica as mesmas regras. Isso cobre um webhook que se perdeu.
- **Estornos e chargebacks** ainda não mudam o acesso: trate-os à mão por enquanto.

### Configuração

| Variável (`.env` do deploy) | O que é |
| --- | --- |
| `ASAAS_API_KEY` | Chave de API (Asaas > Integrações), **entre aspas simples** porque começa com `$`. A de teste (`$aact_hmlg_…`) usa o sandbox; a real (`$aact_prod_…`), a produção |
| `ASAAS_WEBHOOK_TOKEN` | Segredo de 32+ caracteres que o Asaas manda em cada aviso |

**Webhook no painel do Asaas** (Integrações > Webhooks), quando o sistema tiver endereço público:
- **URL:** `https://SEU_DOMINIO/api/webhooks/asaas`
- **Token de autenticação:** o mesmo valor de `ASAAS_WEBHOOK_TOKEN`
- **Eventos:** `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED`
- **Envio:** sequencial

**Atenção:** o Asaas só considera um aviso entregue com HTTP 200. Depois de 15 falhas seguidas, ele pausa a fila daquele webhook. Nesse caso, reative a fila no painel.

### Testar no sandbox

Sem endereço público, o webhook não chega até a máquina local, mas a conferência diária aplica o pagamento do mesmo jeito.

1. Assine pela tela.
2. Pague a fatura no sandbox: pelo link, ou pela API com `POST /v3/sandbox/payment/{id}/confirm`.
3. Rode a conferência na hora, sem esperar 24 h:

```bash
docker compose exec api node -e "import('./src/services/cobrancaServices.js').then(m => m.default.conferir()).then(n => { console.log('mudaram:', n); process.exit(0); })"
```

## Mudar à mão

```sql
-- Preço de um plano (os valores atuais são provisórios). Assinaturas já contratadas mantêm o valor antigo no Asaas.
UPDATE planos SET preco_mensal = 59.90 WHERE codigo = 'essencial';
-- Dar cortesia a uma matriz, ou estender o teste
UPDATE assinaturas SET status = 'cortesia' WHERE id_igreja = 1;
UPDATE assinaturas SET status = 'teste', teste_fim = UTC_TIMESTAMP() + INTERVAL 30 DAY WHERE id_igreja = 1;
```
