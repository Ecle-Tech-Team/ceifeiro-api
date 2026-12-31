-- Schema derivado de ceifeiro-api/src/repository/script.sql (linhas 5 ate antes do trigger).
SET NAMES utf8mb4;
-- O DROP DATABASE e todos os INSERTs de exemplo foram excluidos.

CREATE TABLE rate_limits (
  key_hash CHAR(64) PRIMARY KEY,
  attempts INT UNSIGNED NOT NULL,
  expires_at BIGINT UNSIGNED NOT NULL,
  INDEX idx_rate_limits_expires (expires_at)
);

-- IGREJA COM SUPORTE À MATRIZ
CREATE TABLE igreja (
    id_igreja INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(150) NOT NULL,
    cnpj VARCHAR(20) NOT NULL,
    cnpj_chave VARCHAR(14) NULL,            -- CNPJ sem pontuação, para não repetir
    data_fundacao DATE,
    setor VARCHAR(200),
    ministerio VARCHAR(150),
    cep VARCHAR(19) NOT NULL,
    endereco VARCHAR(150) NOT NULL,
    bairro VARCHAR(150) NOT NULL,
    cidade VARCHAR(150) NOT NULL,
    id_matriz INT DEFAULT NULL,
    termos_versao VARCHAR(20) NULL,         -- termos e contrato de tratamento aceitos no cadastro
    termos_aceitos_em DATETIME NULL,
    UNIQUE KEY uq_igreja_cnpj (cnpj_chave),
    FOREIGN KEY (id_matriz) REFERENCES igreja(id_igreja) ON DELETE SET NULL
);

-- USUÁRIOS DA IGREJA (PASTORES, CEIFEIROS)
CREATE TABLE user (
    id_user INT AUTO_INCREMENT PRIMARY KEY,
    cod_membro VARCHAR(16) NOT NULL,
    nome VARCHAR(150) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    senha VARCHAR(255) NOT NULL,
    session_version INT UNSIGNED NOT NULL DEFAULT 0,
    birth DATE NOT NULL,
    cargo ENUM('Pastor', 'Ceifeiro', 'Pastor Matriz', 'Ceifeiro Matriz') NOT NULL,
    id_igreja INT,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja)
);

-- DEPARTAMENTOS
CREATE TABLE departamentos (
    id_departamento INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(150) NOT NULL,
    tipo ENUM('geral', 'louvor') NOT NULL DEFAULT 'geral', -- louvor = grupo do app (022)
    birth DATE NOT NULL,
    data_congresso DATE,
    id_igreja INT,
    is_global BOOLEAN DEFAULT FALSE,
    id_matriz INT DEFAULT NULL,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
    FOREIGN KEY (id_matriz) REFERENCES igreja(id_igreja)
);

-- MEMBROS
CREATE TABLE membro (
    id_membro INT AUTO_INCREMENT PRIMARY KEY,
    cod_membro VARCHAR(16) NOT NULL,
    nome VARCHAR(150) NOT NULL,
    numero VARCHAR(20),
    birth DATE NOT NULL,
    novo_convertido ENUM('Sim', 'Não') NOT NULL,
    id_departamento INT,
    id_igreja INT,
    responsavel VARCHAR(150) NULL,          -- quem autorizou pelo menor de 12 anos (LGPD art. 14)
    consentimento_em DATE NULL,             -- consentimento do titular (LGPD art. 11)
    consentimento_forma VARCHAR(20) NULL,   -- assinado, verbal, online ou importacao
    criado_em DATETIME NULL,                -- cadastro (UTC); vazio para quem veio por planilha (025)
    vinculo ENUM('membro', 'congregado') NOT NULL DEFAULT 'membro',  -- congregado: ainda não batizado (026)
    batismo DATE NULL,
    cargo VARCHAR(20) NULL,                 -- cargo ministerial (helpers/fichaMembro.js); não é o acesso ao sistema
    consagrado_em DATE NULL,
    situacao ENUM('ativo', 'afastado', 'transferido', 'desligado', 'falecido') NOT NULL DEFAULT 'ativo', -- os três últimos estão fora do rol
    situacao_em DATE NULL,
    FOREIGN KEY (id_departamento) REFERENCES departamentos (id_departamento),
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja)
);

