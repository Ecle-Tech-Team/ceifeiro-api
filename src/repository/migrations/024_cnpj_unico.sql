-- CNPJ único: cnpj_chave é o CNPJ sem pontuação, e é ela que o banco compara.
-- Igrejas que já repetiam um CNPJ continuam funcionando: a chave fica com uma delas (a que tem
-- usuários; em empate, a mais antiga) e as outras ficam com a chave vazia, para corrigir com calma
-- (docs/DEPLOY.md, "CNPJ repetido").
ALTER TABLE igreja ADD COLUMN cnpj_chave VARCHAR(14) NULL AFTER cnpj;

UPDATE igreja i
JOIN (
  SELECT c.id_igreja, c.chave, ROW_NUMBER() OVER (PARTITION BY c.chave ORDER BY c.com_usuarios DESC, c.id_igreja) AS ordem
  FROM (
    SELECT g.id_igreja, UPPER(REGEXP_REPLACE(g.cnpj, '[^0-9A-Za-z]', '')) AS chave,
      EXISTS (SELECT 1 FROM user u WHERE u.id_igreja = g.id_igreja) AS com_usuarios
    FROM igreja g
  ) c
  WHERE CHAR_LENGTH(c.chave) = 14
) r ON r.id_igreja = i.id_igreja AND r.ordem = 1
SET i.cnpj_chave = r.chave;

ALTER TABLE igreja ADD UNIQUE KEY uq_igreja_cnpj (cnpj_chave);
