# Run after freezing the app in tmp/release/dist/SongNgu.
# The signed compiler is installed in portable mode inside the ignored tmp tree.
param([switch]$PrepareOnly)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root 'tmp\wizard-tools'
$compiler = Join-Path $tools 'compiler'
$iscc = Join-Path $compiler 'ISCC.exe'
$null = New-Item -ItemType Directory -Path $tools -Force

function Assert-WizardHash([string]$Path, [string]$Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
        throw "Unexpected SHA-256 for $Path"
    }
}

if (-not (Test-Path -LiteralPath $iscc -PathType Leaf)) {
    $setup = Join-Path $tools 'innosetup-7.1.1-x64.exe'
    if (-not (Test-Path -LiteralPath $setup -PathType Leaf)) {
        Invoke-WebRequest -UseBasicParsing -OutFile $setup -Uri 'https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/innosetup-7.1.1-x64.exe'
    }
    Assert-WizardHash $setup '8A5A6711C3766A6E5FB74F280BA0E3551E719CE94538D901FDBD1F8F9920B3F0'
    if ((Get-AuthenticodeSignature -LiteralPath $setup).Status -ne 'Valid') {
        throw 'Inno Setup signature validation failed.'
    }
    $options = '/PORTABLE=1 /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CURRENTUSER /NOICONS /DIR="' + $compiler + '"'
    $run = Start-Process -FilePath $setup -ArgumentList $options -WindowStyle Hidden -PassThru -Wait
    if ($run.ExitCode -ne 0) { throw "Portable compiler setup failed ($($run.ExitCode))." }
}
Assert-WizardHash $iscc 'E0F9F1DC32032650C6629F6DEE41EB6D20BA140E4E3C07C25D8A24F9BA781644'

$lang = Join-Path $tools 'Vietnamese.isl'
if (-not (Test-Path -LiteralPath $lang -PathType Leaf)) {
    Invoke-WebRequest -UseBasicParsing -OutFile $lang -Uri 'https://raw.githubusercontent.com/jrsoftware/issrc/is-7_1_1/Files/Languages/Unofficial/Vietnamese.isl'
}
Assert-WizardHash $lang '1ED7F5580DF3A302A6955C72DDBFA8E3C3E24D5ED22EA85F55BAD548859B3A19'
if ($PrepareOnly) { return }

$payload = Join-Path $root 'tmp\release\dist\SongNgu'
if (-not (Test-Path -LiteralPath "$payload\SongNgu.exe" -PathType Leaf) -or
    -not (Test-Path -LiteralPath "$payload\_internal" -PathType Container)) {
    throw 'Build the frozen application first.'
}
foreach ($file in Get-ChildItem -LiteralPath "$payload\_internal" -Force -Recurse) {
    if (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        $file.Name -match '^(?:\.env(?:\..*)?|library|instance\.txt|desktop\.lock|book\.json|memory\.json|terms\.json)$|\.(?:py|pyw|pyc|pyx|pyo|dpapi|lnk)$' -or
        ($file.Extension -eq '.pdf' -and $file.FullName -ne "$payload\_internal\sample.pdf")) {
        throw "Unexpected item in frozen app: $($file.Name)"
    }
}
& $iscc (Join-Path $PSScriptRoot 'SongNgu.iss')
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)." }
