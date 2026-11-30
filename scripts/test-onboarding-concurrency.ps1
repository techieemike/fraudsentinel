$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $repo 'apps/api')
$integrationDatabase = 'fraudsentinel_onboarding_test_' + [guid]::NewGuid().ToString('N').Substring(0,12)
if ($integrationDatabase -notmatch '^fraudsentinel_onboarding_test_[a-f0-9]{12}$') { throw 'Invalid isolated target.' }
$schemaArchive = Join-Path $repo ('database-backups/' + $integrationDatabase + '.schema.dump')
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
Docker-ArchiveProcess -DockerArguments @('exec','fraudsentinel-postgres','pg_dump','-Fc','--schema-only','-U','fraudsentinel','-d','fraudsentinel') -OutputArchive $schemaArchive
Docker-ArchiveProcess -DockerArguments @('exec','-i','fraudsentinel-postgres','pg_restore','--file=/dev/null') -InputArchive $schemaArchive
& docker.exe exec fraudsentinel-postgres createdb -U fraudsentinel $integrationDatabase
if ($LASTEXITCODE -ne 0) { throw 'Isolated database creation failed. No recovery attempted.' }
Docker-ArchiveProcess -DockerArguments @('exec','-i','fraudsentinel-postgres','pg_restore','--schema-only','--no-owner','--no-privileges','-U','fraudsentinel','-d',$integrationDatabase) -InputArchive $schemaArchive
$env:FRAUDSENTINEL_ISOLATED_DB = $integrationDatabase
$securityFile = Join-Path $env:LOCALAPPDATA 'FraudSentinel/security.env'
node --env-file=$securityFile --env-file=.env -r ts-node/register/transpile-only test/onboarding-concurrency.integration.ts
if ($LASTEXITCODE -ne 0) { throw 'Isolated integration test failed. Preserve it for inspection.' }
Write-Output ('Isolated fixture database retained: ' + $integrationDatabase)
