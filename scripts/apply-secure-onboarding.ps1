$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $repo 'apps/api')
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$backup = Join-Path $repo ('database-backups/standard_pre_mandatory_mfa_' + $stamp + '.dump')
$baseline = $backup + '.baseline.json'
node --env-file=.env scripts/security-migration-preflight.cjs before $baseline
if ($LASTEXITCODE -ne 0) { throw 'Preflight failed. No migration executed.' }
$docker = (Get-Command docker.exe).Source
function Docker-ArchiveProcess([string[]]$DockerArguments, [string]$InputArchive, [string]$OutputArchive) {
  $info = [System.Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $docker
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $info.RedirectStandardInput = [bool]$InputArchive
  foreach ($argument in $DockerArguments) { $info.ArgumentList.Add($argument) }
  $process = [System.Diagnostics.Process]::new()
  $process.StartInfo = $info
  $null = $process.Start()
  $errors = $process.StandardError.ReadToEndAsync()
  if ($InputArchive) {
    $inputFile = [System.IO.File]::OpenRead($InputArchive)
    try { $inputFile.CopyTo($process.StandardInput.BaseStream) } finally { $inputFile.Dispose(); $process.StandardInput.Close() }
  }
  if ($OutputArchive) {
    $outputFile = [System.IO.File]::Open($OutputArchive, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    try { $process.StandardOutput.BaseStream.CopyTo($outputFile) } finally { $outputFile.Dispose() }
  } else { $null = $process.StandardOutput.ReadToEnd() }
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) { throw 'Database archive operation failed. No migration should proceed.' }
  $null = $errors.GetAwaiter().GetResult()
}
Docker-ArchiveProcess -DockerArguments @('exec','fraudsentinel-postgres','pg_dump','-Fc','-U','fraudsentinel','-d','fraudsentinel') -OutputArchive $backup
if ((Get-Item -LiteralPath $backup).Length -lt 1000) { throw 'Backup is unexpectedly small.' }
Docker-ArchiveProcess -DockerArguments @('exec','-i','fraudsentinel-postgres','pg_restore','--file=/dev/null') -InputArchive $backup
Write-Output ('Validated backup: ' + $backup)
node --env-file=.env node_modules/prisma/build/index.js migrate deploy
if ($LASTEXITCODE -ne 0) { throw 'Migration failed. Stop without attempting recovery.' }
node --env-file=.env node_modules/prisma/build/index.js generate
if ($LASTEXITCODE -ne 0) { throw 'Client generation failed. Stop and report.' }
node --env-file=.env scripts/security-migration-preflight.cjs after $baseline
if ($LASTEXITCODE -ne 0) { throw 'Post-migration verification failed. Stop and report.' }
node --env-file=.env node_modules/prisma/build/index.js migrate status
if ($LASTEXITCODE -ne 0) { throw 'Migration status failed.' }
