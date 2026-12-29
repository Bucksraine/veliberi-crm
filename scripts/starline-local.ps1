param(
    [Parameter(Mandatory)]
    [ValidateSet('SaveAccount', 'SaveApplication', 'AppOnly', 'Run', 'FollowUp', 'HistorySample', 'WithSms', 'Adapter', 'Inventory')]
    [string]$Mode
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$privateDir = Join-Path $root '.stage03-local/starline'
[IO.Directory]::CreateDirectory($privateDir) | Out-Null
if ($env:OS -ne 'Windows_NT') { throw 'Windows DPAPI is required for this local launcher.' }

function Save-Private($file, $data) {
    $payload = $data | ConvertTo-Json -Compress
    $ciphertext = ConvertTo-SecureString -String $payload -AsPlainText -Force | ConvertFrom-SecureString
    if (!$ciphertext) { throw 'Windows DPAPI did not return data.' }
    Set-Content -LiteralPath (Join-Path $privateDir $file) -Value $ciphertext -Encoding Ascii
}

function Read-Private($file) {
    $ciphertext = Get-Content -Raw -LiteralPath (Join-Path $privateDir $file)
    $secure = ConvertTo-SecureString -String $ciphertext.Trim()
    [Net.NetworkCredential]::new('', $secure).Password | ConvertFrom-Json
}

function Read-Masked($prompt) {
    $secure = Read-Host $prompt -AsSecureString
    try {
        $value = [Net.NetworkCredential]::new('', $secure).Password
        if (!$value) { throw 'Input is empty.' }
        return $value
    } finally { $secure.Dispose() }
}

function Get-Sha1($password) {
    $sha = [Security.Cryptography.SHA1]::Create()
    $bytes = [Text.Encoding]::UTF8.GetBytes($password)
    try { return [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLowerInvariant() }
    finally { [Array]::Clear($bytes, 0, $bytes.Length); $sha.Dispose() }
}

try {
    switch ($Mode) {
        'SaveAccount' {
            $login = (Read-Masked 'StarLine ID login').Trim()
            $sha1 = Get-Sha1 (Read-Masked 'StarLine ID password')
            Save-Private 'account.dpapi' @{ login = $login; passwordSha1 = $sha1 }
            Write-Output 'STARLINE_ACCOUNT_SAVED'
            exit 0
        }
        'SaveApplication' {
            $id = (Read-Masked 'App ID').Trim()
            $secret = (Read-Masked 'App Secret').Trim()
            if ($id -notmatch '^\d+$') { throw 'Invalid App ID.' }
            Save-Private 'application.dpapi' @{ appId = $id; appSecret = $secret }
            Write-Output 'STARLINE_APPLICATION_SAVED'
            exit 0
        }
    }

    $node = Join-Path $root '.stage03-local/runtime/node_modules/node/bin/node.exe'
    if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe).Source }
    $app = Read-Private 'application.dpapi'
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $node
    $start.Arguments = 'scripts/starline-discovery.mjs' + $(if ($Mode -eq 'AppOnly') { ' --app-only' }
        elseif ($Mode -eq 'FollowUp') { ' --follow-up' }
        elseif ($Mode -eq 'HistorySample') { ' --history-sample' } else { '' })
    if ($Mode -eq 'Adapter' -or $Mode -eq 'Inventory') {
        if (!$env:DATABASE_URL -or !$env:DATABASE_URL.StartsWith('file:')) { throw 'Set DATABASE_URL explicitly for shared StarLine budget' }
        $start.Arguments = if ($Mode -eq 'Inventory') { '--import tsx scripts/starline-inventory-refresh.ts' } else { '--import tsx scripts/starline-adapter-check.ts' }
        $start.EnvironmentVariables['STARLINE_MODE'] = 'read'
        $start.EnvironmentVariables['VELIBERI_MODE'] = 'crm'
    }
    $start.WorkingDirectory = $root
    $start.UseShellExecute = $false
    foreach ($key in @('NODE_DEBUG', 'NODE_DEBUG_NATIVE', 'NODE_OPTIONS', 'SSLKEYLOGFILE')) {
        $start.EnvironmentVariables.Remove($key)
    }
    $start.EnvironmentVariables['STARLINE_APP_ID'] = [string]$app.appId
    $start.EnvironmentVariables['STARLINE_APP_SECRET'] = [string]$app.appSecret
    if ($Mode -ne 'AppOnly') {
        $account = Read-Private 'account.dpapi'
        $start.EnvironmentVariables['STARLINE_LOGIN'] = [string]$account.login
        $start.EnvironmentVariables['STARLINE_PASSWORD_SHA1'] = [string]$account.passwordSha1
        if ($Mode -eq 'WithSms') {
            # Reuse the application token from the pending SMS flow when it is available.
            $challenge = Read-Private 'challenge.dpapi'
            $start.EnvironmentVariables['STARLINE_RESUME_APP_TOKEN'] = [string]$challenge.appToken
            $start.EnvironmentVariables['STARLINE_SMS_CODE'] = (Read-Masked 'One-time StarLine code').Trim()
        }
        $summary = if ($Mode -eq 'FollowUp') { 'follow-up-summary.json' }
            elseif ($Mode -eq 'HistorySample') { 'history-summary.json' } else { 'summary.json' }
        $start.EnvironmentVariables['STARLINE_SUMMARY_PATH'] = Join-Path $privateDir $summary
        $start.EnvironmentVariables['STARLINE_CHALLENGE_PATH'] = Join-Path $privateDir 'challenge.dpapi'
    }
    $process = [Diagnostics.Process]::Start($start)
    try { $process.WaitForExit(); exit $process.ExitCode }
    finally { $process.Dispose() }
} catch {
    Write-Output 'STARLINE_LOCAL_INPUT_OR_LAUNCH_FAILED'
    exit 1
}
