-- Cadastro do membro no jeito da secretaria: vínculo, batismo, cargo ministerial e situação no rol.
-- Quem já estava cadastrado continua como membro ativo; o resto a igreja completa aos poucos.
--   vinculo:   congregado frequenta a igreja, mas ainda não é batizado.
--   cargo:     cargo ministerial (diácono, presbítero...). A lista fica em src/helpers/fichaMembro.js.
--              Não tem relação com user.cargo, que é o acesso ao sistema.
--   situacao:  transferido, desligado e falecido estão fora do rol: o cadastro fica guardado, mas não
--              entra nas listas, nos totais nem no limite do plano.
ALTER TABLE membro
  ADD COLUMN vinculo ENUM('membro', 'congregado') NOT NULL DEFAULT 'membro',
  ADD COLUMN batismo DATE NULL,
  ADD COLUMN cargo VARCHAR(20) NULL,
  ADD COLUMN consagrado_em DATE NULL,
  ADD COLUMN situacao ENUM('ativo', 'afastado', 'transferido', 'desligado', 'falecido') NOT NULL DEFAULT 'ativo',
  ADD COLUMN situacao_em DATE NULL;

-- Nomes novos dos planos (31/12/2026): "Semente" e "Essencial" já eram usados por um concorrente.
-- O código interno não muda, porque as assinaturas apontam para ele.
UPDATE planos SET nome = 'Semeadura' WHERE codigo = 'semente';
UPDATE planos SET nome = 'Lavoura', recursos = JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Semeadura'), JSON_OBJECT('t', 'Filiais, convite de pastor e movimentação'),
  JSON_OBJECT('t', 'Eventos e avisos globais, pedidos à matriz'), JSON_OBJECT('t', 'Relatório consolidado da rede')) WHERE codigo = 'essencial';
UPDATE planos SET nome = 'Colheita', recursos = JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Lavoura')) WHERE codigo = 'crescer';
UPDATE planos SET nome = 'Seara', recursos = JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Colheita'), JSON_OBJECT('t', 'Portal do membro', 'breve', true),
  JSON_OBJECT('t', 'Acima de 50 filiais, combinamos o plano')) WHERE codigo = 'rede';
