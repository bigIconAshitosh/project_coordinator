Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

# Load local environment overrides from gitignored .env if present
$envFile = Join-Path (Get-Location) '.env'
if (Test-Path -LiteralPath $envFile) {
    foreach ($line in Get-Content -LiteralPath $envFile) {
        if ($line -match '^\s*([^#=\s]+)\s*=\s*(.*)\s*$') {
            $name = $Matches[1]
            $value = $Matches[2].Trim('"').Trim("'")
            if (-not (Test-Path "Env:$name")) {
                Set-Item -Path "Env:$name" -Value $value
            }
        }
    }
}

if (-not $env:DEV_DATABASE_URL -and -not $env:DATABASE_URL) {
    Write-Host 'Set DEV_DATABASE_URL (or create a gitignored .env file) before running launch.ps1.'
    Write-Host 'Example: DEV_DATABASE_URL=postgresql://postgres:<password>@localhost:5432/project_coordinator'
    exit 1
}

if (-not $env:PROJECT_COORDINATOR_OWNER_TOKEN -and $env:AI_COORDINATOR_OWNER_TOKEN) {
    $env:PROJECT_COORDINATOR_OWNER_TOKEN = $env:AI_COORDINATOR_OWNER_TOKEN
}

if (-not $env:PROJECT_COORDINATOR_OWNER_TOKEN) {
    $env:PROJECT_COORDINATOR_OWNER_TOKEN = (node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
}

Set-Clipboard -Value $env:PROJECT_COORDINATOR_OWNER_TOKEN

npm.cmd start