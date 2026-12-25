param(
    [ValidateSet(11,12)][int]$ExpectedVersion = 11
)
$ErrorActionPreference = 'Stop'
$dataDir = $env:PROJECT_COORDINATOR_DATA_DIR
if (-not $dataDir) { $dataDir = $env:AI_COORDINATOR_DATA_DIR }
if (-not $dataDir) {
    $current = Join-Path $env:LOCALAPPDATA 'Project_Coordinator'
    $legacy = Join-Path $env:LOCALAPPDATA 'AI_Coordinator'
    $dataDir = $current
    if (Test-Path -LiteralPath (Join-Path $legacy 'coordinator.sqlite')) {
        if (Test-Path -LiteralPath (Join-Path $current 'coordinator.sqlite')) {
            throw 'Two databases found. Set PROJECT_COORDINATOR_DATA_DIR explicitly.'
        }
        $dataDir = $legacy
    }
}
$dbFile = (Get-Item -LiteralPath (Join-Path $dataDir 'coordinator.sqlite')).FullName

function Assert-CoordinatorCheckpoint {
    foreach ($suffix in '-wal','-journal') {
        $sidecar = $dbFile + $suffix
        if ((Test-Path -LiteralPath $sidecar) -and (Get-Item -LiteralPath $sidecar).Length -gt 0) {
            throw 'Outstanding SQLite journal. Stop and verify clean shutdown. Do not delete companion files.'
        }
    }
}

Assert-CoordinatorCheckpoint
$probe = [IO.File]::Open($dbFile,'Open','Read','None')
$probe.Dispose()
$check = @"
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[1], {readOnly:true});
try {
    if (db.prepare('PRAGMA user_version').get().user_version !== Number(process.argv[2]))
        throw Error('Unexpected database schema');
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        db.prepare('PRAGMA foreign_key_check').get())
        throw Error('Database integrity check failed');
    db.prepare('SELECT id FROM projects LIMIT 1').get();
    if (Number(process.argv[2]) === 12) db.prepare('SELECT id FROM active_records LIMIT 1').get();
} finally { db.close(); }
"@
node -e $check $dbFile $ExpectedVersion
if ($LASTEXITCODE -ne 0) { throw 'Database verification failed.' }

$backupFile = Join-Path $dataDir ("coordinator_backup_v{0}_{1}.sqlite" -f $ExpectedVersion,(Get-Date -Format 'yyyy-MM-dd_HH-mm-ss-fff'))
$source = [IO.File]::Open($dbFile,'Open','Read','None')
try {
    Assert-CoordinatorCheckpoint
    $destination = [IO.File]::Open($backupFile,'CreateNew','Write','None')
    try { $source.CopyTo($destination); $destination.Flush($true) }
    finally { $destination.Dispose() }
    $source.Position = 0
    $hash = (Get-FileHash -InputStream $source -Algorithm SHA256).Hash
    if ($hash -ne (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash) {
        throw 'Backup mismatch. Do not use this copy.'
    }
} finally { $source.Dispose() }

[pscustomobject]@{Source=$dbFile; Backup=$backupFile; Schema=$ExpectedVersion; Verified=$true; SHA256=$hash}
