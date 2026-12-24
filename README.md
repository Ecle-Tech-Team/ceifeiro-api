# Ceifeiro — API

API do Ceifeiro, sistema de gerenciamento de igrejas: Express e MySQL 8.4. O site (Next.js) fica em
[`Obreiro-Digital`](https://github.com/Ecle-Tech-Team/Obreiro-Digital).

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm start` | Sobe a API (`src/index.js`) |
| `npm test` | Roda os testes (`test/*.test.js`) |
| `npm run migrate` | Aplica as migrações pendentes do banco |
| `npm run seed` | Cria igrejas e usuários de teste (só para desenvolvimento) |

## Guias

- [`docs/LOCAL.md`](docs/LOCAL.md): rodar tudo na sua máquina com dados de teste e abrir o banco.
- [`docs/DEPLOY.md`](docs/DEPLOY.md): produção numa máquina só (TrueNAS SCALE + Docker).
- [`DOCKER.md`](DOCKER.md): o compose de desenvolvimento.

## Nome antigo

O sistema se chamava Obreiro Digital. Os cargos agora são Pastor, Ceifeiro, Pastor Matriz e Ceifeiro
Matriz; a migração `009_cargo_ceifeiro.sql` converte os usuários de bancos antigos. O banco, o
usuário do MySQL e os containers também se chamam `ceifeiro`.

Só as pastas e os repositórios no GitHub (`obreiro-digital-api`, `Obreiro-Digital`) mantêm o nome
antigo: renomear um repositório muda o endereço de clone de todo mundo.
