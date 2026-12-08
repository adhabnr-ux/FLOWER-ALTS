# The published install commands, run for real on Windows: downloaded from GitHub exactly as the
# README says, installed for the current user, opened, checked, updated and uninstalled.
# This is for CI machines (it is what proves "the command works on Windows" on real Windows).
#
#   $env:PETAL_SMOKE_REF = '<commit>'   test the installer at that commit instead of HEAD
#
# This file is plain ASCII and runs under Windows PowerShell 5.1 and PowerShell 7.

Set-StrictMode -Off
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

if (-not $env:CI) {
	Write-Host 'smoke.ps1 installs Petal for the current user and removes it again, so it only runs on CI machines.'
	exit 2
}

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$Ref = 'HEAD'
if ($env:PETAL_SMOKE_REF) { $Ref = $env:PETAL_SMOKE_REF }
$Raw = 'https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS'
$PsExe = (Get-Process -Id $PID).Path
$Data = Join-Path $env:LOCALAPPDATA 'PetalFlow'
$App = Join-Path $Data 'app'
$Html = Join-Path $App 'petal.html'
$StartMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$Lnk = Join-Path $StartMenu 'Petal.lnk'
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PetalFlow'

$script:Pass = 0
$script:Fail = 0
function Ok($Name) { $script:Pass++; Write-Host "  ok    $Name" }
function Bad($Name, $Why) { $script:Fail++; Write-Host "  FAIL  $Name"; if ($Why) { Write-Host "        $Why" } }
function Check($Name, $Condition) { if ($Condition) { Ok $Name } else { Bad $Name 'condition was false' } }
function Same($Name, $Got, $Want) { if ("$Got" -eq "$Want") { Ok $Name } else { Bad $Name "expected: $Want | got: $Got" } }
function Has($Name, $Text, $Part) { if ("$Text".Contains($Part)) { Ok $Name } else { Bad $Name "`"$Part`" not found in: $Text" } }
function Section($Title) { Write-Host ''; Write-Host $Title }
function Sha($Path) { if (Test-Path -LiteralPath $Path -PathType Leaf) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLower() } return '(missing)' }
function Finish { Write-Host ''; Write-Host "$($script:Pass) passed, $($script:Fail) failed"; if ($script:Fail -gt 0) { exit 1 }; exit 0 }

function Get-Fingerprint($Dir) {
	$lines = @()
	foreach ($item in (Get-ChildItem -LiteralPath $Dir -Recurse -Force | Sort-Object FullName)) {
		if ($item.PSIsContainer) { $lines += "D $($item.FullName)" } else { $lines += "F $($item.FullName) $(Sha $item.FullName) $($item.LastWriteTimeUtc.Ticks)" }
	}
	return ($lines -join "`n")
}

# Type a line into a fresh PowerShell of this edition, exactly as a person would.
function Invoke-Typed($Line, $Action) {
	$env:PETAL_SMOKE_LINE = $Line
	$env:PETAL_ACTION = $Action
	try {
		$lines = & $PsExe -NoLogo -NoProfile -NonInteractive -OutputFormat Text -Command 'try { Invoke-Expression $env:PETAL_SMOKE_LINE; exit 0 } catch { Write-Output (''ERROR: '' + $_); exit 1 }' 2>&1
		$code = $LASTEXITCODE
	} finally {
		$env:PETAL_SMOKE_LINE = $null
		$env:PETAL_ACTION = $null
	}
	return @{ Code = $code; Out = (($lines | ForEach-Object { "$_" }) -join "`n") }
}

function Stop-Petal {
	$mine = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('PetalFlow\profiles') })
	foreach ($p in $mine) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
	return $mine.Count
}

$WantHtml = Sha (Join-Path $Root 'dist\petal.html')
$Version = ''
if ([IO.File]::ReadAllText((Join-Path $Root 'install.ps1')) -match "\`$PetalVersion = '([^']+)'") { $Version = $Matches[1] }

