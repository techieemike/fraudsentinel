[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $PublicBaseUrl,

    [ValidateNotNullOrEmpty()]
    [string] $ExpectedStatus = 'ok',

    [ValidateRange(5,120)]
    [int] $TimeoutSeconds = 15
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$started = Get-Date
$passed = $false
$failure = ''

$client = $null
$handler = $null

function Invoke-SmokeRequest {
    param([string] $Path)

    $url = $script:smokeOrigin + $Path

    $response = $null

    try {
        $response = $script:client.GetAsync(
            $url
        ).GetAwaiter().GetResult()

        $content = $response.Content.ReadAsStringAsync(
        ).GetAwaiter().GetResult()

        $headers = @{}

        foreach ($header in $response.Headers) {
            $headers[$header.Key] = $header.Value -join ', '
        }

        foreach ($header in $response.Content.Headers) {
            $headers[$header.Key] = $header.Value -join ', '
        }

        return [pscustomobject]@{
            StatusCode = [int] $response.StatusCode
            Body = $content
            Headers = $headers
        }
    }
    finally {
        if ($null -ne $response) {
            $response.Dispose()
        }
    }
}

function Assert-Status {
    param(
        [string] $Path,
        [int] $Expected
    )

    $result = Invoke-SmokeRequest -Path $Path

    if ($result.StatusCode -ne $Expected) {
        throw "$Path returned HTTP $($result.StatusCode); expected $Expected."
    }

    Write-Host "PASS: $Path -> HTTP $Expected"

    return $result
}

function Get-HealthJson {
    param($Result)

    if (
        !$Result.Headers.ContainsKey('Content-Type') -or
        $Result.Headers['Content-Type'] -notmatch 'application/json'
    ) {
        throw 'Health response is not JSON.'
    }

    try {
        $body = $Result.Body | ConvertFrom-Json -ErrorAction Stop
    }
    catch {
        throw 'Health response contains invalid JSON.'
    }

    if ($null -eq $body -or $body -is [array]) {
        throw 'Health response has an unexpected JSON structure.'
    }

    return $body
}

function Assert-JsonProperty {
    param(
        $Body,
        [string] $Name,
        [string] $Expected
    )

    $property = $Body.PSObject.Properties[$Name]

    if (
        $null -eq $property -or
        $property.Value -cne $Expected
    ) {
        throw "Health property '$Name' did not match '$Expected'."
    }

    Write-Host "PASS: $Name = $Expected"
}

try {
    $uri = $null

    if (
        ![Uri]::TryCreate(
            $PublicBaseUrl,
            [UriKind]::Absolute,
            [ref]$uri
        )
    ) {
        throw 'A valid absolute production URL is required.'
    }

    if (
        $uri.Scheme -ne 'https' -or
        $uri.UserInfo -ne '' -or
        $uri.Query -ne '' -or
        $uri.Fragment -ne '' -or
        $uri.AbsolutePath -ne '/'
    ) {
        throw 'Provide an HTTPS origin without credentials, path, query or fragment.'
    }

    $script:smokeOrigin = $uri.GetLeftPart(
        [UriPartial]::Authority
    )

    Add-Type -AssemblyName System.Net.Http

    $handler = New-Object System.Net.Http.HttpClientHandler

    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $handler.UseDefaultCredentials = $false

    $client = New-Object System.Net.Http.HttpClient($handler)

    $client.Timeout = [TimeSpan]::FromSeconds(
        $TimeoutSeconds
    )

    $client.MaxResponseContentBufferSize = 1048576

    Write-Host "`n--- VERIFY PUBLIC API HEALTH ---"

    $healthResponse = Assert-Status `
        -Path '/api/v1/health' `
        -Expected 200

    $healthBody = Get-HealthJson -Result $healthResponse

    Assert-JsonProperty `
        -Body $healthBody `
        -Name 'status' `
        -Expected $ExpectedStatus

    Assert-JsonProperty `
        -Body $healthBody `
        -Name 'database' `
        -Expected 'connected'

    Assert-JsonProperty `
        -Body $healthBody `
        -Name 'redis' `
        -Expected 'connected'

    Write-Host "`n--- VERIFY API READINESS ---"

    $readyResponse = Assert-Status `
        -Path '/api/v1/health/ready' `
        -Expected 200

    $readyBody = Get-HealthJson -Result $readyResponse

    Assert-JsonProperty `
        -Body $readyBody `
        -Name 'status' `
        -Expected $ExpectedStatus

    Assert-JsonProperty `
        -Body $readyBody `
        -Name 'database' `
        -Expected 'connected'

    Assert-JsonProperty `
        -Body $readyBody `
        -Name 'redis' `
        -Expected 'connected'

    Assert-JsonProperty `
        -Body $readyBody `
        -Name 'service' `
        -Expected 'fraudsentinel-api'

    Write-Host 'PASS: Readiness response content'

    Write-Host "`n--- VERIFY UNAUTHENTICATED ACCESS IS REJECTED ---"

    $protectedPaths = @(
        '/api/rules',
        '/api/reports/summary',
        '/api/reports/export',
        '/api/transactions/analytics',
        '/api/models/telemetry'
    )

    foreach ($path in $protectedPaths) {
        $null = Assert-Status -Path $path -Expected 401
    }

    Write-Host "`n--- VERIFY INTERNAL ENDPOINT PROTECTION ---"

    $internalPaths = @(
        '/metrics',
        '/api/metrics',
        '/api/docs',
        '/api/stream/status'
    )

    foreach ($path in $internalPaths) {
        $null = Assert-Status -Path $path -Expected 404
    }

    Write-Host "`n--- VERIFY PUBLIC SECURITY HEADERS ---"

    $requiredHeaders = @{
        'Strict-Transport-Security' = 'max-age=[1-9][0-9]*'
        'X-Content-Type-Options' = '^nosniff$'
        'X-Frame-Options' = '^DENY$'
        'Referrer-Policy' = '^strict-origin-when-cross-origin$'
        'Permissions-Policy' = 'camera=\(\).*microphone=\(\).*geolocation=\(\)'
    }

    foreach ($name in $requiredHeaders.Keys) {
        if (!$healthResponse.Headers.ContainsKey($name)) {
            throw "Required security header missing: $name"
        }

        if (
            $healthResponse.Headers[$name] -notmatch
            $requiredHeaders[$name]
        ) {
            throw "Unexpected security header value: $name"
        }

        Write-Host "PASS: $name"
    }

    Write-Host "`n===== PUBLIC SMOKE VERIFICATION ====="

    Write-Host 'HTTPS certificate validation: PASSED'
    Write-Host 'API health response: PASSED'
    Write-Host 'Database connectivity: PASSED'
    Write-Host 'Redis connectivity: PASSED'
    Write-Host 'API readiness response: PASSED'
    Write-Host 'Unauthenticated access checks: 5/5'
    Write-Host 'Internal endpoint checks: 4/4'
    Write-Host 'Security headers: 5/5'

    Write-Warning 'Authenticated MFA, RBAC, tenant isolation and Kafka consumption require separate functional verification.'

    $passed = $true
}
catch {
    $failure = $_.Exception.Message

    Write-Host "ERROR: $failure" -ForegroundColor Red

    throw
}
finally {
    if ($null -ne $client) {
        $client.Dispose()
    }

    if ($null -ne $handler) {
        $handler.Dispose()
    }

    $elapsed = ((Get-Date) - $started).TotalSeconds

    Write-Host "Elapsed: $([Math]::Round($elapsed,2)) seconds"

    if ($passed) {
        Write-Host 'PRODUCTION PUBLIC SMOKE TEST - PASSED' `
            -ForegroundColor Green
    }
    else {
        Write-Host "PRODUCTION PUBLIC SMOKE TEST - FAILED - $failure" `
            -ForegroundColor Red
    }
}
