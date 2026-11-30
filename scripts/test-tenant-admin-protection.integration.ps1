$tttAdminId = "cmwbztszi0001uqroml7ixldn"
$acmeAdminId = "cmwc15x0l0009uqrowihslhma"

function Test-RequestDenied {
    param(
        [string]$Description,
        [string]$Uri,
        [string]$Method,
        [int[]]$ExpectedStatuses,
        [string]$Body
    )

    try {
        $requestParams = @{
            Uri     = $Uri
            Method  = $Method
            Headers = @{
                Authorization = "Bearer $global:tttAdminToken"
            }
        }

        if ($Body) {
            $requestParams.ContentType = "application/json"
            $requestParams.Body = $Body
        }

        Invoke-RestMethod @requestParams | Out-Null

        Write-Host "FAILED: $Description was unexpectedly allowed."
        return $false
    }
    catch {
        $statusCode = [int]$_.Exception.Response.StatusCode

        if ($ExpectedStatuses -contains $statusCode) {
            Write-Host "PASSED: $Description was rejected with HTTP $statusCode."
            return $true
        }

        Write-Host "FAILED: $Description returned unexpected HTTP $statusCode."
        return $false
    }
}

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    Write-Host "`nTesting privileged ADMIN account protection..."

    $selfRoleBody = @{
        role = "ANALYST"
    } | ConvertTo-Json

    $crossTenantRoleBody = @{
        role = "ANALYST"
    } | ConvertTo-Json

    $results = @()

    $results += Test-RequestDenied `
        -Description "Changing own ADMIN role" `
        -Uri "http://127.0.0.1:3000/api/v1/users/$tttAdminId" `
        -Method Patch `
        -ExpectedStatuses @(403) `
        -Body $selfRoleBody

    $results += Test-RequestDenied `
        -Description "Deactivating own ADMIN account" `
        -Uri "http://127.0.0.1:3000/api/v1/users/$tttAdminId/deactivate" `
        -Method Patch `
        -ExpectedStatuses @(400)

    $results += Test-RequestDenied `
        -Description "Changing Acme ADMIN role across tenants" `
        -Uri "http://127.0.0.1:3000/api/v1/users/$acmeAdminId" `
        -Method Patch `
        -ExpectedStatuses @(404) `
        -Body $crossTenantRoleBody

    if ($results.Count -eq 3 -and @($results | Where-Object { $_ -eq $false }).Count -eq 0) {
        Write-Host "`nALL ADMIN PROTECTION TESTS PASSED."
    }
    else {
        throw "One or more ADMIN protection tests failed."
    }
}
catch {
    Write-Host "`nADMIN protection test failed."
    Write-Host $_.Exception.Message
}