#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"

if ! command -v pkg >/dev/null; then
    printf '%s\n' 'Ejecutá este instalador en Termux para Android.' >&2
    exit 1
fi

pkg upgrade -y -o Dpkg::Options::=--force-confold
pkg install -y --no-install-recommends nodejs-lts npm ffmpeg python-yt-dlp
# npm 12 requires permission for the pinned tarball declared by this project.
npm ci --allow-remote=root --include=optional --ignore-scripts --no-audit --no-fund
node -e 'import("./envio-sticker.js")'

printf '\n%s\n' 'Instalación lista. Arrancá el bot con bash iniciar-termux.sh.'
