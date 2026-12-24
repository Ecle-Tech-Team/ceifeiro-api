-- Contribuinte (membro) de uma entrada, para emitir recibo de dízimo/oferta.
-- Opcional: entradas sem contribuinte continuam valendo. Se o membro for excluído, o vínculo some.
ALTER TABLE financas
  ADD COLUMN id_membro INT NULL AFTER descricao,
  ADD CONSTRAINT fk_financas_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE SET NULL;