-- VISITANTES
CREATE TABLE visitante (
    id_visitante INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(150) NOT NULL,
    cristao ENUM('Sim', 'Não'),
    data_visita DATE NOT NULL,
    congregacao VARCHAR(200),
    ministerio VARCHAR(150),
    id_membro INT,
    id_igreja INT,
    consentimento_em DATE NULL,
    consentimento_forma VARCHAR(20) NULL,
    celular VARCHAR(20) NULL,
    etapa ENUM('prim', 'cont', 'volt', 'memb') NOT NULL DEFAULT 'prim', -- acompanhamento (018)
    id_membro_criado INT NULL,                                           -- membro criado a partir do visitante
    membro_em DATE NULL,
    FOREIGN KEY (id_membro) REFERENCES membro(id_membro),
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
    CONSTRAINT fk_visitante_membro_criado FOREIGN KEY (id_membro_criado) REFERENCES membro(id_membro) ON DELETE SET NULL
);

-- EVENTOS
CREATE TABLE eventos (
    id_evento INT AUTO_INCREMENT PRIMARY KEY,
    nome VARCHAR(150) NOT NULL,
    data_inicio DATE NOT NULL,
    horario_inicio TIME NOT NULL,
    data_fim DATE NOT NULL,
    horario_fim TIME NOT NULL,
    local VARCHAR(150) NOT NULL,
    id_igreja INT,
    is_global BOOLEAN DEFAULT FALSE,
    id_matriz INT DEFAULT NULL,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
    FOREIGN KEY (id_matriz) REFERENCES igreja(id_igreja)
);

-- SALDO
CREATE TABLE saldo (
    id_saldo INT AUTO_INCREMENT PRIMARY KEY,
    saldo_atual DECIMAL(10, 2) NOT NULL,
    data_atualizacao DATE NOT NULL,
    id_igreja INT NOT NULL,
    UNIQUE KEY uq_saldo_igreja (id_igreja),
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja)
);

-- FINANÇAS
CREATE TABLE financas (
    id_financas INT AUTO_INCREMENT PRIMARY KEY,
    tipo ENUM('Entrada', 'Saída'),
    categoria ENUM('Oferta Simples', 'Dízimo', 'Oferta Especial', 'Contribuição para Missões', 'Contribuição para Obras',
        'Aluguel e contas', 'Manutenção e limpeza', 'Eventos', 'Ação social', 'Material e escritório', 'Outras despesas') NOT NULL, -- saídas próprias (023)
    valor DECIMAL(10, 2) NOT NULL,
    descricao TEXT NOT NULL,
    id_membro INT NULL,
    data DATE NOT NULL,
    id_saldo INT,
    id_igreja INT,
    FOREIGN KEY (id_saldo) REFERENCES saldo (id_saldo),
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
    CONSTRAINT fk_financas_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE SET NULL
);

-- ESTOQUE
CREATE TABLE estoque (
    id_produto INT AUTO_INCREMENT PRIMARY KEY,
    cod_produto TEXT,
    categoria ENUM('Cozinha', 'Limpeza', 'Materiais de Construção') NOT NULL,
    nome_produto VARCHAR(150) NOT NULL,
    quantidade INT NOT NULL,
    validade DATE NOT NULL,
    preco_unitario DECIMAL(10, 2) NOT NULL,
    id_igreja INT,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja)
);

-- PEDIDOS
CREATE TABLE pedidos (
    id_pedido INT AUTO_INCREMENT PRIMARY KEY,
    nome_produto VARCHAR(150) NOT NULL,
    categoria_produto VARCHAR(100) NOT NULL,
    quantidade INT NOT NULL,
    data_pedido DATE NOT NULL,
    status_pedido ENUM('Em Andamento', 'Entregue', 'Recusado') DEFAULT 'Em Andamento',
    motivo_recusa TEXT,
    data_entrega DATE,
    respondido BOOLEAN NOT NULL DEFAULT false,
    id_igreja INT,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja)
);

