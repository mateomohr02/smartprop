<#
.SYNOPSIS
  Baja y desregistra los runners propios (idempotente).
.DESCRIPTION
  Para y borra los contenedores `smartprop-local-*` y los quita de GitHub (si no, quedarian "offline").
  Los volumenes (copias de trabajo y cache) se conservan salvo que se pase -PurgeVolumes.
  No toca ningun otro contenedor (ni los de Testcontainers de otras tareas).
#>
[CmdletBinding()]
param(
  [string]$Repo = 'mateomohr02/smartprop',
  [switch]$PurgeVolumes
)
$ErrorActionPreference = 'Stop'
$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) { $gh = 'C:\Program Files\GitHub CLI\gh.exe' }

$names = @(docker ps -a --filter 'name=^/smartprop-local-' --format '{{.Names}}')
foreach ($name in $names) {
  docker rm -f $name | Out-Null
  Write-Host "$name eliminado."
}

# Desregistrar los que quedaron en GitHub con ese prefijo.
$runners = (& $gh api "repos/$Repo/actions/runners" --jq '.runners[] | select(.name | startswith("smartprop-local-")) | .id')
foreach ($id in @($runners)) {
  if ($id) { & $gh api -X DELETE "repos/$Repo/actions/runners/$id" | Out-Null; Write-Host "Runner $id desregistrado." }
}

if ($PurgeVolumes) {
  $vols = @(docker volume ls --filter 'name=smartprop-ci-' --format '{{.Name}}')
  foreach ($v in $vols) { docker volume rm $v | Out-Null; Write-Host "Volumen $v eliminado." }
}
Write-Host 'Listo.'
