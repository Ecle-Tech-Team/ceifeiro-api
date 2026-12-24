-- Presença nas visitas entre igrejas:
-- perguntar: a visita pergunta no app ao departamento (quem entra no departamento depois também é perguntado).
-- refazer: a data mudou depois que a pessoa foi perguntada; ela precisa responder de novo.
-- adicionado: o pastor pôs a pessoa na lista à mão (não sai quando ela muda de departamento).
ALTER TABLE visita ADD COLUMN perguntar TINYINT(1) NOT NULL DEFAULT 1 AFTER saida;
ALTER TABLE visita_participante
  ADD COLUMN refazer TINYINT(1) NOT NULL DEFAULT 0 AFTER respondido_em,
  ADD COLUMN adicionado TINYINT(1) NOT NULL DEFAULT 0 AFTER refazer;
-- O líder já entrava na lista confirmado; marca como posto à mão para não sair se mudar de departamento.
UPDATE visita_participante p JOIN visita v ON v.id_visita = p.id_visita SET p.adicionado = 1 WHERE p.id_membro = v.id_lider;
