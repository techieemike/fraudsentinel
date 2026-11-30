
$body = @{
    name     = "Unauthorized Second Admin"
    email    = "ttt.unauthorized.admin@fraudsentinel.test"
    password = "FraudSentinel-Test-Admin-2026!"
    role     = "ADMIN"
} | ConvertTo-Json

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $global:tttAdminToken" } `
        -Body $body

    Write-Host "`nSECURITY TEST FAILED: The tenant ADMIN created another ADMIN."
    $result | Select-Object id, name, email, role, orgId | Format-List
}
catch {
    $statusCode = $null

    if ($_.Exception.Response) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }

    if ($statusCode -eq 403) {
        Write-Host "`nSECURITY TEST PASSED: API rejected the privilege escalation."
        Write-Host "HTTP status: 403 Forbidden"
    }
    elseif ($statusCode) {
        Write-Host "`nUnexpected HTTP response: $statusCode"

        if ($_.ErrorDetails.Message) {
            Write-Host $_.ErrorDetails.Message
        }
    }
    else {
        Write-Host "`nSecurity test could not complete."
        Write-Host $_.Exception.Message
    }
}
finally {
    $body = $null
}
