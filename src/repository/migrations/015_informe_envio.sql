-- Informe anual: quando o informe de cada contribuinte foi enviado pelo WhatsApp (um registro por igreja, membro e ano).
CREATE TABLE IF NOT EXISTS informe_envio (
  id_igreja INT NOT NULL,
  id_membro INT NOT NULL,
  ano SMALLINT NOT NULL,
  enviado_em DATETIME NOT NULL,
  total DECIMAL(12,2) NOT NULL, -- total do informe no envio: se mudar depois, o informe volta a ficar pendente
  PRIMARY KEY (id_igreja, id_membro, ano),
  CONSTRAINT fk_informe_envio_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_informe_envio_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);
