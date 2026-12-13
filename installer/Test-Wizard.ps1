# Run a complete, isolated install in a non-ASCII directory, including OCR.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$baseDir = Join-Path $root 'tmp\release'
$dist = (Resolve-Path -LiteralPath (Join-Path $baseDir 'dist\SongNgu')).Path
$setup = (Resolve-Path -LiteralPath (Join-Path $root 'output\SongNgu-Setup-1.1.0-x64.exe')).Path
$sandbox = Join-Path $baseDir ('Cài thử ' + [guid]::NewGuid().ToString('N').Substring(0, 10))
if (Test-Path -LiteralPath $sandbox) { throw 'Installation directory is not empty.' }
$options = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /NOICONS /ISOLATEDTEST=1 /DIR="' + $sandbox + '"'
$installer = Start-Process -FilePath $setup -ArgumentList $options -WindowStyle Hidden -PassThru -Wait
if ($installer.ExitCode -ne 0) { throw "Installation failed ($($installer.ExitCode))." }

$exe = Join-Path $sandbox 'SongNgu.exe'
$files = Get-ChildItem -LiteralPath $dist -Recurse -File
foreach ($file in $files) {
    $installed = Join-Path $sandbox $file.FullName.Substring($dist.Length + 1)
    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $installed).Hash) {
        throw "Installation mismatch for $($file.Name)"
    }
}
Write-Output "PASS  Isolated install and $($files.Count) file hashes"
& (Join-Path $root '.runtime\Scripts\python.exe') (Join-Path $PSScriptRoot 'test_release.py') $exe
if ($LASTEXITCODE -ne 0) { throw "Test failed, inspect $sandbox" }

$uninstaller = Join-Path $sandbox 'unins000.exe'
if (((Resolve-Path -LiteralPath $sandbox).Path -ne $sandbox) -or
    ((Split-Path -Parent $sandbox) -ne $baseDir) -or
    ((Get-Item -LiteralPath $sandbox).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ((Get-Item -LiteralPath $uninstaller).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected installation path.'
}
$uninstall = Start-Process -FilePath $uninstaller -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -WindowStyle Hidden -PassThru -Wait
if ($uninstall.ExitCode -ne 0 -or (Test-Path -LiteralPath $exe)) { throw 'Uninstallation failed.' }
Write-Output 'PASS  Removed isolated installation'
