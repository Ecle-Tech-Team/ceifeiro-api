-- Escalas dos cultos: quem serve em cada função. O ceifeiro confirma ou pede troca pelo app;
-- excluir um membro apaga as linhas dele nas escalas (LGPD).
CREATE TABLE IF NOT EXISTS escala (
  id_escala INT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  titulo VARCHAR(100) NOT NULL,
  data DATE NOT NULL,              -- calendário de Brasília
  hora TIME NOT NULL,
  id_user INT NULL,
  criado_em DATETIME NOT NULL,
  INDEX idx_escala_igreja (id_igreja, data),
  CONSTRAINT fk_escala_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_escala_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS escala_item (
  id_item INT AUTO_INCREMENT PRIMARY KEY,
  id_escala INT NOT NULL,
  funcao VARCHAR(30) NOT NULL,
  id_membro INT NOT NULL,
  status ENUM('pend', 'ok', 'troca') NOT NULL DEFAULT 'pend',
  motivo VARCHAR(300) NULL,        -- motivo do pedido de troca, escrito pelo ceifeiro
  respondido_em DATETIME NULL,
  INDEX idx_escala_item_escala (id_escala),
  INDEX idx_escala_item_membro (id_membro),
  CONSTRAINT fk_escala_item_escala FOREIGN KEY (id_escala) REFERENCES escala(id_escala) ON DELETE CASCADE,
  CONSTRAINT fk_escala_item_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);
