-- Assinatura do Ceifeiro: uma por matriz; as filiais usam a da matriz. Datas em UTC.
-- Preços e limites dos planos são provisórios: ajuste aqui (ou com UPDATE) antes de cobrar.
CREATE TABLE IF NOT EXISTS planos (
  codigo VARCHAR(30) PRIMARY KEY,
  nome VARCHAR(80) NOT NULL,
  descricao VARCHAR(200) NOT NULL,
  preco_mensal DECIMAL(10,2) NOT NULL,
  max_filiais INT NULL,              -- NULL = sem limite
  ordem TINYINT NOT NULL DEFAULT 0,
  ativo TINYINT(1) NOT NULL DEFAULT 1
);

INSERT IGNORE INTO planos (codigo, nome, descricao, preco_mensal, max_filiais, ordem) VALUES
  ('essencial', 'Essencial', 'Uma igreja, sem filiais', 49.90, 0, 1),
  ('crescer', 'Crescer', 'Matriz com até 5 filiais', 99.90, 5, 2),
  ('rede', 'Rede', 'Matriz com filiais sem limite', 199.90, NULL, 3);

CREATE TABLE IF NOT EXISTS assinaturas (
  id_igreja INT PRIMARY KEY,         -- a matriz
  plano VARCHAR(30) NULL,
  status ENUM('teste', 'ativa', 'atrasada', 'cancelada', 'cortesia') NOT NULL,
  teste_fim DATETIME NULL,           -- fim do teste grátis
  periodo_fim DATETIME NULL,         -- até quando está pago
  atraso_desde DATETIME NULL,        -- primeira cobrança vencida sem pagamento
  provedor VARCHAR(20) NULL,         -- ex.: asaas
  provedor_cliente VARCHAR(64) NULL,
  provedor_assinatura VARCHAR(64) NULL UNIQUE,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  FOREIGN KEY (plano) REFERENCES planos(codigo)
);

-- Igrejas que já usavam o sistema ficam em cortesia (acesso livre) até alguém mudar.
INSERT INTO assinaturas (id_igreja, status)
  SELECT i.id_igreja, 'cortesia' FROM igreja i
  WHERE i.id_matriz IS NULL AND NOT EXISTS (SELECT 1 FROM assinaturas a WHERE a.id_igreja = i.id_igreja);
