$analystId = "cmwc03isi0005uqro7davj46j"

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users/$analystId/deactivate" `
        -Method Patch `
        -Headers @{ Authorization = "Bearer $global:tttAdminToken" }

    Write-Host "`nANALYST deactivation request completed."

    $result | Select-Object id, name, email, role, orgId, isActive | Format-List

    if ($result.isActive -eq $false) {
        Write-Host "PASSED: ANALYST account is now inactive."
    }
    else {
        throw "Account was not confirmed inactive by the API response."
    }
}
catch {
    Write-Host "`nANALYST deactivation failed."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}