$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null
$login = $null

try {
    $email = Read-Host "Enter your SUPER_ADMIN email"
    $securePassword = Read-Host "Enter your SUPER_ADMIN password" -AsSecureString

    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $securePassword
    )

    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
        $pointer
    )

    $body = @{
        email    = $email.Trim().ToLower()
        password = $plainPassword
    } | ConvertTo-Json

    $login = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/auth/login" `
        -Method Post `
        -ContentType "application/json" `
        -Body $body

    if ($login.user.role -ne "SUPER_ADMIN" -or $login.user.orgId) {
        throw "Authenticated account is not a platform-level SUPER_ADMIN."
    }

    $global:fsToken = $login.accessToken

    Write-Host "`nSUPER_ADMIN login successful."
    $login.user | Select-Object name, email, role, orgId | Format-List
}
catch {
    Write-Host "`nSUPER_ADMIN login failed."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}
finally {
    $email = $null
    $plainPassword = $null
    $body = $null
    $login = $null

    if ($pointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }

    if ($securePassword) {
        $securePassword.Dispose()
    }
}