$body = @{
    name     = "Unauthorized Analyst Created User"
    email    = "ttt.unauthorized.analyst@fraudsentinel.test"
    password = "FraudSentinel-Analyst-Test-2026!"
    role     = "VIEWER"
} | ConvertTo-Json

try {
    if (-not $global:tttAnalystToken) {
        throw "TTT ANALYST token is missing. Log in again first."
    }

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $global:tttAnalystToken" } `
        -Body $body

    Write-Host "`nSECURITY TEST FAILED: ANALYST created a user."
    $result | Select-Object id, name, email, role, orgId | Format-List
}
catch {
    $statusCode = $null

    if ($_.Exception.Response) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }

    if ($statusCode -eq 403) {
        Write-Host "`nSECURITY TEST PASSED: ANALYST cannot create tenant users."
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