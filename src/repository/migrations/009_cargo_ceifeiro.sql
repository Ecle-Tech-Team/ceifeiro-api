-- Marca Ceifeiro: o cargo "Obreiro" passa a se chamar "Ceifeiro" (e "Obreiro Matriz", "Ceifeiro Matriz").
-- Primeiro o ENUM aceita os dois nomes, depois os usuários mudam, por fim o nome antigo sai.
-- Pode rodar de novo sem efeito.
ALTER TABLE user MODIFY COLUMN cargo ENUM('Pastor', 'Obreiro', 'Pastor Matriz', 'Obreiro Matriz', 'Ceifeiro', 'Ceifeiro Matriz') NOT NULL;
UPDATE user SET cargo = 'Ceifeiro' WHERE cargo = 'Obreiro';
UPDATE user SET cargo = 'Ceifeiro Matriz' WHERE cargo = 'Obreiro Matriz';
ALTER TABLE user MODIFY COLUMN cargo ENUM('Pastor', 'Ceifeiro', 'Pastor Matriz', 'Ceifeiro Matriz') NOT NULL;
