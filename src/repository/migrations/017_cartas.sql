-- Cartas de recomendação, mudança e apresentação. O número é sequencial por igreja e ano (2026/015)
-- e fica gravado: excluir um membro apaga as cartas dele (LGPD), sem renumerar as outras.
CREATE TABLE IF NOT EXISTS carta (
  id_carta INT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  ano SMALLINT NOT NULL,
  numero INT NOT NULL,
  tipo ENUM('rec', 'mud', 'apr') NOT NULL,
  id_membro INT NOT NULL,
  destino VARCHAR(150) NOT NULL,
  observacao VARCHAR(500) NULL,
  emitida_em DATE NOT NULL,   -- calendário de Brasília
  validade DATE NOT NULL,
  id_user INT NULL,
  emitida_por VARCHAR(150) NULL, -- nome de quem assinou, mantido se a conta for removida
  criado_em DATETIME NOT NULL,
  UNIQUE KEY uq_carta_numero (id_igreja, ano, numero),
  INDEX idx_carta_igreja (id_igreja, emitida_em),
  CONSTRAINT fk_carta_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_carta_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE,
  CONSTRAINT fk_carta_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);
