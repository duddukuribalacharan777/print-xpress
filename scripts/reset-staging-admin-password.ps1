[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$ContainerName
)

$ErrorActionPreference = 'Stop'
$temporaryDirectory = $null
$securePassword = $null
$secureConfirmation = $null
$plainPassword = $null
$plainConfirmation = $null
$process = $null
$inputBytes = $null
$exitCode = 0

function ConvertTo-PlainText {
  param([System.Security.SecureString]$Value)

  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

function Quote-ProcessArgument {
  param([string]$Value)

  return '"' + $Value + '"'
}

try {
  $docker = Get-Command docker -ErrorAction Stop
  $node = Get-Command node -ErrorAction Stop
  $dockerContextOutput = & $docker.Source context inspect 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not inspect the selected Docker context.'
  }
  $dockerContextJson = $dockerContextOutput -join [Environment]::NewLine
  try {
    $dockerContexts = @($dockerContextJson | ConvertFrom-Json)
  } catch {
    throw 'Docker returned invalid context metadata.'
  }
  if ($dockerContexts.Count -ne 1) {
    throw 'Could not identify exactly one selected Docker context.'
  }
  $dockerEndpoint = [string]$dockerContexts[0].Endpoints.docker.Host
  if ($dockerEndpoint.Trim() -notmatch '(?i)^npipe://') {
    throw 'Select a local Windows Docker context before using this utility.'
  }
  if ($env:DOCKER_HOST -and $env:DOCKER_HOST -notmatch '(?i)^npipe://') {
    throw 'A non-local DOCKER_HOST is configured; the reset was refused.'
  }

  $repositoryRoot = Split-Path -Parent $PSScriptRoot
  $helperPath = Join-Path $PSScriptRoot 'reset-staging-admin-password.ts'
  if (-not (Test-Path -LiteralPath (Join-Path $repositoryRoot 'node_modules\tsx'))) {
    throw 'Install the repository dependencies before using this utility.'
  }

  $inspectionOutput = & $docker.Source inspect --type container $ContainerName 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'The specified local Docker container could not be inspected.'
  }
  $inspectionJson = $inspectionOutput -join [Environment]::NewLine
  try {
    $containers = @($inspectionJson | ConvertFrom-Json)
  } catch {
    throw 'Docker returned invalid container metadata.'
  }
  if ($containers.Count -ne 1) {
    throw 'Select exactly one local staging container by name.'
  }

  $container = $containers[0]
  $actualName = ([string]$container.Name).TrimStart('/')
  if ($actualName -notmatch '(?i)staging' -or
      $container.Config.Image -cne 'printxpress-staging:latest') {
    throw 'This utility only accepts a container named for staging and created from printxpress-staging:latest.'
  }
  if ($container.State.Status -cne 'exited') {
    throw 'Stop the staging container first. This utility refuses to edit a running container.'
  }

  $environment = @($container.Config.Env)
  $nodeEnvironment = $environment |
    Where-Object { $_ -like 'NODE_ENV=*' } |
    Select-Object -First 1
  $dataDirectorySetting = $environment |
    Where-Object { $_ -like 'PRINTXPRESS_DATA_DIR=*' } |
    Select-Object -First 1
  if ($nodeEnvironment -cne 'NODE_ENV=production' -or
      $dataDirectorySetting -cne 'PRINTXPRESS_DATA_DIR=/tmp/printxpress-staging-data') {
    throw 'The container does not use the expected local staging runtime and data directory.'
  }

  $databasePath = '/tmp/printxpress-staging-data/printxpress-db.json'
  $databaseMounts = @($container.Mounts | Where-Object {
    $destination = [string]$_.Destination
    if ($destination -ne '/') {
      $destination = $destination.TrimEnd('/')
    }
    $destination -and (
      $destination -eq '/' -or
      $databasePath -eq $destination -or
      $databasePath.StartsWith($destination + '/', [StringComparison]::OrdinalIgnoreCase) -or
      $destination.StartsWith($databasePath + '/', [StringComparison]::OrdinalIgnoreCase)
    )
  })
  if ($databaseMounts.Count -gt 0) {
    throw 'The staging database path is mounted from outside the container; the reset was refused.'
  }

  $containerDatabase = '{0}:{1}' -f $container.Id, $databasePath
  $temporaryDirectory = Join-Path $env:TEMP (
    'printxpress-staging-admin-reset-' + [guid]::NewGuid().ToString('N')
  )
  New-Item -ItemType Directory -Path $temporaryDirectory | Out-Null
  $originalDatabase = Join-Path $temporaryDirectory 'printxpress-db.original.json'
  $workingDatabase = Join-Path $temporaryDirectory 'printxpress-db.reset.json'

  $copyOutput = & $docker.Source cp $containerDatabase $originalDatabase 2>$null
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not copy the staging database from the stopped container.'
  }
  $databaseFileInfo = Get-Item -LiteralPath $originalDatabase -Force
  if ($databaseFileInfo.PSIsContainer -or
      ($databaseFileInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    throw 'The copied database is not a regular file; it was not changed.'
  }
  try {
    $databasePreview = Get-Content -LiteralPath $originalDatabase -Raw |
      ConvertFrom-Json
  } catch {
    throw 'The staging database is not valid JSON; it was not changed.'
  }
  if (-not $databasePreview.platformSettings -or
      -not $databasePreview.platformSettings.adminEmail) {
    throw 'The staging database has no valid platform settings; it was not changed.'
  }

  $securePassword = Read-Host 'New admin password (input is hidden)' -AsSecureString
  $secureConfirmation = Read-Host 'Confirm new admin password (input is hidden)' -AsSecureString
  $plainPassword = ConvertTo-PlainText $securePassword
  $plainConfirmation = ConvertTo-PlainText $secureConfirmation
  if (-not [string]::Equals($plainPassword, $plainConfirmation, [StringComparison]::Ordinal)) {
    throw 'The entries did not match; the staging database was not changed.'
  }

  $backupDirectory = Join-Path $env:LOCALAPPDATA 'PrintXpress\staging-admin-reset-backups'
  New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
  $backupName = 'printxpress-db-before-admin-reset-{0}-{1}.json' -f `
    (Get-Date -Format 'yyyyMMdd-HHmmssfff'), [guid]::NewGuid().ToString('N')
  $backupPath = Join-Path $backupDirectory $backupName
  Copy-Item -LiteralPath $originalDatabase -Destination $backupPath
  Copy-Item -LiteralPath $originalDatabase -Destination $workingDatabase

  $processInfo = New-Object System.Diagnostics.ProcessStartInfo
  $processInfo.FileName = $node.Source
  $processInfo.WorkingDirectory = $repositoryRoot
  $processInfo.Arguments = '--import tsx ' +
    (Quote-ProcessArgument $helperPath) +
    ' --database-file ' +
    (Quote-ProcessArgument $workingDatabase)
  $processInfo.UseShellExecute = $false
  $processInfo.CreateNoWindow = $true
  $processInfo.RedirectStandardInput = $true
  $processInfo.RedirectStandardOutput = $true
  $processInfo.RedirectStandardError = $true

  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $processInfo
  if (-not $process.Start()) {
    throw 'Could not start the local hash preparation process.'
  }
  $inputBytes = [Text.Encoding]::UTF8.GetBytes($plainPassword + "`n")
  $inputStream = $process.StandardInput.BaseStream
  $inputStream.Write($inputBytes, 0, $inputBytes.Length)
  $inputStream.Flush()
  [Array]::Clear($inputBytes, 0, $inputBytes.Length)
  $inputBytes = $null
  $process.StandardInput.Close()
  $processOutput = $process.StandardOutput.ReadToEnd()
  $processError = $process.StandardError.ReadToEnd()
  $process.WaitForExit()
  if ($process.ExitCode -ne 0) {
    throw 'Hash preparation failed; the container database was not changed.'
  }

  $updatedDatabase = & $docker.Source cp $workingDatabase $containerDatabase 2>$null
  if ($LASTEXITCODE -ne 0) {
    $restoreOutput = & $docker.Source cp $originalDatabase $containerDatabase 2>$null
    if ($LASTEXITCODE -eq 0) {
      throw 'The update copy failed; the original staging database was restored.'
    }
    throw "The update and automatic restore both failed. Restore the database from: $backupPath"
  }

  Write-Output 'The local staging admin password hash was reset.'
  Write-Output "A pre-reset database backup is at: $backupPath"
  Write-Output "Start the container when ready: docker start $actualName"
} catch {
  Write-Error $_.Exception.Message
  $exitCode = 1
} finally {
  if ($inputBytes) {
    [Array]::Clear($inputBytes, 0, $inputBytes.Length)
  }
  if ($process) {
    $process.Dispose()
  }
  if ($securePassword) {
    $securePassword.Dispose()
  }
  if ($secureConfirmation) {
    $secureConfirmation.Dispose()
  }
  $plainPassword = $null
  $plainConfirmation = $null
  if ($temporaryDirectory -and (Test-Path -LiteralPath $temporaryDirectory)) {
    try {
      Remove-Item -LiteralPath $temporaryDirectory -Recurse -Force
    } catch {
      Write-Warning 'Temporary reset files could not be removed; review the local TEMP directory.'
    }
  }
}

if ($exitCode -ne 0) {
  exit $exitCode
}