-- AVISOS
CREATE TABLE avisos (
    id_aviso INT AUTO_INCREMENT PRIMARY KEY,
    titulo VARCHAR(150) NOT NULL,
    conteudo TEXT NOT NULL,
    data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP,
    id_igreja INT,
    is_global BOOLEAN DEFAULT FALSE,
    id_matriz INT DEFAULT NULL,
    FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
    FOREIGN KEY (id_matriz) REFERENCES igreja(id_igreja)
);

-- BUG REPORTS
CREATE TABLE bug_reports (
    id_report INT AUTO_INCREMENT PRIMARY KEY,
    id_user INT NULL,
    motivo VARCHAR(255) NOT NULL,
    descricao TEXT NOT NULL,
    data_criacao DATETIME NOT NULL,
    FOREIGN KEY (id_user) REFERENCES user(id_user)
);


-- CONVITES de pastor de filial (uso único, só o hash do código)
CREATE TABLE convites (
  id_convite INT AUTO_INCREMENT PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  id_igreja INT NOT NULL,
  criado_por INT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em DATETIME NOT NULL,
  usado_em DATETIME NULL,
  revogado_em DATETIME NULL,
  INDEX idx_convites_igreja (id_igreja),
  FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja),
  FOREIGN KEY (criado_por) REFERENCES user(id_user) ON DELETE SET NULL
);

-- RECUPERAÇÃO DE SENHA (código de 6 dígitos; só o HMAC é guardado)
CREATE TABLE password_resets (
  id_user INT PRIMARY KEY,
  code_hash CHAR(64) NOT NULL,
  expira_em DATETIME NOT NULL,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  janela_inicio DATETIME NOT NULL,
  FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE CASCADE
);

-- Assinatura do Ceifeiro: uma por matriz; as filiais usam a da matriz. Datas em UTC.
-- Planos de lançamento: ajuste preços e limites aqui (ou com UPDATE) antes de cobrar.
CREATE TABLE planos (
  codigo VARCHAR(30) PRIMARY KEY,
  nome VARCHAR(80) NOT NULL,
  descricao VARCHAR(200) NOT NULL,
  preco_mensal DECIMAL(10,2) NOT NULL,
  max_filiais INT NULL,              -- NULL = sem limite
  max_membros INT NULL,              -- NULL = sem limite
  suporte VARCHAR(80) NULL,
  recursos JSON NULL,                -- o que o card lista além dos limites ({"t": texto, "breve": true})
  ordem TINYINT NOT NULL DEFAULT 0,
  ativo TINYINT(1) NOT NULL DEFAULT 1
);

