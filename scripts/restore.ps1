param([Parameter(Mandatory=$true)][string]$Archive,[string]$TargetDatabase = "formline_restore")
$ErrorActionPreference = "Stop"
if ($TargetDatabase -notmatch '^[a-zA-Z0-9_]+$' -or $TargetDatabase -eq 'formline') {
  throw "Use a new verification database name."
}
$path = (Resolve-Path -LiteralPath $Archive).Path
$container = docker compose ps -q mongo
if (!$container) { throw "Start the Compose MongoDB service before restoring." }
$name = "restore-$([guid]::NewGuid().ToString('N')).archive.gz"
docker cp $path "${container}:/tmp/$name"
if ($LASTEXITCODE -ne 0) { throw "Archive copy failed." }
docker compose exec -T mongo mongorestore --uri "mongodb://localhost:27017/?replicaSet=rs0" --archive="/tmp/$name" --gzip "--nsInclude=formline.*" "--nsFrom=formline.*" "--nsTo=$TargetDatabase.*" --stopOnError
if ($LASTEXITCODE -ne 0) { throw "Restore failed." }
docker compose exec -T mongo rm -f "/tmp/$name"
Write-Output "Restored to $TargetDatabase"

