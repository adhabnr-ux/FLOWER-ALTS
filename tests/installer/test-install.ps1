# Tests for install.ps1 (Windows). Runs under Windows PowerShell 5.1 and PowerShell 7:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tests\installer\test-install.ps1
#   pwsh       -NoProfile -File tests\installer\test-install.ps1
#
# The installer is run the way a person runs it (its text piped into Invoke-Expression, in a fresh
# PowerShell), with LOCALAPPDATA and APPDATA pointed at throwaway folders. A pretend Flower install
# is planted in each one and must be byte-for-byte identical after every install, update, check,
# failure and uninstall.
#
# Two things cannot be redirected: the "Petal" entry under Settings > Apps (a registry key of the
# current user) and, in one test, a Desktop shortcut. Both are removed again, but because of them
# this only runs on CI machines unless you pass -Force. This file is plain ASCII.

param([switch]$Force)

Set-StrictMode -Off
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$OnWindows = ($PSVersionTable.PSVersion.Major -lt 6) -or $IsWindows
if (-not $OnWindows) {
	Write-Host 'These tests are for Windows. On macOS and Linux run: bash tests/installer/test-install.sh'
	exit 2
}

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$Installer = Join-Path $Root 'install.ps1'
$Dist = Join-Path $Root 'dist'
$PsExe = (Get-Process -Id $PID).Path
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PetalFlow'

if (-not $env:CI -and -not $Force) {
	Write-Host 'These tests add and remove the real "Petal" entry under Settings > Apps for your user.'
	Write-Host 'They are meant for CI machines. To run them here anyway, pass -Force.'
	exit 2
}
if ((Test-Path -LiteralPath $UninstallKey) -and -not $env:CI) {
	Write-Host 'Petal is installed for this user, and these tests would remove its Settings > Apps entry. Not running.'
	exit 2
}

$script:Pass = 0
$script:Fail = 0
function Ok($Name) { $script:Pass++; Write-Host "  ok    $Name" }
function Bad($Name, $Why) { $script:Fail++; Write-Host "  FAIL  $Name"; if ($Why) { Write-Host "        $Why" } }
function Check($Name, $Condition) { if ($Condition) { Ok $Name } else { Bad $Name 'condition was false' } }
function Same($Name, $Got, $Want) { if ("$Got" -eq "$Want") { Ok $Name } else { Bad $Name "expected: $Want | got: $Got" } }
function Has($Name, $Text, $Part) { if ("$Text".Contains($Part)) { Ok $Name } else { Bad $Name "`"$Part`" not found in: $Text" } }
function HasNot($Name, $Text, $Part) { if ("$Text".Contains($Part)) { Bad $Name "`"$Part`" found in: $Text" } else { Ok $Name } }
function Section($Title) { Write-Host ''; Write-Host $Title }
function Sha($Path) { if (Test-Path -LiteralPath $Path -PathType Leaf) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLower() } return '(missing)' }

$Work = Join-Path ([IO.Path]::GetTempPath()) ('petal-test-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $Work -Force | Out-Null
$WantHtml = Sha (Join-Path $Dist 'petal.html')
$WantIco = Sha (Join-Path $Dist 'petal.ico')
$Text = [IO.File]::ReadAllText($Installer)
$Version = ''
if ($Text -match "\`$PetalVersion = '([^']+)'") { $Version = $Matches[1] }

# The documented commands, exactly as the README gives them.
$OneLiner = ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'one-liner.txt'))).Trim()
$WindowsLine = 'irm https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD/install.ps1 | iex'

# A folder's fingerprint: every path, and every file's content and modification time.
function Get-Fingerprint($Dir) {
	if (-not (Test-Path -LiteralPath $Dir)) { return '(absent)' }
	$lines = @()
	foreach ($item in (Get-ChildItem -LiteralPath $Dir -Recurse -Force | Sort-Object FullName)) {
		$rel = $item.FullName.Substring($Dir.Length)
		if ($item.PSIsContainer) { $lines += "D $rel" } else { $lines += "F $rel $(Sha $item.FullName) $($item.LastWriteTimeUtc.Ticks)" }
	}
	return ($lines -join "`n")
}

