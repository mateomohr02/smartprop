<#
.SYNOPSIS
  Levanta los runners propios de GitHub Actions de SmartProp (idempotente).
.DESCRIPTION
  Construye la imagen derivada (infra/ci-runner/Dockerfile) y deja N contenedores `smartprop-local-<i>`
  registrados SOLO en el repo, con el label `smartprop-local`, el socket de Docker montado y
  `--restart unless-stopped`. Re-ejecutarlo no duplica nada: un contenedor que ya corre se deja como esta,
  uno detenido se arranca, y solo los que faltan se crean (con un token de registro nuevo).
  El token de registro es un secreto: sale de `gh`, viaja por variable de entorno del proceso y nunca se imprime.
.PARAMETER VitestWorkers
  Tope de workers de Vitest en los jobs (la PC es compartida; con todos los nucleos las pruebas con limite de tiempo fallan).
.PARAMETER Count
  Cantidad de runners (por defecto 1; ver README.md para elegir).
#>
[CmdletBinding()]
param(
  [int]$Count = 1,
  [string]$Repo = 'mateomohr02/smartprop',
  [string]$RunnerVersion = '2.338.2',
  [string]$Label = 'smartprop-local',
  [int]$VitestWorkers = 4
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$image = "smartprop-ci-runner:$RunnerVersion"

$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) { $gh = 'C:\Program Files\GitHub CLI\gh.exe' }
if (-not (Test-Path $gh)) { throw 'No se encontro gh (GitHub CLI).' }

docker version --format '{{.Server.Version}}' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker no responde: inicie Docker Desktop.' }

Write-Host "Construyendo $image ..."
docker build --build-arg "RUNNER_VERSION=$RunnerVersion" -t $image $here | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Fallo docker build.' }

# GID del socket tal como lo ve un contenedor (en Docker Desktop suele ser 0): el usuario `runner` no es root.
$sockGid = (docker run --rm -v '/var/run/docker.sock:/var/run/docker.sock' --entrypoint stat $image -c '%g' /var/run/docker.sock).Trim()
if ($LASTEXITCODE -ne 0 -or $sockGid -notmatch '^\d+$') { throw 'No se pudo leer el GID del socket de Docker.' }

for ($i = 1; $i -le $Count; $i++) {
  $name = "smartprop-local-$i"
  $state = docker ps -a --filter "name=^/$name$" --format '{{.State}}'
  if ($state -eq 'running') { Write-Host "$name ya esta corriendo."; continue }
  if ($state) { docker start $name | Out-Null; Write-Host "$name arrancado."; continue }

  # El token dura 1 hora. Se pasa por entorno del proceso (`-e NOMBRE` sin valor): no queda en la linea de comandos.
  $env:RUNNER_REG_TOKEN = (& $gh api -X POST "repos/$Repo/actions/runners/registration-token" --jq .token)
  if ($LASTEXITCODE -ne 0 -or -not $env:RUNNER_REG_TOKEN) { throw 'No se pudo obtener el token de registro (permisos de admin del repo).' }
  try {
    # --network host: en Docker Desktop (WSL2) es la red de la VM de Docker, donde estan publicados los puertos de los
    # contenedores hermanos de Testcontainers: asi `127.0.0.1:<puerto>` los alcanza y la API los reconoce como base
    # local (los fakes de la API lo exigen). No es el ajuste "host networking" de Docker Desktop ni lo toca.
    # Como los runners comparten esa red, cada uno usa su propia base de puertos del E2E.
    $portBase = 24100 + ($i - 1) * 1000
    docker run -d --name $name --restart unless-stopped --network host `
      --group-add $sockGid --shm-size=1g --cpu-shares 4096 `
      -v '/var/run/docker.sock:/var/run/docker.sock' `
      -v "smartprop-ci-work-${i}:/home/runner/_work" `
      -v 'smartprop-ci-cache:/home/runner/.cache' `
      -e RUNNER_REG_TOKEN `
      -e "RUNNER_REPO_URL=https://github.com/$Repo" `
      -e "RUNNER_NAME=$name" `
      -e "RUNNER_LABELS=$Label" `
      -e 'TESTCONTAINERS_HOST_OVERRIDE=127.0.0.1' `
      -e "E2E_PORT_BASE=$portBase" `
      -e 'RUNNER_TOOL_CACHE=/home/runner/_work/_tool' `
      -e "VITEST_MAX_WORKERS=$VitestWorkers" `
      $image | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Fallo docker run de $name." }
  } finally {
    Remove-Item Env:RUNNER_REG_TOKEN -ErrorAction SilentlyContinue
  }
  Write-Host "$name creado."
}
Write-Host "Listo. Estado en GitHub: gh api repos/$Repo/actions/runners --jq '.runners[] | [.name,.status] | @tsv'"
