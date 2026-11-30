
$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    $securePassword = Read-Host "Enter a strong ANALYST test password (minimum 16 characters)" -AsSecureString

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
        name     = "TTT Integration Analyst"
        email    = "ttt.analyst.integration@fraudsentinel.test"
        password = $plainPassword
        role     = "ANALYST"
    } | ConvertTo-Json

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $global:tttAdminToken" } `
        -Body $body

    Write-Host "`nTTT ANALYST successfully created."
    $result | Select-Object id, name, email, role, orgId, isActive | Format-List
}
catch {
    Write-Host "`nANALYST creation failed."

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

    if ($pointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }

    if ($securePassword) {
        $securePassword.Dispose()
    }
}
