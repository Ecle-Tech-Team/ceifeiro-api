-- Visitas entre igrejas da mesma rede (sede e congregações): um departamento visita outra igreja.
-- O pastor de lá aceita ou sugere outra data; os membros do departamento dizem no app se vão.
CREATE TABLE IF NOT EXISTS visita (
  id_visita INT AUTO_INCREMENT PRIMARY KEY,
  id_origem INT NOT NULL,          -- igreja que vai
  id_destino INT NOT NULL,         -- igreja que recebe
  id_departamento INT NULL,
  dep_nome VARCHAR(150) NOT NULL,  -- nome do departamento, mantido se ele for removido
  data DATE NOT NULL,              -- calendário de Brasília
  hora TIME NOT NULL,
  ocasiao VARCHAR(100) NOT NULL,
  id_lider INT NULL,
  transporte ENUM('carro', 'van', 'onibus') NOT NULL,
  saida VARCHAR(150) NULL,
  status ENUM('aguarda', 'ok', 'sugerida', 'cancelada') NOT NULL,
  sug_data DATE NULL,              -- outra data sugerida pela igreja que recebe
  sug_hora TIME NULL,
  mensagem VARCHAR(300) NULL,      -- recado da última mudança de data
  mensagem_de ENUM('origem', 'destino') NULL,
  id_user INT NULL,
  criado_em DATETIME NOT NULL,
  INDEX idx_visita_origem (id_origem, data),
  INDEX idx_visita_destino (id_destino, data),
  CONSTRAINT fk_visita_origem FOREIGN KEY (id_origem) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_visita_destino FOREIGN KEY (id_destino) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_visita_departamento FOREIGN KEY (id_departamento) REFERENCES departamentos(id_departamento) ON DELETE SET NULL,
  CONSTRAINT fk_visita_lider FOREIGN KEY (id_lider) REFERENCES membro(id_membro) ON DELETE SET NULL,
  CONSTRAINT fk_visita_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS visita_participante (
  id_part INT AUTO_INCREMENT PRIMARY KEY,
  id_visita INT NOT NULL,
  id_membro INT NOT NULL,
  status ENUM('sem', 'vai', 'nao') NOT NULL DEFAULT 'sem',
  respondido_em DATETIME NULL,
  UNIQUE KEY uq_visita_participante (id_visita, id_membro),
  INDEX idx_visita_participante_membro (id_membro),
  CONSTRAINT fk_visita_participante_visita FOREIGN KEY (id_visita) REFERENCES visita(id_visita) ON DELETE CASCADE,
  CONSTRAINT fk_visita_participante_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);
