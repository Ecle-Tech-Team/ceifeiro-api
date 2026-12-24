#!/bin/sh
# Envia os dumps de /backups para um bucket S3 compatível (Cloudflare R2, Backblaze B2, AWS S3...).
# Com BACKUP_CRYPT_PASSWORD, os arquivos sobem criptografados (rclone crypt): sem essa senha
# ninguém lê os dados, nem você. Guarde-a fora da VPS.
#
#   sh /offsite/sync.sh           loop: envia a cada OFFSITE_EVERY_MINUTES e apaga os antigos
#   sh /offsite/sync.sh once      envia agora
#   sh /offsite/sync.sh list      lista o que está no bucket
#   sh /offsite/sync.sh get ARQ   baixa ARQ para /backups/restaurados/
set -eu

if [ -z "${S3_BUCKET:-}" ]; then
  echo "Backup externo desligado: preencha S3_BUCKET e as chaves no .env."
  # No loop fica parado (o container não reinicia sem parar); nos comandos manuais, encerra.
  [ "${1:-loop}" = loop ] && exec tail -f /dev/null
  exit 1
fi
: "${S3_ENDPOINT:?defina S3_ENDPOINT no .env}"
: "${S3_ACCESS_KEY_ID:?defina S3_ACCESS_KEY_ID no .env}"
: "${S3_SECRET_ACCESS_KEY:?defina S3_SECRET_ACCESS_KEY no .env}"

# Configuração do rclone só por variáveis de ambiente (nada gravado em disco).
export RCLONE_CONFIG_BUCKET_TYPE=s3
export RCLONE_CONFIG_BUCKET_PROVIDER="${S3_PROVIDER:-Cloudflare}"
export RCLONE_CONFIG_BUCKET_ENDPOINT="$S3_ENDPOINT"
export RCLONE_CONFIG_BUCKET_REGION="${S3_REGION:-auto}"
export RCLONE_CONFIG_BUCKET_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID"
export RCLONE_CONFIG_BUCKET_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_BUCKET_NO_CHECK_BUCKET=true
dest="bucket:${S3_BUCKET}/${S3_PREFIX:-ceifeiro}"

if [ -n "${BACKUP_CRYPT_PASSWORD:-}" ]; then
  export RCLONE_CONFIG_SEGURO_TYPE=crypt
  export RCLONE_CONFIG_SEGURO_REMOTE="$dest"
  export RCLONE_CONFIG_SEGURO_FILENAME_ENCRYPTION=off
  RCLONE_CONFIG_SEGURO_PASSWORD="$(rclone obscure "$BACKUP_CRYPT_PASSWORD")"
  export RCLONE_CONFIG_SEGURO_PASSWORD
  dest="seguro:"
else
  echo "Aviso: BACKUP_CRYPT_PASSWORD vazio, os dumps sobem sem criptografia própria."
fi

send() {
  rclone copy /backups "$dest" --include 'ceifeiro-*.sql.gz' --max-depth 1
  rclone delete "$dest" --include 'ceifeiro-*.sql.gz*' --min-age "${OFFSITE_KEEP_DAYS:-60}d"
  echo "Backup externo em dia ($(date '+%F %T'))."
}

case "${1:-loop}" in
  once) send ;;
  list) rclone lsl "$dest" ;;
  get)
    : "${2:?informe o nome do arquivo (veja: sync.sh list)}"
    mkdir -p /backups/restaurados
    case "$dest" in *:) src="${dest}$2" ;; *) src="$dest/$2" ;; esac
    rclone copy "$src" /backups/restaurados/
    echo "Baixado em backups/restaurados/$2"
    ;;
  loop)
    echo "Enviando /backups para ${S3_BUCKET}/${S3_PREFIX:-ceifeiro} a cada ${OFFSITE_EVERY_MINUTES:-60} min, guardando ${OFFSITE_KEEP_DAYS:-60} dias."
    while true; do
      send || echo "Falha no envio externo de $(date '+%F %T')" >&2
      sleep $(( ${OFFSITE_EVERY_MINUTES:-60} * 60 ))
    done
    ;;
  *) echo "Uso: sync.sh [loop|once|list|get ARQUIVO]" >&2; exit 2 ;;
esac
