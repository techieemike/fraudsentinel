$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null
$result = $null

try {
    if (-not $global:fsToken) {
        throw "SUPER_ADMIN token is missing. Log in again first."
    }

    $securePassword = Read-Host "Enter a strong Acme ADMIN test password (minimum 16 characters)" -AsSecureString

    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $securePassword
    )

    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
        $pointer
    )

    if ($plainPassword.Length -lt 16) {
        throw "Password must contain at least 16 characters. No API request was sent."
    }

    $body = @{
        name     = "Acme Integration Admin"
        email    = "acme.admin.integration@fraudsentinel.test"
        password = $plainPassword
        role     = "ADMIN"
    } | ConvertTo-Json

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users/provision-admin/cmw6naf6v0000uqjkekqgqz39" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $global:fsToken" } `
        -Body $body

    Write-Host "`nAcme Payments ADMIN successfully provisioned."
    $result | Select-Object id, name, email, role, orgId, isActive | Format-List
}
catch {
    Write-Host "`nAcme ADMIN provisioning failed."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}
finally {
    $plainPassword = $null
    $body = $null
    $result = $null

    if ($pointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }

    if ($securePassword) {
        $securePassword.Dispose()
    }
}