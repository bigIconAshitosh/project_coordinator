Set-Location D:\AI_coordinator

$dataDir = if ($env:PROJECT_COORDINATOR_DATA_DIR) {
    $env:PROJECT_COORDINATOR_DATA_DIR
} elseif ($env:AI_COORDINATOR_DATA_DIR) {
    $env:AI_COORDINATOR_DATA_DIR
} else {
    Join-Path $env:LOCALAPPDATA "AI_Coordinator"
}

$dbFile = Join-Path $dataDir "coordinator.sqlite"

Write-Host "Database directory: $dataDir"
Write-Host "Database file: $dbFile"

Get-Item -LiteralPath $dbFile |
    Select-Object FullName, Length, LastWriteTime