# A throwaway "user profile" with everything Flower Desktop creates on Windows planted in it.
function New-Sandbox($Name) {
	$base = Join-Path $Work $Name
	$sb = @{ Base = $base; Local = (Join-Path $base 'Local'); Roaming = (Join-Path $base 'Roaming') }
	$sb.StartMenu = Join-Path $sb.Roaming 'Microsoft\Windows\Start Menu\Programs'
	$sb.Data = Join-Path $sb.Local 'PetalFlow'
	$sb.App = Join-Path $sb.Data 'app'
	$sb.Html = Join-Path $sb.App 'petal.html'
	$sb.Lnk = Join-Path $sb.StartMenu 'Petal.lnk'
	$sb.Url = Join-Path $sb.StartMenu 'Petal.url'
	$sb.Flower = @(
		(Join-Path $sb.Local 'Programs\Flower'),
		(Join-Path $sb.Local 'FlowerDesktop'),
		(Join-Path $sb.Roaming 'Flower')
	)
	$sb.FlowerLnk = Join-Path $sb.StartMenu 'Flower.lnk'
	foreach ($dir in @($sb.StartMenu, (Join-Path $sb.Flower[0] 'resources'), (Join-Path $sb.Flower[1] 'app'), (Join-Path $sb.Flower[2] 'IndexedDB'))) {
		New-Item -ItemType Directory -Path $dir -Force | Out-Null
	}
	Set-Content -LiteralPath (Join-Path $sb.Flower[0] 'Flower.exe') -Value 'flower program' -Encoding ASCII
	Set-Content -LiteralPath (Join-Path $sb.Flower[0] 'resources\app.asar') -Value 'flower app' -Encoding ASCII
	Set-Content -LiteralPath (Join-Path $sb.Flower[1] 'app\main.js') -Value 'flower build' -Encoding ASCII
	Set-Content -LiteralPath (Join-Path $sb.Flower[2] 'IndexedDB\flows.ldb') -Value 'precious flows' -Encoding ASCII
	Set-Content -LiteralPath $sb.FlowerLnk -Value 'flower shortcut' -Encoding ASCII
	return $sb
}

function Get-FlowerPrint($Sandbox) {
	$parts = @()
	foreach ($dir in $Sandbox.Flower) { $parts += "== $dir"; $parts += (Get-Fingerprint $dir) }
	$parts += "== shortcut $(Sha $Sandbox.FlowerLnk)"
	return ($parts -join "`n")
}

