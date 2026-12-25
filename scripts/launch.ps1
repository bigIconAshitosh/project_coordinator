Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

if (-not $env:PROJECT_COORDINATOR_OWNER_TOKEN -and $env:AI_COORDINATOR_OWNER_TOKEN) {
    $env:PROJECT_COORDINATOR_OWNER_TOKEN = $env:AI_COORDINATOR_OWNER_TOKEN
}

if (-not $env:PROJECT_COORDINATOR_OWNER_TOKEN) {
    $env:PROJECT_COORDINATOR_OWNER_TOKEN = (node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")
}

Set-Clipboard -Value $env:PROJECT_COORDINATOR_OWNER_TOKEN

npm.cmd start