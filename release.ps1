# Publishes a new version: bumps the version, checks there's a changelog entry, then commits, tags and pushes.
# GitHub Actions (.github/workflows/build.yml) builds the installer from the tag and publishes it as a GitHub
# Release, which is where everyone's overlay gets its updates (the next time it starts).
#
#   .\release.ps1            -> next patch version (1.3.0 -> 1.3.1)
#   .\release.ps1 minor      -> 1.3.0 -> 1.4.0
#   .\release.ps1 1.4.0      -> exact version
#   .\release.ps1 -Beta      -> beta, published as a pre-release: only offered to overlays with "Get beta updates" on
#                               (1.3.0 -> 1.3.1-beta -> 1.3.1-beta.1 -> 1.3.1-beta.2; a normal release after them
#                               drops the "-beta" part, and beta testers get that too)
#   .\release.ps1 -NoChangelog -> without a "What's new" entry (small fixes not worth listing)
param([string]$Bump = 'patch', [switch]$NoChangelog, [switch]$Beta)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if ($Beta -and $Bump -eq 'patch') {
  $cur = (Get-Content package.json -Raw | ConvertFrom-Json).version
  if ($cur -match '^(\d+\.\d+\.\d+)-beta(?:\.(\d+))?$') {
    $Bump = "$($Matches[1])-beta.$([int]$Matches[2] + 1)" # 1.3.1-beta -> 1.3.1-beta.1, -beta.1 -> -beta.2
  } else {
    $p = ($cur -replace '-.*$', '').Split('.')
    $Bump = "$($p[0]).$($p[1]).$([int]$p[2] + 1)-beta" # first beta after a stable release: no number
  }
}
if ($Beta -and $Bump -notmatch '-beta(\.\d+)?$') { throw "A beta's version must end in -beta.N (got $Bump)" }

$version = (npm version $Bump --no-git-tag-version --allow-same-version).TrimStart('v')
function Fail($why) {
  npm version (git show HEAD:package.json | ConvertFrom-Json).version --no-git-tag-version --allow-same-version | Out-Null
  throw "$why Nothing was released; the version is back to what it was."
}
if (git tag --list "v$version") { Fail "v$version is already released (there's a v$version tag)." }
# Every release needs a "What's new" entry (shown in Settings -> About and in the update window)
if (-not $NoChangelog -and -not ((Get-Content changelog.json -Raw | ConvertFrom-Json) | Where-Object { $_.version -eq $version })) {
  Fail "changelog.json has no entry for v$version. Add one (newest first), then run this again."
}
node scripts/changelog-md.js # CHANGELOG.md, the version history as shown on GitHub
if ($LASTEXITCODE -ne 0) { Fail "Couldn't write CHANGELOG.md from changelog.json." }
foreach ($f in (Get-ChildItem *.js, tauri-test\*.js, tauri-test\shim\*.js)) {
  node --check $f.FullName
  if ($LASTEXITCODE -ne 0) { Fail "$($f.Name) has a syntax error." }
}

# Everything changed goes in the release commit, so the tag is the exact code that gets built (build output and
# logs are in .gitignore). git prints harmless line-ending notes on stderr, which 'Stop' would treat as a failure.
$ErrorActionPreference = 'Continue'
git add -A 2>$null
git commit -q -m "$(if ($Beta) { 'Beta' } else { 'Release' }) v$version" 2>$null
git tag -a "v$version" -m "v$version" 2>$null
git push -q 2>$null
git push -q origin "v$version" 2>$null
if ($LASTEXITCODE -ne 0) {
  Write-Host "Couldn't push to GitHub (sign-in?). Push it with: git push; git push origin v$version" -ForegroundColor Yellow
  return
}
$kind = if ($Beta) { 'beta (pre-release)' } else { 'release' }
Write-Host "Pushed v$version. GitHub is building the $kind now; it's published in about 10 minutes:" -ForegroundColor Green
Write-Host '  https://github.com/ElPistoleroDev/ts3-overlay/actions' -ForegroundColor Green
