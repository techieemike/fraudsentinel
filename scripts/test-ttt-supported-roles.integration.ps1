$orgId = "cmw6mq83v0000uqlk48lkjb3y"

$testUsers = @(
    @{
        name  = "TTT Integration Merchant Owner"
        email = "ttt.merchant.owner.integration@fraudsentinel.test"
        role  = "MERCHANT_OWNER"
    },
    @{
        name  = "TTT Integration Viewer"
        email = "ttt.viewer.integration@fraudsentinel.test"
        role  = "VIEWER"
    }
)

try {
    if (-not $global:tttAdminToken) {
        throw "TTT ADMIN token is missing. Log in again first."
    }

    foreach ($testUser in $testUsers) {
        $securePassword = $null
        $pointer = [IntPtr]::Zero
        $plainPassword = $null
        $body = $null

        try {
            Write-Host "`nCreating $($testUser.role) account..."

            $securePassword = Read-Host "Enter a strong password for $($testUser.role) (minimum 16 characters)" -AsSecureString

            $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
                $securePassword
            )

            $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
                $pointer
            )

            if ($plainPassword.Length -lt 16) {
                throw "Password must contain at least 16 characters. No request was sent for this account."
            }

            $body = @{
                name     = $testUser.name
                email    = $testUser.email
                password = $plainPassword
                role     = $testUser.role
            } | ConvertTo-Json

            $result = Invoke-RestMethod `
                -Uri "http://127.0.0.1:3000/api/v1/users" `
                -Method Post `
                -ContentType "application/json" `
                -Headers @{ Authorization = "Bearer $global:tttAdminToken" } `
                -Body $body

            $result | Select-Object id, name, email, role, orgId, isActive | Format-List

            if (
                $result.role -ne $testUser.role -or
                $result.orgId -ne $orgId -or
                $result.isActive -ne $true
            ) {
                throw "Verification failed for $($testUser.role)."
            }

            Write-Host "PASSED: $($testUser.role) created in TTT."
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
    }

    Write-Host "`nALL SUPPORTED ROLE CREATION TESTS PASSED."
}
catch {
    Write-Host "`nSUPPORTED ROLE TEST FAILED."

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }
    else {
        Write-Host $_.Exception.Message
    }
}