$foreignUserId = "cmwc15x0l0009uqrowihslhma"

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $headers = @{
        Authorization = "Bearer $global:tttAdminToken"
    }

    $body = @{
        name = "Unauthorized Cross-Tenant Modification"
    } | ConvertTo-Json

    Write-Host "`nTEST 1: Attempting to modify Acme ADMIN..."

    try {
        $result = Invoke-RestMethod `
            -Uri "http://127.0.0.1:3000/api/v1/users/$foreignUserId" `
            -Method Patch `
            -ContentType "application/json" `
            -Headers $headers `
            -Body $body

        throw "SECURITY FAILURE: TTT modified an Acme user."
    }
    catch {
        $statusCode = $null

        if ($_.Exception.Response) {
            $statusCode = [int]$_.Exception.Response.StatusCode
        }

        if ($statusCode -eq 404) {
            Write-Host "PASSED: Cross-tenant modification returned 404."
        }
        elseif ($statusCode) {
            throw "Unexpected modification response: HTTP $statusCode"
        }
        else {
            throw
        }
    }

    Write-Host "`nTEST 2: Attempting to deactivate Acme ADMIN..."

    try {
        $result = Invoke-RestMethod `
            -Uri "http://127.0.0.1:3000/api/v1/users/$foreignUserId/deactivate" `
            -Method Patch `
            -Headers $headers

        throw "SECURITY FAILURE: TTT deactivated an Acme user."
    }
    catch {
        $statusCode = $null

        if ($_.Exception.Response) {
            $statusCode = [int]$_.Exception.Response.StatusCode
        }

        if ($statusCode -eq 404) {
            Write-Host "PASSED: Cross-tenant deactivation returned 404."
        }
        elseif ($statusCode) {
            throw "Unexpected deactivation response: HTTP $statusCode"
        }
        else {
            throw
        }
    }

    Write-Host "`nCROSS-TENANT MODIFICATION TESTS COMPLETED."
}
catch {
    Write-Host "`nCROSS-TENANT MODIFICATION TEST FAILED OR COULD NOT COMPLETE."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}
finally {
    $body = $null
}