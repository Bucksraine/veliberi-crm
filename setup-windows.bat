@echo off
rem Velibery CRM: one-click setup and start on Windows. Double-click to run.
set "VELI_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Get-Content -LiteralPath $env:VELI_SELF -Raw -Encoding UTF8; Invoke-Expression ($s.Substring($s.IndexOf('#PS' + 'START')))"
echo.
pause
exit /b

#PSSTART
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$Repo   = 'https://github.com/Bucksraine/veliberi-crm.git'
$Branch = 'claude/vibrant-darwin-n2w2a2'
$Root   = 'C:\Projects'
$Dir    = Join-Path $Root 'veliberi-crm'

function Say($t) { Write-Host ''; Write-Host "==> $t" -ForegroundColor Green }
function Fail($t) { Write-Host ''; Write-Host "ОШИБКА: $t" -ForegroundColor Red; exit 1 }
function Run($exe, [string[]]$a) {
  & $exe @a
  if ($LASTEXITCODE -ne 0) { Fail "команда не прошла: $exe $($a -join ' ')" }
}
function RefreshPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Need($cmd, $id, $name) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { return }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Fail "нет $name, а поставить сам не могу (нет winget). Поставь $name вручную и запусти файл ещё раз."
  }
  Say "Ставлю $name..."
  winget install -e --id $id --accept-source-agreements --accept-package-agreements
  RefreshPath
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Fail "$name поставился, но Windows его ещё не видит. Закрой окно и запусти файл ещё раз."
  }
}

try {
  Need 'git' 'Git.Git' 'Git'
  Need 'node' 'OpenJS.NodeJS.LTS' 'Node.js'
  $major = [int]((node -v).TrimStart('v').Split('.')[0])
  if ($major -lt 20) { Fail "Node.js слишком старый ($(node -v)), нужен 20 или новее. Обнови на nodejs.org." }

  New-Item -ItemType Directory -Force $Root | Out-Null
  if (-not (Test-Path (Join-Path $Dir '.git'))) {
    Say "Качаю проект в $Dir (если откроется окно GitHub — войди в аккаунт с доступом к репозиторию)"
    Run 'git' @('clone', $Repo, $Dir)
  }
  Set-Location $Dir
  Say 'Обновляю код'
  Run 'git' @('fetch', 'origin')
  Run 'git' @('checkout', $Branch)
  Run 'git' @('pull', 'origin', $Branch)

  if (-not (Test-Path '.env')) {
    Say 'Создаю .env'
    $secret = -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
    $text = (Get-Content '.env.example' -Raw -Encoding UTF8) -replace 'change-me-to-a-long-random-string-at-least-32-chars', $secret
    [IO.File]::WriteAllText((Join-Path $Dir '.env'), $text, (New-Object Text.UTF8Encoding $false))
  }

  Say 'Ставлю зависимости (первый раз пару минут)'
  Run 'npm.cmd' @('install')

  if (-not (Test-Path 'prisma\velibery.db')) {
    Say 'Создаю базу с демо-данными'
    Run 'npm.cmd' @('run', 'setup')
  }

  Say 'Запускаю. CRM: http://localhost:3000  (вход admin / пароль из .env, по умолчанию velibery2026)'
  Write-Host '    Приложение курьера: http://localhost:3000/app'
  Write-Host '    Остановить: Ctrl+C. Запустить снова: ещё раз двойной клик по этому файлу.'
  Start-Job { Start-Sleep 15; Start-Process 'http://localhost:3000' } | Out-Null
  & npm.cmd run dev
} catch {
  Fail $_.Exception.Message
}
