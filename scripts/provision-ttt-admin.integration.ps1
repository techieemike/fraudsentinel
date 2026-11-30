
param(
    [Parameter(Mandatory = $true)]
    [string]$Token
)

$email = "ttt.admin.integration@fraudsentinel.test"
$name = "TTT Integration Admin"
$securePassword = $null
$pointer = [IntPtr]::Zero
$plainPassword = $null
$body = $null

try {
    $securePassword = Read-Host "Enter a strong test password (minimum 16 characters)" -AsSecureString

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
        name     = $name
        email    = $email
        password = $plainPassword
        role     = "ADMIN"
    } | ConvertTo-Json

    $result = Invoke-RestMethod `
        -Uri "http://127.0.0.1:3000/api/v1/users/provision-admin/cmw6mq83v0000uqlk48lkjb3y" `
        -Method Post `
        -ContentType "application/json" `
        -Headers @{ Authorization = "Bearer $Token" } `
        -Body $body

    Write-Host "`nTenant ADMIN provisioning successful."
    $result |
        Select-Object id, name, email, role, orgId, isActive |
        Format-List
}
catch {
    Write-Host "`nProvisioning failed."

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