# Run PowerShell text in a fresh PowerShell of the same edition, the way a person would type it.
#   -Vars    extra environment variables (an empty string removes one)
#   -Body    what to run; the default is the documented "download | iex", with the download
#            replaced by reading the local install.ps1
#   -Before  run first, outside the measured body (used to lock the language mode down)
#   -Source  where the installer gets Petal's files (default: this checkout's dist folder)
function Invoke-Petal {
	param($Sandbox, [hashtable]$Vars = @{}, [string]$Body = '', [string]$Before = '', [string]$Source = $Dist)
	if (-not $Body) { $Body = 'Get-Content -Raw -LiteralPath $env:PETAL_TEST_INSTALLER | Invoke-Expression' }
	$set = @{
		LOCALAPPDATA = $Sandbox.Local
		APPDATA = $Sandbox.Roaming
		PETAL_BASE_URL = $Source
		PETAL_NO_DESKTOP = '1'
		PETAL_ACTION = ''
		PETAL_OPEN = ''
		PETAL_BROWSER = ''
		PETAL_TEST_INSTALLER = $Installer
		PETAL_TEST_WRAPPED = 'try { ' + $Body + '; exit 0 } catch { Write-Output (''ERROR: '' + $_); exit 1 }'
	}
	foreach ($key in $Vars.Keys) { $set[$key] = $Vars[$key] }
	$old = @{}
	foreach ($key in $set.Keys) {
		$old[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
		[Environment]::SetEnvironmentVariable($key, $set[$key], 'Process')
	}
	try {
		$command = $Before + '$ProgressPreference = ''SilentlyContinue''; Invoke-Expression $env:PETAL_TEST_WRAPPED'
		$lines = & $PsExe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -OutputFormat Text -Command $command 2>&1
		$code = $LASTEXITCODE
	} finally {
		foreach ($key in $old.Keys) { [Environment]::SetEnvironmentVariable($key, $old[$key], 'Process') }
	}
	return @{ Code = $code; Out = (($lines | ForEach-Object { "$_" }) -join "`n") }
}

function Read-Shortcut($Path) {
	$shell = New-Object -ComObject WScript.Shell
	return $shell.CreateShortcut($Path)
}

function Get-AppUrl($Arguments) {
	if ("$Arguments" -match '--app="([^"]+)"') { return $Matches[1] }
	return ''
}

function Remove-RealTraces {
	if (Test-Path -LiteralPath $UninstallKey) { Remove-Item -LiteralPath $UninstallKey -Recurse -Force }
}

$Dangerous = '(?i)--(no-sandbox|disable-web-security|allow-file-access-from-files|ignore-certificate-errors|disable-features|remote-debugging|allow-running-insecure-content)'

try {
	# -----------------------------------------------------------------------------------------
	Section 'The script itself'
	$bytes = [IO.File]::ReadAllBytes($Installer)
	Check 'is plain ASCII' (@($bytes | Where-Object { $_ -gt 126 -or ($_ -lt 32 -and $_ -ne 9 -and $_ -ne 10) }).Count -eq 0)
	$tokens = $null
	$errors = $null
	[void][System.Management.Automation.Language.Parser]::ParseFile($Installer, [ref]$tokens, [ref]$errors)
	Same 'parses without errors' @($errors).Count 0
	$code = ($Text -split "`n" | Where-Object { $_ -notmatch '^\s*#' }) -join "`n"
	Check 'never calls exit (that would close your window)' ($code -notmatch '(?m)^\s*exit\b|[;{]\s*exit\b')
	Check 'never asks for administrator rights' ($code -notmatch '(?i)runas|Set-ExecutionPolicy|HKLM:|HKEY_LOCAL_MACHINE')
	Check 'passes no security-weakening browser options' ($code -notmatch $Dangerous)
	Check 'downloads over https only' ($code -notmatch '(?i)http://')
	Check 'is wrapped so a cut-off download cannot run half of it' (($code.Trim() -match '^&\s*\{') -and ($code.Trim().EndsWith('}')))
	if ($Text -match "\`$ShaHtml = '([0-9a-f]{64})'") { Same 'the pinned checksum is the built file''s' $Matches[1] $WantHtml } else { Bad 'pins its downloads to checksums' '' }
	if ($Text -match "\`$ShaIco = '([0-9a-f]{64})'") { Same 'the pinned icon checksum is the built icon''s' $Matches[1] $WantIco } else { Bad 'pins the icon to a checksum' '' }

	# -----------------------------------------------------------------------------------------
	Section "Install, update, check and uninstall (PowerShell $($PSVersionTable.PSVersion))"
	$sb = New-Sandbox 'plain'
	$before = Get-FlowerPrint $sb
	$r = Invoke-Petal $sb
	Same 'install succeeds' $r.Code 0
	Has 'says it is installed' $r.Out 'Petal is installed.'
	Same 'the app file is the verified release' (Sha $sb.Html) $WantHtml
	Same 'the icon is the verified release' (Sha (Join-Path $sb.App 'petal.ico')) $WantIco
	Same 'the version is recorded' ("$(Get-Content -LiteralPath (Join-Path $sb.App 'VERSION') -ErrorAction SilentlyContinue)".Trim()) $Version
	Check 'the Start menu shortcut exists' (Test-Path -LiteralPath $sb.Lnk)
	if (Test-Path -LiteralPath $sb.Lnk) {
		$link = Read-Shortcut $sb.Lnk
		Check 'the shortcut starts a browser that exists' (Test-Path -LiteralPath $link.TargetPath -PathType Leaf)
		Has 'in its own window' $link.Arguments '--app="file:///'
		$wantUrl = 'file:///' + ($sb.Html -replace '\\', '/')
		Same 'showing the installed file' ([uri]::UnescapeDataString((Get-AppUrl $link.Arguments))) $wantUrl
		Has 'with a profile of its own inside Petal''s folder' $link.Arguments ('--user-data-dir="' + (Join-Path $sb.Data 'profiles\'))
		Has 'with first-run prompts off' $link.Arguments '--no-first-run --no-default-browser-check'
		Check 'and nothing that weakens the browser''s security' ($link.Arguments -notmatch $Dangerous)
		Has 'the shortcut carries Petal''s icon' $link.IconLocation (Join-Path $sb.App 'petal.ico')
		Write-Host "        browser: $($link.TargetPath)"
	}
	Same 'the shortcut is remembered for uninstalling' ("$(Get-Content -LiteralPath (Join-Path $sb.Data 'shortcuts.txt') -Encoding UTF8)".Trim()) $sb.Lnk
	$key = Get-ItemProperty -LiteralPath $UninstallKey -ErrorAction SilentlyContinue
	Same 'Petal appears under Settings > Apps' $key.DisplayName 'Petal'
	Same 'with its version' $key.DisplayVersion $Version
	Same 'and its folder' $key.InstallLocation $sb.Data
	Has 'and an uninstall command that needs no download' $key.UninstallString 'Remove-Item -LiteralPath'
	Check 'which downloads nothing' ("$($key.UninstallString)" -notmatch '(?i)irm|iwr|Invoke-|http')
	Has 'Petal''s built-in checks pass in the real browser' $r.Out 'built-in checks: passed'
	Check 'no temporary folders are left behind' (@(Get-ChildItem -LiteralPath $sb.Data -Force | Where-Object { $_.Name -like '.incoming*' }).Count -eq 0)
	Same 'Flower is untouched by the install' (Get-FlowerPrint $sb) $before

	# pretend some rounds exist, then update
	$rounds = Join-Path $sb.Data 'profiles\edge\Default\IndexedDB'
	New-Item -ItemType Directory -Path $rounds -Force | Out-Null
	Set-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -Value 'my rounds' -Encoding ASCII
	$r = Invoke-Petal $sb
	Same 'running it again (an update) succeeds' $r.Code 0
	Same 'rounds survive an update' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -ErrorAction SilentlyContinue)") 'my rounds'
	Same 'an update does not add a second shortcut' @(Get-ChildItem -LiteralPath $sb.StartMenu -Filter 'Petal*').Count 1

	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'check' }
	Same 'check confirms the installed copy' $r.Code 0
	Has 'and names the release' $r.Out 'is exactly release'
	Add-Content -LiteralPath $sb.Html -Value '<!-- tampered -->'
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'check' }
	Same 'check notices a modified copy' $r.Code 1
	$r = Invoke-Petal $sb
	Same 'reinstalling repairs it' (Sha $sb.Html) $WantHtml

	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' }
	Same 'uninstall succeeds' $r.Code 0
	Check 'uninstall removes the app' (-not (Test-Path -LiteralPath $sb.App))
	Check 'uninstall removes the shortcut' (-not (Test-Path -LiteralPath $sb.Lnk))
	Check 'uninstall removes the Settings > Apps entry' (-not (Test-Path -LiteralPath $UninstallKey))
	Same 'uninstall keeps the rounds' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -ErrorAction SilentlyContinue)") 'my rounds'
	Has 'and says so' $r.Out 'Your rounds were kept'
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' }
	Same 'uninstalling twice is harmless' $r.Code 0
	$r = Invoke-Petal $sb
	Same 'installing again finds the rounds' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -ErrorAction SilentlyContinue)") 'my rounds'
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	Same 'purge succeeds' $r.Code 0
	Check 'purge removes everything of Petal''s' (-not (Test-Path -LiteralPath $sb.Data))
	Check 'including the Settings > Apps entry' (-not (Test-Path -LiteralPath $UninstallKey))
	Same 'Flower is untouched after update, check, uninstall and purge' (Get-FlowerPrint $sb) $before

	# -----------------------------------------------------------------------------------------
	Section 'Each browser, by name'
	$browsers = @(
		@{ Name = 'Edge'; Rel = 'Microsoft\Edge\Application\msedge.exe' },
		@{ Name = 'Chrome'; Rel = 'Google\Chrome\Application\chrome.exe' }
	)
	foreach ($b in $browsers) {
		$exe = ''
		foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
			if ($root -and -not $exe -and (Test-Path -LiteralPath (Join-Path $root $b.Rel))) { $exe = Join-Path $root $b.Rel }
		}
		if (-not $exe) { Write-Host "  skip  $($b.Name) is not installed here"; continue }
		$sb = New-Sandbox ('browser-' + $b.Name)
		$r = Invoke-Petal $sb @{ PETAL_BROWSER = $exe }
		Same "installs with $($b.Name) chosen" $r.Code 0
		Has "Petal's built-in checks pass in $($b.Name)" $r.Out 'built-in checks: passed'
		if (Test-Path -LiteralPath $sb.Lnk) { Same "the shortcut starts $($b.Name)" (Read-Shortcut $sb.Lnk).TargetPath $exe }
		$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	}

	# -----------------------------------------------------------------------------------------
	Section 'Uninstalling from Settings > Apps'
	$sb = New-Sandbox 'settings'
	$before = Get-FlowerPrint $sb
	$r = Invoke-Petal $sb
	$rounds = Join-Path $sb.Data 'profiles\edge\Default'
	New-Item -ItemType Directory -Path $rounds -Force | Out-Null
	Set-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -Value 'my rounds' -Encoding ASCII
	$command = "$((Get-ItemProperty -LiteralPath $UninstallKey -ErrorAction SilentlyContinue).UninstallString)"
	$parts = $command -split ' ', 2
	Same 'the uninstall command starts Windows PowerShell' $parts[0] 'powershell.exe'
	if ($parts.Count -eq 2) {
		$p = Start-Process -FilePath $parts[0] -ArgumentList $parts[1] -Wait -PassThru -WindowStyle Hidden
		Same 'the uninstall command runs' $p.ExitCode 0
	}
	Check 'it removes the app' (-not (Test-Path -LiteralPath $sb.App))
	Check 'it removes the shortcut' (-not (Test-Path -LiteralPath $sb.Lnk))
	Check 'it removes its own Settings > Apps entry' (-not (Test-Path -LiteralPath $UninstallKey))
	Same 'it keeps the rounds' ("$(Get-Content -LiteralPath (Join-Path $rounds 'rounds.ldb') -ErrorAction SilentlyContinue)") 'my rounds'
	Same 'Flower is untouched' (Get-FlowerPrint $sb) $before
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }

	# -----------------------------------------------------------------------------------------
	Section 'Awkward user folders'
	$awkward = 'Jos' + [char]0xE9 + ' O''Brien #1 100% & co'
	$sb = New-Sandbox $awkward
	$before = Get-FlowerPrint $sb
	$r = Invoke-Petal $sb
	Same 'installs into a profile with spaces, quotes, symbols and an accent' $r.Code 0
	Has 'Petal''s built-in checks pass from that folder' $r.Out 'built-in checks: passed'
	if (Test-Path -LiteralPath $sb.Lnk) {
		$link = Read-Shortcut $sb.Lnk
		$url = Get-AppUrl $link.Arguments
		Has 'the accent is percent-encoded as UTF-8' $url 'Jos%C3%A9%20O'
		Has 'and so are # and %' $url '%231%20100%25%20%26%20co'
		Same 'the address decodes back to the real path' ([uri]::UnescapeDataString($url)) ('file:///' + ($sb.Html -replace '\\', '/'))
	} else {
		Bad 'the shortcut exists' $r.Out
	}
	$command = "$((Get-ItemProperty -LiteralPath $UninstallKey -ErrorAction SilentlyContinue).UninstallString)"
	$parts = $command -split ' ', 2
	if ($parts.Count -eq 2) { Start-Process -FilePath $parts[0] -ArgumentList $parts[1] -Wait -WindowStyle Hidden }
	Check 'the Settings > Apps uninstall copes with that folder too' ((-not (Test-Path -LiteralPath $sb.App)) -and (-not (Test-Path -LiteralPath $sb.Lnk)))
	$r = Invoke-Petal $sb
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' }
	Same 'and so does the uninstall command' $r.Code 0
	Check 'which finds and removes the shortcut' (-not (Test-Path -LiteralPath $sb.Lnk))
	Same 'Flower is untouched' (Get-FlowerPrint $sb) $before
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }

	# -----------------------------------------------------------------------------------------
	Section 'Not stepping on other things'
	$sb = New-Sandbox 'foreign'
	Set-Content -LiteralPath $sb.Lnk -Value 'someone else''s shortcut' -Encoding ASCII
	$foreign = Sha $sb.Lnk
	$r = Invoke-Petal $sb
	Same 'installs beside an unrelated shortcut named Petal' $r.Code 0
	Same 'the unrelated shortcut is untouched' (Sha $sb.Lnk) $foreign
	$other = Join-Path $sb.StartMenu 'Petal Flow.lnk'
	Check 'and Petal''s is named Petal Flow' (Test-Path -LiteralPath $other)
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' }
	Same 'uninstall leaves the unrelated shortcut alone' (Sha $sb.Lnk) $foreign
	Check 'and removes Petal Flow' (-not (Test-Path -LiteralPath $other))
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }

	# -----------------------------------------------------------------------------------------
	Section 'Refusing bad downloads'
	$sb = New-Sandbox 'tampered'
	$before = Get-FlowerPrint $sb
	$evil = Join-Path $Work 'evil'
	New-Item -ItemType Directory -Path $evil -Force | Out-Null
	Copy-Item -LiteralPath (Join-Path $Dist 'petal.ico') -Destination $evil
	Copy-Item -LiteralPath (Join-Path $Dist 'petal.html') -Destination $evil
	Add-Content -LiteralPath (Join-Path $evil 'petal.html') -Value '<script>alert(1)</script>'
	$r = Invoke-Petal $sb -Source $evil
	Same 'a modified app file is refused' $r.Code 1
	Has 'and the reason is given' $r.Out 'did not match its checksum'
	Check 'and nothing was installed' (-not (Test-Path -LiteralPath $sb.Data))
	Check 'no shortcut was made' (-not (Test-Path -LiteralPath $sb.Lnk))
	Check 'and no Settings > Apps entry' (-not (Test-Path -LiteralPath $UninstallKey))
	$half = Join-Path $Work 'half'
	New-Item -ItemType Directory -Path $half -Force | Out-Null
	Copy-Item -LiteralPath (Join-Path $Dist 'petal.ico') -Destination $half
	[IO.File]::WriteAllBytes((Join-Path $half 'petal.html'), [byte[]]([IO.File]::ReadAllBytes((Join-Path $Dist 'petal.html'))[0..999]))
	$r = Invoke-Petal $sb -Source $half
	Same 'a cut-off download is refused' $r.Code 1
	$r = Invoke-Petal $sb -Source (Join-Path $Work 'nowhere')
	Same 'a missing source is an error' $r.Code 1
	$r = Invoke-Petal $sb -Source 'http://example.com/petal'
	Same 'plain http is refused' $r.Code 1
	Check 'after all those failures nothing is installed' (-not (Test-Path -LiteralPath $sb.Data))
	Same 'and Flower is untouched' (Get-FlowerPrint $sb) $before

	# a failed update leaves the working install alone
	$r = Invoke-Petal $sb
	$good = Get-Fingerprint $sb.App
	$r = Invoke-Petal $sb -Source $evil
	Same 'a failed update is refused' $r.Code 1
	Same 'and the installed copy is unchanged' (Get-Fingerprint $sb.App) $good
	Check 'and its shortcut is still there' (Test-Path -LiteralPath $sb.Lnk)
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }

	$sb = New-Sandbox 'actions'
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'frobnicate' }
	Same 'an unknown action is an error' $r.Code 1
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'check' }
	Same 'check on a computer without Petal is an error' $r.Code 1
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' }
	Same 'uninstall on a computer without Petal is harmless' $r.Code 0
	Check 'none of that installed anything' (-not (Test-Path -LiteralPath $sb.Data))
	$r = Invoke-Petal $sb -Body '$env:PETAL_ACTION = ''uninstall''; Get-Content -Raw -LiteralPath $env:PETAL_TEST_INSTALLER | Invoke-Expression; if ($env:PETAL_ACTION) { Write-Output ''ACTION-STILL-SET'' } else { Write-Output ''ACTION-CLEARED'' }'
	Has 'the action applies to one run only' $r.Out 'ACTION-CLEARED'

	# -----------------------------------------------------------------------------------------
	Section 'A download that does not get through at first'
	# A pretend Invoke-WebRequest that fails the way a network does (the first few times it is
	# asked) and then hands over the real files, and a pretend Start-Sleep that notes the
	# installer's waits instead of sitting through them. Nothing here touches the network.
	$sb = New-Sandbox 'net'
	$before = Get-FlowerPrint $sb
	$netDir = Join-Path $Work 'net-notes'
	New-Item -ItemType Directory -Path $netDir -Force | Out-Null
	$asked = Join-Path $netDir 'asked.txt'
	$waits = Join-Path $netDir 'waits.txt'
	$pretend = 'function global:Invoke-WebRequest { param($Uri, $OutFile, [switch]$UseBasicParsing, $TimeoutSec) ' +
		'$u = [string]$Uri; Add-Content -LiteralPath $env:PETAL_TEST_ASKED -Value $u; ' +
		'if (@(Get-Content -LiteralPath $env:PETAL_TEST_ASKED).Count -le [int]$env:PETAL_TEST_FAILS) { throw ''The remote name could not be resolved'' }; ' +
		'Copy-Item -LiteralPath (Join-Path $env:PETAL_TEST_SERVES $u.Substring($u.LastIndexOf([char]47) + 1)) -Destination $OutFile }; ' +
		'function global:Start-Sleep { param($Seconds, $Milliseconds) if ($Seconds) { Add-Content -LiteralPath $env:PETAL_TEST_WAITS -Value ([string]$Seconds) } }; '
	function Invoke-Flaky($Sandbox, $Fails, $Source, $Serves) {
		foreach ($file in @($asked, $waits)) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force } }
		return Invoke-Petal $Sandbox @{ PETAL_TEST_ASKED = $asked; PETAL_TEST_WAITS = $waits; PETAL_TEST_FAILS = "$Fails"; PETAL_TEST_SERVES = $Serves } -Before $pretend -Source $Source
	}
	function Read-Noted($Path) {
		if (Test-Path -LiteralPath $Path) { return @(Get-Content -LiteralPath $Path) }
		return @()
	}
	$one = 'https://downloads.example/petal'

	$r = Invoke-Flaky $sb 1 $one $Dist
	Same 'an install whose first download fails still succeeds' $r.Code 0
	Has 'it says that it is trying again' $r.Out 'trying again'
	Same 'after waiting a moment first' ((Read-Noted $waits) -join ' ') '2'
	Same 'and what it installed is the verified release' (Sha $sb.Html) $WantHtml
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	$r = Invoke-Flaky $sb 2 $one $Dist
	Same 'two failures in a row are waited out too' $r.Code 0
	Same 'with a longer wait the second time' ((Read-Noted $waits) -join ' ') '2 4'
	Same 'and the verified release is installed' (Sha $sb.Html) $WantHtml
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	$r = Invoke-Flaky $sb 99 $one $Dist
	Same 'a download that never gets through is an error' $r.Code 1
	Same 'after three tries' (@(Read-Noted $asked).Count) 3
	Same 'and two waits' ((Read-Noted $waits) -join ' ') '2 4'
	Has 'the error says what the last try reported' $r.Out 'The last attempt reported: The remote name could not be resolved'
	Check 'and nothing was installed' (-not (Test-Path -LiteralPath $sb.Data))
	Check 'no shortcut was made' (-not (Test-Path -LiteralPath $sb.Lnk))

	# The installer's own two sources, as when GitHub's file server cannot be reached and the
	# mirror fails once: three failures are GitHub, the mirror, GitHub again; then the mirror answers.
	$r = Invoke-Flaky $sb 3 '' $Dist
	Same 'with its own two sources, an install gets past GitHub being unreachable and the mirror failing once' $r.Code 0
	$askedHosts = @(Read-Noted $asked | ForEach-Object { ([string]$_) -replace '^https://([^/]+)/.*$', '$1' })
	Same 'it asked GitHub, then the mirror, and again in that order' (@($askedHosts | Select-Object -First 4) -join ' ') 'raw.githubusercontent.com cdn.jsdelivr.net raw.githubusercontent.com cdn.jsdelivr.net'
	Same 'having waited once' ((Read-Noted $waits) -join ' ') '2'
	Same 'and what it installed is the verified release' (Sha $sb.Html) $WantHtml
	Check 'and asked for nothing except over https' (@(Read-Noted $asked | Where-Object { "$_" -notlike 'https://*' }).Count -eq 0)
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }

	# A file that arrives but is wrong is not asked for again.
	$r = Invoke-Flaky $sb 0 $one $evil
	Same 'a wrong file from the network is refused' $r.Code 1
	Same 'and is not asked for a second time' (@(Read-Noted $asked).Count) 1
	Same 'nor waited for' ((Read-Noted $waits) -join ' ') ''
	Has 'the reason is given' $r.Out 'did not match its checksum'
	Check 'and nothing was installed' (-not (Test-Path -LiteralPath $sb.Data))
	Same 'and Flower is untouched' (Get-FlowerPrint $sb) $before

	# -----------------------------------------------------------------------------------------
	Section 'A session where Get-FileHash does not work (such as Windows PowerShell started from PowerShell 7)'
	$sb = New-Sandbox 'nohash'
	$before = Get-FlowerPrint $sb
	$noHash = 'function global:Get-FileHash { throw ''Get-FileHash is not available in this session'' }; '
	$r = Invoke-Petal $sb -Before ($noHash + 'try { $null = Get-FileHash -LiteralPath $env:PETAL_TEST_INSTALLER; Write-Output ''HASH-WORKS'' } catch { Write-Output ''HASH-BROKEN'' }; ')
	Has 'the test really has no Get-FileHash' $r.Out 'HASH-BROKEN'
	Same 'install succeeds, checking the download with certutil instead' $r.Code 0
	Same 'the app file is the verified release' (Sha $sb.Html) $WantHtml
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'check' } -Before $noHash
	Same 'check works the same way' $r.Code 0
	Has 'and confirms the release' $r.Out 'is exactly release'
	$good = Get-Fingerprint $sb.App
	$r = Invoke-Petal $sb -Before $noHash -Source $evil
	Same 'a modified app file is still refused' $r.Code 1
	Has 'for not matching its checksum' $r.Out 'did not match its checksum'
	Same 'and the installed copy is unchanged' (Get-Fingerprint $sb.App) $good
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	Same 'Flower is untouched' (Get-FlowerPrint $sb) $before

	# With no way at all to compute a checksum, Petal must refuse rather than install unchecked.
	$sb = New-Sandbox 'nochecksum'
	$before = Get-FlowerPrint $sb
	$noTools = $noHash + '$env:SystemRoot = ''C:\petal-test-no-such-folder''; $env:windir = ''C:\petal-test-no-such-folder''; '
	$r = Invoke-Petal $sb -Before $noTools
	Same 'with no way to compute a checksum, the install is refused' $r.Code 1
	Has 'and the reason is given' $r.Out 'could not be verified'
	Check 'nothing was installed' (-not (Test-Path -LiteralPath $sb.Data))
	Check 'no shortcut was made' ((-not (Test-Path -LiteralPath $sb.Lnk)) -and (-not (Test-Path -LiteralPath $sb.Url)))
	Same 'and Flower is untouched' (Get-FlowerPrint $sb) $before

	# -----------------------------------------------------------------------------------------
	Section 'A download of the installer that is cut off does nothing'
	$sb = New-Sandbox 'truncated'
	$before = Get-FlowerPrint $sb
	foreach ($cut in @(400, 3000, 9000, [int]($Text.Length / 2), ($Text.Length - 200), ($Text.Length - 3))) {
		$r = Invoke-Petal $sb @{ PETAL_TEST_CUT = "$cut" } -Body '(Get-Content -Raw -LiteralPath $env:PETAL_TEST_INSTALLER).Substring(0, [int]$env:PETAL_TEST_CUT) | Invoke-Expression'
		Check "cut off after $cut characters: nothing happens" ((-not (Test-Path -LiteralPath $sb.Data)) -and (-not (Test-Path -LiteralPath $sb.Lnk)))
	}
	Same 'and Flower is untouched' (Get-FlowerPrint $sb) $before

	# -----------------------------------------------------------------------------------------
	Section 'A locked-down PowerShell (Constrained Language mode, as on many school computers)'
	$sb = New-Sandbox 'constrained'
	$before = Get-FlowerPrint $sb
	$lock = '$ExecutionContext.SessionState.LanguageMode = ''ConstrainedLanguage''; '
	$canary = 'try { $null = [IO.Path]::GetTempPath(); Write-Output ''CANARY-FULL'' } catch { Write-Output ''CANARY-LOCKED'' }; '
	$r = Invoke-Petal $sb -Before $lock -Body ($canary + 'Get-Content -Raw -LiteralPath $env:PETAL_TEST_INSTALLER | Invoke-Expression')
	Has 'the test really is locked down' $r.Out 'CANARY-LOCKED'
	Same 'install succeeds' $r.Code 0
	Same 'the app file is the verified release' (Sha $sb.Html) $WantHtml
	Check 'a shortcut is made without the blocked tools' ((Test-Path -LiteralPath $sb.Url) -or (Test-Path -LiteralPath $sb.Lnk))
	if (Test-Path -LiteralPath $sb.Url) {
		$urlText = [IO.File]::ReadAllText($sb.Url)
		Has 'it opens the installed file' $urlText 'URL=file:///'
		Has 'and is a well-formed internet shortcut' $urlText '[InternetShortcut]'
		Has 'the summary says Petal opens as a tab there' $r.Out 'as a tab'
	}
	Has 'Petal''s built-in checks still run and pass' $r.Out 'built-in checks: passed'
	Same 'Petal still appears under Settings > Apps' "$((Get-ItemProperty -LiteralPath $UninstallKey -ErrorAction SilentlyContinue).DisplayName)" 'Petal'
	Same 'Flower is untouched' (Get-FlowerPrint $sb) $before
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'check' } -Before $lock
	Same 'check works locked down' $r.Code 0
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'uninstall' } -Before $lock
	Same 'uninstall works locked down' $r.Code 0
	Check 'and removes the shortcut and the app' ((-not (Test-Path -LiteralPath $sb.Url)) -and (-not (Test-Path -LiteralPath $sb.Lnk)) -and (-not (Test-Path -LiteralPath $sb.App)))
	# installing normally afterwards swaps the plain shortcut for the real one
	$r = Invoke-Petal $sb -Before $lock
	$r = Invoke-Petal $sb
	Check 'a later normal install replaces the plain shortcut with the real one' ((Test-Path -LiteralPath $sb.Lnk) -and (-not (Test-Path -LiteralPath $sb.Url)))
	$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	Same 'Flower is still untouched' (Get-FlowerPrint $sb) $before

	# -----------------------------------------------------------------------------------------
	Section 'The commands, as typed'
	# The download is replaced by the local file; everything else is exactly what the README says.
	$stub = 'Remove-Item -LiteralPath alias:irm -Force -ErrorAction SilentlyContinue; function global:irm { Get-Content -Raw -LiteralPath $env:PETAL_TEST_INSTALLER }; Set-Location -LiteralPath $env:PETAL_TEST_CWD; '
	foreach ($case in @(@{ Name = 'the universal one-liner'; Line = $OneLiner }, @{ Name = 'the Windows command'; Line = $WindowsLine })) {
		$sb = New-Sandbox ('typed-' + $case.Name.Length)
		$cwd = Join-Path $sb.Base 'cwd'
		New-Item -ItemType Directory -Path $cwd -Force | Out-Null
		$r = Invoke-Petal $sb @{ PETAL_TEST_LINE = $case.Line; PETAL_TEST_CWD = $cwd } -Body ($stub + 'Invoke-Expression $env:PETAL_TEST_LINE')
		Same "$($case.Name) installs when typed into PowerShell" $r.Code 0
		Same 'and installs the verified file' (Sha $sb.Html) $WantHtml
		Same 'and leaves no stray file behind' @(Get-ChildItem -LiteralPath $cwd -Force).Count 0
		$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
	}

	# -----------------------------------------------------------------------------------------
	Section 'The Desktop shortcut'
	$desktop = [Environment]::GetFolderPath('Desktop')
	if ($desktop -and (Test-Path -LiteralPath $desktop) -and -not (Test-Path -LiteralPath (Join-Path $desktop 'Petal.lnk')) -and -not (Test-Path -LiteralPath (Join-Path $desktop 'Petal.url'))) {
		$sb = New-Sandbox 'desktop'
		$r = Invoke-Petal $sb @{ PETAL_NO_DESKTOP = '' }
		Same 'install succeeds' $r.Code 0
		$onDesktop = Join-Path $desktop 'Petal.lnk'
		Check 'a Desktop shortcut is made' (Test-Path -LiteralPath $onDesktop)
		Same 'both shortcuts are remembered' @(Get-Content -LiteralPath (Join-Path $sb.Data 'shortcuts.txt') -Encoding UTF8 | Where-Object { $_ }).Count 2
		$r = Invoke-Petal $sb @{ PETAL_ACTION = 'purge' }
		Check 'and uninstalling removes it' (-not (Test-Path -LiteralPath $onDesktop))
	} else {
		Write-Host '  skip  no usable Desktop folder here'
	}
} finally {
	Remove-RealTraces
	Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host "$($script:Pass) passed, $($script:Fail) failed"
if ($script:Fail -gt 0) { exit 1 }
exit 0
