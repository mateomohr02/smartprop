#!/usr/bin/env bash
# Registra el runner la primera vez que arranca el contenedor y despues solo lo ejecuta.
# La configuracion (.runner, .credentials) queda en la capa del contenedor: `docker restart` no
# re-registra; `down.ps1` + `up.ps1` (contenedor nuevo) si, con un token nuevo.
# El token de registro (RUNNER_REG_TOKEN) dura 1 hora y no se vuelve a usar despues de registrar.
set -euo pipefail
cd /home/runner

: "${RUNNER_REPO_URL:?falta RUNNER_REPO_URL}"
: "${RUNNER_NAME:?falta RUNNER_NAME}"

if [ ! -f .runner ]; then
  : "${RUNNER_REG_TOKEN:?falta RUNNER_REG_TOKEN para el primer arranque}"
  ./config.sh --unattended --replace \
    --url "$RUNNER_REPO_URL" \
    --token "$RUNNER_REG_TOKEN" \
    --name "$RUNNER_NAME" \
    --labels "${RUNNER_LABELS:-smartprop-local}" \
    --work _work >/dev/null
  echo "Runner $RUNNER_NAME registrado."
fi

unset RUNNER_REG_TOKEN
exec ./run.sh
