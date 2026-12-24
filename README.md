<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Ecle-Tech-Team/ceifeiro/master/public/marca/svg/ceifeiro-logo-negativo.svg">
    <img src="https://raw.githubusercontent.com/Ecle-Tech-Team/ceifeiro/master/public/marca/svg/ceifeiro-logo.svg" alt="Ceifeiro" width="260">
  </picture>
</p>

<p align="center">
  A API do Ceifeiro, sistema de gestão para igrejas com matriz e filiais.
</p>

<p align="center">
  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-2D6A4F">
  <img alt="Express 4" src="https://img.shields.io/badge/Express-4-0f172a">
  <img alt="MySQL 8.4" src="https://img.shields.io/badge/MySQL-8.4-2D6A4F">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Compose-2D6A4F">
</p>

Este repositório guarda a **API, o banco e a publicação**. O site fica em [`ceifeiro`](https://github.com/Ecle-Tech-Team/ceifeiro).

## O que faz

- Guarda e entrega os dados de membros, visitantes, eventos, avisos, escalas, estoque, pedidos e financeiro.
- **Separa as igrejas:** cada uma só acessa os próprios dados. A matriz também consulta as filiais.
- Cuida das contas: login, convites, recuperação de senha e o acesso do membro ao app.
- Controla a assinatura dos planos, com cobrança pelo Asaas.
- Registra atividades com dados pessoais e apaga o que passou do prazo, conforme a LGPD.

## Como funciona

```mermaid
flowchart LR
  S[Site] -->|/api| L[Limite de<br>tentativas]
  L --> J[Sessão<br>cookie HttpOnly]
  J --> G{Portão<br>security.js}
  G -->|permitido| R[Rota e serviço]
  G -->|negado| N[403]
  R --> B[(MySQL)]
  R -.-> E[E-mail]
  R -.-> H[Hinário do Adoração]
  A[Asaas] -.->|webhook| R
```

Toda requisição com login passa pelo portão, que confere **cargo e igreja** antes de chegar à rota. Rota nova sem regra é negada por padrão.

O app do membro usa rotas e sessão próprias (`/app`), que não abrem nada do painel.

| Cargo | Alcance |
| --- | --- |
| Pastor Matriz | A própria igreja, filiais, convites e assinatura |
| Ceifeiro Matriz | A própria igreja e consulta às filiais, sem financeiro |
| Pastor | A própria igreja, inclusive o financeiro |
| Ceifeiro | A própria igreja, sem financeiro |

## Rodar localmente

Com o Docker, clone os dois repositórios lado a lado, **com estes nomes de pasta**:

```bash
git clone https://github.com/Ecle-Tech-Team/ceifeiro-api.git obreiro-digital-api
git clone https://github.com/Ecle-Tech-Team/ceifeiro.git Obreiro-Digital
cd obreiro-digital-api/deploy
cp .env.example .env
```

Preencha o `.env` como explica o [`docs/LOCAL.md`](docs/LOCAL.md) e suba tudo com dados de teste:

```bash
docker compose up -d --build
docker compose run --rm -e ALLOW_DEMO_SEED=1 api node src/scripts/seed.js
```

Abra `http://localhost:8080`. Os usuários de teste estão no mesmo guia.

| Comando | O que faz |
| --- | --- |
| `npm start` | Sobe a API |
| `npm test` | Roda os testes |
| `npm run migrate` | Aplica as migrações pendentes do banco (`-- --dry-run` só lista) |
| `npm run seed` | Cria os dados de teste. **Nunca use em produção** |

## Estrutura

```
src/
├─ controllers/   rotas, uma por assunto
├─ services/      regras e consultas ao banco
├─ middlewares/   sessão, portão de acesso e limite de tentativas
├─ helpers/       senha, CNPJ, telefone, consentimento
├─ repository/    conexão e migrações
└─ scripts/       migrate e seed
deploy/           compose de produção, nginx e backup
docker/mysql/     schema completo para um banco novo
test/             testes
```

## Guias

| Guia | Quando usar |
| --- | --- |
| [`docs/LOCAL.md`](docs/LOCAL.md) | Rodar na sua máquina e abrir o banco |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Publicar e atualizar num servidor próprio |
| [`docs/DEPLOY_VPS.md`](docs/DEPLOY_VPS.md) | API numa VPS e site na Vercel |
| [`docs/ASSINATURA.md`](docs/ASSINATURA.md) | Planos, limites e cobrança |
| [`docs/LGPD.md`](docs/LGPD.md) | Dados pessoais, prazos e pendências |
| [`docs/INCIDENTES.md`](docs/INCIDENTES.md) | O que fazer num incidente de segurança |
| [`DOCKER.md`](DOCKER.md) | Só a API e o banco, para desenvolvimento |

> O sistema se chamava **Obreiro Digital**. O nome antigo ainda aparece em pastas e configurações do Docker; a migração `009_cargo_ceifeiro.sql` converte os cargos de bancos antigos.
