# Internal, local-first installer. Windows PowerShell 5.1; no Node prerequisite.
function Get-DopiFileSha256([string]$Path) {
  $stream = [IO.File]::OpenRead($Path)
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose(); $stream.Dispose() }
}

function Get-DopiDevkitArchive {
  param([string]$Root, [object]$Release)
  if ($Release.file -ne [IO.Path]::GetFileName($Release.file) -or $Release.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $Release.size -le 0) {
    throw 'Invalid offline dependency manifest.'
  }
  $depot = if ($env:OXLYC_DEPENDENCY_DIR) { $env:OXLYC_DEPENDENCY_DIR } else { Join-Path $Root 'dependencies' }
  $folders = @($depot, (Join-Path $Root 'dependencies'), $Root)
  if ($env:USERPROFILE) { $folders += Join-Path $env:USERPROFILE 'Downloads' }
  foreach ($folder in ($folders | Select-Object -Unique)) {
    $candidate = Join-Path $folder $Release.file
    if ((Test-Path -LiteralPath $candidate -PathType Leaf) -and (Get-Item -LiteralPath $candidate).Length -eq $Release.size) {
      if ((Get-DopiFileSha256 $candidate) -ieq $Release.sha256) {
        Write-Host ('[Dopi] Using verified local dependencies: ' + $candidate)
        return $candidate
      }
    }
  }
  New-Item -ItemType Directory -Force -Path $depot | Out-Null
  $archive = Join-Path $depot $Release.file
  $partial = $archive + '.partial'
  if ((Test-Path -LiteralPath $partial) -and (Get-Item -LiteralPath $partial).Length -ge $Release.size) {
    # A completed or corrupt previous transfer must not cause an endless HTTP 416 resume loop.
    if ((Get-Item -LiteralPath $partial).Length -eq $Release.size -and (Get-DopiFileSha256 $partial) -ieq $Release.sha256) {
      if (Test-Path -LiteralPath $archive) { Move-Item -LiteralPath $archive -Destination ($archive + '.invalid-' + [Guid]::NewGuid().ToString('N')) }
      Move-Item -LiteralPath $partial -Destination $archive
      return $archive
    }
    Remove-Item -LiteralPath $partial -Force
  }
  $sources = @()
  if ($Release.lfsBatchUrl) { $sources += @{ type='lfs'; url=$Release.lfsBatchUrl } }
  foreach ($direct in @($Release.urls)) { if ($direct) { $sources += @{ type='http'; url=$direct } } }
  foreach ($source in $sources) {
    $url = [Uri]$source.url
    if (($url.Scheme -ne 'https' -and -not ($url.IsLoopback -and $url.Scheme -eq 'http')) -or $url.UserInfo) {
      throw 'Dependency downloads require HTTPS.'
    }
    for ($attempt = 0; $attempt -lt 2; $attempt++) {
      Write-Host ('[Dopi] Downloading dependencies automatically from ' + $url.Host + ' (' + $Release.size + ' bytes)...')
      try {
      $downloadUrl = $source.url
      $downloadHeaders = @{}
      if ($source.type -eq 'lfs') {
        # The public Git LFS protocol issues a short-lived link without any account token.
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $body = @{ operation='download'; transfers=@('basic'); objects=@(@{ oid=$Release.sha256; size=$Release.size }) } | ConvertTo-Json -Depth 5 -Compress
        $response = Invoke-RestMethod -Uri $source.url -Method Post -ContentType 'application/vnd.git-lfs+json' -Headers @{ Accept='application/vnd.git-lfs+json' } -Body $body -TimeoutSec 30
        $object = @($response.objects | Where-Object { $_.oid -eq $Release.sha256 }) | Select-Object -First 1
        if (-not $object -or $object.error -or $object.size -ne $Release.size -or -not $object.actions.download.href) { throw 'Dependency mirror did not provide the pinned archive.' }
        $downloadUrl = $object.actions.download.href
        $downloadUri = [Uri]$downloadUrl
        if (($downloadUri.Scheme -ne 'https' -and -not ($downloadUri.IsLoopback -and $downloadUri.Scheme -eq 'http')) -or $downloadUri.UserInfo) { throw 'Invalid dependency mirror URL.' }
        foreach ($header in $object.actions.download.header.PSObject.Properties) {
          if ($header.Name -notmatch '^[A-Za-z0-9-]+$' -or [string]$header.Value -match '[\r\n]') { throw 'Invalid dependency mirror header.' }
          $downloadHeaders[$header.Name] = [string]$header.Value
        }
      }
      if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        $curlArgs = @('--fail','--location','--silent','--show-error','--retry','2','--retry-delay','1','--connect-timeout','20','--speed-limit','1024','--speed-time','60','--continue-at','-','--output',$partial)
        foreach ($name in $downloadHeaders.Keys) { $curlArgs += @('--header',($name + ': ' + $downloadHeaders[$name])) }
        & curl.exe @curlArgs $downloadUrl
        if ($LASTEXITCODE -in @(33,36) -and (Test-Path -LiteralPath $partial)) {
          Remove-Item -LiteralPath $partial -Force
          throw 'Mirror does not support resuming; retrying the complete file.'
        }
        if ($LASTEXITCODE -ne 0) { throw 'Transfer failed; trying the next mirror.' }
      } else {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -Headers $downloadHeaders -OutFile $partial
      }
      if ((Get-Item -LiteralPath $partial).Length -ne $Release.size -or (Get-DopiFileSha256 $partial) -ine $Release.sha256) {
        # This is only the incomplete download produced by this installer.
        Remove-Item -LiteralPath $partial -Force
        throw 'Downloaded dependency checksum mismatch; trying the next mirror.'
      }
      if (Test-Path -LiteralPath $archive) {
        Move-Item -LiteralPath $archive -Destination ($archive + '.invalid-' + [Guid]::NewGuid().ToString('N'))
      }
      Move-Item -LiteralPath $partial -Destination $archive
      Write-Host '[Dopi] Dependency download and checksum verification completed.'
      return $archive
      } catch {
        Write-Host ('[Dopi] ' + $_.Exception.Message)
      }
    }
  }
  throw 'Automatic dependency download failed. Check the network and restart; existing data was preserved.'
}

