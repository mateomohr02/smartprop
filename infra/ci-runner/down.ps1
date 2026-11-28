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
  # Parada ordenada: el runner cierra su sesion en GitHub (con `rm -f` la sesion queda colgada unos minutos y un runner nuevo con el mismo nombre choca con ella).
  docker stop -t 90 $name | Out-Null
  docker rm $name | Out-Null
  Write-Host "$name eliminado."
}

# Desregistrar los que quedaron en GitHub con ese prefijo (el filtro va en PowerShell: evita problemas de comillas con jq).
$rows = @(& $gh api "repos/$Repo/actions/runners" --jq '.runners[] | [.id, .name] | @tsv')
foreach ($row in $rows) {
  $id, $rname = $row -split "`t"
  if ($rname -like 'smartprop-local-*') {
    & $gh api -X DELETE "repos/$Repo/actions/runners/$id" | Out-Null
    Write-Host "Runner $rname desregistrado."
  }
}

if ($PurgeVolumes) {
  $vols = @(docker volume ls --filter 'name=smartprop-ci-' --format '{{.Name}}')
  foreach ($v in $vols) { docker volume rm $v | Out-Null; Write-Host "Volumen $v eliminado." }
}
Write-Host 'Listo.'
