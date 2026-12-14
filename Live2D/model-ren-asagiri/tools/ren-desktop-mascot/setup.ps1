$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$cache = Join-Path $root '.cache'
$sdkCache = Join-Path $cache 'ren-mascot-sdk'
$frameworkCommit = '198a3769c26ca3d7b600e932590433badd392edd'
$framework = Join-Path $sdkCache "CubismWebFramework-$frameworkCommit"
$archive = Join-Path $sdkCache 'framework-r5.tar.gz'
$core = Join-Path $sdkCache 'live2dcubismcore.min.js'
New-Item -ItemType Directory -Path $sdkCache -Force | Out-Null

function Get-PinnedFile($url, $file, $sha256) {
    if ((Test-Path -LiteralPath $file) -and (Get-FileHash -LiteralPath $file).Hash -eq $sha256) { return }
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file
    if ((Get-FileHash -LiteralPath $file).Hash -ne $sha256) {
        throw "Unexpected SHA256 for $file"
    }
}

Get-PinnedFile "https://codeload.github.com/Live2D/CubismWebFramework/tar.gz/$frameworkCommit" $archive '24FAC4B7B1DC82F5C2436BA955D1C680D3C0CA53F53FE3731E5E8B596C5EBF3A'
Get-PinnedFile 'https://cubism.live2d.com/sdk-web/core/06/live2dcubismcore.min.js' $core '8741F739779B5D5210872BD3D7D99F0F1E56E6C87409E7D26D6BB4B80AA1EF47'
if (!(Test-Path -LiteralPath (Join-Path $framework 'src/live2dcubismframework.ts'))) {
    tar.exe -xzf $archive -C $sdkCache
    if ($LASTEXITCODE -ne 0) { throw 'Cubism Framework extraction failed' }
}

Push-Location $PSScriptRoot
try {
    $env:ELECTRON_CACHE = Join-Path $cache 'ren-mascot-electron'
    npm.cmd --cache (Join-Path $cache 'mascot-npm') ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    node './node_modules/electron/install.js'
    if ($LASTEXITCODE -ne 0) { throw 'Electron setup failed' }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'The mascot build failed' }
} finally {
    Pop-Location
}
