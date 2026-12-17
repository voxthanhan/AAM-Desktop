$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Get-AamSignature($Path) {
    $file = Get-Item -LiteralPath $Path -ErrorAction Stop
    if ($file.PSIsContainer -or $file.Extension -ine '.exe') { return }
    $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($signature.Status -ne 'Valid') { return }
    @{
        locator = $file.FullName
        version = [string]$file.VersionInfo.ProductVersion
        publisher = [string]$signature.SignerCertificate.Subject
        product = [string]$file.VersionInfo.ProductName
    }
}

if ($env:AAM_VERIFY_FILE) {
    ConvertTo-Json -InputObject (Get-AamSignature $env:AAM_VERIFY_FILE) -Compress
    exit
}

$nativeNames = @{
    'ChatGPT' = 'chatgpt'
    'ChatGPT Desktop' = 'chatgpt'
    'Claude' = 'claude'
    'Claude Desktop' = 'claude'
    'Antigravity' = 'antigravity'
    'Google Antigravity' = 'antigravity'
}
$results = [System.Collections.Generic.List[object]]::new()
$partial = $false
try { $packages = @(Get-AppxPackage) } catch { $packages = @(); $partial = $true }
try { $startApps = @(Get-StartApps) } catch { $startApps = @(); $partial = $true }
foreach ($app in $startApps) {
    $service = $nativeNames[$app.Name]
    if (!$service -or $app.AppID -notmatch '^([a-zA-Z0-9._-]+)![a-zA-Z0-9._-]+$') { continue }
    $family = $Matches[1]
    $package = $packages | Where-Object PackageFamilyName -EQ $family | Select-Object -First 1
    if (!$package -or $package.Status -ne 'Ok') { continue }
    $results.Add(@{ name = $app.Name; service_id = $service; kind = 'packaged'; locator = $app.AppID
        version = [string]$package.Version; publisher = [string]$package.Publisher
        store_signed = $package.SignatureKind -eq 'Store' })
}

try { $shortcutShell = New-Object -ComObject WScript.Shell } catch { $shortcutShell = $null; $partial = $true }
$startRoots = if ($shortcutShell) { @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms')) } else { @() }
foreach ($root in $startRoots) {
    if (!$root -or !(Test-Path -LiteralPath $root)) { continue }
    foreach ($file in @(Get-ChildItem -LiteralPath $root -Filter '*.lnk' -File -Recurse -ErrorAction SilentlyContinue)) {
        $service = $nativeNames[$file.BaseName]
        if (!$service) { continue }
        try {
            $shortcut = $shortcutShell.CreateShortcut($file.FullName)
            if (!$shortcut.TargetPath -or $shortcut.Arguments) { continue }
            $candidate = Get-AamSignature $shortcut.TargetPath
            if (!$candidate) { continue }
            $candidate.name = $file.BaseName
            $candidate.service_id = $service
            $candidate.kind = 'win32'
            $results.Add($candidate)
        } catch { continue }
    }
}

$knownInstalls = @(
    @{ service = 'claude'; name = 'Claude'; path = 'Programs\Claude\Claude.exe' }
    @{ service = 'claude'; name = 'Claude'; path = 'AnthropicClaude\Claude.exe' }
    @{ service = 'antigravity'; name = 'Antigravity'; path = 'Programs\Antigravity\Antigravity.exe' }
    @{ service = 'chatgpt'; name = 'ChatGPT'; path = 'Programs\ChatGPT\ChatGPT.exe' }
)
foreach ($install in $knownInstalls) {
    $path = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) $install.path
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    try {
        $candidate = Get-AamSignature $path
        if (!$candidate) { continue }
        $candidate.name = $install.name
        $candidate.service_id = $install.service
        $candidate.kind = 'win32'
        $results.Add($candidate)
    } catch { continue }
}
ConvertTo-Json -InputObject @{ rows = @($results.ToArray()); partial = $partial } -Compress
