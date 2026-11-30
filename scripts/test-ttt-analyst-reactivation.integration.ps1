$analystId = "cmwc03isi0005uqro7davj46j"

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users/$analystId/activate" `
        -Method Patch `
        -Headers @{ Authorization = "Bearer $global:tttAdminToken" }

    Write-Host "`nANALYST reactivation request completed."

    $result | Select-Object id, name, email, role, orgId, isActive | Format-List

    if ($result.isActive -eq $true) {
        Write-Host "PASSED: ANALYST account is now active."
    }
    else {
        throw "Account was not confirmed active by the API response."
    }
}
catch {
    Write-Host "`nANALYST reactivation failed."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}