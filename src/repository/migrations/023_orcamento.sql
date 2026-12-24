-- Orçamento anual por categoria e categorias próprias para as saídas.
-- Lançamentos antigos mantêm a categoria que tinham (o ENUM só ganha valores).
ALTER TABLE financas MODIFY categoria ENUM(
  'Oferta Simples', 'Dízimo', 'Oferta Especial', 'Contribuição para Missões', 'Contribuição para Obras',
  'Aluguel e contas', 'Manutenção e limpeza', 'Eventos', 'Ação social', 'Material e escritório', 'Outras despesas'
) NOT NULL;

CREATE TABLE orcamento (
  id_igreja INT NOT NULL,
  ano SMALLINT NOT NULL,
  tipo ENUM('Entrada', 'Saída') NOT NULL,
  categoria VARCHAR(60) NOT NULL,
  valor DECIMAL(12, 2) NOT NULL,
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_igreja, ano, tipo, categoria),
  CONSTRAINT fk_orcamento_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE
);
