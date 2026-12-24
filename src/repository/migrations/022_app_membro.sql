-- App do membro (Adorador, Componente e Regente).
-- O perfil vem do departamento: departamento de louvor = grupo; o regente é escolhido por igreja
-- (um departamento global da rede tem um regente em cada igreja). Quem não está num grupo é Adorador.
ALTER TABLE departamentos ADD COLUMN tipo ENUM('geral', 'louvor') NOT NULL DEFAULT 'geral' AFTER nome;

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
