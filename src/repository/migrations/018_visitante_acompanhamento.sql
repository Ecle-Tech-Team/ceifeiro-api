-- Acompanhamento de visitantes: celular, etapa (primeira visita, contato feito, voltou, virou membro),
-- o membro criado a partir do visitante e o histórico de contatos.
ALTER TABLE visitante
  ADD COLUMN celular VARCHAR(20) NULL,
  ADD COLUMN etapa ENUM('prim', 'cont', 'volt', 'memb') NOT NULL DEFAULT 'prim',
  ADD COLUMN id_membro_criado INT NULL,
  ADD COLUMN membro_em DATE NULL,
  ADD CONSTRAINT fk_visitante_membro_criado FOREIGN KEY (id_membro_criado) REFERENCES membro(id_membro) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS visitante_contato (
  id_contato INT AUTO_INCREMENT PRIMARY KEY,
  id_visitante INT NOT NULL,
  tipo ENUM('ligacao', 'whatsapp', 'visita', 'voltou', 'membro') NOT NULL,
  nota VARCHAR(500) NULL,
  data DATE NOT NULL,             -- calendário de Brasília
  id_user INT NULL,
  autor VARCHAR(150) NULL,        -- nome de quem registrou, mantido se a conta for removida
  criado_em DATETIME NOT NULL,
  INDEX idx_visitante_contato (id_visitante, criado_em),
  CONSTRAINT fk_visitante_contato_visitante FOREIGN KEY (id_visitante) REFERENCES visitante(id_visitante) ON DELETE CASCADE,
  CONSTRAINT fk_visitante_contato_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);
