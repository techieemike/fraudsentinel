$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null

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

    try {
        $response = Invoke-RestMethod `
            -Uri "http://127.0.0.1:3000/api/v1/auth/login" `
            -Method Post `
            -ContentType "application/json" `
            -Body $body

        throw "SECURITY TEST FAILED: Inactive ANALYST was allowed to log in."
    }
    catch {
        $statusCode = [int]$_.Exception.Response.StatusCode

        if ($statusCode -eq 401) {
            Write-Host "`nPASSED: Inactive ANALYST login was rejected."
            Write-Host "HTTP status: 401 Unauthorized"
        }
        elseif ($statusCode -eq 0) {
            throw
        }
        else {
            throw "Unexpected HTTP status: $statusCode"
        }
    }
}
catch {
    Write-Host "`nLogin-block test failed."
    Write-Host $_.Exception.Message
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