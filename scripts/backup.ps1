param([string]$Directory = "backups")
$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $Directory | Out-Null
$name = "formline-$(Get-Date -Format 'yyyyMMdd-HHmmss').archive.gz"
$container = docker compose ps -q mongo
if (!$container) { throw "Start the Compose MongoDB service before running a backup." }
docker compose exec -T mongo mongodump --uri "mongodb://localhost:27017/?replicaSet=rs0" --db formline --archive="/tmp/$name" --gzip
if ($LASTEXITCODE -ne 0) { throw "mongodump failed." }
docker cp "${container}:/tmp/$name" (Join-Path $Directory $name)
if ($LASTEXITCODE -ne 0) { throw "Backup copy failed." }
docker compose exec -T mongo rm -f "/tmp/$name"
Write-Output (Join-Path $Directory $name)

