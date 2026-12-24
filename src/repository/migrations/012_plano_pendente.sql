-- Troca de plano só vale depois de paga: o plano escolhido fica em plano_pendente até o Asaas
-- confirmar uma fatura com o novo valor (pendente_valor), paga depois do pedido (pendente_desde).
ALTER TABLE assinaturas
  ADD COLUMN plano_pendente VARCHAR(30) NULL AFTER plano,
  ADD COLUMN pendente_valor DECIMAL(10,2) NULL AFTER plano_pendente,
  ADD COLUMN pendente_desde DATETIME NULL AFTER pendente_valor,
  ADD CONSTRAINT fk_assinaturas_plano_pendente FOREIGN KEY (plano_pendente) REFERENCES planos(codigo);