# The documented lines; only the branch name is swapped for the commit under test.
$Universal = ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'one-liner.txt'))).Trim().Replace('/HEAD/', "/$Ref/")
$Plain = "irm $Raw/$Ref/install.ps1 | iex"
$ForCmd = "powershell -NoProfile -Command `"irm $Raw/$Ref/install.ps1 | iex`""

Section 'Before starting'
if ((Test-Path -LiteralPath $Data) -or (Test-Path -LiteralPath $UninstallKey)) {
	Write-Host 'Petal is already installed for this user; not touching it.'
	exit 2
}
# A pretend Flower install in the real profile, which must come through untouched.
$Flower = @((Join-Path $env:LOCALAPPDATA 'Programs\Flower'), (Join-Path $env:LOCALAPPDATA 'FlowerDesktop'), (Join-Path $env:APPDATA 'Flower'))
foreach ($dir in $Flower) {
	if (Test-Path -LiteralPath $dir) { Write-Host "A real Flower install is here ($dir); not running."; exit 2 }
}
foreach ($dir in $Flower) {
	New-Item -ItemType Directory -Path (Join-Path $dir 'data') -Force | Out-Null
	Set-Content -LiteralPath (Join-Path $dir 'data\flows.ldb') -Value "precious flows in $dir" -Encoding ASCII
}
$FlowerLnk = Join-Path $StartMenu 'Flower.lnk'
$madeFlowerLnk = $false
if (-not (Test-Path -LiteralPath $FlowerLnk)) { Set-Content -LiteralPath $FlowerLnk -Value 'flower shortcut' -Encoding ASCII; $madeFlowerLnk = $true }
function Get-FlowerPrint { return ((@($Flower | ForEach-Object { Get-Fingerprint $_ }) + (Sha $FlowerLnk)) -join "`n") }
$before = Get-FlowerPrint

