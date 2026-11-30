$ErrorActionPreference = 'Stop'
# Local-only secrets live outside the repository/Docker context, never in command arguments.
$secretDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'FraudSentinel'
if (Test-Path -LiteralPath $secretDirectory) {
  if ((Get-Item -LiteralPath $secretDirectory).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a redirected secrets directory.' }
} else { $null = New-Item -ItemType Directory -Path $secretDirectory }
$secretFile = Join-Path $secretDirectory 'security.env'
$existing = if (Test-Path -LiteralPath $secretFile) { [IO.File]::ReadAllText($secretFile) } else { '' }
foreach ($name in @('MFA_ENCRYPTION_KEY','ONBOARDING_KEY')) {
  if ($existing -notmatch ('(?m)^' + $name + '=')) {
    $bytes = [byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    $existing += "`n" + $name + '=' + [Convert]::ToHexString($bytes).ToLowerInvariant() + "`n"
  }
}
[IO.File]::WriteAllText($secretFile, $existing, [Text.UTF8Encoding]::new($false))
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls $secretDirectory /inheritance:r /grant:r ($identity + ':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Unable to restrict local secret permissions.' }
Write-Output ('Local encryption keys configured in private storage: ' + $secretFile)
