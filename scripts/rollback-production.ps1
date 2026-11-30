[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $EnvFile,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $ApiImage,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $WorkerImage,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $WebImage,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $MlImage,

    [switch] $ConfirmProductionChange,

    [switch] $ConfirmDatabaseCompatibility,

    [switch] $PullImages,

    [ValidateRange(30,900)]
    [int] $HealthTimeoutSeconds = 180,

    [string] $ComposeFile = 'infrastructure/docker/docker-compose.application.yml',

    [string] $ProxyFile = 'infrastructure/docker/docker-compose.proxy.yml'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $ConfirmProductionChange) {
    throw 'Rollback requires explicit production approval.'
}

if (-not $ConfirmDatabaseCompatibility) {
    throw 'Rollback requires confirmation that the previous application release supports the current database schema.'
}

$repo = Split-Path -Parent $PSScriptRoot
$originalLocation = Get-Location

$imageOverrides = @{
    API_IMAGE = $ApiImage
    WORKER_IMAGE = $WorkerImage
    WEB_IMAGE = $WebImage
    ML_IMAGE = $MlImage
}

$previousEnvironment = @{}

foreach ($key in $imageOverrides.Keys) {
    $previousEnvironment[$key] = [Environment]::GetEnvironmentVariable(
        $key,
        'Process'
    )
}

function Invoke-ComposeChecked {
    param(
        [string] $Description,
        [string[]] $Arguments
    )

    Write-Host $Description -ForegroundColor Cyan

    & docker compose @Arguments

    if ($LASTEXITCODE -ne 0) {
        throw "$Description FAILED. Exit code: $LASTEXITCODE"
    }
}

function Assert-ImageReference {
    param([string] $Reference)

    if (
        $Reference -notmatch '^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$'
    ) {
        throw 'Rollback images must use explicit repository references pinned by SHA256 digest.'
    }

    if ($Reference -match '(?i)ghcr\.io/example/|placeholder') {
        throw 'Placeholder image references are prohibited.'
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

    if (
        (Split-Path -Leaf $resolvedEnv) -match
        '(?i)example|sample|template'
    ) {
        throw 'Example, sample and template environment files are prohibited.'
    }

    foreach ($file in @($ComposeFile, $ProxyFile)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "Compose configuration missing: $file"
        }
    }

    foreach ($key in $imageOverrides.Keys) {
        Assert-ImageReference -Reference $imageOverrides[$key]

        [Environment]::SetEnvironmentVariable(
            $key,
            $imageOverrides[$key],
            'Process'
        )
    }

    $composeArgs = @(
        '--project-name', 'fraudsentinel-application',
        '--env-file', $resolvedEnv,
        '-f', $ComposeFile,
        '-f', $ProxyFile
    )

    Invoke-ComposeChecked `
        -Description 'Validating rollback Compose configuration' `
        -Arguments ($composeArgs + @('config', '--quiet'))

    $services = @('api', 'worker', 'web', 'ml')

    $configuredServices = @(
        & docker compose @composeArgs config --services
    )

    if ($LASTEXITCODE -ne 0) {
        throw 'Unable to inspect rollback service configuration.'
    }

    foreach ($service in $services) {
        if ($configuredServices -notcontains $service) {
            throw "Required rollback service missing: $service"
        }
    }

    if ($PullImages) {
        Invoke-ComposeChecked `
            -Description 'Pulling approved immutable rollback images' `
            -Arguments (
                $composeArgs + @('pull') + $services
            )
    }

    $expectedIds = @{}

    $serviceImages = @{
        api = $ApiImage
        worker = $WorkerImage
        web = $WebImage
        ml = $MlImage
    }

    foreach ($service in $services) {
        $reference = $serviceImages[$service]

        $imageId = & docker image inspect `
            --format '{{.Id}}' $reference

        if (
            $LASTEXITCODE -ne 0 -or
            $imageId -notmatch '^sha256:[a-f0-9]{64}$'
        ) {
            throw "Approved rollback image unavailable: $service"
        }

        $expectedIds[$service] = $imageId

        Write-Host "PASS: Rollback image available for $service"
    }

    Write-Host 'ROLLBACK IMAGE GATE PASSED' -ForegroundColor Green

    Write-Host 'Database schema will not be changed.'
    Write-Host 'Persistent data volumes will not be removed.'

    Invoke-ComposeChecked `
        -Description 'Applying approved application rollback' `
        -Arguments (
            $composeArgs + @(
                'up',
                '-d',
                '--no-build',
                '--pull', 'never',
                '--wait',
                '--wait-timeout', "$HealthTimeoutSeconds"
            ) + $services
        )

    foreach ($service in $services) {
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

        $runningImageId = & docker inspect `
            --format '{{.Image}}' $containerId

        if (
            $LASTEXITCODE -ne 0 -or
            $runningImageId -ne $expectedIds[$service]
        ) {
            throw "Running image does not match approved rollback image: $service"
        }

        $runningState = & docker inspect `
            --format '{{.State.Status}}' $containerId

        if (
            $LASTEXITCODE -ne 0 -or
            $runningState -ne 'running'
        ) {
            throw "Rollback service is not running: $service"
        }

        if ($service -ne 'worker') {
            $health = & docker inspect `
                --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' `
                $containerId

            if (
                $LASTEXITCODE -ne 0 -or
                $health -ne 'healthy'
            ) {
                throw "Rollback health check failed: $service"
            }

            Write-Host "PASS: $service image and health"
        }
        else {
            Write-Host 'PASS: Worker image and running state'
            Write-Warning 'Worker Kafka consumption requires separate functional verification.'
        }
    }

    Invoke-ComposeChecked `
        -Description 'Inspecting rollback service status' `
        -Arguments ($composeArgs + @('ps'))

    Write-Host 'APPLICATION ROLLBACK GATE PASSED' `
        -ForegroundColor Green

    Write-Host 'Public smoke tests and authenticated checks remain required.'
}
catch {
    Write-Warning 'Rollback may be incomplete. Inspect service state before retrying.'
    throw
}
finally {
    foreach ($key in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable(
            $key,
            $previousEnvironment[$key],
            'Process'
        )
    }

    Set-Location $originalLocation
}
