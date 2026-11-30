$securePassword = $null
$body = $null

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $securePassword = Read-Host "Enter a strong test password (minimum 16 characters)" -AsSecureString

    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $securePassword
    )

    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
        $pointer
    )

    if ($plainPassword.Length -lt 16) {
        throw "Password must contain at least 16 characters."
    }

    $body = @{
        name     = "Unauthorized Platform Admin"
        email    = "unauthorized.platform.admin@fraudsentinel.test"
        password = $plainPassword
        role     = "ADMIN"
    } | ConvertTo-Json

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users/provision-admin/cmw6mq83v0000uqlk48lkjb3y" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $global:tttAdminToken" } `
        -Body $body

    Write-Host "`nSECURITY TEST FAILED: Tenant ADMIN accessed platform provisioning."
    $result | Select-Object id, name, email, role, orgId | Format-List
}
catch {
    $statusCode = $null

    if ($_.Exception.Response) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }

    if ($statusCode -eq 403) {
        Write-Host "`nSECURITY TEST PASSED: Tenant ADMIN was denied platform provisioning."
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
    $plainPassword = $null
    $body = $null

    if ($pointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }

    if ($securePassword) {
        $securePassword.Dispose()
    }
}