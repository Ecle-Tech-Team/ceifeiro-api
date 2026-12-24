-- Planos de lançamento (documento "Ceifeiro — planos de assinatura", 27/11/2026).
-- Todo plano tem o sistema completo; muda quantas igrejas e membros cabem, as funções de rede e o suporte.
-- recursos: o que o card do plano lista além dos limites ({"t": texto, "breve": true} = em breve).
-- Assinaturas já contratadas mantêm o valor antigo no Asaas até alguém trocar de plano.
ALTER TABLE planos
  ADD COLUMN max_membros INT NULL AFTER max_filiais,   -- NULL = sem limite
  ADD COLUMN suporte VARCHAR(80) NULL AFTER max_membros,
  ADD COLUMN recursos JSON NULL AFTER suporte;

INSERT INTO planos (codigo, nome, descricao, preco_mensal, max_filiais, max_membros, suporte, recursos, ordem) VALUES
  ('semente', 'Semente', 'Igreja pequena ou começando', 29.90, 0, 150, 'Suporte por email',
    JSON_ARRAY(JSON_OBJECT('t', 'Membros, visitantes e departamentos'), JSON_OBJECT('t', 'Eventos, avisos e telão'), JSON_OBJECT('t', 'Financeiro, relatório e estoque')), 1),
  ('essencial', 'Essencial', 'Igreja com poucas congregações', 49.90, 3, 300, 'Suporte por email',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do Semente'), JSON_OBJECT('t', 'Filiais, convite de pastor e movimentação'), JSON_OBJECT('t', 'Eventos e avisos globais, pedidos à matriz')), 2),
  ('crescer', 'Crescer', 'Igreja com várias congregações', 89.90, 10, NULL, 'Suporte por email e WhatsApp',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do Essencial'), JSON_OBJECT('t', 'Relatório consolidado da rede', 'breve', true), JSON_OBJECT('t', 'Perfis de acesso (tesoureiro, secretário)', 'breve', true)), 3),
  ('rede', 'Rede', 'Campo, ministério ou convenção', 199.90, NULL, NULL, 'Suporte prioritário por WhatsApp',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do Crescer'), JSON_OBJECT('t', 'Portal do membro', 'breve', true), JSON_OBJECT('t', 'Acima de 50 filiais, combinamos o plano')), 4)
AS novo
ON DUPLICATE KEY UPDATE nome = novo.nome, descricao = novo.descricao, preco_mensal = novo.preco_mensal, max_filiais = novo.max_filiais,
  max_membros = novo.max_membros, suporte = novo.suporte, recursos = novo.recursos, ordem = novo.ordem, ativo = 1;
