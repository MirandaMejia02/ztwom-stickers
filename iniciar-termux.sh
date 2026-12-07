#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"

for programa in node ffmpeg ffprobe yt-dlp; do
    if ! command -v "$programa" >/dev/null; then
        printf 'Falta %s. Ejecutá bash instalar-termux.sh.\n' "$programa" >&2
        exit 1
    fi
done

if [[ ! -d node_modules/@whiskeysockets/baileys ]]; then
    printf '%s\n' 'Faltan dependencias. Ejecutá bash instalar-termux.sh.' >&2
    exit 1
fi

if [[ ! -e .env && -z "${WA_ADMIN_NUMBER:-}" ]]; then
    read -r -p 'Tu número de WhatsApp con código de país: ' numero
    numero=${numero//[[:space:]()+-]/}
    if [[ ! "$numero" =~ ^[1-9][0-9]{6,14}$ ]]; then
        printf '%s\n' 'Ingresá un número internacional válido, por ejemplo 503 seguido de los 8 dígitos.' >&2
        exit 1
    fi
    (set -o noclobber; printf 'WA_ADMIN_NUMBER=%s\n' "$numero" > .env)
fi

exec node --env-file-if-exists=.env index.js --codigo --usar-numero-admin
