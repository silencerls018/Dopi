# Update the checkout's configured upstream with a fast-forward, then use the normal launcher.
# No branch switch, hard reset, automatic stash or build-directory deletion.
$ErrorActionPreference = 'Stop'
$bundleRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $bundleRoot

function Invoke-UpdateGit([string[]]$GitArguments) {
  $savedPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $output = & git @GitArguments 2>&1
    $gitExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $savedPreference
  }
  if ($gitExit -ne 0) { throw "Git 更新失败，现有分支和本地文件已保留：$($output -join [Environment]::NewLine)" }
  return $output
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw '未找到 Git，请先安装 Git。' }
$branch = [string](Invoke-UpdateGit -GitArguments @('symbolic-ref', '--quiet', '--short', 'HEAD'))
$upstream = [string](Invoke-UpdateGit -GitArguments @('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'))
$branch = $branch.Trim()
$upstream = $upstream.Trim()
$remote = [string](Invoke-UpdateGit -GitArguments @('config', '--get', "branch.$branch.remote"))
$remote = $remote.Trim()
if (-not $branch -or -not $upstream -or -not $remote -or $remote -eq '.') {
  throw '当前分支没有可更新的远端跟踪分支，请先配置 upstream。'
}
Write-Host "[Dopi] 更新当前分支 $branch，跟踪 $upstream。"
Invoke-UpdateGit -GitArguments @('fetch', '--', $remote) | ForEach-Object { Write-Host $_ }
Invoke-UpdateGit -GitArguments @('merge', '--ff-only', '--', $upstream) | ForEach-Object { Write-Host $_ }
Write-Host '[Dopi] 拉取完成；启动脚本将检查 Hermes / Python 版本并校验构建产物。'

$launcher = Join-Path $bundleRoot '启动-Dopi.ps1'
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) { throw "启动脚本缺失：$launcher" }
& powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $launcher @args
exit $LASTEXITCODE
