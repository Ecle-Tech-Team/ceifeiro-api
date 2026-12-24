-- Avisos (webhooks) do provedor de pagamento já processados. O id do evento é único:
-- um aviso reenviado é ignorado. Guarda só o necessário para auditoria.
CREATE TABLE IF NOT EXISTS assinatura_eventos (
  id_evento VARCHAR(120) PRIMARY KEY,
  provedor VARCHAR(20) NOT NULL,
  evento VARCHAR(60) NOT NULL,
  id_igreja INT NULL,
  referencia VARCHAR(64) NULL,       -- cobrança ou assinatura no provedor
  recebido_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_assinatura_eventos_igreja (id_igreja)
);
