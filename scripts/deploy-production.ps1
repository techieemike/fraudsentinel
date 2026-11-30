[CmdletBinding()]
param(
    [switch] $ConfirmProductionChange,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $EnvFile,

    [string] $ComposeFile = 'infrastructure/docker/docker-compose.application.yml',

    [string] $ProxyFile = 'infrastructure/docker/docker-compose.proxy.yml',

    [switch] $Build,

    [switch] $PullImages,

    [ValidateRange(30,900)]
    [int] $HealthTimeoutSeconds = 180
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $ConfirmProductionChange) {
    throw 'Deployment is disabled without explicit production approval.'
}

if ($Build -and $PullImages) {
    throw 'Choose either -Build or -PullImages, not both.'
}

if (-not $Build -and -not $PullImages) {
    throw 'Specify -Build or -PullImages explicitly.'
}

$repo = Split-Path -Parent $PSScriptRoot

$originalLocation = Get-Location

function Invoke-ComposeChecked {
    param(
        [Parameter(Mandatory = $true)]
        [string] $Description,

        [Parameter(Mandatory = $true)]
        [string[]] $Arguments
    )

    Write-Host $Description -ForegroundColor Cyan

    & docker compose @Arguments

    if ($LASTEXITCODE -ne 0) {
        throw "$Description FAILED. Exit code: $LASTEXITCODE"
    }
}