INSERT INTO planos (codigo, nome, descricao, preco_mensal, max_filiais, max_membros, suporte, recursos, ordem) VALUES
  ('semente', 'Semeadura', 'Igreja pequena ou começando', 29.90, 0, 150, 'Suporte por email',
    JSON_ARRAY(JSON_OBJECT('t', 'Membros, visitantes e departamentos'), JSON_OBJECT('t', 'Eventos, avisos e telão'), JSON_OBJECT('t', 'Financeiro, relatório e estoque')), 1),
  ('essencial', 'Lavoura', 'Igreja com poucas congregações', 49.90, 3, 300, 'Suporte por email',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Semeadura'), JSON_OBJECT('t', 'Filiais, convite de pastor e movimentação'), JSON_OBJECT('t', 'Eventos e avisos globais, pedidos à matriz'), JSON_OBJECT('t', 'Relatório consolidado da rede')), 2),
  ('crescer', 'Colheita', 'Igreja com várias congregações', 89.90, 10, NULL, 'Suporte por email e WhatsApp',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Lavoura')), 3),
  ('rede', 'Seara', 'Campo, ministério ou convenção', 199.90, NULL, NULL, 'Suporte prioritário por WhatsApp',
    JSON_ARRAY(JSON_OBJECT('t', 'Tudo do plano Colheita'), JSON_OBJECT('t', 'Portal do membro', 'breve', true), JSON_OBJECT('t', 'Acima de 50 filiais, combinamos o plano')), 4)
AS novo
ON DUPLICATE KEY UPDATE nome = novo.nome, descricao = novo.descricao, preco_mensal = novo.preco_mensal, max_filiais = novo.max_filiais,
  max_membros = novo.max_membros, suporte = novo.suporte, recursos = novo.recursos, ordem = novo.ordem, ativo = 1;

CREATE TABLE assinaturas (
  id_igreja INT PRIMARY KEY,         -- a matriz
  plano VARCHAR(30) NULL,            -- plano pago (o que vale agora)
  plano_pendente VARCHAR(30) NULL,   -- escolhido, vale quando a fatura com o novo valor for paga
  pendente_valor DECIMAL(10,2) NULL,
  pendente_desde DATETIME NULL,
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
  FOREIGN KEY (plano) REFERENCES planos(codigo),
  CONSTRAINT fk_assinaturas_plano_pendente FOREIGN KEY (plano_pendente) REFERENCES planos(codigo)
);

-- Avisos (webhooks) do provedor de pagamento já processados. O id do evento é único:
-- um aviso reenviado é ignorado. Guarda só o necessário para auditoria.
CREATE TABLE assinatura_eventos (
  id_evento VARCHAR(120) PRIMARY KEY,
  provedor VARCHAR(20) NOT NULL,
  evento VARCHAR(60) NOT NULL,
  id_igreja INT NULL,
  referencia VARCHAR(64) NULL,       -- cobrança ou assinatura no provedor
  recebido_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_assinatura_eventos_igreja (id_igreja)
);

-- INFORME ANUAL: envio do informe de cada contribuinte por ano
CREATE TABLE informe_envio (
  id_igreja INT NOT NULL,
  id_membro INT NOT NULL,
  ano SMALLINT NOT NULL,
  enviado_em DATETIME NOT NULL,
  total DECIMAL(12,2) NOT NULL, -- total do informe no envio: se mudar depois, o informe volta a ficar pendente
  PRIMARY KEY (id_igreja, id_membro, ano),
  CONSTRAINT fk_informe_envio_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_informe_envio_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- AUDITORIA: atividades com dados pessoais (sem dado pessoal no texto). Datas em UTC.
CREATE TABLE auditoria (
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

-- CARTAS (017)
CREATE TABLE carta (
  id_carta INT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  ano SMALLINT NOT NULL,
  numero INT NOT NULL,
  tipo ENUM('rec', 'mud', 'apr') NOT NULL,
  id_membro INT NOT NULL,
  destino VARCHAR(150) NOT NULL,
  observacao VARCHAR(500) NULL,
  emitida_em DATE NOT NULL,   -- calendário de Brasília
  validade DATE NOT NULL,
  id_user INT NULL,
  emitida_por VARCHAR(150) NULL, -- nome de quem assinou, mantido se a conta for removida
  criado_em DATETIME NOT NULL,
  UNIQUE KEY uq_carta_numero (id_igreja, ano, numero),
  INDEX idx_carta_igreja (id_igreja, emitida_em),
  CONSTRAINT fk_carta_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_carta_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE,
  CONSTRAINT fk_carta_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

-- CONTATOS COM VISITANTES (018)
CREATE TABLE visitante_contato (
  id_contato INT AUTO_INCREMENT PRIMARY KEY,
  id_visitante INT NOT NULL,
  tipo ENUM('ligacao', 'whatsapp', 'visita', 'voltou', 'membro') NOT NULL,
  nota VARCHAR(500) NULL,
  data DATE NOT NULL,             -- calendário de Brasília
  id_user INT NULL,
  autor VARCHAR(150) NULL,        -- nome de quem registrou, mantido se a conta for removida
  criado_em DATETIME NOT NULL,
  INDEX idx_visitante_contato (id_visitante, criado_em),
  CONSTRAINT fk_visitante_contato_visitante FOREIGN KEY (id_visitante) REFERENCES visitante(id_visitante) ON DELETE CASCADE,
  CONSTRAINT fk_visitante_contato_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

-- ESCALAS DOS CULTOS (019)
CREATE TABLE escala (
  id_escala INT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  titulo VARCHAR(100) NOT NULL,
  data DATE NOT NULL,              -- calendário de Brasília
  hora TIME NOT NULL,
  id_user INT NULL,
  criado_em DATETIME NOT NULL,
  INDEX idx_escala_igreja (id_igreja, data),
  CONSTRAINT fk_escala_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_escala_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

CREATE TABLE escala_item (
  id_item INT AUTO_INCREMENT PRIMARY KEY,
  id_escala INT NOT NULL,
  funcao VARCHAR(30) NOT NULL,
  id_membro INT NOT NULL,
  status ENUM('pend', 'ok', 'troca') NOT NULL DEFAULT 'pend',
  motivo VARCHAR(300) NULL,        -- motivo do pedido de troca, escrito pelo ceifeiro
  respondido_em DATETIME NULL,
  INDEX idx_escala_item_escala (id_escala),
  INDEX idx_escala_item_membro (id_membro),
  CONSTRAINT fk_escala_item_escala FOREIGN KEY (id_escala) REFERENCES escala(id_escala) ON DELETE CASCADE,
  CONSTRAINT fk_escala_item_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- VISITAS ENTRE IGREJAS (020)
CREATE TABLE visita (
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
  perguntar TINYINT(1) NOT NULL DEFAULT 1, -- pergunta no app ao departamento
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

CREATE TABLE visita_participante (
  id_part INT AUTO_INCREMENT PRIMARY KEY,
  id_visita INT NOT NULL,
  id_membro INT NOT NULL,
  status ENUM('sem', 'vai', 'nao') NOT NULL DEFAULT 'sem',
  respondido_em DATETIME NULL,
  refazer TINYINT(1) NOT NULL DEFAULT 0,    -- a data mudou: responder de novo
  adicionado TINYINT(1) NOT NULL DEFAULT 0, -- posto na lista à mão pelo pastor
  UNIQUE KEY uq_visita_participante (id_visita, id_membro),
  INDEX idx_visita_participante_membro (id_membro),
  CONSTRAINT fk_visita_participante_visita FOREIGN KEY (id_visita) REFERENCES visita(id_visita) ON DELETE CASCADE,
  CONSTRAINT fk_visita_participante_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- ORÇAMENTO ANUAL POR CATEGORIA (023)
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

-- APP DO MEMBRO (022)
-- App do membro (Adorador, Componente e Regente).
-- O perfil vem do departamento: departamento de louvor = grupo; o regente é escolhido por igreja
-- (um departamento global da rede tem um regente em cada igreja). Quem não está num grupo é Adorador.

CREATE TABLE departamento_regente (
  id_departamento INT NOT NULL,
  id_igreja INT NOT NULL,
  id_membro INT NOT NULL,
  PRIMARY KEY (id_departamento, id_igreja),
  CONSTRAINT fk_regente_dep FOREIGN KEY (id_departamento) REFERENCES departamentos(id_departamento) ON DELETE CASCADE,
  CONSTRAINT fk_regente_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_regente_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- Conta do membro no app: entra com o celular do cadastro e a senha que criou.
CREATE TABLE membro_acesso (
  id_acesso INT AUTO_INCREMENT PRIMARY KEY,
  id_membro INT NOT NULL,
  id_igreja INT NOT NULL,
  celular VARCHAR(20) NOT NULL,          -- só dígitos, com DDD
  senha VARCHAR(255) NOT NULL,
  session_version INT UNSIGNED NOT NULL DEFAULT 0,
  hinario ENUM('harpa', 'ccb') NOT NULL DEFAULT 'harpa',
  notificacoes TINYINT(1) NOT NULL DEFAULT 0,
  termos_em DATETIME NOT NULL,           -- aceite dos termos e da política de privacidade (UTC)
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_acesso DATETIME NULL,
  UNIQUE KEY uq_acesso_membro (id_membro),
  UNIQUE KEY uq_acesso_celular (celular),
  CONSTRAINT fk_acesso_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE,
  CONSTRAINT fk_acesso_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE
);

-- Convite da secretaria: código de 6 caracteres, vale 7 dias e 3 tentativas da data de nascimento.
CREATE TABLE app_convite (
  id_convite INT AUTO_INCREMENT PRIMARY KEY,
  id_membro INT NOT NULL,
  id_igreja INT NOT NULL,
  codigo CHAR(6) NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em DATETIME NOT NULL,
  tentativas TINYINT NOT NULL DEFAULT 3,
  status ENUM('ativo', 'usado', 'bloqueado', 'cancelado') NOT NULL DEFAULT 'ativo',
  id_user INT NULL,
  UNIQUE KEY uq_convite_codigo (codigo),
  KEY ix_convite_membro (id_membro),
  CONSTRAINT fk_convite_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE,
  CONSTRAINT fk_convite_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_convite_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

-- Pedido de acesso de quem não tem convite. A pessoa acompanha pelo token (guardado só no celular dela;
-- aqui fica o hash). Pedidos decididos ou parados são apagados pela retenção (RETENCAO_PEDIDOS_DIAS).
CREATE TABLE app_pedido (
  id_pedido INT AUTO_INCREMENT PRIMARY KEY,
  id_igreja INT NOT NULL,
  nome VARCHAR(150) NOT NULL,
  nascimento DATE NOT NULL,
  celular VARCHAR(20) NOT NULL,
  tipo ENUM('membro', 'congregado', 'visitante') NOT NULL,
  status ENUM('pendente', 'aprovado', 'recusado') NOT NULL DEFAULT 'pendente',
  mensagem VARCHAR(300) NULL,
  token_hash CHAR(64) NOT NULL,
  id_membro INT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decidido_em DATETIME NULL,
  id_user INT NULL,
  UNIQUE KEY uq_pedido_token (token_hash),
  KEY ix_pedido_igreja (id_igreja, status),
  CONSTRAINT fk_pedido_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_pedido_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE SET NULL,
  CONSTRAINT fk_pedido_user FOREIGN KEY (id_user) REFERENCES user(id_user) ON DELETE SET NULL
);

-- Agenda do grupo: ensaios e apresentações, criados pelo regente.
CREATE TABLE grupo_evento (
  id_gevento INT AUTO_INCREMENT PRIMARY KEY,
  id_departamento INT NOT NULL,
  id_igreja INT NOT NULL,
  tipo ENUM('ensaio', 'apresentacao') NOT NULL,
  titulo VARCHAR(120) NOT NULL,
  data DATE NOT NULL,
  hora TIME NOT NULL,
  local VARCHAR(150) NOT NULL,
  descricao VARCHAR(500) NULL,
  pedir_presenca TINYINT(1) NOT NULL DEFAULT 1,
  na_igreja TINYINT(1) NOT NULL DEFAULT 0,   -- aparece também em "Na igreja" para todos
  criado_por INT NULL,
  KEY ix_gevento_igreja (id_igreja, data),
  CONSTRAINT fk_gevento_dep FOREIGN KEY (id_departamento) REFERENCES departamentos(id_departamento) ON DELETE CASCADE,
  CONSTRAINT fk_gevento_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_gevento_membro FOREIGN KEY (criado_por) REFERENCES membro(id_membro) ON DELETE SET NULL
);

CREATE TABLE grupo_evento_hino (
  id_gevento INT NOT NULL,
  ordem TINYINT NOT NULL,
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  PRIMARY KEY (id_gevento, ordem),
  CONSTRAINT fk_gevhino_evento FOREIGN KEY (id_gevento) REFERENCES grupo_evento(id_gevento) ON DELETE CASCADE
);

CREATE TABLE grupo_presenca (
  id_gevento INT NOT NULL,
  id_membro INT NOT NULL,
  status ENUM('vai', 'nao') NOT NULL,
  respondido_em DATETIME NOT NULL,
  PRIMARY KEY (id_gevento, id_membro),
  CONSTRAINT fk_gpres_evento FOREIGN KEY (id_gevento) REFERENCES grupo_evento(id_gevento) ON DELETE CASCADE,
  CONSTRAINT fk_gpres_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- Hinário do grupo: os hinos que o grupo canta, com categoria, tom, andamento, estrutura e cifra.
-- A letra não fica aqui: o hino vem do projeto Adoração e a letra só aparece se estiver liberada.
CREATE TABLE grupo_hino (
  id_ghino INT AUTO_INCREMENT PRIMARY KEY,
  id_departamento INT NOT NULL,
  id_igreja INT NOT NULL,
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  categoria VARCHAR(30) NULL,
  tom TINYINT NULL,          -- 0 = Dó ... 11 = Si
  bpm SMALLINT NULL,
  compasso VARCHAR(4) NULL,
  nota VARCHAR(500) NULL,    -- anotação do regente
  partes JSON NULL,          -- [{k:'estrofe'|'coro'|..., obs, c:[graus]}]
  atualizado_em DATETIME NULL,
  atualizado_por INT NULL,
  UNIQUE KEY uq_grupo_hino (id_departamento, id_igreja, hinario, numero),
  CONSTRAINT fk_ghino_dep FOREIGN KEY (id_departamento) REFERENCES departamentos(id_departamento) ON DELETE CASCADE,
  CONSTRAINT fk_ghino_igreja FOREIGN KEY (id_igreja) REFERENCES igreja(id_igreja) ON DELETE CASCADE,
  CONSTRAINT fk_ghino_membro FOREIGN KEY (atualizado_por) REFERENCES membro(id_membro) ON DELETE SET NULL
);

-- Do próprio membro: favoritos, vistos recentemente, playlists, avisos do app e pedidos de informe.
CREATE TABLE membro_favorito (
  id_membro INT NOT NULL,
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_membro, hinario, numero),
  CONSTRAINT fk_fav_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

CREATE TABLE membro_recente (
  id_membro INT NOT NULL,
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  visto_em DATETIME NOT NULL,
  PRIMARY KEY (id_membro, hinario, numero),
  CONSTRAINT fk_rec_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

CREATE TABLE membro_playlist (
  id_playlist INT AUTO_INCREMENT PRIMARY KEY,
  id_membro INT NOT NULL,
  nome VARCHAR(80) NOT NULL,
  descricao VARCHAR(150) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pl_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

CREATE TABLE membro_playlist_hino (
  id_playlist INT NOT NULL,
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_playlist, hinario, numero),
  CONSTRAINT fk_plh_playlist FOREIGN KEY (id_playlist) REFERENCES membro_playlist(id_playlist) ON DELETE CASCADE
);

CREATE TABLE app_notificacao (
  id_notif INT AUTO_INCREMENT PRIMARY KEY,
  id_membro INT NOT NULL,
  titulo VARCHAR(120) NOT NULL,
  mensagem VARCHAR(300) NOT NULL,
  lida TINYINT(1) NOT NULL DEFAULT 0,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_notif_membro (id_membro, criado_em),
  CONSTRAINT fk_notif_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- Pedido do informe anual pelo app. Fica pronto quando a tesouraria registra o envio (informe_envio).
CREATE TABLE informe_pedido (
  id_membro INT NOT NULL,
  ano SMALLINT NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_membro, ano),
  CONSTRAINT fk_infped_membro FOREIGN KEY (id_membro) REFERENCES membro(id_membro) ON DELETE CASCADE
);

-- Letras liberadas (domínio público ou licença da igreja). Sem linha aqui, o app mostra só número e título.
CREATE TABLE hino_liberacao (
  hinario ENUM('harpa', 'ccb', 'geral') NOT NULL,
  numero INT NOT NULL,
  base ENUM('dp', 'licenca') NOT NULL,
  credito VARCHAR(200) NOT NULL,
  PRIMARY KEY (hinario, numero)
);

-- MIGRATIONS: este schema já inclui todas as migrations abaixo.
-- Novas migrations são aplicadas com "npm run migrate" na API.
CREATE TABLE schema_migrations (
    name VARCHAR(255) PRIMARY KEY,
    applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO schema_migrations (name) VALUES
    ('001_nullable_report_owner.sql'),
    ('002_backfill_missing_balances.sql'),
    ('003_session_version.sql'),
    ('004_rate_limits.sql'),
    ('005_unique_balance_church.sql'),
    ('006_member_phone_text.sql'),
    ('007_convites.sql'),
    ('008_password_resets.sql'),
    ('009_cargo_ceifeiro.sql'),
    ('010_assinaturas.sql'),
    ('011_assinatura_eventos.sql'),
    ('012_plano_pendente.sql'),
    ('013_planos_lancamento.sql'),
    ('014_financas_contribuinte.sql'),
    ('015_informe_envio.sql'),
    ('016_lgpd.sql'),
    ('017_cartas.sql'),
    ('018_visitante_acompanhamento.sql'),
    ('019_escalas.sql'),
    ('020_visitas.sql'),
    ('021_visita_presenca.sql'),
    ('022_app_membro.sql'),
    ('023_orcamento.sql'),
    ('024_cnpj_unico.sql'),
    ('025_relatorio_rede.sql'),
    ('026_cadastro_membro.sql');
