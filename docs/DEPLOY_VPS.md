# Ceifeiro: site na Vercel, API e banco numa VPS

```
Navegador ──▶ https://app.ceifeiro.com.br   (Vercel: site Next.js)
     │
     └──────▶ https://api.ceifeiro.com.br   (VPS) ──▶ caddy :443 ──▶ api :3333 ──▶ db (MySQL)
                                                        backup 03:30 ──▶ deploy/vps/backups
                                                        offsite ──criptografado──▶ bucket R2/S3
```

Tudo da VPS sobe com um `docker compose` (`deploy/vps/compose.yaml`). O caddy emite e renova o
certificado HTTPS sozinho. Banco e API não publicam portas: só o caddy (80 e 443) fica exposto.

**Site e API precisam ficar no mesmo domínio** (`app.` e `api.` de `ceifeiro.com.br`). A sessão
é um cookie `SameSite=Lax` da API; com o site em `*.vercel.app` o navegador não envia o cookie e o
login volta para a tela de entrada.

| Serviço | O que faz | Dados persistentes |
| --- | --- | --- |
| `db` | MySQL 8.4. No primeiro start cria o schema completo (`docker/mysql/init.sql`) | volume `ceifeiro-vps_db-data` |
| `api` | API Express; só o caddy a alcança | — |
| `caddy` | HTTPS de `API_DOMAIN` (Let's Encrypt) e repasse para a API | volumes `ceifeiro-vps_caddy-*` |
| `backup` | Todo dia às 03:30, dump compactado em `deploy/vps/backups/` | `deploy/vps/backups/` |
| `offsite` | A cada hora, copia os dumps criptografados para um bucket fora da VPS | — |

---

## 0. Antes de começar

- Todo o código que vai ao ar commitado e enviado ao GitHub (`master` dos dois repositórios).
- O domínio `ceifeiro.com.br` (registro.br). O DNS pode ficar no próprio registro.br ou na
  Cloudflare (grátis).
- Se a plataforma for cobrada das igrejas, o plano Hobby da Vercel não serve: ele é só para uso
  pessoal não comercial. Use o plano Pro.

## 1. VPS

- Ubuntu 24.04 LTS, região **São Paulo** (a API fica perto dos usuários).
- **2 GB de RAM no mínimo; 4 GB recomendado.** 20 a 40 GB de disco sobram por anos (os dados de
  uma igreja média ocupam 1 a 2 MB por ano).

Acesse por SSH como root uma vez e prepare:

```bash
adduser ceifeiro && usermod -aG sudo ceifeiro
# copie sua chave pública para /home/ceifeiro/.ssh/authorized_keys e teste o login com ela antes:
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh

ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw enable

curl -fsSL https://get.docker.com | sh
usermod -aG docker ceifeiro      # entre de novo como ceifeiro para valer
```

O Ubuntu já instala atualizações de segurança sozinho (`unattended-upgrades`). Atenção: portas
publicadas pelo Docker ignoram o `ufw`. Aqui só o caddy publica portas, e elas são as públicas.

## 2. DNS

| Nome | Tipo | Valor |
| --- | --- | --- |
| `api` | A | IP da VPS (e AAAA com o IPv6, se houver) |
| `app` | o que a Vercel mostrar | projeto `ceifeiro` › Settings › Domains |
| `@` e `www` | o que a Vercel mostrar | projeto do site de apresentação › Settings › Domains |

Desde 29/12/2026 o domínio usa os servidores de DNS da Vercel (`ns1` e `ns2.vercel-dns.com`): crie o
registro `api` na Vercel, em Domains › `ceifeiro.com.br` › DNS Records, e não no registro.br.

O site de apresentação (`ceifeiro.com.br`) não depende da VPS e pode ir ao ar antes: o passo a passo
está no README do repositório dele.

Na Cloudflare, deixe o registro `api` como **DNS only** (nuvem cinza): o caddy precisa receber a
conexão direto para emitir o certificado.

## 3. Instalar a API

```bash
mkdir -p ~/ceifeiro && cd ~/ceifeiro
git clone https://github.com/Ecle-Tech-Team/ceifeiro-api.git
cd ceifeiro-api/deploy/vps
cp .env.example .env && chmod 600 .env
openssl rand -hex 32    # rode uma vez para cada segredo
```

Repositório privado: use seu usuário do GitHub e, como senha, um token com leitura do repositório
(GitHub › Settings › Developer settings › Personal access tokens). Só o repositório da API vai
para a VPS; o site é construído pela Vercel.

Preencha o `deploy/vps/.env` (cada item está comentado):

- `APP_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`.
- `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET`: um valor novo do `openssl` para cada.
  Nunca reaproveite os de desenvolvimento ou do staging.
- Email da recuperação de senha: `EMAIL_CONTATO` + senha de app do Gmail em `SENHA_CONTATO`, ou um
  provedor SMTP em `SMTP_*`. Muitas VPS bloqueiam a porta 25; use 587.
- Backup externo: veja a seção 6 (pode subir sem e configurar depois).

## 4. Subir

```bash
docker compose up -d --build
docker compose ps
docker compose logs caddy | grep -i certificate    # "certificate obtained successfully"
curl -fsS https://api.ceifeiro.com.br/health     # {"status":"ok"}
```

O banco começa vazio, já com todas as migrations aplicadas.

## 5. Site na Vercel

1. Vercel › Add New › Project › importe o repositório `ceifeiro`. Framework: Next.js
   (detectado sozinho). Production Branch: `master`.
2. Settings › Environment Variables: `NEXT_PUBLIC_API_URL` = `https://api.ceifeiro.com.br`,
   marcado em **Production**. O valor entra no build: mudou, faça um novo deploy. Sem ele, o build de
   produção falha de propósito.
3. Settings › Domains: adicione `app.ceifeiro.com.br` e crie no DNS o registro que a Vercel
   indicar.
4. No projeto do site de apresentação, defina `NEXT_PUBLIC_SISTEMA_URL` =
   `https://app.ceifeiro.com.br` e publique de novo: "Entrar" e "Testar grátis" passam a abrir o sistema.
5. Abra `https://app.ceifeiro.com.br`, clique em **Cadastre sua igreja** e crie a igreja e o pastor.
   Depois teste **Esqueci a senha** com um email real.

Deploys de preview (`*.vercel.app`) abrem, mas o login não funciona neles por causa do cookie. Para
testar uma mudança antes de publicar, rode localmente (`docs/LOCAL.md`).

## 6. Backup fora da VPS

O dump diário fica em `deploy/vps/backups/` (7 dias). Se a VPS sumir, ele some junto. O serviço
`offsite` copia cada dump, criptografado, para um bucket S3 compatível. Exemplo com Cloudflare R2
(a faixa gratuita cobre com folga os dumps de centenas de igrejas):

1. Cloudflare › R2 › Create bucket (ex.: `ceifeiro-backups`). Deixe o acesso público desligado.
2. R2 › Manage API tokens › Create API token: permissão **Object Read & Write**, só nesse bucket.
3. No `.env`: `S3_ENDPOINT=https://<id-da-conta>.r2.cloudflarestorage.com`, `S3_BUCKET`,
   `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
4. `BACKUP_CRYPT_PASSWORD`: uma senha longa (`openssl rand -hex 32`). **Guarde num gerenciador de
   senhas, fora da VPS.** Sem ela, os backups externos não podem ser lidos por ninguém, nem por você.

```bash
docker compose up -d offsite
docker compose exec backup bash /backup/backup.sh     # gera um dump agora
docker compose exec offsite sh /offsite/sync.sh once  # envia agora
docker compose exec offsite sh /offsite/sync.sh list  # confere o que está no bucket
```

### Ensaio de restauração (faça uma vez antes de ter clientes)

```bash
docker compose exec offsite sh /offsite/sync.sh get ceifeiro-AAAA-MM-DD-HHMM.sql.gz
docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "CREATE DATABASE teste_restauracao"'
gunzip -c backups/restaurados/ceifeiro-AAAA-MM-DD-HHMM.sql.gz \
  | docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" teste_restauracao'
docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SELECT COUNT(*) FROM teste_restauracao.igreja; DROP DATABASE teste_restauracao"'
```

Restaurar de verdade (sobrescreve os dados atuais; faça um dump antes):

```bash
gunzip -c backups/restaurados/ceifeiro-AAAA-MM-DD-HHMM.sql.gz \
  | docker compose exec -T db sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"'
```

## 7. Monitoramento

Cadastre `https://api.ceifeiro.com.br/health` e `https://app.ceifeiro.com.br` num serviço de
verificação de disponibilidade (vários têm plano gratuito) com aviso por email ou celular. O
`/health` só responde 200 quando o banco responde.

## 8. Atualizar

Site: envie para a `master` do `ceifeiro`; a Vercel publica sozinha.

API:

```bash
cd ~/ceifeiro/ceifeiro-api && git pull
cd deploy/vps
docker compose exec backup bash /backup/backup.sh            # backup antes
docker compose build api
docker compose run --rm api node src/scripts/migrate.js      # migrations novas, se houver
docker compose up -d
docker image prune -f
```

Se uma mudança precisa de API e site novos ao mesmo tempo, atualize a API primeiro.

## Ver o banco do servidor

Crie `deploy/vps/compose.override.yaml` (o git ignora) publicando a porta só dentro da VPS:

```yaml
services:
  db:
    ports:
      - "127.0.0.1:3317:3306"
```

Depois `docker compose up -d db` e, no seu computador, `ssh -L 3317:127.0.0.1:3317 ceifeiro@<vps>`
e conecte em `localhost:3317` (no DBeaver, `allowPublicKeyRetrieval=true`). São dados reais de
clientes: prefira só consultar e faça um backup antes de qualquer alteração.

## Problemas comuns

| Sintoma | O que ver |
| --- | --- |
| Certificado não sai | `docker compose logs caddy`. O DNS de `api` aponta para a VPS? Portas 80 e 443 abertas no firewall do provedor? Na Cloudflare, o registro está como DNS only? |
| Login volta para a tela de entrada | O site está em `app.` do mesmo domínio da API? `NEXT_PUBLIC_API_URL` usa `https://`? Fez novo deploy depois de mudar a variável? |
| "Origem não permitida" | O endereço aberto no navegador é exatamente `https://APP_DOMAIN`? Outro nome (ex.: `www.`) vai em `CORS_EXTRA` |
| Código de recuperação não chega | `docker compose logs api \| grep -i email`. Gmail exige senha de app |
| `db` não fica saudável | `docker compose logs db`. Senhas trocadas no `.env` depois do primeiro start não valem: o MySQL guarda as do primeiro start |
| Backup externo não sobe | `docker compose logs offsite`. Endpoint, bucket e permissão do token |
