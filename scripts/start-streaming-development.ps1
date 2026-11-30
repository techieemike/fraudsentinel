param([switch]$RestartApi,[switch]$EnableSimulator)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$projectRoot=Split-Path $PSScriptRoot -Parent
$apiRoot=Join-Path $projectRoot 'apps/api'
$modelRoot=Join-Path $projectRoot 'apps/ml-service'
$webRoot=Join-Path $projectRoot 'apps/web'
$logRoot=Join-Path $env:TEMP 'FraudSentinel-streaming'
New-Item -ItemType Directory -Path $logRoot -Force | Out-Null
$stamp=Get-Date -Format yyyyMMddHHmmss
function Listener([int]$Port){Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1}
function Health([string]$Url){Invoke-RestMethod -Uri $Url -TimeoutSec 10}
if(!(Test-Path (Join-Path $apiRoot 'dist/main.js'))){throw 'Build the API before starting streaming.'}
if(!(Test-Path (Join-Path $modelRoot 'artifacts-v3-1/manifest.json'))){throw 'Trained model artifacts are missing.'}
if(!(Listener 8001)){
  $scorerPython = Join-Path $modelRoot '.venv-signed311\Scripts\python.exe'
  if(!(Test-Path -LiteralPath $scorerPython)){
    throw 'Verified ML environment missing. Restore .venv-signed311 before startup.'
  }
  Start-Process -FilePath $scorerPython -ArgumentList @('-B','enterprise_server.py') -WorkingDirectory $modelRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot "scorer-$stamp.out.log") -RedirectStandardError (Join-Path $logRoot "scorer-$stamp.err.log") | Out-Null
}
$ready=$false
for($attempt=0;$attempt -lt 30;$attempt++){try{if((Health 'http://127.0.0.1:8001/health').version -eq 'synthetic-trees-graphsage-v3.1'){$ready=$true;break}}catch{};Start-Sleep -Milliseconds 500}
if(!$ready){throw 'The trained scorer is not healthy on8001; existing processes were not stopped.'}
$existing=Listener 3300
if($existing){
  if(!$RestartApi){throw 'API already listens on3300. Use -RestartApi to restart the verified compiled API with streaming enabled.'}
  if((Health 'http://127.0.0.1:3300/api/v1/health').service -ne 'fraudsentinel-api'){throw 'The listener is not the FraudSentinel API.'}
  $process=Get-CimInstance Win32_Process -Filter ('ProcessId='+$existing.OwningProcess)
  if($process.Name -ne 'node.exe' -or $process.CommandLine -notmatch 'dist[/\\]main'){throw 'Unrecognised API listener; inspect it manually.'}
  Stop-Process -Id $existing.OwningProcess
}
$settings=@{NODE_ENV='development';KAFKA_BROKERS='127.0.0.1:9092';KAFKA_TRANSACTION_TOPIC='fraudsentinel.transactions.v1';KAFKA_DEAD_LETTER_TOPIC='fraudsentinel.transactions.v1.dead-letter';KAFKA_GROUP_ID='fraudsentinel-scoring-v1';KAFKA_WORKER_ENABLED='true';FRAUD_SCORER_URL='http://127.0.0.1:8001/score';IN_APP_NOTIFICATIONS_ENABLED='true';SANDBOX_ALERTS_ENABLED='false';SIMULATOR_ENABLED=([string]$EnableSimulator.IsPresent).ToLowerInvariant();SIMULATOR_WORKER_ENABLED='true'}
$previous=@{}
try{
  foreach($key in $settings.Keys){$previous[$key]=[Environment]::GetEnvironmentVariable($key,'Process');[Environment]::SetEnvironmentVariable($key,$settings[$key],'Process')}
  Start-Process -FilePath (Get-Command node).Source -ArgumentList @('--enable-source-maps','dist/main') -WorkingDirectory $apiRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot "api-$stamp.out.log") -RedirectStandardError (Join-Path $logRoot "api-$stamp.err.log") | Out-Null
}finally{foreach($key in $previous.Keys){[Environment]::SetEnvironmentVariable($key,$previous[$key],'Process')}}
$ready=$false
for($attempt=0;$attempt -lt 40;$attempt++){try{$result=Health 'http://127.0.0.1:3300/api/v1/health';if($result.database -eq 'connected' -and $result.redis -eq 'connected'){$ready=$true;break}}catch{};Start-Sleep -Milliseconds 500}
if(!$ready){throw 'API startup or database/cache health failed; inspect the new runtime logs. No database changes were attempted.'}
if(!(Listener 3001)){
  if(!(Test-Path (Join-Path $webRoot '.next/BUILD_ID'))){throw 'Build the frontend before starting it.'}
  Start-Process -FilePath (Get-Command node).Source -ArgumentList @('node_modules/next/dist/bin/next','start','-p','3001') -WorkingDirectory $webRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot "web-$stamp.out.log") -RedirectStandardError (Join-Path $logRoot "web-$stamp.err.log") | Out-Null
}
Write-Output 'API healthy: http://127.0.0.1:3300/api/v1/health'
Write-Output 'Frontend: http://localhost:3001'
Write-Output 'Trained scorer: http://127.0.0.1:8001/health'
Write-Output ('Simulator enabled: '+$EnableSimulator.IsPresent)
Write-Output ('Runtime logs: '+$logRoot)