try {
    Set-Location -LiteralPath $repo

    if (!(Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
        throw 'Explicit production environment file not found.'
    }

    $resolvedEnv = (
        Resolve-Path -LiteralPath $EnvFile
    ).Path

    $envName = Split-Path -Leaf $resolvedEnv

    if ($envName -match '(?i)example|sample|template') {
        throw 'Example, sample and template environment files are prohibited.'
    }

    foreach ($file in @($ComposeFile, $ProxyFile)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "Compose configuration not found: $file"
        }
    }

    $composeArgs = @(
        '--project-name', 'fraudsentinel-application',
        '--env-file', $resolvedEnv,
        '-f', $ComposeFile,
        '-f', $ProxyFile
    )

    Invoke-ComposeChecked `
        -Description 'Validating production Compose configuration' `
        -Arguments ($composeArgs + @('config', '--quiet'))

    if ($Build) {
        Invoke-ComposeChecked `
            -Description 'Building production images' `
            -Arguments ($composeArgs + @('build'))

        Invoke-ComposeChecked `
            -Description 'Pulling reverse proxy image' `
            -Arguments ($composeArgs + @('pull', 'proxy'))
    }
    else {
        Invoke-ComposeChecked `
            -Description 'Pulling configured production images' `
            -Arguments ($composeArgs + @('pull'))
    }

    Write-Host "`n===== PRODUCTION IMAGE GATE =====" `
        -ForegroundColor Cyan

    $configuredImages = @(
        & docker compose @composeArgs config --images
    )

    if (
        $LASTEXITCODE -ne 0 -or
        $configuredImages.Count -eq 0
    ) {
        throw 'Unable to resolve production image references.'
    }

    foreach ($reference in ($configuredImages | Sort-Object -Unique)) {
        $imageId = & docker image inspect `
            --format '{{.Id}}' $reference

        if (
            $LASTEXITCODE -ne 0 -or
            $imageId -notmatch '^sha256:[a-f0-9]{64}$'
        ) {
            throw "Required production image unavailable: $reference"
        }

        Write-Host "PASS: Image available: $reference"
    }

    Write-Host 'PRODUCTION IMAGE GATE PASSED' `
        -ForegroundColor Green

    Write-Host "`n===== MANDATORY DATABASE GATE =====" `
        -ForegroundColor Cyan

    $runArgs = $composeArgs + @(
        'run',
        '--rm',
        '--no-deps',
        '--pull', 'never',
        '-T',
        'api'
    )

    Invoke-ComposeChecked `
        -Description 'Applying Prisma production migrations' `
        -Arguments ($runArgs + @(
            'node',
            'node_modules/prisma/build/index.js',
            'migrate',
            'deploy',
            '--config',
            'prisma.config.ts'
        ))

    Invoke-ComposeChecked `
        -Description 'Verifying Prisma migration status' `
        -Arguments ($runArgs + @(
            'node',
            'node_modules/prisma/build/index.js',
            'migrate',
            'status',
            '--config',
            'prisma.config.ts'
        ))

    Invoke-ComposeChecked `
        -Description 'Seeding role permissions' `
        -Arguments ($runArgs + @(
            'node',
            '--import',
            'tsx',
            'prisma/seed.ts'
        ))

    Write-Host 'DATABASE GATE PASSED' `
        -ForegroundColor Green

    $applicationServices = @('api', 'worker', 'web', 'ml')

    Invoke-ComposeChecked `
        -Description 'Starting validated application services' `
        -Arguments (
            $composeArgs + @(
                'up',
                '-d',
                '--no-build',
                '--pull', 'never',
                '--wait',
                '--wait-timeout', "$HealthTimeoutSeconds"
            ) + $applicationServices
        )

    Write-Host "`n===== APPLICATION HEALTH GATE =====" `
        -ForegroundColor Cyan

    foreach ($service in $applicationServices) {
        $containerIds = @(
            & docker compose @composeArgs ps -q $service
        )

        if (
            $LASTEXITCODE -ne 0 -or
            $containerIds.Count -ne 1
        ) {
            throw "Unexpected container inventory for $service"
        }

        $containerId = $containerIds[0]

        $runningState = & docker inspect `
            --format '{{.State.Status}}' $containerId

        if (
            $LASTEXITCODE -ne 0 -or
            $runningState -ne 'running'
        ) {
            throw "Application service is not running: $service"
        }

        if ($service -ne 'worker') {
            $health = & docker inspect `
                --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' `
                $containerId

            if (
                $LASTEXITCODE -ne 0 -or
                $health -ne 'healthy'
            ) {
                throw "Application health check failed: $service"
            }

            Write-Host "PASS: $service healthy"
        }
        else {
            Write-Host 'PASS: Worker running state'
        }
    }

    $readinessCode = 'fetch("http://127.0.0.1:3300/api/v1/health/ready",{signal:AbortSignal.timeout(5000)}).then(r=>{if(r.status!==200)throw Error("Readiness HTTP "+r.status);console.log("API_READINESS_PASSED")}).catch(e=>{console.error(e.message);process.exitCode=1})'

    $readinessDeadline = (Get-Date).AddSeconds(
        $HealthTimeoutSeconds
    )

    $apiReady = $false

    do {
        $savedPreference = $ErrorActionPreference

        try {
            $ErrorActionPreference = 'Continue'

            $readyOutput = @(
                $readinessCode |
                    & docker compose @composeArgs exec `
                        -T api node - 2>&1
            )

            $readyExit = $LASTEXITCODE
        }
        finally {
            $ErrorActionPreference = $savedPreference
        }

        if (
            $readyExit -eq 0 -and
            $readyOutput -contains 'API_READINESS_PASSED'
        ) {
            $apiReady = $true
            break
        }

        Start-Sleep -Seconds 3

    } while ((Get-Date) -lt $readinessDeadline)

    if (!$apiReady) {
        throw 'API readiness verification failed.'
    }

    Write-Host 'PASS: API readiness endpoint'

    Write-Host 'APPLICATION HEALTH GATE PASSED' `
        -ForegroundColor Green

    Invoke-ComposeChecked `
        -Description 'Starting HTTPS reverse proxy' `
        -Arguments ($composeArgs + @(
            'up',
            '-d',
            '--no-deps',
            '--no-build',
            '--pull', 'never',
            '--wait',
            '--wait-timeout', "$HealthTimeoutSeconds",
            'proxy'
        ))

    $proxyIds = @(
        & docker compose @composeArgs ps -q proxy
    )

    if (
        $LASTEXITCODE -ne 0 -or
        $proxyIds.Count -ne 1
    ) {
        throw 'Unexpected reverse proxy container inventory.'
    }

    $proxyState = & docker inspect `
        --format '{{.State.Status}}' $proxyIds[0]

    if (
        $LASTEXITCODE -ne 0 -or
        $proxyState -ne 'running'
    ) {
        throw 'Reverse proxy is not running.'
    }

    Write-Host 'PASS: Reverse proxy running state'

    Invoke-ComposeChecked `
        -Description 'Inspecting deployed service status' `
        -Arguments ($composeArgs + @('ps'))

    Write-Host 'DEPLOYMENT STARTUP GATE PASSED' `
        -ForegroundColor Green

    Write-Warning 'Worker Kafka consumption requires functional verification.'
    Write-Warning 'Public HTTPS, smoke, authentication and security checks remain required.'
}
catch {
    Write-Warning 'Deployment failed or may be incomplete. Inspect service and database state before retrying.'
    throw
}
finally {
    Set-Location $originalLocation
}