function Initialize-DopiDevkit {
  param([string]$Root, [switch]$Diagnose)
  $releaseFile = Join-Path $Root 'devkit-release.json'
  if (-not (Test-Path -LiteralPath $releaseFile)) { return }
  if (-not [Environment]::Is64BitOperatingSystem -or $env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { throw 'This offline kit requires Windows x64.' }
  $release = Get-Content -Raw -LiteralPath $releaseFile | ConvertFrom-Json
  $kit = Join-Path $Root ('.runtime\devkit-' + $release.sha256.Substring(0, 16))
  $receipt = Join-Path $kit 'installed.json'
  $kitReady = (Test-Path -LiteralPath $receipt) -and ([IO.File]::ReadAllText($receipt).Trim() -ieq $release.sha256)
  $repairScript = Join-Path $Root 'oxlyc\scripts\repair-portable-dependencies.py'
  $kitPython = Join-Path $kit 'python\python.exe'
  if ($kitReady -and (Test-Path -LiteralPath $kitPython) -and (Test-Path -LiteralPath (Join-Path $kit 'manifest.json'))) {
    & $kitPython -I -S -B -X utf8 $repairScript $Root $kit
    if ($LASTEXITCODE -ne 0) { throw 'Could not repair portable dependency paths. See the error above.' }
  }
  foreach ($required in @('manifest.json','python\python.exe','pm-tools\node-26.12.1-win32-x64\node.exe','pnpm\bin\pnpm.cjs','app-modules\electron\dist\electron.exe','desktop\apps\desktop\package.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $kit $required) -PathType Leaf)) { $kitReady = $false }
  }
  if (-not $kitReady -and (Get-Command Resolve-OxlycNodeExecutable -ErrorAction SilentlyContinue)) {
    # Existing, verified developer environments need no new download or installation.
    try {
      $existing = Resolve-OxlycNodeExecutable -RuntimeRoot (Join-Path $Root '.runtime')
      & $existing.Path (Join-Path $Root 'oxlyc\scripts\check-development-deps.mjs')
      if ($LASTEXITCODE -eq 0) {
        $existingRuntime = & $existing.Path (Join-Path $Root 'oxlyc\scripts\hermes-runtime-setup.mjs') --check
        if ($LASTEXITCODE -eq 0 -and ($existingRuntime | ConvertFrom-Json).ready) { return }
      }
    } catch { }
  }
  if (-not $kitReady) {
    if ($Diagnose) { throw 'Offline devkit is not installed yet.' }
    $archive = Get-DopiDevkitArchive -Root $Root -Release $release
    Write-Host '[Dopi] Verifying and unpacking local dependencies...'
    if ((Get-DopiFileSha256 $archive) -ine $release.sha256) { throw 'Offline archive checksum mismatch; existing environment preserved.' }
    # Only our hash-pinned archive is extracted. ZIP contains regular files only.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $kit) {
      # Confined to this exact generated kit path; preserve interrupted data for diagnosis.
      $expectedParent = [IO.Path]::GetFullPath((Join-Path $Root '.runtime'))
      if ((Split-Path ([IO.Path]::GetFullPath($kit))) -ne $expectedParent) { throw 'Unexpected install target' }
      Move-Item -LiteralPath $kit -Destination ($kit + '.incomplete-' + [Guid]::NewGuid().ToString('N'))
    }
    if (Get-Command tar.exe -ErrorAction SilentlyContinue) {
      New-Item -ItemType Directory -Force -Path $kit | Out-Null
      & tar.exe -xf $archive -C $kit
      if ($LASTEXITCODE -ne 0) { throw 'Dependency extraction failed; restart to retry.' }
    } else {
      [IO.Compression.ZipFile]::ExtractToDirectory($archive, $kit)
    }
    $manifest = Get-Content -Raw -LiteralPath (Join-Path $kit 'manifest.json') | ConvertFrom-Json
    $prefix = [IO.Path]::GetFullPath($kit).TrimEnd('\') + '\'
    foreach ($link in $manifest.links) {
      $linkPath = [IO.Path]::GetFullPath((Join-Path $kit $link.path))
      $target = [IO.Path]::GetFullPath((Join-Path $kit $link.target))
      if (-not $linkPath.StartsWith($prefix) -or -not $target.StartsWith($prefix)) { throw 'Unsafe dependency link' }
      New-Item -ItemType Directory -Force -Path (Split-Path $linkPath) | Out-Null
      New-Item -ItemType Junction -Path $linkPath -Target $target | Out-Null
    }
    [IO.File]::WriteAllText($receipt, $release.sha256)
    & $kitPython -I -S -B -X utf8 $repairScript $Root $kit
    if ($LASTEXITCODE -ne 0) { throw 'Could not initialize portable dependency paths.' }
  }
  if ([IO.File]::ReadAllText($receipt).Trim() -ine $release.sha256) { throw 'Installed devkit receipt mismatch' }
  $env:OXLYC_DEVKIT_ROOT = $kit
  $env:OXLYC_NODE_EXE = Join-Path $kit 'pm-tools\node-26.12.1-win32-x64\node.exe'
  & $env:OXLYC_NODE_EXE (Join-Path $Root 'oxlyc\scripts\development-dependencies.mjs') --compatible $Root
  if ($LASTEXITCODE -notin @(0, 1)) { throw 'Could not verify the development dependency manifest.' }
  $appModulesMatch = $LASTEXITCODE -eq 0
  if (-not $appModulesMatch) { Write-Host '[Dopi] Reusing local runtime tools; additional branch dependencies will be installed automatically.' }
  $env:OXLYC_PYTHON = Join-Path $kit 'python\python.exe'
  $env:OXLYC_PNPM_CLI = Join-Path $kit 'pnpm\bin\pnpm.cjs'
  & $env:OXLYC_PYTHON -X utf8 -B (Join-Path $Root 'oxlyc\scripts\install-devkit-launchers.py') $kit
  if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the local Hermes console entry points.' }
  $bin = Join-Path $kit 'bin'
  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  [IO.File]::WriteAllText((Join-Path $bin 'pnpm.cmd'), ('@echo off' + "`r`n" + '"%~dp0..\pm-tools\node-26.12.1-win32-x64\node.exe" "%~dp0..\pnpm\bin\pnpm.cjs" %*' + "`r`n"), [Text.Encoding]::ASCII)
  $env:Path = "$bin;$(Split-Path $env:OXLYC_PYTHON);$env:Path"
  foreach ($mapping in @(
    @('oxlyc\node_modules', 'app-modules'),
    @(('.runtime\hermes-desktop-sources\' + $release.hermesSha), 'desktop'),
    @('.runtime\hermes-build-tools\node_modules', 'build-npm'),
    @('.runtime\hermes-build-tools\pm\12.15.0\tools', 'pm-tools')
  )) {
    $destination = Join-Path $Root $mapping[0]
    $target = Join-Path $kit $mapping[1]
    $entry = Get-Item -LiteralPath $destination -Force -ErrorAction SilentlyContinue
    if ($entry -and $entry.LinkType -eq 'Junction' -and $entry.Target[0] -ine $target) {
      # Repair only a link created by this mapping, including a dangling link.
      $kitSuffix = '\.runtime\' + (Split-Path $kit -Leaf) + '\' + $mapping[1]
      if ($entry.Target[0].EndsWith($kitSuffix, [StringComparison]::OrdinalIgnoreCase)) {
        [IO.Directory]::Delete($destination)
        $entry = $null
      }
    }
    if ($mapping[0] -eq 'oxlyc\node_modules' -and -not $appModulesMatch) { continue }
    if (-not $entry) {
      New-Item -ItemType Directory -Force -Path (Split-Path $destination) | Out-Null
      New-Item -ItemType Junction -Path $destination -Target $target | Out-Null
    }
  }
  if (-not $appModulesMatch) { return }
  # The app dependencies can still match while the new Hermes lock requires
  # additional downloads. Only enable the kit's empty caches for its own pin.
  $hermesPin = Get-Content -Raw -LiteralPath (Join-Path $Root 'oxlyc\hermes-runtime.json') | ConvertFrom-Json
  if ($hermesPin.sha -ne $release.hermesSha) { return }
  $env:UV_OFFLINE = '1'
  $env:UV_PYTHON_DOWNLOADS = 'never'
  $env:npm_config_offline = 'true'
  $env:npm_config_store_dir = Join-Path $kit 'empty-offline-store'
  $env:npm_config_cache = Join-Path $kit 'empty-npm-cache'
  $env:UV_CACHE_DIR = Join-Path $kit 'empty-uv-cache'
  $env:COREPACK_ENABLE_NETWORK = '0'
  $env:HERMES_DISABLE_LAZY_INSTALLS = '1'
}
