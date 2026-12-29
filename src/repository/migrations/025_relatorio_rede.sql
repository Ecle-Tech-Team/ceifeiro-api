-- Relatório da rede (GET /rede/relatorio).
-- criado_em: quando o membro foi cadastrado (UTC). Fica vazio para quem já existia e para quem veio
-- por planilha: são pessoas que a igreja já tinha, e não cadastros novos do período.
ALTER TABLE membro ADD COLUMN criado_em DATETIME NULL;

-- O relatório saiu do "em breve" e vale para todo plano com filiais. Os perfis de tesoureiro e
-- secretário saíram da oferta (decisão de 29/12/2026).
UPDATE planos SET recursos = JSON_ARRAY(JSON_OBJECT('t', 'Tudo do Semente'), JSON_OBJECT('t', 'Filiais, convite de pastor e movimentação'),
  JSON_OBJECT('t', 'Eventos e avisos globais, pedidos à matriz'), JSON_OBJECT('t', 'Relatório consolidado da rede')) WHERE codigo = 'essencial';
UPDATE planos SET recursos = JSON_ARRAY(JSON_OBJECT('t', 'Tudo do Essencial')) WHERE codigo = 'crescer';
