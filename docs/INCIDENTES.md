# Plano de resposta a incidentes com dados pessoais

LGPD art. 48 e Regulamento de Comunicação de Incidente da ANPD (Resolução CD/ANPD nº 15/2024).
O Ceifeiro é **operador**: quem comunica a ANPD e os titulares é a **igreja** (controladora). O
Ceifeiro avisa as igrejas afetadas e entrega o que elas precisam para comunicar.

> Revisar com o advogado antes de usar (prazos e modelo de comunicação). Preencha os contatos da seção 1.

## 1. Quem faz o quê

| Papel | Quem | Contato |
|---|---|---|
| Responsável pelo incidente | _(definir)_ | _(definir)_ |
| Encarregado de dados (DPO) | _(definir)_ | o mesmo e-mail de `CONTATO_PRIVACIDADE` |
| Apoio técnico (VPS, banco) | _(definir)_ | _(definir)_ |

## 2. O que conta como incidente

Qualquer acesso, perda, alteração ou vazamento não autorizado de dados pessoais. Exemplos:
- alguém de uma igreja vê dados de outra igreja (falha no gate);
- dump do banco, backup ou `.env` exposto ou copiado;
- conta de pastor invadida e usada para exportar dados;
- backup perdido ou corrompido sem cópia.

## 3. Passo a passo

1. **Conter (na hora).** Tirar do ar o que vaza: derrubar a rota/serviço, trocar `JWT_SECRET`
   (derruba todas as sessões), trocar senhas do banco e chaves (R2/B2, SMTP, Asaas), bloquear a conta invadida.
2. **Preservar evidência.** Copiar logs do caddy e da API (`docker compose logs`), a tabela `auditoria`
   e `rate_limits` antes de qualquer limpeza. Anotar horários em UTC.
3. **Avaliar (até 24 h).**
   - Quais igrejas, quantos titulares, quais dados (lembrando: dado de membro é **sensível**, religioso;
     contribuições são financeiras).
   - Desde quando e se o dado saiu de fato (logs de acesso, registro de atividades).
   - Se houve dado de menores.
   - Risco ou dano relevante? Dado sensível, financeiro ou de criança em geral é.
4. **Avisar as igrejas afetadas (sem demora, alvo: 24 h depois de confirmar).** E-mail ao pastor
   responsável com: o que aconteceu, quando, quais dados e titulares, o que já foi feito, o que a igreja
   deve fazer e o contato do encarregado.
5. **Apoiar a comunicação à ANPD e aos titulares.** Pela Resolução 15/2024, o controlador comunica em
   até **3 dias úteis** a partir de quando soube do incidente com risco ou dano relevante. Entregar à
   igreja tudo o que o formulário da ANPD pede (natureza dos dados, titulares, medidas, riscos).
6. **Corrigir e documentar.** Correção da causa, teste que pegaria o problema (ex.: caso A/B em
   `test/security.test.js`) e registro abaixo. Guardar o registro por pelo menos 5 anos.

## 4. Ferramentas úteis

- **Registro de atividades:** `SELECT * FROM auditoria WHERE criado_em >= ? ORDER BY criado_em` mostra
  exportações, exclusões, importações e envios, com usuário e igreja.
- **Sessões:** trocar `session_version` do usuário encerra as sessões dele; trocar `JWT_SECRET` encerra todas.
- **Backups:** seção de backup em `docs/DEPLOY_VPS.md` (restauração e verificação).

## 5. Registro de incidentes

| Data (UTC) | O que houve | Igrejas / titulares | Comunicado a | Correção |
|---|---|---|---|---|
| | | | | |
