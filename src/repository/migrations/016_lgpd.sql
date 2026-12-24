-- LGPD (docs/LGPD.md).
-- Consentimento do titular (dado religioso é sensível, art. 11): quando e como foi colhido.
-- forma: 'assinado' (ficha assinada), 'verbal', 'online' ou 'importacao' (declarado pela igreja ao importar a planilha).
-- responsavel: quem autorizou pelo menor de 12 anos (art. 14).
ALTER TABLE membro
  ADD COLUMN responsavel VARCHAR(150) NULL,
  ADD COLUMN consentimento_em DATE NULL,
  ADD COLUMN consentimento_forma VARCHAR(20) NULL;

ALTER TABLE visitante
  ADD COLUMN consentimento_em DATE NULL,
  ADD COLUMN consentimento_forma VARCHAR(20) NULL;

-- Aceite dos termos e do contrato de tratamento de dados pela igreja (controladora).
ALTER TABLE igreja
  ADD COLUMN termos_versao VARCHAR(20) NULL,
  ADD COLUMN termos_aceitos_em DATETIME NULL;

-- Registro de atividades com dados pessoais (exportar, excluir, importar, enviar). Sem dado pessoal
-- no texto: o alvo vai só pelo id. Datas em UTC. Apagado após o prazo de retenção (RETENCAO_AUDITORIA_MESES).
CREATE TABLE IF NOT EXISTS auditoria (
  id_auditoria BIGINT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  id_user INT NULL,
  acao VARCHAR(40) NOT NULL,
  alvo_id INT NULL,
  detalhe VARCHAR(120) NULL,
  criado_em DATETIME NOT NULL,
  INDEX idx_auditoria_igreja (id_igreja, criado_em),
  CONSTRAINT fk_auditoria_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_auditoria_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);
