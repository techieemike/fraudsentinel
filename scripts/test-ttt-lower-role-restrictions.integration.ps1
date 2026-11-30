$testUsers = @(
    @{
        name  = "MERCHANT_OWNER"
        email = "ttt.merchant.owner.integration@fraudsentinel.test"
    },
    @{
        name  = "VIEWER"
        email = "ttt.viewer.integration@fraudsentinel.test"
    }
)

foreach ($testUser in $testUsers) {
    $securePassword = $null
    $pointer = [IntPtr]::Zero
    $plainPassword = $null
    $loginBody = $null
    $createBody = $null
    $token = $null

    try {
        Write-Host "`nTesting $($testUser.name) permissions..."

        $securePassword = Read-Host "Enter the $($testUser.name) test password" -AsSecureString

        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(
            $securePassword
        )

        $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
            $pointer
        )

        $loginBody = @{
            email    = $testUser.email
            password = $plainPassword
        } | ConvertTo-Json

        $login = Invoke-RestMethod `
            -Uri "http://127.0.0.1:3000/api/v1/auth/login" `
            -Method Post `
            -ContentType "application/json" `
            -Body $loginBody

        $token = $login.accessToken

        if (-not $token) {
            throw "$($testUser.name) login did not return an access token."
        }

        Write-Host "$($testUser.name) authentication successful."

        # Test 1: Reading tenant users must be denied.
        try {
            Invoke-RestMethod `
                -Uri "http://127.0.0.1:3000/api/v1/users" `
                -Method Get `
                -Headers @{ Authorization = "Bearer $token" } |
                Out-Null

            throw "SECURITY TEST FAILED: $($testUser.name) accessed tenant users."
        }
        catch {
            $statusCode = [int]$_.Exception.Response.StatusCode

            if ($statusCode -eq 403) {
                Write-Host "PASSED: $($testUser.name) cannot read tenant users."
            }
            else {
                throw "Unexpected response while testing users.read: HTTP $statusCode"
            }
        }

        # Test 2: Creating tenant users must be denied.
        $createBody = @{
            name     = "Unauthorized $($testUser.name) User"
            email    = "unauthorized.$($testUser.name.ToLower()).integration@fraudsentinel.test"
            password = "Integration-Test-Password-2026!"
            role     = "VIEWER"
        } | ConvertTo-Json

        try {
            Invoke-RestMethod `
                -Uri "http://127.0.0.1:3000/api/v1/users" `
                -Method Post `
                -ContentType "application/json" `
                -Headers @{ Authorization = "Bearer $token" } `
                -Body $createBody |
                Out-Null

            throw "SECURITY TEST FAILED: $($testUser.name) created a tenant user."
        }
        catch {
            $statusCode = [int]$_.Exception.Response.StatusCode

            if ($statusCode -eq 403) {
                Write-Host "PASSED: $($testUser.name) cannot create tenant users."
            }
            else {
                throw "Unexpected response while testing users.manage: HTTP $statusCode"
            }
        }
    }
    catch {
        Write-Host "`n$($testUser.name) test failed."
        Write-Host $_.Exception.Message
        break
    }
    finally {
        $plainPassword = $null
        $loginBody = $null
        $createBody = $null
        $token = $null

        if ($pointer -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        }

        if ($securePassword) {
            $securePassword.Dispose()
        }
    }
}

Write-Host "`nLOWER-PRIVILEGE ROLE TESTS FINISHED."