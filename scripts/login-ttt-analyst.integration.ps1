$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null
$login = $null

try {
    $securePassword = Read-Host "Enter the TTT ANALYST test password" -AsSecureString

    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
        $securePassword
    )

    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
        $pointer
    )

    $body = @{
        email    = "ttt.analyst.integration@fraudsentinel.test"
        password = $plainPassword
    } | ConvertTo-Json

    $login = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/auth/login" `
        -Method Post `
        -ContentType "application/json" `
        -Body $body

    $global:tttAnalystToken = $login.accessToken

    Write-Host "`nTTT ANALYST login successful."
    $login.user | Select-Object name, email, role, orgId | Format-List
}
catch {
    Write-Host "`nANALYST login failed."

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
    $login = $null

    if ($pointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }

    if ($securePassword) {
        $securePassword.Dispose()
    }
}