try {
	# GitHub can take a moment to serve a commit that was pushed seconds ago.
	$ready = $false
	for ($i = 0; $i -lt 20 -and -not $ready; $i++) {
		try { $null = Invoke-WebRequest -Uri "$Raw/$Ref/install.ps1" -UseBasicParsing -TimeoutSec 30; $ready = $true } catch { Start-Sleep -Seconds 6 }
	}
	Check "the installer can be downloaded ($Ref)" $ready
	if (-not $ready) { Finish }

	# -------------------------------------------------------------------------------------
	Section "The commands, typed into PowerShell $($PSVersionTable.PSVersion)"
	$cwd = Join-Path ([IO.Path]::GetTempPath()) ('petal-smoke-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
	New-Item -ItemType Directory -Path $cwd -Force | Out-Null
	Push-Location -LiteralPath $cwd
	$r = Invoke-Typed $Universal ''
	Pop-Location
	Same 'the one-line command installs' $r.Code 0
	$r.Out -split "`n" | ForEach-Object { Write-Host "        | $_" }
	Has 'and says so' $r.Out 'Petal is installed.'
	Same 'the installed file is the published release' (Sha $Html) $WantHtml
	Has 'Petal''s built-in checks pass in this machine''s browser' $r.Out 'built-in checks: passed'
	Same 'it leaves no stray file in the folder it was typed in' @(Get-ChildItem -LiteralPath $cwd -Force).Count 0
	Remove-Item -LiteralPath $cwd -Recurse -Force -ErrorAction SilentlyContinue

	$r = Invoke-Typed $Plain ''
	Same 'the plain Windows command installs too (an update)' $r.Code 0

	# The old Command Prompt, through a real batch file.
	$batch = Join-Path ([IO.Path]::GetTempPath()) ('petal-smoke-' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.cmd')
	Set-Content -LiteralPath $batch -Value @('@echo off', $ForCmd) -Encoding ASCII
	$out = & cmd.exe /d /c $batch 2>&1
	Same 'the Command Prompt command installs too' $LASTEXITCODE 0
	Has 'and says so' (($out | ForEach-Object { "$_" }) -join "`n") 'Petal is installed.'
	Remove-Item -LiteralPath $batch -Force -ErrorAction SilentlyContinue

	# -------------------------------------------------------------------------------------
	Section 'What was installed'
	Same 'the version is recorded' ("$(Get-Content -LiteralPath (Join-Path $App 'VERSION') -ErrorAction SilentlyContinue)".Trim()) $Version
	Check 'the Start menu shortcut exists' (Test-Path -LiteralPath $Lnk)
	$desktop = [Environment]::GetFolderPath('Desktop')
	if ($desktop) { Check 'the Desktop shortcut exists' (Test-Path -LiteralPath (Join-Path $desktop 'Petal.lnk')) }
	$key = Get-ItemProperty -LiteralPath $UninstallKey -ErrorAction SilentlyContinue
	Same 'Petal appears under Settings > Apps' $key.DisplayName 'Petal'
	$browser = ''
	if (Test-Path -LiteralPath $Lnk) {
		$link = (New-Object -ComObject WScript.Shell).CreateShortcut($Lnk)
		$browser = $link.TargetPath
		Write-Host "        browser: $browser"
		Has 'the shortcut opens Petal in its own window' $link.Arguments '--app="file:///'
	}
	$r = Invoke-Typed $Plain 'check'
	Same 'the published check command confirms the install' $r.Code 0
	Has 'and names the release' $r.Out 'is exactly release'

	# -------------------------------------------------------------------------------------
	Section 'Opening the installed app for real'
	if ($browser) {
		Start-Process -FilePath $Lnk
		$opened = $null
		for ($i = 0; $i -lt 90 -and -not $opened; $i++) {
			Start-Sleep -Seconds 1
			$opened = Get-ChildItem -LiteralPath (Join-Path $Data 'profiles') -Recurse -Force -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like '*\IndexedDB\*' } | Select-Object -First 1
		}
		Check "the app started and opened its storage in Petal's own profile (after ${i}s)" ($null -ne $opened)
		$count = Stop-Petal
		Check 'a browser was running on Petal''s own profile' ($count -gt 0)
		Start-Sleep -Seconds 3
	} else {
		Write-Host '  skip  no shortcut to open'
	}

	# -------------------------------------------------------------------------------------
	Section 'Updating and uninstalling with the published commands'
	$rounds = Join-Path $Data 'profiles\smoke'
	New-Item -ItemType Directory -Path $rounds -Force | Out-Null
	Set-Content -LiteralPath (Join-Path $rounds 'rounds') -Value 'my rounds' -Encoding ASCII
	$r = Invoke-Typed $Plain ''
	Same 'running the command again (an update) succeeds' $r.Code 0
	Same 'rounds survive an update' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds') -ErrorAction SilentlyContinue)") 'my rounds'
	$r = Invoke-Typed ("`$env:PETAL_ACTION='uninstall'; " + $Plain) ''
	Same 'the published uninstall command succeeds' $r.Code 0
	Check 'the app is gone' (-not (Test-Path -LiteralPath $App))
	Check 'the shortcuts are gone' ((-not (Test-Path -LiteralPath $Lnk)) -and (-not ($desktop -and (Test-Path -LiteralPath (Join-Path $desktop 'Petal.lnk')))))
	Check 'the Settings > Apps entry is gone' (-not (Test-Path -LiteralPath $UninstallKey))
	Same 'the rounds are kept' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds') -ErrorAction SilentlyContinue)") 'my rounds'
	$r = Invoke-Typed ("`$env:PETAL_ACTION='purge'; " + $Plain) ''
	Same 'the published purge command succeeds' $r.Code 0
	Check 'nothing of Petal''s is left' (-not (Test-Path -LiteralPath $Data))
	Same 'the Flower folders are byte-for-byte unchanged' (Get-FlowerPrint) $before

	# -------------------------------------------------------------------------------------
	Section 'When GitHub''s file server cannot be reached (the mirror)'
	# The installer names a second place to download from. Prove it: take a copy of the
	# published installer, make raw.githubusercontent.com unreachable on this machine, install.
	$pinned = ''
	foreach ($line in [IO.File]::ReadAllLines((Join-Path $Root 'install.ps1'))) {
		if ($line -match '^\s*\$PetalRef\s*=\s*''([0-9a-f]{40})''') { $pinned = $Matches[1] }
	}
	Check 'the installer names the commit it downloads from' ($pinned.Length -eq 40)
	$tmp = Join-Path ([IO.Path]::GetTempPath()) ('petal-smoke-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
	New-Item -ItemType Directory -Path $tmp -Force | Out-Null
	$mirrorFile = Join-Path $tmp 'mirror.html'
	$got = $false
	for ($i = 0; $i -lt 8 -and -not $got; $i++) {
		try { Invoke-WebRequest -Uri "https://cdn.jsdelivr.net/gh/adhabnr-ux/FLOWER-ALTS@$pinned/dist/petal.html" -OutFile $mirrorFile -UseBasicParsing -TimeoutSec 60; $got = $true } catch { Start-Sleep -Seconds 10 }
	}
	Same 'the mirror serves the release, byte for byte' (Sha $mirrorFile) $WantHtml

	$copy = Join-Path $tmp 'install.ps1'
	[IO.File]::WriteAllText($copy, [string](Invoke-RestMethod -Uri "$Raw/$Ref/install.ps1"))
	$hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
	$original = $null
	try {
		$original = [IO.File]::ReadAllBytes($hosts)
		Add-Content -LiteralPath $hosts -Value @('', '127.0.0.1 raw.githubusercontent.com # petal-smoke-test', '::1 raw.githubusercontent.com # petal-smoke-test') -Encoding ASCII -ErrorAction Stop
	} catch {
		$original = $null
	}
	if ($original) {
		$env:PETAL_SMOKE_COPY = $copy
		try {
			$null = & ipconfig.exe /flushdns
			$r = Invoke-Typed "`$null = Invoke-WebRequest -Uri '$Raw/$Ref/install.ps1' -UseBasicParsing -TimeoutSec 20" ''
			Same 'GitHub''s file server is unreachable for this test' $r.Code 1
			$r = Invoke-Typed 'Get-Content -Raw -LiteralPath $env:PETAL_SMOKE_COPY | Invoke-Expression' ''
		} finally {
			[IO.File]::WriteAllBytes($hosts, $original)
			$null = & ipconfig.exe /flushdns
		}
		Same 'the published installer still installs' $r.Code 0
		if ($r.Code -ne 0) { $r.Out -split "`n" | ForEach-Object { Write-Host "        | $_" } }
		Same 'and what it installed is the verified release' (Sha $Html) $WantHtml
		$again = Invoke-Typed "`$null = Invoke-WebRequest -Uri '$Raw/$Ref/install.ps1' -UseBasicParsing -TimeoutSec 60" ''
		Same 'GitHub''s file server is reachable again' $again.Code 0
		$null = Stop-Petal
		$r = Invoke-Typed 'Get-Content -Raw -LiteralPath $env:PETAL_SMOKE_COPY | Invoke-Expression' 'purge'
		Same 'and it uninstalls cleanly' $r.Code 0
		Check 'nothing of Petal''s is left' (-not (Test-Path -LiteralPath $Data))
		$env:PETAL_SMOKE_COPY = $null
	} else {
		Write-Host '  skip  cannot change name lookups on this machine, so only the mirror itself was checked'
	}
	Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
	Same 'the Flower folders are byte-for-byte unchanged' (Get-FlowerPrint) $before
} finally {
	$null = Stop-Petal
	foreach ($dir in $Flower) { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
	if ($madeFlowerLnk) { Remove-Item -LiteralPath $FlowerLnk -Force -ErrorAction SilentlyContinue }
}

Finish
